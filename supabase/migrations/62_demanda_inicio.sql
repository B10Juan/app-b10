-- 62 · Comercial › Análisis de la demanda: pestaña «Inicio» (13/12/2026, petición de Juan)
-- Cuadro de mando comercial de un vistazo, inspirado en el dashboard comercial de AKSIS:
--   · comercial.demanda_inicio: KPIs del periodo frente al mismo periodo del año anterior (importe, pedidos, ticket medio,
--     clientes con compra, nuevos y recuperados) y repartos por agente, cliente, grupo de cliente y familia.
--   · comercial.demanda_estado_clientes: estado actual de cada cliente según su intervalo habitual de compra
--     (en riesgo / inactivo / perdido).
-- Mismas tablas que hasta ahora (ax.pedidos_venta_diario, migraciones 15-17); los filtros llegan en el JSON de siempre
-- (comercial._where): agente = grupo_comercial (SALESGROUP), grupo de cliente = tipo_cliente (SHOPGROUPID), etc.
--
-- Criterios (se explican también en la pantalla):
--   · Un pedido «con compra» es un pedido cuyo importe neto es positivo (las líneas negativas, anulaciones y
--     modificaciones, restan). Un cliente «con compra» en un periodo es el que tiene importe neto positivo en él.
--   · Nuevo: su primer pedido con compra de toda la historia cargada cae dentro del periodo.
--   · Recuperado: compra en el periodo, ya había comprado antes y no tenía ningún pedido con compra en los 365 días
--     anteriores al inicio del periodo.
--   · Para nuevos y recuperados la historia del cliente es completa (sin filtros): un cliente que ya compraba con otro
--     agente no cuenta como nuevo al filtrar por agente.
--   · Intervalo habitual: mediana de los días entre fechas de pedido con compra consecutivas (mínimo 7 días).
--     En riesgo: más del doble de su intervalo sin comprar. Inactivo: más de 4 veces. Perdido: más de 6 veces y,
--     como mínimo, un año. Con un único pedido no hay intervalo: solo puede salir como perdido (más de un año).
begin;

create or replace function comercial.demanda_inicio(p jsonb, d1 date, h1 date, d0 date, h0 date)
returns jsonb language plpgsql stable security invoker as $$
declare r jsonb;
begin
  execute format($q$
    with l as (
      select fecha_dia, pedido, coalesce(cliente_id, '') cliente_id, cliente_nombre, coalesce(grupo_comercial, '') agente,
             grupo_comercial_nombre agente_nombre, coalesce(tipo_cliente, '') grupo, coalesce(familia, '') familia, importe,
             case when fecha_dia between %1$L::date and %2$L::date then 1 else 0 end as per
      from ax.pedidos_venta_diario
      where %5$s and (fecha_dia between %1$L::date and %2$L::date or fecha_dia between %3$L::date and %4$L::date)
    ),
    cli as (select cliente_id, per, sum(importe) imp from l group by 1, 2),
    -- historia completa (sin filtros) de pedidos con compra de los clientes que compran en alguno de los dos periodos
    ped as (
      select x.cliente_id, x.pedido, min(x.fecha_dia) f
      from ax.pedidos_venta_diario x
      where x.cliente_id in (select cliente_id from cli where imp > 0)
      group by 1, 2 having sum(x.importe) > 0
    ),
    pri as (select cliente_id, min(f) primero from ped group by 1),
    tipo as (
      select c.per, c.cliente_id,
             (p.primero between (case c.per when 1 then %1$L::date else %3$L::date end) and (case c.per when 1 then %2$L::date else %4$L::date end)) as nuevo,
             (p.primero < (case c.per when 1 then %1$L::date else %3$L::date end)
              and not exists (select 1 from ped q where q.cliente_id = c.cliente_id
                                and q.f >= (case c.per when 1 then %1$L::date else %3$L::date end) - 365
                                and q.f <  (case c.per when 1 then %1$L::date else %3$L::date end))) as recuperado
      from cli c join pri p using (cliente_id)
      where c.imp > 0 and c.cliente_id <> ''
    ),
    k as (
      select per, round(sum(importe), 2) importe, count(distinct pedido) pedidos from l group by 1
    ),
    kc as (
      select per, count(*) filter (where imp > 0 and cliente_id <> '') clientes from cli group by 1
    ),
    kt as (
      select per, count(*) filter (where nuevo) nuevos, count(*) filter (where recuperado) recuperados from tipo group by 1
    ),
    dim as (
      select 'agente' d, agente clave, max(agente_nombre) nombre, per, sum(importe) imp from l group by 2, 4
      union all select 'cliente', cliente_id, max(cliente_nombre), per, sum(importe) from l group by 2, 4
      union all select 'grupo', grupo, null, per, sum(importe) from l group by 2, 4
      union all select 'familia', familia, null, per, sum(importe) from l group by 2, 4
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
      'desde_datos', (select min(fecha_dia) from ax.pedidos_venta_diario)
    )
  $q$, d1, h1, d0, h0, comercial._where(p)) into r;
  return r;
end $$;

create or replace function comercial.demanda_estado_clientes(p jsonb, ref date)
returns table (cliente_id text, cliente_nombre text, agente text, pedidos int, primero date, ultimo date,
               intervalo numeric, dias int, estado text, importe_12m numeric)
language plpgsql stable security invoker as $$
begin
  return query execute format($q$
    with ped as (
      select cliente_id, pedido, min(fecha_dia) f, sum(importe) imp, max(cliente_nombre) nom,
             max(coalesce(grupo_comercial_nombre, grupo_comercial)) ag
      from ax.pedidos_venta_diario
      where %1$s and fecha_dia <= %2$L::date and coalesce(cliente_id, '') <> ''
      group by 1, 2 having sum(importe) > 0
    ),
    fechas as (select distinct cliente_id, f from ped),
    gaps as (select cliente_id, f - lag(f) over (partition by cliente_id order by f) g from fechas),
    med as (select cliente_id, greatest(percentile_cont(0.5) within group (order by g), 7)::numeric md
            from gaps where g is not null group by 1),
    res as (
      select cliente_id, max(nom) nom, (array_agg(ag order by f desc))[1] ag, count(distinct f)::int n, min(f) pri, max(f) ult
      from ped group by 1
    ),
    imp12 as (
      select q.cliente_id, sum(q.imp) imp from ped q join res r using (cliente_id) where q.f > r.ult - 365 group by 1
    )
    select r.cliente_id, r.nom, r.ag, r.n, r.pri, r.ult, round(m.md, 1), (%2$L::date - r.ult)::int,
           case when (%2$L::date - r.ult) > greatest(6 * coalesce(m.md, 0), 365) then 'perdido'
                when m.md is null then 'un_pedido'
                when (%2$L::date - r.ult) > 4 * m.md then 'inactivo'
                when (%2$L::date - r.ult) > 2 * m.md then 'riesgo'
                else 'activo' end,
           round(i.imp, 2)
    from res r left join med m using (cliente_id) left join imp12 i using (cliente_id)
  $q$, comercial._where(p), ref);
end $$;

grant execute on function comercial.demanda_inicio(jsonb, date, date, date, date) to authenticated;
grant execute on function comercial.demanda_estado_clientes(jsonb, date) to authenticated;
commit;
