-- =====================================================================
-- APP B10 · Comercial › CRM › Plantillas comerciales (v0.88.2)
-- 1) Documentos como ENLACE a SharePoint / OneDrive (p. ej. la tarifa general): columna enlace; sin PDF subido.
-- 2) Nuevo ámbito «general» = aplica a todos los clientes (tarifas y condiciones generales).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
alter table comercial.crm_documentos add column if not exists enlace text;
alter table comercial.crm_documentos alter column archivo_path drop not null;

alter table comercial.crm_documentos drop constraint if exists crm_doc_origen;
alter table comercial.crm_documentos add constraint crm_doc_origen check (
  archivo_path is not null or enlace ~* '^https://\S+$');

alter table comercial.crm_documentos drop constraint if exists crm_doc_ambito;
alter table comercial.crm_documentos add constraint crm_doc_ambito check (
  (ambito = 'cliente' and cliente_cod is not null) or (ambito = 'grupo' and coalesce(grupo,'') <> '') or ambito in ('agentes','general'));
commit;

select ambito, count(*) as documentos, count(enlace) as enlaces from comercial.crm_documentos group by ambito order by ambito;
