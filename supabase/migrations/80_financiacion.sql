-- =====================================================================
-- APP B10 · Finanzas › Financiación: préstamos y leasing con sus cuadros de amortización, y líneas de circulante
-- · fin_operaciones: cada préstamo / leasing (cuentas contables 17x/52x/174/524 para cuadrar con Cierres).
--   tipo_interes: % anual; vacío = el que se deduce del cuadro (sistema francés: capital de un mes / el anterior − 1).
--   en_balance = false: operación que no está como deuda en contabilidad (p. ej. un leasing llevado como renting).
-- · fin_cuadros: filas de cada cuadro, por versiones. Al subir un cuadro nuevo se crea otra versión: manda desde su
--   primera fecha; lo anterior a esa fecha sigue saliendo de la versión previa (historial).
-- · fin_circulante_tipos: coste anual (%) de cada tipo de línea de circulante (pólizas, descuento, confirming…);
--   las líneas salen de finanzas.cierre_cuentas (deuda1 = 'Circulante'). fin_circulante: límite por cuenta.
-- Idempotente.
-- =====================================================================
begin;
create table if not exists finanzas.fin_operaciones (
  id             bigint generated always as identity primary key,
  nombre         text not null,
  entidad        text,
  contrato       text,
  clase          text not null default 'prestamo' check (clase in ('prestamo','leasing')),
  cuentas        text[] not null default '{}',
  tipo_interes   numeric,
  en_balance     boolean not null default true,
  activo         boolean not null default true,
  notas          text,
  orden          int not null default 0,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create table if not exists finanzas.fin_cuadros (
  id            bigint generated always as identity primary key,
  operacion_id  bigint not null references finanzas.fin_operaciones(id) on delete cascade,
  version       int not null default 1,
  fecha         date not null,
  capital       numeric not null default 0,
  interes       numeric,
  pendiente     numeric,
  fuente        text,
  cargado_en    timestamptz not null default now(),
  unique (operacion_id, version, fecha)
);
create index if not exists fin_cuadros_op on finanzas.fin_cuadros (operacion_id, version);
create table if not exists finanzas.fin_circulante_tipos (
  tipo           text primary key,
  coste_pct      numeric,
  cuentas_gasto  text[] not null default '{}',
  actualizado_en timestamptz not null default now()
);
create table if not exists finanzas.fin_circulante (
  cuenta         text primary key,
  limite         numeric,
  notas          text,
  actualizado_en timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['fin_operaciones','fin_cuadros','fin_circulante_tipos','fin_circulante'] loop
    execute format('alter table finanzas.%I enable row level security', t);
    execute format('grant select, insert, update, delete on finanzas.%I to authenticated', t);
    execute format('drop policy if exists %I on finanzas.%I', t || '_ver', t);
    execute format('create policy %I on finanzas.%I for select to authenticated using ((select core.puede(''cierres'')))', t || '_ver', t);
    execute format('drop policy if exists %I on finanzas.%I', t || '_editar', t);
    execute format('create policy %I on finanzas.%I for all to authenticated using ((select core.puede(''cierres'',''editar''))) with check ((select core.puede(''cierres'',''editar'')))', t || '_editar', t);
  end loop;
end $$;
grant usage on all sequences in schema finanzas to authenticated;

-- Tipos de circulante con la cuenta de gasto financiero de cada uno (para sugerir su coste)
insert into finanzas.fin_circulante_tipos (tipo, cuentas_gasto) values
  ('Póliza Crédito', '{662300001}'),
  ('Anticipos de facturas', '{665300000,669100004}'),
  ('Deuda por efectos descontados', '{}'),
  ('Confirming', '{669100006}'),
  ('Financiación Importaciones', '{669100005}'),
  ('Financiación impuestos', '{662300003}')
on conflict (tipo) do nothing;
commit;
notify pgrst, 'reload schema';
select 'financiación lista' as ok;
