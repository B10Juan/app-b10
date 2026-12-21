-- =====================================================================
-- APP B10 · Finanzas › Presupuestos: BALANCE Y TESORERÍA PREVISIONAL (Fase 2)
-- · pto_balance: hipótesis de balance de cada presupuesto (días de cobro y pago, IVA, existencias, capex, caja mínima,
--   coste del circulante, impuesto, rappels…) en jsonb, y los gastos financieros (J) y el impuesto (L) mensuales que calcula
--   la pestaña «Balance y tesorería», para que la cuenta de resultados del presupuesto los muestre.
-- · v_cierre_dh47: debe y haber por mes de las cuentas 47 (IVA soportado y repercutido, retenciones, Seguridad Social),
--   para sugerir las hipótesis con los datos reales de Cierres.
-- · copiar_presupuesto copia también las hipótesis (no los importes calculados).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.pto_balance (
  presupuesto_id  bigint primary key references finanzas.presupuestos(id) on delete cascade,
  hip             jsonb not null default '{}',
  j_mes           numeric[],
  l_mes           numeric[],
  calculado_en    timestamptz,
  actualizado_en  timestamptz not null default now()
);
alter table finanzas.pto_balance enable row level security;
grant select, insert, update, delete on finanzas.pto_balance to authenticated;
drop policy if exists ptob_ver on finanzas.pto_balance;
create policy ptob_ver on finanzas.pto_balance for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ptob_editar on finanzas.pto_balance;
create policy ptob_editar on finanzas.pto_balance for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

create or replace view finanzas.v_cierre_dh47 with (security_invoker = on) as
select a.anio, a.mes, a.cuenta, sum(greatest(a.importe, 0)) as debe, sum(greatest(-a.importe, 0)) as haber
from finanzas.v_cierre_apuntes a where a.cuenta like '47%' and a.tipo = 'E'
group by a.anio, a.mes, a.cuenta;
grant select on finanzas.v_cierre_dh47 to authenticated;

CREATE OR REPLACE FUNCTION finanzas.copiar_presupuesto(p_origen bigint, p_anio integer, p_nombre text, p_descripcion text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'finanzas'
AS $function$
declare v_id bigint; o record; g record; v_g bigint; u record; v_u bigint; mapa jsonb := '{}';
begin
  if not core.puede('presupuestos','editar') then raise exception 'Sin permiso para crear presupuestos'; end if;
  select * into o from finanzas.presupuestos where id = p_origen;
  if not found then raise exception 'No existe el presupuesto de origen'; end if;
  insert into finanzas.presupuestos (anio, nombre, descripcion, ipc_pct, incremento_pct, origen_id)
  values (p_anio, trim(p_nombre), p_descripcion, o.ipc_pct, o.incremento_pct, p_origen) returning id into v_id;
  insert into finanzas.pto_personas (presupuesto_id, codigo, nombre, clasificacion, departamento, ref_periodo, bruto_ref, ss_ref, tipo_ss_pct, ss_fija, incremento_pct, bruto_manual, meses, importes_mes, comentario, orden)
  select v_id, codigo, nombre, clasificacion, departamento, ref_periodo, bruto_ref, ss_ref, tipo_ss_pct, ss_fija, incremento_pct, bruto_manual, meses, importes_mes, comentario, orden
  from finanzas.pto_personas where presupuesto_id = p_origen;
  for g in select * from finanzas.pto_gastos where presupuesto_id = p_origen loop
    insert into finanzas.pto_gastos (presupuesto_id, grupo, cuenta, descripcion, base_anual, base_tipo, base_mes, usar_detalle, pct, importe_manual, comentario, orden, distrib, distrib_pct)
    values (v_id, g.grupo, g.cuenta, g.descripcion, g.base_anual, g.base_tipo, g.base_mes, g.usar_detalle, g.pct, g.importe_manual, g.comentario, g.orden, g.distrib, g.distrib_pct) returning id into v_g;
    insert into finanzas.pto_gastos_detalle (gasto_id, proveedor, concepto, importe_anual, nota, orden)
    select v_g, proveedor, concepto, importe_anual, nota, orden from finanzas.pto_gastos_detalle where gasto_id = g.id;
  end loop;
  insert into finanzas.pto_ventas (presupuesto_id, importe_anual, dias, consumo_pct, consumo_mes, mod_pct, mod_mes, transporte_pct, transporte_mes, comision_pct, comision_mes, promocion_pct, promocion_mes, amort_anual, extra_mes, reparto, estac_pct, mod_reparto)
  select v_id, importe_anual, dias, consumo_pct, consumo_mes, mod_pct, mod_mes, transporte_pct, transporte_mes, comision_pct, comision_mes, promocion_pct, promocion_mes, amort_anual, extra_mes, reparto, estac_pct, mod_reparto from finanzas.pto_ventas where presupuesto_id = p_origen;
  insert into finanzas.pto_extraordinarios (presupuesto_id, cuenta, nombre, importe_anual)
  select v_id, cuenta, nombre, importe_anual from finanzas.pto_extraordinarios where presupuesto_id = p_origen;
  insert into finanzas.pto_balance (presupuesto_id, hip)
  select v_id, hip from finanzas.pto_balance where presupuesto_id = p_origen;
  for u in select * from finanzas.pto_ventas_uen where presupuesto_id = p_origen order by (padre_id is not null), id loop
    insert into finanzas.pto_ventas_uen (presupuesto_id, padre_id, nombre, pct, orden)
    values (v_id, case when u.padre_id is null then null else (mapa ->> u.padre_id::text)::bigint end, u.nombre, u.pct, u.orden) returning id into v_u;
    mapa := mapa || jsonb_build_object(u.id::text, v_u);
  end loop;
  return v_id;
end $function$;
commit;
notify pgrst, 'reload schema';
select 'balance de presupuestos listo' as ok;
