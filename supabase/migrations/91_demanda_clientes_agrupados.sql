-- 91 · Análisis de la demanda: cuentas de cliente agrupadas (21/12/2026, petición de Juan)
-- Un cliente que cambia de CIF tiene dos cuentas en AX (p. ej. Suministros Cárdenas). En el Análisis de la demanda salía
-- como cliente nuevo y como perdido a la vez y sus compras en dos líneas. Desde Comercial › Maestro datos › Clientes
-- agrupados se juntan sus cuentas y la demanda las analiza como un solo cliente:
--  · comercial.clientes_grupos: cuenta → grupo. La cuenta PRINCIPAL del grupo es la más reciente (la de última compra
--    más tardía; si ninguna ha comprado, la de código mayor). Sus datos (nombre, agente, delegado) son los del grupo.
--  · ax.pedidos_venta_diario guarda en cliente_an / cliente_an_nombre la cuenta principal de cada línea (un trigger al
--    cargar y comercial.clientes_grupos_aplicar() al cambiar los grupos). Los pedidos de AX no se tocan.
--  · comercial.pedidos_an: los pedidos con cliente_id = cuenta principal. Las funciones de la demanda pasan a leerla
--    (inicio, nuevos/recuperados, serie, desglose, resumen mensual, delegado de los clientes). La Cartera, el CRM
--    y el resto de módulos siguen viendo cada cuenta por separado.
-- Si más adelante se vuelve a ejecutar una migración que redefina esas funciones (62-75, 85), hay que repetir esta.
begin;

-- 1) Grupos
create table if not exists comercial.clientes_grupos (
  cliente_id  text primary key,          -- cuenta de AX
  grupo       bigint not null,           -- número de grupo (las cuentas con el mismo número son el mismo cliente)
  principal   text,                      -- cuenta principal del grupo (la calcula clientes_grupos_aplicar)
  actualizado timestamptz not null default now(),
  usuario     text default (auth.jwt() ->> 'email')
);
create index if not exists clientes_grupos_grupo_idx on comercial.clientes_grupos (grupo);
create sequence if not exists comercial.clientes_grupos_seq;
alter table comercial.clientes_grupos enable row level security;
drop policy if exists clientes_grupos_ver on comercial.clientes_grupos;
create policy clientes_grupos_ver on comercial.clientes_grupos for select to authenticated
  using ((select core.puede('demanda')) or (select core.puede('maestro_comercial')));
grant select on comercial.clientes_grupos to authenticated;
-- (se modifica solo con las funciones de abajo, que comprueban el permiso de edición del Maestro datos)

-- 2) Cuenta principal en cada línea de pedido
alter table ax.pedidos_venta_diario add column if not exists cliente_an text;
alter table ax.pedidos_venta_diario add column if not exists cliente_an_nombre text;

create or replace function ax.pvd_cliente_an() returns trigger language plpgsql security definer set search_path = comercial, ax, public as $$
declare pr text; nom text;
begin
  select g.principal into pr from comercial.clientes_grupos g where g.cliente_id = new.cliente_id and g.principal is not null;
  if pr is null or pr = new.cliente_id then new.cliente_an := new.cliente_id; new.cliente_an_nombre := null;
  else
    new.cliente_an := pr;
    select p.cliente_nombre into nom from ax.pedidos_venta_diario p where p.cliente_id = pr and p.cliente_nombre is not null order by p.fecha desc limit 1;
    new.cliente_an_nombre := nom;
  end if;
  return new;
end $$;
drop trigger if exists pvd_cliente_an_trg on ax.pedidos_venta_diario;
create trigger pvd_cliente_an_trg before insert or update of cliente_id on ax.pedidos_venta_diario
  for each row execute function ax.pvd_cliente_an();

update ax.pedidos_venta_diario set cliente_an = cliente_id where cliente_an is null;
analyze ax.pedidos_venta_diario;
create index if not exists pvd_an_idx on ax.pedidos_venta_diario (cliente_an);
create index if not exists pvd_an_fecha_pos_idx on ax.pedidos_venta_diario (cliente_an, fecha_dia) where importe > 0;
create index if not exists pvd_an_fecha_idx on ax.pedidos_venta_diario (cliente_an, fecha desc);

-- 3) Vista de los pedidos para la demanda: cliente = cuenta principal (cliente_cuenta = cuenta de AX)
do $$
declare cols text;
begin
  select string_agg(case column_name when 'cliente_id' then 'p.cliente_an as cliente_id'
                                     when 'cliente_nombre' then 'coalesce(p.cliente_an_nombre, p.cliente_nombre) as cliente_nombre'
                                     else 'p.' || quote_ident(column_name) end, ', ' order by ordinal_position)
    into cols
  from information_schema.columns
  where table_schema = 'ax' and table_name = 'pedidos_venta_diario' and column_name not in ('cliente_an','cliente_an_nombre');
  execute 'create or replace view comercial.pedidos_an with (security_invoker = true) as select ' || cols ||
          ', p.cliente_id as cliente_cuenta from ax.pedidos_venta_diario p';
end $$;
grant select on comercial.pedidos_an to authenticated;

-- 4) Las funciones de la demanda leen la vista (la cartera, el CRM y las cargas no)
do $$
declare f record; def text;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'comercial' and p.prosrc like '%ax.pedidos_venta_diario%'
             and p.proname in ('demanda_inicio','demanda_clientes_nr','demanda_serie','demanda_desglose',
                               'demanda_mes_refrescar','cliente_delegado_rehacer')
  loop
    def := pg_get_functiondef(f.oid);
    execute replace(def, 'ax.pedidos_venta_diario', 'comercial.pedidos_an');
  end loop;
end $$;

-- 5) Recalcula la cuenta principal de cada grupo y la aplica a los pedidos y al resumen mensual
create or replace function comercial.clientes_grupos_aplicar()
returns int language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int := 0; afect text[];
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar clientes'; end if;
  -- grupos de una sola cuenta: se deshacen
  delete from comercial.clientes_grupos g where (select count(*) from comercial.clientes_grupos x where x.grupo = g.grupo) < 2;
  -- principal = la cuenta con la última compra más reciente (si empatan o no hay compras, la de código mayor)
  update comercial.clientes_grupos g set principal = s.pr
  from (select distinct on (g2.grupo) g2.grupo, g2.cliente_id pr
        from comercial.clientes_grupos g2
        left join lateral (select max(p.fecha_dia) u from ax.pedidos_venta_diario p where p.cliente_id = g2.cliente_id and p.importe > 0) l on true
        order by g2.grupo, l.u desc nulls last, g2.cliente_id desc) s
  where g.grupo = s.grupo and g.principal is distinct from s.pr;
  -- cuentas cuyo cliente de análisis cambia (las que entran, salen o cambian de principal) y sus principales
  select array_agg(distinct x) into afect from (
    select p.cliente_id x from ax.pedidos_venta_diario p
    left join comercial.clientes_grupos g using (cliente_id)
    where p.cliente_an is distinct from coalesce(g.principal, p.cliente_id)
    union select p.cliente_an from ax.pedidos_venta_diario p
    left join comercial.clientes_grupos g using (cliente_id)
    where p.cliente_an is distinct from coalesce(g.principal, p.cliente_id)) t;
  if afect is null then return 0; end if;
  update ax.pedidos_venta_diario p set cliente_id = p.cliente_id where p.cliente_id = any(afect);   -- el trigger recalcula cliente_an
  -- nombre del principal también en sus propias líneas no hace falta (es su nombre); resumen mensual de los afectados
  afect := afect || coalesce((select array_agg(distinct principal) from comercial.clientes_grupos where cliente_id = any(afect)), '{}');
  delete from comercial.demanda_mes where cliente_id = any(afect);
  insert into comercial.demanda_mes (anio, mes, cliente_id, cliente_nombre, uen, familia, producto, tipo_cliente, pais, provincia_envio,
                                     provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, importe, cantidad, lineas, ultimo_dia)
  select anio, mes, cliente_id, max(cliente_nombre), uen, familia, producto, tipo_cliente, pais, provincia_envio,
         provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, sum(importe), sum(cantidad), count(*),
         max(fecha_dia) filter (where importe > 0)
  from comercial.pedidos_an where cliente_id = any(afect)
  group by anio, mes, cliente_id, uen, familia, producto, tipo_cliente, pais, provincia_envio, provincia_cliente, zona, origen, top,
           pais_envio_cod, provincia_envio_cod, cp_envio;
  get diagnostics n = row_count;
  perform comercial.cliente_delegado_rehacer();
  return n;
end $$;

-- Agrupar varias cuentas (si alguna ya está en un grupo, se unen todos) y quitar una cuenta de su grupo
create or replace function comercial.clientes_agrupar(cuentas text[])
returns bigint language plpgsql security definer set search_path = comercial, ax, public as $$
declare gr bigint;
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar clientes'; end if;
  cuentas := array(select distinct btrim(c) from unnest(cuentas) c where nullif(btrim(c), '') is not null);
  if coalesce(array_length(cuentas, 1), 0) < 2 then raise exception 'Elige al menos dos cuentas'; end if;
  select min(grupo) into gr from comercial.clientes_grupos where cliente_id = any(cuentas);
  if gr is null then gr := nextval('comercial.clientes_grupos_seq'); end if;
  update comercial.clientes_grupos set grupo = gr, actualizado = now()
    where grupo in (select grupo from comercial.clientes_grupos where cliente_id = any(cuentas));
  insert into comercial.clientes_grupos (cliente_id, grupo) select distinct c, gr from unnest(cuentas) c
    on conflict (cliente_id) do update set grupo = excluded.grupo, actualizado = now();
  perform comercial.clientes_grupos_aplicar();
  return gr;
end $$;

create or replace function comercial.clientes_desagrupar(cuenta text)
returns void language plpgsql security definer set search_path = comercial, ax, public as $$
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar clientes'; end if;
  delete from comercial.clientes_grupos where cliente_id = cuenta;
  perform comercial.clientes_grupos_aplicar();
end $$;

-- 6) Datos para el maestro: cuentas (búsqueda), grupos y posibles cambios de cuenta
create or replace function comercial.clientes_cuentas(q text default null)
returns table (cliente_id text, nombre text, primera date, ultima date, importe numeric, grupo bigint, principal text)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  return query
  with c as (select p.cliente_id, max(p.cliente_nombre) nom, min(p.fecha_dia) filter (where p.importe > 0) pri,
                    max(p.fecha_dia) filter (where p.importe > 0) ult, round(sum(p.importe), 2) imp
             from ax.pedidos_venta_diario p
             where p.cliente_id is not null
               and (q is null or q = '' or p.cliente_id in (select g.cliente_id from comercial.clientes_grupos g)
                    or p.cliente_id ilike '%' || q || '%' or p.cliente_nombre ilike '%' || q || '%')
             group by 1)
  select c.cliente_id, c.nom, c.pri, c.ult, c.imp, g.grupo, g.principal
  from c left join comercial.clientes_grupos g using (cliente_id)
  order by g.grupo nulls last, c.imp desc nulls last
  limit 300;
end $$;

-- Posibles cambios de cuenta: dos cuentas con el mismo nombre comercial (sin la forma jurídica), donde una deja de
-- comprar y la otra empieza a comprar como mucho dos años después. Son sugerencias: se agrupan solo si se confirma.
create or replace function comercial.clientes_candidatos()
returns table (vieja text, vieja_nombre text, vieja_primera date, vieja_ultima date, vieja_importe numeric,
               nueva text, nueva_nombre text, nueva_primera date, nueva_ultima date, nueva_importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  return query
  with c as (select p.cliente_id, max(p.cliente_nombre) nom, min(p.fecha_dia) pri, max(p.fecha_dia) ult, round(sum(p.importe), 2) imp
             from ax.pedidos_venta_diario p where p.cliente_id is not null and p.importe > 0 group by 1),
  n as (select c.*, btrim(regexp_replace(regexp_replace(upper(translate(coalesce(c.nom, ''), 'ÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÑÇáéíóúàèìòùäëïöüâêîôûñç', 'AEIOUAEIOUAEIOUAEIOUNCAEIOUAEIOUAEIOUAEIOUNC')),
               '[^A-Z0-9 ]', ' ', 'g'), '\m(S ?L ?U?|S ?A ?U?|S ?C ?P?|S ?COOP|C ?B|SOCIEDAD LIMITADA|SOCIEDAD ANONIMA|SL|SA|SLU|SAU|SLL)\M', ' ', 'g')) k
        from c)
  select a.cliente_id, a.nom, a.pri, a.ult, a.imp, b.cliente_id, b.nom, b.pri, b.ult, b.imp
  from n a join n b on a.cliente_id <> b.cliente_id
   and regexp_replace(a.k, '\s+', ' ', 'g') = regexp_replace(b.k, '\s+', ' ', 'g') and length(a.k) >= 4
   and b.pri > a.pri and b.pri <= a.ult + interval '24 months' and b.ult > a.ult
  where not exists (select 1 from comercial.clientes_grupos ga join comercial.clientes_grupos gb on gb.grupo = ga.grupo
                    where ga.cliente_id = a.cliente_id and gb.cliente_id = b.cliente_id)
  order by a.imp + b.imp desc
  limit 100;
end $$;

-- Compras de cada cuenta de un grupo por año (detalle del cliente en la demanda)
create or replace function comercial.demanda_cuentas(principal text)
returns table (cliente_id text, nombre text, primera date, ultima date, anio int, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  return query
  select p.cliente_id, max(p.cliente_nombre), min(p.fecha_dia) filter (where p.importe > 0), max(p.fecha_dia) filter (where p.importe > 0),
         p.anio, round(sum(p.importe), 2)
  from ax.pedidos_venta_diario p where p.cliente_an = principal
  group by p.cliente_id, p.anio order by 1, 5;
end $$;

grant execute on function comercial.clientes_grupos_aplicar() to authenticated;
grant execute on function comercial.clientes_agrupar(text[]) to authenticated;
grant execute on function comercial.clientes_desagrupar(text) to authenticated;
grant execute on function comercial.clientes_cuentas(text) to authenticated;
grant execute on function comercial.clientes_candidatos() to authenticated;
grant execute on function comercial.demanda_cuentas(text) to authenticated;
commit;
