-- =====================================================================
-- APP B10 · Comercial › Rappels (v0.28.0)
-- Del Excel de facturación solo se toma la facturación: el rappel lo marcan las condiciones de la ficha.
-- 1) Rappel del grupo por ESCALADO de volumen (el % del escalón alcanzado se aplica a todo lo que devenga)
--    y volumen previsto del año para provisionar.
-- 2) Condiciones GENERALES de los asociados: escalado que se aplica a todos los clientes (líneas) que lleguen
--    por su facturación del año. Volumen previsto opcional por línea.
-- 3) Condiciones PARTICULARES: descuento adicional de un cliente para todos los productos o por tipología.
-- Sustituye pct_rappel (ficha) y rappel_pct / rappel_umbral (líneas), que se convierten y se eliminan.
-- Idempotente.
-- =====================================================================
begin;
alter table comercial.rappel_fichas add column if not exists escalado_grupo jsonb not null default '[]'::jsonb;  -- [{desde, pct}]
alter table comercial.rappel_fichas add column if not exists escalado_asoc  jsonb not null default '[]'::jsonb;  -- [{desde, pct}]
alter table comercial.rappel_fichas add column if not exists volumen_previsto numeric;                          -- facturación prevista del año (provisión)
alter table comercial.rappel_lineas add column if not exists volumen_previsto numeric;

-- conversión de lo que había (solo si las columnas antiguas siguen existiendo)
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema='comercial' and table_name='rappel_fichas' and column_name='pct_rappel') then
    update comercial.rappel_fichas set escalado_grupo = jsonb_build_array(jsonb_build_object('desde', 0, 'pct', pct_rappel))
     where pct_rappel is not null and escalado_grupo = '[]'::jsonb;
    -- asociados: el % común con el mínimo más bajo (si no hay mínimo, queda «desde» vacío: pendiente de definir)
    update comercial.rappel_fichas f set escalado_asoc = jsonb_build_array(jsonb_build_object('desde', x.desde, 'pct', x.pct))
      from (select ficha_id, max(rappel_pct) pct, min(rappel_umbral) desde from comercial.rappel_lineas where rappel_pct is not null group by ficha_id) x
     where x.ficha_id = f.id and f.escalado_asoc = '[]'::jsonb;
    alter table comercial.rappel_fichas drop column pct_rappel;
    alter table comercial.rappel_lineas drop column if exists rappel_pct;
    alter table comercial.rappel_lineas drop column if exists rappel_umbral;
  end if;
end $$;
update comercial.rappel_fichas set condiciones = replace(condiciones, ' % de rappel según AX (SHOPGroup Rappel).', '') where condiciones like '%según AX%';

alter table comercial.rappel_reglas drop constraint if exists rappel_reglas_campo_check;
alter table comercial.rappel_reglas add constraint rappel_reglas_campo_check check (campo in ('producto','articulo_nombre','familia','uen'));

create table if not exists comercial.rappel_particulares (
  id             bigint generated always as identity primary key,
  ficha_id       bigint not null references comercial.rappel_fichas(id) on delete cascade,
  cliente_cod    text not null,
  cliente_nombre text,
  descripcion    text,
  campo          text not null default 'todos' check (campo in ('todos','producto','articulo_nombre','familia','uen')),
  operador       text check (operador in ('igual','contiene','empieza')),
  valor          text,
  pct            numeric not null,
  orden          int not null default 0
);
create index if not exists rp_ficha_idx on comercial.rappel_particulares (ficha_id);
alter table comercial.rappel_particulares enable row level security;
grant select, insert, update, delete on comercial.rappel_particulares to authenticated;
grant usage on all sequences in schema comercial to authenticated;
drop policy if exists rap_ver on comercial.rappel_particulares;
create policy rap_ver on comercial.rappel_particulares for select to authenticated using ((select core.puede('rappels')));
drop policy if exists rap_editar on comercial.rappel_particulares;
create policy rap_editar on comercial.rappel_particulares for all to authenticated using ((select core.puede('rappels','editar'))) with check ((select core.puede('rappels','editar')));
drop trigger if exists t_auditoria on comercial.rappel_particulares;
create trigger t_auditoria after insert or update or delete on comercial.rappel_particulares for each row execute function core.auditar();

create or replace function comercial.copiar_ficha_rappel(p_ficha bigint, p_anio int)
returns bigint language plpgsql security invoker set search_path = comercial as $$
declare n bigint; l record; nl bigint;
begin
  insert into comercial.rappel_fichas (nombre, anio, campo_id, valor_id, escalado_grupo, escalado_asoc, volumen_previsto, periodicidad, condiciones, columnas, activo)
  select nombre, p_anio, campo_id, valor_id, escalado_grupo, escalado_asoc, null, periodicidad, condiciones, columnas, activo from comercial.rappel_fichas where id = p_ficha
  returning id into n;
  if n is null then raise exception 'No existe la ficha %', p_ficha; end if;
  insert into comercial.rappel_reglas (ficha_id, efecto, campo, operador, valor, nota, orden)
  select n, efecto, campo, operador, valor, nota, orden from comercial.rappel_reglas where ficha_id = p_ficha;
  insert into comercial.rappel_particulares (ficha_id, cliente_cod, cliente_nombre, descripcion, campo, operador, valor, pct, orden)
  select n, cliente_cod, cliente_nombre, descripcion, campo, operador, valor, pct, orden from comercial.rappel_particulares where ficha_id = p_ficha;
  for l in select * from comercial.rappel_lineas where ficha_id = p_ficha order by orden loop
    insert into comercial.rappel_lineas (ficha_id, nombre, orden) values (n, l.nombre, l.orden) returning id into nl;
    insert into comercial.rappel_clientes (ficha_id, linea_id, cliente_cod, cliente_nombre, marca_propia)
    select n, nl, cliente_cod, cliente_nombre, marca_propia from comercial.rappel_clientes where linea_id = l.id;
  end loop;
  return n;
end $$;
grant execute on function comercial.copiar_ficha_rappel(bigint, int) to authenticated;
commit;

select nombre, anio, escalado_grupo, escalado_asoc, volumen_previsto from comercial.rappel_fichas order by nombre, anio;
