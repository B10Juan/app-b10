-- =====================================================================
-- APP B10 · Comercial › CRM › Plantillas comerciales (v0.88.4)
-- Apartados configurables desde la app (Tarifas, Condiciones comerciales, Rappels…):
--   comercial.crm_apartados (nombre, orden) y crm_documentos.apartado_id.
-- Se crean los apartados que había fijos en el código y se asigna cada documento con la misma regla
-- (agentes → Agentes; tipo Tarifa → Tarifas; Condiciones… → Condiciones comerciales; Rappel; Contrato; el resto → Otros).
-- Al eliminar un apartado, sus documentos quedan «Sin apartado».
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists comercial.crm_apartados (
  id              bigint generated always as identity primary key,
  nombre          text not null,
  orden           int not null default 0,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  constraint crm_apartados_nombre check (btrim(nombre) <> '')
);
create unique index if not exists crm_apartados_nombre_idx on comercial.crm_apartados (lower(btrim(nombre)));

drop trigger if exists t_tocar on comercial.crm_apartados;
create trigger t_tocar before update on comercial.crm_apartados for each row execute function comercial.crm_doc_tocar();
drop trigger if exists t_auditoria on comercial.crm_apartados;
create trigger t_auditoria after insert or update or delete on comercial.crm_apartados for each row execute function core.auditar();

alter table comercial.crm_apartados enable row level security;
grant select, insert, update, delete on comercial.crm_apartados to authenticated;
grant usage on all sequences in schema comercial to authenticated;
drop policy if exists crm_apt_ver on comercial.crm_apartados;
create policy crm_apt_ver on comercial.crm_apartados for select to authenticated using ((select core.puede('crm')));
drop policy if exists crm_apt_editar on comercial.crm_apartados;
create policy crm_apt_editar on comercial.crm_apartados for all to authenticated
  using ((select core.puede('crm','editar'))) with check ((select core.puede('crm','editar')));

alter table comercial.crm_documentos add column if not exists apartado_id bigint references comercial.crm_apartados(id) on delete set null;
create index if not exists crm_doc_apartado_idx on comercial.crm_documentos (apartado_id);

-- Apartados iniciales (solo si la tabla está vacía)
insert into comercial.crm_apartados (nombre, orden)
select v.nombre, v.orden from (values ('Tarifas',10),('Condiciones comerciales',20),('Rappels',30),('Contratos',40),('Agentes',50),('Otros',60)) v(nombre, orden)
where not exists (select 1 from comercial.crm_apartados);

-- Documentos sin apartado: misma regla que tenía el código
update comercial.crm_documentos d set apartado_id = a.id
from comercial.crm_apartados a
where d.apartado_id is null and a.nombre = case
  when d.ambito = 'agentes' then 'Agentes'
  when d.tipo = 'Tarifa' then 'Tarifas'
  when d.tipo like 'Condiciones%' then 'Condiciones comerciales'
  when d.tipo = 'Rappel' then 'Rappels'
  when d.tipo = 'Contrato' then 'Contratos'
  else 'Otros' end;
commit;

select a.orden, a.nombre, count(d.id) as documentos
from comercial.crm_apartados a left join comercial.crm_documentos d on d.apartado_id = a.id
group by a.id order by a.orden, a.nombre;
