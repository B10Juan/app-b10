-- 98 · Análisis de la demanda: el resumen mensual no se actualizaba al subir los pedidos (23/12/2026)
-- Desde el 16/12 la tarea de la noche subía los pedidos, pero demanda_mes_refrescar daba error 400 y el resumen
-- (comercial.demanda_mes) se quedó en el 15/12. Causa: cliente_delegado_rehacer (migración 75) borra la tabla con un DELETE
-- sin WHERE, y Supabase no los admite en las llamadas desde la app (extensión safeupdate). En el SQL Editor sí funciona.
-- Se añade el WHERE y se pone al día el resumen de 2026. Se puede ejecutar más de una vez.
begin;
create or replace function comercial.cliente_delegado_rehacer() returns int
language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int;
begin
  delete from comercial.cliente_delegado where true;
  insert into comercial.cliente_delegado (cliente_id, delegado, fecha)
  select distinct on (cliente_id) cliente_id, delegado, fecha_dia from comercial.pedidos_an
  where cliente_id is not null and nullif(btrim(delegado), '') is not null
  order by cliente_id, fecha desc;
  get diagnostics n = row_count; return n;
end $$;

delete from comercial.demanda_mes where anio = 2026;
insert into comercial.demanda_mes (anio, mes, cliente_id, cliente_nombre, uen, familia, producto, tipo_cliente, pais, provincia_envio,
                                   provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, importe, cantidad, lineas, ultimo_dia)
select anio, mes, cliente_id, max(cliente_nombre), uen, familia, producto, tipo_cliente, pais, provincia_envio,
       provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, sum(importe), sum(cantidad), count(*),
       max(fecha_dia) filter (where importe > 0)
from comercial.pedidos_an where anio = 2026
group by anio, mes, cliente_id, uen, familia, producto, tipo_cliente, pais, provincia_envio, provincia_cliente, zona, origen, top,
         pais_envio_cod, provincia_envio_cod, cp_envio;
select comercial.cliente_delegado_rehacer();
commit;

select anio, round(sum(importe), 2) as importe, max(ultimo_dia) as hasta from comercial.demanda_mes where anio = 2026 group by 1;
