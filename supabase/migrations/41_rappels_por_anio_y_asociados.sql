-- =====================================================================
-- APP B10 · Comercial › Rappels (v0.27.0)
-- 1) Las condiciones se guardan por AÑO: una ficha por grupo o cliente y año (Ibergroup pasa a 2026).
--    copiar_ficha_rappel(ficha, año) crea las de otro año copiando reglas, líneas y clientes.
-- 2) Rappel por asociado: cada línea del informe puede tener su % y un mínimo de venta anual
--    (se mira con lo que computa; el % se aplica a lo que devenga).
-- 3) Ficha de GAMMA 2025 (Excel «2025 Consumo anual»): 7 % del grupo sobre la venta sin Quo;
--    3 % a 7 asociados (mínimo pendiente de definir); Quo computa pero no devenga.
-- Idempotente.
-- =====================================================================
begin;
alter table comercial.rappel_fichas add column if not exists anio int;
update comercial.rappel_fichas set anio = 2026 where anio is null;
alter table comercial.rappel_fichas alter column anio set not null;
alter table comercial.rappel_fichas drop constraint if exists rappel_fichas_nombre_key;
alter table comercial.rappel_fichas drop constraint if exists rappel_fichas_nombre_anio_key;
alter table comercial.rappel_fichas add constraint rappel_fichas_nombre_anio_key unique (nombre, anio);

alter table comercial.rappel_lineas add column if not exists rappel_pct numeric;     -- % de rappel del asociado (vacío = sin rappel)
alter table comercial.rappel_lineas add column if not exists rappel_umbral numeric;  -- mínimo de venta anual (vacío = sin mínimo)

-- Copia de condiciones a otro año (con los permisos de quien la ejecuta: hace falta «Edición» en rappels)
create or replace function comercial.copiar_ficha_rappel(p_ficha bigint, p_anio int)
returns bigint language plpgsql security invoker set search_path = comercial as $$
declare n bigint; l record; nl bigint;
begin
  insert into comercial.rappel_fichas (nombre, anio, campo_id, valor_id, pct_rappel, periodicidad, condiciones, columnas, activo)
  select nombre, p_anio, campo_id, valor_id, pct_rappel, periodicidad, condiciones, columnas, activo from comercial.rappel_fichas where id = p_ficha
  returning id into n;
  if n is null then raise exception 'No existe la ficha %', p_ficha; end if;
  insert into comercial.rappel_reglas (ficha_id, efecto, campo, operador, valor, nota, orden)
  select n, efecto, campo, operador, valor, nota, orden from comercial.rappel_reglas where ficha_id = p_ficha;
  for l in select * from comercial.rappel_lineas where ficha_id = p_ficha order by orden loop
    insert into comercial.rappel_lineas (ficha_id, nombre, orden, rappel_pct, rappel_umbral) values (n, l.nombre, l.orden, l.rappel_pct, l.rappel_umbral) returning id into nl;
    insert into comercial.rappel_clientes (ficha_id, linea_id, cliente_cod, cliente_nombre, marca_propia)
    select n, nl, cliente_cod, cliente_nombre, marca_propia from comercial.rappel_clientes where linea_id = l.id;
  end loop;
  return n;
end $$;
grant execute on function comercial.copiar_ficha_rappel(bigint, int) to authenticated;

-- Ficha de GAMMA 2025
do $$
declare f bigint; l bigint; r record; i int := 0;
begin
  if exists (select 1 from comercial.rappel_fichas where nombre = 'Gamma' and anio = 2025) then return; end if;
  insert into comercial.rappel_fichas (nombre, anio, campo_id, valor_id, pct_rappel, periodicidad, condiciones, columnas)
  values ('Gamma', 2025, 'shopgroup', 'GAMMA', 7, 'Anual',
    'Rappel del grupo: 7 % sobre la venta de productos que no son Quo de todo el grupo. Rappel de asociados: 3 % sobre su venta sin Quo a los asociados con rappel que llegan al mínimo de venta del año (el mínimo se mira con toda su facturación, Quo incluido). Quo (plato y desagüe) computa en el volumen de negocio pero no devenga. Según el Excel «2025 Consumo anual».',
    '[{"titulo":"SIN QUO","base":"devenga"},{"titulo":"QUO","base":"no_devenga"},{"titulo":"TOTAL IMPORTE","base":"computa"},{"titulo":"RAPPEL ASOCIADO","base":"rappel_linea"},{"titulo":"RAPPEL GRUPO","base":"rappel_grupo"}]'::jsonb)
  returning id into f;
  insert into comercial.rappel_reglas (ficha_id, efecto, campo, operador, valor, nota, orden) values
    (f, 'no_devenga', 'articulo_nombre', 'contiene', 'QUO', 'Quo: plato y desagüe', 1);
  for r in select * from (values
    ('04046', 'COMERCIAL VERA CERAMICA Y BAÑO SL', 3),
    ('07056', 'SANTANDREU SUREDA S.L.', 3),
    ('39025', 'CASTROGRES SL', 3),
    ('46547', 'CIAGAN ESPACIOS SL', 3),
    ('08601', 'FERNANDEZ MONTAÑO, S.L.', 3),
    ('17046', 'DOMENJO, S.A.', 3),
    ('07064', 'SA TEULERA MAGATZEM DE CONSTRUCCION, S.L.', 3),
    ('36066', 'GARCI  VENTA, S.L.', null),
    ('08122', 'SUCONSPA, S.A.', null),
    ('46463', 'COMERCIAL DE TECHOS CALABUIG SL', null),
    ('46322', 'RAMON GIMENO SL', null),
    ('15090', 'BOIRO TENDA SL', null),
    ('43060', 'JORDI RULL S.A', null),
    ('11047', 'ANTONIO CANTALEJO S.A', null),
    ('08638', 'COMERCIAL FRANCISCO BUENAVENTURA', null),
    ('45050', 'PEDRO BARBERO S.L.', null),
    ('18015', 'CARBONELL, S.L.', null),
    ('11105', 'AZULEJOS HNOS GARCIA 2014 SL', null),
    ('41040', 'POZO COCINA Y BAÑO S.L.', null),
    ('30107', 'HNOS. SANCHEZ FERNANDEZ, S.L.', null),
    ('15082', 'GERMAN IGLESIAS SL', null),
    ('06102', 'LARA MATERIALES DE CONSTRUCCION S.L.', null),
    ('11138', 'DEMAT MATERIALES Y APLICACIONES PARA LA CONSTRUCCION SL', null),
    ('03196', 'MATERIAL DE CONST EL MUNDO,S.L.', null),
    ('36067', 'LUIS HERNANDEZ ALVAREZ, S.L', null),
    ('49018', 'HERMANOS GALENDE LLAMAS SL', null),
    ('36078', 'ALMACENES MARIÑA, S.L.', null),
    ('46553', 'CONRADO CHASAN E HIJOS SL', null),
    ('08165', 'MATERIALS 1978 SL', null),
    ('12308', 'MAT CONST TENDENZZIA SL', null),
    ('41050', 'REYES SUERO, S.L.', null),
    ('05020', 'MARGOM SA', null),
    ('43053', 'JOAN COLL OLIVE S.L', null),
    ('22031', 'ANTONIO ESPAÑOL ARAGUAS', null),
    ('50070', 'ESPINOSA AZULEJOS Y MATERIAL SLU', null),
    ('25045', 'J. FARRE S.A.', null),
    ('17050', 'ENRIC FERRER I FILL, S.A.', null),
    ('11060', 'MAT. CONST. P. BERMUDEZ, S.L.', null),
    ('39053', 'HERMANOS BORBOLLA S.L.', null),
    ('11086', 'CERAMICA LA BALLENA S.L.', null),
    ('23010', 'COMERCIAL PUENTE ROMANO, S.L.', null),
    ('46309', 'GARCIA TORRÓ 2013, S.L.', null),
    ('10013', 'AZULEJOS ROMU, S.A.', null),
    ('03096', 'TRESJIV, S.L.', null),
    ('46354', 'FABRICH & ROYO S.L.', null),
    ('41043', 'FONT Y AZUL. RODRIGUEZ, S.L.', null),
    ('38030', 'CERAMICAS MIGUEL GOMEZ', null),
    ('36065', 'MAT. DE CONST. OTERO, S.L.', null),
    ('29025', 'ANAZUL,SL.', null),
    ('50618', 'ROYO MOLINA S.L.', null),
    ('50637', 'PORROCHE MAT. DE CONSTRUCCION,S.L.', null),
    ('11088', 'ISABEL MARIA CASTELLANO LOPEZ', null),
    ('28320', 'CERAMICOS BRIHUEGA,S.L.', null),
    ('08843', 'CERAMIQUES VILADECANS SL', null),
    ('46300', 'DANIEL GARCIA SL', null),
    ('18034', 'MAT. DE CONST. TOBAL, S.L.', null),
    ('46308', 'SORIA DE GAMMA', null),
    ('23103', 'MATERIALES LUISA SL', null),
    ('13087', 'OLMEDO MATERIALES SLU', null),
    ('29151', 'MAT DE CONSTR HNOS MANCERA SL', null),
    ('34017', 'LUIS MUÑOZ HIERRO,S.L.', null),
    ('44004', 'MARTI MARTI, S.L.', null),
    ('46007', 'AZULEJOS CHACON S.L.', null),
    ('28572', 'COMERCIAL BONILLA SA', null),
    ('11113', 'GIBRALCER SL', null),
    ('07074', 'TRANSARBONA S.L.', null),
    ('22036', 'MOYDE MAT. DE CONSTR. , S.L.', null),
    ('45049', 'TOLEGRES TOLEDO S.L.', null),
    ('17044', 'GOTARRA, S.L.', null),
    ('25033', 'MAT. CONS. JORDI VILAR, S.L.', null),
    ('36041', 'OGANDO DURAN', null),
    ('07053', 'PREFABRICADOS MERCADAL, S.L.U.', null),
    ('28568', 'SANEAMIENTOS AZARA S.A.', null),
    ('08548', 'VILAGUT PREFABRICATS, S.L.', null),
    ('06038', 'AMALIO MATERIALES DE CONS S.L', null),
    ('08406', 'FERRET CASULLERAS S.A', null),
    ('41100', 'MAT  DE CONSTRUCCIÓN HERMAGAR SL', null),
    ('41192', 'MEDINA TORRES S.L.', null),
    ('08284', 'J. RIERA MAGATZEM, S.L.', null),
    ('48068', 'ALMACENES LIRA S.L', null),
    ('08185', 'DAREBANY S.L.', null),
    ('15063', 'TRANSP. Y EXCAVAC. M. RAMIL,SL', null),
    ('21034', 'PROVEEDORA DE LA COSTA, S.L. (ABREU)', null),
    ('41054', 'ALEJAND. PEREZ GARRIDO- NOVACER', null),
    ('27022', 'ENRIQUE LOPEZ E HIJOS S.L.', null),
    ('17062', 'CERAMIQUES ENRIC', null),
    ('25041', 'MAT CONST I REFORMA SLU (CERVOS)', null),
    ('15021', 'ALMACENES ARJOMIL S.L.', null),
    ('41274', 'HERREREÑA DE CERAMICA Y BAÑOS SL', null),
    ('08557', 'MAT. CONS. CASAS, S.C.P.', null),
    ('10023', 'COEXMAT S.L.', null),
    ('41256', 'MATERIALES CONST. PAEZ S.L.', null),
    ('14044', 'JUCRIMAR, S.L.', null),
    ('10027', 'MAT.VALLE DEL JERTE.CANARIO S.L', null),
    ('15075', 'ALMACENES BUYO C.B.', null),
    ('10022', 'ALMACENES VAZ ESTEVEZ, S.L.', null),
    ('08117', 'MAT.  PER A LA CONST. E. ROCA S.L', null),
    ('41053', 'MAT. CONST JAVIER Y CIA S.C.A.', null),
    ('49023', 'ALMACENES LOBO SL  ( 1878)', null),
    ('51026', 'BRICO MATER LDA', null),
    ('46488', 'MERKAMAT SUMINISTROS Y AZULEJOS S.L.', null),
    ('09031', 'MAT.DE CONST.ANTONIO CUELLAR', null),
    ('27018', 'FERROS ALONSO, S.L.', null),
    ('39051', 'HERMANOS BORBOLLA  SA', null),
    ('06067', 'ROSA GOMEZ LARA', null)
  ) as v(cod, nombre, pct)
  loop
    i := i + 1;
    insert into comercial.rappel_lineas (ficha_id, nombre, orden, rappel_pct) values (f, r.nombre, i, r.pct) returning id into l;
    insert into comercial.rappel_clientes (ficha_id, linea_id, cliente_cod, cliente_nombre) values (f, l, r.cod, r.nombre);
  end loop;
end $$;
commit;

select nombre, anio, (select count(*) from comercial.rappel_lineas l where l.ficha_id = f.id) lineas,
       (select count(*) from comercial.rappel_lineas l where l.ficha_id = f.id and l.rappel_pct is not null) con_rappel
from comercial.rappel_fichas f order by nombre, anio;
