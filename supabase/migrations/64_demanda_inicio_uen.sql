-- 64 · Análisis de la demanda › Inicio con el diseño de AKSIS (13/12/2026, petición de Juan)
-- comercial.demanda_inicio devuelve además el reparto por UEN (nuevo grupo del ranking) y la lista de clientes
-- nuevos y recuperados del periodo (para la etiqueta «Nuevo» / «Recuperado» del ranking de clientes).
-- Mismos cálculos que la migración 63.
begin;
create index if not exists pvd_fecha_dia_solo_idx on ax.pedidos_venta_diario (fecha_dia);   -- por si no se ejecutó la 63

create or replace function comercial.demanda_inicio(p jsonb, d1 date, h1 date, d0 date, h0 date)
returns jsonb language plpgsql stable security invoker as $$
declare r jsonb;
begin
  execute format($q$
    with l as materialized (
      select pedido, coalesce(cliente_id, '') cliente_id, cliente_nombre, coalesce(grupo_comercial, '') agente,
             grupo_comercial_nombre agente_nombre, coalesce(tipo_cliente, '') grupo, coalesce(familia, '') familia, coalesce(uen, '') uen, importe,
             case when fecha_dia >= %1$L::date then 1 else 0 end as per
      from ax.pedidos_venta_diario
      where %5$s and ((fecha_dia >= %1$L::date and fecha_dia <= %2$L::date) or (fecha_dia >= %3$L::date and fecha_dia <= %4$L::date))
    ),
    cli as (select cliente_id, per, sum(importe) imp from l group by 1, 2),
    -- historia completa (sin filtros), en una sola pasada: pedidos con compra (importe neto positivo) por cliente
    ped as (
      select cliente_id, min(fecha_dia) f
      from ax.pedidos_venta_diario
      where coalesce(cliente_id, '') <> '' and fecha_dia <= %2$L::date
      group by cliente_id, pedido having sum(importe) > 0
    ),
    hist as (
      select cliente_id, min(f) primero,
             bool_or(f >= %1$L::date - 365 and f < %1$L::date) previo1,
             bool_or(f >= %3$L::date - 365 and f < %3$L::date) previo0
      from ped group by 1
    ),
    tipo as (
      select c.per, c.cliente_id,
             case c.per when 1 then h.primero between %1$L::date and %2$L::date else h.primero between %3$L::date and %4$L::date end as nuevo,
             case c.per when 1 then h.primero < %1$L::date and not h.previo1 else h.primero < %3$L::date and not h.previo0 end as recuperado
      from cli c join hist h using (cliente_id)
      where c.imp > 0 and c.cliente_id <> ''
    ),
    k  as (select per, round(sum(importe), 2) importe, count(distinct pedido) pedidos from l group by 1),
    kc as (select per, count(*) filter (where imp > 0 and cliente_id <> '') clientes from cli group by 1),
    kt as (select per, count(*) filter (where nuevo) nuevos, count(*) filter (where recuperado) recuperados from tipo group by 1),
    dim as (
      select 'agente' d, agente clave, max(agente_nombre) nombre, per, sum(importe) imp from l group by 2, 4
      union all select 'cliente', cliente_id, max(cliente_nombre), per, sum(importe) from l group by 2, 4
      union all select 'grupo', grupo, null, per, sum(importe) from l group by 2, 4
      union all select 'familia', familia, null, per, sum(importe) from l group by 2, 4
      union all select 'uen', uen, null, per, sum(importe) from l group by 2, 4
    ),
    dimp as (
      select d, clave, max(nombre) nombre,
             round(coalesce(sum(imp) filter (where per = 1), 0), 2) a,
             round(coalesce(sum(imp) filter (where per = 0), 0), 2) b
      from dim group by 1, 2
    )
    select jsonb_build_object(
      'kpi', (select coalesce(jsonb_object_agg(s.per, jsonb_build_object(
                 'importe', coalesce(k.importe, 0), 'pedidos', coalesce(k.pedidos, 0), 'clientes', coalesce(kc.clientes, 0),
                 'nuevos', coalesce(kt.nuevos, 0), 'recuperados', coalesce(kt.recuperados, 0))), '{}'::jsonb)
              from (values (0), (1)) s(per) left join k using (per) left join kc using (per) left join kt using (per)),
      'dim', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'clave', clave, 'nombre', nombre, 'a', a, 'b', b)), '[]'::jsonb) from dimp),
      'nuevos', (select coalesce(jsonb_agg(cliente_id), '[]'::jsonb) from tipo where per = 1 and nuevo),
      'recuperados', (select coalesce(jsonb_agg(cliente_id), '[]'::jsonb) from tipo where per = 1 and recuperado),
      'desde_datos', (select min(fecha_dia) from ax.pedidos_venta_diario)
    )
  $q$, d1, h1, d0, h0, comercial._where(p)) into r;
  return r;
end $$;

grant execute on function comercial.demanda_inicio(jsonb, date, date, date, date) to authenticated;
commit;
