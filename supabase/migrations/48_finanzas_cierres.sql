-- =====================================================================
-- APP B10 · Finanzas › Cierres mensuales (v0.31.0)
-- Cuenta de resultados analítica, balance, fondo de maniobra / NOF, capex y deuda a partir de los asientos
-- contables de la hoja «Combinar1» de «Cierre AAAA.xlsx» (LedgerTrans de AX + ajustes de Excel).
-- Los datos se cargan desde el propio módulo («Actualizar datos»): cada carga sustituye el año entero.
--   cierre_cargas   una fila por año: fichero, último mes cerrado, carga vigente y asientos de la venta del inmueble
--   cierre_cuentas  clasificación de cada cuenta en ese año (balance N1-N4, analítica G1/G2, NOF, capex, deuda, banco)
--   cierre_apuntes  todos los apuntes del año (sin el asiento «Cierre del ejercicio»), con la marca «inmueble»
--   cierre_reglas   reglas de cuentas (mover a otra cuenta / tratar como otra cuenta) que se aplican en cada carga
--   v_cierre_saldos saldos por año, mes, cuenta, tipo (A apertura / E ejercicio) e inmueble (solo la carga vigente)
-- Permiso: módulo «cierres».
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
insert into core.modulos (codigo, nombre, grupo, orden) values ('cierres','Cierres mensuales','Finanzas',72)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

create table if not exists finanzas.cierre_cargas (
  anio               int primary key,
  carga              bigint not null,          -- identificador de la carga vigente (los apuntes de otras cargas no se ven)
  fichero            text,
  hasta_mes          int check (hasta_mes between 1 and 12),
  filas              int,
  inmueble_asientos  text[] not null default '{}',
  inmueble_motivo    jsonb,                    -- asiento → por qué se considera de la venta del inmueble
  avisos             text[],
  cargado_en         timestamptz not null default now(),
  cargado_por        uuid default auth.uid()
);

create table if not exists finanzas.cierre_cuentas (
  anio     int  not null,
  cuenta   text not null,
  nombre   text,
  n1 text, n2 text, n3 text, n4 text,          -- balance: TABLA ESTRUCTURAS NIVEL 1, NIVEL 2, Descripción, GRUPO
  g1 text, g2 text,                            -- cuenta de resultados analítica: G1 / G2 ANALITICA
  nof text, capex text,                        -- Nof (1.-Nof, 2.-Capex, 3.- Fondos Propios, 4.- Endeudamiento) / CAPEX
  deuda1 text, deuda2 text, banco text,        -- Hoja1.Tipo Deuda, Hoja1.Detalle Deuda, Bancos
  como text,                                   -- regla «tratar como»: cuenta cuya estructura y partida del PGC se usan
  pgc text,                                    -- regla «solo PGC»: cuenta cuya partida del PGC se usa (la estructura no cambia)
  primary key (anio, cuenta)
);

-- Reglas de cuentas que se aplican en cada carga
--   mover: los apuntes de la cuenta se llevan a la cuenta destino (número erróneo)
--   como:  la cuenta conserva su número pero toma la estructura y la partida del PGC de la cuenta destino
--   pgc:   solo en el balance y la PyG del PGC se trata como la cuenta destino (la analítica no cambia)
create table if not exists finanzas.cierre_reglas (
  cuenta      text primary key,
  tipo        text not null check (tipo in ('mover','como','pgc')),
  destino     text not null,
  nota        text,
  creado_en   timestamptz not null default now(),
  creado_por  uuid default auth.uid()
);
insert into finanzas.cierre_reglas (cuenta, tipo, destino, nota) values
  ('000000001','mover','768000000','Error del sistema: la cuenta real es la 768 (diferencias positivas de cambio). Indicado por Juan el 02/12/2026.'),
  ('692000006','como','629200006','Gastos de viaje ECH: misma estructura que la 629200006 (gastos de viaje). Indicado por Juan el 02/12/2026.'),
  ('520013000','mover','475000099','Cuenta incorrecta: es un aplazamiento de impuestos con la AEAT, va a la 475000099. Indicado por Juan el 02/12/2026.'),
  ('640400001','pgc','629000000','ETT: en la analítica sigue en la 640 con la M.O.D; en la cuenta oficial del PGC va a servicios exteriores. Indicado por Juan el 02/12/2026.')
on conflict (cuenta) do nothing;

create table if not exists finanzas.cierre_apuntes (
  id        bigint generated always as identity primary key,
  carga     bigint not null,
  anio      int  not null,
  mes       int  not null check (mes between 1 and 12),
  fecha     date,
  cuenta    text not null,
  cuenta_origen text,      -- cuenta del fichero cuando una regla «mover» la ha cambiado
  asiento   text,          -- VOUCHER (los ajustes de Excel llevan su número)
  texto     text,          -- TXT
  nombre    text,          -- NAME (proveedor / acreedor)
  tipo      char(1) not null check (tipo in ('A','E')),   -- A = apertura, E = ejercicio
  origen    text,          -- AX / Excel
  importe   numeric not null,   -- AMOUNTMST: debe +, haber −
  inmueble  boolean not null default false
);
create index if not exists cierre_apuntes_cta on finanzas.cierre_apuntes (anio, cuenta, mes);
create index if not exists cierre_apuntes_carga on finanzas.cierre_apuntes (anio, carga);
create index if not exists cierre_apuntes_asiento on finanzas.cierre_apuntes (anio, asiento);

create or replace view finanzas.v_cierre_saldos with (security_invoker = on) as
select a.anio, a.mes, a.cuenta, a.tipo, a.inmueble, sum(a.importe) as importe, count(*)::int as apuntes
from finanzas.cierre_apuntes a
join finanzas.cierre_cargas c on c.anio = a.anio and c.carga = a.carga
group by a.anio, a.mes, a.cuenta, a.tipo, a.inmueble;

-- Apuntes de la carga vigente (para los desgloses)
create or replace view finanzas.v_cierre_apuntes with (security_invoker = on) as
select a.* from finanzas.cierre_apuntes a join finanzas.cierre_cargas c on c.anio = a.anio and c.carga = a.carga;

alter table finanzas.cierre_cargas  enable row level security;
alter table finanzas.cierre_cuentas enable row level security;
alter table finanzas.cierre_apuntes enable row level security;
alter table finanzas.cierre_reglas  enable row level security;
grant select, insert, update, delete on finanzas.cierre_cargas, finanzas.cierre_cuentas, finanzas.cierre_apuntes, finanzas.cierre_reglas to authenticated;
grant select on finanzas.v_cierre_saldos, finanzas.v_cierre_apuntes to authenticated;
grant usage on all sequences in schema finanzas to authenticated;

drop policy if exists cc_ver on finanzas.cierre_cargas;
create policy cc_ver on finanzas.cierre_cargas for select to authenticated using ((select core.puede('cierres')));
drop policy if exists cc_editar on finanzas.cierre_cargas;
create policy cc_editar on finanzas.cierre_cargas for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));
drop policy if exists ccu_ver on finanzas.cierre_cuentas;
create policy ccu_ver on finanzas.cierre_cuentas for select to authenticated using ((select core.puede('cierres')));
drop policy if exists ccu_editar on finanzas.cierre_cuentas;
create policy ccu_editar on finanzas.cierre_cuentas for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));
drop policy if exists cr_ver on finanzas.cierre_reglas;
create policy cr_ver on finanzas.cierre_reglas for select to authenticated using ((select core.puede('cierres')));
drop policy if exists cr_editar on finanzas.cierre_reglas;
create policy cr_editar on finanzas.cierre_reglas for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));
drop policy if exists ca_ver on finanzas.cierre_apuntes;
create policy ca_ver on finanzas.cierre_apuntes for select to authenticated using ((select core.puede('cierres')));
drop policy if exists ca_editar on finanzas.cierre_apuntes;
create policy ca_editar on finanzas.cierre_apuntes for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));

-- Borra los apuntes de cargas anteriores de un año (después de activar la nueva). En lotes para no agotar el tiempo.
create or replace function finanzas.cierre_limpiar(p_anio int)
returns int language plpgsql security definer set search_path = finanzas as $$
declare v_carga bigint; n int;
begin
  if not core.puede('cierres','editar') then raise exception 'Sin permiso para cargar cierres'; end if;
  select carga into v_carga from finanzas.cierre_cargas where anio = p_anio;
  delete from finanzas.cierre_apuntes where anio = p_anio and carga is distinct from v_carga;
  get diagnostics n = row_count; return n;
end $$;
grant execute on function finanzas.cierre_limpiar(int) to authenticated;
commit;

select 'finanzas.cierre_* creado' as ok;
