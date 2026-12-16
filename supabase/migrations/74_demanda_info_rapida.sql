-- 74 · Análisis de la demanda: arranque rápido (16/12/2026)
-- comercial.demanda_info (años cargados y primer/último día) recorría todas las líneas de pedido cada vez que se abría
-- el módulo. Ahora: años, líneas e importes de la tabla resumen comercial.demanda_mes (migraciones 71/73) y el primer y
-- último día de cada año por el índice de fecha (sin leer la tabla). Si el resumen está vacío, se calcula como antes.
begin;
create index if not exists pvd_fecha_dia_solo_idx on ax.pedidos_venta_diario (fecha_dia);

create or replace function comercial.demanda_info()
returns table (anio int, desde date, hasta date, lineas bigint, importe numeric)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
begin
  if not core.puede('demanda') then raise exception 'Sin permiso'; end if;
  if exists (select 1 from comercial.demanda_mes limit 1) then
    return query
    select r.anio,
           (select min(p.fecha_dia) from ax.pedidos_venta_diario p where p.fecha_dia >= make_date(r.anio, 1, 1) and p.fecha_dia < make_date(r.anio + 1, 1, 1)),
           (select max(p.fecha_dia) from ax.pedidos_venta_diario p where p.fecha_dia >= make_date(r.anio, 1, 1) and p.fecha_dia < make_date(r.anio + 1, 1, 1)),
           r.lin, r.imp
    from (select d.anio, sum(d.lineas)::bigint lin, round(sum(d.importe), 2) imp from comercial.demanda_mes d group by 1) r
    order by 1;
  else
    return query
    select p.anio, min(p.fecha_dia), max(p.fecha_dia), count(*), round(sum(p.importe), 2) from ax.pedidos_venta_diario p group by 1 order by 1;
  end if;
end $$;
grant execute on function comercial.demanda_info() to authenticated;
commit;
