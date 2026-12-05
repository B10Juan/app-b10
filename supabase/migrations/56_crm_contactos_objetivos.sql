-- =====================================================================
-- APP B10 · CRM › Maestro de clientes: contactos adicionales y objetivos de venta (v0.47.0)
--   comercial.crm_contactos : contactos del cliente además de los de AX (nombre completo, cargo, teléfono, correo, notas)
--   comercial.crm_objetivos : objetivo de facturación del cliente por año y mes, en euros netos (sin DPP ni IVA)
-- Ver: permiso «crm». Añadir, cambiar o borrar: «crm» con nivel editar. Con auditoría. Idempotente.
-- =====================================================================
begin;

create table if not exists comercial.crm_contactos (
  id              bigint generated always as identity primary key,
  cliente_cod     text not null,
  nombre          text not null,
  cargo           text,
  telefono        text,
  email           text,
  notas           text,
  creado_por      uuid default auth.uid(),
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);
create index if not exists crm_contactos_cliente_idx on comercial.crm_contactos (cliente_cod);

create table if not exists comercial.crm_objetivos (
  cliente_cod     text not null,
  anio            int  not null check (anio between 2000 and 2100),
  mes             int  not null check (mes between 1 and 12),
  importe         numeric not null,
  actualizado_por uuid default auth.uid(),
  actualizado_en  timestamptz not null default now(),
  primary key (cliente_cod, anio, mes)
);

create or replace function comercial.crm_tocar() returns trigger language plpgsql as $$
begin new.actualizado_en := now(); return new; end $$;

do $$ declare t text; begin
  foreach t in array array['crm_contactos','crm_objetivos'] loop
    execute format('drop trigger if exists t_tocar on comercial.%I', t);
    execute format('create trigger t_tocar before update on comercial.%I for each row execute function comercial.crm_tocar()', t);
    execute format('drop trigger if exists t_auditoria on comercial.%I', t);
    execute format('create trigger t_auditoria after insert or update or delete on comercial.%I for each row execute function core.auditar()', t);
    execute format('alter table comercial.%I enable row level security', t);
    execute format('grant select, insert, update, delete on comercial.%I to authenticated', t);
    execute format('drop policy if exists %I on comercial.%I', t || '_ver', t);
    execute format('create policy %I on comercial.%I for select to authenticated using ((select core.puede(''crm'')))', t || '_ver', t);
    execute format('drop policy if exists %I on comercial.%I', t || '_editar', t);
    execute format('create policy %I on comercial.%I for all to authenticated using ((select core.puede(''crm'',''editar''))) with check ((select core.puede(''crm'',''editar'')))', t || '_editar', t);
  end loop;
end $$;
grant usage on all sequences in schema comercial to authenticated;

commit;

select (select count(*) from comercial.crm_contactos) as contactos, (select count(*) from comercial.crm_objetivos) as objetivos;
