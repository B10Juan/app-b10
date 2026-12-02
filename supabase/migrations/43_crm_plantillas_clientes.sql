-- =====================================================================
-- APP B10 · Comercial › CRM › Plantillas clientes (v0.29.0)
-- Documentos en PDF ligados a cada cliente (condiciones pactadas, rappels, tarifas…).
-- 1) Módulo «crm» en el área Comercial (permiso para todo el CRM).
-- 2) comercial.crm_documentos: datos de cada PDF (cliente, tipo, título, vigencia, notas).
-- 3) Bucket privado «crm-documentos» en Storage (solo PDF, máx. 20 MB) con las mismas reglas de permiso.
-- 4) comercial.crm_clientes(): lista de clientes de AX (facturas de venta, pedidos y cobros pendientes).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create schema if not exists comercial;
grant usage on schema comercial to authenticated;

insert into core.modulos (codigo, nombre, grupo, orden) values ('crm','CRM de clientes','Comercial',50)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

-- ---------------------------------------------------------------------
-- 2) Documentos por cliente
-- ---------------------------------------------------------------------
create table if not exists comercial.crm_documentos (
  id                 bigint generated always as identity primary key,
  cliente_cod        text not null,          -- código de cliente de AX
  cliente_nombre     text,                   -- nombre en el momento de subirlo (por si el cliente deja de aparecer en AX)
  tipo               text not null default 'Otro',
  titulo             text not null,
  vigente_desde      date,
  vigente_hasta      date,
  notas              text,
  archivo_path       text not null unique,   -- ruta en el bucket crm-documentos: <cliente>/<uuid>.pdf
  archivo_nombre     text,                   -- nombre original del fichero
  tamano             bigint,
  subido_por         uuid default auth.uid(),
  subido_por_nombre  text,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  constraint crm_doc_vigencia check (vigente_hasta is null or vigente_desde is null or vigente_hasta >= vigente_desde)
);
create index if not exists crm_doc_cliente_idx on comercial.crm_documentos (cliente_cod);

create or replace function comercial.crm_doc_tocar() returns trigger language plpgsql as $$
begin new.actualizado_en := now(); return new; end $$;
drop trigger if exists t_tocar on comercial.crm_documentos;
create trigger t_tocar before update on comercial.crm_documentos for each row execute function comercial.crm_doc_tocar();
drop trigger if exists t_auditoria on comercial.crm_documentos;
create trigger t_auditoria after insert or update or delete on comercial.crm_documentos for each row execute function core.auditar();

alter table comercial.crm_documentos enable row level security;
grant select, insert, update, delete on comercial.crm_documentos to authenticated;
grant usage on all sequences in schema comercial to authenticated;
drop policy if exists crm_doc_ver on comercial.crm_documentos;
create policy crm_doc_ver on comercial.crm_documentos for select to authenticated using ((select core.puede('crm')));
drop policy if exists crm_doc_editar on comercial.crm_documentos;
create policy crm_doc_editar on comercial.crm_documentos for all to authenticated
  using ((select core.puede('crm','editar'))) with check ((select core.puede('crm','editar')));

-- ---------------------------------------------------------------------
-- 3) Storage: bucket privado para los PDF
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('crm-documentos', 'crm-documentos', false, 20971520, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists crm_docs_ver on storage.objects;
create policy crm_docs_ver on storage.objects for select to authenticated
  using (bucket_id = 'crm-documentos' and (select core.puede('crm')));
drop policy if exists crm_docs_subir on storage.objects;
create policy crm_docs_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'crm-documentos' and (select core.puede('crm','editar')));
drop policy if exists crm_docs_cambiar on storage.objects;
create policy crm_docs_cambiar on storage.objects for update to authenticated
  using (bucket_id = 'crm-documentos' and (select core.puede('crm','editar')))
  with check (bucket_id = 'crm-documentos' and (select core.puede('crm','editar')));
drop policy if exists crm_docs_borrar on storage.objects;
create policy crm_docs_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'crm-documentos' and (select core.puede('crm','editar')));

-- ---------------------------------------------------------------------
-- 4) Clientes de AX para elegir en el CRM (sin dar acceso a las facturas en sí)
--    Nombre, NIF, grupo, provincia y agente de la última factura de venta; si el cliente
--    no tiene facturas cargadas, del último pedido o de los cobros pendientes.
-- ---------------------------------------------------------------------
create or replace function comercial.crm_clientes()
returns table (cliente_cod text, nombre text, nif text, grupo text, provincia text, agente text, ultima_factura date)
language sql stable security definer set search_path = comercial, ax, tesoreria, core as $$
  with f as (
    select distinct on (x.cliente_cod) x.cliente_cod, x.cliente as nombre, x.nif, x.shopgroup as grupo, x.provincia, x.agente, x.fecha
    from ax.facturas_venta_lineas x where coalesce(x.cliente_cod,'') <> ''
    order by x.cliente_cod, x.fecha desc, x.id desc),
  p as (
    select distinct on (x.cliente_id) x.cliente_id as cliente_cod, x.cliente_nombre as nombre, x.tipo_cliente as grupo, x.provincia_cliente as provincia
    from ax.pedidos_venta_diario x where coalesce(x.cliente_id,'') <> ''
    order by x.cliente_id, x.fecha desc, x.id desc),
  t as (
    select distinct on (x.cliente_cod) x.cliente_cod, x.cliente as nombre
    from tesoreria.facturas_clientes x where coalesce(x.cliente_cod,'') <> ''
    order by x.cliente_cod, x.fecha_factura desc nulls last),
  c as (select f.cliente_cod from f union select p.cliente_cod from p union select t.cliente_cod from t)
  select c.cliente_cod, coalesce(nullif(f.nombre,''), nullif(p.nombre,''), t.nombre), nullif(f.nif,''),
         coalesce(nullif(f.grupo,''), nullif(p.grupo,'')), coalesce(nullif(f.provincia,''), nullif(p.provincia,'')), nullif(f.agente,''), f.fecha
  from c left join f on f.cliente_cod = c.cliente_cod left join p on p.cliente_cod = c.cliente_cod left join t on t.cliente_cod = c.cliente_cod
  where core.puede('crm');
$$;
revoke all on function comercial.crm_clientes() from public, anon;
grant execute on function comercial.crm_clientes() to authenticated;

commit;

select (select count(*) from comercial.crm_documentos) as documentos,
       (select count(*) from storage.buckets where id = 'crm-documentos') as bucket;
