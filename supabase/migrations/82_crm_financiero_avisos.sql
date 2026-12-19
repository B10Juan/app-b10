-- =====================================================================
-- APP B10 · CRM Financiero · Aviso diario por email (después de desplegar la función bco-avisos)
-- Todos los días a las 7:05 UTC (8:05 en invierno, 9:05 en verano, hora de Madrid) llama a la Edge Function bco-avisos,
-- que crea las tareas de renovación y manda el correo solo si hay algo pendiente.
-- Antes de ejecutarlo:
--   1. Desplegar la función: supabase functions deploy bco-avisos --no-verify-jwt
--   2. Secretos de la función: MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_SENDER y CRON_SECRET
--   3. Guardar el mismo CRON_SECRET en el Vault (cambia <SECRETO> por su valor):
--        select vault.create_secret('<SECRETO>', 'bco_cron_secret');
-- Idempotente.
-- =====================================================================
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('bco-avisos') where exists (select 1 from cron.job where jobname = 'bco-avisos');
select cron.schedule('bco-avisos', '5 7 * * *', $$
  select net.http_post(
    url     := 'https://ckezbhdnaqeesxpepiqp.supabase.co/functions/v1/bco-avisos',
    headers := jsonb_build_object('Content-Type','application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'bco_cron_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000);
$$);
select 'aviso diario programado' as ok;
