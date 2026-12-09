-- Parámetros del coste de personal por año (Costes de personal › Imputación por puesto / Cuadre).
-- Cada año guarda los suyos: cambiar los de un año nuevo no recalcula los anteriores.
-- Un año sin fila usa los del año anterior y, si su calendario laboral existe, los días de vacaciones del calendario.
create table if not exists rrhh.param_costes (
  anio            int primary key check (anio between 2020 and 2100),
  dias_vac_anio   numeric not null check (dias_vac_anio > 0),   -- días de vacaciones al año (alta todo el año)
  dias_vac_mes    numeric not null check (dias_vac_mes > 0),    -- días de vacaciones al mes (altas durante el año)
  horas_convenio  numeric not null check (horas_convenio > 0),  -- horas anuales de convenio (coste hora)
  observaciones   text,
  actualizado     timestamptz not null default now()
);

drop trigger if exists t_auditoria on rrhh.param_costes;
create trigger t_auditoria after insert or update or delete on rrhh.param_costes for each row execute function core.auditar();
alter table rrhh.param_costes enable row level security;
grant select, insert, update, delete on rrhh.param_costes to authenticated;
drop policy if exists param_costes_ver on rrhh.param_costes;
create policy param_costes_ver on rrhh.param_costes for select to authenticated using ((select core.puede('rrhh')));
drop policy if exists param_costes_editar on rrhh.param_costes;
create policy param_costes_editar on rrhh.param_costes for all to authenticated
  using ((select core.puede('rrhh','editar'))) with check ((select core.puede('rrhh','editar')));

-- 2026 con los valores con los que se ha calculado hasta ahora (no cambia nada de lo ya calculado)
insert into rrhh.param_costes (anio, dias_vac_anio, dias_vac_mes, horas_convenio, observaciones)
values (2026, 34, 2.5, 1744, 'Valores usados hasta diciembre de 2026')
on conflict (anio) do nothing;

select 'ok' as resultado;
