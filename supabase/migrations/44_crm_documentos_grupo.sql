-- =====================================================================
-- APP B10 · CRM › Plantillas clientes (v0.30.0)
-- Los acuerdos se firman con un GRUPO (central de compras: SHOPGROUPID de AX, p. ej. Gamma, BdB)
-- o con un CLIENTE concreto. Además: fecha de firma y renovación tácita con preaviso.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;

alter table comercial.crm_documentos add column if not exists ambito text not null default 'cliente';
alter table comercial.crm_documentos add column if not exists grupo text;               -- SHOPGROUPID (si ambito = 'grupo')
alter table comercial.crm_documentos add column if not exists fecha_firma date;
alter table comercial.crm_documentos add column if not exists renovacion_tacita boolean not null default false;
alter table comercial.crm_documentos add column if not exists preaviso_dias int;
alter table comercial.crm_documentos alter column cliente_cod drop not null;

alter table comercial.crm_documentos drop constraint if exists crm_doc_ambito;
alter table comercial.crm_documentos add constraint crm_doc_ambito check (
  (ambito = 'cliente' and cliente_cod is not null) or (ambito = 'grupo' and coalesce(grupo,'') <> ''));
alter table comercial.crm_documentos drop constraint if exists crm_doc_preaviso;
alter table comercial.crm_documentos add constraint crm_doc_preaviso check (preaviso_dias is null or preaviso_dias between 0 and 365);
create index if not exists crm_doc_grupo_idx on comercial.crm_documentos (grupo);

commit;

select count(*) as documentos, count(*) filter (where ambito = 'grupo') as de_grupo,
       (select count(*) from information_schema.columns where table_schema = 'comercial' and table_name = 'crm_documentos' and column_name in ('ambito','grupo','fecha_firma','renovacion_tacita','preaviso_dias')) as columnas_nuevas
from comercial.crm_documentos;
