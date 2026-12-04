-- =====================================================================
-- APP B10 · CRM › Tabla de clientes: pestañas de la ficha del cliente (v0.43.0)
--   Facturas        → ax.facturas_venta_lineas (líneas de factura de venta; se cargan en Rappels)
--   Pendiente cobro → tesoreria.facturas_clientes (CustTransOpen; se carga en Cobros de clientes)
--                     y tesoreria.gestion_cobro (acciones de cobro, solo para consultarlas)
--   Cartera         → ax.cartera_pendiente (pedidos pendientes de servir; se carga en Análisis de la demanda)
--   Acuerdos        → comercial.crm_documentos (ya legible con el permiso del CRM, migraciones 43-44)
-- Estas tablas pasan a poder LEERSE también con el permiso del CRM, igual que el registro de cargas
-- de cada una (para saber hasta qué fecha llegan los datos). Cargar o borrar sigue siendo de su módulo.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;

-- Facturas de venta
drop policy if exists fvl_ver_crm on ax.facturas_venta_lineas;
create policy fvl_ver_crm on ax.facturas_venta_lineas for select to authenticated using ((select core.puede('crm')));
-- Búsqueda de las facturas de un cliente por año (ya existe fvl_cliente_idx: cliente_cod, anio, mes)
create index if not exists fvl_cliente_idx on ax.facturas_venta_lineas (cliente_cod, anio, mes);

-- Facturas pendientes de cobro y gestión del cobro
drop policy if exists fc_ver_crm on tesoreria.facturas_clientes;
create policy fc_ver_crm on tesoreria.facturas_clientes for select to authenticated using ((select core.puede('crm')));
create index if not exists fc_cliente_idx on tesoreria.facturas_clientes (cliente_cod);
drop policy if exists gc_ver_crm on tesoreria.gestion_cobro;
create policy gc_ver_crm on tesoreria.gestion_cobro for select to authenticated using ((select core.puede('crm')));

-- Cartera de pedidos pendientes de servir
drop policy if exists cartera_ver_crm on ax.cartera_pendiente;
create policy cartera_ver_crm on ax.cartera_pendiente for select to authenticated using ((select core.puede('crm')));
create index if not exists cartera_cliente_idx on ax.cartera_pendiente (cliente_id);

-- Registro de cargas de esas tablas
drop policy if exists cargas_fventa_ver_crm on core.cargas;
create policy cargas_fventa_ver_crm on core.cargas for select to authenticated
  using (tipo in ('facturas_venta','tesoreria_clientes','cartera') and core.puede('crm'));

commit;

select (select count(*) from ax.facturas_venta_lineas) as lineas_factura,
       (select string_agg(distinct anio::text, ', ' order by anio::text) from ax.facturas_venta_lineas) as anios,
       (select count(*) from tesoreria.facturas_clientes) as pendientes_cobro,
       (select count(*) from ax.cartera_pendiente) as lineas_cartera;
