-- =====================================================================
-- APP B10 · CRM › Tabla de clientes: apertura rápida (v0.43.0)
-- La pantalla ya no lee los 13.000 clientes al abrir. Al entrar solo pide un resumen (recuentos sobre
-- la tabla, sin calcular municipios) y la lista se pide al servidor al buscar o filtrar, de 300 en 300.
--   comercial.crm_clientes_resumen()  → totales y opciones de los filtros (grupo, provincia, estado)
--   comercial.crm_clientes_avisos()   → recuento de avisos (usa la vista con el municipio: se pide aparte)
--   comercial.crm_clientes_buscar(…)  → { total, filas } con los filtros aplicados en el servidor
-- Todas con los permisos de quien llama (RLS «crm» de la migración 50). Idempotente.
-- =====================================================================
begin;

-- Texto de búsqueda precalculado (sin acentos, mayúsculas, sin espacios ni signos) y cifras de los teléfonos:
-- se calculan solos al cargar el Excel, así buscar no tiene que normalizar 13.000 filas cada vez.
alter table comercial.clientes add column if not exists busca text generated always as (comercial.nrm(
  coalesce(nombre,'') || ' ' || coalesce(cliente_cod,'') || ' ' || coalesce(nif,'') || ' ' || coalesce(localidad,'') || ' ' ||
  coalesce(email,'') || ' ' || coalesce(grupo_tiendas,'') || ' ' || coalesce(movil_ax,''))) stored;
alter table comercial.clientes add column if not exists busca_tel text generated always as (regexp_replace(
  coalesce(telefono,'') || ' ' || coalesce(telefono_aux,'') || ' ' || coalesce(movil_ax,''), '\D', '', 'g')) stored;

-- Resumen: recuentos sobre la tabla base (rápido)
create or replace function comercial.crm_clientes_resumen()
returns jsonb language sql stable security invoker set search_path = comercial, public as $$
  with b as (
    select c.cliente_cod, c.cond_pago, coalesce(c.bloqueado, 0) <> 0 as bloq,
           nullif(nullif(c.grupo_tiendas, ''), 'NOGRUPO') as grupo,
           coalesce(p.nombre, case when (coalesce(c.pais,'') in ('ESP','ES') or (coalesce(c.pais,'') = '' and c.cp ~ '^\d{5}$')) and c.cp ~ '^\d{5}$' then p2.nombre end) as provincia
    from comercial.clientes c
    left join comercial.provincias p on p.codigo = c.provincia_cod
    left join comercial.provincias p2 on p2.codigo = left(c.cp, 2)
  )
  select jsonb_build_object(
    'total',      (select count(*) from b),
    'bloqueados', (select count(*) from b where bloq),
    'con_grupo',  (select count(*) from b where grupo is not null),
    'n_grupos',   (select count(distinct grupo) from b),
    'grupos',     (select coalesce(jsonb_agg(jsonb_build_object('v', g, 'n', n) order by n desc, g), '[]'::jsonb)
                   from (select coalesce(grupo, '(sin dato)') as g, count(*) as n from b group by 1) x),
    'provincias', (select coalesce(jsonb_agg(jsonb_build_object('v', v, 'n', n) order by n desc, v), '[]'::jsonb)
                   from (select coalesce(provincia, '(sin dato)') as v, count(*) as n from b group by 1) x),
    'plazos',     (select coalesce(jsonb_agg(jsonb_build_object('v', cond_pago, 'n', n)), '[]'::jsonb)
                   from (select cond_pago, count(*) as n from b where cond_pago is not null group by 1) x)
  );
$$;

-- Recuento de avisos (necesita el municipio calculado de la vista: ~2 s, se pide después de pintar)
create or replace function comercial.crm_clientes_avisos()
returns jsonb language sql stable security invoker set search_path = comercial, public as $$
  select jsonb_build_object(
    'Plazo sin descripción',     count(*) filter (where cond_pago is not null and cond_pago_desc is null),
    'Municipio a revisar',       count(*) filter (where es_espana and municipio_origen like '%revisar%'),
    'CP no encontrado',          count(*) filter (where es_espana and municipio_origen like '%no encontrado%'),
    'Provincia distinta del CP', count(*) filter (where provincia_distinta_cp),
    'Sin código postal',         count(*) filter (where es_espana and cp is null),
    'Dirección a revisar',       count(*) filter (where (es_espana and (municipio_origen like '%revisar%' or municipio_origen like '%no encontrado%' or cp is null)) or provincia_distinta_cp)
  ) from comercial.clientes_v;
$$;

-- Búsqueda con filtros. p_q: texto en nombre, código, NIF, localidad, correo, grupo y contacto, sin acentos ni
-- espacios («banos 10» encuentra «BAÑOS 10, S.L.»); si lleva 3 cifras o más, también en los teléfonos. Listas vacías o nulas = sin filtro.
-- p_lim nulo = todos (para exportar).
create or replace function comercial.crm_clientes_buscar(
  p_q text default null, p_grupos text[] default null, p_provs text[] default null,
  p_estados text[] default null, p_avisos text[] default null, p_lim int default 300, p_off int default 0)
returns jsonb language plpgsql stable security invoker set search_path = comercial, public as $$
declare
  q text := comercial.nrm(p_q);
  dig text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  ids text[]; pag text[];
begin
  -- 1) filtros sobre la tabla (rápido), ya ordenados por nombre
  select array_agg(c.cliente_cod order by c.nombre, c.cliente_cod) into ids
  from comercial.clientes c
  left join comercial.provincias p on p.codigo = c.provincia_cod
  left join comercial.provincias p2 on p2.codigo = left(c.cp, 2)
  where (q = '' or c.busca like '%' || q || '%' or c.cp like q || '%' or (length(dig) >= 3 and c.busca_tel like '%' || dig || '%'))
    and (coalesce(cardinality(p_grupos), 0) = 0 or coalesce(nullif(nullif(c.grupo_tiendas, ''), 'NOGRUPO'), '(sin dato)') = any(p_grupos))
    and (coalesce(cardinality(p_provs), 0) = 0 or coalesce(p.nombre, case when (coalesce(c.pais,'') in ('ESP','ES') or (coalesce(c.pais,'') = '' and c.cp ~ '^\d{5}$')) and c.cp ~ '^\d{5}$' then p2.nombre end, '(sin dato)') = any(p_provs))
    and (coalesce(cardinality(p_estados), 0) = 0 or (case when coalesce(c.bloqueado, 0) <> 0 then 'Bloqueado' else 'Activo' end) = any(p_estados));
  ids := coalesce(ids, '{}');
  -- 2) avisos: necesitan el municipio calculado de la vista, solo sobre los ya filtrados
  if coalesce(cardinality(p_avisos), 0) > 0 and cardinality(ids) > 0 then
    select coalesce(array_agg(v.cliente_cod order by v.nombre, v.cliente_cod), '{}') into ids
    from comercial.clientes_v v where v.cliente_cod = any(ids) and (
         ('Plazo sin descripción' = any(p_avisos) and v.cond_pago is not null and v.cond_pago_desc is null)
      or ('Municipio a revisar' = any(p_avisos) and v.es_espana and v.municipio_origen like '%revisar%')
      or ('CP no encontrado' = any(p_avisos) and v.es_espana and v.municipio_origen like '%no encontrado%')
      or ('Provincia distinta del CP' = any(p_avisos) and v.provincia_distinta_cp)
      or ('Sin código postal' = any(p_avisos) and v.es_espana and v.cp is null));
  end if;
  -- 3) la página pedida, con todos los datos de la vista
  pag := ids[coalesce(p_off, 0) + 1 : case when p_lim is null then cardinality(ids) else coalesce(p_off, 0) + p_lim end];
  return jsonb_build_object(
    'total', cardinality(ids),
    'activos', (select count(*) from comercial.clientes c where c.cliente_cod = any(ids) and coalesce(c.bloqueado, 0) = 0),
    'filas', coalesce((select jsonb_agg(to_jsonb(v) - 'busca' - 'busca_tel' order by v.nombre, v.cliente_cod)
                       from comercial.clientes_v v where v.cliente_cod = any(pag)), '[]'::jsonb));
end $$;

revoke all on function comercial.crm_clientes_resumen() from public, anon;
revoke all on function comercial.crm_clientes_avisos() from public, anon;
revoke all on function comercial.crm_clientes_buscar(text, text[], text[], text[], text[], int, int) from public, anon;
grant execute on function comercial.crm_clientes_resumen() to authenticated;
grant execute on function comercial.crm_clientes_avisos() to authenticated;
grant execute on function comercial.crm_clientes_buscar(text, text[], text[], text[], text[], int, int) to authenticated;

commit;

select comercial.crm_clientes_resumen() - 'grupos' - 'provincias' - 'plazos' as resumen;
