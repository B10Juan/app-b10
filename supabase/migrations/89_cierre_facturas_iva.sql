-- 89 · Facturas con IVA español por cuenta y mes (Presupuestos › Balance y tesorería, % de ventas, compras y gastos con IVA).
--   v_cierre_base_iva     (grupos 6 y 7): facturas = asientos con proveedor o acreedor 40x-41x; con IVA = además 472000000 al debe.
--   v_cierre_base_iva_rep (grupo 7): facturas = asientos con cliente 43x; con IVA = además 477000000 al haber.
--   base = importe en facturas con IVA español; base_fact = importe en todas las facturas. Sustituye la vista de la 87. Ya aplicada.
create or replace view finanzas.v_cierre_base_iva with (security_invoker = true) as
with ap as (select anio, mes, asiento, cuenta, importe from finanzas.v_cierre_apuntes where tipo = 'E'),
fac as (select anio, asiento, bool_or(cuenta = '472000000') and sum(importe) filter (where cuenta = '472000000') > 0 as con_iva
        from ap where cuenta ~ '^4[01]' or cuenta = '472000000' group by anio, asiento having bool_or(cuenta ~ '^4[01]'))
select a.anio, a.mes, a.cuenta, sum(a.importe) filter (where f.con_iva) as base, count(distinct a.asiento) filter (where f.con_iva) as facturas,
       sum(a.importe) as base_fact, count(distinct a.asiento) as facturas_tot
from ap a join fac f on f.anio = a.anio and f.asiento = a.asiento
where a.cuenta ~ '^[67]'
group by a.anio, a.mes, a.cuenta;
grant select on finanzas.v_cierre_base_iva to authenticated;
create or replace view finanzas.v_cierre_base_iva_rep with (security_invoker = true) as
with ap as (select anio, mes, asiento, cuenta, importe from finanzas.v_cierre_apuntes where tipo = 'E'),
fac as (select anio, asiento, coalesce(sum(importe) filter (where cuenta = '477000000'), 0) < 0 as con_iva
        from ap where cuenta ~ '^43' or cuenta = '477000000' group by anio, asiento having bool_or(cuenta ~ '^43'))
select a.anio, a.mes, a.cuenta, -sum(a.importe) filter (where f.con_iva) as base, count(distinct a.asiento) filter (where f.con_iva) as facturas,
       -sum(a.importe) as base_fact, count(distinct a.asiento) as facturas_tot
from ap a join fac f on f.anio = a.anio and f.asiento = a.asiento
where a.cuenta ~ '^7'
group by a.anio, a.mes, a.cuenta;
grant select on finanzas.v_cierre_base_iva_rep to authenticated;
