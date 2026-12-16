-- =====================================================================
-- APP B10 · Comercial › Maestro datos › Zonas comerciales por código postal (v0.65.0)
-- Cada país del maestro tiene un método para asignar la zona comercial a los pedidos:
--   · «provincia»: por el código de provincia de AX de la dirección de entrega (tabla zonas_provincias, migración 65).
--   · «cp»: por reglas de prefijo del código postal (tabla zonas_cp). Se usa el CP de la dirección de entrega del
--     pedido y, si no viene, el CP de la ficha del cliente (comercial.clientes, Maestro de clientes del CRM).
--     Si dos prefijos encajan, gana el más largo (p. ej. «4» → Norte y «47» → Minho: 4700-123 va a Minho).
--     Los CP se comparan sin espacios ni guiones y en mayúsculas (4700-123 → 4700123).
-- 1) comercial.zonas_paises (país y método) y comercial.zonas_cp (reglas por prefijo).
-- 2) Columna cp_envio en ax.pedidos_venta_diario y ax.cartera_pendiente (CP de la dirección de entrega; se rellena
--    cuando el Excel Diario_Demanda_Cartera traiga la columna DELIVERYZIPCODE; mientras tanto, vacía).
-- 3) comercial.zona_pedido(): zona de un pedido según el método de su país; _where y demanda_opciones_zona la usan.
-- 4) comercial.zonas_uso_cp(pais): ventas de 12 meses por CP (y si el CP es de entrega o del cliente) para la pantalla.
-- Requiere la migración 65. Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1) Países y reglas por código postal
-- ---------------------------------------------------------------------
create table if not exists comercial.zonas_paises (
  pais_cod         text primary key,   -- código de país de AX (DELIVERYCOUNTRYREGIONID): ESP, FR, PT…
  pais             text not null,
  metodo           text not null default 'provincia' check (metodo in ('provincia','cp')),
  actualizado_en   timestamptz not null default now(),
  actualizado_por  uuid default auth.uid()
);
insert into comercial.zonas_paises (pais_cod, pais, metodo)
select distinct on (pais_cod) pais_cod, pais, 'provincia' from comercial.zonas_provincias order by pais_cod
on conflict (pais_cod) do nothing;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'zp_pais_fk') then
    alter table comercial.zonas_provincias add constraint zp_pais_fk foreign key (pais_cod)
      references comercial.zonas_paises (pais_cod) on update cascade on delete cascade;
  end if;
end $$;

create table if not exists comercial.zonas_cp (
  pais_cod         text not null references comercial.zonas_paises (pais_cod) on update cascade on delete cascade,
  prefijo          text not null check (prefijo ~ '^[0-9A-Z]+$'),   -- inicio del CP, sin espacios ni guiones
  descripcion      text,                                           -- opcional: distrito, región…
  zona_comercial   text check (zona_comercial is null or btrim(zona_comercial) <> ''),
  actualizado_en   timestamptz not null default now(),
  actualizado_por  uuid default auth.uid(),
  primary key (pais_cod, prefijo)
);

do $$ declare t text; begin
  foreach t in array array['comercial.zonas_paises','comercial.zonas_cp'] loop
    execute format('alter table %s enable row level security', t);
    execute format('grant select, insert, update, delete on %s to authenticated', t);
    execute format('drop policy if exists zx_ver on %s', t);
    execute format('create policy zx_ver on %s for select to authenticated using ((select core.puede(''maestro_comercial'')) or (select core.puede(''demanda'')) or (select core.puede(''crm'')))', t);
    execute format('drop policy if exists zx_editar on %s', t);
    execute format('create policy zx_editar on %s for all to authenticated using ((select core.puede(''maestro_comercial'',''editar''))) with check ((select core.puede(''maestro_comercial'',''editar'')))', t);
    execute format('drop trigger if exists t_actualizado on %s', t);
    execute format('create trigger t_actualizado before update on %s for each row execute function core.set_actualizado()', t);
    execute format('drop trigger if exists t_auditoria on %s', t);
    execute format('create trigger t_auditoria after insert or update or delete on %s for each row execute function core.auditar()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2) CP de entrega en pedidos y cartera
-- ---------------------------------------------------------------------
alter table ax.pedidos_venta_diario add column if not exists cp_envio text;   -- DELIVERYZIPCODE
alter table ax.cartera_pendiente   add column if not exists cp_envio text;   -- DELIVERYZIPCODE

-- ---------------------------------------------------------------------
-- 3) Zona de un pedido
-- ---------------------------------------------------------------------
create or replace function comercial.cp_norm(x text) returns text language sql immutable as $$
  select nullif(upper(regexp_replace(coalesce(x, ''), '[^0-9A-Za-z]', '', 'g')), '')
$$;

-- CP de la ficha del cliente (security definer: quien ve la demanda no necesita permiso del CRM)
create or replace function comercial.cp_cliente(p_cliente text) returns text
language sql stable security definer set search_path = comercial, public as $$
  select c.cp from comercial.clientes c where c.cliente_cod = p_cliente
$$;

-- Zona por código postal: la regla de prefijo más largo que encaja
create or replace function comercial.zona_cp(p_pais text, p_cp text) returns text
language sql stable security definer set search_path = comercial, public as $$
  select z.zona_comercial from comercial.zonas_cp z
   where z.pais_cod = p_pais and comercial.cp_norm(p_cp) like z.prefijo || '%'
   order by length(z.prefijo) desc limit 1
$$;

-- Zona de un pedido según el método de su país (null = sin zona)
create or replace function comercial.zona_pedido(p_pais text, p_prov text, p_cp_envio text, p_cliente text) returns text
language sql stable security definer set search_path = comercial, public as $$
  select case when (select p.metodo from comercial.zonas_paises p where p.pais_cod = p_pais) = 'cp'
              then comercial.zona_cp(p_pais, coalesce(nullif(btrim(p_cp_envio), ''), comercial.cp_cliente(p_cliente)))
              else (select zp.zona_comercial from comercial.zonas_provincias zp where zp.pais_cod = p_pais and zp.provincia_cod = p_prov) end
$$;

grant execute on function comercial.cp_norm(text), comercial.cp_cliente(text), comercial.zona_cp(text, text),
  comercial.zona_pedido(text, text, text, text) to authenticated;

-- Filtro de zona: los países por provincia, con la búsqueda directa de la migración 65 (rápida);
-- los países por CP (solo sus líneas), con la regla de prefijo.
create or replace function comercial._where(p jsonb) returns text language plpgsql stable as $$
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
end $$;
grant execute on function comercial._where(jsonb) to authenticated;

create or replace function comercial.demanda_opciones_zona(p jsonb)
returns table (clave text, nombre text, importe numeric) language plpgsql stable security invoker as $$
begin
  return query execute format(
    'select coalesce(z, %L), z, round(sum(importe), 2)
       from (select comercial.zona_pedido(pais_envio_cod, provincia_envio_cod, cp_envio, cliente_id) as z, importe
               from ax.pedidos_venta_diario where %s) d
      group by 1, 2 order by 3 desc nulls last',
    '', comercial._where(coalesce(p, '{}'::jsonb) - 'zona_comercial'));
end $$;
grant execute on function comercial.demanda_opciones_zona(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4) Ventas de los últimos 12 meses de un país por CP (normalizado) y origen del CP
-- ---------------------------------------------------------------------
create or replace function comercial.zonas_uso_cp(p_pais text)
returns table (cp text, origen text, importe numeric, lineas bigint, clientes bigint, desde date, hasta date)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare h date;
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  select max(fecha_dia) into h from ax.pedidos_venta_diario;
  return query
    select coalesce(comercial.cp_norm(x.cpx), ''), x.origen, round(sum(x.importe), 2), count(*), count(distinct x.cliente_id), (h - 364), h
      from (select d.importe, d.cliente_id,
                   case when nullif(btrim(d.cp_envio), '') is not null then d.cp_envio else comercial.cp_cliente(d.cliente_id) end as cpx,
                   case when nullif(btrim(d.cp_envio), '') is not null then 'entrega'
                        when comercial.cp_norm(comercial.cp_cliente(d.cliente_id)) is not null then 'cliente' else 'sin CP' end as origen
              from ax.pedidos_venta_diario d
             where d.pais_envio_cod = p_pais and d.fecha_dia > h - 365) x
     group by 1, 2;
end $$;
revoke all on function comercial.zonas_uso_cp(text) from public;
grant execute on function comercial.zonas_uso_cp(text) to authenticated;

commit;

-- Comprobación
select p.pais_cod, p.pais, p.metodo,
       (select count(*) from comercial.zonas_provincias z where z.pais_cod = p.pais_cod) as provincias,
       (select count(*) from comercial.zonas_cp z where z.pais_cod = p.pais_cod) as reglas_cp
  from comercial.zonas_paises p order by 1;
