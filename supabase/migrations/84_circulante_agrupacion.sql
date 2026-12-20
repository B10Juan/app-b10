-- =====================================================================
-- APP B10 · Financiación › Circulante · Agrupación a mano de una cuenta
-- fin_circulante.tipo: si está relleno, la cuenta se agrupa ahí en lugar de en su tipo del cierre (deuda2).
-- El límite de cada línea pasa a ser el del CRM Financiero (tesoreria.bco_productos); fin_circulante.limite deja de usarse.
-- Idempotente.
-- =====================================================================
alter table finanzas.fin_circulante add column if not exists tipo text;
insert into finanzas.fin_circulante (cuenta, tipo) values ('520003301','Póliza Crédito'), ('520800000','Deuda por efectos descontados')
on conflict (cuenta) do update set tipo = excluded.tipo, actualizado_en = now();
notify pgrst, 'reload schema';
select 'agrupación de circulante lista' as ok;
