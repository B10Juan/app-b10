-- Histórico de la sección (M.O.D / M.O.I / M.O.E) de cada persona.
-- Al cambiar la sección de una ficha, la APP pregunta si se recalculan los meses anteriores:
-- si no, guarda aquí la sección anterior y hasta qué día valía.
create table if not exists rrhh.persona_clasif_hist (
  id             bigint generated always as identity primary key,
  persona_id     bigint not null references rrhh.personas(id) on delete cascade,
  clasificacion  text check (clasificacion in ('M.O.D','M.O.I','M.O.E')),
  hasta          date not null,
  observaciones  text,
  creado         timestamptz not null default now()
);
create index if not exists persona_clasif_hist_idx on rrhh.persona_clasif_hist (persona_id, hasta);

drop trigger if exists t_auditoria on rrhh.persona_clasif_hist;
create trigger t_auditoria after insert or update or delete on rrhh.persona_clasif_hist for each row execute function core.auditar();
alter table rrhh.persona_clasif_hist enable row level security;
grant select, insert, update, delete on rrhh.persona_clasif_hist to authenticated;
drop policy if exists persona_clasif_hist_ver on rrhh.persona_clasif_hist;
create policy persona_clasif_hist_ver on rrhh.persona_clasif_hist for select to authenticated using ((select core.puede('rrhh') or core.puede('datos')));
drop policy if exists persona_clasif_hist_editar on rrhh.persona_clasif_hist;
create policy persona_clasif_hist_editar on rrhh.persona_clasif_hist for all to authenticated
  using ((select core.puede('rrhh','editar') or core.puede('datos','editar'))) with check ((select core.puede('rrhh','editar') or core.puede('datos','editar')));

-- entra en las copias de seguridad
create or replace function rrhh.tablas_copia() returns text[] language sql immutable as $$
  select array['departamentos','puestos','personas','ett_periodos','ausencias','permisos','persona_puestos','horas_compensar',
               'vac_calendarios','vac_festivos','vac_saldos','cal_laborales','cal_dias','persona_clasif_hist']
$$;
select 'ok' as resultado;
