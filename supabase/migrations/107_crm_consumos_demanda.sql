-- =====================================================================
-- 107 · CRM › Ficha de cliente › Análisis de consumos: elegir Demanda o Facturación (01/01/2027, petición de Juan)
-- Hasta ahora la pestaña solo leía las facturas de venta (ax.facturas_venta_lineas). Para ver también la demanda
-- (pedidos de venta, ax.pedidos_venta_diario) desde la ficha, esa tabla pasa a poder LEERSE con el permiso del CRM,
-- igual que las facturas y la cartera (migración 54), y también su registro de cargas (para saber hasta qué fecha llega).
-- El límite de «solo mis clientes» de agentes y delegados (102) se sigue aplicando: va en una regla restrictiva de la tabla.
-- Cargar o borrar pedidos sigue siendo del Análisis de la demanda. Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;

drop policy if exists pvd_ver_crm on ax.pedidos_venta_diario;
create policy pvd_ver_crm on ax.pedidos_venta_diario for select to authenticated using ((select core.puede('crm')));
-- Pedidos de un cliente por año (la ficha los pide así)
create index if not exists pvd_cliente_anio_idx on ax.pedidos_venta_diario (cliente_id, anio);

drop policy if exists cargas_fventa_ver_crm on core.cargas;
create policy cargas_fventa_ver_crm on core.cargas for select to authenticated
  using (tipo in ('facturas_venta','tesoreria_clientes','cartera','pedidos_venta') and core.puede('crm'));

commit;

-- Comprobación: años de pedidos cargados
select string_agg(distinct periodo, ', ' order by periodo) as anios_pedidos from core.cargas where tipo = 'pedidos_venta';
