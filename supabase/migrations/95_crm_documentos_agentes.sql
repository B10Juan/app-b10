-- =====================================================================
-- APP B10 · Comercial › CRM › Plantillas comerciales (antes «Plantillas clientes»)
-- Además de los acuerdos con un grupo o un cliente, las CONDICIONES GENERALES DE AGENTES:
-- ambito = 'agentes'; agente vacío = aplican a todos los agentes, o el nombre de un agente concreto.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
alter table comercial.crm_documentos add column if not exists agente text;   -- solo si ambito = 'agentes' (vacío = todos)
alter table comercial.crm_documentos drop constraint if exists crm_doc_ambito;
alter table comercial.crm_documentos add constraint crm_doc_ambito check (
  (ambito = 'cliente' and cliente_cod is not null) or (ambito = 'grupo' and coalesce(grupo,'') <> '') or ambito = 'agentes');
commit;

select ambito, count(*) as documentos from comercial.crm_documentos group by ambito order by ambito;
