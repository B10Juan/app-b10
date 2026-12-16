-- 67 · Análisis de la demanda › Inicio: importe o unidades (13/12/2026, petición de Juan)
-- comercial.demanda_inicio devuelve también las unidades (QTYORDERED, columna cantidad) en los KPIs y en cada reparto,
-- para poder ver el cuadro en unidades. Resto igual que la migración 66.
begin;
create or replace function comercial.demanda_inicio(p jsonb, d1 date, h1 date, d0 date, h0 date)
returns jsonb language plpgsql stable security invoker as $$
declare r jsonb;
begin
  execute format($q$
    with l as materialized (
      select pedido, coalesce(cliente_id, '') cliente_id, cliente_nombre, coalesce(grupo_comercial, '') agente,
             grupo_comercial_nombre agente_nombre, coalesce(tipo_cliente, '') grupo, coalesce(familia, '') familia,
             coalesce(producto, '') producto, coalesce(uen, '') uen, coalesce(pais, '') pais, importe, coalesce(cantidad, 0) cantidad,
             case when fecha_dia >= %1$L::date then 1 else 0 end as per
      from ax.pedidos_venta_diario
      where %5$s and ((fecha_dia >= %1$L::date and fecha_dia <= %2$L::date) or (fecha_dia >= %3$L::date and fecha_dia <= %4$L::date))
    ),
    cli as materialized (select cliente_id, per, sum(importe) imp from l group by 1, 2),
    -- historia (sin filtros) solo de los clientes con compra en alguno de los dos periodos, por índice
    hist as materialized (
      select c.cliente_id,
             (select min(x.fecha_dia) from ax.pedidos_venta_diario x where x.cliente_id = c.cliente_id and x.importe > 0) primero,
             exists (select 1 from ax.pedidos_venta_diario x where x.cliente_id = c.cliente_id and x.importe > 0
                       and x.fecha_dia >= %1$L::date - 365 and x.fecha_dia < %1$L::date) previo1,
             exists (select 1 from ax.pedidos_venta_diario x where x.cliente_id = c.cliente_id and x.importe > 0
                       and x.fecha_dia >= %3$L::date - 365 and x.fecha_dia < %3$L::date) previo0
      from (select distinct cliente_id from cli where imp > 0 and cliente_id <> '') c
    ),
    tipo as (
      select c.per, c.cliente_id,
             case c.per when 1 then h.primero between %1$L::date and %2$L::date else h.primero between %3$L::date and %4$L::date end as nuevo,
             case c.per when 1 then h.primero < %1$L::date and not h.previo1 else h.primero < %3$L::date and not h.previo0 end as recuperado
      from cli c join hist h using (cliente_id)
      where c.imp > 0 and c.cliente_id <> ''
    ),
    k  as (select per, round(sum(importe), 2) importe, sum(cantidad) unidades, count(distinct pedido) pedidos from l group by 1),
    kc as (select per, count(*) filter (where imp > 0 and cliente_id <> '') clientes from cli group by 1),
    kt as (select per, count(*) filter (where nuevo) nuevos, count(*) filter (where recuperado) recuperados from tipo group by 1),
    dim as (
      select 'agente' d, agente clave, max(agente_nombre) nombre, null::text padre, per, sum(importe) imp, sum(cantidad) uds from l group by 2, 5
      union all select 'cliente', cliente_id, max(cliente_nombre), null, per, sum(importe), sum(cantidad) from l group by 2, 5
      union all select 'grupo', grupo, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
      union all select 'familia', familia, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
      union all select 'uen', uen, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
      union all select 'pais', pais, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
      union all select 'producto', producto, null, familia, per, sum(importe), sum(cantidad) from l group by 2, 4, 5
    ),
    dimp as (
      select d, clave, padre, max(nombre) nombre,
             round(coalesce(sum(imp) filter (where per = 1), 0), 2) a,
             round(coalesce(sum(imp) filter (where per = 0), 0), 2) b,
             coalesce(sum(uds) filter (where per = 1), 0) ua,
             coalesce(sum(uds) filter (where per = 0), 0) ub
      from dim group by 1, 2, 3
    )
    select jsonb_build_object(
      'kpi', (select coalesce(jsonb_object_agg(s.per, jsonb_build_object(
                 'importe', coalesce(k.importe, 0), 'unidades', coalesce(k.unidades, 0), 'pedidos', coalesce(k.pedidos, 0), 'clientes', coalesce(kc.clientes, 0),
                 'nuevos', coalesce(kt.nuevos, 0), 'recuperados', coalesce(kt.recuperados, 0))), '{}'::jsonb)
              from (values (0), (1)) s(per) left join k using (per) left join kc using (per) left join kt using (per)),
      'dim', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'clave', clave, 'padre', padre, 'nombre', nombre, 'a', a, 'b', b, 'ua', ua, 'ub', ub)), '[]'::jsonb) from dimp),
      'nuevos', (select coalesce(jsonb_agg(cliente_id), '[]'::jsonb) from tipo where per = 1 and nuevo),
      'recuperados', (select coalesce(jsonb_agg(cliente_id), '[]'::jsonb) from tipo where per = 1 and recuperado),
      'desde_datos', (select min(fecha_dia) from ax.pedidos_venta_diario)
    )
  $q$, d1, h1, d0, h0, comercial._where(p)) into r;
  return r;
end $$;

grant execute on function comercial.demanda_inicio(jsonb, date, date, date, date) to authenticated;
commit;
