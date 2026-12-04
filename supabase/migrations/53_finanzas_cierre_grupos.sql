-- =====================================================================
-- 53 · Finanzas › Cierres: agrupación de las cuentas 629 y 631 («Grupo 629»)
--   finanzas.cierre_grupos  cuenta → grupo. En la cuenta de resultados analítica las cuentas
--   se agrupan con este nivel por encima de la cuenta contable. Se mantiene desde la app
--   (Cierres › Años y actualización de datos › Agrupación de la 629) y se aplica al momento,
--   sin volver a cargar ningún fichero.
-- Permiso: módulo «cierres» (ver) y «cierres» editar (mantener).
-- Tabla inicial facilitada por Juan el 03/12/2026; 7 cuentas más el 04/12/2026.
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create table if not exists finanzas.cierre_grupos (
  cuenta          text primary key,
  grupo           text not null,
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid default auth.uid()
);
insert into finanzas.cierre_grupos (cuenta, grupo) values
  ('629000000','Otros'),
  ('629000001','Otros'),
  ('629000002','Basuras y Residuos'),
  ('629000003','Otros'),
  ('629000004','Otros'),
  ('629000005','Normativas'),
  ('629000006','Otros'),
  ('629000007','Normativas'),
  ('629000008','Otros'),
  ('629000090','IT'),
  ('629000091','IT'),
  ('629000092','IT'),
  ('629000093','IT'),
  ('629000101','Otros'),
  ('629001000','Suministros producción'),
  ('629100001','Viajes Ventas'),
  ('629100002','Viajes Ventas'),
  ('629100003','Viajes Ventas'),
  ('629100004','Viajes Ventas'),
  ('629100005','Viajes Ventas'),
  ('629100101','Viajes Compras'),
  ('629200001','Viajes Ventas'),
  ('629200002','Viajes Ventas'),
  ('629200003','Viajes Ventas'),
  ('629200004','Viajes Ventas'),
  ('629200005','Viajes Ventas'),
  ('629200006','Viajes Ventas'),
  ('629900001','Otros'),
  ('629900002','Otros'),
  ('631000000','Tributos'),
  ('631000001','Tributos'),
  ('631000002','Tributos'),
  ('631000100','Tributos')
on conflict (cuenta) do nothing;
-- Cuentas que estaban en los ficheros y no en la tabla inicial (indicado por Juan el 04/12/2026)
insert into finanzas.cierre_grupos (cuenta, grupo) values
  ('629000009','Viajes Compras'),
  ('629100102','Viajes Compras'),
  ('629100006','Viajes Ventas'),
  ('629100007','Viajes Ventas'),
  ('629100008','Viajes Ventas'),
  ('629200007','Viajes Ventas'),
  ('629200008','Viajes Ventas')
on conflict (cuenta) do update set grupo = excluded.grupo, actualizado_en = now();

alter table finanzas.cierre_grupos enable row level security;
drop policy if exists cg_ver on finanzas.cierre_grupos;
drop policy if exists cg_editar on finanzas.cierre_grupos;
create policy cg_ver on finanzas.cierre_grupos for select to authenticated using ((select core.puede('cierres')));
create policy cg_editar on finanzas.cierre_grupos for all to authenticated using ((select core.puede('cierres','editar'))) with check ((select core.puede('cierres','editar')));
grant select, insert, update, delete on finanzas.cierre_grupos to authenticated;
commit;

select grupo, count(*) as cuentas from finanzas.cierre_grupos group by grupo order by grupo;
