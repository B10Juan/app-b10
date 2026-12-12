-- 61 · Costes de ETT desde la contabilidad (12/12/2026, petición de Juan)
-- Antes salían de tesoreria.facturas_proveedores (Tesoreria.xlsx, que traía también las facturas pagadas).
-- Pagos a proveedores pasa a cargarse con las transacciones abiertas de AX (solo lo pendiente), así que los costes
-- de ETT se toman de los apuntes contables (Cierres, carga vigente de cada año):
--   · cuentas: las del grupo 6 cuyo nombre contiene «ETT» o «E.T.T» como palabra (hoy, 640400001 «Personal Directo E.T.T»);
--   · empresa: el nombre corto de rrhh.ett_proveedores si el proveedor del apunte (NAME) lo contiene (Noawork, Interim);
--     si es una ETT nueva que aún no está dada de alta, sale con el nombre del proveedor del apunte (no se pierde el coste).
-- Se mantienen las mismas columnas de la vista.
create or replace view rrhh.v_ett_facturas as
select a.id,
       coalesce(p.nombre, nullif(trim(a.nombre), ''), 'ETT sin proveedor')   as empresa_ett,
       a.nombre                                                               as proveedor,
       a.asiento                                                              as factura,
       a.texto                                                                as concepto,
       a.fecha                                                                as fecha_factura,
       make_date(a.anio, a.mes, 1)                                            as periodo,
       round(a.importe * (1 + coalesce(p.iva_pct, 21)/100), 2)                as importe_total,
       a.importe                                                              as base_imponible,
       null::date                                                             as vencimiento,
       null::boolean                                                          as pagada
from finanzas.cierre_apuntes a
join finanzas.cierre_cargas  c  on c.anio = a.anio and c.carga = a.carga
left join finanzas.cierre_cuentas cu on cu.anio = a.anio and cu.cuenta = a.cuenta
left join lateral (select e.nombre, e.iva_pct from rrhh.ett_proveedores e
                   where upper(coalesce(a.nombre, '')) like '%' || upper(e.nombre) || '%' limit 1) p on true
where (select core.puede('rrhh')) and a.tipo = 'E' and a.cuenta like '6%'
  and (cu.nombre ~* '(^|[^a-z])e\.?t\.?t\.?([^a-z]|$)' or a.cuenta = '640400001');   -- la 640400001 siempre, por si su nombre no estuviera cargado
