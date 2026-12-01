-- =====================================================================
-- APP B10 · Finanzas › Presupuestos: gasto REAL por cuenta, proveedor y mes (cuentas 62x)
-- Origen: hoja «Combinar1» de los ficheros «Cierre AAAA.xlsx» (LedgerTrans de AX + ajustes de Excel), columna
-- «Importe PyG» con el signo cambiado (gasto en positivo). Se excluye el asiento «Cierre del ejercicio».
-- Sirve para comparar en Gastos de explotación el presupuesto con el real de los dos años anteriores.
-- Los datos NO van en este repositorio: se cargan aparte (un año entero se sustituye en cada carga).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.real_gastos (
  id             bigint generated always as identity primary key,
  anio           int  not null,
  mes            int  not null check (mes between 1 and 12),
  cuenta         text not null,
  cuenta_nombre  text,
  proveedor      text,          -- NAME del apunte («Ajustes Excel» para los ajustes sin proveedor)
  analitica      text,          -- TABLA ESTRUCTURAS.G2 ANALITICA (2. Alquileres, 3, Comisiones, 4. Promociones…)
  origen         text,          -- AX / Excel
  importe        numeric not null   -- gasto en positivo
);
create index if not exists real_gastos_idx on finanzas.real_gastos (anio, cuenta);

-- Una fila por año cargado: de qué fichero sale y hasta qué mes se considera cerrado
create table if not exists finanzas.real_cargas (
  anio        int primary key,
  fichero     text,
  hasta_mes   int check (hasta_mes between 1 and 12),
  filas       int,
  nota        text,
  cargado_en  timestamptz not null default now()
);

alter table finanzas.real_gastos enable row level security;
alter table finanzas.real_cargas enable row level security;
grant select, insert, update, delete on finanzas.real_gastos, finanzas.real_cargas to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
drop policy if exists rg_ver on finanzas.real_gastos;
create policy rg_ver on finanzas.real_gastos for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists rg_editar on finanzas.real_gastos;
create policy rg_editar on finanzas.real_gastos for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
drop policy if exists rc_ver on finanzas.real_cargas;
create policy rc_ver on finanzas.real_cargas for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists rc_editar on finanzas.real_cargas;
create policy rc_editar on finanzas.real_cargas for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
commit;

select 'finanzas.real_gastos creado' as ok;
