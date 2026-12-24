-- =====================================================================
-- APP B10 · Comercial › CRM: gestión comercial (v0.89.0)
-- · crm_prospectos:    clientes potenciales (ficha básica). Al ganarse se enlaza con su código de cliente de AX.
-- · crm_oportunidades: embudo de oportunidades de dos tipos: «cliente» (cliente activo de AX) y «nuevo» (cliente potencial).
--                      Fases: nuevo → contactado → visita → oferta → negociacion → ganado / perdido.
--                      Aquí se canalizarán también los presupuestos que se lancen (más adelante).
-- · crm_gestiones:     cada contacto que merece la pena registrar (llamada, visita, correo, WhatsApp, reunión, documentación).
-- · crm_tareas:        próximas acciones (agenda y recordatorios), con responsable.
-- Visibilidad: cada usuario ve lo que ha creado o tiene asignado; los administradores lo ven todo.
-- Permisos: módulo «crm» (ver) y «crm» editar para crear y cambiar.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;

create table if not exists comercial.crm_prospectos (
  id                 bigint generated always as identity primary key,
  empresa            text not null,
  nif                text,
  contacto           text,
  cargo              text,
  telefono           text,
  email              text,
  provincia          text,
  pais               text,
  origen             text,            -- Feria, Web, Recomendación, Agente, Llamada, Otro
  agente             text,            -- agente o delegado que lo lleva
  potencial_anual    numeric,         -- compra anual estimada (€)
  notas              text,
  estado             text not null default 'activo' check (estado in ('activo','convertido','descartado')),
  cliente_cod        text,            -- código de AX cuando se da de alta
  responsable_id     uuid default auth.uid(),
  responsable_nombre text,
  creado_por         uuid default auth.uid(),
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  constraint crm_pros_empresa check (btrim(empresa) <> '')
);

create table if not exists comercial.crm_oportunidades (
  id                 bigint generated always as identity primary key,
  tipo               text not null check (tipo in ('cliente','nuevo')),
  cliente_cod        text,
  prospecto_id       bigint references comercial.crm_prospectos(id) on delete cascade,
  titular            text,            -- nombre del cliente o del potencial (para listas y agenda)
  titulo             text not null,   -- qué se ofrece
  importe            numeric,         -- importe estimado (€)
  fase               text not null default 'nuevo' check (fase in ('nuevo','contactado','visita','oferta','negociacion','ganado','perdido')),
  fase_desde         date not null default current_date,
  fecha_cierre_prevista date,
  motivo_perdida     text,
  cerrada_en         date,
  notas              text,
  responsable_id     uuid default auth.uid(),
  responsable_nombre text,
  creado_por         uuid default auth.uid(),
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  constraint crm_opo_titular check ((tipo = 'cliente' and cliente_cod is not null) or (tipo = 'nuevo' and prospecto_id is not null))
);
create index if not exists crm_opo_cliente on comercial.crm_oportunidades (cliente_cod);
create index if not exists crm_opo_prospecto on comercial.crm_oportunidades (prospecto_id);

create table if not exists comercial.crm_gestiones (
  id                 bigint generated always as identity primary key,
  cliente_cod        text,
  prospecto_id       bigint references comercial.crm_prospectos(id) on delete cascade,
  oportunidad_id     bigint references comercial.crm_oportunidades(id) on delete set null,
  titular            text,
  fecha              date not null default current_date,
  tipo               text not null default 'llamada' check (tipo in ('llamada','visita','email','whatsapp','reunion','documentacion','otro')),
  contacto           text,
  asunto             text,
  resumen            text,
  documentos         jsonb,           -- documentos enviados: [{id, titulo}]
  usuario_id         uuid default auth.uid(),
  usuario_nombre     text,
  creado_en          timestamptz not null default now(),
  constraint crm_ges_titular check (cliente_cod is not null or prospecto_id is not null)
);
create index if not exists crm_ges_cliente on comercial.crm_gestiones (cliente_cod);
create index if not exists crm_ges_prospecto on comercial.crm_gestiones (prospecto_id);

create table if not exists comercial.crm_tareas (
  id                 bigint generated always as identity primary key,
  gestion_id         bigint references comercial.crm_gestiones(id) on delete set null,
  cliente_cod        text,
  prospecto_id       bigint references comercial.crm_prospectos(id) on delete cascade,
  oportunidad_id     bigint references comercial.crm_oportunidades(id) on delete set null,
  titular            text,
  titulo             text not null,
  fecha              date not null,
  hora               time,
  notas              text,
  hecha              boolean not null default false,
  hecha_en           date,
  responsable_id     uuid default auth.uid(),
  responsable_nombre text,
  creado_por         uuid default auth.uid(),
  creado_en          timestamptz not null default now()
);
create index if not exists crm_tar_fecha on comercial.crm_tareas (fecha) where not hecha;
create index if not exists crm_tar_resp on comercial.crm_tareas (responsable_id);

-- Auditoría y fecha de modificación
drop trigger if exists t_tocar on comercial.crm_prospectos;
create trigger t_tocar before update on comercial.crm_prospectos for each row execute function comercial.crm_doc_tocar();
drop trigger if exists t_tocar on comercial.crm_oportunidades;
create trigger t_tocar before update on comercial.crm_oportunidades for each row execute function comercial.crm_doc_tocar();
do $$ declare t text; begin
  foreach t in array array['crm_prospectos','crm_oportunidades','crm_gestiones','crm_tareas'] loop
    execute format('drop trigger if exists t_auditoria on comercial.%I', t);
    execute format('create trigger t_auditoria after insert or update or delete on comercial.%I for each row execute function core.auditar()', t);
    execute format('alter table comercial.%I enable row level security', t);
    execute format('grant select, insert, update, delete on comercial.%I to authenticated', t);
  end loop;
end $$;
grant usage on all sequences in schema comercial to authenticated;

-- RLS: lo propio (creado o asignado) o todo si es administrador
drop policy if exists crm_pros_ver on comercial.crm_prospectos;
create policy crm_pros_ver on comercial.crm_prospectos for select to authenticated
  using ((select core.puede('crm')) and ((select core.es_admin()) or responsable_id = auth.uid() or creado_por = auth.uid()));
drop policy if exists crm_pros_editar on comercial.crm_prospectos;
create policy crm_pros_editar on comercial.crm_prospectos for all to authenticated
  using ((select core.puede('crm','editar')) and ((select core.es_admin()) or responsable_id = auth.uid() or creado_por = auth.uid()))
  with check ((select core.puede('crm','editar')));

drop policy if exists crm_opo_ver on comercial.crm_oportunidades;
create policy crm_opo_ver on comercial.crm_oportunidades for select to authenticated
  using ((select core.puede('crm')) and ((select core.es_admin()) or responsable_id = auth.uid() or creado_por = auth.uid()));
drop policy if exists crm_opo_editar on comercial.crm_oportunidades;
create policy crm_opo_editar on comercial.crm_oportunidades for all to authenticated
  using ((select core.puede('crm','editar')) and ((select core.es_admin()) or responsable_id = auth.uid() or creado_por = auth.uid()))
  with check ((select core.puede('crm','editar')));

drop policy if exists crm_ges_ver on comercial.crm_gestiones;
create policy crm_ges_ver on comercial.crm_gestiones for select to authenticated
  using ((select core.puede('crm')) and ((select core.es_admin()) or usuario_id = auth.uid()));
drop policy if exists crm_ges_editar on comercial.crm_gestiones;
create policy crm_ges_editar on comercial.crm_gestiones for all to authenticated
  using ((select core.puede('crm','editar')) and ((select core.es_admin()) or usuario_id = auth.uid()))
  with check ((select core.puede('crm','editar')));

drop policy if exists crm_tar_ver on comercial.crm_tareas;
create policy crm_tar_ver on comercial.crm_tareas for select to authenticated
  using ((select core.puede('crm')) and ((select core.es_admin()) or responsable_id = auth.uid() or creado_por = auth.uid()));
drop policy if exists crm_tar_editar on comercial.crm_tareas;
create policy crm_tar_editar on comercial.crm_tareas for all to authenticated
  using ((select core.puede('crm','editar')) and ((select core.es_admin()) or responsable_id = auth.uid() or creado_por = auth.uid()))
  with check ((select core.puede('crm','editar')));

commit;

select (select count(*) from comercial.crm_prospectos) as potenciales, (select count(*) from comercial.crm_oportunidades) as oportunidades,
       (select count(*) from comercial.crm_gestiones) as gestiones, (select count(*) from comercial.crm_tareas) as tareas;
