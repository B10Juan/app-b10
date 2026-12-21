-- 85 · (entregada el 18/12 como «80_demanda_estado_resumen.sql») Análisis de la demanda: «Estado de los clientes» desde la tabla resumen (18/12/2026)
-- comercial.demanda_estado_clientes leía dos veces todas las líneas de pedido y daba «statement timeout» (57014).
-- Ahora usa comercial.demanda_mes (último día con compra de cada fila, migración 73) y comprueba el permiso una vez.
-- Mismo criterio: última compra con importe positivo; riesgo > 6 meses, inactivo > 12, perdido > 24 a la fecha ref.
-- €/año = compras de los 12 meses anteriores a la última compra, ahora por meses completos (igual que en los perdidos
-- del Comparativo años anteriores). Requiere la 71 y la 73. Si después se ejecuta la 72, no hay que repetir esta.
begin;
create or replace function comercial.demanda_estado_clientes(p jsonb, ref date)
returns table (cliente_id text, cliente_nombre text, agente text, ultimo date, dias int, estado text, importe_12m numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare ag text := case when to_regclass('comercial.clientes_agente_g') is not null then 'comercial.clientes_agente_g' else 'ax.clientes_agente' end;
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  return query execute format($q$
    with d as (select d.cliente_id, d.anio, d.mes, d.importe, d.ultimo_dia, d.cliente_nombre
               from comercial.demanda_mes d where %1$s and coalesce(d.cliente_id, '') <> '' and make_date(d.anio, d.mes, 1) <= %2$L::date),
    u as (select d.cliente_id, max(d.ultimo_dia) filter (where d.ultimo_dia <= %2$L::date) ult, max(d.cliente_nombre) nom from d group by 1),
    i as (select d.cliente_id, sum(d.importe) imp from d join u using (cliente_id)
          where u.ult is not null and make_date(d.anio, d.mes, 1) > (u.ult - interval '12 months') and make_date(d.anio, d.mes, 1) <= u.ult group by 1)
    select u.cliente_id, u.nom, coalesce(ca.agente_nombre, ca.agente), u.ult, (%2$L::date - u.ult)::int,
           case when u.ult < %2$L::date - interval '24 months' then 'perdido'
                when u.ult < %2$L::date - interval '12 months' then 'inactivo'
                when u.ult < %2$L::date - interval '6 months'  then 'riesgo'
                else 'activo' end,
           round(i.imp, 2)
    from u left join i using (cliente_id) left join %3$s ca using (cliente_id)
    where u.ult is not null
  $q$, comercial._where(coalesce(p, '{}'::jsonb) - 'anios' - 'meses' - 'semanas' - 'hasta'), ref, ag);
end $$;
grant execute on function comercial.demanda_estado_clientes(jsonb, date) to authenticated;
commit;
