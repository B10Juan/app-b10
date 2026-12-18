-- =====================================================================
-- 78 · Comercial › Maestro datos › Delegados: «Delegado APP» de cada agente (18/12/2026, petición de Juan)
-- El delegado que trae AX en los pedidos (columna «Delegados») no es el que se quiere usar en los análisis. Aquí se
-- asigna a cada agente (el agente agrupado de la pestaña Agentes, migración 72) el delegado que está por encima:
--  · comercial.delegados: lista de delegados (se pueden añadir, renombrar y quitar desde la app).
--  · comercial.agentes_delegado: agente agrupado → delegado APP. Es una tabla de mantenimiento: al cambiar un agente de
--    delegado, el análisis lo cuenta con el delegado nuevo para toda su historia (igual que el agente del cliente).
--  · Filtro «Delegado APP» en el análisis de la demanda (clave delegado_app en _where) y su desplegable.
--  · comercial.delegados_agentes(): lista para la pantalla (agentes con códigos, clientes, pedidos 12 meses y delegado).
-- Base inicial (lista de Juan del 18/12/2026): Devis Lombardi, Francesca Sergi y Pau Losilla con sus agentes.
-- Requiere la 72 (agentes agrupados). Se puede ejecutar más de una vez: la base solo rellena agentes sin delegado.
-- Si más adelante se vuelve a ejecutar la 65, la 66 o la 69 y crean de nuevo comercial._where, hay que volver a ejecutar esta.
-- =====================================================================
begin;

insert into core.modulos (codigo, nombre, grupo, orden) values ('maestro_comercial','Maestro datos','Comercial',51)
on conflict (codigo) do nothing;

-- ---------------------------------------------------------------------
-- 1) Delegados y asignación de agentes
-- ---------------------------------------------------------------------
create table if not exists comercial.delegados (
  nombre       text primary key check (btrim(nombre) <> ''),
  actualizado  timestamptz not null default now(),
  usuario      text default (auth.jwt() ->> 'email')
);
create table if not exists comercial.agentes_delegado (
  agente       text primary key,            -- agente agrupado (comercial.clientes_agente_g.agente: nombre en mayúsculas)
  delegado     text not null references comercial.delegados (nombre) on update cascade on delete cascade,
  actualizado  timestamptz not null default now(),
  usuario      text default (auth.jwt() ->> 'email')
);
create index if not exists agd_delegado_idx on comercial.agentes_delegado (delegado);

do $$ declare t text; begin
  foreach t in array array['comercial.delegados','comercial.agentes_delegado'] loop
    execute format('alter table %s enable row level security', t);
    execute format('grant select, insert, update, delete on %s to authenticated', t);
    execute format('drop policy if exists dl_ver on %s', t);
    execute format('create policy dl_ver on %s for select to authenticated using ((select core.puede(''demanda'')) or (select core.puede(''maestro_comercial'')))', t);
    execute format('drop policy if exists dl_editar on %s', t);
    execute format('create policy dl_editar on %s for all to authenticated using ((select core.puede(''maestro_comercial'',''editar''))) with check ((select core.puede(''maestro_comercial'',''editar'')))', t);
    execute format('drop trigger if exists t_auditoria on %s', t);
    execute format('create trigger t_auditoria after insert or update or delete on %s for each row execute function core.auditar()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2) Lista para la pantalla: un agente agrupado por fila
-- ---------------------------------------------------------------------
create or replace function comercial.delegados_agentes()
returns table (agente text, nombre text, codigos text[], clientes bigint, importe_12m numeric, ultimo date, delegado text)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  return query
  with l as (select upper(comercial.agente_txt(x.agrupado)) k, comercial.agente_txt(x.agrupado) nom, x.agente cod, x.clientes ncli, x.importe_12m imp, x.ultimo ult
             from comercial.agentes_lista() x),
  g as (select l.k, (array_agg(l.nom order by l.imp desc nulls last))[1] nom, array_agg(l.cod order by l.imp desc nulls last, l.cod) cods,
               sum(l.ncli)::bigint cli, sum(l.imp) imp, max(l.ult) ult from l group by l.k)
  select g.k, g.nom, g.cods, g.cli, round(g.imp, 2), g.ult, d.delegado from g left join comercial.agentes_delegado d on d.agente = g.k
  union all   -- asignaciones de agentes que ya no existen con ese nombre (p. ej. tras cambiar su agrupación)
  select d.agente, d.agente, '{}'::text[], 0::bigint, 0::numeric, null::date, d.delegado
  from comercial.agentes_delegado d where d.agente not in (select k from g);
end $$;
grant execute on function comercial.delegados_agentes() to authenticated;

-- ---------------------------------------------------------------------
-- 3) Base inicial: delegados y sus agentes (por el nombre del agente en AX)
-- ---------------------------------------------------------------------
insert into comercial.delegados (nombre) values ('Devis Lombardi'),('Francesca Sergi'),('Pau Losilla') on conflict do nothing;

insert into comercial.agentes_delegado (agente, delegado)
select distinct on (upper(comercial.agente_txt(l.agrupado))) upper(comercial.agente_txt(l.agrupado)), b.delegado
from (values
  -- Devis Lombardi
  ('Devis Lombardi','Devis Lombardi'),('Lino Vázquez','Devis Lombardi'),('LUIS PANIAGUA','Devis Lombardi'),('Diego Marcos','Devis Lombardi'),
  -- Francesca Sergi
  ('Francesca Sergi','Francesca Sergi'),('JUAN ROCHA AGENCY','Francesca Sergi'),('Hemy Trade j.d.o.o.','Francesca Sergi'),
  ('Kyriacos Mavrommatis','Francesca Sergi'),('Jean-François Moll (Prestisanit)','Francesca Sergi'),('Steve Kolb ( Arthemis)','Francesca Sergi'),
  ('Laurent Poirel (PMC Sarl)','Francesca Sergi'),('Yann le Moan ( ASC distribution)','Francesca Sergi'),('Frédéric Nowak','Francesca Sergi'),
  ('Antoine Baquero','Francesca Sergi'),
  -- Pau Losilla
  ('Pau Losilla','Pau Losilla'),('Carlos Grima Ferrada','Pau Losilla'),('CESAR FERNANDEZ','Pau Losilla'),('Jorge Ortiz','Pau Losilla'),
  ('ANGEL MARTÍN BRAVO','Pau Losilla'),('Antonio Cabello','Pau Losilla'),('Julián Padilla','Pau Losilla'),('Rafael Lucena Hurtado','Pau Losilla')
) b(nombre_ax, delegado)
join (select distinct ca.agente_nombre as nombre,   -- se lee de las tablas (agentes_lista() pide usuario de la app)
             coalesce(comercial.agente_txt(g.grupo), comercial.agente_txt(ca.agente_nombre), ca.agente) as agrupado
      from ax.clientes_agente ca left join comercial.agentes_grupos g on g.agente = ca.agente) l
  on upper(comercial.agente_txt(l.nombre)) = upper(comercial.agente_txt(b.nombre_ax))
on conflict (agente) do nothing;

-- ---------------------------------------------------------------------
-- 4) Filtro «delegado_app» (y zona comercial) en las consultas de la demanda
--    _where_sin_zona (69) lleva el resto de filtros; aquí se añaden la zona comercial (65/66) y el delegado APP.
--    Delegado APP del cliente = el del agente que tiene hoy asignado (agente agrupado). '' = sin delegado APP.
-- ---------------------------------------------------------------------
create or replace function comercial._where(p jsonb) returns text language plpgsql stable as $$
declare w text := comercial._where_sin_zona(p - 'zona_comercial' - 'delegado_app'); z text[]; cps text[]; v text[];
begin
  if jsonb_typeof(p->'zona_comercial') = 'array' and jsonb_array_length(p->'zona_comercial') > 0 then
    select array_agg(x) into z from jsonb_array_elements_text(p->'zona_comercial') x;
    if to_regclass('comercial.zonas_paises') is not null then
      select coalesce(array_agg(pais_cod), '{}') into cps from comercial.zonas_paises where metodo = 'cp';
      w := w || format(' and coalesce(case when pais_envio_cod = any(%L::text[])'
                    || ' then comercial.zona_cp(pais_envio_cod, coalesce(nullif(btrim(cp_envio), %L), comercial.cp_cliente(cliente_id)))'
                    || ' else (select zp.zona_comercial from comercial.zonas_provincias zp'
                    || ' where zp.pais_cod = pais_envio_cod and zp.provincia_cod = provincia_envio_cod) end, %L) = any(%L::text[])',
                    cps, '', '', z);
    elsif to_regclass('comercial.zonas_provincias') is not null then
      w := w || format(' and coalesce((select zp.zona_comercial from comercial.zonas_provincias zp'
                    || ' where zp.pais_cod = pais_envio_cod and zp.provincia_cod = provincia_envio_cod), %L) = any(%L::text[])', '', z);
    end if;
  end if;
  if jsonb_typeof(p->'delegado_app') = 'array' and jsonb_array_length(p->'delegado_app') > 0 then
    v := (select array_agg(x) from jsonb_array_elements_text(p->'delegado_app') x);
    w := w || format(' and (cliente_id in (select ca.cliente_id from comercial.clientes_agente_g ca join comercial.agentes_delegado ad on ad.agente = ca.agente'
                  || ' where ca.cliente_id is not null and ad.delegado = any(%L::text[]))', v)
           || case when '' = any(v) then ' or cliente_id is null or cliente_id not in (select ca.cliente_id from comercial.clientes_agente_g ca'
                  || ' join comercial.agentes_delegado ad on ad.agente = ca.agente where ca.cliente_id is not null))' else ')' end;
  end if;
  return w;
end $$;
grant execute on function comercial._where(jsonb) to authenticated;

-- Valores del desplegable «Delegado APP» (con el resto de filtros aplicados), desde la tabla resumen de la demanda
create or replace function comercial.demanda_opciones_delegado_app(p jsonb)
returns table (clave text, nombre text, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  return query execute format($q$
    with f as (select cliente_id, sum(importe) imp from comercial.demanda_mes where %s group by 1)
    select coalesce(ad.delegado, '') clave, ad.delegado nombre, round(sum(f.imp), 2)
    from f left join comercial.clientes_agente_g ca using (cliente_id) left join comercial.agentes_delegado ad on ad.agente = ca.agente
    group by 1, 2 order by 3 desc nulls last
  $q$, comercial._where(coalesce(p, '{}'::jsonb) - 'delegado_app' - 'anios' - 'meses' - 'semanas' - 'hasta'));
end $$;
grant execute on function comercial.demanda_opciones_delegado_app(jsonb) to authenticated;

commit;

-- Comprobación: agentes asignados por delegado
select d.nombre as delegado, count(a.agente) as agentes, string_agg(a.agente, ', ' order by a.agente) as lista
from comercial.delegados d left join comercial.agentes_delegado a on a.delegado = d.nombre group by 1 order by 1;
