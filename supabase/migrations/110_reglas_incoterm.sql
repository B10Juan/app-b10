-- =====================================================================
-- 110 · Reglas de conversión del Incoterm (02/01/2027, petición de Juan)
-- AX trae el Incoterm (DLVTERM) vacío o equivocado en parte de las facturas y las ya emitidas no se pueden modificar.
-- Estas reglas lo corrigen solo en la app: el dato de AX se conserva al lado.
-- 1) ax.facturas_venta_lineas: Incoterm, modo de entrega y costes variables del Excel (comisión, promoción, transporte).
--    Vacíos hasta que se vuelvan a subir las facturas de 2025 y 2026 (null = no cargado; '' = AX lo trae vacío).
-- 2) comercial.incoterm_reglas (orden; gana la primera que se cumple), incoterm_excepciones (por cliente; mandan sobre
--    las reglas) e incoterm_config (fecha desde la que se vigilan los errores: las facturas nuevas).
-- 3) Cálculo: incoterm_resumen, incoterm_detalle, incoterm_errores, incoterm_errores_facturas, incoterm_guardar.
-- Idempotente. Requiere la 108.
-- =====================================================================
begin;

-- ---------- 1) Columnas nuevas de las facturas ----------
alter table ax.facturas_venta_lineas
  add column if not exists incoterm_ax text,               -- DLVTERM
  add column if not exists modo_entrega text,              -- DLVMODE
  add column if not exists comisiona text,                 -- Art Comisiona
  add column if not exists pct_comision_ax numeric,        -- %Comision
  add column if not exists importe_comision_ax numeric,    -- Importe Comisión
  add column if not exists pct_comision_shg_ax numeric,    -- SHOPGroup Comision
  add column if not exists importe_comision_shg_ax numeric,-- Importe SHG Comision
  add column if not exists pct_transporte_ax numeric,      -- %  Transporte
  add column if not exists importe_transporte_ax numeric,  -- Importe Transporte
  add column if not exists pct_promo_ax numeric,           -- SHOPGroup Promo
  add column if not exists importe_promo_ax numeric;       -- Importe SHG Promo

-- ---------- 2) Tablas ----------
create table if not exists comercial.incoterm_reglas (
  id         bigint generated always as identity primary key,
  orden      int not null,
  nombre     text not null check (btrim(nombre) <> ''),
  activa     boolean not null default true,
  incoterms  text[],        -- Incoterm de AX que tiene que traer ('' = vacío). null = cualquiera
  modos      text[],        -- modo de entrega ('' = sin modo, '*' = cualquiera que esté informado). null = da igual
  grupos     text[],        -- grupo de tiendas (SHOPGROUPID). null = da igual
  uens       text[],        -- UEN. null = da igual
  recoge     boolean not null default false,  -- solo clientes que recogen en otros envíos (S/M)
  resultado  text not null check (resultado in ('EXW','DAP','CPT','DDP','OTROS','HABITUAL','AVISO')),
  nota       text,
  actualizado_en timestamptz not null default now()
);
comment on column comercial.incoterm_reglas.resultado is 'OTROS = otros ingresos, sin transporte; HABITUAL = el que más usa el cliente en sus otros envíos; AVISO = se deja el de AX y sale en la lista de errores';
create table if not exists comercial.incoterm_excepciones (
  cliente_cod text primary key check (btrim(cliente_cod) <> ''),
  incoterm    text not null check (incoterm in ('EXW','DAP','CPT','DDP')),
  nota        text,
  actualizado_en timestamptz not null default now()
);
create table if not exists comercial.incoterm_config (
  id int primary key default 1 check (id = 1),
  errores_desde date not null default date '2027-01-01'
);
insert into comercial.incoterm_config (id) values (1) on conflict (id) do nothing;

do $$ declare t text; begin
  foreach t in array array['comercial.incoterm_reglas','comercial.incoterm_excepciones','comercial.incoterm_config'] loop
    execute format('alter table %s enable row level security', t);
    execute format('revoke all on %s from anon, authenticated', t);
    execute format('grant select on %s to authenticated', t);   -- se guardan con incoterm_guardar()
    execute format('drop policy if exists inc_ver on %s', t);
    execute format('create policy inc_ver on %s for select to authenticated using ((select core.puede(''maestro_comercial'')))', t);
    execute format('drop trigger if exists t_auditoria on %s', t);
    execute format('create trigger t_auditoria after insert or update or delete on %s for each row execute function core.auditar()', t);
  end loop;
end $$;

-- Reglas de partida (solo la primera vez)
do $$ begin
  if exists (select 1 from comercial.incoterm_reglas) then return; end if;
  insert into comercial.incoterm_reglas (orden, nombre, activa, incoterms, modos, grupos, uens, recoge, resultado, nota) values
   (1, 'Otros ingresos sin envío', true, '{""}', '{""}', null, '{"Otros Ingresos"}', false, 'OTROS', 'Servicios y chatarra: no llevan transporte (Juan, 02/01/2027)'),
   (2, 'Recoge el cliente (S/M)', true, null, '{"S/M"}', null, null, false, 'EXW', 'S/M es siempre EXW, ponga lo que ponga AX (Juan, 02/01/2027)'),
   (3, 'Cadenas LM y BCM sin Incoterm', true, '{""}', null, '{"LM","BCM"}', null, false, 'CPT', 'Entrega en plataforma (Juan)'),
   (4, 'El habitual del cliente', true, '{""}', null, null, null, false, 'HABITUAL', 'El que más lleva en sus otros envíos, sin contar los que recoge'),
   (5, 'TRB, TRLISB y ONTIME', true, '{""}', '{"TRB","TRLISB","ONTIME"}', null, null, false, 'CPT', 'Agencias que casi siempre van en CPT'),
   (6, 'Resto de agencias', true, '{""}', '{"*"}', null, null, false, 'DAP', 'Sale con agencia (Juan, 02/01/2027)'),
   (7, 'Sin datos, pero el cliente suele recoger', true, '{""}', '{""}', null, null, true, 'EXW', 'Ni Incoterm ni modo, y en otros envíos va con S/M'),
   (8, 'EXW con agencia', true, '{"EXW"}', '{"SP","ASK","MRW","TRB","ONTIME","TRLISB","MOLDTRANS","INTERTIR","CORREOS EXPRESS","VILA TRUCK","MONFORT"}', null, null, false, 'AVISO', 'No se cambia: o no es EXW, o el modo está mal. Hay que preguntarlo'),
   (9, 'Tiendas de LM en DAP', false, '{"DAP"}', null, '{"LM"}', null, false, 'AVISO', 'Pendiente de consultar (13 tiendas, varias en islas). Anulada hasta saberlo');
  insert into comercial.incoterm_excepciones (cliente_cod, incoterm, nota) values ('19027', 'DAP', 'Leroy Merlin Torija: tienda online, entrega a particulares (Juan, 02/01/2027)') on conflict do nothing;
end $$;

-- ---------- 3) Cálculo ----------
-- Incoterm válido o '' (AX trae también '---', '0' y vacíos)
create or replace function comercial._inc_norm(t text) returns text language sql immutable parallel safe as $$
  select case when upper(btrim(t)) in ('EXW','FCA','FAS','FOB','CFR','CIF','CPT','CIP','DAP','DPU','DDP','DAF','DAT','DES','DEQ','DDU') then upper(btrim(t)) else '' end $$;

-- Líneas con el Incoterm cargado. La UEN, con la misma corrección de las dos bañeras de 2025 que el Análisis facturación
create or replace view comercial.incoterm_lineas_v as
  select f.id, f.fecha, f.anio, coalesce(f.factura, '') factura, coalesce(f.cliente_cod, '') cliente_cod, f.cliente, coalesce(f.importe, 0) importe,
         comercial._inc_norm(f.incoterm_ax) inc, case when btrim(coalesce(f.modo_entrega, '')) in ('', '---') then '' else upper(btrim(f.modo_entrega)) end modo,
         coalesce(f.shopgroup, '') grupo,
         case when f.uen = 'Otros Ingresos' and f.articulo_id in ('BH-J12-ARN-16', 'BH-SP7-ARN-16') then 'U.E.N. - Baño' else coalesce(f.uen, '') end uen
  from ax.facturas_venta_lineas f where f.incoterm_ax is not null;
revoke all on comercial.incoterm_lineas_v from public, anon, authenticated;

-- Resultado de cada combinación cliente + Incoterm + modo + grupo + UEN. Con p_reglas / p_excep se prueban cambios sin guardar.
-- regla: orden de la regla que lo cambia · 0 se queda el de AX · -1 excepción del cliente · -2 sin dato
create or replace function comercial._incoterm_calc(p_reglas jsonb default null, p_excep jsonb default null)
returns table (cliente_cod text, inc text, modo text, grupo text, uen text, final text, regla int, aviso boolean)
language sql stable set search_path = comercial, ax, core, public as $$
  with r as materialized (
    select x.orden, x.incoterms, x.modos, x.grupos, x.uens, coalesce(x.recoge, false) recoge, x.resultado
    from jsonb_to_recordset(coalesce(p_reglas, (select jsonb_agg(to_jsonb(t)) from comercial.incoterm_reglas t), '[]'::jsonb))
      as x(orden int, activa boolean, incoterms text[], modos text[], grupos text[], uens text[], recoge boolean, resultado text)
    where coalesce(x.activa, true)),
  e as materialized (
    select distinct on (x.cliente_cod) x.cliente_cod, x.incoterm
    from jsonb_to_recordset(coalesce(p_excep, (select jsonb_agg(to_jsonb(t)) from comercial.incoterm_excepciones t), '[]'::jsonb)) as x(cliente_cod text, incoterm text)),
  l as materialized (
    select v.cliente_cod, v.inc, v.modo, v.grupo, v.uen, v.factura, bool_or(v.importe > 0) pos from comercial.incoterm_lineas_v v group by 1, 2, 3, 4, 5, 6),
  c as materialized (select distinct l.cliente_cod, l.inc, l.modo, l.grupo, l.uen from l),
  hab as materialized (
    select distinct on (h.cliente_cod) h.cliente_cod, h.inc
    from (select l.cliente_cod, l.inc, count(distinct l.factura) n from l where l.pos and l.inc <> '' and l.modo <> 'S/M' group by 1, 2) h
    order by h.cliente_cod, h.n desc, h.inc),
  rec as materialized (select distinct l.cliente_cod from l where l.modo = 'S/M')
  select c.cliente_cod, c.inc, c.modo, c.grupo, c.uen, z.final,
         case when z.final = '' then -2 when z.final = c.inc and not z.aviso then 0 else z.regla end,
         z.aviso
  from c left join e using (cliente_cod) left join hab on hab.cliente_cod = c.cliente_cod left join rec on rec.cliente_cod = c.cliente_cod
  left join lateral (
    select r.orden, r.resultado from r
    where (r.incoterms is null or c.inc = any(r.incoterms))
      and (r.modos is null or c.modo = any(r.modos) or ('*' = any(r.modos) and c.modo <> ''))
      and (r.grupos is null or c.grupo = any(r.grupos))
      and (r.uens is null or c.uen = any(r.uens))
      and (not r.recoge or rec.cliente_cod is not null)
      and (r.resultado <> 'HABITUAL' or hab.inc is not null)
    order by r.orden limit 1) g on true
  cross join lateral (select
    case when e.incoterm is not null then e.incoterm when g.resultado = 'HABITUAL' then hab.inc when g.resultado = 'AVISO' or g.resultado is null then c.inc else g.resultado end as final,
    case when e.incoterm is not null then -1 else coalesce(g.orden, 0) end as regla,
    (e.incoterm is null and coalesce(g.resultado = 'AVISO', false)) as aviso) z
$$;
revoke all on function comercial._incoterm_calc(jsonb, jsonb) from public, anon, authenticated;

-- Cuánto va a cada Incoterm y cuánto mueve cada regla, por año
create or replace function comercial.incoterm_resumen(p_reglas jsonb default null, p_excep jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
declare r jsonb;
begin
  if not core.puede('maestro_comercial') then raise exception 'Sin permiso'; end if;
  with k as materialized (select * from comercial._incoterm_calc(p_reglas, p_excep)),
  l as materialized (select v.anio, v.factura, v.cliente_cod, v.importe, v.inc, k.final, k.regla
    from comercial.incoterm_lineas_v v join k using (cliente_cod, inc, modo, grupo, uen))
  select jsonb_build_object(
    'anios', coalesce((select jsonb_agg(to_jsonb(z) order by z.anio) from (select f.anio, count(f.incoterm_ax) con, count(*) - count(f.incoterm_ax) sin, max(f.fecha) hasta
               from ax.facturas_venta_lineas f group by 1) z), '[]'::jsonb),
    'ax', coalesce((select jsonb_agg(to_jsonb(z)) from (select anio, inc k, round(sum(importe), 2) v from l group by 1, 2) z), '[]'::jsonb),
    'final', coalesce((select jsonb_agg(to_jsonb(z)) from (select anio, final k, round(sum(importe), 2) v from l group by 1, 2) z), '[]'::jsonb),
    'reglas', coalesce((select jsonb_agg(to_jsonb(z)) from (select anio, regla k, round(sum(importe), 2) v, count(distinct factura) f, count(distinct cliente_cod) c from l group by 1, 2) z), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- Clientes que mueve una regla en un año
create or replace function comercial.incoterm_detalle(p_regla int, p_anio int, p_reglas jsonb default null, p_excep jsonb default null)
returns table (cliente_cod text, cliente text, grupo text, inc text, modo text, final text, facturas bigint, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
#variable_conflict use_column
begin
  if not core.puede('maestro_comercial') then raise exception 'Sin permiso'; end if;
  return query with k as materialized (select * from comercial._incoterm_calc(p_reglas, p_excep) q where q.regla = p_regla)
    select v.cliente_cod, max(v.cliente), v.grupo, v.inc, v.modo, k.final, count(distinct v.factura), round(sum(v.importe), 2)
    from comercial.incoterm_lineas_v v join k using (cliente_cod, inc, modo, grupo, uen)
    where v.anio = p_anio group by v.cliente_cod, v.grupo, v.inc, v.modo, k.final order by 8 desc, 1, 4, 5;
end $$;

-- Facturas nuevas cuyo Incoterm de AX no es el correcto (los otros ingresos no cuentan: no llevan envío)
create or replace function comercial._incoterm_facturas(p_desde date)
returns table (cliente_cod text, cliente text, grupo text, factura text, fecha date, inc text, modo text, final text, regla int, importe numeric, mal boolean)
language sql stable set search_path = comercial, ax, core, public as $$
  select v.cliente_cod, max(v.cliente), max(v.grupo), v.factura, max(v.fecha), v.inc, v.modo, k.final, k.regla, round(sum(v.importe), 2), k.final <> v.inc or k.final = '' or k.aviso
  from comercial.incoterm_lineas_v v join comercial._incoterm_calc() k using (cliente_cod, inc, modo, grupo, uen)
  where v.fecha >= p_desde and k.final <> 'OTROS'
  group by v.cliente_cod, v.factura, v.inc, v.modo, k.final, k.regla, k.aviso
$$;
revoke all on function comercial._incoterm_facturas(date) from public, anon, authenticated;

-- Lista de errores por cliente. corregido: su última factura ya sale bien de AX.
-- donde: 'pedido' si la ficha de AX ya tiene el correcto o la mayoría de sus facturas del último año salen bien; si no, 'ficha'.
create or replace function comercial.incoterm_errores(p_desde date default null)
returns table (cliente_cod text, cliente text, grupo text, agente text, ficha text, inc text, modo text, final text, regla int, donde text,
               facturas bigint, importe numeric, primera date, ultima date, corregido boolean)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
#variable_conflict use_column
declare d date := coalesce(p_desde, (select c.errores_desde from comercial.incoterm_config c));
begin
  if not core.puede('maestro_comercial') then raise exception 'Sin permiso'; end if;
  return query
  with f as materialized (select * from comercial._incoterm_facturas((d - interval '1 year')::date)),
  a as (select f.cliente_cod, count(distinct factura) filter (where mal) n_mal, count(distinct factura) n,
               max(fecha) filter (where not mal and fecha >= d) ult_ok from f group by 1),
  m as (select f.cliente_cod, max(f.cliente) cliente, max(f.grupo) grupo, count(distinct f.factura) n, sum(f.importe) v, min(f.fecha) p, max(f.fecha) u,
               (array_agg(f.inc order by f.fecha desc, f.factura desc))[1] inc, (array_agg(f.modo order by f.fecha desc, f.factura desc))[1] modo,
               (array_agg(f.final order by f.fecha desc, f.factura desc))[1] final, (array_agg(f.regla order by f.fecha desc, f.factura desc))[1] regla
        from f where f.mal and f.fecha >= d group by 1)
  select m.cliente_cod, m.cliente, m.grupo, g.agente_nombre, case when c.cliente_cod is not null then comercial._inc_norm(c.cond_entrega) end, m.inc, m.modo, m.final, m.regla,
         case when m.final <> '' and m.final <> m.inc and (comercial._inc_norm(c.cond_entrega) = m.final or a.n_mal * 2 < a.n) then 'pedido' else 'ficha' end,
         m.n, round(m.v, 2), m.p, m.u, coalesce(a.ult_ok > m.u, false)
  from m join a using (cliente_cod) left join comercial.clientes c on c.cliente_cod = m.cliente_cod left join comercial.clientes_agente_g g on g.cliente_id = m.cliente_cod
  order by 12 desc, 1;
end $$;

create or replace function comercial.incoterm_errores_facturas(p_desde date default null)
returns table (cliente_cod text, cliente text, factura text, fecha date, inc text, modo text, final text, regla int, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, core, public set jit = off set work_mem = '32MB' as $$
#variable_conflict use_column
begin
  if not core.puede('maestro_comercial') then raise exception 'Sin permiso'; end if;
  return query select f.cliente_cod, f.cliente, f.factura, f.fecha, f.inc, f.modo, f.final, f.regla, f.importe
    from comercial._incoterm_facturas(coalesce(p_desde, (select c.errores_desde from comercial.incoterm_config c))) f where f.mal order by 4 desc, 3, 1, 5, 6;
end $$;

-- Guarda reglas, excepciones y fecha de una vez. El orden es el de la lista.
create or replace function comercial.incoterm_guardar(p_reglas jsonb, p_excep jsonb, p_desde date)
returns void language plpgsql security definer set search_path = comercial, ax, core, public as $$
begin
  if not core.puede('maestro_comercial', 'editar') then raise exception 'Sin permiso para editar'; end if;
  if jsonb_typeof(p_reglas) is distinct from 'array' or jsonb_typeof(p_excep) is distinct from 'array' or p_desde is null then raise exception 'Faltan datos'; end if;
  create temp table _inc_r on commit drop as
    select (x.v->>'id')::bigint id, x.n::int orden, btrim(x.v->>'nombre') nombre, coalesce((x.v->>'activa')::boolean, true) activa, r.incoterms, r.modos, r.grupos, r.uens,
           coalesce(r.recoge, false) recoge, r.resultado, nullif(btrim(r.nota), '') nota
    from jsonb_array_elements(p_reglas) with ordinality x(v, n)
    cross join lateral jsonb_to_record(x.v) as r(incoterms text[], modos text[], grupos text[], uens text[], recoge boolean, resultado text, nota text);
  delete from comercial.incoterm_reglas t where not exists (select 1 from _inc_r r where r.id = t.id);
  update comercial.incoterm_reglas t set orden = r.orden, nombre = r.nombre, activa = r.activa, incoterms = r.incoterms, modos = r.modos, grupos = r.grupos, uens = r.uens,
         recoge = r.recoge, resultado = r.resultado, nota = r.nota, actualizado_en = now()
    from _inc_r r where r.id = t.id and (t.orden, t.nombre, t.activa, t.incoterms, t.modos, t.grupos, t.uens, t.recoge, t.resultado, t.nota)
      is distinct from (r.orden, r.nombre, r.activa, r.incoterms, r.modos, r.grupos, r.uens, r.recoge, r.resultado, r.nota);
  insert into comercial.incoterm_reglas (orden, nombre, activa, incoterms, modos, grupos, uens, recoge, resultado, nota)
    select r.orden, r.nombre, r.activa, r.incoterms, r.modos, r.grupos, r.uens, r.recoge, r.resultado, r.nota from _inc_r r where r.id is null order by r.orden;
  drop table _inc_r;
  delete from comercial.incoterm_excepciones t where not exists (select 1 from jsonb_to_recordset(p_excep) as x(cliente_cod text) where btrim(x.cliente_cod) = t.cliente_cod);
  insert into comercial.incoterm_excepciones as t (cliente_cod, incoterm, nota)
    select btrim(x.cliente_cod), x.incoterm, nullif(btrim(x.nota), '') from jsonb_to_recordset(p_excep) as x(cliente_cod text, incoterm text, nota text)
    on conflict (cliente_cod) do update set incoterm = excluded.incoterm, nota = excluded.nota, actualizado_en = now()
      where (t.incoterm, t.nota) is distinct from (excluded.incoterm, excluded.nota);
  update comercial.incoterm_config set errores_desde = p_desde where id = 1 and errores_desde <> p_desde;
end $$;

do $$ declare f text; begin
  foreach f in array array['incoterm_resumen(jsonb,jsonb)','incoterm_detalle(int,int,jsonb,jsonb)','incoterm_errores(date)','incoterm_errores_facturas(date)','incoterm_guardar(jsonb,jsonb,date)'] loop
    execute format('revoke all on function comercial.%s from public, anon', f);
    execute format('grant execute on function comercial.%s to authenticated', f);
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';

-- Comprobación: 9 reglas, 1 excepción. «sin_cargar» baja a 0 al volver a subir las facturas de cada año.
select (select count(*) from comercial.incoterm_reglas) reglas, (select count(*) from comercial.incoterm_excepciones) excepciones,
       f.anio, count(*) lineas, count(*) - count(f.incoterm_ax) sin_cargar from ax.facturas_venta_lineas f group by f.anio order by f.anio;
