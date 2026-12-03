// APP B10 · Finanzas › Cierres oficiales: estado de origen y aplicación de fondos (EOAF)
// A partir de dos balances según el PGC (inicio y fin del periodo) y de los gastos e ingresos del periodo.
// Sin dependencias del navegador: se puede probar en Node.
//
// Método (cuadro de financiación clásico, variaciones de balance):
//  - Recursos procedentes de las operaciones = resultado del periodo
//      + amortizaciones (680 intangible, 681 material, 682 inversiones inmobiliarias)
//      − imputación de subvenciones de inmovilizado (746)
//      − deterioro y resultado por enajenaciones del inmovilizado (670-672, 690-692, 770-772, 790-792).
//  - Cada epígrafe del activo no corriente: variación del neto + su amortización − su resultado por enajenación
//    o deterioro = inversiones del periodo menos lo cobrado por las ventas (desinversión si sale negativo).
//  - Subvenciones (A-3): variación + imputación a resultados del periodo (746).
//  - Fondos propios: variación menos el resultado del periodo (lo que queda son aportaciones, dividendos y
//    otros movimientos directos de reservas).
//  - Pasivo no corriente: variación de cada epígrafe.
//  - La diferencia entre orígenes y aplicaciones es la variación del fondo de maniobra, que se detalla con la
//    variación de cada epígrafe del activo y del pasivo corriente (control: tienen que coincidir).

export const EOAF_ANC = [["A.I","I. Inmovilizado intangible","0"],["A.II","II. Inmovilizado material","1"],["A.III","III. Inversiones inmobiliarias","2"],
  ["A.IV","IV. Inversiones en empresas del grupo y asociadas a largo plazo"],["A.V","V. Inversiones financieras a largo plazo"],
  ["A.VI","VI. Activos por impuesto diferido"],["A.VII","VII. Deudores comerciales no corrientes"]];
export const EOAF_PN = [["PN.A1","Fondos propios (sin el resultado del periodo)"],["PN.A2","Ajustes por cambios de valor"],["PN.A3","Subvenciones, donaciones y legados recibidos"]];
export const EOAF_PNC = [["PNC.I","I. Provisiones a largo plazo"],["PNC.II","II. Deudas a largo plazo"],["PNC.III","III. Deudas con empresas del grupo y asociadas a largo plazo"],
  ["PNC.IV","IV. Pasivos por impuesto diferido"],["PNC.V","V. Periodificaciones a largo plazo"],["PNC.VI","VI. Acreedores comerciales no corrientes"],["PNC.VII","VII. Deuda con características especiales a largo plazo"]];
export const EOAF_AC = [["B.I","I. Activos no corrientes mantenidos para la venta"],["B.II","II. Existencias"],["B.III","III. Deudores comerciales y otras cuentas a cobrar"],
  ["B.IV","IV. Inversiones en empresas del grupo y asociadas a corto plazo"],["B.V","V. Inversiones financieras a corto plazo"],["B.VI","VI. Periodificaciones a corto plazo"],
  ["B.VII","VII. Efectivo y otros activos líquidos equivalentes"]];
export const EOAF_PC = [["PC.I","I. Pasivos vinculados con activos no corrientes mantenidos para la venta"],["PC.II","II. Provisiones a corto plazo"],["PC.III","III. Deudas a corto plazo"],
  ["PC.IV","IV. Deudas con empresas del grupo y asociadas a corto plazo"],["PC.V","V. Acreedores comerciales y otras cuentas a pagar"],["PC.VI","VI. Periodificaciones a corto plazo"],
  ["PC.VII","VII. Deuda con características especiales a corto plazo"]];

/**
 * @param {{val:Map}} B0  balance PGC al inicio del periodo
 * @param {{val:Map}} B1  balance PGC al final del periodo
 * @param {Map<string,number>} imp  gastos e ingresos del periodo por cuenta (debe +), cuentas 6 y 7
 * @param {Map<string,string>} como  cuenta → cuenta cuya partida se usa (reglas «tratar como» / «solo PGC»)
 */
export function eoaf(B0, B1, imp, como){
  const d = id => (B1.val.get(id) || 0) - (B0.val.get(id) || 0);
  let res = 0, s9 = 0; const am = { "0":0, "1":0, "2":0 }, r11 = { "0":0, "1":0, "2":0 };
  for (const [cuenta, v] of imp){
    const c = (como && como.get(cuenta)) || cuenta;
    if (!/^[67]/.test(c)) continue;
    res -= v;
    if (/^68[012]/.test(c)) am[c[2]] += v;                      // amortización (gasto, en positivo)
    else if (/^746/.test(c)) s9 -= v;                            // imputación de subvenciones (ingreso, en positivo)
    else if (/^(67|69|77|79)[012]/.test(c)) r11[c[2]] -= v;      // resultado por enajenación / deterioro del inmovilizado (ingreso +)
  }
  const amT = am["0"] + am["1"] + am["2"], r11T = r11["0"] + r11["1"] + r11["2"];
  const ope = { res, am:amT, s9, r11:r11T, total: res + amT - s9 - r11T };
  // Variación neta (aumenta = +) de cada epígrafe permanente, ya ajustada
  const anc = EOAF_ANC.map(([id, lab, k]) => ({ id, lab, v: d(id) + (k != null ? am[k] - r11[k] : 0) }));
  const pn = EOAF_PN.map(([id, lab]) => ({ id, lab, v: d(id) - (id === "PN.A1" ? res : 0) + (id === "PN.A3" ? s9 : 0) }));
  const pnc = EOAF_PNC.map(([id, lab]) => ({ id, lab, v: d(id) }));
  // Variación del fondo de maniobra por epígrafes del circulante (+ = aumenta el fondo de maniobra)
  const ac = EOAF_AC.map(([id, lab]) => ({ id, lab, v: d(id) }));
  const pc = EOAF_PC.map(([id, lab]) => ({ id, lab, v: -d(id) }));
  const pos = x => x > 0 ? x : 0, neg = x => x < 0 ? -x : 0;
  const origenes = pos(ope.total) + pn.reduce((s, x) => s + pos(x.v), 0) + pnc.reduce((s, x) => s + pos(x.v), 0) + anc.reduce((s, x) => s + neg(x.v), 0);
  const aplicaciones = neg(ope.total) + pn.reduce((s, x) => s + neg(x.v), 0) + pnc.reduce((s, x) => s + neg(x.v), 0) + anc.reduce((s, x) => s + pos(x.v), 0);
  const varFM = origenes - aplicaciones;
  const varFMdet = ac.reduce((s, x) => s + x.v, 0) + pc.reduce((s, x) => s + x.v, 0);
  const fm0 = (B0.val.get("B") || 0) - (B0.val.get("PC") || 0), fm1 = (B1.val.get("B") || 0) - (B1.val.get("PC") || 0);
  return { ope, anc, pn, pnc, ac, pc, origenes, aplicaciones, varFM, varFMdet, fm0, fm1 };
}
