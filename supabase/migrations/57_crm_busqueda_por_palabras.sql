-- =====================================================================
-- APP B10 · CRM › Maestro de clientes: búsqueda más precisa y clientes «ocultos» (v0.49.0)
-- Antes el texto de búsqueda quitaba espacios y unía todos los datos, así que una búsqueda podía «saltar»
-- de un dato al siguiente (p. ej. «barros» encontraba el correo «xgabarro@susecosa»). Ahora:
--   · se conservan los espacios entre palabras (sin acentos ni signos) y cada dato va separado por « | »;
--   · los clientes con el texto en el NOMBRE salen primero.
-- Clientes ocultos: los que en AX tienen el nombre empezando por un símbolo (#, &, *, @, €, +, (…) o sin nombre
-- (cuentas marcadas, de baja o duplicadas). No cuentan en el resumen ni salen al buscar, salvo que se pida verlos
-- (p_ocultos). Los que empiezan por comillas (empresas extranjeras con el nombre entre comillas) NO se ocultan.
-- Idempotente (se puede ejecutar aunque ya se ejecutara la versión anterior de esta migración).
-- =====================================================================
begin;

-- Normaliza un texto conservando las palabras: mayúsculas, sin acentos, cualquier signo → un espacio
create or replace function comercial.nrm_txt(t text) returns text language sql immutable as $$
  select btrim(regexp_replace(upper(translate(coalesce(t,''), 'áàäâéèëêíìïîóòöôúùüûñçÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑÇ', 'aaaaeeeeiiiioooouuuuncAAAAEEEEIIIIOOOOUUUUNC')), '[^A-Z0-9]+', ' ', 'g'));
$$;

-- Cliente oculto: sin nombre, o el nombre empieza por un símbolo (no por letra de cualquier idioma, cifra o comillas)
create or replace function comercial.cli_oculto(t text) returns boolean language sql immutable as $$
  select btrim(coalesce(t, '')) = '' or left(btrim(t), 1) = any(array['#','&','*','@','€','+','(',')','[',']','{','}','!','¡','?','¿','$','%','/','\','.',',',';',':','-','_','=','<','>','|','~','^','`','''','º','ª','°','§','£','¥']);
$$;

alter table comercial.clientes drop column if exists busca;
alter table comercial.clientes add column busca text generated always as (
  ' ' || comercial.nrm_txt(nombre) || ' | ' || comercial.nrm_txt(cliente_cod) || ' | ' || comercial.nrm_txt(nif) || ' | ' ||
  comercial.nrm_txt(localidad) || ' | ' || comercial.nrm_txt(email) || ' | ' || comercial.nrm_txt(grupo_tiendas) || ' | ' ||
  comercial.nrm_txt(movil_ax) || ' ') stored;

drop function if exists comercial.crm_clientes_buscar(text, text[], text[], text[], text[], int, int);
create or replace function comercial.crm_clientes_buscar(
  p_q text default null, p_grupos text[] default null, p_provs text[] default null,
  p_estados text[] default null, p_avisos text[] default null, p_lim int default 300, p_off int default 0,
  p_ocultos boolean default false)
returns jsonb language plpgsql stable security invoker set search_path = comercial, public as $$
declare
  q text := comercial.nrm_txt(p_q);
  dig text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
  ids text[]; pag text[];
begin
  -- 1) filtros sobre la tabla; primero los que tienen el texto en el nombre, después el resto, por nombre
  select array_agg(c.cliente_cod order by (q <> '' and comercial.nrm_txt(c.nombre) like '%' || q || '%') desc, c.nombre, c.cliente_cod) into ids
  from comercial.clientes c
  left join comercial.provincias p on p.codigo = c.provincia_cod
  left join comercial.provincias p2 on p2.codigo = left(c.cp, 2)
  where (coalesce(p_ocultos, false) or not comercial.cli_oculto(c.nombre))
    and (q = '' or c.busca like '%' || q || '%' or c.cp like q || '%' or (length(dig) >= 3 and c.busca_tel like '%' || dig || '%'))
    and (coalesce(cardinality(p_grupos), 0) = 0 or coalesce(nullif(nullif(c.grupo_tiendas, ''), 'NOGRUPO'), '(sin dato)') = any(p_grupos))
    and (coalesce(cardinality(p_provs), 0) = 0 or coalesce(p.nombre, case when (coalesce(c.pais,'') in ('ESP','ES') or (coalesce(c.pais,'') = '' and c.cp ~ '^\d{5}$')) and c.cp ~ '^\d{5}$' then p2.nombre end, '(sin dato)') = any(p_provs))
    and (coalesce(cardinality(p_estados), 0) = 0 or (case when coalesce(c.bloqueado, 0) <> 0 then 'Bloqueado' else 'Activo' end) = any(p_estados));
  ids := coalesce(ids, '{}');
  -- 2) avisos: necesitan el municipio calculado de la vista, solo sobre los ya filtrados (se mantiene el orden)
  if coalesce(cardinality(p_avisos), 0) > 0 and cardinality(ids) > 0 then
    select coalesce(array_agg(x.cod order by x.pos), '{}') into ids
    from unnest(ids) with ordinality x(cod, pos)
    where exists (select 1 from comercial.clientes_v v where v.cliente_cod = x.cod and (
         ('Plazo sin descripción' = any(p_avisos) and v.cond_pago is not null and v.cond_pago_desc is null)
      or ('Municipio a revisar' = any(p_avisos) and v.es_espana and v.municipio_origen like '%revisar%')
      or ('CP no encontrado' = any(p_avisos) and v.es_espana and v.municipio_origen like '%no encontrado%')
      or ('Provincia distinta del CP' = any(p_avisos) and v.provincia_distinta_cp)
      or ('Sin código postal' = any(p_avisos) and v.es_espana and v.cp is null)));
  end if;
  -- 3) la página pedida, con todos los datos de la vista, en el mismo orden
  pag := ids[coalesce(p_off, 0) + 1 : case when p_lim is null then cardinality(ids) else coalesce(p_off, 0) + p_lim end];
  return jsonb_build_object(
    'total', cardinality(ids),
    'activos', (select count(*) from comercial.clientes c where c.cliente_cod = any(ids) and coalesce(c.bloqueado, 0) = 0),
    'filas', coalesce((select jsonb_agg(to_jsonb(v) - 'busca' - 'busca_tel' order by array_position(pag, v.cliente_cod))
                       from comercial.clientes_v v where v.cliente_cod = any(pag)), '[]'::jsonb));
end $$;
revoke all on function comercial.crm_clientes_buscar(text, text[], text[], text[], text[], int, int, boolean) from public, anon;
grant execute on function comercial.crm_clientes_buscar(text, text[], text[], text[], text[], int, int, boolean) to authenticated;

-- Resumen y avisos sin los clientes ocultos (el resumen dice cuántos hay)
create or replace function comercial.crm_clientes_resumen()
returns jsonb language sql stable security invoker set search_path = comercial, public as $$
  with b as (
    select c.cliente_cod, c.cond_pago, coalesce(c.bloqueado, 0) <> 0 as bloq,
           nullif(nullif(c.grupo_tiendas, ''), 'NOGRUPO') as grupo,
           coalesce(p.nombre, case when (coalesce(c.pais,'') in ('ESP','ES') or (coalesce(c.pais,'') = '' and c.cp ~ '^\d{5}$')) and c.cp ~ '^\d{5}$' then p2.nombre end) as provincia
    from comercial.clientes c
    left join comercial.provincias p on p.codigo = c.provincia_cod
    left join comercial.provincias p2 on p2.codigo = left(c.cp, 2)
    where not comercial.cli_oculto(c.nombre)
  )
  select jsonb_build_object(
    'total',      (select count(*) from b),
    'ocultos',    (select count(*) from comercial.clientes c where comercial.cli_oculto(c.nombre)),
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
create or replace function comercial.crm_clientes_avisos()
returns jsonb language sql stable security invoker set search_path = comercial, public as $$
  select jsonb_build_object(
    'Plazo sin descripción',     count(*) filter (where cond_pago is not null and cond_pago_desc is null),
    'Municipio a revisar',       count(*) filter (where es_espana and municipio_origen like '%revisar%'),
    'CP no encontrado',          count(*) filter (where es_espana and municipio_origen like '%no encontrado%'),
    'Provincia distinta del CP', count(*) filter (where provincia_distinta_cp),
    'Sin código postal',         count(*) filter (where es_espana and cp is null),
    'Dirección a revisar',       count(*) filter (where (es_espana and (municipio_origen like '%revisar%' or municipio_origen like '%no encontrado%' or cp is null)) or provincia_distinta_cp)
  ) from comercial.clientes_v where not comercial.cli_oculto(nombre);
$$;

commit;

-- Comprobación: resumen (total sin ocultos y cuántos ocultos) y búsqueda «barros» (primero los que lo tienen en el nombre)
select comercial.crm_clientes_resumen() - 'grupos' - 'provincias' - 'plazos' as resumen;
select x->>'cliente_cod' as codigo, x->>'nombre' as nombre, x->>'localidad' as localidad
from jsonb_array_elements(comercial.crm_clientes_buscar('barros', p_lim => 25)->'filas') x;
