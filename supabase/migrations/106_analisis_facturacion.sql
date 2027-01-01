-- =====================================================================
-- 106 · Comercial › Análisis facturación (01/01/2027, petición de Juan)
-- Comparativo N / N-1 como el del Análisis de la demanda, con las líneas de factura de venta que ya hay en
-- ax.facturas_venta_lineas (las suben desde Rappels; aquí no se carga ni se cambia nada).
--  · Importe = LINEAMOUNTsinDPP: neto con todos los descuentos, incluido el pronto pago (Juan, 01/01/2027; cambiado con la 108). Los abonos restan.
--  · Agente y Delegado APP: los mismos del Análisis de la demanda (clientes_agente_g y agentes_delegado): el que tiene hoy
--    el cliente, para toda su historia. Cuentas agrupadas (clientes_grupos): cuentan como un solo cliente.
--  · UEN «Muebles» (2025) y «Aseo» (2026) son la misma: se muestran como «Aseo».
--  · BH-J12-ARN-16 y BH-SP7-ARN-16 (284.342,50 € de 2025) pasan de «Otros Ingresos» a Baño. Solo aquí: las facturas no se tocan.
--  · Permiso propio «facturacion». Todas las funciones lo comprueban y respetan el perfil comercial (mis_clientes).
--  · jit = off en las funciones: con el JIT de PostgreSQL la consulta principal tardaba 2,8 s; sin él, menos de 1 s.
-- Requiere la 40, 72, 78, 91, 96 y 102. Idempotente.
-- =====================================================================
begin;

insert into core.modulos (codigo, nombre, grupo, orden) values ('facturacion','Análisis facturación','Comercial',45)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

-- Líneas de factura con el cliente principal y su agente y delegado de hoy. Uso interno (sin permisos para los usuarios).
create or replace view comercial.facturacion_v as
  select f.fecha, f.anio, f.mes, f.factura, f.cliente_cod as cuenta,
         coalesce(cg.principal, f.cliente_cod, '') as cliente, f.cliente as cliente_nombre,
         coalesce(ca.agente, '') as agente, ca.agente_nombre, coalesce(ad.delegado, '') as delegado_app,
         coalesce(f.shopgroup, '') as tipo_cliente,
         case when r.articulo is not null then r.uen when f.uen ~* 'muebles?\s*$' then 'U.E.N. - Aseo' else coalesce(f.uen, '') end as uen,
         coalesce(r.familia, f.familia, '') as familia, coalesce(r.producto, f.producto, '') as producto,
         upper(coalesce(nullif(btrim(ca.pais), ''), f.pais, '')) as pais, upper(coalesce(btrim(f.provincia), '')) as provincia,
         coalesce(f.importe, 0) as importe, coalesce(f.cantidad, 0) as cantidad, coalesce(f.tipo_doc, '') ~* '^ab' as abono
  from ax.facturas_venta_lineas f
  left join comercial.clientes_grupos cg on cg.cliente_id = f.cliente_cod
  left join comercial.clientes_agente_g ca on ca.cliente_id = coalesce(cg.principal, f.cliente_cod)
  left join comercial.agentes_delegado ad on ad.agente = ca.agente
  -- Dos bañeras de 2025 que no están en la hoja de artículos (Inventable) y el Excel deja en «Otros Ingresos» (Juan, 01/01/2027)
  left join (values ('BH-J12-ARN-16', 'U.E.N. - Baño', 'Bañera con hidromasaje', 'BH-J12'),
                    ('BH-SP7-ARN-16', 'U.E.N. - Baño', 'Bañera con hidromasaje', 'BH-SP7')) r(articulo, uen, familia, producto)
         on r.articulo = f.articulo_id and f.uen = 'Otros Ingresos';
revoke all on comercial.facturacion_v from public, anon, authenticated;

-- Filtro: p = {"uen":["…"], …}; sin la clave (o vacía) no filtra; '' = sin dato
create or replace function comercial.fact_ok(p jsonb, k text, v text) returns boolean language sql immutable as $$
  select case when jsonb_typeof(p->k) = 'array' and jsonb_array_length(p->k) > 0 then (p->k) ? coalesce(v, '') else true end $$;

create or replace function comercial.fact_lineas(p jsonb, mc text[]) returns setof comercial.facturacion_v language sql stable as $$
  select * from comercial.facturacion_v v
  where (mc is null or v.cuenta = any(mc))
    and comercial.fact_ok(p, 'agente', v.agente) and comercial.fact_ok(p, 'delegado_app', v.delegado_app)
    and comercial.fact_ok(p, 'tipo_cliente', v.tipo_cliente) and comercial.fact_ok(p, 'cliente', v.cliente)
    and comercial.fact_ok(p, 'pais', v.pais) and comercial.fact_ok(p, 'provincia', v.provincia)
    and comercial.fact_ok(p, 'uen', v.uen) and comercial.fact_ok(p, 'familia', v.familia) and comercial.fact_ok(p, 'producto', v.producto) $$;
revoke all on function comercial.fact_lineas(jsonb, text[]) from public, anon, authenticated;

-- Años con facturas
create or replace function comercial.fact_info()
returns table (anio int, desde date, hasta date, lineas bigint, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
declare mc text[] := comercial.mis_clientes();
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  return query select f.anio, min(f.fecha), max(f.fecha), count(*), round(sum(f.importe), 2)
    from ax.facturas_venta_lineas f where mc is null or f.cliente_cod = any(mc) group by 1 order by 1;
end $$;

-- Valores de un desplegable, con los demás filtros aplicados
create or replace function comercial.fact_opciones(dim text, p jsonb)
returns table (clave text, nombre text, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  if dim not in ('agente','delegado_app','tipo_cliente','cliente','pais','provincia','uen','familia','producto') then raise exception 'Filtro no válido: %', dim; end if;
  return query execute format('select l.%I, %s, round(sum(l.importe), 2) from comercial.fact_lineas($1, $2) l group by 1', dim,
    case dim when 'agente' then 'max(l.agente_nombre)' when 'cliente' then 'coalesce(max(l.cliente_nombre) filter (where l.cuenta = l.cliente), max(l.cliente_nombre))' else 'null::text' end)
    using coalesce(p, '{}'::jsonb) - dim, comercial.mis_clientes();
end $$;

-- Importe y unidades por mes de los años pedidos; hasta = 'MM-DD' (mismo día en todos) o vacío
create or replace function comercial.fact_serie(p jsonb, anios int[], hasta text default null)
returns table (anio int, mes int, importe numeric, unidades numeric)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
declare mc text[] := comercial.mis_clientes();
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  return query select l.anio, l.mes, round(sum(l.importe), 2), sum(l.cantidad)
    from comercial.fact_lineas(coalesce(p, '{}'::jsonb), mc) l
    where l.anio = any(anios) and (coalesce(hasta, '') = '' or to_char(l.fecha, 'MM-DD') <= hasta) group by 1, 2 order by 1, 2;
end $$;

-- Estado de los clientes en la fecha ref según su última factura con importe positivo (mismos plazos que la demanda)
create or replace function comercial.fact_estado_clientes(p jsonb, ref date)
returns table (cliente_id text, cliente_nombre text, agente text, delegado text, ultimo date, dias int, estado text, importe_12m numeric)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
declare mc text[] := comercial.mis_clientes();
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  return query
  with l as materialized (select * from comercial.fact_lineas(coalesce(p, '{}'::jsonb), mc) x where x.fecha <= ref and x.cliente <> ''),
  u as (select l.cliente, max(l.fecha) filter (where l.importe > 0) ult, max(l.agente_nombre) ag, max(l.delegado_app) de,
               coalesce(max(l.cliente_nombre) filter (where l.cuenta = l.cliente), max(l.cliente_nombre)) nom from l group by 1),
  i as (select l.cliente, sum(l.importe) imp from l join u using (cliente) where l.fecha > u.ult - interval '12 months' group by 1)
  select u.cliente, u.nom, u.ag, u.de, u.ult, (ref - u.ult)::int,
         case when u.ult < ref - interval '24 months' then 'perdido' when u.ult < ref - interval '12 months' then 'inactivo'
              when u.ult < ref - interval '6 months' then 'riesgo' else 'activo' end, round(i.imp, 2)
  from u left join i using (cliente) where u.ult is not null;
end $$;

-- Todo lo de la pantalla: KPIs, repartos por dimensión y clientes, del periodo (d1-h1) y del mismo del año anterior (d0-h0)
-- Nuevo: factura en el periodo, no tenía facturas en los 365 días anteriores ni compras más antiguas (facturas, o pedidos
-- desde 2023). Recuperado: igual, pero sí había comprado antes. Hace falta un año de facturas antes del periodo.
-- Solo se calcula con con_nr = true. Está desactivado (Juan, 01/01/2027: ya se ve en la demanda); se activa en facturacion.js.
create or replace function comercial.fact_inicio(p jsonb, d1 date, h1 date, d0 date, h0 date, con_nr boolean default false)
returns jsonb language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
declare mc text[] := comercial.mis_clientes(); r jsonb; ini date;
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  select date_trunc('year', min(f.fecha))::date into ini from ax.facturas_venta_lineas f;
  with l as materialized (
    select x.*, case when x.fecha between d1 and h1 then 1 else 0 end per
    from comercial.fact_lineas(coalesce(p, '{}'::jsonb), mc) x
    where x.fecha between d1 and h1 or x.fecha between d0 and h0),
  cli as materialized (
    select l.cliente, coalesce(max(l.cliente_nombre) filter (where l.cuenta = l.cliente), max(l.cliente_nombre)) nombre,
           max(l.agente_nombre) agente, max(l.delegado_app) delegado, max(l.tipo_cliente) grupo, max(l.pais) pais,
           coalesce(sum(l.importe) filter (where per = 1), 0) a, coalesce(sum(l.importe) filter (where per = 0), 0) b,
           coalesce(sum(l.cantidad) filter (where per = 1), 0) ua, coalesce(sum(l.cantidad) filter (where per = 0), 0) ub,
           count(distinct l.factura) filter (where per = 1) facturas,
           min(l.fecha) filter (where per = 1 and l.importe > 0) primera, max(l.fecha) filter (where l.importe > 0) ultima
    from l where l.cliente <> '' group by 1),
  -- historia sin filtros (un cliente que ya compraba otro producto no es nuevo)
  hf as materialized (
    select coalesce(cg.principal, f.cliente_cod) cliente,
           bool_or(f.fecha >= d1 - 365 and f.fecha < d1) pa, bool_or(f.fecha >= d0 - 365 and f.fecha < d0) pb,
           max(f.fecha) filter (where f.fecha < d1) ult1, min(f.fecha) prim
    from ax.facturas_venta_lineas f left join comercial.clientes_grupos cg on cg.cliente_id = f.cliente_cod
    where con_nr and f.importe > 0 and f.fecha < h1 + 1 group by 1),
  hp as materialized (
    select d.cliente_id cliente, min(make_date(d.anio, d.mes, 1)) prim, max(d.ultimo_dia) filter (where d.ultimo_dia < d1 - 365) ult1
    from comercial.demanda_mes d where con_nr and d.importe > 0 group by 1),
  t as (
    select c.*, case when not con_nr or c.a <= 0 or ini > d1 - 365 or coalesce(hf.pa, false) then null
                     when least(hf.prim, hp.prim) < d1 - 365 then 'recuperado' else 'nuevo' end tipo,
           case when not con_nr or c.b <= 0 or ini > d0 - 365 or coalesce(hf.pb, false) then null
                when least(hf.prim, hp.prim) < d0 - 365 then 'recuperado' else 'nuevo' end tipo0,
           greatest(hf.ult1, hp.ult1) ult_ant
    from cli c left join hf using (cliente) left join hp using (cliente)),
  dim as (
    select 'agente' d, agente clave, max(agente_nombre) nombre, null::text padre, per, sum(importe) imp, sum(cantidad) uds from l group by 2, 5
    union all select 'delegado_app', delegado_app, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
    union all select 'grupo', tipo_cliente, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
    union all select 'uen', uen, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
    union all select 'pais', pais, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
    union all select 'familia', familia, null, null, per, sum(importe), sum(cantidad) from l group by 2, 5
    union all select 'producto', producto, null, familia, per, sum(importe), sum(cantidad) from l group by 2, 4, 5),
  k as (select per, round(sum(importe), 2) importe, sum(cantidad) unidades, count(distinct factura) facturas,
               count(distinct factura) filter (where abono) con_abono, round(coalesce(sum(importe) filter (where abono), 0), 2) abonos from l group by 1)
  select jsonb_build_object(
    'kpi', coalesce((select jsonb_object_agg(per, to_jsonb(k) - 'per') from k), '{}'::jsonb),
    'clientes', (select jsonb_build_object('a', count(*) filter (where a > 0), 'b', count(*) filter (where b > 0),
                   'nuevos', count(*) filter (where tipo = 'nuevo'), 'recuperados', count(*) filter (where tipo = 'recuperado'),
                   'nuevos0', count(*) filter (where tipo0 = 'nuevo'), 'recuperados0', count(*) filter (where tipo0 = 'recuperado')) from t),
    'historia', jsonb_build_object('a', ini <= d1 - 365, 'b', ini <= d0 - 365, 'desde', ini),
    'dim', coalesce((select jsonb_agg(to_jsonb(z)) from (select d, clave, max(nombre) nombre, padre,
                   round(coalesce(sum(imp) filter (where per = 1), 0), 2) a, round(coalesce(sum(imp) filter (where per = 0), 0), 2) b,
                   coalesce(sum(uds) filter (where per = 1), 0) ua, coalesce(sum(uds) filter (where per = 0), 0) ub from dim group by d, clave, padre) z), '[]'::jsonb),
    'cli', coalesce((select jsonb_agg(jsonb_build_object('clave', cliente, 'nombre', nombre, 'agente', agente, 'delegado', delegado, 'grupo', grupo, 'pais', pais,
                   'a', round(a, 2), 'b', round(b, 2), 'ua', ua, 'ub', ub, 'facturas', facturas, 'primera', primera, 'ultima', ultima, 'ult_ant', ult_ant, 'tipo', tipo)) from t), '[]'::jsonb)
  ) into r;
  return r;
end $$;

do $$ declare f text; begin
  foreach f in array array['fact_info()','fact_opciones(text,jsonb)','fact_serie(jsonb,int[],text)','fact_estado_clientes(jsonb,date)','fact_inicio(jsonb,date,date,date,date,boolean)'] loop
    execute format('revoke all on function comercial.%s from public, anon', f);
    execute format('grant execute on function comercial.%s to authenticated', f);
  end loop;
end $$;
commit;
notify pgrst, 'reload schema';

-- Comprobación (neto sin pronto pago): 2025 = 7.008.426,74 € y 46.004 líneas; 2026 = 7.403.566,89 € y 45.682 líneas
select anio, count(*) lineas, round(sum(importe), 2) importe, max(fecha) hasta from ax.facturas_venta_lineas group by 1 order by 1;
