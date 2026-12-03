-- =====================================================================
-- APP B10 · Finanzas › Márgenes por producto (v0.33.0)
-- Venta neta, coste estándar de fabricación (materiales, MOD y coste sin desglose) y margen por producto,
-- a partir de la hoja «Ventas_Coste» del Excel «B10_Margenes_Comerciales_…xlsx» (una fila por línea de factura de venta,
-- con el coste ya cruzado con escandallos, acuerdos B10IMP, InventItemPriceSIM y facturas de compra).
-- Los datos se cargan desde el propio módulo («Actualizar datos»): cada carga sustituye el año entero.
--   margen_cargas    una fila por año: fichero, último mes con datos, nº de líneas, carga vigente
--   margen_lineas    líneas de venta del año con su coste (solo se ven las de la carga vigente)
--   v_margen_resumen suma por año, mes, UEN, grupo, familia, producto, artículo y coste fiable (para las pantallas)
-- Permiso: módulo «margenes».
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
insert into core.modulos (codigo, nombre, grupo, orden) values ('margenes','Márgenes por producto','Finanzas',74)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

create table if not exists finanzas.margen_cargas (
  anio         int primary key,
  carga        bigint not null,
  fichero      text,
  hasta_mes    int check (hasta_mes between 1 and 12),
  filas        int,
  avisos       text[],
  cargado_en   timestamptz not null default now(),
  cargado_por  uuid default auth.uid()
);

create table if not exists finanzas.margen_lineas (
  id            bigint generated always as identity primary key,
  carga         bigint not null,
  anio          int  not null,
  mes           int  not null check (mes between 1 and 12),
  fecha         date,
  factura       text,
  cliente_cod   text,
  cliente       text,
  grupo_cliente text,          -- SHOPGROUPID
  pais          text,
  pais_desc     text,
  zona          text,
  comercial     text,
  tipo          text,          -- factura / abono
  uen           text not null,
  grupo         text not null, -- grupo de análisis (Platos Solidgreen, Comercializadas P-COM…)
  familia       text,
  producto      text,
  articulo      text,
  configuracion text,
  descripcion   text,
  regla         text,          -- regla de coste aplicada
  estado        text,          -- estado del cruce (OK, No encontrado en fuente…)
  fiable        boolean not null default false,
  cantidad      numeric not null default 0,
  venta         numeric not null default 0,   -- venta neta (LINEAMOUNTMST, antes de DPP)
  dpp           numeric not null default 0,
  coste         numeric not null default 0,   -- coste estándar de fabricación (solo líneas fiables)
  coste_mat     numeric not null default 0,   -- consumo de materiales
  coste_mod     numeric not null default 0,   -- mano de obra directa
  coste_sd      numeric not null default 0    -- coste sin desglose (bañeras BH/BP: el SIM no separa la MOD)
);
create index if not exists margen_lineas_carga on finanzas.margen_lineas (anio, carga);
create index if not exists margen_lineas_mes on finanzas.margen_lineas (anio, mes);

create or replace view finanzas.v_margen_resumen with (security_invoker = on) as
select l.anio, l.mes, l.uen, l.grupo, coalesce(l.familia,'') as familia, coalesce(l.producto,'') as producto,
       coalesce(l.articulo,'') as articulo, min(l.descripcion) as descripcion, l.fiable,
       sum(l.cantidad) as cantidad, sum(l.venta) as venta, sum(l.coste) as coste,
       sum(l.coste_mat) as coste_mat, sum(l.coste_mod) as coste_mod, sum(l.coste_sd) as coste_sd, count(*)::int as lineas
from finanzas.margen_lineas l
join finanzas.margen_cargas c on c.anio = l.anio and c.carga = l.carga
group by l.anio, l.mes, l.uen, l.grupo, coalesce(l.familia,''), coalesce(l.producto,''), coalesce(l.articulo,''), l.fiable;

-- Líneas de la carga vigente (para el detalle de un artículo y, más adelante, el análisis por país y cliente)
create or replace view finanzas.v_margen_lineas with (security_invoker = on) as
select l.* from finanzas.margen_lineas l join finanzas.margen_cargas c on c.anio = l.anio and c.carga = l.carga;

alter table finanzas.margen_cargas enable row level security;
alter table finanzas.margen_lineas enable row level security;
grant select, insert, update, delete on finanzas.margen_cargas, finanzas.margen_lineas to authenticated;
grant select on finanzas.v_margen_resumen, finanzas.v_margen_lineas to authenticated;
grant usage on all sequences in schema finanzas to authenticated;

drop policy if exists mc_ver on finanzas.margen_cargas;
create policy mc_ver on finanzas.margen_cargas for select to authenticated using ((select core.puede('margenes')));
drop policy if exists mc_editar on finanzas.margen_cargas;
create policy mc_editar on finanzas.margen_cargas for all to authenticated using ((select core.puede('margenes','editar'))) with check ((select core.puede('margenes','editar')));
drop policy if exists ml_ver on finanzas.margen_lineas;
create policy ml_ver on finanzas.margen_lineas for select to authenticated using ((select core.puede('margenes')));
drop policy if exists ml_editar on finanzas.margen_lineas;
create policy ml_editar on finanzas.margen_lineas for all to authenticated using ((select core.puede('margenes','editar'))) with check ((select core.puede('margenes','editar')));

-- Borra las líneas de cargas anteriores de un año (después de activar la nueva)
create or replace function finanzas.margen_limpiar(p_anio int)
returns int language plpgsql security definer set search_path = finanzas as $$
declare v_carga bigint; n int;
begin
  if not core.puede('margenes','editar') then raise exception 'Sin permiso para cargar márgenes'; end if;
  select carga into v_carga from finanzas.margen_cargas where anio = p_anio;
  delete from finanzas.margen_lineas where anio = p_anio and carga is distinct from v_carga;
  get diagnostics n = row_count; return n;
end $$;
grant execute on function finanzas.margen_limpiar(int) to authenticated;
commit;

select 'finanzas.margen_* creado' as ok;
