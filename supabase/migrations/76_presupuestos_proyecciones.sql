-- =====================================================================
-- APP B10 · Finanzas › Presupuestos › PROYECCIONES a varios años
-- Una proyección parte de un presupuesto (año base) y proyecta N años siguientes.
-- proy_lineas guarda, para cada partida (clave) y año, la hipótesis que se ha escrito:
--   modo 'pct'  = % de incremento sobre el año anterior (ventas, personal de estructura, gastos, amortizaciones…)
--   modo 'pctv' = % sobre las ventas del año (costes variables: consumos, M.O.D, costes de ventas)
--   modo 'abs'  = importe anual escrito a mano (en positivo; los gastos se restan solos)
--   dist        = reparto mensual (12 pesos que suman 1); vacío = el reparto del año base de esa partida.
-- Si se cambian los meses, el anual pasa a ser su suma (modo 'abs') y dist su reparto: siempre manda lo último que se cambia.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.proyecciones (
  id              bigint generated always as identity primary key,
  nombre          text not null,
  descripcion     text,
  presupuesto_id  bigint not null references finanzas.presupuestos(id) on delete cascade,
  anios           int not null default 3 check (anios between 1 and 10),
  creado_por      uuid default auth.uid(),
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);
create table if not exists finanzas.proy_lineas (
  id             bigint generated always as identity primary key,
  proyeccion_id  bigint not null references finanzas.proyecciones(id) on delete cascade,
  anio           int not null,
  clave          text not null,
  modo           text not null check (modo in ('pct','pctv','abs')),
  valor          numeric,
  dist           numeric[] check (dist is null or cardinality(dist) = 12),
  actualizado_en timestamptz not null default now(),
  unique (proyeccion_id, anio, clave)
);
create index if not exists proy_lineas_proy on finanzas.proy_lineas (proyeccion_id);

alter table finanzas.proyecciones enable row level security;
alter table finanzas.proy_lineas  enable row level security;
grant select, insert, update, delete on finanzas.proyecciones, finanzas.proy_lineas to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
drop policy if exists proy_ver on finanzas.proyecciones;
create policy proy_ver on finanzas.proyecciones for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists proy_editar on finanzas.proyecciones;
create policy proy_editar on finanzas.proyecciones for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
drop policy if exists proyl_ver on finanzas.proy_lineas;
create policy proyl_ver on finanzas.proy_lineas for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists proyl_editar on finanzas.proy_lineas;
create policy proyl_editar on finanzas.proy_lineas for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

-- Fecha de modificación de la proyección al cambiar cualquiera de sus líneas
create or replace function finanzas.proy_tocar() returns trigger language plpgsql security definer set search_path = finanzas as $$
begin
  update finanzas.proyecciones set actualizado_en = now() where id = coalesce(new.proyeccion_id, old.proyeccion_id);
  return null;
end $$;
drop trigger if exists proy_lineas_tocar on finanzas.proy_lineas;
create trigger proy_lineas_tocar after insert or update or delete on finanzas.proy_lineas for each row execute function finanzas.proy_tocar();
commit;
notify pgrst, 'reload schema';

select 'proyecciones creadas' as ok;
