-- 68 · Análisis de la demanda › pestaña «Cartera» (13/12/2026, petición de Juan)
-- Cartera de pedidos pendientes de servir: hoja «CarteraPendiente» del Excel Diario_Demanda_Cartera (tabla
-- ax.cartera_pendiente, la misma que se ve en la ficha del cliente del CRM).
-- comercial.cartera_lineas(p) devuelve las líneas de la cartera con los mismos filtros que la pestaña Inicio:
--   · agente, UEN, familia, producto y cliente salen de la propia línea de cartera;
--   · grupo de cliente (SHOPGROUPID), delegado, zona, país y provincia no vienen en la hoja de cartera: se toman del
--     pedido más reciente del cliente en el diario de pedidos (ax.pedidos_venta_diario).
-- Importe = importe pendiente (REMAIN LINEAMOUNT); la pantalla agrupa por mes, cliente y pedido.
begin;
create index if not exists pvd_cli_fecha_idx on ax.pedidos_venta_diario (cliente_id, fecha desc);

create or replace function comercial.cartera_lineas(p jsonb)
returns table (pedido text, linea numeric, pedido_cliente text, cliente_id text, cliente_nombre text,
               agente text, agente_nombre text, tipo_cliente text, delegado text, zona text, pais text, provincia text,
               uen text, familia text, producto text, articulo_id text, descripcion text, almacen text,
               cantidad numeric, pendiente numeric, importe_pendiente numeric, fecha_pedido date, fecha_entrega date)
language sql stable security invoker as $$
  with cl as (select distinct c.cliente_id from ax.cartera_pendiente c where c.cliente_id is not null),
  atr as (
    select cl.cliente_id, a.tipo_cliente, a.delegado, a.zona, a.pais, a.provincia_envio
    from cl left join lateral (
      select d.tipo_cliente, d.delegado, d.zona, d.pais, d.provincia_envio
      from ax.pedidos_venta_diario d where d.cliente_id = cl.cliente_id order by d.fecha desc limit 1) a on true
  )
  select c.pedido, c.linea, c.pedido_cliente, c.cliente_id, c.cliente_nombre, c.grupo_comercial, c.grupo_comercial_nombre,
         a.tipo_cliente, a.delegado, a.zona, a.pais, a.provincia_envio, c.uen, c.familia, c.producto,
         c.articulo_id, coalesce(c.articulo_nombre, c.descripcion), c.almacen, c.cantidad, c.pendiente, c.importe_pendiente,
         c.fecha_pedido::date, c.fecha_entrega_solicitada
  from ax.cartera_pendiente c left join atr a using (cliente_id)
  where comercial._en(p, 'grupo', c.grupo_comercial) and comercial._en(p, 'tipo_cliente', a.tipo_cliente)
    and comercial._en(p, 'delegado', a.delegado) and comercial._en(p, 'zona', a.zona) and comercial._en(p, 'pais', a.pais)
    and comercial._en(p, 'provincia', a.provincia_envio) and comercial._en(p, 'uen', c.uen) and comercial._en(p, 'familia', c.familia)
    and comercial._en(p, 'producto', c.producto) and comercial._en(p, 'cliente', c.cliente_id)
$$;

grant execute on function comercial.cartera_lineas(jsonb) to authenticated;
commit;
