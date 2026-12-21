-- Base de compras y gastos que lleva IVA español: por cuenta (grupos 6 y 7) y mes, lo que aparece en asientos
-- (facturas) que llevan IVA soportado nacional (472000000 al debe). Sirve para el % de compras y de gastos con
-- IVA de Presupuestos › Balance y tesorería. El IVA de importación (472000001) y el intracomunitario no cuentan.
create or replace view finanzas.v_cierre_base_iva with (security_invoker = true) as
with fac as (
  select anio, asiento from finanzas.v_cierre_apuntes
  where tipo = 'E' and cuenta = '472000000'
  group by anio, asiento having sum(importe) > 0
)
select a.anio, a.mes, a.cuenta, sum(a.importe) as base, count(distinct a.asiento) as facturas
from finanzas.v_cierre_apuntes a join fac f on f.anio = a.anio and f.asiento = a.asiento
where a.tipo = 'E' and a.cuenta ~ '^[67]'
group by a.anio, a.mes, a.cuenta;
grant select on finanzas.v_cierre_base_iva to authenticated;
