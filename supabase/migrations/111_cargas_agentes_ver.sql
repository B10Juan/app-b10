-- =====================================================================
-- 111 · Actualización de datos: registro de la carga «agente de cada cliente» (02/01/2027)
-- El panel se abre a quien puede subir ficheros. Con el permiso «demanda» ya se podía guardar esta carga, pero no leer su
-- registro, y saldría «Sin datos». Solo lectura del registro (fichero, fecha y filas). Idempotente.
-- =====================================================================
begin;
drop policy if exists cargas_demanda_ver on core.cargas;
create policy cargas_demanda_ver on core.cargas for select
  using (tipo = any (array['pedidos_venta','cartera','clientes_agente']) and core.puede('demanda'));
commit;
