-- =====================================================================
-- 96 · Comercial › Maestro datos › Estructura comercial (23/12/2026, petición de Juan)
-- Base del presupuesto de ventas: de qué delegado cuelga cada grupo, agente y cliente.
--  · comercial.grupos_comerciales: grupo de clientes (SHOPGROUPID) → se presupuesta como grupo o por sus agentes, y su
--    delegado. NOGRUPO no es un grupo: sus clientes van siempre en el presupuesto de los agentes.
--  · comercial.agentes_estado: agentes dados de baja y agentes nuevos que todavía no están en AX (p. ej. José Cabeza).
--  · comercial.clientes_agente_manual: agente puesto a mano a un cliente (sin agente en AX, o con uno de baja). Manda sobre
--    el de AX y no se pierde al volver a cargar el Excel. El agente puede ser un delegado, si lleva él al cliente.
--  · comercial.clientes_agente_g (agente de cada cliente, migración 72) tiene en cuenta el agente puesto a mano: lo usan
--    el Análisis de la demanda y la cartera. Mismas columnas que antes.
--  · comercial.estructura_comercial(anio): todo lo que pinta la pantalla, en una sola llamada.
-- Requiere la 72, la 78 y la 91. Se puede ejecutar más de una vez. Si se vuelve a ejecutar la 72, hay que repetir esta.
-- =====================================================================
begin;

create table if not exists comercial.grupos_comerciales (
  grupo        text primary key check (btrim(grupo) <> '' and upper(btrim(grupo)) <> 'NOGRUPO'),
  modo         text check (modo in ('grupo','agentes')),     -- vacío = sin definir
  delegado     text references comercial.delegados (nombre) on update cascade on delete restrict,
  actualizado  timestamptz not null default now(),
  usuario      text default (auth.jwt() ->> 'email')
);
create index if not exists grc_delegado_idx on comercial.grupos_comerciales (delegado);

create table if not exists comercial.agentes_estado (
  agente       text primary key,             -- nombre del agente agrupado, en mayúsculas (clientes_agente_g.agente)
  nombre       text not null check (btrim(nombre) <> ''),
  baja         boolean not null default false,
  alta_app     boolean not null default false,   -- añadido en la app: todavía no está en AX
  actualizado  timestamptz not null default now(),
  usuario      text default (auth.jwt() ->> 'email')
);

create table if not exists comercial.clientes_agente_manual (
  cliente_id   text primary key,             -- cuenta de AX
  agente       text not null check (btrim(agente) <> ''),    -- nombre del agente
  actualizado  timestamptz not null default now(),
  usuario      text default (auth.jwt() ->> 'email')
);

do $$ declare t text; begin
  foreach t in array array['comercial.grupos_comerciales','comercial.agentes_estado','comercial.clientes_agente_manual'] loop
    execute format('alter table %s enable row level security', t);
    execute format('grant select, insert, update, delete on %s to authenticated', t);
    execute format('drop policy if exists ec_ver on %s', t);
    execute format('create policy ec_ver on %s for select to authenticated using ((select core.puede(''demanda'')) or (select core.puede(''maestro_comercial'')))', t);
    execute format('drop policy if exists ec_editar on %s', t);
    execute format('create policy ec_editar on %s for all to authenticated using ((select core.puede(''maestro_comercial'',''editar''))) with check ((select core.puede(''maestro_comercial'',''editar'')))', t);
    execute format('drop trigger if exists t_auditoria on %s', t);
    execute format('create trigger t_auditoria after insert or update or delete on %s for each row execute function core.auditar()', t);
  end loop;
end $$;

-- Agente de cada cliente: el puesto a mano; si no, el de AX con sus códigos agrupados
create or replace view comercial.clientes_agente_g with (security_invoker = true) as
  select ca.cliente_id,
         upper(coalesce(comercial.agente_txt(m.agente), comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente)) as agente,
         coalesce(comercial.agente_txt(m.agente), comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente) as agente_nombre,
         ca.agente as agente_cod, ca.comercial, ca.tipo_cliente, ca.pais, ca.ambito, ca.provincia, ca.carga_id
  from ax.clientes_agente ca
  left join comercial.agentes_grupos g on g.agente = ca.agente
  left join comercial.clientes_agente_manual m on m.cliente_id = ca.cliente_id
  union all   -- clientes con agente a mano que no están en la hoja ClienteConPais
  select m.cliente_id, upper(comercial.agente_txt(m.agente)), comercial.agente_txt(m.agente), null, null, null, null, null, null, null
  from comercial.clientes_agente_manual m
  where not exists (select 1 from ax.clientes_agente ca where ca.cliente_id = m.cliente_id);
grant select on comercial.clientes_agente_g to authenticated;

-- Pone (o quita, si p_agente viene vacío) el agente de unos clientes. Si el cliente tiene varias cuentas agrupadas, a todas.
create or replace function comercial.clientes_asignar_agente(p_cuentas text[], p_agente text)
returns int language plpgsql security definer set search_path = comercial, ax, public as $$
declare ag text := comercial.agente_txt(p_agente); ctas text[]; n int;
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para asignar agentes'; end if;
  ctas := array(select distinct btrim(c) from unnest(p_cuentas) c where nullif(btrim(c), '') is not null
                union select x.cliente_id from comercial.clientes_grupos x
                      where x.grupo in (select y.grupo from comercial.clientes_grupos y where y.cliente_id = any(p_cuentas)));
  if ag is null then
    delete from comercial.clientes_agente_manual where cliente_id = any(ctas);
    get diagnostics n = row_count; return n;
  end if;
  if exists (select 1 from comercial.agentes_estado e where e.agente = upper(ag) and e.baja) then
    raise exception 'El agente % está dado de baja', ag; end if;
  insert into comercial.clientes_agente_manual (cliente_id, agente) select c, ag from unnest(ctas) c
    on conflict (cliente_id) do update set agente = excluded.agente, actualizado = now(), usuario = auth.jwt() ->> 'email';
  get diagnostics n = row_count;
  -- un delegado que lleva clientes directamente es su propio agente: cuelga de sí mismo
  insert into comercial.agentes_delegado (agente, delegado)
    select upper(ag), d.nombre from comercial.delegados d where upper(comercial.agente_txt(d.nombre)) = upper(ag)
    on conflict (agente) do nothing;
  return n;
end $$;

-- Todo lo de la pantalla. v = pedidos del año p_anio; w = los del año anterior. Clientes con pedidos en alguno de los dos.
create or replace function comercial.estructura_comercial(p_anio int)
returns jsonb language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare r jsonb;
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  with cg as materialized (select * from comercial.clientes_agente_g),
  dm as (
    select d.cliente_id c, max(d.cliente_nombre) nom,
           (array_agg(coalesce(nullif(btrim(d.tipo_cliente), ''), 'NOGRUPO') order by d.anio desc, d.mes desc))[1] g,
           round(coalesce(sum(d.importe) filter (where d.anio = p_anio), 0), 2) v,
           round(coalesce(sum(d.importe) filter (where d.anio = p_anio - 1), 0), 2) w, max(d.ultimo_dia) u
    from comercial.demanda_mes d where d.anio in (p_anio, p_anio - 1) and coalesce(d.cliente_id, '') <> '' group by 1),
  cl as (
    select dm.c, dm.nom, dm.g, dm.v, dm.w, dm.u, cg.agente ag, (m.cliente_id is not null) man,
           coalesce(comercial.agente_txt(gr.grupo), comercial.agente_txt(ax.agente_nombre), ax.agente) ax
    from dm left join cg on cg.cliente_id = dm.c left join comercial.clientes_agente_manual m on m.cliente_id = dm.c
    left join ax.clientes_agente ax on ax.cliente_id = dm.c left join comercial.agentes_grupos gr on gr.agente = ax.agente),
  nom as (   -- un nombre por agente: el que más clientes tienen
    select distinct on (agente) agente, agente_nombre from (select agente, agente_nombre, count(*) n from cg where agente is not null group by 1, 2) x
    order by agente, n desc, agente_nombre),
  cod as (select upper(coalesce(comercial.agente_txt(gr.grupo), comercial.agente_txt(a.agente_nombre), a.agente)) agente, array_agg(distinct a.agente) cods
          from ax.clientes_agente a left join comercial.agentes_grupos gr on gr.agente = a.agente where a.agente is not null group by 1),
  k as (select agente from nom union select agente from comercial.agentes_estado union select agente from comercial.agentes_delegado),
  ag as (select k.agente, coalesce(e.nombre, nom.agente_nombre, k.agente) nombre, coalesce(cod.cods, '{}') codigos,
                ad.delegado, coalesce(e.baja, false) baja, coalesce(e.alta_app, false) alta
         from k left join nom using (agente) left join cod using (agente) left join comercial.agentes_estado e using (agente)
         left join comercial.agentes_delegado ad using (agente))
  select jsonb_build_object('anio', p_anio,
    'delegados', (select coalesce(jsonb_agg(nombre order by nombre), '[]') from comercial.delegados),
    'grupos',    (select coalesce(jsonb_agg(jsonb_build_object('grupo', grupo, 'modo', modo, 'delegado', delegado)), '[]') from comercial.grupos_comerciales),
    'agentes',   (select coalesce(jsonb_agg(to_jsonb(ag)), '[]') from ag),
    'clientes',  (select coalesce(jsonb_agg(to_jsonb(cl)), '[]') from cl)) into r;
  return r;
end $$;
grant execute on function comercial.clientes_asignar_agente(text[], text) to authenticated;
grant execute on function comercial.estructura_comercial(int) to authenticated;
commit;

select 'estructura comercial creada' as ok;
