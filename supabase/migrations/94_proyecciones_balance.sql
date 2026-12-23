-- =====================================================================
-- APP B10 · Finanzas › Presupuestos › PROYECCIONES · hipótesis de balance por año (Fase 3)
-- Una fila por proyección y año proyectado con sus hipótesis de balance (mismas claves que finanzas.pto_balance.hip):
--   días de cobro y pago, IVA, caja mínima, coste del circulante, impuesto… (si no se escriben, las del año anterior),
--   capex_lineas (inversiones por proyecto y mes), exi_obj (existencias objetivo) y otras_lineas (otras partidas de
--   balance: variación prevista de una cuenta con su nota y su reparto por meses). Estas tres son de cada año.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.proy_balance (
  proyeccion_id  bigint not null references finanzas.proyecciones(id) on delete cascade,
  anio           int not null,
  hip            jsonb not null default '{}'::jsonb,
  actualizado_en timestamptz not null default now(),
  primary key (proyeccion_id, anio)
);
alter table finanzas.proy_balance enable row level security;
grant select, insert, update, delete on finanzas.proy_balance to authenticated;
drop policy if exists proyb_ver on finanzas.proy_balance;
create policy proyb_ver on finanzas.proy_balance for select to authenticated using ((select core.puede('presupuestos')));
drop policy if exists proyb_editar on finanzas.proy_balance;
create policy proyb_editar on finanzas.proy_balance for all to authenticated using ((select core.puede('presupuestos','editar'))) with check ((select core.puede('presupuestos','editar')));
drop trigger if exists proy_balance_tocar on finanzas.proy_balance;
create trigger proy_balance_tocar after insert or update or delete on finanzas.proy_balance for each row execute function finanzas.proy_tocar();
-- Hipótesis de balance que se guardaron como líneas «bal›…» (v0.84.0): pasan a proy_balance
insert into finanzas.proy_balance (proyeccion_id, anio, hip)
select proyeccion_id, anio,
       jsonb_object_agg(case when clave = 'bal›capex' then 'capex_lineas' else substr(clave, 5) end,
                        case when clave = 'bal›capex' then jsonb_build_array(jsonb_build_object('nota','', 'total', valor, 'mes', '{}'::jsonb)) else to_jsonb(valor) end)
from finanzas.proy_lineas where clave like 'bal›%' group by proyeccion_id, anio
on conflict (proyeccion_id, anio) do nothing;
delete from finanzas.proy_lineas where clave like 'bal›%';
commit;
notify pgrst, 'reload schema';
select 'proy_balance creada' as ok;
