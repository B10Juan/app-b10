-- 75 · Análisis de la demanda: desplegables de los filtros rápidos (16/12/2026)
-- Los valores de cada filtro (agentes, países, provincias, familias…) se calculaban leyendo todas las líneas de pedido
-- y, para agente y delegado, buscando el último delegado de cada cliente uno a uno. Ahora:
--  · comercial.cliente_delegado: delegado actual de cada cliente (columna «Delegados» de su pedido más reciente que lo
--    tenga), guardado al subir los pedidos en vez de calcularse en cada consulta. La vista comercial.cliente_actual lo usa.
--  · comercial.demanda_opciones_f y demanda_opciones_zona leen la tabla resumen comercial.demanda_mes (mismos filtros
--    en cascada) y comprueban el permiso una sola vez.
-- Ejecutar después de la 72 (agentes agrupados). Si se vuelve a ejecutar la 72, repetir esta.
begin;

-- 1) Delegado actual de cada cliente
create table if not exists comercial.cliente_delegado (cliente_id text primary key, delegado text not null, fecha date);
alter table comercial.cliente_delegado enable row level security;
drop policy if exists cliente_delegado_ver on comercial.cliente_delegado;
create policy cliente_delegado_ver on comercial.cliente_delegado for select to authenticated using ((select core.puede('demanda')));
grant select on comercial.cliente_delegado to authenticated;

create or replace function comercial.cliente_delegado_rehacer() returns int
language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int;
begin
  delete from comercial.cliente_delegado;
  insert into comercial.cliente_delegado (cliente_id, delegado, fecha)
  select distinct on (cliente_id) cliente_id, delegado, fecha_dia from ax.pedidos_venta_diario
  where cliente_id is not null and nullif(btrim(delegado), '') is not null
  order by cliente_id, fecha desc;
  get diagnostics n = row_count; return n;
end $$;
select comercial.cliente_delegado_rehacer();

-- La vista del agente y delegado actuales (con el agente agrupado si existe la migración 72)
do $$
declare ag text := case when to_regclass('comercial.clientes_agente_g') is not null then 'comercial.clientes_agente_g' else 'ax.clientes_agente' end;
begin
  execute format($v$create or replace view comercial.cliente_actual with (security_invoker = true) as
    select c.cliente_id, c.agente, c.agente_nombre, d.delegado
    from %s c left join comercial.cliente_delegado d using (cliente_id)$v$, ag);
end $$;
grant select on comercial.cliente_actual to authenticated;

-- 2) Al subir pedidos se rehace también el delegado de los clientes
create or replace function comercial.demanda_mes_refrescar(p_anio int default null)
returns int language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int;
begin
  if not core.puede('demanda','editar') then raise exception 'Sin permiso para actualizar la demanda'; end if;
  delete from comercial.demanda_mes where p_anio is null or anio = p_anio;
  insert into comercial.demanda_mes (anio, mes, cliente_id, cliente_nombre, uen, familia, producto, tipo_cliente, pais, provincia_envio,
                                     provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, importe, cantidad, lineas, ultimo_dia)
  select anio, mes, cliente_id, max(cliente_nombre), uen, familia, producto, tipo_cliente, pais, provincia_envio,
         provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, sum(importe), sum(cantidad), count(*),
         max(fecha_dia) filter (where importe > 0)
  from ax.pedidos_venta_diario
  where p_anio is null or anio = p_anio
  group by anio, mes, cliente_id, uen, familia, producto, tipo_cliente, pais, provincia_envio, provincia_cliente, zona, origen, top,
           pais_envio_cod, provincia_envio_cod, cp_envio;
  get diagnostics n = row_count;
  perform comercial.cliente_delegado_rehacer();
  return n;
end $$;

-- 3) Valores de cada filtro, desde la tabla resumen
create or replace function comercial.demanda_opciones_f(dim text, p jsonb)
returns table (clave text, nombre text, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare c text; n text; w text;
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  w := comercial._where(coalesce(p, '{}'::jsonb) - dim - 'anios' - 'meses' - 'semanas' - 'hasta');
  if dim in ('grupo','delegado') then
    return query execute format($q$
      with f as (select cliente_id, sum(importe) imp from comercial.demanda_mes where %s group by 1)
      select coalesce(%s, '') clave, max(%s) nombre, round(sum(f.imp), 2)
      from f left join comercial.cliente_actual ca using (cliente_id) group by 1 order by 3 desc nulls last
    $q$, w, case dim when 'grupo' then 'ca.agente' else 'ca.delegado' end,
         case dim when 'grupo' then 'ca.agente_nombre' else 'null::text' end);
    return;
  end if;
  c := case dim when 'uen' then 'uen' when 'familia' then 'familia' when 'producto' then 'producto' when 'cliente' then 'cliente_id'
                when 'zona' then 'zona' when 'pais' then 'pais' when 'provincia' then 'provincia_envio' when 'provincia_cliente' then 'provincia_cliente'
                when 'tipo_cliente' then 'tipo_cliente' when 'origen' then 'origen' end;
  if c is null then return; end if;
  n := case dim when 'cliente' then 'max(cliente_nombre)' else 'null::text' end;
  return query execute format($q$
    select %I::text, %s, round(sum(importe), 2) from comercial.demanda_mes where %s and %I is not null group by 1 order by 3 desc nulls last
  $q$, c, n, w, c);
end $$;
grant execute on function comercial.demanda_opciones_f(text, jsonb) to authenticated;

-- Zona comercial: se calcula una vez por combinación de país, provincia, CP y cliente (no por línea)
do $$ begin
  if to_regprocedure('comercial.zona_pedido(text,text,text,text)') is not null then
    execute $f$
    create or replace function comercial.demanda_opciones_zona(p jsonb)
    returns table (clave text, nombre text, importe numeric)
    language plpgsql stable security definer set search_path = comercial, ax, public as $b$
    begin
      if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
      return query execute format(
        'select coalesce(z, %L), z, round(sum(imp), 2)
           from (select comercial.zona_pedido(pais_envio_cod, provincia_envio_cod, cp_envio, cliente_id) as z, imp
                   from (select pais_envio_cod, provincia_envio_cod, cp_envio, cliente_id, sum(importe) imp
                           from comercial.demanda_mes where %s group by 1, 2, 3, 4) g) d
          group by 1, 2 order by 3 desc nulls last',
        '', comercial._where(coalesce(p, '{}'::jsonb) - 'zona_comercial' - 'anios' - 'meses' - 'semanas' - 'hasta'));
    end $b$;
    $f$;
    execute 'grant execute on function comercial.demanda_opciones_zona(jsonb) to authenticated';
  end if;
end $$;
commit;
