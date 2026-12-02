-- =====================================================================
-- APP B10 · Comercial: rappels de clientes (v0.26.0)
-- 1) ax.facturas_venta_lineas: líneas de factura de venta de AX
--    (hoja «AC.Facturas» del Excel b10_lineas_de_factura_anual_AAAA). Se sustituye por año.
-- 2) Fichas de rappel por grupo o cliente: identificación, reglas (qué no computa / no devenga),
--    líneas del informe (asociados) con sus clientes de AX y columnas del informe.
-- 3) Ficha inicial de IBERGROUP con las reglas que se aplican hoy.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create schema if not exists comercial;
grant usage on schema comercial to authenticated;

insert into core.modulos (codigo, nombre, grupo, orden) values ('rappels','Rappels de clientes','Comercial',46)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

-- ---------------------------------------------------------------------
-- 1) Líneas de factura de venta
-- ---------------------------------------------------------------------
create table if not exists ax.facturas_venta_lineas (
  id                bigint generated always as identity primary key,
  carga_id          bigint references core.cargas(id) on delete cascade,
  anio_fichero      int not null,
  factura           text,       -- INVOICEID
  fecha             date not null, -- INVOICEDATE
  anio              int generated always as (extract(year from fecha)::int) stored,
  mes               int generated always as (extract(month from fecha)::int) stored,
  cliente_cod       text,       -- ORDERACCOUNT
  cliente           text,       -- NAME
  linea             numeric,    -- LINENUM
  articulo_id       text,       -- ITEMID
  config_id         text,       -- CONFIGID
  talla_id          text,       -- INVENTSIZEID
  descripcion       text,       -- NAME2
  cantidad          numeric,    -- QTY
  precio            numeric,    -- SALESPRICE
  dto_pct           numeric,    -- LINEPERCENT
  importe_mst       numeric,    -- LINEAMOUNTMST (antes de DPP)
  dpp_pct           numeric,    -- %DPP
  dpp_importe       numeric,    -- DPP AMOUNT
  importe           numeric,    -- LINEAMOUNTsinDPP (base del rappel)
  grupo_comercial   text,       -- SALESGROUP
  shopgroup         text,       -- SHOPGROUPID
  asiento           text,       -- LEDGERVOUCHER
  nif               text,       -- VATNUM
  uen               text,       -- UEN
  familia           text,       -- FAMILIA
  producto          text,       -- PRODUCTO
  articulo_nombre   text,       -- ITEMNAME
  pais              text,       -- PAIS
  zona              text,       -- Zona
  mercado           text,       -- NAC / EXT
  agente            text,       -- Nombre Agente
  comercial         text,       -- Nombre Comercial b10
  tipo_doc          text,       -- Ab/Fr (factura / abono)
  pct_rappel_ax     numeric,    -- SHOPGroup Rappel (según AX)
  importe_rappel_ax numeric,    -- Importe SHG Rappel (según AX)
  provincia         text        -- Provincia Customer
);
create index if not exists fvl_anio_idx on ax.facturas_venta_lineas (anio_fichero);
create index if not exists fvl_grupo_idx on ax.facturas_venta_lineas (shopgroup, anio, mes);
create index if not exists fvl_cliente_idx on ax.facturas_venta_lineas (cliente_cod, anio, mes);

alter table ax.facturas_venta_lineas enable row level security;
grant select, insert, delete on ax.facturas_venta_lineas to authenticated;
grant usage on all sequences in schema ax to authenticated;
drop policy if exists fvl_ver on ax.facturas_venta_lineas;
create policy fvl_ver on ax.facturas_venta_lineas for select to authenticated using ((select core.puede('rappels')));
drop policy if exists fvl_cargar on ax.facturas_venta_lineas;
create policy fvl_cargar on ax.facturas_venta_lineas for all to authenticated using ((select core.puede('rappels','editar'))) with check ((select core.puede('rappels','editar')));

drop policy if exists cargas_fventa_insertar on core.cargas;
create policy cargas_fventa_insertar on core.cargas for insert to authenticated with check (tipo = 'facturas_venta' and core.puede('rappels','editar'));
drop policy if exists cargas_fventa_ver on core.cargas;
create policy cargas_fventa_ver on core.cargas for select to authenticated using (tipo = 'facturas_venta' and core.puede('rappels'));

-- ---------------------------------------------------------------------
-- 2) Fichas de rappel
-- ---------------------------------------------------------------------
create table if not exists comercial.rappel_fichas (
  id            bigint generated always as identity primary key,
  nombre        text not null unique,
  campo_id      text not null default 'shopgroup' check (campo_id in ('shopgroup','cliente_cod')),  -- cómo se identifican sus facturas
  valor_id      text not null,                       -- p. ej. IBERGROUP
  pct_rappel    numeric,                             -- % de rappel sobre lo que devenga (informativo)
  periodicidad  text not null default 'Mensual',
  condiciones   text,                                -- texto libre: acuerdo, tramos, forma de liquidar…
  columnas      jsonb not null default '[]'::jsonb,  -- [{titulo, base: computa|devenga|no_devenga|marca_propia}]
  activo        boolean not null default true,
  creado_en     timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

create table if not exists comercial.rappel_reglas (
  id        bigint generated always as identity primary key,
  ficha_id  bigint not null references comercial.rappel_fichas(id) on delete cascade,
  efecto    text not null check (efecto in ('no_devenga','no_computa')),   -- no_devenga: computa en la cifra pero no devenga
  campo     text not null check (campo in ('producto','articulo_nombre','familia')),
  operador  text not null check (operador in ('igual','contiene','empieza')),
  valor     text not null,
  nota      text,
  orden     int not null default 0
);
create index if not exists rr_ficha_idx on comercial.rappel_reglas (ficha_id);

-- Líneas del informe (asociados del grupo) y clientes de AX que suman en cada una
create table if not exists comercial.rappel_lineas (
  id        bigint generated always as identity primary key,
  ficha_id  bigint not null references comercial.rappel_fichas(id) on delete cascade,
  nombre    text not null,
  orden     int not null default 0
);
create index if not exists rl_ficha_idx on comercial.rappel_lineas (ficha_id);

create table if not exists comercial.rappel_clientes (
  id              bigint generated always as identity primary key,
  ficha_id        bigint not null references comercial.rappel_fichas(id) on delete cascade,
  linea_id        bigint not null references comercial.rappel_lineas(id) on delete cascade,
  cliente_cod     text not null,
  cliente_nombre  text,
  marca_propia    boolean not null default false,   -- su facturación va además a la columna «marca propia»
  unique (ficha_id, cliente_cod)
);
create index if not exists rc_linea_idx on comercial.rappel_clientes (linea_id);

do $$ declare t text; begin
  foreach t in array array['comercial.rappel_fichas','comercial.rappel_reglas','comercial.rappel_lineas','comercial.rappel_clientes'] loop
    execute format('alter table %s enable row level security', t);
    execute format('grant select, insert, update, delete on %s to authenticated', t);
    execute format('drop policy if exists rap_ver on %s', t);
    execute format('create policy rap_ver on %s for select to authenticated using ((select core.puede(''rappels'')))', t);
    execute format('drop policy if exists rap_editar on %s', t);
    execute format('create policy rap_editar on %s for all to authenticated using ((select core.puede(''rappels'',''editar''))) with check ((select core.puede(''rappels'',''editar'')))', t);
    execute format('drop trigger if exists t_auditoria on %s', t);
    execute format('create trigger t_auditoria after insert or update or delete on %s for each row execute function core.auditar()', t);
  end loop;
end $$;
grant usage on all sequences in schema comercial to authenticated;

-- ---------------------------------------------------------------------
-- 3) Ficha inicial: IBERGROUP (solo si no existe)
-- ---------------------------------------------------------------------
do $$
declare f bigint; l bigint; r record; i int := 0;
begin
  if exists (select 1 from comercial.rappel_fichas where nombre = 'Ibergroup') then return; end if;
  insert into comercial.rappel_fichas (nombre, campo_id, valor_id, pct_rappel, periodicidad, condiciones, columnas)
  values ('Ibergroup', 'shopgroup', 'IBERGROUP', 6.5, 'Mensual',
    'Se comunica cada mes el fichero «Consumos Baños 10 - Ibergroup» con una línea por asociado. Total facturación, Computa soporte, Computa grupo y Computa publicidad = facturación total (sin DPP). Devenga grupo = facturación sin los productos que no devengan. Marca propia = facturación de Manau Diva (marca propia de Manau), que también suma en la línea de Manau. % de rappel según AX (SHOPGroup Rappel).',
    '[{"titulo":"TOTAL FACTURACIÓN","base":"computa"},{"titulo":"COMPUTA SOPORTE","base":"computa"},{"titulo":"COMPUTA GRUPO","base":"computa"},{"titulo":"DEVENGA GRUPO","base":"devenga"},{"titulo":"COMPUTA PUBLICIDAD","base":"computa"},{"titulo":"MARCA PROPIA","base":"marca_propia"}]'::jsonb)
  returning id into f;
  insert into comercial.rappel_reglas (ficha_id, efecto, campo, operador, valor, nota, orden) values
    (f, 'no_devenga', 'producto', 'igual', 'PS-ICT', 'Plato ICT', 1),
    (f, 'no_devenga', 'producto', 'igual', 'PS-SSZ', 'Plato SSZ', 2),
    (f, 'no_devenga', 'producto', 'igual', 'PS-RAM', 'Plato KRAM', 3);
  for r in select * from (values
      ('Las Chafiras', array['38027'], array[]::text[]),
      ('Construdeco', array['27017'], array[]::text[]),
      ('Discesur', array[]::text[], array[]::text[]),
      ('Guillermo Duran', array['07115'], array[]::text[]),
      ('Grupo Jorge Fdez.', array['01033','01034'], array[]::text[]),
      ('Laguardia & Moreira', array[]::text[], array[]::text[]),
      ('Manau', array['08868','08873'], array['08873']),
      ('Alm. Agrup. Matteria', array[]::text[], array[]::text[]),
      ('Montejo Cerámicas', array[]::text[], array[]::text[]),
      ('Suministros Ibiza', array['07081'], array[]::text[]),
      ('Terrapilar', array['03305'], array[]::text[]),
      ('Unamacor', array['14143'], array[]::text[]),
      ('Almacenes Lavín', array['39001'], array[]::text[]),
      ('Recodul', array[]::text[], array[]::text[])) as v(nombre, cods, mp)
  loop
    i := i + 1;
    insert into comercial.rappel_lineas (ficha_id, nombre, orden) values (f, r.nombre, i) returning id into l;
    insert into comercial.rappel_clientes (ficha_id, linea_id, cliente_cod, cliente_nombre, marca_propia)
    select f, l, c, case c when '38027' then 'LAS CHAFIRAS SA' when '27017' then 'CONSTRUDECO NORTE S.L.' when '07115' then 'GUILLERMO DURAN S.A.'
      when '01033' then 'JORGE FERNANDEZ CERAMICAS SA' when '01034' then 'JORGE FERNANDEZ BIZKAIA SA' when '08868' then 'MANAU S.A.' when '08873' then 'MANAU DIVA'
      when '07081' then 'SUMINISTROS IBIZA DE INVERSIONES Y CORPORACION, S.L.' when '03305' then 'TERRAPILAR S.A.' when '14143' then 'GRUPO UNAMACOR S.L.'
      when '39001' then 'ALMACENES LAVIN S.A.' end, c = any(r.mp)
    from unnest(r.cods) c;
  end loop;
end $$;
commit;

select (select count(*) from comercial.rappel_fichas) fichas, (select count(*) from comercial.rappel_lineas) lineas,
       (select count(*) from comercial.rappel_clientes) clientes, (select count(*) from comercial.rappel_reglas) reglas;
