-- =====================================================================
-- 92 · Facturas con IVA español guardadas al subir el cierre (en vez de calcularlas cada vez)
--   Las vistas v_cierre_base_iva (compras y gastos) y v_cierre_base_iva_rep (ventas) de las migraciones 89 y 90 recorrían
--   todos los apuntes de todos los años cada vez que la app las leía (Presupuestos, Proyecciones y Rolling forecast ›
--   Balance y tesorería), y podían pasar del tiempo máximo de Supabase.
--   Ahora:
--   · finanzas.cierre_base_iva guarda el resultado por año, lado ('sop' = compras y gastos, 'rep' = ventas), mes y cuenta.
--   · finanzas.cierre_calc_base_iva(anio) lo calcula para un año (mismos criterios que las migraciones 89 y 90) y la app la
--     llama al subir el cierre (Finanzas › Cierres › Años…).
--   · Las dos vistas leen de la tabla: la app no cambia y la lectura es inmediata.
--   Al final se calcula para todos los años ya cargados.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.cierre_base_iva (
  anio         int    not null,
  lado         text   not null check (lado in ('sop','rep')),
  mes          int    not null,
  cuenta       text   not null,
  base         numeric,          -- importe en facturas con IVA español
  facturas     bigint,           -- n.º de facturas con IVA español
  base_fact    numeric,          -- importe en todas las facturas
  facturas_tot bigint,           -- n.º de facturas
  primary key (anio, lado, mes, cuenta)
);
alter table finanzas.cierre_base_iva enable row level security;
drop policy if exists cbi_ver on finanzas.cierre_base_iva;
create policy cbi_ver on finanzas.cierre_base_iva for select to authenticated using ((select core.puede('cierres')) or (select core.puede('presupuestos')));
grant select on finanzas.cierre_base_iva to authenticated;

-- Cálculo de un año (carga vigente). Desde la app hace falta el permiso de edición de Cierres; desde el SQL Editor, sin usuario.
create or replace function finanzas.cierre_calc_base_iva(p_anio int)
returns int language plpgsql security definer set search_path = finanzas set statement_timeout = '300s' as $$
declare n int;
begin
  if auth.uid() is not null and not core.puede('cierres','editar') then raise exception 'Sin permiso para calcular las facturas del cierre'; end if;
  delete from finanzas.cierre_base_iva where anio = p_anio;
  -- Compras y gastos (grupos 6 y 7): facturas = asientos con proveedor o acreedor 40x-41x; con IVA = además 472000000 al debe (migración 89)
  insert into finanzas.cierre_base_iva (anio, lado, mes, cuenta, base, facturas, base_fact, facturas_tot)
  with ap as (select a.anio, a.mes, a.asiento, a.cuenta, a.importe from finanzas.cierre_apuntes a
              join finanzas.cierre_cargas c on c.anio = a.anio and c.carga = a.carga where a.anio = p_anio and a.tipo = 'E'),
  fac as (select asiento, bool_or(cuenta = '472000000') and sum(importe) filter (where cuenta = '472000000') > 0 as con_iva
          from ap where cuenta ~ '^4[01]' or cuenta = '472000000' group by asiento having bool_or(cuenta ~ '^4[01]'))
  select p_anio, 'sop', a.mes, a.cuenta, sum(a.importe) filter (where f.con_iva), count(distinct a.asiento) filter (where f.con_iva),
         sum(a.importe), count(distinct a.asiento)
  from ap a join fac f on f.asiento = a.asiento
  where a.cuenta ~ '^[67]'
  group by a.mes, a.cuenta;
  -- Ventas (grupo 7): facturas = asientos con cliente 43x; con IVA = además 477000000 al haber; sin los apuntes anulados o
  -- reclasificados después en un asiento sin cliente por el mismo importe en la misma cuenta (migración 90)
  insert into finanzas.cierre_base_iva (anio, lado, mes, cuenta, base, facturas, base_fact, facturas_tot)
  with ap as (select a.anio, a.mes, a.asiento, a.cuenta, a.importe from finanzas.cierre_apuntes a
              join finanzas.cierre_cargas c on c.anio = a.anio and c.carga = a.carga where a.anio = p_anio and a.tipo = 'E'),
  fac as (select asiento, coalesce(sum(importe) filter (where cuenta = '477000000'), 0) < 0 as con_iva
          from ap where cuenta ~ '^43' or cuenta = '477000000' group by asiento having bool_or(cuenta ~ '^43')),
  anu as (select distinct a.cuenta, a.importe from ap a where a.cuenta ~ '^7' and not exists (select 1 from fac f where f.asiento = a.asiento))
  select p_anio, 'rep', a.mes, a.cuenta, -sum(a.importe) filter (where f.con_iva), count(distinct a.asiento) filter (where f.con_iva),
         -sum(a.importe), count(distinct a.asiento)
  from ap a join fac f on f.asiento = a.asiento
  where a.cuenta ~ '^7' and not exists (select 1 from anu n where n.cuenta = a.cuenta and n.importe = -a.importe)
  group by a.mes, a.cuenta;
  select count(*) into n from finanzas.cierre_base_iva where anio = p_anio;
  return n;
end $$;
grant execute on function finanzas.cierre_calc_base_iva(int) to authenticated;

-- Las vistas pasan a leer de la tabla (mismas columnas: la app no cambia)
drop view if exists finanzas.v_cierre_base_iva;
drop view if exists finanzas.v_cierre_base_iva_rep;
create view finanzas.v_cierre_base_iva with (security_invoker = true) as
  select anio, mes, cuenta, base, facturas, base_fact, facturas_tot from finanzas.cierre_base_iva where lado = 'sop';
create view finanzas.v_cierre_base_iva_rep with (security_invoker = true) as
  select anio, mes, cuenta, base, facturas, base_fact, facturas_tot from finanzas.cierre_base_iva where lado = 'rep';
grant select on finanzas.v_cierre_base_iva, finanzas.v_cierre_base_iva_rep to authenticated;
commit;

-- Cálculo para todos los años ya cargados (puede tardar unos segundos por año)
set statement_timeout = '600s';
select anio, finanzas.cierre_calc_base_iva(anio) as filas from finanzas.cierre_cargas order by anio;
