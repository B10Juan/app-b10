-- =====================================================================
-- APP B10 · Finanzas › Presupuestos: RESULTADOS EXTRAORDINARIOS POR CUENTA
-- Importe anual por cuenta contable del grupo K (las de finanzas.cierre_cuentas con g1 «K. Resultados extraordinarios»),
-- repartido a partes iguales en los 12 meses. Se suma a lo que se escriba a mano mes a mes (pto_ventas.extra_mes).
-- importe_anual en positivo: las cuentas 7xx suman (ingreso) y las demás restan (gasto).
-- copiar_presupuesto copia también estas líneas. Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.pto_extraordinarios (
  id              bigint generated always as identity primary key,
  presupuesto_id  bigint not null references finanzas.presupuestos(id) on delete cascade,
  cuenta          text not null,
  nombre          text,
  importe_anual   numeric not null default 0,
  actualizado_en  timestamptz not null default now(),
  unique (presupuesto_id, cuenta)
);
alter table finanzas.pto_extraordinarios enable row level security;
grant select, insert, update, delete on finanzas.pto_extraordinarios to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
drop policy if exists ptoe_ver on finanzas.pto_extraordinarios;
create policy ptoe_ver on finanzas.pto_extraordinarios for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ptoe_editar on finanzas.pto_extraordinarios;
create policy ptoe_editar on finanzas.pto_extraordinarios for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

drop trigger if exists t_tocar on finanzas.pto_extraordinarios;
create trigger t_tocar after insert or update or delete on finanzas.pto_extraordinarios for each row execute function finanzas.tocar_presupuesto();

CREATE OR REPLACE FUNCTION finanzas.copiar_presupuesto(p_origen bigint, p_anio integer, p_nombre text, p_descripcion text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'finanzas'
AS $$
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
  for u in select * from finanzas.pto_ventas_uen where presupuesto_id = p_origen order by (padre_id is not null), id loop
    insert into finanzas.pto_ventas_uen (presupuesto_id, padre_id, nombre, pct, orden)
    values (v_id, case when u.padre_id is null then null else (mapa ->> u.padre_id::text)::bigint end, u.nombre, u.pct, u.orden) returning id into v_u;
    mapa := mapa || jsonb_build_object(u.id::text, v_u);
  end loop;
  return v_id;
end $$;
commit;
notify pgrst, 'reload schema';
select 'extraordinarios por cuenta listos' as ok;
