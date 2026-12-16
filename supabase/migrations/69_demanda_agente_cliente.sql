-- 69 · Análisis de la demanda: agente asignado al cliente, filtros que se limitan entre sí,
--      provincia del cliente y estados de los clientes por plazos fijos (16/12/2026, petición de Juan)
--
-- 1) ax.clientes_agente: hoja «ClienteConPais» del Excel Diario_Demanda_Cartera (maestro de clientes de AX con el agente
--    asignado: SALESGROUP / NAME_SalesGroup). Se sustituye en cada carga del Excel (desde la app o la tarea de la noche).
--    El agente de un cliente es SIEMPRE el que tiene asignado hoy, para toda su historia: así, cuando un cliente cambia de
--    agente, su evolución es comparable. Clientes que no estén en la hoja: «sin agente».
-- 2) comercial.cliente_actual: agente actual y delegado (columna «Delegados» del pedido más reciente del cliente que lo tenga).
-- 3) comercial._where: el filtro de agente y el de delegado van por el cliente (agente/delegado actual), no por el pedido;
--    filtro nuevo «provincia_cliente» (columna «PROVINCIA cliente»); «provincia» sigue siendo la provincia de envío.
-- 4) comercial.demanda_opciones_f(dim, p): valores de un desplegable con los demás filtros aplicados (filtros en cascada).
-- 5) comercial.demanda_estado_clientes: plazos fijos desde la última compra (línea con importe positivo):
--    en riesgo, más de 6 meses; inactivo, más de 12; perdido, más de 24. €/año: compras de los 12 meses anteriores a su
--    última compra (igual que antes). Mucho más rápida: ya no calcula el intervalo habitual de cada cliente.
-- 6) comercial.demanda_inicio y comercial.cartera_lineas: el agente es el del cliente.
begin;

-- ---------- 1) Agente asignado a cada cliente ----------
create table if not exists ax.clientes_agente (
  cliente_id     text primary key,   -- ACCOUNTNUM
  agente         text,               -- SALESGROUP
  agente_nombre  text,               -- NAME_SalesGroup
  comercial      text,               -- SalesRep
  tipo_cliente   text,               -- SHOPGROUPID
  pais           text,               -- NAME2
  ambito         text,               -- Descripción (Nacional / Exportación…)
  provincia      text,               -- Provincia(DS)
  carga_id       bigint references core.cargas(id) on delete set null
);
alter table ax.clientes_agente enable row level security;
drop policy if exists clientes_agente_ver on ax.clientes_agente;
create policy clientes_agente_ver on ax.clientes_agente for select to authenticated using (core.puede('demanda'));
drop policy if exists clientes_agente_cargar on ax.clientes_agente;
create policy clientes_agente_cargar on ax.clientes_agente for all to authenticated using (core.puede('demanda','editar')) with check (core.puede('demanda','editar'));
grant select, insert, update, delete on ax.clientes_agente to authenticated;
-- las cargas de esta hoja también se registran
drop policy if exists cargas_demanda_insertar on core.cargas;
create policy cargas_demanda_insertar on core.cargas for insert to authenticated
  with check (tipo in ('pedidos_venta','cartera','clientes_agente') and core.puede('demanda','editar'));

-- Mientras no se suba el Excel con la hoja ClienteConPais, se rellena con el agente del último pedido de cada cliente
-- (para que nadie salga «sin agente»); la primera carga del Excel lo sustituye por el agente asignado en AX.
insert into ax.clientes_agente (cliente_id, agente, agente_nombre)
select distinct on (cliente_id) cliente_id, grupo_comercial, grupo_comercial_nombre
from ax.pedidos_venta_diario
where cliente_id is not null and grupo_comercial is not null and not exists (select 1 from ax.clientes_agente)
order by cliente_id, fecha desc
on conflict (cliente_id) do nothing;

-- ---------- 2) Agente y delegado actuales de cada cliente ----------
create index if not exists pvd_cli_fecha_idx on ax.pedidos_venta_diario (cliente_id, fecha desc);
create or replace view comercial.cliente_actual with (security_invoker = true) as
  select c.cliente_id, c.agente, c.agente_nombre, d.delegado
  from ax.clientes_agente c
  left join lateral (select x.delegado from ax.pedidos_venta_diario x
                     where x.cliente_id = c.cliente_id and x.delegado is not null order by x.fecha desc limit 1) d on true;
grant select on comercial.cliente_actual to authenticated;

-- ---------- 3) Filtros ----------
-- Desde el 16/12 hay además el filtro «Zona comercial» (migraciones 65_comercial_maestro_zonas y 66_zonas_por_codigo_postal,
-- de Comercial › Maestro datos): esas migraciones dejan los filtros «base» en comercial._where_sin_zona y hacen que
-- comercial._where = _where_sin_zona + zona. Por eso aquí se define _where_sin_zona (y no _where), y debajo se
-- comprueba que _where siga siendo el envoltorio con la zona, en cualquier orden en que se ejecuten las migraciones.
create or replace function comercial._where_sin_zona(p jsonb) returns text language plpgsql stable as $$
declare w text := 'true'; k text; col text; v text[];
  m jsonb := '{"uen":"uen","familia":"familia","producto":"producto","articulo":"articulo_id","config":"config_id","cliente":"cliente_id",
               "zona":"zona","pais":"pais","provincia":"provincia_envio","provincia_cliente":"provincia_cliente","tipo_cliente":"tipo_cliente",
               "origen":"origen"}';
begin
  if jsonb_typeof(p->'anios') = 'array' and jsonb_array_length(p->'anios') > 0 then
    w := w || format(' and anio = any(%L::int[])', (select array_agg(x::int) from jsonb_array_elements_text(p->'anios') x)); end if;
  if jsonb_typeof(p->'meses') = 'array' and jsonb_array_length(p->'meses') > 0 then
    w := w || format(' and mes = any(%L::int[])', (select array_agg(x::int) from jsonb_array_elements_text(p->'meses') x)); end if;
  if jsonb_typeof(p->'semanas') = 'array' and jsonb_array_length(p->'semanas') > 0 then
    w := w || format(' and semana = any(%L::int[])', (select array_agg(x::int) from jsonb_array_elements_text(p->'semanas') x)); end if;
  if coalesce(p->>'hasta','') <> '' then w := w || format(' and to_char(fecha_dia, %L) <= %L', 'MM-DD', p->>'hasta'); end if;
  for k, col in select key, value #>> '{}' from jsonb_each(m) loop
    if jsonb_typeof(p->k) = 'array' and jsonb_array_length(p->k) > 0 then
      w := w || format(' and coalesce(%I, %L) = any(%L::text[])', col, '', (select array_agg(x) from jsonb_array_elements_text(p->k) x)); end if;
  end loop;
  -- agente y delegado: los del cliente (no los del pedido)
  if jsonb_typeof(p->'grupo') = 'array' and jsonb_array_length(p->'grupo') > 0 then
    v := (select array_agg(x) from jsonb_array_elements_text(p->'grupo') x);
    w := w || format(' and (cliente_id in (select ca.cliente_id from ax.clientes_agente ca where coalesce(ca.agente, %L) = any(%L::text[]))', '', v)
           || case when '' = any(v) then ' or cliente_id is null or cliente_id not in (select ca.cliente_id from ax.clientes_agente ca))' else ')' end;
  end if;
  if jsonb_typeof(p->'delegado') = 'array' and jsonb_array_length(p->'delegado') > 0 then
    v := (select array_agg(x) from jsonb_array_elements_text(p->'delegado') x);
    w := w || format(' and (cliente_id in (select ca.cliente_id from comercial.cliente_actual ca where coalesce(ca.delegado, %L) = any(%L::text[]))', '', v)
           || case when '' = any(v) then ' or cliente_id is null or cliente_id not in (select ca.cliente_id from ax.clientes_agente ca))' else ')' end;
  end if;
  if jsonb_typeof(p->'top') = 'array' and jsonb_array_length(p->'top') > 0 then
    w := w || format(' and (case when top then %L else %L end) = any(%L::text[])', '1', '0', (select array_agg(x) from jsonb_array_elements_text(p->'top') x)); end if;
  return w;
end $$;

grant execute on function comercial._where_sin_zona(jsonb) to authenticated;

-- _where = _where_sin_zona + zona comercial. Si _where no es ya ese envoltorio (porque las migraciones de zonas aún no
-- se han ejecutado, o porque una versión anterior de esta migración lo sustituyó), se vuelve a crear:
--   · con zona por código postal o provincia, si existe comercial.zona_pedido (migración 66_zonas_por_codigo_postal);
--   · con zona por provincia, si solo existe comercial.zonas_provincias (migración 65_comercial_maestro_zonas);
--   · sin zona, si todavía no hay maestro de zonas (65 lo convertirá después en el envoltorio con zona).
do $do$
declare src text := (select prosrc from pg_proc where oid = to_regprocedure('comercial._where(jsonb)'));
begin
  if src is not null and src like '%_where_sin_zona%' then return; end if;
  if to_regprocedure('comercial.zona_pedido(text,text,text,text)') is not null then
    execute $f$
create or replace function comercial._where(p jsonb) returns text language plpgsql stable as $b$
declare w text := comercial._where_sin_zona(p - 'zona_comercial'); z text[]; cps text[];
begin
  if jsonb_typeof(p->'zona_comercial') = 'array' and jsonb_array_length(p->'zona_comercial') > 0 then
    select array_agg(x) into z from jsonb_array_elements_text(p->'zona_comercial') x;
    select coalesce(array_agg(pais_cod), '{}') into cps from comercial.zonas_paises where metodo = 'cp';
    w := w || format(' and coalesce(case when pais_envio_cod = any(%L::text[])'
                  || ' then comercial.zona_cp(pais_envio_cod, coalesce(nullif(btrim(cp_envio), %L), comercial.cp_cliente(cliente_id)))'
                  || ' else (select zp.zona_comercial from comercial.zonas_provincias zp'
                  || ' where zp.pais_cod = pais_envio_cod and zp.provincia_cod = provincia_envio_cod) end, %L) = any(%L::text[])',
                  cps, '', '', z);
  end if;
  return w;
end $b$;$f$;
  elsif to_regclass('comercial.zonas_provincias') is not null then
    execute $f$
create or replace function comercial._where(p jsonb) returns text language plpgsql stable as $b$
declare w text := comercial._where_sin_zona(p - 'zona_comercial'); z text[];
begin
  if jsonb_typeof(p->'zona_comercial') = 'array' and jsonb_array_length(p->'zona_comercial') > 0 then
    select array_agg(x) into z from jsonb_array_elements_text(p->'zona_comercial') x;
    w := w || format(' and coalesce((select zp.zona_comercial from comercial.zonas_provincias zp'
                  || ' where zp.pais_cod = pais_envio_cod and zp.provincia_cod = provincia_envio_cod), %L) = any(%L::text[])', '', z);
  end if;
  return w;
end $b$;$f$;
  else
    execute $f$create or replace function comercial._where(p jsonb) returns text language sql stable as $b$ select comercial._where_sin_zona(p) $b$;$f$;
  end if;
end $do$;
grant execute on function comercial._where(jsonb) to authenticated;

-- ---------- 4) Valores de un desplegable con los demás filtros (cascada) ----------
create or replace function comercial.demanda_opciones_f(dim text, p jsonb)
returns table (clave text, nombre text, importe numeric)
language plpgsql stable security invoker as $$
declare c text; n text;
begin
  if dim in ('grupo','delegado') then
    return query execute format($q$
      with f as (select cliente_id, sum(importe) imp from ax.pedidos_venta_diario where %s group by 1)
      select coalesce(%s, '') clave, max(%s) nombre, round(sum(f.imp), 2)
      from f left join comercial.cliente_actual ca using (cliente_id) group by 1 order by 3 desc nulls last
    $q$, comercial._where(p - dim), case dim when 'grupo' then 'ca.agente' else 'ca.delegado' end,
         case dim when 'grupo' then 'ca.agente_nombre' else 'null::text' end);
    return;
  end if;
  c := case dim when 'uen' then 'uen' when 'familia' then 'familia' when 'producto' then 'producto' when 'cliente' then 'cliente_id'
                when 'zona' then 'zona' when 'pais' then 'pais' when 'provincia' then 'provincia_envio' when 'provincia_cliente' then 'provincia_cliente'
                when 'tipo_cliente' then 'tipo_cliente' when 'origen' then 'origen' end;
  if c is null then return; end if;
  n := case dim when 'cliente' then 'max(cliente_nombre)' else 'null::text' end;
  return query execute format($q$
    select %I::text, %s, round(sum(importe), 2) from ax.pedidos_venta_diario where %s and %I is not null group by 1 order by 3 desc nulls last
  $q$, c, n, comercial._where(p - dim), c);
end $$;

-- ---------- 5) Estado de los clientes por plazos fijos ----------
drop function if exists comercial.demanda_estado_clientes(jsonb, date);
create function comercial.demanda_estado_clientes(p jsonb, ref date)
returns table (cliente_id text, cliente_nombre text, agente text, ultimo date, dias int, estado text, importe_12m numeric)
language plpgsql stable security invoker as $$
begin
  return query execute format($q$
    with f as (
      select cliente_id, max(cliente_nombre) nom, max(fecha_dia) filter (where importe > 0) ult
      from ax.pedidos_venta_diario where %1$s and fecha_dia <= %2$L::date and coalesce(cliente_id, '') <> '' group by 1
    ),
    i as (
      select cliente_id, sum(importe) imp from ax.pedidos_venta_diario join f using (cliente_id)
      where %1$s and fecha_dia > f.ult - 365 and fecha_dia <= f.ult group by 1
    )
    select f.cliente_id, f.nom, coalesce(ca.agente_nombre, ca.agente), f.ult, (%2$L::date - f.ult)::int,
           case when f.ult < %2$L::date - interval '24 months' then 'perdido'
                when f.ult < %2$L::date - interval '12 months' then 'inactivo'
                when f.ult < %2$L::date - interval '6 months'  then 'riesgo'
                else 'activo' end,
           round(i.imp, 2)
    from f left join i using (cliente_id) left join ax.clientes_agente ca using (cliente_id)
    where f.ult is not null
  $q$, comercial._where(p), ref);
end $$;

-- ---------- 6) Inicio y cartera con el agente del cliente ----------
create or replace function comercial.demanda_inicio(p jsonb, d1 date, h1 date, d0 date, h0 date)
returns jsonb language plpgsql stable security invoker as $$
declare r jsonb;
begin
  execute format($q$
    with l as materialized (
      select pedido, coalesce(cliente_id, '') cliente_id, cliente_nombre, coalesce(tipo_cliente, '') grupo, coalesce(familia, '') familia,
             coalesce(producto, '') producto, coalesce(uen, '') uen, coalesce(pais, '') pais, importe, coalesce(cantidad, 0) cantidad,
             case when fecha_dia >= %1$L::date then 1 else 0 end as per
      from ax.pedidos_venta_diario
      where %5$s and ((fecha_dia >= %1$L::date and fecha_dia <= %2$L::date) or (fecha_dia >= %3$L::date and fecha_dia <= %4$L::date))
    ),
    cli as materialized (select cliente_id, per, sum(importe) imp, sum(cantidad) uds from l group by 1, 2),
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
      -- agente: el que tiene asignado HOY el cliente (hoja ClienteConPais), para toda su historia
      select 'agente' d, coalesce(ca.agente, '') clave, max(ca.agente_nombre) nombre, null::text padre, c.per, sum(c.imp) imp, sum(c.uds) uds
        from cli c left join ax.clientes_agente ca using (cliente_id) group by 2, 5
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

drop function if exists comercial.cartera_lineas(jsonb);
create function comercial.cartera_lineas(p jsonb)
returns table (pedido text, linea numeric, pedido_cliente text, cliente_id text, cliente_nombre text,
               agente text, agente_nombre text, tipo_cliente text, delegado text, zona text, pais text, provincia text, provincia_cliente text,
               uen text, familia text, producto text, articulo_id text, descripcion text, almacen text,
               cantidad numeric, pendiente numeric, importe_pendiente numeric, fecha_pedido date, fecha_entrega date)
language sql stable security invoker as $$
  with cl as (select distinct c.cliente_id from ax.cartera_pendiente c where c.cliente_id is not null),
  atr as (
    select cl.cliente_id, a.tipo_cliente, a.zona, a.pais, a.provincia_envio, a.provincia_cliente, ac.agente, ac.agente_nombre, ac.delegado
    from cl left join lateral (
      select d.tipo_cliente, d.zona, d.pais, d.provincia_envio, d.provincia_cliente
      from ax.pedidos_venta_diario d where d.cliente_id = cl.cliente_id order by d.fecha desc limit 1) a on true
    left join comercial.cliente_actual ac on ac.cliente_id = cl.cliente_id
  )
  select c.pedido, c.linea, c.pedido_cliente, c.cliente_id, c.cliente_nombre, a.agente, a.agente_nombre,
         a.tipo_cliente, a.delegado, a.zona, a.pais, a.provincia_envio, a.provincia_cliente, c.uen, c.familia, c.producto,
         c.articulo_id, coalesce(c.articulo_nombre, c.descripcion), c.almacen, c.cantidad, c.pendiente, c.importe_pendiente,
         c.fecha_pedido::date, c.fecha_entrega_solicitada
  from ax.cartera_pendiente c left join atr a using (cliente_id)
  where comercial._en(p, 'grupo', a.agente) and comercial._en(p, 'tipo_cliente', a.tipo_cliente)
    and comercial._en(p, 'delegado', a.delegado) and comercial._en(p, 'zona', a.zona) and comercial._en(p, 'pais', a.pais)
    and comercial._en(p, 'provincia', a.provincia_envio) and comercial._en(p, 'provincia_cliente', a.provincia_cliente)
    and comercial._en(p, 'uen', c.uen) and comercial._en(p, 'familia', c.familia)
    and comercial._en(p, 'producto', c.producto) and comercial._en(p, 'cliente', c.cliente_id)
$$;

grant execute on function comercial.demanda_opciones_f(text, jsonb) to authenticated;
grant execute on function comercial.demanda_estado_clientes(jsonb, date) to authenticated;
grant execute on function comercial.demanda_inicio(jsonb, date, date, date, date) to authenticated;
grant execute on function comercial.cartera_lineas(jsonb) to authenticated;
commit;
