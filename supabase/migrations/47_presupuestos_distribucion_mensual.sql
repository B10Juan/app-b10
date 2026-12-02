-- =====================================================================
-- APP B10 · Finanzas › Presupuestos · DISTRIBUCIÓN MENSUAL de los gastos de explotación
-- distrib: 'constante' (todos los meses iguales), 'personalizada' (distrib_pct: 12 % que pone el usuario) o
-- 'anterior' / 'anterior2' (los % de cada mes del gasto real en la cuenta del año anterior o de dos años antes; el año
-- anterior suele estar incompleto al hacer el presupuesto).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
alter table finanzas.pto_gastos add column if not exists distrib text not null default 'constante';
alter table finanzas.pto_gastos add column if not exists distrib_pct numeric[];
alter table finanzas.pto_gastos drop constraint if exists pto_gastos_distrib;
alter table finanzas.pto_gastos add constraint pto_gastos_distrib check (distrib in ('constante','personalizada','anterior','anterior2'));
alter table finanzas.pto_gastos drop constraint if exists pto_gastos_distrib_pct;
alter table finanzas.pto_gastos add constraint pto_gastos_distrib_pct check (distrib_pct is null or cardinality(distrib_pct) = 12);

-- Copiar un presupuesto: también la distribución mensual de cada cuenta de gastos
create or replace function finanzas.copiar_presupuesto(p_origen bigint, p_anio int, p_nombre text, p_descripcion text default null)
returns bigint language plpgsql security definer set search_path = finanzas as $$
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
  insert into finanzas.pto_ventas (presupuesto_id, importe_anual, dias, consumo_pct, consumo_mes, mod_pct, mod_mes, transporte_pct, transporte_mes, comision_pct, comision_mes, promocion_pct, promocion_mes)
  select v_id, importe_anual, dias, consumo_pct, consumo_mes, mod_pct, mod_mes, transporte_pct, transporte_mes, comision_pct, comision_mes, promocion_pct, promocion_mes from finanzas.pto_ventas where presupuesto_id = p_origen;
  for u in select * from finanzas.pto_ventas_uen where presupuesto_id = p_origen order by (padre_id is not null), id loop
    insert into finanzas.pto_ventas_uen (presupuesto_id, padre_id, nombre, pct, orden)
    values (v_id, case when u.padre_id is null then null else (mapa ->> u.padre_id::text)::bigint end, u.nombre, u.pct, u.orden) returning id into v_u;
    mapa := mapa || jsonb_build_object(u.id::text, v_u);
  end loop;
  return v_id;
end $$;
commit;

select 'distribución mensual de gastos creada' as ok;
