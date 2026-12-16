-- 72 · Maestro datos › Agentes: agrupación de los códigos de agente (16/12/2026, petición de Juan)
--
-- Un mismo agente tiene varios códigos en AX (SALESGROUP) para distinguir la comisión de cada pedido (p. ej. tres
-- «Carlos Grima»). En los análisis de la demanda se agrupan en uno:
--  · Por defecto, los códigos con el mismo nombre (NAME_SalesGroup, sin distinguir mayúsculas ni espacios) son el mismo agente.
--  · En comercial.agentes_grupos se puede indicar a mano con qué agente se agrupa cada código (cuando el nombre no coincide
--    o para separar/unir otros). Lo edita el equipo en Comercial › Maestro datos › Agentes.
-- La vista comercial.clientes_agente_g da el agente agrupado de cada cliente, y las funciones de la demanda que leían
-- ax.clientes_agente pasan a leerla (filtro Agente, ranking por agentes, estado de clientes, nuevos/recuperados, cartera).
-- Requiere la 69 (ax.clientes_agente). Si más adelante se vuelve a ejecutar la 69 o la 70, hay que volver a ejecutar esta.
begin;

create table if not exists comercial.agentes_grupos (
  agente      text primary key,            -- código de AX (SALESGROUP)
  grupo       text not null,               -- agente con el que se agrupa
  actualizado timestamptz not null default now(),
  usuario     text default (auth.jwt() ->> 'email')
);
alter table comercial.agentes_grupos enable row level security;
drop policy if exists agentes_grupos_ver on comercial.agentes_grupos;
create policy agentes_grupos_ver on comercial.agentes_grupos for select to authenticated
  using ((select core.puede('demanda')) or (select core.puede('maestro_comercial')));
drop policy if exists agentes_grupos_editar on comercial.agentes_grupos;
create policy agentes_grupos_editar on comercial.agentes_grupos for all to authenticated
  using ((select core.puede('maestro_comercial','editar'))) with check ((select core.puede('maestro_comercial','editar')));
grant select, insert, update, delete on comercial.agentes_grupos to authenticated;

-- nombre «limpio»: sin espacios de más
create or replace function comercial.agente_txt(t text) returns text language sql immutable as $$
  select nullif(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g'), '') $$;

-- Agente agrupado de cada cliente (misma forma que ax.clientes_agente; agente_cod = código de AX)
create or replace view comercial.clientes_agente_g with (security_invoker = true) as
  select ca.cliente_id,
         upper(coalesce(comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente)) as agente,
         coalesce(comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente) as agente_nombre,
         ca.agente as agente_cod, ca.comercial, ca.tipo_cliente, ca.pais, ca.ambito, ca.provincia, ca.carga_id
  from ax.clientes_agente ca
  left join comercial.agentes_grupos g on g.agente = ca.agente;
grant select on comercial.clientes_agente_g to authenticated;

-- La vista del agente y delegado actuales y las funciones de la demanda pasan a usar el agente agrupado
create or replace view comercial.cliente_actual with (security_invoker = true) as
  select c.cliente_id, c.agente, c.agente_nombre, d.delegado
  from comercial.clientes_agente_g c
  left join lateral (select x.delegado from ax.pedidos_venta_diario x
                     where x.cliente_id = c.cliente_id and x.delegado is not null order by x.fecha desc limit 1) d on true;
grant select on comercial.cliente_actual to authenticated;

do $$
declare f record; def text;
begin
  for f in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'comercial' and p.prosrc like '%ax.clientes_agente%'
  loop
    def := pg_get_functiondef(f.oid);
    execute replace(def, 'ax.clientes_agente', 'comercial.clientes_agente_g');
  end loop;
end $$;

-- Lista para el maestro: cada código de agente con su nombre en AX, la agrupación y sus clientes y pedidos de 12 meses
create or replace function comercial.agentes_lista()
returns table (agente text, nombre text, grupo text, agrupado text, clientes bigint, importe_12m numeric, ultimo date)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  return query
  with c as (select ca.agente cod, max(comercial.agente_txt(ca.agente_nombre)) nom, count(*) n from ax.clientes_agente ca
             where ca.agente is not null group by 1),
  v as (select ca.agente cod, sum(p.importe) imp, max(p.fecha_dia) ult
        from ax.pedidos_venta_diario p join ax.clientes_agente ca using (cliente_id)
        where p.fecha_dia > (select max(fecha_dia) from ax.pedidos_venta_diario) - interval '12 months' group by 1)
  select c.cod, c.nom, g.grupo, coalesce(comercial.agente_txt(g.grupo), c.nom, c.cod), c.n, round(coalesce(v.imp, 0), 2), v.ult
  from c left join v using (cod) left join comercial.agentes_grupos g on g.agente = c.cod
  union all   -- códigos agrupados a mano que ya no tienen clientes
  select g.agente, null, g.grupo, g.grupo, 0, 0, null from comercial.agentes_grupos g where g.agente not in (select cod from c);
end $$;
grant execute on function comercial.agentes_lista() to authenticated;
commit;
