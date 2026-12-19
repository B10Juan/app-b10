-- =====================================================================
-- APP B10 · Finanzas › Tesorería › CRM Financiero (permiso «bancos»)
-- Relación con los bancos: fichas, contactos, cuentas, productos con sus vencimientos, seguimiento de conversaciones,
-- tareas (con avisos de renovación) y oportunidades con entidades nuevas.
-- · bco_entidades: cada banco o entidad financiera. estado: pool (trabajamos con ella), oportunidad (negociando), descartada.
-- · bco_contactos: personas de cada entidad. revisado_en: última vez que se comprobó que el dato está al día.
-- · bco_cuentas: cuentas bancarias (IBAN). No se guardan claves de banca online.
-- · bco_productos: líneas y productos (multiproducto, confirming, pólizas…). padre_id = sublímite de un multiproducto.
--   cuentas: cuentas contables cuyo saldo en Cierres es lo dispuesto. operacion_id: préstamo / leasing de Financiación.
-- · bco_seguimiento: conversaciones (llamada, WhatsApp, email, reunión…) con resumen y acuerdos.
-- · bco_tareas: próximas actuaciones. origen 'renovacion' = creada sola 90 días antes del vencimiento (una por producto y fecha).
-- · bco_oportunidades: negociaciones abiertas, por fases.
-- · bco_ajustes: clave/valor (correo de avisos).
-- Idempotente. Los datos (contactos, cuentas, pool) se cargan aparte: no deben estar en el repositorio.
-- =====================================================================
begin;

insert into core.modulos (codigo, nombre, grupo, orden) values ('bancos','CRM Financiero','Tesorería',63)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

create table if not exists tesoreria.bco_entidades (
  id             bigint generated always as identity primary key,
  nombre         text not null unique,
  estado         text not null default 'pool' check (estado in ('pool','oportunidad','descartada')),
  oficina        text,
  direccion      text,
  telefono       text,
  swift          text,
  web            text,
  alias          text[] not null default '{}',   -- otros nombres (p. ej. en Financiación: «CRV», «Novo Banco»)
  notas          text,
  orden          int not null default 0,
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

alter table tesoreria.bco_entidades add column if not exists alias text[] not null default '{}';

create table if not exists tesoreria.bco_contactos (
  id             bigint generated always as identity primary key,
  entidad_id     bigint not null references tesoreria.bco_entidades(id) on delete cascade,
  nombre         text not null,
  rol            text,                 -- Gestor, Director de oficina, Back office, Riesgos…
  movil          text,
  telefono       text,
  email          text,
  principal      boolean not null default false,
  activo         boolean not null default true,
  revisado_en    date,
  notas          text,
  creado_en      timestamptz not null default now()
);
create index if not exists bco_contactos_ent on tesoreria.bco_contactos (entidad_id);

create table if not exists tesoreria.bco_cuentas (
  id             bigint generated always as identity primary key,
  entidad_id     bigint not null references tesoreria.bco_entidades(id) on delete cascade,
  iban           text not null,
  uso            text,
  cuenta_contable text,
  activa         boolean not null default true,
  notas          text,
  unique (entidad_id, iban)
);

create table if not exists tesoreria.bco_productos (
  id                 bigint generated always as identity primary key,
  entidad_id         bigint not null references tesoreria.bco_entidades(id) on delete cascade,
  padre_id           bigint references tesoreria.bco_productos(id) on delete cascade,
  tipo               text not null,     -- Multiproducto, Confirming, Póliza de crédito, Descuento / SEPA, Anticipo de facturas, Comex / anticipo export, Financiación importación, Financiación en divisa, Financiación de impuestos, Préstamo, Leasing, Aval, Otro
  nombre             text,
  moneda             text not null default 'EUR',
  limite             numeric,
  fecha_firma        date,
  vencimiento        date,
  renovacion_tacita  boolean not null default false,
  referencia         text,              -- Euribor 3m, fijo…
  diferencial        numeric,           -- puntos porcentuales sobre la referencia
  comision_apertura  numeric,           -- %
  otras_comisiones   text,
  garantias          text,
  cuentas            text[] not null default '{}',
  operacion_id       bigint references finanzas.fin_operaciones(id) on delete set null,
  estado             text not null default 'vigente' check (estado in ('vigente','cancelado')),
  notas              text,
  orden              int not null default 0,
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now()
);
create index if not exists bco_productos_ent on tesoreria.bco_productos (entidad_id);

create table if not exists tesoreria.bco_oportunidades (
  id               bigint generated always as identity primary key,
  entidad_id       bigint not null references tesoreria.bco_entidades(id) on delete cascade,
  producto         text,
  importe          numeric,
  fase             text not null default 'contacto' check (fase in ('contacto','documentacion','analisis','oferta','firmada','descartada')),
  condiciones      text,
  siguiente_paso   text,
  notas            text,
  creado_en        timestamptz not null default now(),
  actualizado_en   timestamptz not null default now(),
  cerrada_en       date
);

create table if not exists tesoreria.bco_seguimiento (
  id               bigint generated always as identity primary key,
  entidad_id       bigint not null references tesoreria.bco_entidades(id) on delete cascade,
  contacto_id      bigint references tesoreria.bco_contactos(id) on delete set null,
  oportunidad_id   bigint references tesoreria.bco_oportunidades(id) on delete set null,
  fecha            date not null default current_date,
  canal            text not null default 'llamada' check (canal in ('llamada','whatsapp','email','reunion','visita','otro')),
  asunto           text,
  resumen          text,
  acuerdos         text,
  usuario          text,
  creado_por       uuid default auth.uid(),
  creado_en        timestamptz not null default now()
);
create index if not exists bco_seg_ent on tesoreria.bco_seguimiento (entidad_id, fecha desc);

create table if not exists tesoreria.bco_tareas (
  id               bigint generated always as identity primary key,
  entidad_id       bigint references tesoreria.bco_entidades(id) on delete cascade,
  producto_id      bigint references tesoreria.bco_productos(id) on delete cascade,
  oportunidad_id   bigint references tesoreria.bco_oportunidades(id) on delete set null,
  seguimiento_id   bigint references tesoreria.bco_seguimiento(id) on delete set null,
  titulo           text not null,
  fecha            date not null,
  hecha            boolean not null default false,
  hecha_en         date,
  origen           text not null default 'manual' check (origen in ('manual','seguimiento','renovacion')),
  vto_ref          date,              -- renovaciones: vencimiento del producto al crearla (evita duplicados)
  notas            text,
  creado_en        timestamptz not null default now()
);
create index if not exists bco_tareas_fecha on tesoreria.bco_tareas (hecha, fecha);
create unique index if not exists bco_tareas_renov on tesoreria.bco_tareas (producto_id, vto_ref) where origen = 'renovacion';

create table if not exists tesoreria.bco_ajustes (
  clave            text primary key,
  valor            text,
  actualizado_en   timestamptz not null default now()
);

-- Seguridad: lectura con permiso «bancos»; escritura con «bancos» en edición
do $$ declare t text; begin
  foreach t in array array['bco_entidades','bco_contactos','bco_cuentas','bco_productos','bco_oportunidades','bco_seguimiento','bco_tareas','bco_ajustes'] loop
    execute format('alter table tesoreria.%I enable row level security', t);
    execute format('grant select, insert, update, delete on tesoreria.%I to authenticated', t);
    execute format('drop policy if exists %I on tesoreria.%I', t || '_ver', t);
    execute format('create policy %I on tesoreria.%I for select to authenticated using ((select core.puede(''bancos'')))', t || '_ver', t);
    execute format('drop policy if exists %I on tesoreria.%I', t || '_editar', t);
    execute format('create policy %I on tesoreria.%I for all to authenticated using ((select core.puede(''bancos'',''editar''))) with check ((select core.puede(''bancos'',''editar'')))', t || '_editar', t);
    execute format('drop trigger if exists t_auditoria on tesoreria.%I', t);
    execute format('create trigger t_auditoria after insert or update or delete on tesoreria.%I for each row execute function core.auditar()', t);
  end loop;
end $$;
grant usage on all sequences in schema tesoreria to authenticated;

-- Tareas de renovación: 90 días antes del vencimiento de cada producto vigente (no sublímite) de las entidades del pool,
-- una por producto y fecha. bco_renovaciones_int la usa el aviso diario por email (service_role);
-- bco_renovaciones la llama la app al abrir el módulo (comprueba el permiso de edición).
create or replace function tesoreria.bco_renovaciones_int()
returns int language plpgsql security definer set search_path = tesoreria as $$
declare n int;
begin
  insert into tesoreria.bco_tareas (entidad_id, producto_id, titulo, fecha, origen, vto_ref)
  select p.entidad_id, p.id,
         'Preparar renovación: ' || coalesce(nullif(p.nombre,''), p.tipo) || ' (vence ' || to_char(p.vencimiento,'DD/MM/YYYY') || ')',
         greatest(current_date, p.vencimiento - 90), 'renovacion', p.vencimiento
  from tesoreria.bco_productos p join tesoreria.bco_entidades e on e.id = p.entidad_id
  where p.estado = 'vigente' and p.padre_id is null and p.vencimiento is not null
    and p.vencimiento >= current_date and p.vencimiento <= current_date + 90 and e.estado = 'pool'
  on conflict (producto_id, vto_ref) where origen = 'renovacion' do nothing;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function tesoreria.bco_renovaciones_int() from public, anon, authenticated;
grant execute on function tesoreria.bco_renovaciones_int() to service_role;

create or replace function tesoreria.bco_renovaciones()
returns int language plpgsql security definer set search_path = tesoreria as $$
begin
  if not core.puede('bancos','editar') then return 0; end if;
  return tesoreria.bco_renovaciones_int();
end $$;
revoke all on function tesoreria.bco_renovaciones() from public, anon;
grant execute on function tesoreria.bco_renovaciones() to authenticated;

-- Carga inicial (contactos, IBAN, pool): NO va en el repositorio. Se ejecuta aparte desde un fichero fuera de GitHub.

commit;
notify pgrst, 'reload schema';
select 'crm financiero listo' as ok;
