-- =====================================================================
-- 112 · Análisis facturación › Costes de transporte (02/01/2027, petición de Juan)
-- Ventas por tipo de Incoterm (ya corregido con las reglas de la 110), por mes, grupo y cliente, y coste de transporte de la
-- contabilidad (cuentas 624 menos los portes de compras) por mes contable y por el mes al que corresponde cada cargo.
-- Solo lee: no cambia ningún dato. Idempotente. Requiere la 108 y la 110.
-- =====================================================================
begin;

-- Misma vista que en la 108, con el identificador de la línea al final
create or replace view comercial.facturacion_v as
  select f.fecha, f.anio, f.mes, f.factura, f.cliente_cod as cuenta,
         coalesce(cg.principal, f.cliente_cod, '') as cliente, f.cliente as cliente_nombre,
         coalesce(ca.agente, '') as agente, ca.agente_nombre, coalesce(ad.delegado, '') as delegado_app,
         coalesce(f.shopgroup, '') as tipo_cliente,
         case when r.articulo is not null then r.uen when f.uen ~* 'muebles?\s*$' then 'U.E.N. - Aseo' else coalesce(f.uen, '') end as uen,
         coalesce(r.familia, f.familia, '') as familia, coalesce(r.producto, f.producto, '') as producto,
         upper(coalesce(nullif(btrim(ca.pais), ''), f.pais, '')) as pais, upper(coalesce(btrim(f.provincia), '')) as provincia,
         coalesce(f.importe, 0) as importe, coalesce(f.cantidad, 0) as cantidad, coalesce(f.tipo_doc, '') ~* '^ab' as abono,
         f.id   -- para unir con el Incoterm corregido
  from ax.facturas_venta_lineas f
  left join comercial.clientes_grupos cg on cg.cliente_id = f.cliente_cod
  left join comercial.clientes_agente_g ca on ca.cliente_id = coalesce(cg.principal, f.cliente_cod)
  left join comercial.agentes_delegado ad on ad.agente = ca.agente
  -- Dos bañeras de 2025 que no están en la hoja de artículos (Inventable) y el Excel deja en «Otros Ingresos» (Juan, 01/01/2027)
  left join (values ('BH-J12-ARN-16', 'U.E.N. - Baño', 'Bañera con hidromasaje', 'BH-J12'),
                    ('BH-SP7-ARN-16', 'U.E.N. - Baño', 'Bañera con hidromasaje', 'BH-SP7')) r(articulo, uen, familia, producto)
         on r.articulo = f.articulo_id and f.uen = 'Otros Ingresos';
revoke all on comercial.facturacion_v from public, anon, authenticated;

-- Ventas netas: una fila por año, bloque, grupo y cliente, con los 12 meses.
-- bloque: sin = otros ingresos, sin transporte · exw = lo paga el cliente · con = lo paga B10 · nd = sin Incoterm · nc = Incoterm sin cargar
create or replace function comercial.fact_transporte(p jsonb, anios int[], hasta text default null)
returns jsonb language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' set enable_nestloop = off as $$
declare r jsonb; mc text[];
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  mc := comercial.mis_clientes();   -- una sola vez: dentro de la consulta se recalcularía en cada línea
  with k as materialized (select * from comercial._incoterm_calc()),
  i as materialized (select v.id, k.final from comercial.incoterm_lineas_v v join k using (cliente_cod, inc, modo, grupo, uen) where v.anio = any(anios)),
  l as (select x.anio, x.mes, x.tipo_cliente g, x.cliente c, x.cuenta, x.cliente_nombre, x.importe,
               case when i.id is null then 'nc' when i.final = 'OTROS' then 'sin' when i.final in ('EXW', 'FCA') then 'exw' when i.final = '' then 'nd' else 'con' end b
        from comercial.fact_lineas(coalesce(p, '{}'::jsonb), mc) x left join i using (id)
        where x.anio = any(anios) and (hasta is null or to_char(x.fecha, 'MM-DD') <= hasta)),
  s as (select anio, b, g, c, mes, round(sum(importe), 2) v from l group by 1, 2, 3, 4, 5),
  n as (select c, coalesce(max(cliente_nombre) filter (where cuenta = c), max(cliente_nombre)) nombre from l group by 1)
  select jsonb_build_object(
    'filas', coalesce((select jsonb_agg(jsonb_build_object('a', z.anio, 'b', z.b, 'g', z.g, 'c', z.c, 'm', z.m)) from
      (select anio, b, g, c, jsonb_object_agg(mes, v) m from s where v <> 0 group by 1, 2, 3, 4) z), '[]'::jsonb),
    'nombres', coalesce((select jsonb_object_agg(c, nombre) from n), '{}'::jsonb)) into r;
  return r;
end $$;

-- Mes al que corresponde un cargo, si el texto del apunte acaba en MM/AA (los de LM y BCM: «… bcm-log online 11/26»)
create or replace function comercial._mes_texto(t text, f_anio int, f_mes int) returns int language sql immutable as $$
  select case when x.a is not null and x.a between f_anio * 12 + f_mes - 13 and f_anio * 12 + f_mes - 1 then x.a else f_anio * 12 + f_mes - 1 end
  from (select (2000 + m[2]::int) * 12 + m[1]::int - 1 a from (select regexp_match(t, '(?:^|[^0-9/])(0?[1-9]|1[0-2])/(2[0-9])\s*(?:\(fp[0-9]+\))?\s*$') m) q) x $$;
revoke all on function comercial._mes_texto(text, int, int) from public, anon, authenticated;

-- Coste de transporte de la contabilidad (cuentas 624 sin 624000002, compras). null si el usuario no ve los cierres o solo ve sus clientes.
-- da/dm = año y mes al que corresponde: el del texto (MM/AA) o, si no lo trae, el de la factura o asiento que cita (anulaciones y
-- reclasificaciones: «anulación asiento gen642884», «Reclasif. a promociones fp085867»). Si no hay forma de saberlo, el del asiento.
-- x = ajuste de Excel del cierre (periodificación mensual de LM y BCM): está en la PyG, pero no es coste real.
create or replace function comercial.fact_coste_transporte()
returns jsonb language plpgsql stable security definer set search_path = comercial, core, public as $$
declare r jsonb;
begin
  if not core.puede('facturacion') then raise exception 'Sin permiso'; end if;
  if not core.puede('cierres') or comercial.mis_clientes() is not null then return null; end if;
  with c as materialized (select * from finanzas.cierre_cargas where hasta_mes is not null),
  a as materialized (
    select x.id, x.anio, x.mes, x.cuenta, coalesce(q.nombre, x.cuenta) nombre, lower(coalesce(x.asiento, '')) asiento, x.importe, coalesce(x.origen, '') = 'Excel' ex,
           x.anio * 12 + x.mes - 1 p, comercial._mes_texto(x.texto, x.anio, x.mes) t,
           lower(replace((regexp_match(x.texto, '((?:gen|fp) ?[0-9]{5,8})', 'i'))[1], ' ', '')) ref
    from finanzas.cierre_apuntes x join c on c.anio = x.anio and c.carga = x.carga left join finanzas.cierre_cuentas q on q.anio = x.anio and q.cuenta = x.cuenta
    where x.cuenta like '624%' and x.cuenta <> '624000002' and x.tipo = 'E' and not x.inmueble),
  -- hasta tres saltos: anulación → anulación → factura. El importe tiene que ser el mismo (un asiento puede citar varias facturas)
  s0 as materialized (select a.*, case when t <> p then t end d from a),
  s1 as materialized (select s.*, coalesce(s.d, (select max(o.d) from s0 o where o.d is not null and abs(o.importe) = abs(s.importe) and o.asiento in (s.ref, regexp_replace(s.ref, '([0-9])\1\1', '\1\1')))) d1 from s0 s),
  s2 as materialized (select s.*, coalesce(s.d1, (select max(o.d1) from s1 o where o.d1 is not null and abs(o.importe) = abs(s.importe) and o.asiento in (s.ref, regexp_replace(s.ref, '([0-9])\1\1', '\1\1')))) d2 from s1 s),
  s3 as materialized (select s.*, coalesce(s.d2, (select max(o.d2) from s2 o where o.d2 is not null and abs(o.importe) = abs(s.importe) and o.asiento in (s.ref, regexp_replace(s.ref, '([0-9])\1\1', '\1\1')))) d3 from s2 s),
  g as (select anio, mes, cuenta, max(nombre) nombre, ex x, coalesce(d3, p) / 12 da, coalesce(d3, p) % 12 + 1 dm, round(sum(importe), 2) v, count(*) n from s3 group by anio, mes, cuenta, ex, coalesce(d3, p))
  select jsonb_build_object('cierres', coalesce((select jsonb_object_agg(anio, hasta_mes) from c), '{}'::jsonb),
    'filas', coalesce((select jsonb_agg(to_jsonb(g)) from g where v <> 0), '[]'::jsonb)) into r;
  return r;
end $$;

do $$ declare f text; begin
  foreach f in array array['fact_transporte(jsonb,int[],text)','fact_coste_transporte()'] loop
    execute format('revoke all on function comercial.%s from public, anon', f);
    execute format('grant execute on function comercial.%s to authenticated', f);
  end loop;
end $$;
commit;
notify pgrst, 'reload schema';

-- Comprobación: transporte de ventas contabilizado por año (meses cerrados)
select c.anio, c.hasta_mes, round(sum(a.importe), 2) transporte
from finanzas.cierre_cargas c join finanzas.cierre_apuntes a on a.anio = c.anio and a.carga = c.carga and a.mes <= c.hasta_mes
where a.cuenta like '624%' and a.cuenta <> '624000002' and a.tipo = 'E' and not a.inmueble group by 1, 2 order by 1;
