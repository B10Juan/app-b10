-- =====================================================================
-- APP B10 · Finanzas › Presupuestos
-- Coste de cada persona por meses: se parte del coste mensual calculado (bruto + SS) y cada mes se puede cambiar
-- (p. ej. una baja hasta abril). importes_mes = 12 importes de coste empresa; un elemento vacío (null) = el calculado.
-- Mes calculado = coste_mes × fracción del mes que entra en «meses» (12 = todos; 9 = de enero a septiembre).
-- Coste anual = suma de los 12 meses. Sin importes_mes, igual que antes: coste_mes × meses.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
alter table finanzas.pto_personas add column if not exists importes_mes numeric[];
alter table finanzas.pto_personas drop constraint if exists pto_personas_importes_mes;
alter table finanzas.pto_personas add constraint pto_personas_importes_mes check (importes_mes is null or cardinality(importes_mes) = 12);

drop view if exists finanzas.v_pto_personas;
drop view if exists finanzas.v_pto_personas_totales;

create view finanzas.v_pto_personas with (security_invoker = on) as
select l.*, x.bruto_pto, x.ss_pto, x.bruto_pto + x.ss_pto as coste_mes, a.coste_anual
from finanzas.pto_personas l
join finanzas.presupuestos p on p.id = l.presupuesto_id
cross join lateral (select coalesce(l.bruto_manual, l.bruto_ref * (1 + coalesce(l.incremento_pct, p.incremento_pct) / 100)) as b) b
cross join lateral (select b.b as bruto_pto, case when l.ss_fija then l.ss_ref else b.b * l.tipo_ss_pct / 100 end as ss_pto) x
cross join lateral (select case when l.importes_mes is null then (x.bruto_pto + x.ss_pto) * l.meses
  else (select sum(coalesce(l.importes_mes[i], (x.bruto_pto + x.ss_pto) * greatest(0, least(1, l.meses - (i - 1))))) from generate_series(1, 12) i) end as coste_anual) a;

-- Totales por departamento para quien tiene «presupuestos» pero no «rrhh». Con importes por mes, el bruto anual se
-- reparte en la misma proporción bruto / (bruto + SS) que el coste calculado.
create view finanzas.v_pto_personas_totales as
select v.presupuesto_id, v.clasificacion, coalesce(v.departamento, 'Sin departamento') as departamento,
       count(*) as personas,
       sum(case when v.coste_mes = 0 then 0 else v.coste_anual * v.bruto_pto / v.coste_mes end) as bruto_anual,
       sum(v.coste_anual) as coste_anual
from (select l.presupuesto_id, l.clasificacion, l.departamento, x.bruto_pto, x.bruto_pto + x.ss_pto as coste_mes,
             case when l.importes_mes is null then (x.bruto_pto + x.ss_pto) * l.meses
               else (select sum(coalesce(l.importes_mes[i], (x.bruto_pto + x.ss_pto) * greatest(0, least(1, l.meses - (i - 1))))) from generate_series(1, 12) i) end as coste_anual
      from finanzas.pto_personas l
      join finanzas.presupuestos p on p.id = l.presupuesto_id
      cross join lateral (select coalesce(l.bruto_manual, l.bruto_ref * (1 + coalesce(l.incremento_pct, p.incremento_pct) / 100)) as b) b
      cross join lateral (select b.b as bruto_pto, case when l.ss_fija then l.ss_ref else b.b * l.tipo_ss_pct / 100 end as ss_pto) x) v
where (select core.puede('presupuestos'))
group by 1, 2, 3;

grant select on finanzas.v_pto_personas, finanzas.v_pto_personas_totales to authenticated;

-- Copiar un presupuesto: también los importes por mes de cada persona
create or replace function finanzas.copiar_presupuesto(p_origen bigint, p_anio int, p_nombre text, p_descripcion text default null)
returns bigint language plpgsql security definer set search_path = finanzas as $$
declare v_id bigint; o record; g record; v_g bigint;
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
    insert into finanzas.pto_gastos (presupuesto_id, grupo, cuenta, descripcion, base_anual, base_tipo, base_mes, usar_detalle, pct, importe_manual, comentario, orden)
    values (v_id, g.grupo, g.cuenta, g.descripcion, g.base_anual, g.base_tipo, g.base_mes, g.usar_detalle, g.pct, g.importe_manual, g.comentario, g.orden) returning id into v_g;
    insert into finanzas.pto_gastos_detalle (gasto_id, proveedor, concepto, importe_anual, nota, orden)
    select v_g, proveedor, concepto, importe_anual, nota, orden from finanzas.pto_gastos_detalle where gasto_id = g.id;
  end loop;
  return v_id;
end $$;
commit;

select 'importes por mes de personas creados' as ok;
