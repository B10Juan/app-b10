-- =====================================================================
-- APP B10 · Perfil comercial: agentes que solo ven sus clientes (v0.90.0)
-- · comercial.usuarios_perfil: perfil de cada usuario en Usuarios y permisos.
--     agente   → solo ve los clientes que tiene asignados (agente agrupado de Maestro datos, con los puestos a mano).
--     delegado → ve todos los clientes, salvo que se marque «solo sus clientes» (los de sus agentes y sus grupos).
--     sin perfil (o administrador) → sin límite.
-- · comercial.mis_clientes(): cuentas de cliente que puede ver el usuario conectado (null = todas).
-- · Reglas RESTRICTIVAS (se suman a las que ya hay) en todas las tablas con datos de clientes que usan el CRM y el Análisis
--   de la demanda: maestro, facturas, cobros, cartera, pedidos, resumen de la demanda, contactos, objetivos, incidencias,
--   acuerdos (Plantillas comerciales) y gestión comercial.
-- · Análisis de la demanda: el filtro común comercial._where añade «solo mis clientes» (sus funciones rápidas no
--   pasan por las reglas de las tablas); demanda_info y demanda_cuentas, igual.
-- · Los agentes no pueden subir, cambiar ni borrar documentos de Plantillas comerciales ni sus apartados.
-- Idempotente: se puede ejecutar más de una vez. Requiere la 78 (delegados), la 96 (estructura comercial) y la 101.
-- OJO: si se vuelve a ejecutar la 69 o la 78 (redefinen comercial._where), hay que repetir esta después.
-- =====================================================================
begin;

create table if not exists comercial.usuarios_perfil (
  usuario_id         uuid primary key references core.usuarios(id) on delete cascade,
  tipo               text not null check (tipo in ('agente','delegado')),
  agente             text,              -- agente agrupado (comercial.clientes_agente_g.agente, en mayúsculas)
  delegado           text,              -- comercial.delegados.nombre
  solo_sus_clientes  boolean not null default false,   -- solo delegados: false = ve todos los clientes
  actualizado        timestamptz not null default now(),
  usuario            text default (auth.jwt() ->> 'email'),
  constraint usp_datos check ((tipo = 'agente' and nullif(btrim(agente), '') is not null) or (tipo = 'delegado' and nullif(btrim(delegado), '') is not null))
);
alter table comercial.usuarios_perfil enable row level security;
grant select, insert, update, delete on comercial.usuarios_perfil to authenticated;
drop policy if exists usp_ver on comercial.usuarios_perfil;
create policy usp_ver on comercial.usuarios_perfil for select to authenticated using ((select core.es_admin()) or usuario_id = auth.uid());
drop policy if exists usp_editar on comercial.usuarios_perfil;
create policy usp_editar on comercial.usuarios_perfil for all to authenticated using ((select core.es_admin())) with check ((select core.es_admin()));
drop trigger if exists t_auditoria on comercial.usuarios_perfil;
create trigger t_auditoria after insert or update or delete on comercial.usuarios_perfil for each row execute function core.auditar();

-- ---------------------------------------------------------------------
-- Cuentas de cliente visibles para el usuario conectado (null = sin límite)
-- Misma regla que comercial.clientes_agente_g (agente a mano > agrupación de códigos > nombre de AX), leída de las
-- tablas base para no depender de las reglas de seguridad de la vista.
-- ---------------------------------------------------------------------
create or replace function comercial.mis_clientes() returns text[]
language plpgsql stable security definer set search_path = comercial, ax, core, public as $$
declare pf comercial.usuarios_perfil; r text[];
begin
  if auth.uid() is null or core.es_admin() then return null; end if;
  select * into pf from comercial.usuarios_perfil where usuario_id = auth.uid();
  if not found then return null; end if;
  if pf.tipo = 'delegado' and not pf.solo_sus_clientes then return null; end if;
  with ag as (
    select ca.cliente_id, upper(coalesce(comercial.agente_txt(m.agente), comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente)) as agente
    from ax.clientes_agente ca
    left join comercial.agentes_grupos g on g.agente = ca.agente
    left join comercial.clientes_agente_manual m on m.cliente_id = ca.cliente_id
    union all
    select m.cliente_id, upper(comercial.agente_txt(m.agente)) from comercial.clientes_agente_manual m
    where not exists (select 1 from ax.clientes_agente ca where ca.cliente_id = m.cliente_id)
  ), cli as (
    select ag.cliente_id from ag
    where ag.cliente_id is not null
      and ((pf.tipo = 'agente' and ag.agente = upper(btrim(pf.agente)))
        or (pf.tipo = 'delegado' and ag.agente in (select ad.agente from comercial.agentes_delegado ad where ad.delegado = pf.delegado)))
    union
    select c.cliente_cod from comercial.clientes c join comercial.grupos_comerciales gc on gc.grupo = c.grupo_tiendas
    where pf.tipo = 'delegado' and gc.delegado = pf.delegado
  )
  select coalesce(array_agg(distinct cli.cliente_id), '{}') into r from cli;
  return r;
end $$;
revoke all on function comercial.mis_clientes() from public, anon;
grant execute on function comercial.mis_clientes() to authenticated;

-- ¿El usuario conectado es un agente? (no edita Plantillas comerciales)
create or replace function comercial.es_agente() returns boolean
language sql stable security definer set search_path = comercial, core, public as $$
  select not core.es_admin() and exists (select 1 from comercial.usuarios_perfil where usuario_id = auth.uid() and tipo = 'agente');
$$;
revoke all on function comercial.es_agente() from public, anon;
grant execute on function comercial.es_agente() to authenticated;

-- Lista de agentes para elegir en Usuarios y permisos (solo administradores)
create or replace function comercial.perfil_agentes()
returns table (agente text, nombre text, clientes bigint)
language sql stable security definer set search_path = comercial, ax, core, public as $$
  select ca.agente, max(ca.agente_nombre), count(distinct ca.cliente_id)
  from comercial.clientes_agente_g ca
  where core.es_admin() and nullif(btrim(ca.agente), '') is not null
  group by ca.agente order by 1;
$$;
revoke all on function comercial.perfil_agentes() from public, anon;
grant execute on function comercial.perfil_agentes() to authenticated;

-- ---------------------------------------------------------------------
-- Reglas restrictivas: solo las filas de «mis clientes» (para quien no tiene límite, no cambia nada)
-- ---------------------------------------------------------------------
do $$
declare x record;
begin
  for x in select * from (values
      ('ax','pedidos_venta_diario','cliente_id'), ('comercial','demanda_mes','cliente_id'), ('ax','cartera_pendiente','cliente_id'),
      ('ax','clientes_agente','cliente_id'), ('ax','facturas_venta_lineas','cliente_cod'), ('tesoreria','facturas_clientes','cliente_cod'),
      ('tesoreria','gestion_cobro','cliente_cod'), ('comercial','clientes','cliente_cod'), ('comercial','crm_contactos','cliente_cod'),
      ('comercial','crm_objetivos','cliente_cod'), ('comercial','incidencias','cliente_cod'), ('comercial','clientes_grupos','cliente_id')
    ) v(esq, tabla, col)
  loop
    if to_regclass(format('%I.%I', x.esq, x.tabla)) is null then raise notice 'No existe %.%: se omite', x.esq, x.tabla; continue; end if;
    execute format('drop policy if exists mis_clientes on %I.%I', x.esq, x.tabla);
    execute format('create policy mis_clientes on %I.%I as restrictive for select to authenticated using ((select comercial.mis_clientes()) is null or %I = any((select comercial.mis_clientes())::text[]))', x.esq, x.tabla, x.col);
  end loop;
end $$;

-- Gestión comercial: filas de clientes solo si son suyos (las de clientes potenciales, como hasta ahora)
do $$
declare t text;
begin
  foreach t in array array['crm_gestiones','crm_tareas','crm_oportunidades'] loop
    execute format('drop policy if exists mis_clientes on comercial.%I', t);
    execute format('create policy mis_clientes on comercial.%I as restrictive for select to authenticated using ((select comercial.mis_clientes()) is null or cliente_cod is null or cliente_cod = any((select comercial.mis_clientes())::text[]))', t);
  end loop;
end $$;

-- Plantillas comerciales: documentos de todos los clientes, de los agentes (los generales y los suyos),
-- de sus clientes y de los grupos en los que tiene algún cliente
drop policy if exists mis_clientes on comercial.crm_documentos;
create policy mis_clientes on comercial.crm_documentos as restrictive for select to authenticated using (
  (select comercial.mis_clientes()) is null
  or ambito = 'general'
  or (ambito = 'agentes' and (agente is null or upper(btrim(agente)) = (select upper(btrim(p.agente)) from comercial.usuarios_perfil p where p.usuario_id = auth.uid())))
  or (ambito = 'cliente' and cliente_cod = any((select comercial.mis_clientes())::text[]))
  or (ambito = 'grupo' and grupo in (select c.grupo_tiendas from comercial.clientes c where c.cliente_cod = any((select comercial.mis_clientes())::text[]) and c.grupo_tiendas is not null))
);
-- Los agentes no suben, cambian ni borran documentos ni apartados
do $$
declare t text; op text;
begin
  foreach t in array array['crm_documentos','crm_apartados'] loop
    if to_regclass('comercial.' || t) is null then continue; end if;
    foreach op in array array['insert','update','delete'] loop
      execute format('drop policy if exists no_agentes_%s on comercial.%I', op, t);
      if op = 'insert' then
        execute format('create policy no_agentes_%s on comercial.%I as restrictive for insert to authenticated with check (not (select comercial.es_agente()))', op, t);
      else
        execute format('create policy no_agentes_%s on comercial.%I as restrictive for %s to authenticated using (not (select comercial.es_agente()))', op, t, op);
      end if;
    end loop;
  end loop;
end $$;
drop policy if exists crm_docs_no_agentes_subir on storage.objects;
create policy crm_docs_no_agentes_subir on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'crm-documentos' or not (select comercial.es_agente()));
drop policy if exists crm_docs_no_agentes_borrar on storage.objects;
create policy crm_docs_no_agentes_borrar on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'crm-documentos' or not (select comercial.es_agente()));

-- ---------------------------------------------------------------------
-- Lista de clientes de Plantillas comerciales (función con permisos propios): solo los suyos
-- ---------------------------------------------------------------------
create or replace function comercial.crm_clientes()
returns table (cliente_cod text, nombre text, nif text, grupo text, provincia text, agente text, ultima_factura date)
language sql stable security definer set search_path = comercial, ax, tesoreria, core as $$
  with mx as (
    select v.cliente_cod, v.nombre, v.nif, v.grupo, v.provincia from comercial.clientes_v v),
  f as (
    select distinct on (x.cliente_cod) x.cliente_cod, x.cliente as nombre, x.nif, x.shopgroup as grupo, x.provincia, x.agente, x.fecha
    from ax.facturas_venta_lineas x where coalesce(x.cliente_cod,'') <> ''
    order by x.cliente_cod, x.fecha desc, x.id desc),
  p as (
    select distinct on (x.cliente_id) x.cliente_id as cliente_cod, x.cliente_nombre as nombre, x.tipo_cliente as grupo, x.provincia_cliente as provincia
    from ax.pedidos_venta_diario x where coalesce(x.cliente_id,'') <> ''
    order by x.cliente_id, x.fecha desc, x.id desc),
  t as (
    select distinct on (x.cliente_cod) x.cliente_cod, x.cliente as nombre
    from tesoreria.facturas_clientes x where coalesce(x.cliente_cod,'') <> ''
    order by x.cliente_cod, x.fecha_factura desc nulls last),
  c as (select mx.cliente_cod from mx union select f.cliente_cod from f union select p.cliente_cod from p union select t.cliente_cod from t)
  select c.cliente_cod,
         coalesce(nullif(mx.nombre,''), nullif(f.nombre,''), nullif(p.nombre,''), t.nombre),
         coalesce(nullif(mx.nif,''), nullif(f.nif,'')),
         case when mx.cliente_cod is not null then mx.grupo
              else nullif(nullif(coalesce(nullif(f.grupo,''), nullif(p.grupo,'')), ''), 'NOGRUPO') end,
         coalesce(nullif(mx.provincia,''), nullif(f.provincia,''), nullif(p.provincia,'')), nullif(f.agente,''), f.fecha
  from c left join mx on mx.cliente_cod = c.cliente_cod left join f on f.cliente_cod = c.cliente_cod
         left join p on p.cliente_cod = c.cliente_cod left join t on t.cliente_cod = c.cliente_cod
  where core.puede('crm')
    and ((select comercial.mis_clientes()) is null or c.cliente_cod = any((select comercial.mis_clientes())::text[]));
$$;
revoke all on function comercial.crm_clientes() from public, anon;
grant execute on function comercial.crm_clientes() to authenticated;

-- ---------------------------------------------------------------------
-- Análisis de la demanda
-- ---------------------------------------------------------------------
-- 1) Filtro común: se renombra el actual (migración 78) y el nuevo le añade «solo mis clientes»
do $$
begin
  if to_regprocedure('comercial._where_base(jsonb)') is null then
    alter function comercial._where(jsonb) rename to _where_base;
  end if;
end $$;
create or replace function comercial._where(p jsonb) returns text language plpgsql stable as $$
declare w text := comercial._where_base(p); mc text[] := comercial.mis_clientes();
begin
  if mc is not null then w := w || format(' and cliente_id = any(%L::text[])', mc); end if;
  return w;
end $$;
grant execute on function comercial._where(jsonb) to authenticated;
grant execute on function comercial._where_base(jsonb) to authenticated;

-- 2) Años, fechas e importes de la cabecera: con límite, solo de sus clientes
create or replace function comercial.demanda_info()
returns table (anio int, desde date, hasta date, lineas bigint, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare mc text[] := comercial.mis_clientes();
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  if exists (select 1 from comercial.demanda_mes limit 1) then
    return query
    select r.anio,
           (select min(p.fecha_dia) from ax.pedidos_venta_diario p where p.fecha_dia >= make_date(r.anio, 1, 1) and p.fecha_dia < make_date(r.anio + 1, 1, 1)),
           (select max(p.fecha_dia) from ax.pedidos_venta_diario p where p.fecha_dia >= make_date(r.anio, 1, 1) and p.fecha_dia < make_date(r.anio + 1, 1, 1)),
           r.lin, r.imp
    from (select d.anio, sum(d.lineas)::bigint lin, round(sum(d.importe), 2) imp from comercial.demanda_mes d
          where mc is null or d.cliente_id = any(mc) group by 1) r
    order by 1;
  else
    return query
    select p.anio, min(p.fecha_dia), max(p.fecha_dia), count(*), round(sum(p.importe), 2) from ax.pedidos_venta_diario p
    where mc is null or p.cliente_id = any(mc) group by 1 order by 1;
  end if;
end $$;
grant execute on function comercial.demanda_info() to authenticated;

-- 3) Cuentas agrupadas de un cliente: solo si son suyas
create or replace function comercial.demanda_cuentas(principal text)
returns table (cliente_id text, nombre text, primera date, ultima date, anio int, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare mc text[] := comercial.mis_clientes();
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  return query
  select p.cliente_id, max(p.cliente_nombre), min(p.fecha_dia) filter (where p.importe > 0), max(p.fecha_dia) filter (where p.importe > 0),
         p.anio, round(sum(p.importe), 2)
  from ax.pedidos_venta_diario p where p.cliente_an = principal and (mc is null or p.cliente_id = any(mc))
  group by p.cliente_id, p.anio order by 1, 5;
end $$;

commit;

-- Comprobación: perfiles y, para quien lo ejecuta (administrador), sin límite (null)
select (select count(*) from comercial.usuarios_perfil) as perfiles, comercial.mis_clientes() is null as sin_limite_para_mi,
       (select count(*) from comercial.perfil_agentes()) as agentes_disponibles;
