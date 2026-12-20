-- =====================================================================
-- APP B10 · CRM Financiero · Cómo se calcula el límite de un sublímite de multiproducto
--   fijo      = el importe escrito (por defecto)
--   dispuesto = el límite es lo que tenga dispuesto (p. ej. «Pagarés y N58» de CaixaBank)
--   resto     = el límite es el del multiproducto menos el de los demás sublímites (p. ej. «Comex» de CaixaBank)
-- Idempotente.
-- =====================================================================
alter table tesoreria.bco_productos add column if not exists limite_modo text not null default 'fijo';
alter table tesoreria.bco_productos drop constraint if exists bco_productos_limite_modo_check;
alter table tesoreria.bco_productos add constraint bco_productos_limite_modo_check check (limite_modo in ('fijo','dispuesto','resto'));
notify pgrst, 'reload schema';
select 'limite_modo listo' as ok;
