-- =====================================================================
-- APP B10 · Finanzas › Inventario valorado (v0.51.0)
-- Valoración del inventario al cierre de cada mes, por artículo (ITEMID + CONFIGID) y almacén.
-- Los datos se cargan desde el propio módulo («Actualizar datos») con el Excel de carga
-- «Inventario_valorado_carga_….xlsx» (hojas «Lineas» y «Capas»): cada carga sustituye los meses que contiene.
--   inv_cierres   una fila por mes: versión (Javier = valoración de Javier tal cual; Nueva = criterios nuevos), fichero, totales
--   inv_lineas    artículo × almacén del mes: unidades, coste unitario, valor, criterio, origen del coste y su fecha
--   inv_capas     detalle de dónde sale el coste de cada artículo (facturas, tarifa B10IMP, acuerdo, Price, escandallo…)
--   v_inv_lineas / v_inv_capas   solo la carga vigente de cada mes
-- Permiso: módulo «inventario».
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
insert into core.modulos (codigo, nombre, grupo, orden) values ('inventario','Inventario valorado','Finanzas',75)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

create table if not exists finanzas.inv_cierres (
  mes          date primary key,            -- último día del mes
  carga        bigint not null,
  version      text not null default 'Nueva',  -- Javier | Nueva
  fichero      text,
  filas        int,
  uds          numeric,
  valor        numeric,
  nota         text,
  cargado_en   timestamptz not null default now(),
  cargado_por  uuid default auth.uid()
);

create table if not exists finanzas.inv_lineas (
  id            bigint generated always as identity primary key,
  carga         bigint not null,
  mes           date not null,
  itemid        text not null,
  configid      text not null default '',
  searchkey     text not null,
  nombre        text,
  grupo         text,          -- InventTable.ItemGroupContable
  familia       text,          -- InventTable.NAME
  almacen       text,
  uds           numeric not null default 0,
  coste_unit    numeric,
  valor         numeric not null default 0,
  criterio      text,
  origen        text,
  fecha_origen  date
);
create index if not exists inv_lineas_mes on finanzas.inv_lineas (mes, carga);
create index if not exists inv_lineas_sk on finanzas.inv_lineas (searchkey);

create table if not exists finanzas.inv_capas (
  id            bigint generated always as identity primary key,
  carga         bigint not null,
  mes           date not null,
  searchkey     text not null,
  orden         int,
  origen        text,
  fecha         date,
  documento     text,
  proveedor     text,
  uds           numeric,
  precio        numeric,
  importe       numeric
);
create index if not exists inv_capas_sk on finanzas.inv_capas (searchkey, mes);

create or replace view finanzas.v_inv_lineas with (security_invoker = on) as
select l.* from finanzas.inv_lineas l join finanzas.inv_cierres c on c.mes = l.mes and c.carga = l.carga;
create or replace view finanzas.v_inv_capas with (security_invoker = on) as
select l.* from finanzas.inv_capas l join finanzas.inv_cierres c on c.mes = l.mes and c.carga = l.carga;

alter table finanzas.inv_cierres enable row level security;
alter table finanzas.inv_lineas  enable row level security;
alter table finanzas.inv_capas   enable row level security;
grant select, insert, update, delete on finanzas.inv_cierres, finanzas.inv_lineas, finanzas.inv_capas to authenticated;
grant select on finanzas.v_inv_lineas, finanzas.v_inv_capas to authenticated;
grant usage on all sequences in schema finanzas to authenticated;

drop policy if exists ic_ver on finanzas.inv_cierres;
create policy ic_ver on finanzas.inv_cierres for select to authenticated using ((select core.puede('inventario')));
drop policy if exists ic_editar on finanzas.inv_cierres;
create policy ic_editar on finanzas.inv_cierres for all to authenticated using ((select core.puede('inventario','editar'))) with check ((select core.puede('inventario','editar')));
drop policy if exists il_ver on finanzas.inv_lineas;
create policy il_ver on finanzas.inv_lineas for select to authenticated using ((select core.puede('inventario')));
drop policy if exists il_editar on finanzas.inv_lineas;
create policy il_editar on finanzas.inv_lineas for all to authenticated using ((select core.puede('inventario','editar'))) with check ((select core.puede('inventario','editar')));
drop policy if exists ik_ver on finanzas.inv_capas;
create policy ik_ver on finanzas.inv_capas for select to authenticated using ((select core.puede('inventario')));
drop policy if exists ik_editar on finanzas.inv_capas;
create policy ik_editar on finanzas.inv_capas for all to authenticated using ((select core.puede('inventario','editar'))) with check ((select core.puede('inventario','editar')));

-- Borra las líneas y capas de cargas anteriores de un mes (después de activar la nueva)
create or replace function finanzas.inv_limpiar(p_mes date)
returns int language plpgsql security definer set search_path = finanzas as $$
declare v_carga bigint; n int;
begin
  if not core.puede('inventario','editar') then raise exception 'Sin permiso para cargar el inventario'; end if;
  select carga into v_carga from finanzas.inv_cierres where mes = p_mes;
  delete from finanzas.inv_lineas where mes = p_mes and carga is distinct from v_carga;
  get diagnostics n = row_count;
  delete from finanzas.inv_capas where mes = p_mes and carga is distinct from v_carga;
  return n;
end $$;
grant execute on function finanzas.inv_limpiar(date) to authenticated;
commit;

select 'finanzas.inv_* creado' as ok;
