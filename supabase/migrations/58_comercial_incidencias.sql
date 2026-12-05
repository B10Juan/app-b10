-- =====================================================================
-- APP B10 · Comercial › Incidencias SAT (v0.50.0)
-- Hoja «INCIDENCIAS» del Excel b10_Incidencias_v200 de AX (expedientes de incidencia y sus órdenes de trabajo).
-- Una fila por línea: expediente › orden de trabajo › artículo. Un expediente puede tener varias líneas,
-- por eso la app cuenta expedientes distintos (no filas) y suma las unidades.
-- Se sustituye entero en cada carga (el fichero trae todo el histórico desde 2024).
-- Permisos: módulo «incidencias» (ver/editar) y, solo lectura, el CRM (pestaña Incidencias de la ficha del cliente).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create schema if not exists comercial;
grant usage on schema comercial to authenticated;

insert into core.modulos (codigo, nombre, grupo, orden) values ('incidencias','Incidencias SAT','Comercial',48)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

create table if not exists comercial.incidencias (
  id                  bigint generated always as identity primary key,
  carga_id            bigint references core.cargas(id) on delete cascade,
  expediente          text not null,  -- Código del expediente (Exp26/000953)
  estado_expediente   text,           -- Estado Expediente (Cerrado, En Orden de trabajo, Expediente abierto…)
  fecha_aviso         date,           -- Fecha de apertura (aviso del cliente)
  fecha_creacion      date not null,  -- Fecha creación (alta del expediente en AX)
  fecha_cierre_exp    date,           -- Fecha cierre Expediente (1900-01-01 en AX = vacía)
  creado_por          text,           -- Creado por (persona del SAT)
  cliente_cod         text,           -- Cliente Código (5 dígitos, como en el maestro de clientes)
  cliente             text,           -- Cliente Nombre
  grupo_cliente       text,           -- Grupo de cliente (LM, GAMMA… NOGRUPO = sin grupo)
  particular_cod      text,           -- Particular Código (vacío = no es un particular)
  particular          text,           -- Nombre Particular
  provincia_particular text,          -- Provincia del Particular
  uen                 text,           -- UEN(ds)
  familia             text,           -- FAMILY(ds)
  articulo            text,           -- Código de artículo / ConfigID
  descripcion         text,           -- Desc.Artículo
  cantidad            numeric,        -- Cantidad
  pedido_venta        text,           -- SalesID
  departamento        text,           -- Motivo Incidencia (Transporte, Producción, Comercial, Almacén, Compras)
  agencia             text,           -- dlvmode(ds) (agencia de transporte)
  motivo              text,           -- Motivo OT (Rotura, Atención comercial…)
  solucion            text,           -- Solución (Abono cliente, Reposición sin cargo…)
  garantia            boolean,        -- Garantía
  fecha_adquisicion   date,           -- Fecha adquisición
  orden_trabajo       text,           -- Orden de trabajo (Ord26/001065)
  modo_resolucion     text,           -- Modo de resolución
  estado_ot           text,           -- Estado OT (Abierto / Cerrado)
  fecha_cierre_ot     date,           -- Fecha de cierre OT
  importe_interno     numeric,        -- Importe factura interno
  obs_fact_interna    text,           -- Observaciones facturación interna
  importe_sat         numeric,        -- Importe factura SAT
  obs_fact_sat        text,           -- Observaciones facturación SAT
  tecnico             text,           -- Tecnico Asignado
  grupo_ventas        text,           -- Grupo de ventas (agente)
  responsable_ventas  text,           -- Responsable Grupo de ventas (delegado)
  fecha_modificacion  timestamptz,    -- Fecha Ultima Modificación
  observaciones       text,           -- Observaciones Expediente
  id_claims           text            -- IDClaimsDB
);
create index if not exists inc_fecha_idx on comercial.incidencias (fecha_creacion);
create index if not exists inc_cliente_idx on comercial.incidencias (cliente_cod);

alter table comercial.incidencias enable row level security;
grant select, insert, delete on comercial.incidencias to authenticated;
grant usage on all sequences in schema comercial to authenticated;
drop policy if exists inc_ver on comercial.incidencias;
create policy inc_ver on comercial.incidencias for select to authenticated
  using ((select core.puede('incidencias')) or (select core.puede('crm')));
drop policy if exists inc_cargar on comercial.incidencias;
create policy inc_cargar on comercial.incidencias for all to authenticated
  using ((select core.puede('incidencias','editar'))) with check ((select core.puede('incidencias','editar')));

-- Registro de cargas
drop policy if exists cargas_inc_insertar on core.cargas;
create policy cargas_inc_insertar on core.cargas for insert to authenticated
  with check (tipo = 'incidencias' and core.puede('incidencias','editar'));
drop policy if exists cargas_inc_ver on core.cargas;
create policy cargas_inc_ver on core.cargas for select to authenticated
  using (tipo = 'incidencias' and (core.puede('incidencias') or core.puede('crm')));

commit;

select count(*) as filas, count(distinct expediente) as expedientes, min(fecha_creacion) as desde, max(fecha_creacion) as hasta
from comercial.incidencias;
