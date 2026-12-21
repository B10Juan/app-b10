-- 93 · Clientes agrupados: agrupar y quitar sin recorrer todos los pedidos (21/12/2026)
-- Con datos reales «Agrupar» daba error: clientes_grupos_aplicar() repasaba todas las líneas de pedido y rehacía el
-- delegado de todos los clientes, y podía pasarse del tiempo máximo de Supabase. Ahora solo trata las cuentas del grupo
-- que cambia (y sus cuentas principales), usando los índices por cuenta. Requiere la 91.
begin;
create or replace function comercial.clientes_grupos_aplicar(cuentas text[] default null)
returns int language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int := 0; afect text[]; grs bigint[];
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar clientes'; end if;
  if cuentas is null then   -- todo (mantenimiento): cuentas agrupadas y las que lo estuvieron
    cuentas := array(select cliente_id from comercial.clientes_grupos
                     union select distinct cliente_id from ax.pedidos_venta_diario where cliente_an is distinct from cliente_id);
  end if;
  grs := array(select distinct grupo from comercial.clientes_grupos where cliente_id = any(cuentas));
  -- grupos de una sola cuenta: se deshacen
  delete from comercial.clientes_grupos g where g.grupo = any(grs)
    and (select count(*) from comercial.clientes_grupos x where x.grupo = g.grupo) < 2;
  -- principal = la cuenta con la última compra más reciente (si empatan o no hay compras, la de código mayor)
  update comercial.clientes_grupos g set principal = s.pr, actualizado = now()
  from (select distinct on (g2.grupo) g2.grupo, g2.cliente_id pr
        from comercial.clientes_grupos g2
        left join lateral (select p.fecha_dia u from ax.pedidos_venta_diario p
                           where p.cliente_id = g2.cliente_id and p.importe > 0 order by p.fecha_dia desc limit 1) l on true
        where g2.grupo = any(grs)
        order by g2.grupo, l.u desc nulls last, g2.cliente_id desc) s
  where g.grupo = s.grupo and g.principal is distinct from s.pr;
  -- cuentas afectadas: las indicadas, las de sus grupos y sus principales antes y después
  afect := array(select unnest(cuentas)
                 union select cliente_id from comercial.clientes_grupos where grupo = any(grs)
                 union select principal from comercial.clientes_grupos where grupo = any(grs) and principal is not null
                 union select distinct p.cliente_an from ax.pedidos_venta_diario p where p.cliente_id = any(cuentas));
  -- el trigger recalcula cliente_an / cliente_an_nombre de sus líneas
  update ax.pedidos_venta_diario p set cliente_id = p.cliente_id where p.cliente_id = any(afect);
  -- resumen mensual de esas cuentas
  delete from comercial.demanda_mes where cliente_id = any(afect);
  insert into comercial.demanda_mes (anio, mes, cliente_id, cliente_nombre, uen, familia, producto, tipo_cliente, pais, provincia_envio,
                                     provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, importe, cantidad, lineas, ultimo_dia)
  select anio, mes, cliente_id, max(cliente_nombre), uen, familia, producto, tipo_cliente, pais, provincia_envio,
         provincia_cliente, zona, origen, top, pais_envio_cod, provincia_envio_cod, cp_envio, sum(importe), sum(cantidad), count(*),
         max(fecha_dia) filter (where importe > 0)
  from comercial.pedidos_an where cliente_id = any(afect)
  group by anio, mes, cliente_id, uen, familia, producto, tipo_cliente, pais, provincia_envio, provincia_cliente, zona, origen, top,
           pais_envio_cod, provincia_envio_cod, cp_envio;
  get diagnostics n = row_count;
  -- delegado actual de esas cuentas
  delete from comercial.cliente_delegado where cliente_id = any(afect);
  insert into comercial.cliente_delegado (cliente_id, delegado, fecha)
  select distinct on (cliente_id) cliente_id, delegado, fecha_dia from comercial.pedidos_an
  where cliente_id = any(afect) and nullif(btrim(delegado), '') is not null
  order by cliente_id, fecha desc;
  return n;
end $$;

create or replace function comercial.clientes_agrupar(cuentas text[])
returns bigint language plpgsql security definer set search_path = comercial, ax, public as $$
declare gr bigint; antes text[];
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar clientes'; end if;
  cuentas := array(select distinct btrim(c) from unnest(cuentas) c where nullif(btrim(c), '') is not null);
  if coalesce(array_length(cuentas, 1), 0) < 2 then raise exception 'Elige al menos dos cuentas'; end if;
  antes := array(select cliente_id from comercial.clientes_grupos
                 where grupo in (select grupo from comercial.clientes_grupos where cliente_id = any(cuentas)));
  select min(grupo) into gr from comercial.clientes_grupos where cliente_id = any(cuentas);
  if gr is null then gr := nextval('comercial.clientes_grupos_seq'); end if;
  update comercial.clientes_grupos set grupo = gr, actualizado = now() where cliente_id = any(antes);
  insert into comercial.clientes_grupos (cliente_id, grupo) select c, gr from unnest(cuentas) c
    on conflict (cliente_id) do update set grupo = excluded.grupo, actualizado = now();
  perform comercial.clientes_grupos_aplicar(cuentas || antes);
  return gr;
end $$;

create or replace function comercial.clientes_desagrupar(cuenta text)
returns void language plpgsql security definer set search_path = comercial, ax, public as $$
declare antes text[];
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar clientes'; end if;
  antes := array(select cliente_id from comercial.clientes_grupos
                 where grupo = (select grupo from comercial.clientes_grupos where cliente_id = cuenta));
  delete from comercial.clientes_grupos where cliente_id = cuenta;
  perform comercial.clientes_grupos_aplicar(array[cuenta] || antes);
end $$;

drop function if exists comercial.clientes_grupos_aplicar();
grant execute on function comercial.clientes_grupos_aplicar(text[]) to authenticated;
grant execute on function comercial.clientes_agrupar(text[]) to authenticated;
grant execute on function comercial.clientes_desagrupar(text) to authenticated;
commit;
