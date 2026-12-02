// APP B10 · Finanzas › Cierres mensuales: balance y cuenta de pérdidas y ganancias según el Plan General de Contabilidad
// (RD 1514/2007, modelo normal de cuentas anuales), a partir del NÚMERO de cuenta y, donde el PGC lo pide, del signo del saldo.
// No usa las agrupaciones del Excel (TABLA ESTRUCTURAS). Equivalencias cuenta → partida según la relación del PGC y las
// equivalencias del modelo 200 de la AEAT (Manual de Sociedades 2025, páginas 3 a 8).
// Sin dependencias del navegador: se puede probar en Node.
//
// Criterios propios (se explican en la pantalla):
//  - Tesorería (57) con saldo acreedor (descubierto) → C.III.2 Deudas con entidades de crédito.
//  - Cuentas de doble saldo, por el saldo NETO del grupo (todas sus subcuentas juntas):
//      personal 460 + 465 + 466: deudor → B.III.4 Personal, acreedor → C.V.4 Personal (remuneraciones pendientes de pago);
//      551, 5525 y 555 (partidas pendientes de aplicación): deudor → B.V.5, acreedor → C.III.5; 5523/5524: deudor → B.IV.5, acreedor → C.IV.
//  - 473 (retenciones y pagos a cuenta del impuesto) → B.III.5 Activos por impuesto corriente.
//  - En los cierres intermedios, el saldo de la 129 (resultado del año anterior aún sin aplicar) va en A-1.V.3; el
//    resultado del periodo (cuentas 6 y 7) en A-1.VII. En la columna de 31 de diciembre del año anterior, la 129 es A-1.VII.

// ---------------------------------------------------------------------------------------------
// BALANCE: partidas (id, nivel, etiqueta). Nivel 0 = masa (ACTIVO / PN Y PASIVO), 1 = A) B) C), 2 = I. II., 3 = 1. 2.
// ---------------------------------------------------------------------------------------------
export const BAL = [
  ["ACT", 0, "ACTIVO"],
  ["A", 1, "A) ACTIVO NO CORRIENTE"],
  ["A.I", 2, "I. Inmovilizado intangible"],
  ["A.I.1", 3, "1. Desarrollo"], ["A.I.2", 3, "2. Concesiones"], ["A.I.3", 3, "3. Patentes, licencias, marcas y similares"],
  ["A.I.4", 3, "4. Fondo de comercio"], ["A.I.5", 3, "5. Aplicaciones informáticas"], ["A.I.6", 3, "6. Investigación"],
  ["A.I.7", 3, "7. Propiedad intelectual"], ["A.I.8", 3, "8. Derechos de emisión de gases de efecto invernadero"], ["A.I.9", 3, "9. Otro inmovilizado intangible"],
  ["A.II", 2, "II. Inmovilizado material"],
  ["A.II.1", 3, "1. Terrenos y construcciones"], ["A.II.2", 3, "2. Instalaciones técnicas y otro inmovilizado material"], ["A.II.3", 3, "3. Inmovilizado en curso y anticipos"],
  ["A.III", 2, "III. Inversiones inmobiliarias"],
  ["A.III.1", 3, "1. Terrenos"], ["A.III.2", 3, "2. Construcciones"],
  ["A.IV", 2, "IV. Inversiones en empresas del grupo y asociadas a largo plazo"],
  ["A.IV.1", 3, "1. Instrumentos de patrimonio"], ["A.IV.2", 3, "2. Créditos a empresas"], ["A.IV.3", 3, "3. Valores representativos de deuda"],
  ["A.IV.4", 3, "4. Derivados"], ["A.IV.5", 3, "5. Otros activos financieros"],
  ["A.V", 2, "V. Inversiones financieras a largo plazo"],
  ["A.V.1", 3, "1. Instrumentos de patrimonio"], ["A.V.2", 3, "2. Créditos a terceros"], ["A.V.3", 3, "3. Valores representativos de deuda"],
  ["A.V.4", 3, "4. Derivados"], ["A.V.5", 3, "5. Otros activos financieros"], ["A.V.6", 3, "6. Otras inversiones"],
  ["A.VI", 2, "VI. Activos por impuesto diferido"],
  ["A.VII", 2, "VII. Deudores comerciales no corrientes"],
  ["B", 1, "B) ACTIVO CORRIENTE"],
  ["B.I", 2, "I. Activos no corrientes mantenidos para la venta"],
  ["B.II", 2, "II. Existencias"],
  ["B.II.1", 3, "1. Comerciales"], ["B.II.2", 3, "2. Materias primas y otros aprovisionamientos"], ["B.II.3", 3, "3. Productos en curso"],
  ["B.II.4", 3, "4. Productos terminados"], ["B.II.5", 3, "5. Subproductos, residuos y materiales recuperados"], ["B.II.6", 3, "6. Anticipos a proveedores"],
  ["B.III", 2, "III. Deudores comerciales y otras cuentas a cobrar"],
  ["B.III.1", 3, "1. Clientes por ventas y prestaciones de servicios"], ["B.III.2", 3, "2. Clientes, empresas del grupo y asociadas"],
  ["B.III.3", 3, "3. Deudores varios"], ["B.III.4", 3, "4. Personal"], ["B.III.5", 3, "5. Activos por impuesto corriente"],
  ["B.III.6", 3, "6. Otros créditos con las Administraciones Públicas"], ["B.III.7", 3, "7. Accionistas (socios) por desembolsos exigidos"],
  ["B.IV", 2, "IV. Inversiones en empresas del grupo y asociadas a corto plazo"],
  ["B.IV.1", 3, "1. Instrumentos de patrimonio"], ["B.IV.2", 3, "2. Créditos a empresas"], ["B.IV.3", 3, "3. Valores representativos de deuda"],
  ["B.IV.4", 3, "4. Derivados"], ["B.IV.5", 3, "5. Otros activos financieros"],
  ["B.V", 2, "V. Inversiones financieras a corto plazo"],
  ["B.V.1", 3, "1. Instrumentos de patrimonio"], ["B.V.2", 3, "2. Créditos a empresas"], ["B.V.3", 3, "3. Valores representativos de deuda"],
  ["B.V.4", 3, "4. Derivados"], ["B.V.5", 3, "5. Otros activos financieros"], ["B.V.6", 3, "6. Otras inversiones"],
  ["B.VI", 2, "VI. Periodificaciones a corto plazo"],
  ["B.VII", 2, "VII. Efectivo y otros activos líquidos equivalentes"],
  ["B.VII.1", 3, "1. Tesorería"], ["B.VII.2", 3, "2. Otros activos líquidos equivalentes"],
  ["PNP", 0, "PATRIMONIO NETO Y PASIVO"],
  ["PN", 1, "A) PATRIMONIO NETO"],
  ["PN.A1", 2, "A-1) Fondos propios"],
  ["PN.A1.I", 3, "I. Capital"], ["PN.A1.I.1", 4, "1. Capital escriturado"], ["PN.A1.I.2", 4, "2. (Capital no exigido)"],
  ["PN.A1.II", 3, "II. Prima de emisión"],
  ["PN.A1.III", 3, "III. Reservas"], ["PN.A1.III.1", 4, "1. Legal y estatutarias"], ["PN.A1.III.2", 4, "2. Otras reservas"],
  ["PN.A1.IV", 3, "IV. (Acciones y participaciones en patrimonio propias)"],
  ["PN.A1.V", 3, "V. Resultados de ejercicios anteriores"], ["PN.A1.V.1", 4, "1. Remanente"], ["PN.A1.V.2", 4, "2. (Resultados negativos de ejercicios anteriores)"],
  ["PN.A1.V.3", 4, "3. Resultado del ejercicio anterior pendiente de aplicación"],
  ["PN.A1.VI", 3, "VI. Otras aportaciones de socios"],
  ["PN.A1.VII", 3, "VII. Resultado del ejercicio"],
  ["PN.A1.VIII", 3, "VIII. (Dividendo a cuenta)"],
  ["PN.A1.IX", 3, "IX. Otros instrumentos de patrimonio neto"],
  ["PN.A2", 2, "A-2) Ajustes por cambios de valor"],
  ["PN.A3", 2, "A-3) Subvenciones, donaciones y legados recibidos"],
  ["PNC", 1, "B) PASIVO NO CORRIENTE"],
  ["PNC.I", 2, "I. Provisiones a largo plazo"],
  ["PNC.I.1", 3, "1. Obligaciones por prestaciones a largo plazo al personal"], ["PNC.I.2", 3, "2. Actuaciones medioambientales"],
  ["PNC.I.3", 3, "3. Provisiones por reestructuración"], ["PNC.I.4", 3, "4. Otras provisiones"],
  ["PNC.II", 2, "II. Deudas a largo plazo"],
  ["PNC.II.1", 3, "1. Obligaciones y otros valores negociables"], ["PNC.II.2", 3, "2. Deudas con entidades de crédito"],
  ["PNC.II.3", 3, "3. Acreedores por arrendamiento financiero"], ["PNC.II.4", 3, "4. Derivados"], ["PNC.II.5", 3, "5. Otros pasivos financieros"],
  ["PNC.III", 2, "III. Deudas con empresas del grupo y asociadas a largo plazo"],
  ["PNC.IV", 2, "IV. Pasivos por impuesto diferido"],
  ["PNC.V", 2, "V. Periodificaciones a largo plazo"],
  ["PNC.VI", 2, "VI. Acreedores comerciales no corrientes"],
  ["PNC.VII", 2, "VII. Deuda con características especiales a largo plazo"],
  ["PC", 1, "C) PASIVO CORRIENTE"],
  ["PC.I", 2, "I. Pasivos vinculados con activos no corrientes mantenidos para la venta"],
  ["PC.II", 2, "II. Provisiones a corto plazo"],
  ["PC.III", 2, "III. Deudas a corto plazo"],
  ["PC.III.1", 3, "1. Obligaciones y otros valores negociables"], ["PC.III.2", 3, "2. Deudas con entidades de crédito"],
  ["PC.III.3", 3, "3. Acreedores por arrendamiento financiero"], ["PC.III.4", 3, "4. Derivados"], ["PC.III.5", 3, "5. Otros pasivos financieros"],
  ["PC.IV", 2, "IV. Deudas con empresas del grupo y asociadas a corto plazo"],
  ["PC.V", 2, "V. Acreedores comerciales y otras cuentas a pagar"],
  ["PC.V.1", 3, "1. Proveedores"], ["PC.V.2", 3, "2. Proveedores, empresas del grupo y asociadas"], ["PC.V.3", 3, "3. Acreedores varios"],
  ["PC.V.4", 3, "4. Personal (remuneraciones pendientes de pago)"], ["PC.V.5", 3, "5. Pasivos por impuesto corriente"],
  ["PC.V.6", 3, "6. Otras deudas con las Administraciones Públicas"], ["PC.V.7", 3, "7. Anticipos de clientes"],
  ["PC.VI", 2, "VI. Periodificaciones a corto plazo"],
  ["PC.VII", 2, "VII. Deuda con características especiales a corto plazo"],
].map(([id, niv, lab]) => ({ id, niv, lab, lado: id === "ACT" || /^[AB](\.|$)/.test(id) ? "A" : "P" }));

// Reglas: [prefijos, partida] o [prefijos, partida si saldo deudor, partida si saldo acreedor]. Gana el prefijo más largo.
const R_BAL = [
  // Patrimonio neto
  [["100","101","102"], "PN.A1.I.1"], [["1030","1040"], "PN.A1.I.2"], [["1034","1044"], "PC.III.5"],
  [["110"], "PN.A1.II"], [["111"], "PN.A1.IX"], [["112","1141"], "PN.A1.III.1"], [["113","1140","1142","1143","1144","115","119"], "PN.A1.III.2"],
  [["108","109"], "PN.A1.IV"], [["120"], "PN.A1.V.1"], [["121"], "PN.A1.V.2"], [["118"], "PN.A1.VI"], [["129"], "PN.A1.V.3"],
  [["557"], "PN.A1.VIII"], [["133","1340","135","136","137"], "PN.A2"], [["130","131","132"], "PN.A3"],
  // Pasivo no corriente
  [["140"], "PNC.I.1"], [["145"], "PNC.I.2"], [["146"], "PNC.I.3"], [["141","142","143","147"], "PNC.I.4"],
  [["177","178","179"], "PNC.II.1"], [["1605","170"], "PNC.II.2"], [["1625","174"], "PNC.II.3"], [["176"], "PNC.II.4"],
  [["1615","1635","171","172","173","175","180","185","189"], "PNC.II.5"],
  [["1603","1604","1613","1614","1623","1624","1633","1634"], "PNC.III"],
  [["479"], "PNC.IV"], [["181"], "PNC.V"], [["15"], "PNC.VII"], [["190","192"], "PC.III.5"], [["194"], "PC.III.5"],
  // Inmovilizado
  [["201","2801","2901"], "A.I.1"], [["202","2802","2902"], "A.I.2"], [["203","2803","2903"], "A.I.3"], [["204","2804"], "A.I.4"],
  [["206","2806","2906"], "A.I.5"], [["200","2800"], "A.I.6"], [["207"], "A.I.8"], [["205","209","2805","2905"], "A.I.9"],
  [["210","211","2811","2910","2911"], "A.II.1"],
  [["212","213","214","215","216","217","218","219","2812","2813","2814","2815","2816","2817","2818","2819","2912","2913","2914","2915","2916","2917","2918","2919"], "A.II.2"],
  [["23"], "A.II.3"], [["220","2920"], "A.III.1"], [["221","282","2921"], "A.III.2"],
  [["2403","2404","2493","2494","293"], "A.IV.1"], [["2423","2424","2953","2954"], "A.IV.2"], [["2413","2414","2943","2944"], "A.IV.3"],
  [["2405","2495","250","259","2935","2936"], "A.V.1"], [["2425","252","253","254","2955","298"], "A.V.2"], [["2415","251","2945","297"], "A.V.3"],
  [["255"], "A.V.4"], [["258","26"], "A.V.5"], [["257"], "A.V.6"], [["474"], "A.VI"],
  // Existencias
  [["30","390"], "B.II.1"], [["31","32","391","392"], "B.II.2"], [["33","34","393","394"], "B.II.3"], [["35","395"], "B.II.4"],
  [["36","396"], "B.II.5"], [["407"], "B.II.6"],
  // Acreedores y deudores comerciales
  [["400","401","405","406"], "PC.V.1"], [["403","404"], "PC.V.2"], [["41"], "PC.V.3"],
  [["430","431","432","435","436","437","490","4935"], "B.III.1"], [["433","434","4933","4934"], "B.III.2"],
  [["438"], "PC.V.7"], [["44"], "B.III.3"], [["544"], "B.III.4"],
  [["4709","473"], "B.III.5"], [["470","4700","4708","471","472"], "B.III.6"], [["4752"], "PC.V.5"], [["475","476","477"], "PC.V.6"],
  [["480","567"], "B.VI"], [["485","568"], "PC.VI"], [["499","529"], "PC.II"],
  // Cuentas financieras
  [["500","501","505","506"], "PC.III.1"], [["502","507"], "PC.VII"],
  [["5105","520","527"], "PC.III.2"], [["5125","524"], "PC.III.3"], [["5595","5598"], "PC.III.4"],
  [["509","5115","5135","5145","521","522","523","525","526","528","5565","5566","560","561","569"], "PC.III.5"],
  [["5103","5104","5113","5114","5123","5124","5133","5134","5143","5144","5563","5564"], "PC.IV"],

  [["5303","5304","5393","5394","593"], "B.IV.1"], [["5323","5324","5343","5344","5953","5954"], "B.IV.2"],
  [["5313","5314","5333","5334","5943","5944"], "B.IV.3"], [["5353","5354"], "B.IV.5"],
  [["5305","540","5395","549","5935","5936"], "B.V.1"], [["5325","5345","542","543","547","5955","598"], "B.V.2"],
  [["5315","5335","541","546","5945","597"], "B.V.3"], [["5590","5593"], "B.V.4"], [["5355","545","548","565","566"], "B.V.5"],
  [["5580"], "B.III.7"], [["580","581","582","583","584","599"], "B.I"], [["585","586","587","588","589"], "PC.I"],
  [["570","571","572","573","574","575"], "B.VII.1", "PC.III.2"], [["576"], "B.VII.2", "PC.III.2"],
];
const idxBal = []; for (const [pre, d, a] of R_BAL) for (const p of pre) idxBal.push([p, d, a]);
idxBal.sort((x, y) => y[0].length - x[0].length);
// Grupos de doble saldo que se clasifican por el saldo neto de todas sus cuentas
const GRUPOS_SIGNO = [
  { id:"personal", pre:["460","465","466"], d:"B.III.4", a:"PC.V.4" },
  { id:"5523", pre:["5523","5524"], d:"B.IV.5", a:"PC.IV" },
  { id:"551", pre:["551"], d:"B.V.5", a:"PC.III.5" },
  { id:"5525", pre:["5525"], d:"B.V.5", a:"PC.III.5" },
  { id:"555", pre:["555"], d:"B.V.5", a:"PC.III.5" },
];
const grupoSigno = c => GRUPOS_SIGNO.find(g => g.pre.some(p => c.startsWith(p)));

/**
 * Partida del balance de una cuenta con un saldo (debe +). Devuelve el id de la partida o null si no hay regla.
 * @param {string} cuenta  número de cuenta (se usa la cuenta «tratar como» si la hay)
 * @param {number} saldo   saldo deudor (+) / acreedor (−)
 * @param {boolean} cierreAnterior  true en la columna de 31/12 del año anterior (la 129 es el resultado de ese año)
 */
export function partidaBalance(cuenta, saldo, cierreAnterior, saldoGrupo){
  const c = String(cuenta);
  if (/^[67]/.test(c)) return "PN.A1.VII";
  if (/^129/.test(c) && cierreAnterior) return "PN.A1.VII";
  const g = grupoSigno(c); if (g) return (saldoGrupo ?? saldo) < 0 ? g.a : g.d;
  for (const [p, d, a] of idxBal) if (c.startsWith(p)) return a && saldo < 0 ? a : d;
  return null;
}
const ladoDe = id => (BAL.find(b => b.id === id) || {}).lado;
// Padres de una partida (por prefijo del id)
const padresBal = id => BAL.filter(b => b.id !== id && (id.startsWith(b.id + ".") || (b.id === "ACT" && ladoDe(id) === "A" ) || (b.id === "PNP" && ladoDe(id) === "P")));

/**
 * Balance PGC a partir de saldos por cuenta: Map cuenta → saldo (debe +).
 * Devuelve { val: Map partida → importe (activo en positivo; PN y pasivo en positivo cuando es acreedor), det: Map partida → [{cuenta, v}], sin: [{cuenta, saldo}] }
 */
export function balancePGC(saldos, opts = {}){
  const val = new Map(), det = new Map(), sin = [];
  const efectiva = cuenta => (opts.como && opts.como.get(cuenta)) || cuenta;
  const netoGrupo = new Map();
  for (const [cuenta, saldo] of saldos){ const g = grupoSigno(efectiva(cuenta)); if (g) netoGrupo.set(g.id, (netoGrupo.get(g.id) || 0) + saldo); }
  for (const [cuenta, saldo] of saldos){
    if (Math.abs(saldo) < 0.005) continue;
    const c = efectiva(cuenta), g = grupoSigno(c);
    const id = partidaBalance(c, saldo, opts.cierreAnterior, g ? netoGrupo.get(g.id) : undefined);
    if (!id){ sin.push({ cuenta, saldo }); continue; }
    const v = ladoDe(id) === "A" ? saldo : -saldo;
    for (const k of [id, ...padresBal(id).map(b => b.id)]) val.set(k, (val.get(k) || 0) + v);
    if (!det.has(id)) det.set(id, []); det.get(id).push({ cuenta, v });
  }
  return { val, det, sin };
}

// ---------------------------------------------------------------------------------------------
// PÉRDIDAS Y GANANCIAS (modelo normal). Importes con signo: ingresos +, gastos −.
// ---------------------------------------------------------------------------------------------
export const PG = [
  ["1", 0, "1. Importe neto de la cifra de negocios"], ["1.a", 1, "a) Ventas"], ["1.b", 1, "b) Prestaciones de servicios"],
  ["2", 0, "2. Variación de existencias de productos terminados y en curso de fabricación"],
  ["3", 0, "3. Trabajos realizados por la empresa para su activo"],
  ["4", 0, "4. Aprovisionamientos"], ["4.a", 1, "a) Consumo de mercaderías"], ["4.b", 1, "b) Consumo de materias primas y otras materias consumibles"],
  ["4.c", 1, "c) Trabajos realizados por otras empresas"], ["4.d", 1, "d) Deterioro de mercaderías, materias primas y otros aprovisionamientos"],
  ["5", 0, "5. Otros ingresos de explotación"], ["5.a", 1, "a) Ingresos accesorios y otros de gestión corriente"], ["5.b", 1, "b) Subvenciones de explotación incorporadas al resultado del ejercicio"],
  ["6", 0, "6. Gastos de personal"], ["6.a", 1, "a) Sueldos, salarios y asimilados"], ["6.b", 1, "b) Cargas sociales"], ["6.c", 1, "c) Provisiones"],
  ["7", 0, "7. Otros gastos de explotación"], ["7.a", 1, "a) Servicios exteriores"], ["7.b", 1, "b) Tributos"],
  ["7.c", 1, "c) Pérdidas, deterioro y variación de provisiones por operaciones comerciales"], ["7.d", 1, "d) Otros gastos de gestión corriente"],
  ["7.e", 1, "e) Gastos por emisión de gases de efecto invernadero"],
  ["8", 0, "8. Amortización del inmovilizado"],
  ["9", 0, "9. Imputación de subvenciones de inmovilizado no financiero y otras"],
  ["10", 0, "10. Excesos de provisiones"],
  ["11", 0, "11. Deterioro y resultado por enajenaciones del inmovilizado"], ["11.a", 1, "a) Deterioros y pérdidas"], ["11.b", 1, "b) Resultados por enajenaciones y otras"],
  ["12", 0, "12. Diferencia negativa de combinaciones de negocio"],
  ["13", 0, "13. Otros resultados"],
  ["A.1", 0, "A.1) RESULTADO DE EXPLOTACIÓN (1+2+3+4+5+6+7+8+9+10+11+12+13)", ["1","2","3","4","5","6","7","8","9","10","11","12","13"]],
  ["14", 0, "14. Ingresos financieros"], ["14.a", 1, "a) De participaciones en instrumentos de patrimonio"],
  ["14.b", 1, "b) De valores negociables y otros instrumentos financieros"], ["14.c", 1, "c) Imputación de subvenciones, donaciones y legados de carácter financiero"],
  ["15", 0, "15. Gastos financieros"], ["15.a", 1, "a) Por deudas con empresas del grupo y asociadas"], ["15.b", 1, "b) Por deudas con terceros"],
  ["15.c", 1, "c) Por actualización de provisiones"],
  ["16", 0, "16. Variación de valor razonable en instrumentos financieros"],
  ["17", 0, "17. Diferencias de cambio"],
  ["18", 0, "18. Deterioro y resultado por enajenaciones de instrumentos financieros"],
  ["19", 0, "19. Otros ingresos y gastos de carácter financiero"],
  ["A.2", 0, "A.2) RESULTADO FINANCIERO (14+15+16+17+18+19)", ["14","15","16","17","18","19"]],
  ["A.3", 0, "A.3) RESULTADO ANTES DE IMPUESTOS (A.1+A.2)", ["A.1","A.2"]],
  ["20", 0, "20. Impuestos sobre beneficios"],
  ["A.4", 0, "A.4) RESULTADO DEL EJERCICIO PROCEDENTE DE OPERACIONES CONTINUADAS (A.3+20)", ["A.3","20"]],
  ["21", 0, "21. Resultado del ejercicio procedente de operaciones interrumpidas neto de impuestos"],
  ["A.5", 0, "A.5) RESULTADO DEL EJERCICIO (A.4+21)", ["A.4","21"]],
].map(([id, niv, lab, suma]) => ({ id, niv, lab, suma }));

const R_PG = [
  [["700","701","702","703","704","706","708","709"], "1.a"], [["705"], "1.b"],
  [["6930","71","7930"], "2"], [["73"], "3"],
  [["600","6060","6080","6090","610"], "4.a"], [["601","602","6061","6062","6081","6082","6091","6092","611","612"], "4.b"],
  [["607"], "4.c"], [["6931","6932","6933","7931","7932","7933"], "4.d"],
  [["75"], "5.a"], [["740","747"], "5.b"],
  [["640","641","6450"], "6.a"], [["642","643","649"], "6.b"], [["644","6457","7950","7957"], "6.c"],
  [["62"], "7.a"], [["631","634","636","639"], "7.b"], [["650","694","695","794","7954"], "7.c"], [["651","659"], "7.d"],
  [["68"], "8"], [["746"], "9"], [["7951","7952","7955","7956"], "10"],
  [["690","691","692","790","791","792"], "11.a"], [["670","671","672","770","771","772"], "11.b"],
  [["774"], "12"], [["678","778"], "13"],
  [["760"], "14.a"], [["761","762","767","769"], "14.b"],
  [["6610","6611","6615","6616","6620","6621","6640","6641","6650","6651","6654","6655"], "15.a"],
  [["661","662","664","665","669"], "15.b"], [["660"], "15.c"],
  [["663","763"], "16"], [["668","768"], "17"],
  [["666","667","673","675","696","697","698","699","766","773","775","796","797","798","799"], "18"],
  [["6300","6301","633","638"], "20"],
];
const idxPg = []; for (const [pre, id] of R_PG) for (const p of pre) idxPg.push([p, id]);
idxPg.sort((x, y) => y[0].length - x[0].length);
export function partidaPyg(cuenta){ const c = String(cuenta); for (const [p, id] of idxPg) if (c.startsWith(p)) return id; return null; }
// Padre de una subpartida: «1.a» → «1»
const padrePg = id => id.includes(".") && !id.startsWith("A.") ? id.split(".")[0] : null;

/**
 * Cuenta de pérdidas y ganancias PGC a partir de importes por cuenta: Map cuenta → importe (debe +). Devuelve
 * { val: Map partida → importe (ingresos +, gastos −), det: Map partida → [{cuenta, v}], sin: [{cuenta, importe}] }
 */
export function pygPGC(importes, opts = {}){
  const val = new Map(), det = new Map(), sin = [];
  for (const [cuenta, imp] of importes){
    if (Math.abs(imp) < 0.005) continue;
    const c = (opts.como && opts.como.get(cuenta)) || cuenta;
    const id = partidaPyg(c);
    if (!id){ sin.push({ cuenta, importe:imp }); continue; }
    const v = -imp;
    val.set(id, (val.get(id) || 0) + v);
    const p = padrePg(id); if (p) val.set(p, (val.get(p) || 0) + v);
    if (!det.has(id)) det.set(id, []); det.get(id).push({ cuenta, v });
  }
  for (const r of PG) if (r.suma) val.set(r.id, r.suma.reduce((s, k) => s + (val.get(k) || 0), 0));
  return { val, det, sin };
}
