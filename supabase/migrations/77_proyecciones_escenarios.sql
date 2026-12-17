-- =====================================================================
-- APP B10 · Finanzas › Presupuestos › Proyecciones: ESCENARIOS
-- Varias proyecciones por año base, como en Presupuestos: una es el escenario base (con el que se comparan las demás)
-- y una puede marcarse como oficial. Requiere la migración 76.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
alter table finanzas.proyecciones add column if not exists es_base boolean not null default false;
alter table finanzas.proyecciones add column if not exists oficial boolean not null default false;
notify pgrst, 'reload schema';
select 'escenarios de proyecciones listos' as ok;
