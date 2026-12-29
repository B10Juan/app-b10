-- =====================================================================
-- 104 · Comercial › Maestro datos › Gestión de agentes (29/12/2026, petición de Juan)
-- Pasar códigos de agente antiguos a «Sin agente» o a otro agente, crear agrupaciones nuevas y ver los clientes de cada código.
--  · comercial.agentes_mover(codigos, agente, confirmado): cambia la agrupación de varios códigos a la vez (comercial.agentes_grupos).
--    Agente vacío = cada código vuelve a su nombre de AX. Si el agente se mueve entero, sus clientes puestos a mano van con él; si
--    además el destino es un agente nuevo (cambio de nombre), también lo siguen su delegado, su estado, su perfil de usuario y las
--    cifras de los presupuestos en borrador. Si algo se quedaría sin efecto, avisa y no cambia nada hasta confirmarlo.
--  · comercial.agentes_clientes(codigos, agentes): clientes de esos códigos, con su último pedido y su agente actual.
-- Requiere la 96, la 97 y la 102. Incluye el arreglo de la 98 (resumen mensual de la demanda), por si no se había ejecutado.
-- Se puede ejecutar más de una vez.
-- =====================================================================
begin;

create or replace function comercial.agentes_mover(p_codigos text[], p_agente text, p_confirmado boolean default false)
returns jsonb language plpgsql security definer set search_path = comercial, ax, public as $$
declare dest text := comercial.agente_txt(p_agente); k text; enteros text[]; nuevo boolean; av text[] := '{}'; n int; x record;
begin
  if not core.puede('maestro_comercial','editar') then raise exception 'Sin permiso para agrupar agentes'; end if;
  if coalesce(cardinality(p_codigos), 0) = 0 then raise exception 'No hay ningún código marcado'; end if;
  k := upper(dest);
  if exists (select 1 from comercial.agentes_estado where agente = k and baja) then raise exception 'El agente % está dado de baja', dest; end if;

  drop table if exists pg_temp.cod;
  create temp table cod on commit drop as
    select a.agente as codigo, a.nom, upper(coalesce(comercial.agente_txt(g.grupo), a.nom, a.agente)) as ag
    from (select ca.agente, max(comercial.agente_txt(ca.agente_nombre)) nom from ax.clientes_agente ca where ca.agente is not null group by 1) a
    left join comercial.agentes_grupos g on g.agente = a.agente
    union select g.agente, null, upper(comercial.agente_txt(g.grupo)) from comercial.agentes_grupos g
      where not exists (select 1 from ax.clientes_agente ca where ca.agente = g.agente);
  -- agentes que se mueven con todos sus códigos
  enteros := array(select c.ag from cod c group by c.ag having bool_and(c.codigo = any(p_codigos)) and c.ag is distinct from k);
  nuevo := k is not null and k <> 'SIN AGENTE' and not exists (select 1 from cod where ag = k) and not exists (select 1 from comercial.agentes_estado where agente = k)
           and not exists (select 1 from comercial.agentes_delegado where agente = k) and not exists (select 1 from comercial.delegados where upper(comercial.agente_txt(nombre)) = k)
           and cardinality(enteros) = 1 and (select count(distinct ag) from cod where codigo = any(p_codigos)) = 1;

  if not nuevo and not p_confirmado then
    for x in select upper(btrim(p.agente)) ag, count(*) c from comercial.usuarios_perfil p where p.tipo = 'agente' and upper(btrim(p.agente)) = any(enteros) group by 1 loop
      av := av || format('Hay %s usuario(s) de la app con el perfil del agente %s: dejarán de ver sus clientes hasta que cambies su perfil en Usuarios y permisos.', x.c, x.ag); end loop;
    for x in select l.clave, string_agg(distinct p.nombre, ', ') pr from comercial.pv_lineas l join comercial.pv_presupuestos p on p.id = l.presupuesto_id
             where l.nivel in ('agente','nuevos') and l.clave = any(enteros) and p.estado = 'borrador' group by 1 loop
      av := av || format('El objetivo de %s en el presupuesto de ventas (%s) deja de contar: hay que revisarlo en el agente que recibe sus clientes.', x.clave, x.pr); end loop;
    if cardinality(av) > 0 then return jsonb_build_object('avisos', to_jsonb(av)); end if;
  end if;

  if k is null then
    delete from comercial.agentes_grupos where agente = any(p_codigos);
    get diagnostics n = row_count;
    return jsonb_build_object('codigos', n);
  end if;

  -- si ya existe con otras mayúsculas, se usa tal cual está
  dest := coalesce((select max(comercial.agente_txt(grupo)) from comercial.agentes_grupos where upper(comercial.agente_txt(grupo)) = k and not agente = any(p_codigos)),
                   (select max(nom) from cod where ag = k and upper(nom) = k), (select nombre from comercial.agentes_estado where agente = k),
                   (select nombre from comercial.delegados where upper(comercial.agente_txt(nombre)) = k limit 1), dest);
  insert into comercial.agentes_grupos (agente, grupo) select distinct c, dest from unnest(p_codigos) c where nullif(btrim(c), '') is not null
    on conflict (agente) do update set grupo = excluded.grupo, actualizado = now(), usuario = auth.jwt() ->> 'email';
  get diagnostics n = row_count;
  -- con el mismo nombre que en AX no hace falta guardarlo
  delete from comercial.agentes_grupos g using cod where cod.codigo = g.agente and g.agente = any(p_codigos) and upper(cod.nom) = k and cod.nom = dest;

  update comercial.clientes_agente_manual set agente = dest, actualizado = now() where upper(comercial.agente_txt(agente)) = any(enteros);
  if nuevo then
    insert into comercial.agentes_delegado (agente, delegado) select k, delegado from comercial.agentes_delegado where agente = enteros[1] on conflict (agente) do nothing;
    delete from comercial.agentes_delegado where agente = enteros[1];
    insert into comercial.agentes_estado (agente, nombre, baja, alta_app) select k, dest, baja, alta_app from comercial.agentes_estado where agente = enteros[1] on conflict (agente) do nothing;
    delete from comercial.agentes_estado where agente = enteros[1];
    update comercial.usuarios_perfil set agente = k where tipo = 'agente' and upper(btrim(agente)) = enteros[1];
    update comercial.pv_lineas l set clave = k where l.nivel in ('agente','nuevos') and l.clave = enteros[1]
      and exists (select 1 from comercial.pv_presupuestos p where p.id = l.presupuesto_id and p.estado = 'borrador');
    update comercial.pv_agentes a set agente = k where a.agente = enteros[1]
      and exists (select 1 from comercial.pv_presupuestos p where p.id = a.presupuesto_id and p.estado = 'borrador');
    update comercial.pv_comentarios c set clave = k where c.nivel in ('agente','nuevos','resto') and c.clave = enteros[1]
      and exists (select 1 from comercial.pv_presupuestos p where p.id = c.presupuesto_id and p.estado = 'borrador');
  elsif k <> 'SIN AGENTE' then
    -- agente que todavía no tiene delegado: el suyo si es un delegado; si no, el de los agentes que recibe, cuando es el mismo
    insert into comercial.agentes_delegado (agente, delegado)
      select k, d from (select coalesce((select nombre from comercial.delegados where upper(comercial.agente_txt(nombre)) = k limit 1),
                                        (select min(delegado) from comercial.agentes_delegado where agente in (select ag from cod where codigo = any(p_codigos)) having count(distinct delegado) = 1)) d) q
      where d is not null on conflict (agente) do nothing;
  end if;
  return jsonb_build_object('codigos', n, 'agente', dest, 'nuevo', nuevo);
end $$;

create or replace function comercial.agentes_clientes(p_codigos text[], p_agentes text[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare r jsonb; u date;
begin
  if not core.puede('maestro_comercial') then raise exception 'Sin permiso'; end if;
  select max(fecha_dia) into u from ax.pedidos_venta_diario;
  with c as (
    select ca.cliente_id, ca.agente cod, ca.tipo_cliente g from ax.clientes_agente ca where ca.agente = any(p_codigos)
    union   -- puestos a mano a ese agente, con otro código en AX
    select m.cliente_id, ca.agente, ca.tipo_cliente from comercial.clientes_agente_manual m left join ax.clientes_agente ca on ca.cliente_id = m.cliente_id
    where upper(comercial.agente_txt(m.agente)) = any(p_agentes)),
  v as (select p.cliente_id, max(p.cliente_nombre) nom, max(p.fecha_dia) filter (where p.importe > 0) ult,
               coalesce(sum(p.importe) filter (where p.fecha_dia > u - interval '12 months'), 0) imp
        from ax.pedidos_venta_diario p where p.cliente_id in (select cliente_id from c) group by 1),
  -- el mismo agente que clientes_agente_g, solo para estos clientes
  a as (select c.cliente_id, m.cliente_id is not null man,
               coalesce(comercial.agente_txt(m.agente), comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente) nom
        from c left join ax.clientes_agente ca on ca.cliente_id = c.cliente_id left join comercial.agentes_grupos g on g.agente = ca.agente
        left join comercial.clientes_agente_manual m on m.cliente_id = c.cliente_id)
  select jsonb_agg(jsonb_build_object('c', c.cliente_id, 'nom', coalesce(cl.nombre, v.nom), 'g', c.g, 'cod', c.cod, 'ag', a.nom, 'man', a.man,
                                      'ult', v.ult, 'imp', round(coalesce(v.imp, 0), 2)) order by v.imp desc nulls last, v.ult desc nulls last, c.cliente_id) into r
  from c left join v using (cliente_id) left join a using (cliente_id) left join comercial.clientes cl on cl.cliente_cod = c.cliente_id;
  return coalesce(r, '[]');
end $$;
grant execute on function comercial.agentes_mover(text[], text, boolean) to authenticated;
grant execute on function comercial.agentes_clientes(text[], text[]) to authenticated;

-- Arreglo de la migración 98: Supabase no admite un DELETE sin WHERE en las llamadas de la app
create or replace function comercial.cliente_delegado_rehacer() returns int
language plpgsql security definer set search_path = comercial, ax, public as $$
declare n int;
begin
  delete from comercial.cliente_delegado where true;
  insert into comercial.cliente_delegado (cliente_id, delegado, fecha)
  select distinct on (cliente_id) cliente_id, delegado, fecha_dia from comercial.pedidos_an
  where cliente_id is not null and nullif(btrim(delegado), '') is not null
  order by cliente_id, fecha desc;
  get diagnostics n = row_count; return n;
end $$;
commit;

-- Comprobación: si «resumen_hasta» va por detrás de «pedidos_hasta», falta ejecutar la migración 98
select 'gestión de agentes creada' as ok,
       (select max(fecha_dia) from ax.pedidos_venta_diario where importe > 0) as pedidos_hasta, (select max(ultimo_dia) from comercial.demanda_mes) as resumen_hasta;
