-- =====================================================================
-- APP B10 · Finanzas › Presupuestos: cuenta de resultados ANALÍTICA real por cuenta y mes (cierres contables)
-- Origen: hoja «Combinar1» de «Cierre AAAA.xlsx», agrupación «TABLA ESTRUCTURAS» G1/G2 ANALITICA y columna
-- «Importe PyG» (ingresos en positivo, gastos en negativo). Se excluye el asiento «Cierre del ejercicio».
-- Sirve para comparar el Resumen analítico del presupuesto con el cierre real.
-- Los datos NO van en este repositorio: se cargan aparte (un año entero se sustituye en cada carga).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.real_pyg (
  id             bigint generated always as identity primary key,
  anio           int  not null,
  mes            int  not null check (mes between 1 and 12),
  g1             text,          -- A. Importe de la cifra de negocio, C. Consumos, F. Costes de personal estructura…
  g2             text,          -- 1. Ventas, 1. M.O.E, 2. Alquieres…
  cuenta         text not null,
  cuenta_nombre  text,
  importe        numeric not null   -- Importe PyG: ingresos +, gastos -
);
create index if not exists real_pyg_idx on finanzas.real_pyg (anio, g1);

alter table finanzas.real_pyg enable row level security;
grant select, insert, update, delete on finanzas.real_pyg to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
drop policy if exists rp_ver on finanzas.real_pyg;
create policy rp_ver on finanzas.real_pyg for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists rp_editar on finanzas.real_pyg;
create policy rp_editar on finanzas.real_pyg for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
commit;

select 'finanzas.real_pyg creado' as ok;
