-- =====================================================================
-- APP B10 · CRM › Tabla de clientes (v0.33.0)
-- Maestro de clientes de AX (Excel «RevisionFichaDeClientes», hoja «clientes»), se sustituye en cada carga.
-- 1) comercial.clientes: campos de AX tal cual (los marcados en negrita + bloqueado, Cod_CYC, localidad y país).
-- 2) comercial.condiciones_pago: código → descripción (tabla «Detalle de plazos» de 03/12/2026, 80 códigos;
--    editable y actualizable con Excel desde la app).
-- 3) comercial.provincias (INE) y comercial.cp_municipios (CP → municipio, INE; se carga desde la app).
-- 4) comercial.clientes_v: vista con lo calculado: municipio por CP, provincia por código, descripción del
--    plazo, móvil y contacto separados, grupo de tiendas sin «NOGRUPO».
-- 5) comercial.crm_clientes(): usa el maestro cuando existe (y deja de contar «NOGRUPO» como grupo).
-- Idempotente: se puede ejecutar más de una vez.
-- =====================================================================
begin;
create schema if not exists comercial;
grant usage on schema comercial to authenticated;

-- ---------------------------------------------------------------------
-- 1) Maestro de clientes de AX
-- ---------------------------------------------------------------------
create table if not exists comercial.clientes (
  cliente_cod      text primary key,   -- ACCOUNTNUM
  nombre           text,               -- NAME
  divisa           text,               -- CURRENCY
  limite_credito   numeric,            -- CREDITMAX
  direccion        text,               -- ADDRESS
  telefono         text,               -- PHONE
  telefono_aux     text,               -- PHONEAUX
  cp               text,               -- ZIPCODE
  comunidad        text,               -- STATE
  provincia_cod    text,               -- COUNTY
  url              text,               -- URL
  email            text,               -- EMAIL
  movil_ax         text,               -- CELLULARPHONE (tal cual: número + texto)
  calle            text,               -- STREET
  cond_entrega     text,               -- DLVTERM
  grupo_impuestos  text,               -- TAXGROUP
  nif              text,               -- VATNUM
  grupo_tiendas    text,               -- SHOPGROUPID
  cond_pago        text,               -- PAYMTERMID
  forma_pago       text,               -- PAYMMODE
  bloqueado        int,                -- BLOCKED (0 no, 1 y 2 bloqueado en AX)
  cod_cyc          text,               -- COD_CYC
  localidad        text,               -- CITY (para elegir municipio y como respaldo)
  pais             text,               -- PARTYCOUNTRY
  carga_id         bigint references core.cargas(id) on delete set null,
  cargado_en       timestamptz not null default now()
);
create index if not exists cli_grupo_idx on comercial.clientes (grupo_tiendas);
create index if not exists cli_cp_idx on comercial.clientes (cp);

-- ---------------------------------------------------------------------
-- 2) Condiciones de pago
-- ---------------------------------------------------------------------
create table if not exists comercial.condiciones_pago (
  codigo       text primary key,
  descripcion  text not null,
  actualizado_en timestamptz not null default now()
);
insert into comercial.condiciones_pago (codigo, descripcion) values
('0000000','ANTICIPADO'),('0000005','CONTADO'),('0100700','7 DIAS'),('0100800','8 DIAS'),('0101500','15 DIAS'),('0102100','21 DÍAS'),
('0103000','30  DIAS'),('0103500','35 DIAS'),('0104500','45 DIAS'),
('0106000','60 DIAS'),('0107000','70 DIAS'),('0107500','75 DIAS'),('0108500','85 DIAS'),('0109000','90 DIAS'),('0110500','105 DIAS'),
('0111000','110 DIAS'),('0112000','120 DIAS'),('0114000','140 DIAS'),('0115000','150 DIAS'),('0118000','180 DIAS'),('0121000','210 DIAS'),
('0124000','240 DIAS'),('0136000','360 DIAS'),('0200030','ADELANTADO Y 30 DIAS'),('0200045','ADELANTADO Y 45 DÍAS'),('0200060','ADELANTADO Y 60 DÍAS'),
('0201515','15/30 DÍAS'),('0203030','30/60 DÍAS'),('0203090','30/120 DÍAS'),('0206030','60/90 DÍAS'),('0208510','85/95 DIAS'),('0209030','90/120 DÍAS'),
('0209060','90/150 DIAS'),('0209090','90/180 DÍAS'),('0212030','120/150 DÍAS'),('0215030','150/180 DÍAS'),('02180180','180/360 DÍAS'),('0227030','270/300 DÍAS'),
('0303030','30/60/90 DÍAS'),('0306030','60/90/120 DÍAS'),('0309030','90/120/150 DÍAS'),('0309090','90/180/270 DIAS'),('03120120','120/240/360 DÍAS'),
('0312030','120/150/180 DÍAS'),('03150030','150/180/210'),('03180090','180/270/360 DÍAS'),('0318030','180/210/240 DÍAS'),('0336030','390/420/450 DIAS'),
('0403030','30..120 DÍAS'),('0406030','60..150 DÍAS'),('0409030','90..180 DÍAS'),('0409090','DE 90 A 360'),('0412030','120/150/180/210 DÍAS'),
('0412060','120/180/240/300 DÍAS'),('0415030','150/180/210/240 DÍAS'),('0503030','30..150 DÍAS'),('0506030','60..180 DÍAS'),('0509030','90..210 DÍAS'),
('0512030','120/150/180/210/240 DIAS'),('0518030','180..300 DÍAS'),('0524030','240..360 DÍAS'),('0603030','30..180 DÍAS'),('0606030','60..210 DÍAS'),
('0609030','90..240 DÍAS'),('0615030','150..300 DÍAS'),('0618030','180..360 DÍAS'),('0703030','30..210 DÍAS'),('0706030','60..240 DÍAS'),
('0709030','90..270 DÍAS'),('0803030','30..240 DÍAS'),('0806030','60..270 DÍAS'),('0809030','90..300 DÍAS'),('0815030','150..360 DÍAS'),
('0912030','120..360 DÍAS'),('1006030','60.. 330 DÍAS'),('1009030','90..360 DÍAS'),('1106030','60..360 DÍAS'),('1203030','30..360 DÍAS'),
('1209030','90..420 DÍAS'),('2403030','30..720 DÍAS')
on conflict (codigo) do nothing;

-- ---------------------------------------------------------------------
-- 3) Provincias (códigos INE, los mismos del Ministerio del Interior) y CP → municipio
-- ---------------------------------------------------------------------
create table if not exists comercial.provincias (codigo text primary key, nombre text not null);
insert into comercial.provincias (codigo, nombre) values
('01','Araba/Álava'),('02','Albacete'),('03','Alicante/Alacant'),('04','Almería'),('05','Ávila'),('06','Badajoz'),('07','Illes Balears'),
('08','Barcelona'),('09','Burgos'),('10','Cáceres'),('11','Cádiz'),('12','Castellón/Castelló'),('13','Ciudad Real'),('14','Córdoba'),
('15','A Coruña'),('16','Cuenca'),('17','Girona'),('18','Granada'),('19','Guadalajara'),('20','Gipuzkoa'),('21','Huelva'),('22','Huesca'),
('23','Jaén'),('24','León'),('25','Lleida'),('26','La Rioja'),('27','Lugo'),('28','Madrid'),('29','Málaga'),('30','Murcia'),('31','Navarra'),
('32','Ourense'),('33','Asturias'),('34','Palencia'),('35','Las Palmas'),('36','Pontevedra'),('37','Salamanca'),('38','Santa Cruz de Tenerife'),
('39','Cantabria'),('40','Segovia'),('41','Sevilla'),('42','Soria'),('43','Tarragona'),('44','Teruel'),('45','Toledo'),('46','Valencia/València'),
('47','Valladolid'),('48','Bizkaia'),('49','Zamora'),('50','Zaragoza'),('51','Ceuta'),('52','Melilla')
on conflict (codigo) do update set nombre = excluded.nombre;

create table if not exists comercial.cp_municipios (
  cp            text not null,
  municipio_id  text not null,   -- código INE del municipio (5 dígitos)
  municipio     text not null,
  primary key (cp, municipio_id)
);
create table if not exists comercial.cp_fuente (
  id int primary key default 1 check (id = 1),
  fuente text, periodo text, filas int, cargado_en timestamptz not null default now()
);

-- Texto normalizado para comparar localidades (sin acentos, mayúsculas, solo letras y números)
create or replace function comercial.nrm(t text) returns text language sql immutable as $$
  select regexp_replace(upper(translate(coalesce(t,''), 'áàäâéèëêíìïîóòöôúùüûñçÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑÇ', 'aaaaeeeeiiiioooouuuuncAAAAEEEEIIIIOOOOUUUUNC')), '[^A-Z0-9]', '', 'g');
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
alter table comercial.clientes enable row level security;
alter table comercial.condiciones_pago enable row level security;
alter table comercial.provincias enable row level security;
alter table comercial.cp_municipios enable row level security;
alter table comercial.cp_fuente enable row level security;
grant select, insert, update, delete on comercial.clientes, comercial.condiciones_pago, comercial.cp_municipios, comercial.cp_fuente to authenticated;
grant select on comercial.provincias to authenticated;
drop policy if exists cli_ver on comercial.clientes;
create policy cli_ver on comercial.clientes for select to authenticated using ((select core.puede('crm')));
drop policy if exists cli_editar on comercial.clientes;
create policy cli_editar on comercial.clientes for all to authenticated using ((select core.puede('crm','editar'))) with check ((select core.puede('crm','editar')));
drop policy if exists cpag_ver on comercial.condiciones_pago;
create policy cpag_ver on comercial.condiciones_pago for select to authenticated using ((select core.puede('crm')));
drop policy if exists cpag_editar on comercial.condiciones_pago;
create policy cpag_editar on comercial.condiciones_pago for all to authenticated using ((select core.puede('crm','editar'))) with check ((select core.puede('crm','editar')));
drop policy if exists prov_ver on comercial.provincias;
create policy prov_ver on comercial.provincias for select to authenticated using (true);
drop policy if exists cpm_ver on comercial.cp_municipios;
create policy cpm_ver on comercial.cp_municipios for select to authenticated using (true);
drop policy if exists cpm_admin on comercial.cp_municipios;
create policy cpm_admin on comercial.cp_municipios for all to authenticated using ((select core.es_admin())) with check ((select core.es_admin()));
drop policy if exists cpf_ver on comercial.cp_fuente;
create policy cpf_ver on comercial.cp_fuente for select to authenticated using (true);
drop policy if exists cpf_admin on comercial.cp_fuente;
create policy cpf_admin on comercial.cp_fuente for all to authenticated using ((select core.es_admin())) with check ((select core.es_admin()));

drop trigger if exists t_auditoria on comercial.condiciones_pago;
create trigger t_auditoria after insert or update or delete on comercial.condiciones_pago for each row execute function core.auditar();

drop policy if exists cargas_cli_insertar on core.cargas;
create policy cargas_cli_insertar on core.cargas for insert to authenticated with check (tipo = 'clientes_ax' and core.puede('crm','editar'));
drop policy if exists cargas_cli_ver on core.cargas;
create policy cargas_cli_ver on core.cargas for select to authenticated using (tipo = 'clientes_ax' and core.puede('crm'));

-- ---------------------------------------------------------------------
-- 4) Vista con los campos calculados
-- ---------------------------------------------------------------------
create or replace view comercial.clientes_v with (security_invoker = true) as
with b as (
  select c.*,
    -- España: país ESP/ES, o sin país y CP de 5 cifras
    (coalesce(c.pais,'') in ('ESP','ES') or (coalesce(c.pais,'') = '' and c.cp ~ '^\d{5}$')) as es_espana,
    -- móvil: primer número de teléfono (al menos 6 cifras) que aparezca en el texto
    substring(c.movil_ax from '(\+?\d[\d .()/-]{4,}\d)') as movil_num
  from comercial.clientes c
)
select b.cliente_cod, b.nombre, b.divisa, b.limite_credito, b.direccion, b.calle, b.cp,
  coalesce(m.municipio, case when b.es_espana then b.localidad end) as municipio,
  case when not b.es_espana then null
       when m.municipio is null then case when b.localidad is null then 'sin dato' when b.cp is null then 'localidad de AX (sin CP)' else 'localidad de AX (CP no encontrado)' end
       when m.n > 1 and m.coincide then 'INE (CP con varios municipios: elegido por la localidad)'
       when m.n > 1 then 'INE (CP con varios municipios: revisar)'
       else 'INE' end as municipio_origen,
  b.comunidad, b.provincia_cod,
  coalesce(p.nombre, case when b.es_espana and b.cp ~ '^\d{5}$' then p2.nombre end) as provincia,
  case when p.nombre is not null then 'código de provincia' when b.es_espana and p2.nombre is not null then 'prefijo del CP' end as provincia_origen,
  (p.nombre is not null and b.es_espana and b.cp ~ '^\d{5}$' and left(b.cp,2) <> b.provincia_cod) as provincia_distinta_cp,
  b.telefono, b.telefono_aux, b.email, b.url,
  case when length(regexp_replace(coalesce(b.movil_num,''), '\D', '', 'g')) >= 6 then btrim(b.movil_num) end as movil,
  nullif(btrim(regexp_replace(
    case when length(regexp_replace(coalesce(b.movil_num,''), '\D', '', 'g')) >= 6 then replace(b.movil_ax, b.movil_num, ' ') else b.movil_ax end,
    '^[\s,.;:/-]+|[\s,.;:/-]+$', '', 'g')), '') as contacto,
  b.movil_ax,
  b.cond_entrega, b.grupo_impuestos, b.nif,
  nullif(nullif(b.grupo_tiendas, ''), 'NOGRUPO') as grupo, b.grupo_tiendas,
  b.cond_pago, cp2.descripcion as cond_pago_desc, b.forma_pago,
  b.bloqueado, b.cod_cyc, b.localidad, b.pais, b.es_espana, b.cargado_en
from b
left join comercial.provincias p on p.codigo = b.provincia_cod
left join comercial.provincias p2 on p2.codigo = left(b.cp, 2)
left join comercial.condiciones_pago cp2 on cp2.codigo = b.cond_pago
left join lateral (
  select x.municipio, count(*) over () as n,
         (comercial.nrm(b.localidad) <> '' and exists (
            select 1 from unnest(string_to_array(x.municipio, '/')) v
            where comercial.nrm(v) = comercial.nrm(b.localidad)
               or comercial.nrm(b.localidad) like '%' || comercial.nrm(v) || '%'
               or comercial.nrm(v) like '%' || comercial.nrm(b.localidad) || '%')) as coincide
  from comercial.cp_municipios x
  where b.es_espana and x.cp = b.cp
  order by 3 desc, x.municipio_id
  limit 1
) m on true;
grant select on comercial.clientes_v to authenticated;

-- ---------------------------------------------------------------------
-- 5) Lista de clientes del CRM: el maestro manda; facturas, pedidos y cobros completan.
--    «NOGRUPO» no es un grupo.
-- ---------------------------------------------------------------------
create or replace function comercial.crm_clientes()
returns table (cliente_cod text, nombre text, nif text, grupo text, provincia text, agente text, ultima_factura date)
language sql stable security definer set search_path = comercial, ax, tesoreria, core as $$
  with mx as (
    select v.cliente_cod, v.nombre, v.nif, v.grupo, v.provincia from comercial.clientes_v v),
  f as (
    select distinct on (x.cliente_cod) x.cliente_cod, x.cliente as nombre, x.nif, x.shopgroup as grupo, x.provincia, x.agente, x.fecha
    from ax.facturas_venta_lineas x where coalesce(x.cliente_cod,'') <> ''
    order by x.cliente_cod, x.fecha desc, x.id desc),
  p as (
    select distinct on (x.cliente_id) x.cliente_id as cliente_cod, x.cliente_nombre as nombre, x.tipo_cliente as grupo, x.provincia_cliente as provincia
    from ax.pedidos_venta_diario x where coalesce(x.cliente_id,'') <> ''
    order by x.cliente_id, x.fecha desc, x.id desc),
  t as (
    select distinct on (x.cliente_cod) x.cliente_cod, x.cliente as nombre
    from tesoreria.facturas_clientes x where coalesce(x.cliente_cod,'') <> ''
    order by x.cliente_cod, x.fecha_factura desc nulls last),
  c as (select mx.cliente_cod from mx union select f.cliente_cod from f union select p.cliente_cod from p union select t.cliente_cod from t)
  select c.cliente_cod,
         coalesce(nullif(mx.nombre,''), nullif(f.nombre,''), nullif(p.nombre,''), t.nombre),
         coalesce(nullif(mx.nif,''), nullif(f.nif,'')),
         case when mx.cliente_cod is not null then mx.grupo
              else nullif(nullif(coalesce(nullif(f.grupo,''), nullif(p.grupo,'')), ''), 'NOGRUPO') end,
         coalesce(nullif(mx.provincia,''), nullif(f.provincia,''), nullif(p.provincia,'')), nullif(f.agente,''), f.fecha
  from c left join mx on mx.cliente_cod = c.cliente_cod left join f on f.cliente_cod = c.cliente_cod
         left join p on p.cliente_cod = c.cliente_cod left join t on t.cliente_cod = c.cliente_cod
  where core.puede('crm');
$$;
revoke all on function comercial.crm_clientes() from public, anon;
grant execute on function comercial.crm_clientes() to authenticated;

commit;

select (select count(*) from comercial.condiciones_pago) as plazos, (select count(*) from comercial.provincias) as provincias,
       (select count(*) from comercial.clientes) as clientes, (select count(*) from comercial.cp_municipios) as cp;
