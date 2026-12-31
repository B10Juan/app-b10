-- =====================================================================
-- APP B10 · Finanzas › Cierres provisionales (v0.93.0)
-- Cierres que se suben como el normal (hoja Combinar1 de «Cierre AAAA.xlsx») pero NO sustituyen al cierre vigente:
-- se guardan con su fecha para compararlos entre sí o con el vigente (PyG analítica, balance y asientos que cambian).
--   cierre_provisionales   una fila por cierre provisional: su carga (los apuntes están en cierre_apuntes con ese
--                          número de carga), año, fichero, último mes cerrado, nota y la clasificación de sus cuentas
--   cierre_limpiar         ya no borra los apuntes de los cierres provisionales al subir un cierre vigente
--   cierre_saldos_carga    saldos por mes, cuenta, tipo e inmueble de cualquier carga (vigente o provisional)
--   cierre_dif_apuntes     asientos que cambian entre dos cargas (por cuenta, asiento y mes)
--   cierre_borrar_provisional  borra un cierre provisional y sus apuntes
--   cierre_hacer_vigente   convierte un provisional en el cierre vigente de su año (el vigente que había pasa a provisional)
-- Permiso: módulo «cierres» (ver) y «cierres» editar (subir, borrar, hacer vigente).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;

create table if not exists finanzas.cierre_provisionales (
  carga              bigint primary key,
  anio               int  not null,
  fichero            text,
  hasta_mes          int check (hasta_mes between 1 and 12),
  filas              int,
  nota               text,
  inmueble_asientos  text[] not null default '{}',
  inmueble_motivo    jsonb,
  cuentas            jsonb,                    -- clasificación de las cuentas de ese fichero (mismas columnas que cierre_cuentas)
  avisos             text[],
  cargado_en         timestamptz not null default now(),
  cargado_por        uuid default auth.uid()
);
alter table finanzas.cierre_provisionales add column if not exists inmueble_motivo jsonb;
create index if not exists cierre_provisionales_anio on finanzas.cierre_provisionales (anio, cargado_en desc);

alter table finanzas.cierre_provisionales enable row level security;
grant select, insert, update, delete on finanzas.cierre_provisionales to authenticated;
drop policy if exists cprov_ver on finanzas.cierre_provisionales;
create policy cprov_ver on finanzas.cierre_provisionales for select to authenticated using ((select core.puede('cierres')));
drop policy if exists cprov_editar on finanzas.cierre_provisionales;
create policy cprov_editar on finanzas.cierre_provisionales for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));

-- Al subir un cierre vigente se borran los apuntes de cargas anteriores del año, salvo los de los cierres provisionales
create or replace function finanzas.cierre_limpiar(p_anio int)
returns int language plpgsql security definer set search_path = finanzas set statement_timeout = '300s' as $$
declare v_carga bigint; n int;
begin
  if not core.puede('cierres','editar') then raise exception 'Sin permiso para cargar cierres'; end if;
  select carga into v_carga from finanzas.cierre_cargas where anio = p_anio;
  delete from finanzas.cierre_apuntes a
   where a.anio = p_anio and a.carga is distinct from v_carga
     and not exists (select 1 from finanzas.cierre_provisionales p where p.carga = a.carga);
  get diagnostics n = row_count; return n;
end $$;
grant execute on function finanzas.cierre_limpiar(int) to authenticated;

-- Saldos de una carga (vigente o provisional), con el mismo formato que v_cierre_saldos
create or replace function finanzas.cierre_saldos_carga(p_anio int, p_carga bigint)
returns table (mes int, cuenta text, tipo char(1), inmueble boolean, importe numeric, apuntes int)
language sql stable security invoker set search_path = finanzas as $$
  select a.mes, a.cuenta, a.tipo, a.inmueble, sum(a.importe), count(*)::int
    from finanzas.cierre_apuntes a
   where a.anio = p_anio and a.carga = p_carga
   group by a.mes, a.cuenta, a.tipo, a.inmueble
   order by a.cuenta, a.mes, a.tipo, a.inmueble
$$;
grant execute on function finanzas.cierre_saldos_carga(int, bigint) to authenticated;

-- Asientos que cambian entre dos cargas: importe por cuenta, asiento, mes y tipo en cada una; solo los que difieren.
-- p_cuenta null = todas las cuentas. Hasta el mes p_hasta (los de apertura, siempre).
create or replace function finanzas.cierre_dif_apuntes(p_anio int, p_a bigint, p_b bigint, p_cuenta text default null, p_hasta int default 12)
returns table (cuenta text, asiento text, mes int, tipo char(1), fecha date, texto text, imp_a numeric, imp_b numeric, n_a int, n_b int)
language sql stable security invoker set search_path = finanzas set statement_timeout = '120s' as $$
  with x as (
    select a.cuenta, coalesce(a.asiento, '') as asiento, a.mes, a.tipo, min(a.fecha) as fecha, max(a.texto) as texto,
           coalesce(sum(a.importe) filter (where a.carga = p_a), 0) as imp_a,
           coalesce(sum(a.importe) filter (where a.carga = p_b), 0) as imp_b,
           (count(*) filter (where a.carga = p_a))::int as n_a,
           (count(*) filter (where a.carga = p_b))::int as n_b
      from finanzas.cierre_apuntes a
     where a.anio = p_anio and a.carga in (p_a, p_b) and (a.tipo = 'A' or a.mes <= p_hasta)
       and (p_cuenta is null or a.cuenta = p_cuenta)
     group by a.cuenta, coalesce(a.asiento, ''), a.mes, a.tipo)
  select * from x where abs(imp_a - imp_b) >= 0.005 or n_a <> n_b
   order by cuenta, mes, asiento
   limit 20000
$$;
grant execute on function finanzas.cierre_dif_apuntes(int, bigint, bigint, text, int) to authenticated;

-- Borrar un cierre provisional y sus apuntes
create or replace function finanzas.cierre_borrar_provisional(p_carga bigint)
returns int language plpgsql security definer set search_path = finanzas set statement_timeout = '300s' as $$
declare v_anio int; n int;
begin
  if not core.puede('cierres','editar') then raise exception 'Sin permiso para borrar cierres'; end if;
  select anio into v_anio from finanzas.cierre_provisionales where carga = p_carga;
  if v_anio is null then raise exception 'No existe el cierre provisional %', p_carga; end if;
  if exists (select 1 from finanzas.cierre_cargas where carga = p_carga) then raise exception 'Es el cierre vigente: no se puede borrar aquí'; end if;
  delete from finanzas.cierre_apuntes where anio = v_anio and carga = p_carga;
  get diagnostics n = row_count;
  delete from finanzas.cierre_provisionales where carga = p_carga;
  return n;
end $$;
grant execute on function finanzas.cierre_borrar_provisional(bigint) to authenticated;

-- Convertir un provisional en el cierre vigente de su año. El vigente que había se guarda como provisional
-- (con su clasificación de cuentas) para poder seguir comparándolo; después, recalcular las facturas con IVA
-- (cierre_calc_base_iva) desde la app.
create or replace function finanzas.cierre_hacer_vigente(p_carga bigint)
returns int language plpgsql security definer set search_path = finanzas set statement_timeout = '300s' as $$
declare p finanzas.cierre_provisionales%rowtype; v finanzas.cierre_cargas%rowtype;
begin
  if not core.puede('cierres','editar') then raise exception 'Sin permiso para cargar cierres'; end if;
  select * into p from finanzas.cierre_provisionales where carga = p_carga;
  if p.carga is null then raise exception 'No existe el cierre provisional %', p_carga; end if;
  select * into v from finanzas.cierre_cargas where anio = p.anio;
  if v.carga is not null then
    insert into finanzas.cierre_provisionales (carga, anio, fichero, hasta_mes, filas, nota, inmueble_asientos, inmueble_motivo, cuentas, avisos, cargado_en, cargado_por)
    select v.carga, v.anio, v.fichero, v.hasta_mes, v.filas, 'Era el cierre vigente hasta el ' || to_char(now() at time zone 'Europe/Madrid', 'DD/MM/YYYY'),
           coalesce(v.inmueble_asientos, '{}'), v.inmueble_motivo, (select jsonb_agg(to_jsonb(c) - 'anio') from finanzas.cierre_cuentas c where c.anio = v.anio),
           v.avisos, v.cargado_en, v.cargado_por
    on conflict (carga) do nothing;
  end if;
  delete from finanzas.cierre_cuentas where anio = p.anio;
  insert into finanzas.cierre_cuentas (anio, cuenta, nombre, n1, n2, n3, n4, g1, g2, nof, capex, deuda1, deuda2, banco, como, pgc)
  select p.anio, x.cuenta, x.nombre, x.n1, x.n2, x.n3, x.n4, x.g1, x.g2, x.nof, x.capex, x.deuda1, x.deuda2, x.banco, x.como, x.pgc
    from jsonb_to_recordset(coalesce(p.cuentas, '[]'::jsonb)) as x(cuenta text, nombre text, n1 text, n2 text, n3 text, n4 text, g1 text, g2 text,
         nof text, capex text, deuda1 text, deuda2 text, banco text, como text, pgc text)
   where x.cuenta is not null;
  insert into finanzas.cierre_cargas (anio, carga, fichero, hasta_mes, filas, inmueble_asientos, inmueble_motivo, avisos, cargado_en, cargado_por)
  values (p.anio, p.carga, p.fichero, p.hasta_mes, p.filas, p.inmueble_asientos, p.inmueble_motivo, p.avisos, p.cargado_en, p.cargado_por)
  on conflict (anio) do update set carga = excluded.carga, fichero = excluded.fichero, hasta_mes = excluded.hasta_mes, filas = excluded.filas,
    inmueble_asientos = excluded.inmueble_asientos, inmueble_motivo = excluded.inmueble_motivo, avisos = excluded.avisos, cargado_en = excluded.cargado_en, cargado_por = excluded.cargado_por;
  delete from finanzas.cierre_provisionales where carga = p_carga;
  return p.anio;
end $$;
grant execute on function finanzas.cierre_hacer_vigente(bigint) to authenticated;

commit;

select 'finanzas.cierre_provisionales creado' as ok, (select count(*) from finanzas.cierre_provisionales) as provisionales;
