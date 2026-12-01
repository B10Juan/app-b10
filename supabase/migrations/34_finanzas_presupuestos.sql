-- =====================================================================
-- APP B10 · Finanzas › Presupuestos
-- Presupuestos con nombre agrupados por año. En cada año hay una «Base» y, a partir de ella (o de otro
-- presupuesto), tantos presupuestos como se quiera cambiando partidas. Uno por año puede marcarse como oficial.
-- Formato analítico: Ventas · Gastos variables (Consumos, M.O.D, Otros) · Fijos (Coste de estructura, Gastos de explotación).
-- En esta versión se construyen los FIJOS:
--   · Coste de estructura (RRHH M.O.E + M.O.I): una línea por persona con su bruto mensual (con la prorrata de la paga
--     de verano), la Seguridad Social de empresa y el % de incremento → coste empresa mensual y anual.
--   · Gastos de explotación (cuentas 62x): importe base por cuenta + % (IPC) o importe a mano; detalle opcional por proveedor.
-- Los datos (personas, importes) NO van en este repositorio: las personas se cargan desde la app (nóminas) y las cuentas
-- con el script aparte 34b (base de la hoja «62»).
-- Permisos: módulo «presupuestos». El detalle por persona (bruto, coste) solo lo ven quienes además tienen «rrhh»;
-- el resto ve los totales por departamento.
-- Después de ejecutar: Settings > Data API > Exposed schemas > añadir «finanzas».
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create schema if not exists finanzas;
grant usage on schema finanzas to authenticated;

-- ---------------- Presupuestos ----------------
create table if not exists finanzas.presupuestos (
  id              bigint generated always as identity primary key,
  anio            int  not null check (anio between 2020 and 2100),
  nombre          text not null,
  descripcion     text,
  es_base         boolean not null default false,     -- la base del año (de la que se copian los demás)
  oficial         boolean not null default false,     -- el presupuesto aprobado del año
  ipc_pct         numeric not null default 0,         -- % por defecto para los gastos de explotación
  incremento_pct  numeric not null default 0,         -- % por defecto de incremento del bruto (RRHH)
  origen_id       bigint references finanzas.presupuestos(id) on delete set null,   -- de qué presupuesto se copió
  creado_por      uuid default auth.uid(),
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  constraint presupuestos_nombre_unico unique (anio, nombre)
);
create unique index if not exists presupuestos_una_base on finanzas.presupuestos (anio) where es_base;
create unique index if not exists presupuestos_un_oficial on finanzas.presupuestos (anio) where oficial;

-- ---------------- Coste de estructura (RRHH) ----------------
-- coste mensual = bruto presupuestado + SS empresa presupuestada
--   bruto presupuestado = bruto a mano, o bruto de referencia × (1 + % incremento de la línea o del presupuesto)
--   SS empresa         = fija (persona en el tope de cotización: se mantiene la de referencia) o bruto × tipo SS
-- coste anual = coste mensual × meses
create table if not exists finanzas.pto_personas (
  id              bigint generated always as identity primary key,
  presupuesto_id  bigint not null references finanzas.presupuestos(id) on delete cascade,
  codigo          text,                         -- código de nómina (vacío para vacantes o personas sin nómina)
  nombre          text not null,
  clasificacion   text not null default 'M.O.E' check (clasificacion in ('M.O.E','M.O.I')),
  departamento    text,
  ref_periodo     date,                         -- nómina de referencia (día 1 del mes)
  bruto_ref       numeric not null default 0,   -- bruto de la nómina + prorrata de la paga de verano
  ss_ref          numeric not null default 0,   -- Seguridad Social a cargo de la empresa de esa nómina
  tipo_ss_pct     numeric not null default 0,   -- SS empresa / bruto × 100
  ss_fija         boolean not null default false,
  incremento_pct  numeric,                      -- vacío = el del presupuesto
  bruto_manual    numeric,                      -- bruto mensual a mano (sustituye al calculado)
  meses           numeric not null default 12 check (meses >= 0 and meses <= 12),
  comentario      text,
  orden           int not null default 0
);
create index if not exists pto_personas_pto_idx on finanzas.pto_personas (presupuesto_id);

-- ---------------- Gastos de explotación (62x) ----------------
create table if not exists finanzas.pto_gastos (
  id              bigint generated always as identity primary key,
  presupuesto_id  bigint not null references finanzas.presupuestos(id) on delete cascade,
  grupo           text not null,                -- subgrupo PGC: 621, 622, 623…
  cuenta          text not null,
  descripcion     text,
  base_anual      numeric not null default 0,   -- importe base del año (si no se usa el detalle)
  usar_detalle    boolean not null default false,   -- la base es la suma del detalle por proveedor
  pct             numeric,                      -- vacío = el % (IPC) del presupuesto
  importe_manual  numeric,                      -- importe anual a mano (sustituye al calculado)
  comentario      text,
  orden           int not null default 0,
  constraint pto_gastos_cuenta_unica unique (presupuesto_id, cuenta)
);
create index if not exists pto_gastos_pto_idx on finanzas.pto_gastos (presupuesto_id);

create table if not exists finanzas.pto_gastos_detalle (
  id              bigint generated always as identity primary key,
  gasto_id        bigint not null references finanzas.pto_gastos(id) on delete cascade,
  proveedor       text,
  concepto        text,
  importe_anual   numeric,                      -- vacío = sin importe todavía
  nota            text,
  orden           int not null default 0
);
create index if not exists pto_gastos_det_idx on finanzas.pto_gastos_detalle (gasto_id);

-- ---------------- Cálculos (los mismos que hace la app) ----------------
create or replace view finanzas.v_pto_personas with (security_invoker = on) as
select l.*, x.bruto_pto, x.ss_pto, x.bruto_pto + x.ss_pto as coste_mes, (x.bruto_pto + x.ss_pto) * l.meses as coste_anual
from finanzas.pto_personas l
join finanzas.presupuestos p on p.id = l.presupuesto_id
cross join lateral (select coalesce(l.bruto_manual, l.bruto_ref * (1 + coalesce(l.incremento_pct, p.incremento_pct) / 100)) as b) b
cross join lateral (select b.b as bruto_pto, case when l.ss_fija then l.ss_ref else b.b * l.tipo_ss_pct / 100 end as ss_pto) x;

create or replace view finanzas.v_pto_gastos with (security_invoker = on) as
select g.*, x.base, x.calculado, coalesce(g.importe_manual, x.calculado) as importe
from finanzas.pto_gastos g
join finanzas.presupuestos p on p.id = g.presupuesto_id
cross join lateral (select case when g.usar_detalle then coalesce((select sum(d.importe_anual) from finanzas.pto_gastos_detalle d where d.gasto_id = g.id), 0) else g.base_anual end as base) b
cross join lateral (select b.base, b.base * (1 + coalesce(g.pct, p.ipc_pct) / 100) as calculado) x;

-- Totales de RRHH por departamento para quien tiene «presupuestos» pero no «rrhh» (no ve el detalle por persona)
create or replace view finanzas.v_pto_personas_totales as
select l.presupuesto_id, l.clasificacion, coalesce(l.departamento, 'Sin departamento') as departamento,
       count(*) as personas, sum(x.bruto_pto * l.meses) as bruto_anual, sum((x.bruto_pto + x.ss_pto) * l.meses) as coste_anual
from finanzas.pto_personas l
join finanzas.presupuestos p on p.id = l.presupuesto_id
cross join lateral (select coalesce(l.bruto_manual, l.bruto_ref * (1 + coalesce(l.incremento_pct, p.incremento_pct) / 100)) as b) b
cross join lateral (select b.b as bruto_pto, case when l.ss_fija then l.ss_ref else b.b * l.tipo_ss_pct / 100 end as ss_pto) x
where (select core.puede('presupuestos'))
group by 1,2,3;

-- ---------------- Copiar un presupuesto (base u otro) a uno nuevo ----------------
-- security definer: copia también las líneas de personas aunque quien copia no tenga el permiso «rrhh»
create or replace function finanzas.copiar_presupuesto(p_origen bigint, p_anio int, p_nombre text, p_descripcion text default null)
returns bigint language plpgsql security definer set search_path = finanzas as $$
declare v_id bigint; o record; g record; v_g bigint;
begin
  if not core.puede('presupuestos','editar') then raise exception 'Sin permiso para crear presupuestos'; end if;
  select * into o from finanzas.presupuestos where id = p_origen;
  if not found then raise exception 'No existe el presupuesto de origen'; end if;
  insert into finanzas.presupuestos (anio, nombre, descripcion, ipc_pct, incremento_pct, origen_id)
  values (p_anio, trim(p_nombre), p_descripcion, o.ipc_pct, o.incremento_pct, p_origen) returning id into v_id;
  insert into finanzas.pto_personas (presupuesto_id, codigo, nombre, clasificacion, departamento, ref_periodo, bruto_ref, ss_ref, tipo_ss_pct, ss_fija, incremento_pct, bruto_manual, meses, comentario, orden)
  select v_id, codigo, nombre, clasificacion, departamento, ref_periodo, bruto_ref, ss_ref, tipo_ss_pct, ss_fija, incremento_pct, bruto_manual, meses, comentario, orden
  from finanzas.pto_personas where presupuesto_id = p_origen;
  for g in select * from finanzas.pto_gastos where presupuesto_id = p_origen loop
    insert into finanzas.pto_gastos (presupuesto_id, grupo, cuenta, descripcion, base_anual, usar_detalle, pct, importe_manual, comentario, orden)
    values (v_id, g.grupo, g.cuenta, g.descripcion, g.base_anual, g.usar_detalle, g.pct, g.importe_manual, g.comentario, g.orden) returning id into v_g;
    insert into finanzas.pto_gastos_detalle (gasto_id, proveedor, concepto, importe_anual, nota, orden)
    select v_g, proveedor, concepto, importe_anual, nota, orden from finanzas.pto_gastos_detalle where gasto_id = g.id;
  end loop;
  return v_id;
end $$;

-- Marcar como oficial (desmarca el oficial anterior del mismo año)
create or replace function finanzas.marcar_oficial(p_id bigint, p_oficial boolean default true)
returns void language plpgsql security invoker set search_path = finanzas as $$
declare v_anio int;
begin
  if not core.puede('presupuestos','editar') then raise exception 'Sin permiso'; end if;
  select anio into v_anio from finanzas.presupuestos where id = p_id;
  if p_oficial then update finanzas.presupuestos set oficial = false where anio = v_anio and oficial and id <> p_id; end if;
  update finanzas.presupuestos set oficial = p_oficial, actualizado_en = now() where id = p_id;
end $$;

-- Fecha de última modificación del presupuesto cuando cambia cualquiera de sus líneas
create or replace function finanzas.tocar_presupuesto() returns trigger language plpgsql as $$
declare v bigint;
begin
  if tg_table_name = 'pto_gastos_detalle' then
    select presupuesto_id into v from finanzas.pto_gastos where id = coalesce(new.gasto_id, old.gasto_id);
  else v := coalesce(new.presupuesto_id, old.presupuesto_id); end if;
  update finanzas.presupuestos set actualizado_en = now() where id = v;
  return null;
end $$;
drop trigger if exists t_tocar on finanzas.pto_personas;
create trigger t_tocar after insert or update or delete on finanzas.pto_personas for each row execute function finanzas.tocar_presupuesto();
drop trigger if exists t_tocar on finanzas.pto_gastos;
create trigger t_tocar after insert or update or delete on finanzas.pto_gastos for each row execute function finanzas.tocar_presupuesto();
drop trigger if exists t_tocar on finanzas.pto_gastos_detalle;
create trigger t_tocar after insert or update or delete on finanzas.pto_gastos_detalle for each row execute function finanzas.tocar_presupuesto();

drop trigger if exists t_auditoria on finanzas.presupuestos;
create trigger t_auditoria after insert or update or delete on finanzas.presupuestos for each row execute function core.auditar();
drop trigger if exists t_auditoria on finanzas.pto_personas;
create trigger t_auditoria after insert or update or delete on finanzas.pto_personas for each row execute function core.auditar();
drop trigger if exists t_auditoria on finanzas.pto_gastos;
create trigger t_auditoria after insert or update or delete on finanzas.pto_gastos for each row execute function core.auditar();

-- ---------------- Seguridad ----------------
alter table finanzas.presupuestos       enable row level security;
alter table finanzas.pto_personas       enable row level security;
alter table finanzas.pto_gastos         enable row level security;
alter table finanzas.pto_gastos_detalle enable row level security;
grant select, insert, update, delete on finanzas.presupuestos, finanzas.pto_personas, finanzas.pto_gastos, finanzas.pto_gastos_detalle to authenticated;
grant select on finanzas.v_pto_personas, finanzas.v_pto_gastos, finanzas.v_pto_personas_totales to authenticated;
grant usage on all sequences in schema finanzas to authenticated;
grant execute on function finanzas.copiar_presupuesto(bigint,int,text,text), finanzas.marcar_oficial(bigint,boolean) to authenticated;

drop policy if exists pto_ver on finanzas.presupuestos;
create policy pto_ver on finanzas.presupuestos for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists pto_editar on finanzas.presupuestos;
create policy pto_editar on finanzas.presupuestos for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

-- Personas: detalle solo con «presupuestos» y «rrhh» (son datos salariales)
drop policy if exists ptop_ver on finanzas.pto_personas;
create policy ptop_ver on finanzas.pto_personas for select to authenticated using ((select core.puede('presupuestos') and core.puede('rrhh')));
drop policy if exists ptop_editar on finanzas.pto_personas;
create policy ptop_editar on finanzas.pto_personas for all to authenticated
  using ((select core.puede('presupuestos','editar') and core.puede('rrhh'))) with check ((select core.puede('presupuestos','editar') and core.puede('rrhh')));

drop policy if exists ptog_ver on finanzas.pto_gastos;
create policy ptog_ver on finanzas.pto_gastos for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ptog_editar on finanzas.pto_gastos;
create policy ptog_editar on finanzas.pto_gastos for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
drop policy if exists ptod_ver on finanzas.pto_gastos_detalle;
create policy ptod_ver on finanzas.pto_gastos_detalle for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists ptod_editar on finanzas.pto_gastos_detalle;
create policy ptod_editar on finanzas.pto_gastos_detalle for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));

insert into core.modulos (codigo, nombre, grupo, orden) values ('presupuestos','Presupuestos','Finanzas',70)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;
commit;

select 'finanzas.presupuestos creado' as ok;
