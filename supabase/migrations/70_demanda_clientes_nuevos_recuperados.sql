-- 70 · Análisis de la demanda: pestañas «Clientes nuevos» y «Recuperados» (16/12/2026, petición de Juan)
-- comercial.demanda_clientes_nr(p, d1, h1, tipo) devuelve, para el periodo d1–h1 y con los filtros de siempre, los
-- clientes nuevos (tipo 'nuevos') o recuperados (tipo 'recuperados'), con los mismos criterios que los KPIs de Inicio:
--   · nuevo: su primera línea con importe positivo de toda la historia cae dentro del periodo;
--   · recuperado: compra en el periodo, ya había comprado antes y no tiene ninguna línea con importe positivo en los
--     365 días anteriores al inicio del periodo.
-- La historia del cliente se mira completa (sin filtros). Columnas: agente actual del cliente, grupo, país, primera
-- compra, última compra antes de volver, días sin comprar, importe y nº de pedidos del periodo, y lo que compró en los
-- 12 meses anteriores a esa última compra («lo que compraba antes»). Requiere la migración 69 (ax.clientes_agente).
begin;
create or replace function comercial.demanda_clientes_nr(p jsonb, d1 date, h1 date, tipo text)
returns table (cliente_id text, cliente_nombre text, agente text, tipo_cliente text, pais text, primero date, ultima_ant date,
               dias_sin int, importe numeric, pedidos bigint, importe_ant numeric)
language plpgsql stable security invoker as $$
begin
  return query execute format($q$
    with c as (
      select cliente_id, max(cliente_nombre) nom, max(tipo_cliente) tc, max(pais) pa, sum(importe) imp, count(distinct pedido) ped
      from ax.pedidos_venta_diario
      where %1$s and fecha_dia between %2$L::date and %3$L::date and coalesce(cliente_id, '') <> ''
      group by 1 having sum(importe) > 0
    ),
    h as (
      select c.*,
        (select min(x.fecha_dia) from ax.pedidos_venta_diario x where x.cliente_id = c.cliente_id and x.importe > 0) primero,
        (select max(x.fecha_dia) from ax.pedidos_venta_diario x where x.cliente_id = c.cliente_id and x.importe > 0 and x.fecha_dia < %2$L::date) ult_ant
      from c
    )
    select h.cliente_id, h.nom, coalesce(ca.agente_nombre, ca.agente), h.tc, h.pa, h.primero, h.ult_ant, (%2$L::date - h.ult_ant)::int,
           round(h.imp, 2), h.ped,
           case when h.ult_ant is null then null else
             (select round(sum(x.importe), 2) from ax.pedidos_venta_diario x
              where x.cliente_id = h.cliente_id and x.fecha_dia > h.ult_ant - 365 and x.fecha_dia <= h.ult_ant) end
    from h left join ax.clientes_agente ca using (cliente_id)
    where case %4$L when 'nuevos' then h.primero between %2$L::date and %3$L::date
                    else h.primero < %2$L::date and (h.ult_ant is null or h.ult_ant < %2$L::date - 365) end
  $q$, comercial._where(p), d1, h1, tipo);
end $$;
grant execute on function comercial.demanda_clientes_nr(jsonb, date, date, text) to authenticated;
commit;
