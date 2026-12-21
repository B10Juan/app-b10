-- 90 · Ventas con IVA español: se quitan de las facturas de venta los apuntes anulados o reclasificados después en un
--   asiento sin cliente por el mismo importe en la misma cuenta (p. ej. la venta del inmueble, facturada por la 701000001
--   y pasada a la 771000000: 600.000 € sin IVA que bajaban el %). La vista de compras y gastos queda como en la 89.
--   Ya aplicada.
create or replace view finanzas.v_cierre_base_iva_rep with (security_invoker = true) as
with ap as (select anio, mes, asiento, cuenta, importe from finanzas.v_cierre_apuntes where tipo = 'E'),
fac as (select anio, asiento, coalesce(sum(importe) filter (where cuenta = '477000000'), 0) < 0 as con_iva
        from ap where cuenta ~ '^43' or cuenta = '477000000' group by anio, asiento having bool_or(cuenta ~ '^43')),
anu as (select distinct a.anio, a.cuenta, a.importe from ap a where a.cuenta ~ '^7' and not exists (select 1 from fac f where f.anio = a.anio and f.asiento = a.asiento))
select a.anio, a.mes, a.cuenta, -sum(a.importe) filter (where f.con_iva) as base, count(distinct a.asiento) filter (where f.con_iva) as facturas,
       -sum(a.importe) as base_fact, count(distinct a.asiento) as facturas_tot
from ap a join fac f on f.anio = a.anio and f.asiento = a.asiento
where a.cuenta ~ '^7' and not exists (select 1 from anu n where n.anio = a.anio and n.cuenta = a.cuenta and n.importe = -a.importe)
group by a.anio, a.mes, a.cuenta;
grant select on finanzas.v_cierre_base_iva_rep to authenticated;
