-- 105 · Comercial: «Resto de grupos» (29/12/2026, petición de Juan)
-- Grupos de clientes con poco volumen, que no merece la pena presupuestar uno a uno. No es NOGRUPO (clientes sin grupo).
--  · Maestro datos › Estructura comercial: grupos_comerciales.modo admite «resto».
--  · Presupuesto de ventas: una sola línea «Resto de grupos» por delegado (pv_lineas, nivel «resto_grupos», clave = delegado).
--  · Al cambiar el nombre de un delegado, su línea y sus notas de los presupuestos en borrador lo siguen.
-- Requiere la 96 y la 97. Se puede ejecutar más de una vez.
begin;
alter table comercial.grupos_comerciales drop constraint if exists grupos_comerciales_modo_check;
alter table comercial.grupos_comerciales add constraint grupos_comerciales_modo_check check (modo in ('grupo','agentes','resto'));
alter table comercial.pv_lineas drop constraint if exists pv_lineas_nivel_check;
alter table comercial.pv_lineas add constraint pv_lineas_nivel_check check (nivel in ('grupo','agente','cliente','nuevos','resto_grupos'));

create or replace function comercial.pv_delegado_nombre() returns trigger language plpgsql security definer set search_path = comercial as $$
begin
  update comercial.pv_lineas l set clave = new.nombre where l.nivel = 'resto_grupos' and l.clave = old.nombre
    and exists (select 1 from comercial.pv_presupuestos p where p.id = l.presupuesto_id and p.estado = 'borrador');
  update comercial.pv_comentarios c set clave = new.nombre where c.nivel in ('resto_grupos','delegado') and c.clave = old.nombre
    and exists (select 1 from comercial.pv_presupuestos p where p.id = c.presupuesto_id and p.estado = 'borrador');
  return null;
end $$;
drop trigger if exists t_pv_nombre on comercial.delegados;
create trigger t_pv_nombre after update of nombre on comercial.delegados for each row when (old.nombre is distinct from new.nombre) execute function comercial.pv_delegado_nombre();
commit;
select 'resto de grupos listo' as ok;
