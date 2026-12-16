-- =====================================================================
-- APP B10 · Comercial › Maestro datos › Zonas comerciales (v0.64.0)
-- 1) comercial.zonas_provincias: una fila por país + código de provincia de AX (DELIVERYCOUNTRYREGIONID +
--    DELIVERYCOUNTY de los pedidos), con el nombre oficial de la provincia o departamento y la «Zona comercial»
--    que agrupa provincias (la rellena el equipo comercial desde la app). Precargadas España (52 provincias, INE)
--    y Francia (101 departamentos, INSEE, con Córcega en 2A/2B y ultramar en 971-976). Nombres y zonas editables.
-- 2) Filtro «Zona comercial» en Análisis de la demanda, por la provincia de ENTREGA del pedido:
--    comercial._where se renombra a comercial._where_sin_zona (se conserva tal cual está hoy en la base de datos,
--    con todos sus filtros) y la nueva comercial._where añade la zona. Así todas las funciones de la demanda
--    que ya usan _where (inicio, estado de clientes, serie, cartera…) filtran por zona sin tocarlas.
-- 3) comercial.demanda_opciones_zona(p): valores del desplegable «Zona comercial» con su importe (en cascada).
-- 4) comercial.zonas_uso(): ventas de los últimos 12 meses por país y código de provincia de AX, para la
--    pantalla del maestro (incluye los códigos que usan los pedidos y aún no están en el maestro).
-- Permisos: módulo «maestro_comercial» (ver/editar). Quien ve la demanda o el CRM puede leer el maestro.
-- Idempotente: se puede ejecutar más de una vez (no pisa las zonas ni los nombres ya editados).
-- =====================================================================
begin;
create schema if not exists comercial;
grant usage on schema comercial to authenticated;

insert into core.modulos (codigo, nombre, grupo, orden) values ('maestro_comercial','Maestro datos','Comercial',51)
on conflict (codigo) do update set nombre = excluded.nombre, grupo = excluded.grupo;

-- ---------------------------------------------------------------------
-- 1) Maestro de zonas comerciales por provincia
-- ---------------------------------------------------------------------
create table if not exists comercial.zonas_provincias (
  pais_cod         text not null,      -- código de país de AX (DELIVERYCOUNTRYREGIONID): ESP, FR…
  pais             text not null,      -- nombre del país
  provincia_cod    text not null,      -- código de provincia / departamento de AX (DELIVERYCOUNTY): 46, 13, 2A…
  provincia        text not null,      -- nombre oficial (editable)
  zona_comercial   text,               -- agrupación comercial (vacía = sin zona)
  actualizado_en   timestamptz not null default now(),
  actualizado_por  uuid default auth.uid(),
  primary key (pais_cod, provincia_cod),
  constraint zp_zona_no_vacia check (zona_comercial is null or btrim(zona_comercial) <> '')
);
create index if not exists zp_zona_idx on comercial.zonas_provincias (zona_comercial);

alter table comercial.zonas_provincias enable row level security;
grant select, insert, update, delete on comercial.zonas_provincias to authenticated;
drop policy if exists zp_ver on comercial.zonas_provincias;
create policy zp_ver on comercial.zonas_provincias for select to authenticated
  using ((select core.puede('maestro_comercial')) or (select core.puede('demanda')) or (select core.puede('crm')));
drop policy if exists zp_editar on comercial.zonas_provincias;
create policy zp_editar on comercial.zonas_provincias for all to authenticated
  using ((select core.puede('maestro_comercial','editar'))) with check ((select core.puede('maestro_comercial','editar')));

drop trigger if exists t_actualizado on comercial.zonas_provincias;
create trigger t_actualizado before update on comercial.zonas_provincias for each row execute function core.set_actualizado();
drop trigger if exists t_auditoria on comercial.zonas_provincias;
create trigger t_auditoria after insert or update or delete on comercial.zonas_provincias for each row execute function core.auditar();

-- España: códigos y nombres del INE (tabla comercial.provincias, migración 50). AX usa los mismos códigos.
insert into comercial.zonas_provincias (pais_cod, pais, provincia_cod, provincia)
select 'ESP', 'España', codigo, nombre from comercial.provincias
on conflict (pais_cod, provincia_cod) do nothing;

-- Francia: departamentos con su nombre oficial (INSEE). En AX el país es «FR».
insert into comercial.zonas_provincias (pais_cod, pais, provincia_cod, provincia) values
('FR','Francia','01','Ain'),('FR','Francia','02','Aisne'),('FR','Francia','03','Allier'),('FR','Francia','04','Alpes-de-Haute-Provence'),
('FR','Francia','05','Hautes-Alpes'),('FR','Francia','06','Alpes-Maritimes'),('FR','Francia','07','Ardèche'),('FR','Francia','08','Ardennes'),
('FR','Francia','09','Ariège'),('FR','Francia','10','Aube'),('FR','Francia','11','Aude'),('FR','Francia','12','Aveyron'),
('FR','Francia','13','Bouches-du-Rhône'),('FR','Francia','14','Calvados'),('FR','Francia','15','Cantal'),('FR','Francia','16','Charente'),
('FR','Francia','17','Charente-Maritime'),('FR','Francia','18','Cher'),('FR','Francia','19','Corrèze'),('FR','Francia','2A','Corse-du-Sud'),
('FR','Francia','2B','Haute-Corse'),('FR','Francia','21','Côte-d''Or'),('FR','Francia','22','Côtes-d''Armor'),('FR','Francia','23','Creuse'),
('FR','Francia','24','Dordogne'),('FR','Francia','25','Doubs'),('FR','Francia','26','Drôme'),('FR','Francia','27','Eure'),
('FR','Francia','28','Eure-et-Loir'),('FR','Francia','29','Finistère'),('FR','Francia','30','Gard'),('FR','Francia','31','Haute-Garonne'),
('FR','Francia','32','Gers'),('FR','Francia','33','Gironde'),('FR','Francia','34','Hérault'),('FR','Francia','35','Ille-et-Vilaine'),
('FR','Francia','36','Indre'),('FR','Francia','37','Indre-et-Loire'),('FR','Francia','38','Isère'),('FR','Francia','39','Jura'),
('FR','Francia','40','Landes'),('FR','Francia','41','Loir-et-Cher'),('FR','Francia','42','Loire'),('FR','Francia','43','Haute-Loire'),
('FR','Francia','44','Loire-Atlantique'),('FR','Francia','45','Loiret'),('FR','Francia','46','Lot'),('FR','Francia','47','Lot-et-Garonne'),
('FR','Francia','48','Lozère'),('FR','Francia','49','Maine-et-Loire'),('FR','Francia','50','Manche'),('FR','Francia','51','Marne'),
('FR','Francia','52','Haute-Marne'),('FR','Francia','53','Mayenne'),('FR','Francia','54','Meurthe-et-Moselle'),('FR','Francia','55','Meuse'),
('FR','Francia','56','Morbihan'),('FR','Francia','57','Moselle'),('FR','Francia','58','Nièvre'),('FR','Francia','59','Nord'),
('FR','Francia','60','Oise'),('FR','Francia','61','Orne'),('FR','Francia','62','Pas-de-Calais'),('FR','Francia','63','Puy-de-Dôme'),
('FR','Francia','64','Pyrénées-Atlantiques'),('FR','Francia','65','Hautes-Pyrénées'),('FR','Francia','66','Pyrénées-Orientales'),('FR','Francia','67','Bas-Rhin'),
('FR','Francia','68','Haut-Rhin'),('FR','Francia','69','Rhône'),('FR','Francia','70','Haute-Saône'),('FR','Francia','71','Saône-et-Loire'),
('FR','Francia','72','Sarthe'),('FR','Francia','73','Savoie'),('FR','Francia','74','Haute-Savoie'),('FR','Francia','75','Paris'),
('FR','Francia','76','Seine-Maritime'),('FR','Francia','77','Seine-et-Marne'),('FR','Francia','78','Yvelines'),('FR','Francia','79','Deux-Sèvres'),
('FR','Francia','80','Somme'),('FR','Francia','81','Tarn'),('FR','Francia','82','Tarn-et-Garonne'),('FR','Francia','83','Var'),
('FR','Francia','84','Vaucluse'),('FR','Francia','85','Vendée'),('FR','Francia','86','Vienne'),('FR','Francia','87','Haute-Vienne'),
('FR','Francia','88','Vosges'),('FR','Francia','89','Yonne'),('FR','Francia','90','Territoire de Belfort'),('FR','Francia','91','Essonne'),
('FR','Francia','92','Hauts-de-Seine'),('FR','Francia','93','Seine-Saint-Denis'),('FR','Francia','94','Val-de-Marne'),('FR','Francia','95','Val-d''Oise'),
('FR','Francia','971','Guadeloupe'),('FR','Francia','972','Martinique'),('FR','Francia','973','Guyane'),('FR','Francia','974','La Réunion'),
('FR','Francia','976','Mayotte')
on conflict (pais_cod, provincia_cod) do nothing;

-- ---------------------------------------------------------------------
-- 2) Filtro «zona_comercial» en todas las consultas de la demanda
--    La _where actual se conserva con otro nombre (solo la primera vez) y la nueva le añade la zona.
--    La zona se busca por la provincia de entrega del pedido (pais_envio_cod + provincia_envio_cod).
--    '' en el filtro = pedidos sin zona (país o provincia que no está en el maestro, o sin zona asignada).
-- ---------------------------------------------------------------------
do $$ begin
  if to_regprocedure('comercial._where_sin_zona(jsonb)') is null then
    alter function comercial._where(jsonb) rename to _where_sin_zona;
  end if;
end $$;

create or replace function comercial._where(p jsonb) returns text language plpgsql stable as $$
declare w text := comercial._where_sin_zona(p - 'zona_comercial'); z text[];
begin
  if jsonb_typeof(p->'zona_comercial') = 'array' and jsonb_array_length(p->'zona_comercial') > 0 then
    select array_agg(x) into z from jsonb_array_elements_text(p->'zona_comercial') x;
    w := w || format(' and coalesce((select zp.zona_comercial from comercial.zonas_provincias zp'
                  || ' where zp.pais_cod = pais_envio_cod and zp.provincia_cod = provincia_envio_cod), %L) = any(%L::text[])', '', z);
  end if;
  return w;
end $$;
grant execute on function comercial._where(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 3) Opciones del desplegable «Zona comercial» (con el resto de filtros aplicados, sin el propio)
-- ---------------------------------------------------------------------
create or replace function comercial.demanda_opciones_zona(p jsonb)
returns table (clave text, nombre text, importe numeric) language plpgsql stable security invoker as $$
begin
  return query execute format(
    'select coalesce(zp.zona_comercial, %L), zp.zona_comercial, round(sum(d.importe), 2)
       from (select pais_envio_cod, provincia_envio_cod, importe from ax.pedidos_venta_diario where %s) d
       left join comercial.zonas_provincias zp on zp.pais_cod = d.pais_envio_cod and zp.provincia_cod = d.provincia_envio_cod
      group by 1, 2 order by 3 desc nulls last',
    '', comercial._where(coalesce(p, '{}'::jsonb) - 'zona_comercial'));
end $$;
grant execute on function comercial.demanda_opciones_zona(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 4) Uso de cada código en los pedidos de los últimos 12 meses (hasta el último pedido cargado)
--    Solo totales por país y provincia: se puede ver con el permiso del maestro aunque no se tenga el de la demanda.
-- ---------------------------------------------------------------------
create or replace function comercial.zonas_uso()
returns table (pais_cod text, provincia_cod text, provincia_ax text, importe numeric, lineas bigint, desde date, hasta date)
language plpgsql stable security definer set search_path = comercial, ax, public as $$
declare h date;
begin
  if not (core.puede('maestro_comercial') or core.puede('demanda')) then raise exception 'Sin permiso'; end if;
  select max(fecha_dia) into h from ax.pedidos_venta_diario;
  return query
    select coalesce(d.pais_envio_cod, ''), coalesce(d.provincia_envio_cod, ''), max(d.provincia_envio),
           round(sum(d.importe), 2), count(*), (h - 364), h
      from ax.pedidos_venta_diario d
     where d.fecha_dia > h - 365
     group by 1, 2;
end $$;
revoke all on function comercial.zonas_uso() from public;
grant execute on function comercial.zonas_uso() to authenticated;

commit;

-- Comprobación
select pais, count(*) as provincias, count(zona_comercial) as con_zona from comercial.zonas_provincias group by 1 order by 1;
