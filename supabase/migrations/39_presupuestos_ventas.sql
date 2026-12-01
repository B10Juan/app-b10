-- =====================================================================
-- APP B10 · Finanzas › Presupuestos · VENTAS
--  pto_ventas: importe anual del presupuesto y días laborables de cada mes; el importe de cada mes es
--              anual × días del mes / días del año.
--  pto_ventas_uen: reparto por unidad de negocio en % (con sublíneas, p. ej. Baño › Exentas). pct vacío (null) =
--              «resto»: 100 % menos las demás líneas del mismo nivel.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.pto_ventas (
  presupuesto_id bigint primary key references finanzas.presupuestos(id) on delete cascade,
  importe_anual  numeric not null default 0,
  dias           numeric[] not null default '{0,0,0,0,0,0,0,0,0,0,0,0}',
  constraint pto_ventas_dias check (cardinality(dias) = 12)
);
create table if not exists finanzas.pto_ventas_uen (
  id             bigint generated always as identity primary key,
  presupuesto_id bigint not null references finanzas.presupuestos(id) on delete cascade,
  padre_id       bigint references finanzas.pto_ventas_uen(id) on delete cascade,
  nombre         text not null,
  pct            numeric,          -- null = resto del nivel
  orden          int not null default 0
);
create index if not exists pto_ventas_uen_idx on finanzas.pto_ventas_uen (presupuesto_id);

drop trigger if exists t_tocar on finanzas.pto_ventas;
create trigger t_tocar after insert or update or delete on finanzas.pto_ventas for each row execute function finanzas.tocar_presupuesto();
drop trigger if exists t_tocar on finanzas.pto_ventas_uen;
create trigger t_tocar after insert or update or delete on finanzas.pto_ventas_uen for each row execute function finanzas.tocar_presupuesto();

alter table finanzas.pto_ventas enable row level security;
alter table finanzas.pto_ventas_uen enable row level security;
grant select, insert, update, delete on finanzas.pto_ventas, finanzas.pto_ventas_uen to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
drop policy if exists ptov_ver on finanzas.pto_ventas;
create policy ptov_ver on finanzas.pto_ventas for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ptov_editar on finanzas.pto_ventas;
create policy ptov_editar on finanzas.pto_ventas for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
drop policy if exists ptou_ver on finanzas.pto_ventas_uen;
create policy ptou_ver on finanzas.pto_ventas_uen for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ptou_editar on finanzas.pto_ventas_uen;
create policy ptou_editar on finanzas.pto_ventas_uen for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

-- Copiar un presupuesto: también las ventas y su reparto por unidad de negocio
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
    insert into finanzas.pto_gastos (presupuesto_id, grupo, cuenta, descripcion, base_anual, base_tipo, base_mes, usar_detalle, pct, importe_manual, comentario, orden)
    values (v_id, g.grupo, g.cuenta, g.descripcion, g.base_anual, g.base_tipo, g.base_mes, g.usar_detalle, g.pct, g.importe_manual, g.comentario, g.orden) returning id into v_g;
    insert into finanzas.pto_gastos_detalle (gasto_id, proveedor, concepto, importe_anual, nota, orden)
    select v_g, proveedor, concepto, importe_anual, nota, orden from finanzas.pto_gastos_detalle where gasto_id = g.id;
  end loop;
  insert into finanzas.pto_ventas (presupuesto_id, importe_anual, dias)
  select v_id, importe_anual, dias from finanzas.pto_ventas where presupuesto_id = p_origen;
  -- primero las líneas sin padre, luego las sublíneas (con el id nuevo del padre)
  for u in select * from finanzas.pto_ventas_uen where presupuesto_id = p_origen order by (padre_id is not null), id loop
    insert into finanzas.pto_ventas_uen (presupuesto_id, padre_id, nombre, pct, orden)
    values (v_id, case when u.padre_id is null then null else (mapa ->> u.padre_id::text)::bigint end, u.nombre, u.pct, u.orden) returning id into v_u;
    mapa := mapa || jsonb_build_object(u.id::text, v_u);
  end loop;
  return v_id;
end $$;
commit;

select 'ventas del presupuesto creadas' as ok;
