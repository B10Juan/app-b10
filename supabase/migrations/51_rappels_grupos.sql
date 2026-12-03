-- 51 · Rappels: lista de grupos de clientes (SHOPGROUPID) que existen en las facturas de venta,
-- para elegir el grupo al crear una ficha en lugar de escribirlo.
-- Devuelve los grupos del año pedido y del anterior (al empezar un año todavía no hay facturas),
-- con los clientes y la facturación de cada año. Respeta los permisos de la tabla (security invoker).
create or replace function comercial.rappel_grupos(p_anio int)
returns table (shopgroup text, clientes int, importe numeric, clientes_ant int, importe_ant numeric)
language sql stable security invoker set search_path = ''
as $$
  select l.shopgroup,
         count(distinct l.cliente_cod) filter (where l.anio = p_anio)::int,
         coalesce(sum(l.importe) filter (where l.anio = p_anio), 0),
         count(distinct l.cliente_cod) filter (where l.anio = p_anio - 1)::int,
         coalesce(sum(l.importe) filter (where l.anio = p_anio - 1), 0)
  from ax.facturas_venta_lineas l
  where l.anio in (p_anio, p_anio - 1) and nullif(trim(l.shopgroup), '') is not null
  group by l.shopgroup
  order by l.shopgroup;
$$;
revoke all on function comercial.rappel_grupos(int) from public;
grant execute on function comercial.rappel_grupos(int) to authenticated;
