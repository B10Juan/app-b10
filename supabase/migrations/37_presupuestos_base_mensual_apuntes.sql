-- =====================================================================
-- APP B10 · Finanzas › Presupuestos
--  1) Base de cada cuenta de gastos ANUAL o a partir del importe de un MES (× 12), como en el Excel de presupuesto.
--     base_anual sigue siendo el importe anual que usan los cálculos; si base_tipo = 'mensual', base_mes × 12.
--  2) Apuntes reales de las cuentas 62x por proveedor, asiento y texto (para el desglose por meses de cada cuenta).
--     Origen: hoja «Combinar1» de «Cierre AAAA.xlsx» (Importe PyG, sin el asiento de cierre). Datos aparte, no en el repo.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
alter table finanzas.pto_gastos add column if not exists base_tipo text not null default 'anual';
alter table finanzas.pto_gastos add column if not exists base_mes numeric;
alter table finanzas.pto_gastos drop constraint if exists pto_gastos_base_tipo;
alter table finanzas.pto_gastos add constraint pto_gastos_base_tipo check (base_tipo in ('anual','mensual'));

create table if not exists finanzas.real_apuntes (
  id         bigint generated always as identity primary key,
  anio       int  not null,
  mes        int  not null check (mes between 1 and 12),
  cuenta     text not null,
  proveedor  text,
  asiento    text,          -- VOUCHER
  texto      text,          -- TXT
  importe    numeric not null   -- Importe PyG (gasto en negativo, como en la contabilidad)
);
create index if not exists real_apuntes_idx on finanzas.real_apuntes (anio, cuenta);
alter table finanzas.real_apuntes enable row level security;
grant select, insert, update, delete on finanzas.real_apuntes to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
drop policy if exists ra_ver on finanzas.real_apuntes;
create policy ra_ver on finanzas.real_apuntes for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ra_editar on finanzas.real_apuntes;
create policy ra_editar on finanzas.real_apuntes for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

-- Copiar un presupuesto: también el tipo de base (anual / mensual)
create or replace function finanzas.copiar_presupuesto(p_origen bigint, p_anio int, p_nombre text, p_descripcion text default null)
returns bigint language plpgsql security definer set search_path = finanzas as $$
declare v_id bigint; o record; g record; v_g bigint;
begin
  if not core.puede('presupuestos','editar') then raise exception 'Sin permiso para crear presupuestos'; end if;
  select * into o from finanzas.presupuestos where id = p_origen;
  if not found then raise exception 'No existe el presupuesto de origen'; end if;
  insert into finanzas.presupuestos (anio, nombre, descripcion, ipc_pct, incremento_pct, origen_id)
  values (p_anio, trim(p_nombre), p_descripcion, o.ipc_pct, o.incremento_pct, p_origen) returning id into v_id;
  insert into finanzas.pto_personas (presupuesto_id, codigo, nombre, clasificacion, departamento, ref_periodo, bruto_ref, ss_ref, tipo_ss_pct, ss_fija, incremento_pct, bruto_manual, meses, comentario, orden)
  select v_id, codigo, nombre, clasificacion, departamento, ref_periodo, bruto_ref, ss_ref, tipo_ss_pct, ss_fija, incremento_pct, bruto_manual, meses, comentario, orden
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

select 'base mensual y apuntes reales creados' as ok;
