-- 73 · Análisis de la demanda: «Comparativo años anteriores» solo con la tabla resumen (16/12/2026)
-- Con datos reales daba «statement timeout» (57014). Causa: la regla de seguridad de comercial.demanda_mes (y la de
-- ax.clientes_agente) llamaba a core.puede() en cada fila; ahora se evalúa una sola vez por consulta, como en
-- ax.pedidos_venta_diario desde la migración 16. Además:
--  · demanda_mes guarda el último día con compra de cada fila (ultimo_dia), y
--  · los clientes perdidos se calculan con la tabla resumen, sin leer las líneas de pedido;
--  · las dos funciones comprueban el permiso una vez y leen sin pasar por las reglas fila a fila (security definer).
begin;

-- 1) Reglas de seguridad evaluadas una vez por consulta
drop policy if exists demanda_mes_ver on comercial.demanda_mes;
create policy demanda_mes_ver on comercial.demanda_mes for select to authenticated using ((select core.puede('demanda')));
drop policy if exists clientes_agente_ver on ax.clientes_agente;
create policy clientes_agente_ver on ax.clientes_agente for select to authenticated using ((select core.puede('demanda')));
drop policy if exists clientes_agente_cargar on ax.clientes_agente;
create policy clientes_agente_cargar on ax.clientes_agente for all to authenticated
  using ((select core.puede('demanda','editar'))) with check ((select core.puede('demanda','editar')));
do $$ begin
  if to_regclass('comercial.agentes_grupos') is not null then
    execute 'drop policy if exists agentes_grupos_ver on comercial.agentes_grupos';
    execute $p$create policy agentes_grupos_ver on comercial.agentes_grupos for select to authenticated
             using ((select core.puede('demanda')) or (select core.puede('maestro_comercial')))$p$;
  end if;
end $$;

-- 2) Último día con compra en la tabla resumen
alter table comercial.demanda_mes add column if not exists ultimo_dia date;
create index if not exists demanda_mes_cli_anio_idx on comercial.demanda_mes (cliente_id, anio, mes);

create or replace function comercial.demanda_mes_refrescar(p_anio int default null)
returns int language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int;
begin
  if not core.puede('demanda','editar') then raise exception 'Sin permiso para actualizar la demanda'; end if;
  delete from comercial.demanda_mes where p_anio is null or anio = p_anio;
  insert into comercial.demanda_mes (anio, mes, cliente_id, cliente_nombre, uen, familia, producto, tipo_cliente, pais, provincia_envio,
                                     provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, importe, cantidad, lineas, ultimo_dia)
  select anio, mes, cliente_id, max(cliente_nombre), uen, familia, producto, tipo_cliente, pais, provincia_envio,
         provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, sum(importe), sum(cantidad), count(*),
         max(fecha_dia) filter (where importe > 0)
  from ax.pedidos_venta_diario
  where p_anio is null or anio = p_anio
  group by anio, mes, cliente_id, uen, familia, producto, tipo_cliente, pais, provincia_envio, provincia_cliente, zona, origen, top,
           pais_envio_cod, provincia_envio_cod, cp_envio;
  get diagnostics n = row_count;
  return n;
end $$;

-- se rehace entera (ahora con ultimo_dia)
delete from comercial.demanda_mes;
insert into comercial.demanda_mes (anio, mes, cliente_id, cliente_nombre, uen, familia, producto, tipo_cliente, pais, provincia_envio,
                                   provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, importe, cantidad, lineas, ultimo_dia)
select anio, mes, cliente_id, max(cliente_nombre), uen, familia, producto, tipo_cliente, pais, provincia_envio,
       provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, sum(importe), sum(cantidad), count(*),
       max(fecha_dia) filter (where importe > 0)
from ax.pedidos_venta_diario
group by anio, mes, cliente_id, uen, familia, producto, tipo_cliente, pais, provincia_envio, provincia_cliente, zona, origen, top,
         pais_envio_cod, provincia_envio_cod, cp_envio;
analyze comercial.demanda_mes;

-- 3) Totales por año y mes
create or replace function comercial.demanda_anios(p jsonb, anios int[])
returns table (anio int, mes int, importe numeric, unidades numeric, clientes bigint)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  return query execute format($q$
    with m as (select d.anio, d.mes, d.cliente_id, sum(d.importe) imp, sum(d.cantidad) uds from comercial.demanda_mes d
               where %s and d.anio = any(%L::int[]) group by 1, 2, 3)
    select m.anio, m.mes, round(sum(m.imp), 2), sum(m.uds), count(*) filter (where m.imp > 0 and coalesce(m.cliente_id, '') <> '')
    from m group by 1, 2
    union all   -- mes 0 = el año entero (los clientes con compra no se pueden sumar por meses)
    select a.anio, 0, round(sum(a.imp), 2), sum(a.uds), count(*) filter (where a.imp > 0 and coalesce(a.cliente_id, '') <> '')
    from (select m.anio, m.cliente_id, sum(m.imp) imp, sum(m.uds) uds from m group by 1, 2) a group by 1
  $q$, comercial._where(p - 'anios' - 'meses' - 'semanas' - 'hasta'), anios);
end $$;

-- 4) Clientes perdidos (más de 2 años sin comprar a la fecha ref), con la tabla resumen
create or replace function comercial.demanda_perdidos_anios(p jsonb, ref date, anios int[])
returns table (cliente_id text, cliente_nombre text, agente text, tipo_cliente text, pais text, ultimo date, dias int, importe_12m numeric, por_anio jsonb, total numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare ag text := case when to_regclass('comercial.clientes_agente_g') is not null then 'comercial.clientes_agente_g' else 'ax.clientes_agente' end;
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  return query execute format($q$
    with d as (select d.cliente_id, d.anio, d.mes, d.importe, d.ultimo_dia, d.cliente_nombre, d.tipo_cliente, d.pais
               from comercial.demanda_mes d where %1$s and coalesce(d.cliente_id, '') <> '' and make_date(d.anio, d.mes, 1) <= %2$L::date),
    u as (select d.cliente_id, max(d.ultimo_dia) ult, max(d.cliente_nombre) nom from d group by 1
          having max(d.ultimo_dia) < %2$L::date - interval '24 months'),
    a as (select d.cliente_id, d.anio, sum(d.importe) imp from d join u using (cliente_id) where d.anio = any(%3$L::int[]) group by 1, 2),
    i as (select d.cliente_id, sum(d.importe) imp, max(d.tipo_cliente) tc, max(d.pais) pa from d join u using (cliente_id)
          where make_date(d.anio, d.mes, 1) > (u.ult - interval '12 months') group by 1)
    select u.cliente_id, u.nom, coalesce(ca.agente_nombre, ca.agente), coalesce(ca.tipo_cliente, i.tc), coalesce(i.pa, ca.pais), u.ult, (%2$L::date - u.ult)::int,
           round(i.imp, 2), coalesce((select jsonb_object_agg(a.anio, round(a.imp, 2)) from a where a.cliente_id = u.cliente_id), '{}'::jsonb),
           round(coalesce((select sum(a.imp) from a where a.cliente_id = u.cliente_id), 0), 2)
    from u left join i using (cliente_id) left join %4$s ca using (cliente_id)
  $q$, comercial._where(p - 'anios' - 'meses' - 'semanas' - 'hasta'), ref, anios, ag);
end $$;
grant execute on function comercial.demanda_anios(jsonb, int[]) to authenticated;
grant execute on function comercial.demanda_perdidos_anios(jsonb, date, int[]) to authenticated;
commit;
