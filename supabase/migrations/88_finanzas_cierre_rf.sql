-- =====================================================================
-- 88 · Finanzas › Cierres internos › Rolling forecast
--   finanzas.cierre_rf  lo que se cambia en la previsión de los meses que faltan, por año, modo
--   («ppto» = sobre presupuesto, «real» = con datos actuales) y presupuesto elegido (0 = ninguno).
--   datos = { g: { <letra A…L>: { p: valor para todos los meses previstos, m: { <mes>: importe a mano } } } }
--   (en «ppto», p = % sobre el presupuesto; en «real», la variable: % o importe al mes; gastos en positivo).
-- Permiso: módulo «cierres» (ver) y «cierres» editar (cambiar la previsión).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.cierre_rf (
  anio            int    not null check (anio between 2020 and 2100),
  modo            text   not null check (modo in ('ppto','real')),
  presupuesto_id  bigint not null default 0,
  datos           jsonb  not null default '{}',
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid default auth.uid(),
  primary key (anio, modo, presupuesto_id)
);
alter table finanzas.cierre_rf enable row level security;
drop policy if exists crf_ver on finanzas.cierre_rf;
drop policy if exists crf_editar on finanzas.cierre_rf;
create policy crf_ver on finanzas.cierre_rf for select to authenticated using ((select core.puede('cierres')));
create policy crf_editar on finanzas.cierre_rf for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));
grant select, insert, update, delete on finanzas.cierre_rf to authenticated;
commit;

select count(*) as filas from finanzas.cierre_rf;
