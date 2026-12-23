-- =====================================================================
-- 97 · Comercial › Presupuesto de ventas (23/12/2026, petición de Juan)
-- Objetivos de DEMANDA (pedidos) por delegado, grupo o agente y cliente, a partir de la demanda del año anterior.
-- Quién cuelga de quién y qué grupos se presupuestan como grupo sale de Maestro datos › Estructura comercial (migración 96):
-- las tiendas de un grupo «Por grupo» no salen en los agentes.
--  · pv_presupuestos: versiones por año. Al aprobar se guarda en «foto» la demanda y la estructura de ese día, y se bloquea.
--  · pv_lineas: lo escrito a mano: % sobre el año anterior (p) o importe (i); manda lo último. Sin línea = sin fijar.
--  · pv_agentes: clientes relevantes de cada agente (umbral propio y clientes añadidos o quitados a mano).
--  · pv_comentarios: notas con autor y fecha en cualquier línea.
-- Requiere la 91 y la 96. Se puede ejecutar más de una vez. Si se repite la 96, hay que repetir esta.
-- =====================================================================
begin;
insert into core.modulos (codigo, nombre, grupo, orden) values ('presupuesto_ventas','Presupuesto de ventas','Comercial',52)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

create table if not exists comercial.pv_presupuestos (
  id           bigint generated always as identity primary key,
  anio         int not null check (anio between 2024 and 2100),
  nombre       text not null check (btrim(nombre) <> ''),
  estado       text not null default 'borrador' check (estado in ('borrador','aprobado')),
  umbral       numeric not null default 10 check (umbral > 0 and umbral <= 101),   -- % del agente desde el que un cliente es relevante; 101 = no repartir
  foto         jsonb,
  aprobado_en  timestamptz,
  aprobado_por text,
  creado_en    timestamptz not null default now(),
  creado_por   text default (auth.jwt() ->> 'email'),
  unique (anio, nombre)
);
create table if not exists comercial.pv_lineas (
  presupuesto_id bigint not null references comercial.pv_presupuestos (id) on delete cascade,
  nivel        text not null check (nivel in ('grupo','agente','cliente','nuevos')),
  clave        text not null,      -- grupo, agente (en mayúsculas) o cuenta del cliente; en «nuevos», el agente
  tipo         text not null check (tipo in ('p','i')),
  valor        numeric not null,
  actualizado  timestamptz not null default now(),
  usuario      text default (auth.jwt() ->> 'email'),
  primary key (presupuesto_id, nivel, clave),
  constraint pv_nuevos_importe check (nivel <> 'nuevos' or tipo = 'i')
);
create table if not exists comercial.pv_agentes (
  presupuesto_id bigint not null references comercial.pv_presupuestos (id) on delete cascade,
  agente       text not null,
  umbral       numeric check (umbral > 0 and umbral <= 101),     -- vacío = el general del presupuesto
  incluir      text[] not null default '{}',
  excluir      text[] not null default '{}',
  primary key (presupuesto_id, agente)
);
create table if not exists comercial.pv_comentarios (
  id           bigint generated always as identity primary key,
  presupuesto_id bigint not null references comercial.pv_presupuestos (id) on delete cascade,
  nivel        text not null,
  clave        text not null,
  texto        text not null check (btrim(texto) <> ''),
  autor        text default (auth.jwt() ->> 'email'),
  creado_en    timestamptz not null default now()
);
create index if not exists pv_com_idx on comercial.pv_comentarios (presupuesto_id);

do $$ declare t text; begin
  foreach t in array array['pv_presupuestos','pv_lineas','pv_agentes','pv_comentarios'] loop
    execute format('alter table comercial.%I enable row level security', t);
    execute format('grant select, insert, update, delete on comercial.%I to authenticated', t);
    execute format('drop policy if exists pv_ver on comercial.%I', t);
    execute format('create policy pv_ver on comercial.%I for select to authenticated using ((select core.puede(''presupuesto_ventas'')))', t);
    execute format('drop policy if exists pv_editar on comercial.%I', t);
    execute format('create policy pv_editar on comercial.%I for all to authenticated using ((select core.puede(''presupuesto_ventas'',''editar''))) with check ((select core.puede(''presupuesto_ventas'',''editar'')))', t);
  end loop;
  foreach t in array array['pv_lineas','pv_agentes'] loop
    execute format('drop trigger if exists t_auditoria on comercial.%I', t);
    execute format('create trigger t_auditoria after insert or update or delete on comercial.%I for each row execute function core.auditar()', t);
  end loop;
end $$;
grant usage on all sequences in schema comercial to authenticated;

-- Un presupuesto aprobado no se cambia (los comentarios sí se pueden seguir añadiendo)
create or replace function comercial.pv_bloqueo() returns trigger language plpgsql security definer set search_path = comercial as $$
declare pid bigint := case when tg_op = 'DELETE' then old.presupuesto_id else new.presupuesto_id end;
begin
  if exists (select 1 from comercial.pv_presupuestos where id = pid and estado = 'aprobado') then
    raise exception 'El presupuesto está aprobado: hay que reabrirlo para cambiarlo'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$ declare t text; begin
  foreach t in array array['pv_lineas','pv_agentes'] loop
    execute format('drop trigger if exists t_bloqueo on comercial.%I', t);
    execute format('create trigger t_bloqueo before insert or update or delete on comercial.%I for each row execute function comercial.pv_bloqueo()', t);
  end loop;
end $$;

-- La estructura comercial también la lee quien tenga permiso de este módulo
do $$ declare def text := pg_get_functiondef('comercial.estructura_comercial(int)'::regprocedure); begin
  if def not like '%presupuesto_ventas%' then
    def := replace(def, 'core.puede(''maestro_comercial'') or', 'core.puede(''maestro_comercial'') or core.puede(''presupuesto_ventas'') or');
    if def not like '%presupuesto_ventas%' then raise exception 'No se ha podido ampliar el permiso de estructura_comercial'; end if;
    execute def;
  end if;
end $$;

-- Demanda y estructura de partida: la del año p_anio (y el anterior), con el país de cada cliente y la fecha del último pedido
create or replace function comercial.pv_base(p_anio int) returns jsonb language plpgsql stable security definer set search_path = comercial, public as $$
begin
  if not core.puede('presupuesto_ventas') then raise exception 'Sin permiso'; end if;
  return comercial.estructura_comercial(p_anio) || jsonb_build_object(
    'paises', (select coalesce(jsonb_object_agg(x.cliente_id, x.pais), '{}') from (
        select distinct on (d.cliente_id) d.cliente_id, upper(btrim(d.pais)) pais from comercial.demanda_mes d
        where d.anio in (p_anio, p_anio - 1) and coalesce(d.cliente_id, '') <> '' and nullif(btrim(d.pais), '') is not null
        order by d.cliente_id, d.anio desc, d.mes desc) x),
    'hasta', (select max(d.ultimo_dia) from comercial.demanda_mes d where d.anio = p_anio));
end $$;

create or replace function comercial.pv_datos(p_id bigint) returns jsonb language plpgsql stable security definer set search_path = comercial, public as $$
declare p comercial.pv_presupuestos;
begin
  if not core.puede('presupuesto_ventas') then raise exception 'Sin permiso'; end if;
  select * into p from comercial.pv_presupuestos where id = p_id;
  if not found then raise exception 'No existe el presupuesto'; end if;
  return jsonb_build_object('pres', to_jsonb(p) - 'foto',
    'base', case when p.estado = 'aprobado' and p.foto is not null then p.foto else comercial.pv_base(p.anio - 1) end,
    'lineas', (select coalesce(jsonb_agg(jsonb_build_object('nivel', nivel, 'clave', clave, 'tipo', tipo, 'valor', valor)), '[]') from comercial.pv_lineas where presupuesto_id = p_id),
    'agentes', (select coalesce(jsonb_agg(jsonb_build_object('agente', agente, 'umbral', umbral, 'incluir', incluir, 'excluir', excluir)), '[]') from comercial.pv_agentes where presupuesto_id = p_id),
    'comentarios', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nivel', nivel, 'clave', clave, 'texto', texto, 'autor', autor, 'creado_en', creado_en) order by creado_en), '[]') from comercial.pv_comentarios where presupuesto_id = p_id));
end $$;

create or replace function comercial.pv_aprobar(p_id bigint, p_si boolean) returns void language plpgsql security definer set search_path = comercial, public as $$
begin
  if not core.puede('presupuesto_ventas','editar') then raise exception 'Sin permiso para aprobar presupuestos'; end if;
  update comercial.pv_presupuestos set estado = case when p_si then 'aprobado' else 'borrador' end,
         foto = case when p_si then comercial.pv_base(anio - 1) end,
         aprobado_en = case when p_si then now() end, aprobado_por = case when p_si then auth.jwt() ->> 'email' end
  where id = p_id;
  if not found then raise exception 'No existe el presupuesto'; end if;
end $$;

create or replace function comercial.pv_copiar(p_id bigint, p_nombre text) returns bigint language plpgsql security definer set search_path = comercial, public as $$
declare n bigint;
begin
  if not core.puede('presupuesto_ventas','editar') then raise exception 'Sin permiso para crear presupuestos'; end if;
  insert into comercial.pv_presupuestos (anio, nombre, umbral) select anio, btrim(p_nombre), umbral from comercial.pv_presupuestos where id = p_id returning id into n;
  if n is null then raise exception 'No existe el presupuesto'; end if;
  insert into comercial.pv_lineas (presupuesto_id, nivel, clave, tipo, valor) select n, nivel, clave, tipo, valor from comercial.pv_lineas where presupuesto_id = p_id;
  insert into comercial.pv_agentes (presupuesto_id, agente, umbral, incluir, excluir) select n, agente, umbral, incluir, excluir from comercial.pv_agentes where presupuesto_id = p_id;
  insert into comercial.pv_comentarios (presupuesto_id, nivel, clave, texto, autor, creado_en) select n, nivel, clave, texto, autor, creado_en from comercial.pv_comentarios where presupuesto_id = p_id;
  return n;
end $$;

-- Demanda por meses de unos clientes (todos si viene vacío): año p_anio y el anterior. Si el año está en curso, el anterior
-- va hasta el mismo día, como en el Análisis de la demanda.
create or replace function comercial.pv_meses(p_anio int, p_cuentas text[]) returns jsonb language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare u date; corte date; r jsonb;
begin
  if not core.puede('presupuesto_ventas') then raise exception 'Sin permiso'; end if;
  select max(ultimo_dia) into u from comercial.demanda_mes where anio = p_anio;
  if u is null then u := make_date(p_anio, 12, 31); end if;
  corte := (u - interval '1 year')::date;
  if u = (date_trunc('month', u) + interval '1 month - 1 day')::date then corte := (date_trunc('month', corte) + interval '1 month - 1 day')::date; end if;
  select jsonb_agg(jsonb_build_object('anio', x.anio, 'mes', x.mes, 'imp', x.imp)) into r from (
    select anio, mes, round(sum(importe), 2) imp from comercial.demanda_mes
    where (p_cuentas is null or cliente_id = any(p_cuentas)) and coalesce(cliente_id, '') <> ''
      and (anio = p_anio or (anio = p_anio - 1 and mes < extract(month from corte))) group by 1, 2
    union all
    select p_anio - 1, extract(month from corte)::int, round(sum(importe), 2) from comercial.pedidos_an
    where (p_cuentas is null or cliente_id = any(p_cuentas)) and coalesce(cliente_id, '') <> ''
      and fecha_dia between date_trunc('month', corte)::date and corte having count(*) > 0) x;
  return jsonb_build_object('hasta', u, 'meses', coalesce(r, '[]'));
end $$;

do $$ declare f text; begin
  foreach f in array array['pv_base(int)','pv_datos(bigint)','pv_aprobar(bigint, boolean)','pv_copiar(bigint, text)','pv_meses(int, text[])'] loop
    execute format('grant execute on function comercial.%s to authenticated', f); end loop; end $$;
commit;

select 'presupuesto de ventas creado' as ok;
