-- =====================================================================
-- 109 · CRM › Ficha del cliente: sumar las cuentas agrupadas de un mismo cliente (01/01/2027, petición de Juan)
-- Las facturas y los pedidos de la ficha suman todas las cuentas del grupo (Maestro datos › Clientes agrupados), como ya hacen
-- el Análisis facturación y el de la demanda. Para eso, quien tiene el permiso del CRM pasa a poder LEER qué cuentas están
-- agrupadas. El límite «solo mis clientes» (102) se sigue aplicando: es una regla restrictiva de la tabla. Idempotente.
-- =====================================================================
begin;
drop policy if exists clientes_grupos_ver_crm on comercial.clientes_grupos;
create policy clientes_grupos_ver_crm on comercial.clientes_grupos for select to authenticated using ((select core.puede('crm')));
commit;

-- Comprobación: cuentas agrupadas
select grupo, string_agg(cliente_id, ', ' order by cliente_id) as cuentas, max(principal) as principal from comercial.clientes_grupos group by 1 order by 1;
