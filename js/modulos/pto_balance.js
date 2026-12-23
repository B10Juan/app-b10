// APP B10 · Finanzas › Presupuestos › Balance y tesorería (Fase 2 del balance previsional)
// Parte del balance real del último mes cerrado del año anterior (Finanzas › Cierres) y lo mueve mes a mes con la cuenta de
// resultados del presupuesto y unas hipótesis (días de cobro y pago, IVA, existencias, capex, caja mínima, coste del circulante,
// impuesto). Los préstamos siguen sus cuadros (Finanzas › Tesorería › Financiación) y las líneas de circulante son la partida
// de cuadre: cubren lo que falta para dejar la tesorería en el mínimo y se reducen con los excedentes.
// Se trabaja con SALDOS POR CUENTA (las del cierre más unas cuentas de previsión), así que el balance, el EOAF y los ratios se
// calculan con las mismas funciones que Cierres (balance según el PGC). Datos: migración 86 (finanzas.pto_balance).
import { sb, render } from "../app.js";
import { el, toast } from "../util.js";
import { balanceAnio } from "./cierres_calc.js";
import { BAL, balancePGC } from "./cierres_pgc.js";
import { eoaf, EOAF_ANC, EOAF_PN, EOAF_PNC, EOAF_AC, EOAF_PC } from "./cierres_eoaf.js";
import { cuadroConIntereses } from "./financiacion.js";

const fz = () => sb.schema("finanzas");
const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const MESL = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const S = { movMeses:false, base:new Map(), cargando:new Set(), vista:"hip", vistaRF:"hip", ab:new Map(), def:1, guardando:false };
const eur = v => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v); if (!r) return Math.abs(v) < 0.5 ? "" : "0"; return (r < 0 ? "-" : "") + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const num = (v, d = 1) => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d });
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
function parseNum(t){ t = String(t ?? "").replace(/[€%\s]/g, ""); if (!t) return null; if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); const n = Number(t); return isFinite(n) ? n : NaN; }

// ---------- Grupos de cuentas ----------
const ES = {
  cli: c => /^43[0-5]/.test(c), prov: c => /^40[0-6]/.test(c), acr: c => /^41/.test(c), exi: c => /^3/.test(c),
  pers: c => /^(476|4751)/.test(c), iva: c => /^(472|477)/.test(c) || c === "470000000" || c === "475000000", is: c => /^4752/.test(c), caja: c => /^57/.test(c),
};
// Cuentas de previsión (se añaden a las del cierre)
const NOMBRES_PREV = {
  "475000000":"IVA a pagar (previsión)", "470000000":"IVA a compensar (previsión)", "476000000":"Seguridad Social y retenciones a pagar (previsión)",
  "475200099":"Impuesto sobre beneficios del año (previsión)", "213000099":"Inversiones del año (previsión)", "281300099":"Amortización del año (previsión)",
  "520900000":"Líneas de circulante: pólizas, descuento, confirming… (previsión)",
  "700000000":"Cifra de negocio (presupuesto)", "759000000":"Otros ingresos de explotación (presupuesto)", "600000000":"Consumos (presupuesto)",
  "640000000":"Personal (presupuesto)", "629000000":"Coste de ventas y otros gastos de explotación (presupuesto)", "730000000":"Trabajos para el inmovilizado (presupuesto)",
  "681000000":"Amortizaciones (presupuesto)", "662000000":"Gastos financieros (previsión)", "678000000":"Gastos extraordinarios (presupuesto)", "778000000":"Ingresos extraordinarios (presupuesto)",
  "630000000":"Impuesto sobre beneficios (previsión)", "113000099":"Resultado del año anterior a reservas (apertura)", "121000099":"Resultado negativo del año anterior (apertura)",
  // Proyecciones (años 2..N): las cuentas de previsión de años anteriores
  "213000098":"Inversiones de años anteriores (previsión)", "281300098":"Amortización de años anteriores (previsión)", "475200098":"Impuesto sobre beneficios del año anterior (previsión)",
};

// ---------- Hipótesis ----------
export const HIP = [
  { k:"rappel_pct", g:"otros", lab:"Rappels y descuentos por pronto pago", u:"% s/ ventas brutas", d:1, como:"(rappels + pronto pago) / ventas brutas del año anterior. El presupuesto trabaja con la cifra neta: con este % se calculan las ventas brutas que salen por encima en la cuenta de resultados." },
  { k:"ventas_nac_pct", g:"iva", lab:"Ventas con IVA español", u:"% de las facturas", d:1, como:"Solo facturas: de las facturas de venta (asientos con cliente 43x) de las cuentas de la cifra de negocio (A), la parte que lleva IVA repercutido nacional (477000000). Exportaciones e intracomunitarias van sin IVA; rappels, periodificaciones y regularizaciones no son facturas y no cuentan." },
  { k:"compras_iva_pct", g:"iva", lab:"Compras con IVA español", u:"% de las facturas", d:1, como:"Solo facturas: de las facturas de compra (asientos con proveedor o acreedor 40x-41x) de las cuentas de consumos (C), la parte que lleva IVA soportado nacional (472000000). Importaciones (IVA diferido, 472000001) e intracomunitarias no; la variación de existencias no es factura y no cuenta." },
  { k:"gastos_iva_pct", g:"iva", lab:"Gastos con IVA español", u:"% de las facturas", d:1, como:"Solo facturas: de las facturas (asientos con proveedor o acreedor 40x-41x) de las cuentas de coste de ventas (E) y otros gastos (G), la parte que lleva IVA soportado nacional (472000000). Seguros, tributos, comisiones de exportación y lo que va sin IVA no lo llevan; periodificaciones y regularizaciones no cuentan." },
  { k:"iva_pct", g:"iva", lab:"Tipo de IVA", u:"%", d:0, como:"Tipo general." },
  { k:"dias_cobro", g:"rot", lab:"Días de cobro a clientes", u:"días", d:0, como:"Contando hacia atrás: el saldo de clientes (430-435, sin los de dudoso cobro) del último mes se reparte entre las ventas con IVA de ese mes y de los anteriores (30 días por mes completo). En el presupuesto, al revés: saldo = ventas con IVA de los últimos días de cobro." },
  { k:"dias_exist", g:"rot", lab:"Días de existencias", u:"días de consumo", d:0, como:"Existencias (grupo 3) del último mes / consumo medio mensual del año × 30. En el presupuesto, existencias = consumo medio mensual del año × días / 30 (salvo los meses en que la tabla «Existencias» lleve un % o un importe), y las compras del mes = consumo + variación de existencias." },
  { k:"dias_prov", g:"rot", lab:"Días de pago a proveedores", u:"días", d:0, como:"Contando hacia atrás: el saldo de proveedores (400-406) se reparte entre las compras con IVA del último mes y de los anteriores (30 días por mes completo). En el presupuesto, saldo = compras con IVA de los últimos días de pago." },
  { k:"dias_acr", g:"rot", lab:"Días de pago a acreedores", u:"días", d:0, como:"Contando hacia atrás: el saldo de acreedores (41x) se reparte entre el coste de ventas y otros gastos con IVA del último mes y de los anteriores. En el presupuesto, saldo = esos gastos con IVA de los últimos días de pago." },
  { k:"personal_iva_pct", g:"otros", lab:"Personal facturado con IVA (ETT)", u:"% del coste de personal", d:1, como:"Facturas con IVA soportado nacional (472000000) en las cuentas de personal (D y F), sobre todo ETT / coste de personal del año (D + F). Ese IVA se suma al pago de personal y se deduce en la liquidación del mes siguiente." },
  { k:"pers_dif_pct", g:"otros", lab:"Personal pagado el mes siguiente", u:"% del coste", d:1, como:"Seguridad Social y retenciones pendientes (476 y 4751) del último mes / coste de personal medio mensual. El resto del coste de personal se paga en el mes." },
  { k:"caja_min", g:"otros", lab:"Tesorería mínima", u:"€", d:0, como:"Saldo medio de tesorería (57x) del año anterior. Si la tesorería baja de aquí, se dispone de las líneas de circulante; los excedentes las reducen." },
  { k:"coste_circ_pct", g:"otros", lab:"Coste de las líneas de circulante", u:"% anual", d:2, como:"Media del coste de cada tipo de línea (el aplicado en Financiación › Circulante o, si no lo hay, gasto financiero anualizado / saldo medio), ponderada por su saldo medio. Se aplica al dispuesto del mes anterior." },
  { k:"is_pct", g:"bins", lab:"Impuesto sobre beneficios", u:"% de la base imponible", d:1, como:"Tipo de gravamen del impuesto sobre sociedades de la última declaración (modelo 200 de 2025, casilla 00558: 24 %, entidad de reducida dimensión). Se aplica a la base imponible = resultado antes de impuestos − bases negativas compensadas (sin otros ajustes fiscales ni deducciones). Se paga en julio del año siguiente; el del año anterior (4752), en julio." },
  { k:"bin_pend", g:"bins", lab:"Bases imponibles negativas pendientes de compensar", u:"€ al empezar el año", d:0, como:"Bases negativas de años anteriores que quedan por compensar al empezar el año. Sugerida: la base imponible negativa del modelo 200 de 2025 (casilla 00552); las de años anteriores no figuran en esa declaración (Baños 10 es entidad dependiente de un grupo fiscal): escribe el importe pendiente real. En Proyecciones, cada año parte de lo que queda del anterior (más la base negativa que salga ese año)." },
  { k:"bin_lim_pct", g:"bins", lab:"Límite de compensación de bases negativas", u:"% de la base previa", d:0, como:"Art. 26 de la Ley del Impuesto sobre Sociedades: se compensan bases negativas hasta este % de la base imponible previa (70 % con cifra de negocio inferior a 20 millones)." },
  { k:"bin_min", g:"bins", lab:"Compensación permitida en todo caso", u:"€", d:0, como:"Art. 26 de la Ley del Impuesto sobre Sociedades: en todo caso se pueden compensar bases negativas hasta 1 millón de euros, aunque supere el límite en %." },
];
// Grupos de hipótesis (en este orden en las tablas)
const GRUPOS_HIP = [["iva","Datos de IVA"],["rot","Rotación en días"],["otros","Otros"],["bins","Impuesto y bases imponibles negativas (BINs)"]];
const porGrupos = lista => GRUPOS_HIP.map(([g, lab]) => [lab, lista.filter(x => x.g === g)]).filter(([, xs]) => xs.length);
const fmtHip = (x, v) => v == null || !isFinite(v) ? "" : /^€/.test(x.u) ? (eur(v) || "0") : num(v, x.d);   // importes con separador de miles
const filaGrupo = (tb, lab, n) => { const tr = el("tr","pto-hgr"), td = el("td",null,lab); td.colSpan = n; tr.append(td); tb.append(tr); };
// Bases negativas compensadas sobre una base previa (resultado antes de impuestos acumulado): hasta el % de la base previa,
// y en todo caso hasta el mínimo, sin pasar de las pendientes
const compBIN = (base, H) => base <= 0 ? 0 : Math.min(Math.max(0, H.bin_pend || 0), base, Math.max(Math.min(base, H.bin_min || 0), base * (H.bin_lim_pct || 0) / 100));

// ---------- Datos reales del año anterior ----------
async function cargarBase(Y0){
  if (S.cargando.has(Y0)) return; S.cargando.add(Y0);
  try{
    const cg = await fz().from("cierre_cargas").select("anio,hasta_mes,fichero").eq("anio", Y0).maybeSingle();
    if (cg.error) throw cg.error;
    if (!cg.data){ S.base.set(Y0, { sinCierre:true }); return; }
    const h = +cg.data.hasta_mes || 12;
    const [cu, sal, rp, dh, ops, cua, tip, prod, biva, brep] = await Promise.all([
      paginar(() => fz().from("cierre_cuentas").select("cuenta,nombre,deuda1,deuda2,pgc,como").eq("anio", Y0).order("cuenta")),
      paginar(() => fz().from("v_cierre_saldos").select("mes,cuenta,tipo,importe").eq("anio", Y0).order("cuenta").order("mes")),
      paginar(() => fz().from("real_pyg").select("mes,g1,g2,cuenta,importe").eq("anio", Y0).order("mes")),
      fz().from("v_cierre_dh47").select("mes,cuenta,debe,haber").eq("anio", Y0).in("cuenta", ["472000000","477000000"]),
      fz().from("fin_operaciones").select("*").eq("activo", true).eq("en_balance", true),
      paginar(() => fz().from("fin_cuadros").select("operacion_id,version,fecha,capital,interes,pendiente").order("operacion_id").order("version").order("fecha")),
      fz().from("fin_circulante_tipos").select("*"),
      sb.schema("tesoreria").from("bco_productos").select("padre_id,limite,estado"),
      fz().from("v_cierre_base_iva").select("mes,cuenta,base,base_fact,facturas").eq("anio", Y0),
      fz().from("v_cierre_base_iva_rep").select("mes,cuenta,base,base_fact,facturas").eq("anio", Y0),
    ]);
    for (const r of [dh, ops, tip]) if (r.error) throw r.error;
    const B = balanceAnio(sal.filter(s => s.tipo === "A" || +s.mes <= h));
    const cuentas = new Map(cu.map(c => [c.cuenta, c]));
    const como = new Map(); for (const c of cu) if (c.pgc || c.como) como.set(c.cuenta, c.pgc || c.como);
    const opsC = (ops.data || []).map(op => ({ op, R:cuadroConIntereses(op, cua.filter(f => f.operacion_id === op.id).map(f => ({ ...f, capital:+f.capital, interes:f.interes == null ? null : +f.interes, pendiente:f.pendiente == null ? null : +f.pendiente }))) }));
    // Rolling forecast de Cierres del año (Finanzas › Cierres internos): su balance previsto a 31/12 puede ser la apertura
    let rf = []; try { const r = await fz().from("cierre_rf").select("modo,presupuesto_id,datos,actualizado_en").eq("anio", Y0); if (!r.error) rf = (r.data || []).filter(x => x.datos && x.datos.cierre31 && x.datos.cierre31.saldos).map(x => ({ modo:x.modo, presupuesto_id:+x.presupuesto_id || 0, c31:x.datos.cierre31, actualizado_en:x.actualizado_en })); } catch(e){ console.warn("Sin rolling forecast", e); }
    // Vistas de facturas con IVA: si fallan (p. ej. por tiempo de espera), un segundo intento; si siguen fallando, se guarda el motivo
    let bivaR = biva, brepR = brep;
    if (bivaR.error) bivaR = await fz().from("v_cierre_base_iva").select("mes,cuenta,base,base_fact,facturas").eq("anio", Y0);
    if (brepR.error) brepR = await fz().from("v_cierre_base_iva_rep").select("mes,cuenta,base,base_fact,facturas").eq("anio", Y0);
    if (bivaR.error || brepR.error) console.warn("Vistas de facturas con IVA", bivaR.error, brepR.error);
    const limPool = prod.error ? null : (prod.data || []).filter(p => p.estado === "vigente" && !p.padre_id).reduce((s, p) => s + (+p.limite || 0), 0);
    S.base.set(Y0, { rf, Y0, h, fichero:cg.data.fichero, B, cuentas, como, real:rp, dh:dh.data || [], ops:opsC, tipos:tip.data || [], limPool, biva: bivaR.error ? null : bivaR.data || [], brep: brepR.error ? null : brepR.data || [], ivaErr: (bivaR.error || brepR.error) ? ((bivaR.error || brepR.error).message || "error") : null });
  } catch(e){ console.error(e); S.base.set(Y0, { error:true, msg:e.message }); }
  finally { S.cargando.delete(Y0); render(); }
}

// Flujos reales por mes del año anterior (1..h): cifra de negocio, consumo, compras (consumo + variación de existencias),
// coste de ventas y otros gastos, personal
function flujosReales(R){
  const rp = (letra, m) => R.real.filter(x => (x.g1 || "").startsWith(letra + ".") && +x.mes === m).reduce((s, x) => s + (+x.importe || 0), 0);
  const exi = m => { let s = 0; for (const [c, a] of R.B.acu) if (ES.exi(c)) s += a[m]; return s; };
  const o = { A:[], consumo:[], compras:[], ext:[], pers:[] };
  for (let m = 1; m <= R.h; m++){ o.A[m] = rp("A", m); o.consumo[m] = -rp("C", m); o.compras[m] = o.consumo[m] + exi(m) - exi(m - 1); o.ext[m] = -(rp("E", m) + rp("G", m)); o.pers[m] = -(rp("D", m) + rp("F", m)); }
  return o;
}
// Sugerencias de las hipótesis con los datos reales del año anterior (hasta el último mes cerrado)
export function sugerencias(R){
  const h = R.h, iva = 0.21, ms = [h - 2, h - 1, h].filter(m => m >= 1);
  const rp = (letra, m, g2) => R.real.filter(x => (x.g1 || "").startsWith(letra + ".") && (m == null || +x.mes === m) && (!g2 || (x.g2 || "").startsWith(g2))).reduce((s, x) => s + (+x.importe || 0), 0);
  const ytd = (letra, g2) => { let s = 0; for (let m = 1; m <= h; m++) s += rp(letra, m, g2); return s; };
  const saldo = (fn, m) => { let s = 0; for (const [c, a] of R.B.acu) if (fn(c)) s += a[m]; return s; };
  const media = f => ms.reduce((s, m) => s + f(m), 0) / (ms.length || 1);
  const dh = (cta, campo) => R.dh.filter(x => x.cuenta === cta && +x.mes <= h).reduce((s, x) => s + (+x[campo] || 0), 0);
  const A = ytd("A"), brutas = ytd("A", "1."), rap = -(ytd("A", "3.") + ytd("A", "4."));
  // % con IVA español, solo sobre facturas (decisión de Juan, 21/12/2026): de las facturas registradas en las cuentas de
  // cada apartado (asientos con proveedor/acreedor 40-41 o con cliente 43), la parte que lleva IVA nacional
  // (472000000 / 477000000). Las variaciones de existencias, periodificaciones y regularizaciones no son facturas y no cuentan.
  const letraDe = new Map(); for (const x of R.real) if (x.cuenta && /^[A-L]\./.test(x.g1 || "")) letraDe.set(x.cuenta, x.g1[0]);
  const cl = v => v == null ? null : Math.max(0, Math.min(1, v));
  const sec = (rows, Ls, signo) => { const f = new Map(), b = new Map(), g = new Map();
    for (const x of rows || []) if (+x.mes <= h && Ls.includes(letraDe.get(x.cuenta))){ f.set(x.cuenta, (f.get(x.cuenta) || 0) + (+x.base_fact || 0)); b.set(x.cuenta, (b.get(x.cuenta) || 0) + (+x.base || 0)); }
    for (const x of R.real) if (Ls.includes((x.g1 || "")[0]) && /^[A-L]\./.test(x.g1 || "") && +x.mes <= h) g.set(x.cuenta, (g.get(x.cuenta) || 0) + signo * (+x.importe || 0));
    const cs = [...new Set([...f.keys(), ...g.keys()])].sort(), tF = [...f.values()].reduce((a2, v) => a2 + v, 0), tB = [...b.values()].reduce((a2, v) => a2 + v, 0);
    const mes = m => { let fm = 0, bm = 0; for (const x of rows || []) if (+x.mes === m && Ls.includes(letraDe.get(x.cuenta))){ fm += +x.base_fact || 0; bm += +x.base || 0; } return [fm, bm]; };
    return { f, b, g, cs, tF, tB, pct: rows && tF ? cl(tB / tF) : null, mes }; };
  const SV = sec(R.brep, ["A"], 1), SC = sec(R.biva, ["C"], -1), SG = sec(R.biva, ["E","G"], -1);
  const nac = R.brep ? SV.pct : (A ? Math.min(1, dh("477000000", "haber") / iva / A) : null), gc = SC.pct, gi = SG.pct;
  // Personal con IVA (ETT): sobre el coste de personal de la cuenta de resultados (la mayor parte del personal no se factura)
  const SP = sec(R.biva, ["D","F"], -1), persT = -(ytd("D") + ytd("F")), gp = R.biva && persT ? cl(SP.tB / persT) : null;
  const ventasIva = m => rp("A", m) * (1 + (nac || 0) * iva), consumo = m => -rp("C", m), compras = m => consumo(m) + saldo(ES.exi, m) - saldo(ES.exi, m - 1);
  const ext = m => -(rp("E", m) + rp("G", m)), pers = m => -(rp("D", m) + rp("F", m));
  const div = (a, b) => b ? a / b : null;
  // Días contando hacia atrás (los mismos con los que el presupuesto calcula el saldo): se consumen los flujos con IVA desde
  // el último mes hacia atrás, 30 días por mes completo y la parte proporcional del último que hace falta
  const diasAtras = (sal, flujo) => { let rem = sal, d = 0; const partes = [];
    if (!(sal > 0)) return { d: sal === 0 ? 0 : null, partes };
    for (let m = h; m >= 1 && rem > 0.005; m--){ const v = flujo(m); if (!(v > 0)){ d += 30; partes.push([m, v, 1]); continue; }
      const fr = Math.min(1, rem / v); d += 30 * fr; rem -= v * fr; partes.push([m, v, fr]); }
    if (rem > 0.005){ const v = flujo(1); if (v > 0){ d += 30 * rem / v; partes.push([1, v, rem / v]); } }
    return { d, partes }; };
  let caja = 0; for (let m = 1; m <= h; m++) caja += saldo(ES.caja, m);
  // Coste del circulante: por tipo de línea, el aplicado o el sugerido (gasto anualizado / saldo medio), ponderado por el saldo medio
  let cs = 0, ss = 0;
  for (const t of R.tipos){
    const ctas = [...R.cuentas.values()].filter(c => c.deuda1 === "Circulante" && c.deuda2 === t.tipo).map(c => c.cuenta);
    let sm = 0; for (let m = 1; m <= h; m++) sm -= saldo(c => ctas.includes(c), m); sm /= h;
    if (sm <= 0) continue;
    const gasto = (t.cuentas_gasto || []).reduce((s, c) => { const a = R.B.acu.get(c); return s + (a ? a[h] - a[0] : 0); }, 0);
    const tasa = t.coste_pct != null ? +t.coste_pct / 100 : gasto * 12 / h / sm;
    cs += tasa * sm; ss += sm;
  }
  return {
    rappel_pct: brutas ? rap / brutas * 100 : null, ventas_nac_pct: nac == null ? null : nac * 100, compras_iva_pct: gc == null ? null : gc * 100, gastos_iva_pct: gi == null ? null : gi * 100, personal_iva_pct: gp == null ? null : gp * 100, iva_pct: 21,
    dias_cobro: diasAtras(saldo(ES.cli, h), ventasIva).d, dias_exist: div(saldo(ES.exi, h), (() => { let s = 0; for (let m = 1; m <= h; m++) s += consumo(m); return s / h; })()) * 30,
    dias_prov: diasAtras(-saldo(ES.prov, h), m => compras(m) * (1 + (gc || 0) * iva)).d,
    dias_acr: diasAtras(-saldo(ES.acr, h), m => ext(m) * (1 + (gi || 0) * iva)).d,
    pers_dif_pct: div(-saldo(ES.pers, h), media(pers)) * 100, caja_min: Math.round(caja / h / 1000) * 1000,
    coste_circ_pct: ss ? cs / ss * 100 : null,
    // Impuesto: modelo 200 de 2025 de Baños 10 (tipo de gravamen, casilla 00558, y base imponible, casilla 00552); límites del art. 26 LIS
    is_pct: 24, bin_pend: 860369.42, bin_lim_pct: 70, bin_min: 1000000,
    det: k => detalle(k),
  };
  // ---------- Detalle de cada sugerencia (de dónde sale el dato) ----------
  // Devuelve { formula, tablas:[{ titulo, cols:[[etiqueta, formato]], filas:[{ c:[…], tot? }] }], nota }
  function detalle(k){
    const nom = c => `${c} · ${((R.cuentas.get(c) || {}).nombre || "").trim()}`;
    const ctasDe = (fn, m) => { const o = []; for (const [c, a] of R.B.acu) if (fn(c) && Math.abs(a[m]) >= 0.5) o.push([c, a[m]]); return o.sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])); };
    const tCtas = (titulo, fn, signo = 1) => { const L = ctasDe(fn, h); return { titulo, cols:[["Cuenta","t"],[`Saldo ${MES[h - 1]} ${R.Y0}`,"e"]],
      filas:[...L.map(([c, v]) => ({ c:[nom(c), v * signo] })), { c:["Total", L.reduce((s2, x) => s2 + x[1], 0) * signo], tot:true }] }; };
    const tMeses = (titulo, cols, fila, meses = ms, total) => { const F = meses.map(m => ({ c:[`${MES[m - 1]} ${R.Y0}`, ...fila(m)] }));
      if (total) F.push({ c:[total[0], ...total[1](meses)], tot:true }); return { titulo, cols:[["Mes","t"], ...cols], filas:F }; };
    const sumM = (f, meses) => meses.reduce((s2, m) => s2 + f(m), 0), todos = Array.from({ length:h }, (_, i) => i + 1);
    const fNac = nac == null ? 0 : nac, fGi = gi == null ? 0 : gi, fGc = gc == null ? 0 : gc, pctTxt = v => v == null ? "—" : num(v * 100, 1) + " %";
    if (k === "rappel_pct") return { formula:`(rappels + descuentos por pronto pago) / ventas brutas = ${eur(rap)} / ${eur(brutas)} = ${pctTxt(brutas ? rap / brutas : null)}`,
      tablas:[tMeses("Cifra de negocio real por meses (Finanzas › Cierres, cuenta analítica A)", [["1. Ventas","e"],["3. Pronto pago","e"],["4. Rappel","e"],["% s/ ventas","p"]],
        m => { const v = rp("A", m, "1."), d = rp("A", m, "3."), r = rp("A", m, "4."); return [v, d, r, v ? -(d + r) / v : null]; }, todos,
        ["Total", M => { const v = sumM(m => rp("A", m, "1."), M), d = sumM(m => rp("A", m, "3."), M), r = sumM(m => rp("A", m, "4."), M); return [v, d, r, v ? -(d + r) / v : null]; }])] };
    if (k === "ventas_nac_pct" || k === "compras_iva_pct" || k === "gastos_iva_pct"){
      const V = k === "ventas_nac_pct" ? SV : k === "compras_iva_pct" ? SC : SG, ven = k === "ventas_nac_pct";
      const Ls = ven ? ["A"] : k === "compras_iva_pct" ? ["C"] : ["E","G"], tit = ven ? "la cifra de negocio (A)" : k === "compras_iva_pct" ? "consumos (C)" : "coste de ventas y otros gastos (E + G)";
      const ivaC = ven ? "477000000 al haber" : "472000000 al debe", contra = ven ? "clientes (43x)" : "proveedores o acreedores (40x-41x)";
      if (!(ven ? R.brep : R.biva)) return { formula:"Faltan las vistas de facturas con IVA (migraciones 87 y 89).", tablas:[] };
      const etq = { A:"Cifra de negocio", C:"Consumos", E:"Coste de ventas", G:"Otros gastos" };
      const porCta = L2 => () => { const vis = V.cs.filter(c => L2.includes(letraDe.get(c)) && (Math.abs(V.f.get(c) || 0) >= 0.5 || Math.abs(V.g.get(c) || 0) >= 0.5));
        const F = vis.map(c => { const fa = V.f.get(c) || 0, ba = V.b.get(c) || 0; return { c:[nom(c), letraDe.get(c) || "", fa, ba, fa - ba, fa ? ba / fa : null, V.g.get(c) || 0] }; });
        const tf = vis.reduce((a2, c) => a2 + (V.f.get(c) || 0), 0), tb = vis.reduce((a2, c) => a2 + (V.b.get(c) || 0), 0), tg = vis.reduce((a2, c) => a2 + (V.g.get(c) || 0), 0);
        F.push({ c:["Total", "", tf, tb, tf - tb, tf ? tb / tf : null, tg], tot:true });
        return { titulo:`Cuentas de ${L2.map(L => L + ". " + etq[L]).join(" y ")}`, cols:[["Cuenta","t"],["Letra","t"],["Facturas","e"],["Con IVA español","e"],["Sin IVA español","e"],["% con IVA","p"],[`Cuenta de resultados ene-${MES[h - 1]}`,"e"]], filas:F }; };
      const cols = [["Facturas","e"],["Con IVA español","e"],["% con IVA","p"],[`${Ls.join(" + ")} en la cuenta de resultados`,"e"]];
      const T = tMeses("Por meses (pincha en las cabeceras para ver las cuentas)", cols, m => { const [fm, bm] = V.mes(m); return [fm, bm, fm ? bm / fm : null, Ls.reduce((a2, L) => a2 + (ven ? 1 : -1) * rp(L, m), 0)]; }, todos,
        ["Total", () => [V.tF, V.tB, V.pct, Ls.reduce((a2, L) => a2 + (ven ? 1 : -1) * ytd(L), 0)]]);
      T.cab = { 1:porCta(Ls), 2:porCta(Ls), 4:porCta(Ls) };
      const T2 = Ls.length > 1 ? Ls.map(L => porCta([L])()) : [];
      return { formula:`Facturas con IVA español / todas las facturas de las cuentas de ${tit} = ${eur(V.tB)} / ${eur(V.tF)} = ${pctTxt(V.pct)}`, tablas:[T, ...T2],
        nota:`Solo facturas: asientos con ${contra} en las cuentas de ${tit}; llevan IVA español los que tienen la ${ivaC}. No cuentan las variaciones de existencias, periodificaciones, regularizaciones ni otros apuntes sin factura (por eso «Facturas» no coincide con la cuenta de resultados, que se muestra al lado para comparar).${ven ? " Los rappels (709) no se facturan por la 43x: no entran ni arriba ni abajo." : ""}` }; }
    if (k === "iva_pct") return { formula:"Tipo general del IVA: 21 %.", tablas:[] };
    if (k === "is_pct") return { formula:"Tipo de gravamen del modelo 200 de 2025 de Baños 10 (casilla 00558): 24 % (entidad de reducida dimensión).", tablas:[], nota:"Se aplica a la base imponible provisional = resultado antes de impuestos − bases negativas compensadas. No incluye otros ajustes fiscales (deterioros de participaciones, gastos no deducibles…) ni deducciones." };
    if (k === "bin_pend") return { formula:"Base imponible del modelo 200 de 2025 de Baños 10 (casilla 00552): −860.369,42 €.", tablas:[], nota:"Es la base negativa generada en 2025. Las de años anteriores no aparecen en esa declaración porque Baños 10 es entidad dependiente de un grupo fiscal (se compensan en el grupo). Si el año anterior al presupuesto ya compensa parte, o hay más bases pendientes, escribe el importe pendiente real." };
    if (k === "bin_lim_pct") return { formula:"Art. 26 de la Ley 27/2014 del Impuesto sobre Sociedades: 70 % de la base imponible previa (cifra de negocio inferior a 20 millones, casilla de la declaración de 2025).", tablas:[] };
    if (k === "bin_min") return { formula:"Art. 26 de la Ley 27/2014 del Impuesto sobre Sociedades: en todo caso, hasta 1 millón de euros.", tablas:[] };
    const tAtras = (tit, D) => ({ titulo:`${tit}: de ${MES[h - 1]} hacia atrás`, cols:[["Mes","t"],["Flujo con IVA","e"],["Parte que queda en el saldo","p"],["Días","d"]],
      filas:[...D.partes.map(([m, v, fr]) => ({ c:[`${MES[m - 1]} ${R.Y0}`, v, fr, 30 * fr] })), { c:["Total", null, null, D.d], tot:true }] });
    if (k === "dias_cobro"){ const sc = saldo(ES.cli, h), D = diasAtras(sc, ventasIva);
      return { formula:`Días contando hacia atrás: el saldo de clientes (${eur(sc)}) se reparte entre las ventas con IVA de ${MES[h - 1]} y de los meses anteriores (30 días por mes completo y la parte proporcional del último) = ${num(D.d, 0)} días`,
        tablas:[tCtas("Saldo de clientes (cuentas 430 a 435)", ES.cli), tAtras(`Ventas con IVA (cifra de negocio × (1 + ${pctTxt(fNac)} × 21 %))`, D)],
        nota:"Incluye los efectos en cartera y descontados (431x): mientras no vencen siguen siendo de clientes. No incluye los clientes de dudoso cobro (436), que están provisionados (490) y se mantienen como en la apertura." }; }
    if (k === "dias_exist"){ const se = saldo(ES.exi, h), mc = sumM(consumo, todos) / h;
      return { formula:`Existencias / consumo medio mensual del año × 30 = ${eur(se)} / ${eur(mc)} × 30 = ${num(div(se, mc) * 30, 0)} días`,
        tablas:[tCtas("Existencias (grupo 3)", ES.exi), tMeses("Consumo por meses (cuenta analítica C)", [["Consumo","e"]], m => [consumo(m)], todos, ["Media mensual", () => [mc]])] }; }
    if (k === "dias_prov"){ const sp = -saldo(ES.prov, h), D = diasAtras(sp, m => compras(m) * (1 + fGc * iva));
      return { formula:`Días contando hacia atrás: el saldo de proveedores (${eur(sp)}) se reparte entre las compras con IVA de ${MES[h - 1]} y de los meses anteriores = ${num(D.d, 0)} días`,
        tablas:[tCtas("Saldo de proveedores (cuentas 400 a 406)", ES.prov, -1), tAtras(`Compras con IVA (consumo + variación de existencias, × (1 + ${pctTxt(fGc)} × 21 %))`, D)] }; }
    if (k === "dias_acr"){ const sa = -saldo(ES.acr, h), D = diasAtras(sa, m => ext(m) * (1 + fGi * iva));
      return { formula:`Días contando hacia atrás: el saldo de acreedores (${eur(sa)}) se reparte entre el coste de ventas y otros gastos con IVA de ${MES[h - 1]} y de los meses anteriores = ${num(D.d, 0)} días`,
        tablas:[tCtas("Saldo de acreedores (cuentas 41x)", ES.acr, -1), tAtras(`Coste de ventas (E) y otros gastos (G) con IVA × (1 + ${pctTxt(fGi)} × 21 %)`, D)] }; }
    if (k === "personal_iva_pct"){
      if (!R.biva) return { formula:"Faltan las vistas de facturas con IVA (migración 89).", tablas:[] };
      const porCta = () => { const vis = SP.cs.filter(c => Math.abs(SP.f.get(c) || 0) >= 0.5);
        const F = vis.map(c => ({ c:[nom(c), letraDe.get(c) || "", SP.f.get(c) || 0, SP.b.get(c) || 0, SP.g.get(c) || 0] }));
        F.push({ c:["Total", "", SP.tF, SP.tB, persT], tot:true });
        return { titulo:"Cuentas de personal con facturas", cols:[["Cuenta","t"],["Letra","t"],["Facturas","e"],["Con IVA español","e"],["Coste en la cuenta de resultados","e"]], filas:F }; };
      const T = tMeses("Por meses (pincha en las cabeceras para ver las cuentas)", [["Facturas con IVA","e"],["Coste de personal (D + F)","e"],["% con IVA","p"]],
        m => { const [, bm] = SP.mes(m), c2 = -(rp("D", m) + rp("F", m)); return [bm, c2, c2 ? bm / c2 : null]; }, todos, ["Total", () => [SP.tB, persT, gp]]);
      T.cab = { 1:porCta };
      return { formula:`Facturas de personal con IVA español / coste de personal (D + F) = ${eur(SP.tB)} / ${eur(persT)} = ${pctTxt(gp)}`, tablas:[T],
        nota:"Son sobre todo las facturas de ETT, que llevan IVA (a diferencia de las nóminas). En el presupuesto: IVA soportado = coste de personal × este % × 21 %; se paga con el personal y se deduce en la liquidación del mes siguiente." }; }
    if (k === "pers_dif_pct"){ const sp = -saldo(ES.pers, h), md = media(pers);
      return { formula:`Seguridad Social y retenciones pendientes / coste de personal medio mensual = ${eur(sp)} / ${eur(md)} = ${pctTxt(div(sp, md))}`,
        tablas:[tCtas("Pendiente de pago (cuentas 476 y 4751)", ES.pers, -1),
          tMeses("Coste de personal (D directo + F estructura)", [["D. Directo","e"],["F. Estructura","e"],["Total","e"]], m => [-rp("D", m), -rp("F", m), pers(m)], ms, ["Media", M => [null, null, md]])],
        nota:"La 4751 incluye también las retenciones de profesionales y alquileres, que se pagan con el mismo modelo." }; }
    if (k === "caja_min") return { formula:`Saldo medio de tesorería del año = ${eur(caja / h)} €, redondeado a miles = ${eur(Math.round(caja / h / 1000) * 1000)} €`,
      tablas:[tMeses("Tesorería a fin de mes (cuentas 57x)", [["Saldo","e"]], m => [saldo(ES.caja, m)], todos, ["Media", () => [caja / h]])] };
    if (k === "coste_circ_pct"){
      const F = []; let c2 = 0, s2 = 0;
      for (const t of R.tipos){
        const ctas = [...R.cuentas.values()].filter(c => c.deuda1 === "Circulante" && c.deuda2 === t.tipo).map(c => c.cuenta);
        let sm = 0; for (let m = 1; m <= h; m++) sm -= saldo(c => ctas.includes(c), m); sm /= h;
        const gasto = (t.cuentas_gasto || []).reduce((s3, c) => { const a = R.B.acu.get(c); return s3 + (a ? a[h] - a[0] : 0); }, 0);
        const sugT = sm > 0 ? gasto * 12 / h / sm : null, tasa = t.coste_pct != null ? +t.coste_pct / 100 : sugT;
        if (sm > 0){ c2 += tasa * sm; s2 += sm; }
        F.push({ c:[t.tipo, (t.cuentas_gasto || []).join(", ") || "—", sm, gasto, sugT, t.coste_pct != null ? +t.coste_pct / 100 : null, sm > 0 ? tasa : null] });
      }
      F.push({ c:["Media ponderada por el saldo medio", "", s2, null, null, null, s2 ? c2 / s2 : null], tot:true });
      return { formula:`Σ (coste de cada tipo × su saldo medio) / Σ saldos medios = ${eur(c2)} / ${eur(s2)} = ${s2 ? num(c2 / s2 * 100, 2) + " %" : "—"}`,
        tablas:[{ titulo:"Por tipo de línea (Finanzas › Tesorería › Financiación › Circulante)", cols:[["Tipo","t"],["Cuentas de gasto","t"],[`Saldo medio ene-${MES[h - 1]}`,"e"],["Gasto financiero","e"],["Coste sugerido","p"],["Coste aplicado","p"],["Coste usado","p"]], filas:F }],
        nota:"Coste sugerido de cada tipo = gasto financiero de sus cuentas, anualizado, / saldo medio. Si en Financiación hay un coste aplicado, se usa ese. Los tipos sin saldo medio no ponderan." }; }
    return null;
  }
}
const aplicada = (hip, sug, k) => hip && hip[k] != null && hip[k] !== "" ? +hip[k] : sug[k];

// Capex por líneas (una por inversión o proyecto, con su nota). Cada línea: importe total; los meses escritos a mano mandan y
// el resto del total se reparte a partes iguales entre los demás meses (sin total, solo cuentan los meses escritos).
// Al presupuesto solo pasa la suma de las líneas. Formato antiguo (capex_total / capex_mes / capex) = una línea sin nota.
export function capexLineas(hip){
  hip = hip || {};
  if (Array.isArray(hip.capex_lineas)) return hip.capex_lineas;
  const cm = hip.capex_mes || (Array.isArray(hip.capex) ? Object.fromEntries(hip.capex.map((v, i) => [i, v]).filter(([, v]) => +v)) : {});
  const tot = hip.capex_total != null && hip.capex_total !== "" ? +hip.capex_total : null;
  return tot != null || Object.keys(cm).length ? [{ nota:"", total:tot, mes:cm }] : [];
}
function repartoCapex(l, i0){
  const fijos = {}; for (const [k, v] of Object.entries(l.mes || {})) if (+k >= i0 && v != null && v !== "" && isFinite(+v)) fijos[+k] = +v;   // rolling forecast: los meses cerrados no llevan capex previsto
  const total = l.total != null && l.total !== "" ? +l.total : null;
  const libres = Array.from({ length:12 }, (_, i) => i).filter(i => i >= i0 && !(i in fijos)), sf = Object.values(fijos).reduce((a, b) => a + b, 0);
  const resto = total == null ? 0 : total - sf, cada = libres.length ? resto / libres.length : 0;
  const meses = Array.from({ length:12 }, (_, i) => i < i0 ? 0 : i in fijos ? fijos[i] : cada);
  return { meses, fijos, total, aviso: total != null && !libres.length && Math.abs(resto) >= 0.5 ? `los meses escritos suman ${eur(sf)} € y el total es ${eur(total)} €.` : total != null && resto < -0.5 ? `los meses escritos (${eur(sf)} €) superan el total (${eur(total)} €): el resto de meses sale en negativo.` : null };
}
export function capexMeses(hip, i0 = 0){
  const lineas = capexLineas(hip).map(l => ({ ...l, ...repartoCapex(l, i0) })), meses = Array(12).fill(0);
  for (const l of lineas) l.meses.forEach((v, i) => { meses[i] += v; });
  const av = lineas.map((l, k) => l.aviso ? `${l.nota || `Inversión ${k + 1}`}: ${l.aviso}` : null).filter(Boolean);
  return { meses, lineas, aviso: av.length ? av.join(" ") : null };
}
// Existencias a fin de mes escritas en la tabla «Existencias» (hip.exi_obj = { g:{t,v} para todos los meses, m:{mes:{t,v}} }):
// t = "p" (% sobre la cifra de negocio del año) o "a" (importe). Manda lo último: el mes sobre «todos los meses». Sin nada, días.
const exiObjMes = (hip, i) => { const e = (hip && hip.exi_obj) || {}, x = (e.m || {})[i] || e.g; return x && x.v != null && x.v !== "" && isFinite(+x.v) ? x : null; };

// Otras partidas de balance (hip.otras_lineas = [{ nota, cuenta, total, mes:{i:importe} }]): variación prevista del saldo de una
// cuenta que el motor no calcula (fianzas, capital, préstamos de socios, inversiones financieras…), con el signo del balance
// (+ aumenta la partida, sea de activo o de pasivo; − la reduce). Reparto como las inversiones: lo que no se escribe por meses,
// a partes iguales. La contrapartida es la tesorería (y, si falta, las líneas de circulante).
export const otrasLineas = hip => Array.isArray(hip && hip.otras_lineas) ? hip.otras_lineas : [];
export function otrasMeses(hip, i0 = 0){
  const lineas = otrasLineas(hip).map(l => ({ ...l, ...repartoCapex(l, i0) })), av = lineas.map((l, k) => l.aviso ? `${l.nota || l.cuenta || `Partida ${k + 1}`}: ${l.aviso}` : null).filter(Boolean);
  return { lineas, aviso: av.length ? av.join(" ") : null };
}
// Lado del balance de una cuenta (A activo / P patrimonio neto y pasivo) según el PGC
function ladoCuenta(c, como){ const B = balancePGC(new Map([[c, 1]]), { como }); for (const b of BAL) if ((B.det.get(b.id) || []).some(d => d.cuenta === c)) return b.lado; return /^1/.test(c) ? "P" : "A"; }
// Cuentas que mueve el propio motor (no se pueden prever a mano en «Otras partidas de balance»)
function cuentaCalculada(c, circSet, ops){
  return ES.cli(c) || ES.prov(c) || ES.acr(c) || ES.exi(c) || ES.pers(c) || ES.iva(c) || ES.is(c) || ES.caja(c) || circSet.has(c) || /^[67]/.test(c) || /^129/.test(c)
    || NOMBRES_PREV[c] != null || ops.some(o => (o.op.cuentas || []).includes(c));
}

// ---------- Motor mensual ----------
// pyg: { A..K: [12] } con el signo de la cuenta analítica (ingresos +, gastos −), sin J ni L.
// o (rolling forecast de Cierres): { desde: meses ya cerrados del mismo año (R.Y0 === Y), jl:true si pyg trae J y L }.
// Con «desde» se parte del balance real de ese mes sin cerrar el resultado (sigue siendo del año) y solo se prevén los meses
// que faltan; con «jl» los financieros y el impuesto son los de la cuenta de resultados que se pasa (no se recalculan).
export function motor(R, Y, pyg, hipIn, o = {}){
  const i0 = o.desde || 0, jl = !!o.jl;
  const sug = sugerencias(R), H = {}; for (const x of HIP) H[x.k] = aplicada(hipIn, sug, x.k) ?? 0;
  const capexM = capexMeses(hipIn, i0).meses;
  const iva = H.iva_pct / 100, nac = H.ventas_nac_pct / 100, gi = H.gastos_iva_pct / 100, gc = H.compras_iva_pct / 100, gp = (H.personal_iva_pct || 0) / 100;
  const L = k => pyg[k] || Array(12).fill(0);
  // Apertura: saldos del último mes cerrado; el resultado (cuentas 6 y 7 y 129) pasa a reservas o a resultados negativos
  const S0 = new Map();
  if (o.S0) for (const [c, v] of Object.entries(o.S0)){ if (Math.abs(+v) >= 0.005) S0.set(c, +v); }   // apertura = balance previsto a 31/12 (rolling forecast)
  else for (const [c, a] of R.B.acu) if (Math.abs(a[R.h]) >= 0.005) S0.set(c, a[R.h]);
  let resAnt = 0;
  if (!i0){ for (const [c, v] of [...S0]) if (/^[67]/.test(c) || /^129/.test(c)){ resAnt += v; S0.delete(c); }
    if (Math.abs(resAnt) >= 0.005) S0.set(resAnt > 0 ? "121000099" : "113000099", resAnt); }
  // Ajustes manuales de la apertura (saldo estimado a 31/12 por cuenta, debe +): solo valen sobre el cierre en que se hicieron
  const avisos = [], ajBase = `${R.Y0}-${R.h}`, AJ = hipIn && hipIn.apertura, ajOrig = new Map();
  if (AJ && AJ.ctas && Object.keys(AJ.ctas).length){
    if (AJ.base !== ajBase) avisos.push(`Hay ${Object.keys(AJ.ctas).length} ajustes manuales de la apertura hechos sobre otro cierre (${AJ.base}); no se aplican porque ya hay un cierre más reciente cargado. Revísalos en Balance o quítalos.`);
    else for (const [c, v] of Object.entries(AJ.ctas)){ ajOrig.set(c, S0.get(c) || 0); if (Math.abs(+v) < 0.005) S0.delete(c); else S0.set(c, +v); }
  }
  const tot = fn => { let s = 0; for (const [c, v] of S0) if (fn(c)) s += v; return s; };
  const mayor = (fn, def) => { let best = null, bv = -1; for (const [c, v] of S0) if (fn(c) && Math.abs(v) > bv){ best = c; bv = Math.abs(v); } return best || def; };
  const circSet = new Set([...R.cuentas.values()].filter(c => c.deuda1 === "Circulante").map(c => c.cuenta)); circSet.add("520900000");   // + la de previsión (apertura desde un rolling forecast)
  const cli0 = tot(ES.cli), exi0 = tot(ES.exi), prov0 = -tot(ES.prov), acr0 = -tot(ES.acr), pers0 = -tot(ES.pers), ivaPend0 = -tot(ES.iva), is0 = -tot(ES.is), caja0 = tot(ES.caja);
  const circ0 = -tot(c => circSet.has(c));
  const aCli = mayor(ES.cli, "430000000"), aExi = mayor(ES.exi, "300000000"), aProv = mayor(ES.prov, "400000000"), aAcr = mayor(ES.acr, "410000000"), aCaja = mayor(ES.caja, "572000000");
  // Préstamos: total por operación (del saldo contable) y reparto largo / corto según el cuadro
  const ops = R.ops.map(({ op, R:Q }) => {
    const lp = (op.cuentas || []).find(c => /^1/.test(c)), cp = (op.cuentas || []).find(c => /^5/.test(c));
    const t0 = -((op.cuentas || []).reduce((s, c) => s + (S0.get(c) || 0), 0));
    return { op, filas:Q.filas, lp, cp, tot:Math.max(0, t0), t0 };
  }).filter(o => o.lp || o.cp);
  // Otras partidas de balance: solo cuentas que el motor no calcula
  const OL = [];
  for (const l of otrasMeses(hipIn, i0).lineas){ const c = String(l.cuenta || "").trim();
    if (!/^\d{9}$/.test(c)) continue;
    if (cuentaCalculada(c, circSet, ops)){ avisos.push(`Resto de partidas de balance: la cuenta ${c} la calcula el presupuesto (clientes, proveedores, existencias, IVA, préstamos, circulante, tesorería o resultados) y no se aplica.`); continue; }
    OL.push({ ...l, cuenta:c, lado:ladoCuenta(c, R.como) }); }
  const otrasCum = new Map();
  const finMes = i => `${Y}-${String(i + 1).padStart(2, "0")}-31`, iniMes = i => `${Y}-${String(i + 1).padStart(2, "0")}-01`;
  const enMes = (f, i) => f.fecha >= iniMes(i) && f.fecha <= finMes(i);
  const venc12 = (o, i) => { const d = new Date(Date.UTC(Y, i + 1, 0)), k0 = d.toISOString().slice(0, 10), d1 = new Date(Date.UTC(Y + 1, i + 1, 0)).toISOString().slice(0, 10); return o.filas.filter(f => f.fecha > k0 && f.fecha <= d1).reduce((s, f) => s + (+f.capital || 0), 0); };

  // Saldos de clientes, proveedores y acreedores contando hacia atrás los días de cobro o pago sobre el flujo con IVA de
  // cada mes (decisión de Juan, 23/12/2026): 30 días = el flujo del mes; 45 = el del mes + la mitad del anterior; 60 = los dos
  // últimos meses… Los primeros meses del año toman los meses anteriores: los reales del último cierre y, si la apertura es
  // un rolling forecast guardado, sus meses previstos (así enero usa diciembre aunque no esté cerrado).
  const FR = flujosReales(R), hist = [];
  for (let m = 1; m <= R.h; m++) hist.push({ lab:`${MES[m - 1]} ${R.Y0} (real)`, A:FR.A[m] || 0, compras:FR.compras[m] || 0, ext:FR.ext[m] || 0 });
  const HR = o.hist && o.hist.pyg && R.h < 12 ? o.hist : null;
  if (HR){
    let exiH = 0; for (const [c, a] of R.B.acu) if (ES.exi(c)) exiH += a[R.h];
    let exi31 = 0; for (const [c, v] of Object.entries(HR.saldos || {})) if (ES.exi(c)) exi31 += +v || 0;
    const dEx = (exi31 - exiH) / (12 - R.h);   // variación de existencias del rolling forecast, a partes iguales
    for (let m = R.h + 1; m <= 12; m++){ const g = k => +((HR.pyg[k] || [])[m - 1]) || 0;
      hist.push({ lab:`${MES[m - 1]} ${R.Y0} (rolling forecast)`, A:g("A"), compras:-g("C") + dEx, ext:-(g("E") + g("G")) }); }
  } else if (R.h < 12 && !i0 && !o.hist) avisos.push(`Días de cobro y pago: el último cierre de ${R.Y0} llega a ${MESL[R.h - 1]}; para contar hacia atrás desde enero se toma ${MESL[R.h - 1]} como el mes anterior. ${(R.rf || []).length ? `Hay ${R.rf.length === 1 ? "un rolling forecast guardado" : `${R.rf.length} rolling forecast guardados`} (${R.rf.map(x => (x.modo === "ppto" ? "sobre presupuesto" : "con datos actuales") + (x.c31.calculado ? `, ${new Date(x.c31.calculado).toLocaleDateString("es-ES")}` : "")).join("; ")}), pero el presupuesto no lo usa: en el presupuesto, pestaña «Balance y tesorería», elígelo en «Balance de partida (apertura)».` : `Guarda un rolling forecast en Finanzas › Cierres internos y elígelo en el presupuesto («Balance y tesorería» › «Balance de partida (apertura)») para usar los meses que faltan.`}`);
  const hv = { v:hist.map(x => [x.lab, x.A * (1 + nac * iva)]), cm:hist.map(x => [x.lab, x.compras * (1 + gc * iva)]), ex:hist.map(x => [x.lab, x.ext * (1 + gi * iva)]) }, ult = {};
  let mesLab = "";
  // Añade el flujo del mes y devuelve el saldo: los días se cuentan hacia atrás, 30 por mes
  const atras = (k, x, dias) => { hv[k].push([mesLab, x]); let rem = Math.max(0, dias || 0), sal = 0; const partes = [];
    for (let j = hv[k].length - 1; j >= 0 && rem > 1e-6; j--){ const fr = Math.min(30, rem) / 30, [l, val] = hv[k][j]; sal += val * fr; partes.push([l, val, fr]); rem -= 30; }
    while (rem > 1e-6 && hv[k].length){ const fr = Math.min(30, rem) / 30, [l, val] = hv[k][0]; sal += val * fr; partes.push([l + " (repetido: no hay meses anteriores)", val, fr]); rem -= 30; }
    ult[k] = partes; return sal; };
  const consumoMedio = -L("C").reduce((s, x) => s + (x || 0), 0) / 12;   // existencias objetivo sobre el consumo medio del año
  const ventasAno = L("A").reduce((s, x) => s + (x || 0), 0);              // o, si se escriben, % sobre la cifra de negocio del año o importe
  let ivaLiqAnt = { apertura:true, total:ivaPend0 };   // lo que se liquida en enero: el IVA pendiente de la apertura
  const meses = []; let cli = cli0, exi = exi0, prov = prov0, acr = acr0, pers = pers0, ivaPend = ivaPend0, isNuevo = 0, caja = caja0, circ = circ0;
  let capexCum = 0, hCum = 0, amCum = 0, baiCum = 0; const P = {};   // PyG acumulada por cuenta de previsión
  const addP = (c, v) => { P[c] = (P[c] || 0) + v; };
  for (let i = i0; i < 12; i++){
    const A = L("A")[i], Bi = L("B")[i], C = L("C")[i], Dd = L("D")[i], E = L("E")[i], F = L("F")[i], G = L("G")[i], Hh = L("H")[i], I = L("I")[i], K = L("K")[i];
    const f = {}; mesLab = `${MES[i]} ${Y}`;
    // Ventas y cobros
    const ventasIva = A * (1 + nac * iva), rep = A * nac * iva, cliN = atras("v", ventasIva, H.dias_cobro), bCli = H.dias_cobro ? cliN / H.dias_cobro * 30 : 0;
    f.cobros = ventasIva - (cliN - cli); f.d = { cobA:A, cobIva:rep, cobVar:-(cliN - cli), cliIni:cli, cliFin:cliN }; cli = cliN;
    // Existencias, compras y pagos a proveedores
    const eo = exiObjMes(hipIn, i), exiN = eo ? (eo.t === "p" ? ventasAno * eo.v / 100 : +eo.v) : consumoMedio * H.dias_exist / 30;
    const exiTxt = !eo ? `Existencias = consumo medio mensual del año × días de existencias / 30 = ${eur(consumoMedio)} × ${num(H.dias_exist, 0)} / 30 = ${eur(exiN)}`
      : eo.t === "p" ? `Existencias = ${num(+eo.v, 1)} % de la cifra de negocio del año (${eur(ventasAno)}) = ${eur(exiN)} (escrito en la tabla «Existencias»)` : `Existencias = ${eur(exiN)} (importe escrito en la tabla «Existencias»)`;
    const consumo = -C, compras = consumo + exiN - exi; exi = exiN;
    const sopC = compras * gc * iva, provN = atras("cm", compras + sopC, H.dias_prov), bProv = H.dias_prov ? provN / H.dias_prov * 30 : 0;
    f.pagosProv = -(compras + sopC - (provN - prov)); Object.assign(f.d, { prCons:-consumo, prExi:-(compras - consumo), prIva:-sopC, prVar:provN - prov }); prov = provN;
    // Coste de ventas y otros gastos de explotación (acreedores)
    const ext = -(E + G), sopG = ext * gi * iva, acrN = atras("ex", ext + sopG, H.dias_acr), bAcr = H.dias_acr ? acrN / H.dias_acr * 30 : 0;
    f.pagosAcr = -(ext + sopG - (acrN - acr)); Object.assign(f.d, { acE:E, acG:G, acIva:-sopG, acVar:acrN - acr }); acr = acrN;
    // Personal: lo del mes menos lo que queda pendiente (Seguridad Social y retenciones) más lo pendiente del mes anterior
    const cp = -(Dd + F), persN = cp * H.pers_dif_pct / 100;
    const sopP = cp * gp * iva;
    f.pagosPers = -(cp + sopP - (persN - pers)); Object.assign(f.d, { peD:Dd, peF:F, peIva:-sopP, peVar:persN - pers }); pers = persN;
    // Inversiones (con IVA) y trabajos para el inmovilizado
    const capex = capexM[i], sopK = capex * iva; f.capex = -(capex + sopK); capexCum += capex; hCum += Hh; amCum += I;
    // IVA: la liquidación del mes anterior se paga este mes; si sale a compensar, se arrastra
    let pagoIva = 0, arrastre = 0; if (ivaPend > 0) pagoIva = ivaPend; else arrastre = ivaPend;
    f.iva = -pagoIva; Object.assign(f.d, { ivaLiq:ivaLiqAnt, kCap:-capex, kIva:-sopK });
    ivaPend = rep - sopC - sopG - sopK - sopP + arrastre; ivaLiqAnt = { rep, sop:-(sopC + sopG + sopK + sopP), arr:arrastre, total:ivaPend };
    // Impuesto del año anterior: en julio
    f.is = i === 6 ? -is0 : 0;
    // Otros ingresos y extraordinarios: al contado
    f.otros = Bi + K;
    // Financieros: intereses de los préstamos según sus cuadros y coste del circulante sobre el dispuesto del mes anterior
    let intP = 0, capP = 0;
    f.d.ops = [];
    for (const o of ops){ let c2 = 0, i2 = 0; for (const r of o.filas) if (enMes(r, i)){ i2 += r.int || 0; c2 += +r.capital || 0; } c2 = Math.min(o.tot, c2); o.tot -= c2; capP += c2; intP += i2; f.d.ops.push({ id:o.op.id, nombre:o.op.nombre, int:-i2, cap:-c2 }); }
    const intC = jl ? -(L("J")[i] || 0) - intP : Math.max(0, circ) * H.coste_circ_pct / 100 / 12, J = jl ? (L("J")[i] || 0) : -(intP + intC);
    f.intereses = J; f.intP = -intP; f.intC = -intC;
    f.prestamos = -capP;
    // Resultado e impuesto del año (se devenga sobre el resultado acumulado; no baja de cero)
    const bai = A + Bi + C + Dd + E + F + G + Hh + I + J + K; baiCum += bai;
    // Impuesto provisional: sobre el resultado acumulado menos las bases negativas que se pueden compensar
    const binComp = compBIN(baiCum, H), isAcum = jl ? isNuevo - (L("L")[i] || 0) : (Math.max(0, baiCum) - binComp) * H.is_pct / 100, Lm = -(isAcum - isNuevo); isNuevo = isAcum;
    // Tesorería antes de las líneas de circulante y cuadre con la tesorería mínima
    f.explotacion = f.cobros + f.pagosProv + f.pagosAcr + f.pagosPers + f.iva + f.is + f.otros;
    f.libre = f.explotacion + f.capex;
    // Otras partidas de balance: el aumento de un activo consume tesorería y el de un pasivo la aporta
    f.d.otras = OL.map(l => { const v = l.meses[i] || 0, dd = l.lado === "A" ? v : -v; if (dd) otrasCum.set(l.cuenta, (otrasCum.get(l.cuenta) || 0) + dd); return -dd; });
    f.otrasBal = f.d.otras.reduce((a, b) => a + b, 0);
    f.necesidad = f.libre + f.intereses + f.prestamos + f.otrasBal;
    let cajaN = caja + f.necesidad, dCirc = 0;
    if (cajaN < H.caja_min){ dCirc = H.caja_min - cajaN; }
    else if (circ > 0){ dCirc = -Math.min(cajaN - H.caja_min, circ); }
    circ += dCirc; cajaN += dCirc; f.circulante = dCirc; f.cajaIni = caja; caja = cajaN; f.cajaFin = caja; f.circFin = circ;
    // PyG del mes en cuentas de previsión (debe +)
    const imp = new Map(); const pm = (c, v) => { if (Math.abs(v) >= 0.005){ imp.set(c, (imp.get(c) || 0) + v); addP(c, v); } };
    pm("700000000", -A); pm("759000000", -Bi); pm("600000000", -C); pm("640000000", -(Dd + F)); pm("629000000", -(E + G)); pm("730000000", -Hh);
    pm("681000000", -I); pm("662000000", -J); if (K >= 0) pm("778000000", -K); else pm("678000000", -K); pm("630000000", -Lm);
    // Saldos a fin de mes
    const s = new Map(S0);
    const sumar = (c, v) => s.set(c, (s.get(c) || 0) + v);
    sumar(aCli, cli - cli0); sumar(aExi, exi - exi0); sumar(aProv, -(prov - prov0)); sumar(aAcr, -(acr - acr0)); sumar(aCaja, caja - caja0);
    for (const c of [...s.keys()]) if (ES.pers(c) || ES.iva(c) || circSet.has(c) || (ES.is(c) && i >= 6 && i0 <= 6 && c !== "475200099")) s.delete(c);
    if (pers) s.set("476000000", -pers);
    if (ivaPend > 0) s.set("475000000", -ivaPend); else if (ivaPend < 0) s.set("470000000", -ivaPend);
    if (isNuevo) s.set("475200099", -isNuevo);
    if (capexCum + hCum) s.set("213000099", capexCum + hCum);
    if (amCum) s.set("281300099", amCum);
    if (circ) s.set("520900000", -circ);
    for (const o of ops){
      const c12 = Math.min(o.tot, venc12(o, i));
      if (o.lp) s.set(o.lp, -(o.tot - (o.cp ? c12 : 0))); if (o.cp) s.set(o.cp, -(o.lp ? c12 : o.tot));
    }
    for (const [c, d] of otrasCum) s.set(c, (s.get(c) || 0) + d);
    for (const [c, v] of Object.entries(P)) s.set(c, (i0 ? S0.get(c) || 0 : 0) + v);   // a mitad de año, el real del año + lo previsto
    // Control: la suma de saldos (debe − haber) tiene que ser cero
    let cuadre = 0; for (const v of s.values()) cuadre += v;
    meses.push({ i, s, imp, f, J, L:Lm, otras:new Map(otrasCum), bai, cuadre, circ, caja, cli, exi, exiTxt, prov, acr, ventasIva, compras: compras + sopC, ext: ext + sopG, bCli, bProv, bAcr, bExi:consumoMedio,
      x:{ mv:{ v:ult.v, cm:ult.cm, ex:ult.ex }, A, nac, iva, gi, gc, gp, consumo, compras, sopC, sopG, sopK, sopP, ext, rep, arrastre, pagoIva, ivaPend, cp, persN:pers, capexCum, hCum, amCum, baiCum, binComp, isAcum:isNuevo, intC, circIni:circ - dCirc, dCirc,
        ops:ops.map(o => ({ op:o.op, lp:o.lp, cp:o.cp, tot:o.tot, c12:Math.min(o.tot, venc12(o, i)) })) } });
  }
  let cuadre0 = 0; for (const v of S0.values()) cuadre0 += v;
  if (Math.abs(cuadre0) > 1 && !ajOrig.size) avisos.push(`El balance de partida no cuadra (diferencia ${eur(cuadre0)} €): revisa la carga del cierre ${R.Y0}.`);
  const como = R.como, B0 = balancePGC(S0, { como }), BM = meses.map(m => balancePGC(m.s, { como }));
  const nombres = c => NOMBRES_PREV[c] || (R.cuentas.get(c) || {}).nombre || "";
  // Rolling forecast: meses reales del año (0 = 31/12 del año anterior, 1..i0 = cierres) con su balance, su PyG (6 y 7) y tesorería
  let pre = null;
  if (i0){
    pre = { B:[], imp:[], caja:[], circ:[], s:[] };
    for (let k = 0; k <= i0; k++){
      const sk = new Map(); for (const [c, a] of R.B.acu) if (Math.abs(a[k]) >= 0.005) sk.set(c, a[k]);
      pre.s.push(sk); pre.B.push(balancePGC(sk, { como:R.como, cierreAnterior: k === 0 }));
      const im = new Map(); if (k) for (const [c, a] of R.B.acu) if (/^[67]/.test(c) && Math.abs(a[k] - a[k - 1]) >= 0.005) im.set(c, a[k] - a[k - 1]);
      pre.imp.push(im);
      let cj = 0, ci = 0; for (const [c, v] of sk){ if (ES.caja(c)) cj += v; if (circSet.has(c)) ci -= v; } pre.caja.push(cj); pre.circ.push(ci);
    }
  }
  // Bases negativas: pendientes al acabar el año = las del principio − compensadas + la base negativa del año (para el año siguiente)
  const baiAno = meses.length ? meses[meses.length - 1].x.baiCum : 0, binComp = jl ? 0 : compBIN(baiAno, H), binFin = Math.max(0, H.bin_pend || 0) - binComp + Math.max(0, -baiAno);
  return { binComp, binFin, pre, ventasAno, consumoMedio, aperturaRF:!!o.S0, i0, n:meses.length, jl, R, Y, H, sug, capexM, S0, B0, BM, meses, avisos, nombres, circ0, caja0, ops, resAnt, ajOrig, ajBase, cuadre0, aCaja, aCli, aExi, aProv, aAcr, cli0, exi0, prov0, acr0, circSet, OL, P0:{ pers0, ivaPend0, is0 } };
}

// ---------- Ratios ----------
function ratios(B, m, ebitdaAnual){
  const v = id => B.val.get(id) || 0;
  const deuda = v("PNC.II") + v("PNC.III") + v("PNC.VII") + v("PC.III") + v("PC.IV") + v("PC.VII");
  const dfn = deuda - v("B.VII") - v("B.V");
  const nof = v("B.II") + v("B.III") + v("B.VI") - v("PC.V") - v("PC.VI");
  const ent = v("PNC.II.2") + v("PC.III.2");   // deudas con entidades de crédito (préstamos, pólizas, descuento, confirming…)
  return { fm: v("B") - v("PC"), nof, dfn, deuda, ent, otraDeuda: deuda - ent, liqT: v("B.VII") + v("B.V"), dfnEbitda: ebitdaAnual > 0 ? dfn / ebitdaAnual : null, autonomia: v("PNP") ? v("PN") / v("PNP") : null,
    liquidez: v("PC") ? v("B") / v("PC") : null, endeud: v("PN") ? (v("PNC") + v("PC")) / v("PN") : null,
    dCobro: m && m.ventasIva ? m.cli / m.ventasIva * 30 : null };
}

// Filas de ratios en dos grupos (liquidez y endeudamiento), con su cálculo. todos = balances de cada columna;
// ventas[j] = cifra de negocio anual con la que se compara la NOF; ebs[j] = EBITDA anual de cada columna
function filasRatios(todos, ventas, ebs, ebTxt){
  const RT = todos.map((b, j) => ratios(b, null, ebs[j])), v = k => RT.map(r => r[k]);
  const nofV = RT.map((r, j) => ventas[j] ? r.nof / ventas[j] : null);
  const B = j => todos[j], g = (j, id) => B(j).val.get(id) || 0, bl = id => { const b = BAL.find(x => x.id === id); return b ? b.lab : id; };
  const vacio = todos.map(() => null);
  const F = [
    { key:"r|liq0", niv:0, lab:"Liquidez", vals:vacio, cls:"wk" },
    { key:"r|fm", niv:1, lab:"Fondo de maniobra (activo corriente − pasivo corriente)", vals:v("fm"), rojo: x => x < 0,
      calc: j => ({ formula:[`Activo corriente − pasivo corriente = ${eur(g(j, "B"))} − ${eur(g(j, "PC"))} = ${eur(RT[j].fm)}`] }) },
    { key:"r|nof", niv:1, lab:"NOF (existencias + deudores − acreedores comerciales)", vals:v("nof"),
      calc: j => ({ formula:[`Existencias + deudores + periodificaciones de activo − acreedores comerciales − periodificaciones de pasivo = ${eur(RT[j].nof)}`], filas:[...["B.II","B.III","B.VI"].map(id => [bl(id), g(j, id)]), ...["PC.V","PC.VI"].map(id => ["− " + bl(id), -g(j, id)]), ["NOF", RT[j].nof, 1]] }) },
    { key:"r|nofv", niv:1, lab:"NOF sobre ventas", vals:nofV, fmt:"pct",
      calc: j => ventas[j] ? { formula:[`NOF / cifra de negocio del año = ${eur(RT[j].nof)} / ${eur(ventas[j])} = ${num(nofV[j] * 100, 1)} %`], nota:"Lo que hay que financiar del circulante por cada euro vendido en el año." } : null },
    { key:"r|liq", niv:1, lab:"Liquidez (activo corriente / pasivo corriente)", vals:v("liquidez"), fmt:"x", rojo: x => x != null && x < 1,
      calc: j => ({ formula:[`Activo corriente / pasivo corriente = ${eur(g(j, "B"))} / ${eur(g(j, "PC"))} = ${num(RT[j].liquidez, 2)}`] }) },
    { key:"r|end0", niv:0, lab:"Endeudamiento", vals:vacio, cls:"wk" },
    { key:"r|ent", niv:1, lab:"Deuda con entidades de crédito (préstamos y líneas de circulante)", vals:v("ent"),
      calc: j => ({ formula:[`Deudas con entidades de crédito a largo + a corto plazo = ${eur(g(j, "PNC.II.2"))} + ${eur(g(j, "PC.III.2"))} = ${eur(RT[j].ent)}`] }) },
    { key:"r|otd", niv:1, lab:"Otra deuda financiera (arrendamiento financiero, grupo, otros pasivos financieros)", vals:v("otraDeuda"),
      calc: j => ({ formula:[`Deuda financiera − deuda con entidades de crédito = ${eur(RT[j].deuda)} − ${eur(RT[j].ent)} = ${eur(RT[j].otraDeuda)}`], filas:[["PNC.II.1","PNC.II.3","PNC.II.4","PNC.II.5","PNC.III","PNC.VII","PC.III.1","PC.III.3","PC.III.4","PC.III.5","PC.IV","PC.VII"].map(id => [bl(id), g(j, id)]).filter(x => Math.abs(x[1]) >= 0.5)].flat() }) },
    { key:"r|liqT", niv:1, lab:"− Tesorería e inversiones financieras a corto plazo", vals:RT.map(r => -r.liqT),
      calc: j => ({ formula:[`Efectivo + inversiones financieras a corto plazo = ${eur(g(j, "B.VII"))} + ${eur(g(j, "B.V"))} = ${eur(RT[j].liqT)}`] }) },
    { key:"r|dfn", niv:1, lab:"Deuda financiera neta (negativa = caja neta)", vals:v("dfn"), cls:"cie-calc",
      calc: j => ({ formula:[`Deuda con entidades de crédito + otra deuda financiera − tesorería = ${eur(RT[j].ent)} + ${eur(RT[j].otraDeuda)} − ${eur(RT[j].liqT)} = ${eur(RT[j].dfn)}`], nota: RT[j].dfn < 0 ? "Negativa: hay más tesorería que deuda financiera (caja neta)." : null }) },
    { key:"r|dfe", niv:1, lab:`DFN / EBITDA${ebTxt ? " " + ebTxt : ""}`, vals:RT.map(r => r.dfn > 0 ? r.dfnEbitda : null), fmt:"x", rojo: x => x != null && x > 4,
      calc: j => RT[j].dfn > 0 ? { formula:[`Deuda financiera neta / EBITDA = ${eur(RT[j].dfn)} / ${eur(ebs[j])} = ${num(RT[j].dfnEbitda, 2)}`] } : { formula:["Con caja neta (deuda financiera neta negativa) el ratio no tiene lectura: se deja en blanco."] } },
    { key:"r|aut", niv:1, lab:"Autonomía financiera (patrimonio neto / total)", vals:v("autonomia"), fmt:"pct", rojo: x => x != null && x < 0.2,
      calc: j => ({ formula:[`Patrimonio neto / (patrimonio neto + pasivo) = ${eur(g(j, "PN"))} / ${eur(g(j, "PNP"))} = ${num(RT[j].autonomia * 100, 1)} %`] }) },
    { key:"r|endr", niv:1, lab:"Endeudamiento (pasivo / patrimonio neto)", vals:v("endeud"), fmt:"x",
      calc: j => ({ formula:[`(Pasivo no corriente + pasivo corriente) / patrimonio neto = (${eur(g(j, "PNC"))} + ${eur(g(j, "PC"))}) / ${eur(g(j, "PN"))} = ${num(RT[j].endeud, 2)}`] }) },
  ];
  return F;
}
// ---------- Evolución de la deuda: préstamos (según sus cuadros), circulante, otra deuda financiera, tesorería y DFN ----------
// cols: [{ lab, cls, ops:[{ id, nombre, tot }], circ, B (balance PGC), txt (cuándo) }]
function filasDeuda(cols){
  const ids = []; for (const c of cols) for (const o of c.ops) if (!ids.some(x => x.id === o.id)) ids.push({ id:o.id, nombre:o.nombre });
  const pres = c => c.ops.reduce((a, o) => a + (o.tot || 0), 0), banc = c => pres(c) + Math.max(0, c.circ || 0);
  const R = cols.map(c => ratios(c.B, null, 0));
  const F = [
    { key:"d|pre", niv:0, lab:"Préstamos (pendiente según su cuadro)", vals:cols.map(pres), cls:"wk" },
    ...ids.map(o => ({ key:"d|op|" + o.id, niv:1, lab:o.nombre, vals:cols.map(c => (c.ops.find(x => x.id === o.id) || {}).tot || 0), cls:"cie-lin",
      calc: j => ({ formula:[`Capital pendiente de ${o.nombre} ${cols[j].txt} según su cuadro de amortización (Finanzas › Tesorería › Financiación) = ${eur((cols[j].ops.find(x => x.id === o.id) || {}).tot || 0)}`] }) })),
    { key:"d|cir", niv:0, lab:"Líneas de circulante dispuestas (pólizas, descuento, confirming…)", vals:cols.map(c => Math.max(0, c.circ || 0)), cls:"wk",
      calc: j => ({ formula:[`Dispuesto ${cols[j].txt} = ${eur(Math.max(0, cols[j].circ || 0))}. Es la partida de cuadre: se dispone lo que falta para no bajar de la tesorería mínima y se devuelve con los excedentes.`] }) },
    { key:"d|ban", niv:0, lab:"Deuda bancaria (préstamos + circulante)", vals:cols.map(banc), cls:"cie-calc",
      calc: j => ({ formula:[`Préstamos + circulante = ${eur(pres(cols[j]))} + ${eur(Math.max(0, cols[j].circ || 0))} = ${eur(banc(cols[j]))}`] }) },
    { key:"d|otr", niv:0, lab:"Otra deuda financiera (sin cuadro de amortización)", vals:cols.map((c, j) => R[j].deuda - banc(c)),
      calc: j => ({ formula:[`Deuda financiera del balance − deuda bancaria = ${eur(R[j].deuda)} − ${eur(banc(cols[j]))} = ${eur(R[j].deuda - banc(cols[j]))}`], nota:"Lo que el balance recoge como deuda financiera y no es un préstamo con cuadro ni una línea de circulante. Se mantiene salvo que se prevea en «Resto de partidas de balance»." }) },
    { key:"d|tot", niv:0, lab:"Deuda financiera total", vals:R.map(r => r.deuda), cls:"cie-calc" },
    { key:"d|liq", niv:0, lab:"− Tesorería e inversiones financieras a corto plazo", vals:R.map(r => -r.liqT) },
    { key:"d|dfn", niv:0, lab:"Deuda financiera neta (negativa = caja neta)", vals:R.map(r => r.dfn), cls:"cie-calc",
      calc: j => ({ formula:[`Deuda financiera total − tesorería = ${eur(R[j].deuda)} − ${eur(R[j].liqT)} = ${eur(R[j].dfn)}`] }) },
  ];
  return F;
}
const opsApertura = M => M.ops.map(o => ({ id:o.op.id, nombre:o.op.nombre, tot:Math.max(0, o.t0) }));
const opsMes = m => (m.x && m.x.ops || []).map(o => ({ id:o.op.id, nombre:o.op.nombre, tot:o.tot }));
const DEU_NOTA = "Préstamos: capital pendiente según los cuadros de amortización. Circulante: lo dispuesto de las líneas, que cuadran la tesorería. Otra deuda financiera: el resto de la deuda financiera del balance. Deuda financiera neta = deuda financiera total − tesorería e inversiones financieras a corto plazo (negativa = caja neta). Pincha en un importe para ver el cálculo.";
function vistaDeuda(box, M, Y){
  const cols = [{ lab:"Apert.", cls:"cie-acu", ops:opsApertura(M), circ:M.circ0, B:M.B0, txt:"en la apertura" },
    ...M.meses.map((m, j) => ({ lab:`${MES[m.i]} ${String(Y).slice(2)}`, ops:opsMes(m), circ:m.circ, B:M.BM[j], txt:`a fin de ${MESL[m.i]} ${Y}` }))];
  tabla(box, null, cols, filasDeuda(cols), { lab0:"Evolución de la deuda (saldo a fin de mes)" });
  box.append(el("p","hint", DEU_NOTA));
}
function vistaDeudaProy(box, Ms, A, nota){
  const M0 = Ms[0], cols = [{ lab:`31/12/${String(A[0] - 1).slice(2)} (apert.)`, cls:"cie-acu", ops:opsApertura(M0), circ:M0.circ0, B:M0.B0, txt:`a 31/12/${A[0] - 1}` },
    ...Ms.map((M, k) => { const m = M.meses[M.meses.length - 1]; return { lab:`31/12/${String(A[k]).slice(2)}`, ops:opsMes(m), circ:m.circ, B:finAnio(M), txt:`a 31/12/${A[k]}` }; })];
  tabla(box, null, cols, filasDeuda(cols), { lab0:"Evolución de la deuda (saldo a 31/12)" });
  nota(DEU_NOTA);
}
const RAT_NOTA = "Pincha en cualquier importe para ver el cálculo. Liquidez: fondo de maniobra, necesidades operativas de fondos (NOF) y su peso sobre la cifra de negocio del año, y liquidez. Endeudamiento: deuda con entidades de crédito, otra deuda financiera y tesorería, que dan la deuda financiera neta (negativa = caja neta), y su relación con el EBITDA y el patrimonio. Los días de cobro, pago y existencias no se repiten aquí: son los de las hipótesis. En rojo: fondo de maniobra negativo, liquidez < 1, DFN/EBITDA > 4 y autonomía < 20 %.";

// ---------- Tabla mensual con grupos desplegables (misma presentación que el Resumen) ----------
function tabla(box, titulo, cols, filas, opts = {}){
  if (titulo) box.append(el("h3","pto-h3", titulo));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pto-bal"); w.append(t);
  if (/^Balance/.test(opts.lab0 || "")) t.dataset.xniv = "2";   // Excel: el balance se ve hasta las partidas del PGC (I., II.…); las cuentas, agrupadas
  const hr = el("tr"); hr.append(el("th",null, opts.lab0 || ""));
  for (const c of cols) hr.append(el("th","n" + (c.cls ? " " + c.cls : ""), c.lab));
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  let oculto = null;
  filas.forEach((f, i) => {
    const niv = f.niv; if (oculto != null && niv > oculto) return; oculto = null;
    const hijos = filas[i + 1] && filas[i + 1].niv > niv;
    const ab = hijos ? (S.ab.has(f.key) ? S.ab.get(f.key) : niv < S.def) : true;
    const tr = el("tr", f.cls || null), td = el("td"); td.style.paddingLeft = (8 + 16 * niv + (hijos ? 0 : 24)) + "px";
    if (hijos){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab));
      b.addEventListener("click", () => { S.ab.set(f.key, !ab); render(); }); td.append(b); }
    td.append(document.createTextNode(f.lab)); if (f.nota) td.append(el("small","cie-nota", f.nota)); tr.append(td);
    f.vals.forEach((v, j) => { const c = cols[j] || {}; const fmt = f.fmt || c.fmt; const td2 = el("td","n" + (c.cls ? " " + c.cls : "") + (f.rojo && f.rojo(v) ? " pto-rojo" : "") + (j === 0 && f.aj ? " pto-aj" : "") + (j === 0 && f.ed0 ? " pto-ed0" : ""),
      v == null || !isFinite(v) ? "" : fmt === "x" ? num(v, 2) : fmt === "pct" ? num(v * 100, 1) + " %" : fmt === "dias" ? num(v, 0) : eur(v));
      if (j === 0 && f.aj) td2.title = f.aj;
      if (!(j === 0 && f.ed0) && v != null && isFinite(v) && Math.abs(v) >= 0.005){ const cf = calcDe(filas, i, j, cols, opts);
        if (cf){ td2.classList.add("pto-calc"); if (!td2.title) td2.title = "Pincha para ver el cálculo"; td2.addEventListener("click", () => dlgCalc(f.lab, (cols[j] || {}).lab, v, cf, fmt)); } }
      if (j === 0 && f.ed0){ if (!f.aj) td2.title = "Pincha para cambiar el saldo de apertura"; td2.addEventListener("click", () => { if (td2.querySelector("input")) return;
        const i = el("input"); i.type = "text"; i.inputMode = "decimal"; i.value = eur(v || 0); td2.textContent = ""; td2.append(i); i.focus(); i.select();
        let hecho = false; const fin = async ok => { if (hecho) return; hecho = true; if (!ok){ render(); return; } const n = i.value.trim() === "" ? 0 : parseNum(i.value); if (Number.isNaN(n)){ toast("Escribe un importe"); render(); return; } await f.ed0(n); };
        i.addEventListener("keydown", e => { if (e.key === "Enter") fin(true); else if (e.key === "Escape") fin(false); }); i.addEventListener("blur", () => fin(true)); }); }
      tr.append(td2); });
    tb.append(tr); if (hijos && !ab) oculto = niv;
  });
  box.append(w);
}
// Cálculo de una celda: el de la fila (calc) o, si es un grupo, la suma de sus líneas (solo si de verdad es su suma)
function calcDe(filas, i, j, cols, opts){
  const f = filas[i];
  if (f.calc){ const r = f.calc(j); if (r) return r; }
  const hijas = [], nh = filas[i + 1] && filas[i + 1].niv > f.niv ? filas[i + 1].niv : null; for (let k = i + 1; nh != null && k < filas.length && filas[k].niv > f.niv; k++) if (filas[k].niv === nh) hijas.push(filas[k]);
  if (!hijas.length || f.fmt) return null;
  const vs = hijas.map(h => [h.lab, h.vals[j] || 0]).filter(x => Math.abs(x[1]) >= 0.005), t = vs.reduce((a, x) => a + x[1], 0);
  if (Math.abs(t - (f.vals[j] || 0)) > 0.5) return null;
  return { formula:`Suma de sus ${vs.length} líneas = ${vs.map(x => eur(x[1])).join(" + ").replace(/\+ -/g, "− ")} = ${eur(t)}`, filas:[...vs, ["Total", t, 1]] };
}
function dlgCalc(lab, col, v, C, fmt){
  let dlg = document.getElementById("dlgPtoSug"); if (dlg) dlg.remove(); dlg = el("dialog"); dlg.id = "dlgPtoSug"; dlg.style.maxWidth = "min(900px, 96vw)"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; dlg.append(f);
  const vt = fmt === "x" ? num(v, 2) : fmt === "pct" ? num(v * 100, 1) + " %" : fmt === "dias" ? num(v, 0) + " días" : eur(v) + " €";
  f.append(el("h2",null, lab), el("p","sub", `${col || ""} · ${vt}`));
  for (const fo of [].concat(C.formula || [])) f.append(el("p","pto-formula", fo));
  if (C.filas && C.filas.length){
    const w = el("div","tblwrap"), t = el("table","tbl pto-dtab"); w.append(t);
    const hr = el("tr"); hr.append(el("th",null,"Concepto"), el("th","n","Importe")); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    for (const [a, b, tot, ty] of C.filas){ const tr = el("tr", tot ? "wk" : null); tr.append(el("td",null,a), el("td","n", b == null ? "" : ty === "p" ? num(b, 2) + " %" : ty === "d" ? num(b, 0) : ty === "x" ? num(b, 4) : eur(b))); tb.append(tr); }
    f.append(w);
  }
  if (C.nota) f.append(el("p","hint", C.nota));
  const a = el("div","actions"), ok = el("button","btn primary","Cerrar"); a.append(ok); f.append(a);
  dlg.showModal();
}

// Explicación del saldo contado hacia atrás (clientes, proveedores, acreedores): partes = [[mes, flujo, fracción]]
function atrasTxt(partes, tit, dias, nombre){
  const p = partes || [], t = p.reduce((a, [, v, f]) => a + v * f, 0);
  const fr = f => `${num(f * 30, 0)}/30`;   // días del mes que quedan en el saldo
  return { t, formula:`${nombre} = ${tit.charAt(0).toLowerCase() + tit.slice(1)} de los últimos ${num(dias, 0)} días, contando hacia atrás desde el mes (30 días por mes) = ${p.map(([, v, f]) => f < 1 ? `${eur(v)} × ${fr(f)}` : eur(v)).join(" + ") || "0"} = ${eur(t)}`,
    filas:[...p.map(([l, v, f]) => [`${tit} ${l}${f < 1 ? ` × ${fr(f)} días` : ""}`, v * f]), ["Saldo", t, 1]] };
}
// ---------- Matemática de cada saldo previsional (debe +). Devuelve { formula, filas, nota } ----------
function explicaSaldo(M, c, i){
  const m = M.meses[i];
  if (m && m.real) return { formula:[`Saldo real del cierre de ${MESL[m.i]} ${M.Y} (Finanzas › Cierres).`] };
  const x = m.x, H = M.H, vIni = M.S0.get(c) || 0, v = m.s.get(c) || 0, mes = `${MESL[m.i]} ${M.Y}`;
  const ap = (nombre, calc, calc0) => ({ formula:[`Saldo = saldo de apertura de la cuenta + (${nombre} calculado − ${nombre} de apertura) = ${eur(vIni)} + (${eur(calc)} − ${eur(calc0)}) = ${eur(vIni + calc - calc0)}`] });
  if (c === M.aCli){ const md = atrasTxt(x.mv.v, "Ventas con IVA", H.dias_cobro, "Saldo de clientes");
    const r = ap("saldo de clientes", m.cli, M.cli0);
    r.formula.unshift(md.formula,
      `Ventas con IVA del mes = cifra de negocio × (1 + % ventas en España × IVA) = ${eur(x.A)} × (1 + ${num(x.nac * 100, 1)} % × ${num(x.iva * 100, 0)} %)`);
    r.filas = md.filas; r.nota = "Es la cuenta de clientes con más saldo: recoge todo el cambio del saldo de clientes; las demás 430-435 se quedan como en la apertura."; return r; }
  if (c === M.aExi){ const r = ap("saldo de existencias", m.exi, M.exi0);
    r.formula.unshift(m.exiTxt);
    r.nota = "Consumo medio mensual = consumos (C) del año / 12. Si en la tabla «Existencias» de las hipótesis se escribe un % o un importe, manda eso. Las compras del mes = consumo + variación de existencias."; return r; }
  if (c === M.aProv){ const md = atrasTxt(x.mv.cm, "Compras con IVA", H.dias_prov, "Saldo de proveedores"); const r = ap("saldo de proveedores", m.prov, M.prov0);
    r.formula = [md.formula,
      `Saldo de la cuenta (haber −) = ${eur(vIni)} − (${eur(m.prov)} − ${eur(M.prov0)}) = ${eur(v)}`];
    r.filas = md.filas; r.nota = `Compras del mes = consumo + variación de existencias = ${eur(x.compras)}; con IVA × (1 + ${num(x.gc * 100, 1)} % con IVA × ${num(x.iva * 100, 0)} %).`; return r; }
  if (c === M.aAcr){ const md = atrasTxt(x.mv.ex, "Gastos con IVA", H.dias_acr, "Saldo de acreedores");
    return { formula:[md.formula,
      `Saldo de la cuenta (haber −) = ${eur(vIni)} − (${eur(m.acr)} − ${eur(M.acr0)}) = ${eur(v)}`], filas:md.filas }; }
  if (c === M.aCaja) return { formula:[`Tesorería a fin de mes = tesorería al inicio + excedente o necesidad del mes + disposición de circulante = ${eur(m.f.cajaIni)} + ${eur(m.f.necesidad)} + ${eur(m.f.circulante)} = ${eur(m.f.cajaFin)}`,
      `Saldo de la cuenta = ${eur(vIni)} + (${eur(m.f.cajaFin)} − ${eur(M.caja0)}) = ${eur(v)}`], nota:"El detalle del excedente o necesidad está en la vista Tesorería (pincha en sus importes)." };
  if (c === "476000000") return { formula:[`Pendiente de pago (S. Social y retenciones) = coste de personal del mes × % pendiente = ${eur(x.cp)} × ${num(H.pers_dif_pct, 1)} % = ${eur(x.persN)}`] };
  if (c === "475000000" || c === "470000000") return { formula:[`IVA del mes = repercutido − soportado de compras − de gastos − de inversiones − de personal (ETT) + a compensar de meses anteriores = ${eur(x.rep)} − ${eur(x.sopC)} − ${eur(x.sopG)} − ${eur(x.sopK)} − ${eur(x.sopP || 0)} + ${eur(x.arrastre)} = ${eur(x.ivaPend)}`,
      x.ivaPend > 0 ? "Sale a pagar: va a la 475 y se paga el mes siguiente." : "Sale a compensar: va a la 470 y se descuenta en la siguiente liquidación."] };
  if (c === "475200099") return { formula:[`Impuesto sobre beneficios del año = (resultado antes de impuestos acumulado − bases negativas compensadas) × tipo = (${eur(Math.max(0, x.baiCum))} − ${eur(x.binComp || 0)}) × ${num(H.is_pct, 1)} % = ${eur(x.isAcum)}`,
    `Bases negativas compensadas = mín(pendientes ${eur(H.bin_pend || 0)}; máx(${num(H.bin_lim_pct, 0)} % del resultado acumulado; hasta ${eur(H.bin_min || 0)} en todo caso)) = ${eur(x.binComp || 0)}`],
    nota:"Impuesto provisional: no incluye otros ajustes fiscales (deterioros de participaciones, gastos no deducibles…) ni deducciones. Baños 10 tributa en un grupo fiscal: la compensación real se hace en el grupo." };
  if (c === "213000099") return { formula:[`Inversiones acumuladas del año = capex acumulado + trabajos para el inmovilizado acumulados = ${eur(x.capexCum)} + ${eur(x.hCum)} = ${eur(v)}`] };
  if (c === "281300099") return { formula:[`Amortización acumulada del año = suma de la amortización (I) del presupuesto hasta ${mes} = ${eur(-v)}`] };
  if (c === "520900000") return { formula:[`Circulante dispuesto = dispuesto al inicio del mes + disposición (+) o devolución (−) = ${eur(x.circIni)} + ${eur(x.dCirc)} = ${eur(-v)}`], nota:`Se dispone lo necesario para que la tesorería no baje de ${eur(H.caja_min)} € y se devuelve con los excedentes.` };
  const o = x.ops.find(o => o.lp === c || o.cp === c);
  if (o){ const lp = o.lp && o.cp ? o.tot - o.c12 : o.tot;
    return { formula:[`Pendiente de ${o.op.nombre} a fin de mes (según su cuadro) = ${eur(o.tot)}`, o.lp && o.cp ? (c === o.cp ? `Corto plazo = capital que vence en los 12 meses siguientes = ${eur(o.c12)}` : `Largo plazo = pendiente − corto plazo = ${eur(o.tot)} − ${eur(o.c12)} = ${eur(lp)}`) : "Todo el pendiente va a esta cuenta."] }; }
  if (/^[67]/.test(c)){ const L = { "700":"A. Cifra de negocio", "759":"B. Otros ingresos", "600":"C. Consumos", "640":"D + F. Personal", "629":"E + G. Coste de ventas y otros gastos", "730":"H. Trabajos para el inmovilizado", "681":"I. Amortización", "662":"J. Gastos financieros", "778":"K. Extraordinarios", "678":"K. Extraordinarios", "630":"L. Impuesto sobre beneficios" }[c.slice(0, 3)] || "";
    const ms = M.meses.slice(0, i + 1).filter(mm => !mm.real).map(mm => [`${MES[mm.i]} ${M.Y}`, -(mm.imp.get(c) || 0)]).filter(y => Math.abs(y[1]) >= 0.005);
    if (M.i0){ const r0 = -(M.S0.get(c) || 0); return { formula:[`Real del año hasta ${MESL[M.i0 - 1]} + previsión hasta ${mes} = ${eur(r0)} + ${eur(-v - r0)} = ${eur(-v)}`], filas:[[`Real ene-${MES[M.i0 - 1]}`, r0], ...ms, ["Acumulado", -v, 1]], nota:"Importes con el signo de la cuenta de resultados (ingresos +, gastos −); en el balance va al resultado del ejercicio." }; }
    return { formula:[`Cuenta de resultados acumulada del año (${L}) hasta ${mes} = ${eur(-v)}`], filas:[...ms, ["Acumulado", -v, 1]], nota:"Importes con el signo de la cuenta de resultados (ingresos +, gastos −); en el balance va al resultado del ejercicio." }; }
  if (M.proy && (c === "121000099" || c === "113000099")) return { formula:[`Resultados de años anteriores (los del cierre y los previstos hasta ${M.R.Y0}), acumulados en ${c === "121000099" ? "resultados negativos de ejercicios anteriores" : "reservas"} = ${eur(-v)}. El de ${M.R.Y0} se traspasa al abrir ${M.Y}.`] };
  if (c === "213000098" || c === "281300098") return { formula:[`${c === "213000098" ? "Inversiones (capex y trabajos para el inmovilizado)" : "Amortización"} de los años anteriores de la proyección, acumulada a 31/12/${M.R.Y0} = ${eur(c === "281300098" ? -v : v)}. No se mueve en el año.`] };
  if (c === "121000099" || c === "113000099") return { formula:[`Resultado de ${M.R.Y0} (cuentas 6, 7 y 129 del cierre) traspasado a ${c === "121000099" ? "resultados negativos de ejercicios anteriores" : "reservas"} = ${eur(-v)}`] };
  if (m.otras && m.otras.has(c)){ const ls = (M.OL || []).filter(l => l.cuenta === c);
    return { formula:[`Saldo = saldo de apertura + variaciones previstas en «Resto de partidas de balance» hasta ${mes} = ${eur(vIni)} + ${eur(m.otras.get(c))} = ${eur(v)}`],
      filas: ls.map(l => [`${l.nota || "Sin nota"} (año)`, l.meses.reduce((a, b) => a + b, 0)]), nota:"Importes de las líneas con el signo del balance (+ aumenta la partida). En el cálculo del saldo van con el signo contable (debe +, haber −)." }; }
  if (M.ajOrig.has(c)) return { formula:[`Saldo de apertura cambiado a mano: ${eur(vIni)} (en el cierre ${eur(M.ajOrig.get(c))}). El presupuesto no la mueve.`] };
  if (ES.is(c) && m.i < 6) return { formula:[`Impuesto sobre beneficios de ${M.R.Y0} pendiente: mantiene el saldo de apertura (${eur(vIni)}) hasta que se paga en julio.`] };
  if (ES.pers(c) || ES.iva(c) || M.circSet.has(c) || ES.is(c)) return { formula:[`Se liquida con la previsión (cuentas «previsión»): saldo ${eur(v)}.`] };
  return { formula:[`El presupuesto no mueve esta cuenta: mantiene el saldo de apertura (${eur(vIni)}).`] };
}

function botonesGrupos(ctl){
  const acc = el("div","acc");
  const todo = S.def >= 99, b = el("button","btn small", todo ? "Agrupar todo" : "Desplegar todo"); b.type = "button";   // un solo botón que cambia
  b.addEventListener("click", () => { S.ab = new Map(); S.def = todo ? 1 : 99; render(); });
  acc.append(b); ctl.append(acc);
}

// Olvida lo leído del cierre de un año (p. ej. al guardar un rolling forecast): se vuelve a leer, con los rolling forecast al día
export function olvidarBase(Y){ S.base.delete(Y); }
// Ejecuta fn con todas las tablas de balance desplegadas (para exportar a Excel con todo el detalle agrupado por niveles)
export function conBalDesplegado(fn){ const g = { def:S.def, ab:S.ab }; S.def = 99; S.ab = new Map(); try { return fn(); } finally { S.def = g.def; S.ab = g.ab; } }
// ---------- Exportación: pinta una vista concreta (con todo desplegado si se pide) en el contenedor dado ----------
export const VISTAS_BAL = [["hip","Hipótesis"],["bal","Balance"],["tes","Tesorería"],["eoaf","EOAF"],["deu","Deuda"],["rat","Ratios"]];
export async function pintarParaExportar(box, ctx, vista, todo){
  const Y0 = ctx.D.p.anio - 1;
  if (!S.base.has(Y0)){ cargarBase(Y0); for (let k = 0; k < 60 && !S.base.has(Y0); k++) await new Promise(r => setTimeout(r, 250)); }
  const g = { vista:S.vista, def:S.def, ab:S.ab };
  S.vista = vista; if (todo){ S.def = 99; S.ab = new Map(); }
  try { tabBalance(box, ctx); } finally { S.vista = g.vista; S.def = g.def; S.ab = g.ab; }
}

// ---------- Pantalla ----------
// ctx: { D (presupuesto cargado), pyg (A..K por meses, sin J ni L), puedeEd, guardarHip(patch), guardarCalc(j, l, aplicadas) }
export function tabBalance(box, ctx){
  const p = ctx.D.p, Y = p.anio, Y0 = Y - 1, R = S.base.get(Y0);
  if (!R){ cargarBase(Y0); box.append(el("div","card empty",`Cargando el cierre de ${Y0} y la financiación…`)); return; }
  if (R.error){ box.append(el("div","card empty", "No se han podido cargar los datos reales (hace falta permiso de Cierres): " + (R.msg || ""))); return; }
  if (R.sinCierre){ box.append(el("div","card empty", `No hay cierre de ${Y0} cargado en Finanzas › Cierres: es el balance de partida del presupuesto ${Y}.`)); return; }
  const hip = (ctx.D.bal && ctx.D.bal.hip) || {};
  // Apertura: último cierre o el balance previsto a 31/12 de un rolling forecast de Cierres (hip.apertura_rf = "modo|presupuesto")
  const rfs = R.rf || [], rfSel = hip.apertura_rf ? rfs.find(x => `${x.modo}|${x.presupuesto_id}` === hip.apertura_rf) : null;
  const M = motor(R, Y, ctx.pyg, hip, rfSel ? { S0:rfSel.c31.saldos, hist:rfSel.c31 } : {});
  // Guarda los financieros (J), el impuesto (L) y las hipótesis aplicadas para la cuenta de resultados del presupuesto
  const J = M.meses.map(m => Math.round(m.J * 100) / 100), Lr = M.meses.map(m => Math.round(m.L * 100) / 100);
  const ap = {}; for (const x of HIP) ap[x.k] = M.H[x.k];
  const prev = ctx.D.bal || {}, igual = (a, b) => Array.isArray(a) && a.length === 12 && a.every((x, i) => Math.abs((+x || 0) - b[i]) < 0.01);
  if (ctx.puedeEd && !S.guardando && (!igual(prev.j_mes, J) || !igual(prev.l_mes, Lr) || !prev.hip || !prev.hip.aplicadas || Math.abs((+prev.hip.aplicadas.rappel_pct || 0) - ap.rappel_pct) > 1e-6)){
    S.guardando = true; ctx.guardarCalc(J, Lr, ap).finally(() => { S.guardando = false; });
  }
  const h = R.h, apLab = rfSel ? `rolling forecast ${rfSel.modo === "ppto" ? "sobre presupuesto" : "con datos actuales"}${rfSel.c31.presupuesto ? ` (${rfSel.c31.presupuesto})` : ""} a 31/12/${Y0} (real hasta ${MESL[(rfSel.c31.H || 1) - 1]})` : `Cierre ${MESL[h - 1]} ${Y0}`;
  { // Selector de la apertura
    const ca = el("div","ctrl pto-ap-sel"), sel = el("select"); sel.dataset.k = "pto-aprf";
    sel.append(new Option(`Último cierre (${MESL[h - 1]} ${Y0})`, ""));
    for (const x of rfs) sel.append(new Option(`Rolling forecast ${x.modo === "ppto" ? "sobre presupuesto" : "con datos actuales"}${x.c31.presupuesto ? ` · ${x.c31.presupuesto}` : ""} (31/12/${Y0}, guardado ${x.c31.calculado ? new Date(x.c31.calculado).toLocaleDateString("es-ES") : ""})`, `${x.modo}|${x.presupuesto_id}`));
    sel.value = rfSel ? hip.apertura_rf : ""; sel.disabled = !ctx.puedeEd || !rfs.length;
    sel.title = rfs.length ? "Balance del que parte el presupuesto: el del último cierre o el previsto a 31/12 de un rolling forecast de Finanzas › Cierres internos" : `No hay rolling forecast de ${Y0} con balance guardado (se fija con «Guardar cambios» en Finanzas › Cierres internos › Rolling forecast)`;
    sel.addEventListener("change", () => ctx.guardarHip({ apertura_rf: sel.value || null }));
    const fa = el("div","fld"); fa.append(el("span",null,"Balance de partida (apertura)"), sel); ca.append(fa); box.append(ca);
    if (hip.apertura_rf && !rfSel) box.append(el("p","cie-aviso","El rolling forecast elegido como apertura ya no tiene balance guardado: se usa el último cierre."));
    if (rfSel && !rfSel.c31.pyg) box.append(el("p","cie-aviso",`El rolling forecast elegido se guardó antes de que se guardaran sus meses previstos, así que para contar los días de cobro y pago se toma ${MESL[h - 1]} como el mes anterior a enero. Para usar diciembre: en Finanzas › Cierres internos › Rolling forecast, elige «${rfSel.modo === "ppto" ? "Sobre presupuesto" : "Con datos actuales"}» y pulsa «Guardar cambios».`));
    if (rfSel && (rfSel.c31.H || 0) < h) box.append(el("p","cie-aviso",`El rolling forecast elegido se guardó con real hasta ${MESL[(rfSel.c31.H || 1) - 1]} y ya está cargado ${MESL[h - 1]}: ábrelo en Finanzas › Cierres internos › Rolling forecast y pulsa «Guardar cambios» para actualizarlo.`));
  }
  box.append(el("p","hint pto-bal-ref", `Balance de partida: ${apLab}${!rfSel && R.fichero ? ` (${R.fichero})` : ""}${!rfSel && h < 12 ? `. Mientras no se cargue diciembre de ${Y0}, se toma como si fuera el 31/12/${Y0}; al cargarlo se actualiza solo` : ""}. El resultado de ${Y0} pasa a ${M.resAnt > 0 ? "resultados negativos de ejercicios anteriores" : "reservas"}.`));
  for (const a of M.avisos) box.append(el("p","cie-aviso", a));
  // KPIs
  const ultimo = M.BM[11], r12 = ratios(ultimo, M.meses[11], ebitda(ctx.pyg)), r0 = ratios(M.B0, null, ebitda(ctx.pyg));
  const maxCirc = Math.max(...M.meses.map(m => m.circ)), mMax = M.meses.findIndex(m => m.circ === maxCirc);
  const res = M.meses.reduce((s, m) => s + m.bai + m.L, 0);
  const k = el("div","kpis");
  const kpi = (t, v, d, mal) => { const c = el("div","kpi" + (mal ? " bad" : "")); c.append(el("small",null,t), el("b",null,v)); if (d) c.append(el("span","delta" + (d.c ? " " + d.c : ""), d.t)); return c; };
  const dv = (a, b, inv) => { const x = a - b; return { t:`${x > 0 ? "+" : ""}${eur(x) || "0"} € frente a la apertura`, c: Math.abs(x) < 0.5 ? "" : (x > 0) !== !!inv ? "up" : "down" }; };
  k.append(kpi(`Resultado ${Y}`, eur(res) + " €", null, res < 0),
    kpi(`Fondo de maniobra · dic ${Y}`, eur(r12.fm) + " €", dv(r12.fm, r0.fm), r12.fm < 0),
    kpi(`Deuda financiera neta · dic ${Y}`, eur(r12.dfn) + " €", dv(r12.dfn, r0.dfn, true)),
    kpi("Máximo dispuesto de circulante", eur(maxCirc) + " €", { t: `${MESL[mMax]}${R.limPool ? ` · límite del pool ${eur(R.limPool)} €` : ""}`, c: R.limPool && maxCirc > R.limPool ? "down" : "" }, R.limPool && maxCirc > R.limPool));
  box.append(k);
  if (R.limPool && maxCirc > R.limPool) box.append(el("p","cie-aviso", `La necesidad de circulante supera el límite del pool (${eur(R.limPool)} € según el CRM Financiero) en ${M.meses.filter(m => m.circ > R.limPool).map(m => MES[m.i]).join(", ")}.`));
  // Vistas
  const ctl = el("div","ctrl"), sg = el("div","seg");
  for (const [v, t] of VISTAS_BAL){ const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", String(S.vista === v)); b.addEventListener("click", () => { S.vista = v; render(); }); sg.append(b); }
  const fl = el("div","fld"); fl.append(el("span",null,"Vista"), sg); ctl.append(fl);
  if (S.vista !== "hip") botonesGrupos(ctl);
  box.append(ctl);
  const colsM = [{ lab:`Apert.`, cls:"cie-acu" }, ...MES.map(m => ({ lab:`${m} ${String(Y).slice(2)}` }))];
  if (S.vista === "hip") vistaHip(box, ctx, M, R);
  else if (S.vista === "bal") vistaBal(box, M, colsM, ctx);
  else if (S.vista === "tes") vistaTes(box, M, Y, R, ctx.nodos);
  else if (S.vista === "eoaf") vistaEoaf(box, M, Y);
  else if (S.vista === "deu") vistaDeuda(box, M, Y);
  else vistaRat(box, M, Y, ctx.pyg, R);
}
function ebitda(pyg){ let s = 0; for (const k of ["A","B","C","D","E","F","G","H"]) s += (pyg[k] || []).reduce((a, b) => a + (b || 0), 0); return s; }

function vistaHip(box, ctx, M, R){
  const hip = (ctx.D.bal && ctx.D.bal.hip) || {}, ed = ctx.puedeEd;
  const w = el("div","tblwrap"), t = el("table","tbl pto-hip"); w.append(t);
  const hr = el("tr"); for (const [x, n] of [["Hipótesis",0],["Aplicada",1],["Unidad",0],[`Sugerida (real ${R.Y0} ene-${MES[R.h - 1]})`,1],["Cómo se calcula la sugerida",0]]) hr.append(el("th", n ? "n" : null, x));
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  for (const [glab, xs] of porGrupos(HIP.filter(x => !(M.jl && (x.k === "coste_circ_pct" || x.k === "is_pct" || /^bin_/.test(x.k)))))){   // rolling forecast: financieros e impuesto vienen de su cuenta de resultados
  filaGrupo(tb, glab, 5);
  for (const x of xs){
    const tr = el("tr"), propia = hip[x.k] != null && hip[x.k] !== "";
    const td = el("td","n");
    if (ed){ const i = el("input","pin pin-s"); i.value = fmtHip(x, M.H[x.k]); i.dataset.k = "hip-" + x.k; i.title = propia ? "Valor escrito a mano: bórralo para usar el sugerido" : "Valor sugerido: escribe otro para cambiarlo";
      if (!propia) i.classList.add("pto-sug");
      i.addEventListener("change", async () => { const v = i.value.trim() === "" ? null : parseNum(i.value); if (Number.isNaN(v)){ toast("Escribe un número"); return; } await ctx.guardarHip({ [x.k]:v }); });
      td.append(i); }
    else td.textContent = fmtHip(x, M.H[x.k]);
    const ts = el("td","n");
    if (M.sug[x.k] == null){ ts.textContent = "sin datos"; if (R.ivaErr && /iva_pct$/.test(x.k) && x.k !== "iva_pct"){ ts.textContent = "no se han podido leer las facturas"; ts.title = R.ivaErr; ts.classList.add("pto-rojo"); } }
    else { const lk = el("a","pto-ir-lk", fmtHip(x, M.sug[x.k])); lk.href = "#"; lk.title = "Ver de dónde sale el dato"; lk.addEventListener("click", e => { e.preventDefault(); dlgDetalle(x, M); }); ts.append(lk); }
    if (ed && propia){ const b = el("button","btn small","Usar"); b.type = "button"; b.title = "Volver al valor sugerido"; b.addEventListener("click", () => ctx.guardarHip({ [x.k]:null })); ts.append(" ", b); }
    tr.append(el("td",null,x.lab), td, el("td","pto-u", x.u), ts, el("td","pto-como", x.como)); tb.append(tr);
  }
  }
  if (!M.jl){ const tr = el("tr","pry-bres"); tr.append(el("td",null,"Bases negativas compensadas en el año"), el("td","n", eur(M.binComp) || "0"), el("td","pto-u","€"), el("td"), el("td","pto-como",`Quedan ${eur(M.binFin) || "0"} € para el año siguiente (pendientes − compensadas + base negativa del año). Ver el cálculo en el saldo de la cuenta 475200099 (Balance).`)); tb.append(tr); }
  filaGrupo(tb, "Resto de balance: inversiones, existencias y resto de partidas (en las tablas de abajo)", 5);
  box.append(w);
  tablaCapex(box, ctx, M, R, hip, ed);
  tablaExi(box, ctx, M, R, hip, ed);
  tablaOtras(box, ctx, M, R, hip, ed);
  box.append(el("p","hint", "Las inversiones se pagan en el mes, con IVA (que se recupera en la liquidación). Su amortización no se calcula aparte: la de la cuenta de resultados es la de la pestaña «Amortizaciones y extraordinarios». Los valores en gris son los sugeridos; al escribir otro se guarda y manda ese (bórralo o pulsa «Usar» para volver al sugerido). Los gastos financieros (J) y el impuesto (L) que salen de aquí se llevan a la cuenta de resultados del presupuesto."));
}

// Inversiones (capex) por líneas: una por proyecto con su nota; todos los meses (los cerrados, con el real y sin editar)
function tablaCapex(box, ctx, M, R, hip, ed){
  const i0 = M.i0, CX = capexMeses(hip, i0), LS = capexLineas(hip);
  const guardarL = ls => ctx.guardarHip({ capex_lineas:ls, capex_total:null, capex_mes:null, capex:null });
  const copia = () => LS.map(l => ({ nota:l.nota || "", total:l.total ?? null, mes:{ ...(l.mes || {}) } }));
  const hx = el("div","pto-capex-h"); hx.append(el("h3","pto-h3","Inversiones (capex), sin IVA"));
  if (ed){ const b = el("button","btn small","+ Añadir inversión"); b.type = "button"; b.title = "Añade una línea de inversión (proyecto) con su nota";
    b.addEventListener("click", () => guardarL([...copia(), { nota:"", total:null, mes:{} }])); hx.append(b); }
  box.append(hx);
  const w = el("div","tblwrap pto-capex-w"), t = el("table","tbl pto-capex"); w.append(t);
  const h = el("tr"); h.append(el("th",null,"Inversión / proyecto (nota)"), el("th","n cie-acu", i0 ? (i0 === 11 ? "Total dic" : `Total ${MES[i0]}-dic`) : "Total año"));
  MES.forEach((m, i) => h.append(el("th","n" + (i < i0 ? " pto-mcerr" : ""), `${m}${i < i0 ? " real" : ""}`))); if (ed) h.append(el("th"));
  t.createTHead().append(h); const tb = t.createTBody();
  const pin = (v, cls, k, title, fn) => { const x = el("input","pin pin-s" + (cls ? " " + cls : "")); x.value = v == null || Math.abs(v) < 0.5 ? "" : eur(v); x.dataset.k = k; x.title = title;
    x.addEventListener("change", async () => { const n = x.value.trim() === "" ? null : parseNum(x.value); if (Number.isNaN(n)){ toast("Escribe un importe"); return; } await fn(n); }); return x; };
  // Real de los meses cerrados (rolling forecast): variación del inmovilizado bruto (20-23)
  if (i0){ const tr = el("tr","pto-mcerr"), re = Array(12).fill(0);
    for (const [c, a] of R.B.acu) if (/^2[0-3]/.test(c)) for (let k = 1; k <= i0; k++) re[k - 1] += a[k] - a[k - 1];
    const tl = el("td",null,"Real (inmovilizado 20-23)"); tl.title = "Real de los meses cerrados: variación del inmovilizado bruto (cuentas 20-23); incluye altas y bajas"; tr.append(tl, el("td","n cie-acu", ""));
    re.forEach((v, i) => tr.append(el("td","n", i < i0 ? eur(v) : ""))); if (ed) tr.append(el("td")); tb.append(tr); }
  CX.lineas.forEach((l, k) => {
    const tr = el("tr"), tn = el("td","pto-capex-nota");
    if (ed){ const it = el("input","pin-t"); it.value = l.nota || ""; it.placeholder = "Proyecto o nota…"; it.dataset.k = "capex-nota-" + k;
      it.addEventListener("change", () => { const ls = copia(); ls[k].nota = it.value.trim(); guardarL(ls); }); tn.append(it); }
    else tn.textContent = l.nota || `Inversión ${k + 1}`;
    tn.title = l.nota || ""; tr.append(tn);
    const tt = el("td","n cie-acu"), sum = l.meses.reduce((a, c) => a + c, 0);
    if (ed){ const x = pin(l.total, null, `capex-total-${k}`, "Importe total: lo que no esté escrito a mano en un mes se reparte a partes iguales entre los meses que faltan", n => { const ls = copia(); ls[k].total = n; return guardarL(ls); }); x.placeholder = eur(sum) || "0"; tt.append(x); }
    else tt.textContent = eur(sum);
    tr.append(tt);
    l.meses.forEach((v, i) => { const td = el("td","n" + (i < i0 ? " pto-mcerr" : ""));
      if (i >= i0 && ed){ const fijo = i in l.fijos;
        td.append(pin(v, fijo ? null : "pto-sug", `capex-${k}-${i}`, fijo ? "Escrito a mano: bórralo para que vuelva al reparto" : "Reparto del total: escribe un importe para fijar este mes", n => { const ls = copia(); if (n == null) delete ls[k].mes[i]; else ls[k].mes[i] = n; return guardarL(ls); })); }
      else if (i >= i0) td.textContent = eur(v);
      tr.append(td); });
    if (ed){ const ta = el("td","pto-capex-acc");
      if (Object.keys(l.fijos).length){ const b = el("button","btn small","↺"); b.type = "button"; b.title = "Reparto constante: borra los meses escritos a mano y reparte el total a partes iguales";
        b.addEventListener("click", () => { const ls = copia(); ls[k].total = l.total == null ? sum : l.total; ls[k].mes = {}; guardarL(ls); }); ta.append(b); }
      const bx = el("button","btn small","×"); bx.type = "button"; bx.title = "Quitar esta inversión";
      bx.addEventListener("click", () => { const ls = copia(); ls.splice(k, 1); guardarL(ls); }); ta.append(bx); tr.append(ta); }
    tb.append(tr);
  });
  if (!CX.lineas.length){ const tr = el("tr"), td = el("td","pto-vacio", ed ? "Sin inversiones previstas: pulsa «+ Añadir inversión»." : "Sin inversiones previstas."); td.colSpan = 14 + (ed ? 1 : 0); tr.append(td); tb.append(tr); }
  if (CX.lineas.length > 1 || i0){ const tr = el("tr","wk"); tr.append(el("td",null,"Total inversiones previstas"), el("td","n cie-acu", eur(CX.meses.reduce((a, c) => a + c, 0)) || "0"));
    CX.meses.forEach((v, i) => tr.append(el("td","n", i < i0 ? "" : eur(v)))); if (ed) tr.append(el("td")); tb.append(tr); }
  box.append(w);
  if (CX.aviso) box.append(el("p","cie-aviso", CX.aviso));
  box.append(el("p","hint", `Una línea por inversión o proyecto, con su nota (al ${i0 ? "rolling forecast" : "presupuesto"} solo pasa el total). Escribe el total de la línea y se reparte a partes iguales entre los meses${i0 ? " que faltan" : ""}; si escribes el importe de un mes, queda fijo (en negro) y el resto del total se reparte entre los demás (en gris); borra el mes para que vuelva al reparto.${i0 ? " Los meses cerrados muestran el real y no se pueden cambiar." : ""}`));
}
// Otras partidas de balance: una línea por variación prevista (cuenta, nota, total y reparto por meses como las inversiones)
function tablaOtras(box, ctx, M, R, hip, ed){
  const i0 = M.i0, OX = otrasMeses(hip, i0), LS = otrasLineas(hip);
  const guardarL = ls => ctx.guardarHip({ otras_lineas:ls });
  const copia = () => LS.map(l => ({ cuenta:l.cuenta || "", nota:l.nota || "", total:l.total ?? null, mes:{ ...(l.mes || {}) } }));
  const hx = el("div","pto-capex-h"); hx.append(el("h3","pto-h3","Resto de partidas de balance"));
  if (ed){ const b = el("button","btn small","+ Añadir otra cuenta"); b.type = "button"; b.title = "Para una cuenta que no está en la apertura (p. ej. una fianza o un préstamo de socios nuevos)";
    b.addEventListener("click", () => guardarL([...copia(), { cuenta:"", nota:"", total:null, mes:{} }])); hx.append(b); }
  box.append(hx);
  // Cuentas que se pueden prever: las que no calcula el presupuesto
  const dl = el("datalist"); dl.id = "pto-otras-ctas";
  const cand = new Set([...M.S0.keys(), ...R.cuentas.keys()].filter(c => /^[1-5]/.test(c) && !cuentaCalculada(c, M.circSet, M.ops)));
  for (const c of [...cand].sort()){ const o = el("option"); o.value = c; o.label = `${c} · ${M.nombres(c)}`; dl.append(o); }
  box.append(dl);
  const w = el("div","tblwrap pto-capex-w"), t = el("table","tbl pto-capex pto-otras"); w.append(t);
  const h = el("tr"); h.append(el("th",null,"Cuenta"), el("th",null,"Nota"), el("th","n","Saldo apert."), el("th","n cie-acu", i0 ? `Variación ${MES[i0]}-dic` : "Variación año"));
  MES.forEach((m, i) => h.append(el("th","n" + (i < i0 ? " pto-mcerr" : ""), m))); h.append(el("th","n cie-acu","Saldo dic")); if (ed) h.append(el("th"));
  t.createTHead().append(h); const tb = t.createTBody();
  const ncol = 17 + (ed ? 1 : 0);
  const pin = (v, cls, k, title, fn) => { const x = el("input","pin pin-s" + (cls ? " " + cls : "")); x.value = v == null || Math.abs(v) < 0.5 ? "" : eur(v); x.dataset.k = k; x.title = title;
    x.addEventListener("change", async () => { const n = x.value.trim() === "" ? null : parseNum(x.value); if (Number.isNaN(n)){ toast("Escribe un importe"); return; } await fn(n); }); return x; };
  // Una fila por cuenta del balance de partida que el presupuesto no calcula (agrupadas por partida del PGC), con sus
  // variaciones si las hay; las cuentas añadidas a mano que no están en la apertura van al final
  const usadas = new Set();
  const fila = (c, k, lado) => {   // k = índice de la línea en otras_lineas, o null si la cuenta aún no tiene variación
    const l = k == null ? null : OX.lineas[k], tr = el("tr"), ok = /^\d{9}$/.test(c), calc = ok && cuentaCalculada(c, M.circSet, M.ops);
    lado = lado || (ok ? ladoCuenta(c, R.como) : null);
    const tc = el("td","pto-otras-cta");
    if (k != null && !M.S0.has(c) && ed){ const ic = el("input","pin-t"); ic.value = c; ic.placeholder = "Cuenta (9 dígitos)"; ic.setAttribute("list", dl.id); ic.inputMode = "numeric"; ic.dataset.k = "otras-cta-" + k;
      ic.addEventListener("change", () => { const v = ic.value.trim().split(/\s/)[0]; if (v && !/^\d{9}$/.test(v)){ toast("La cuenta tiene que tener 9 dígitos"); ic.value = c; return; } const ls = copia(); ls[k].cuenta = v; guardarL(ls); }); tc.append(ic);
      if (ok){ const sm = el("small","pto-desc", M.nombres(c) || ""); sm.style.display = "block"; tc.append(sm); } }
    else tc.textContent = ok ? `${c} · ${M.nombres(c) || ""}` : c;
    if (calc){ const sm = el("small","pto-rojo", "La calcula el presupuesto: no se aplica"); sm.style.display = "block"; tc.append(sm); }
    const tn = el("td","pto-capex-nota");
    if (ed){ const it = el("input","pin-t"); it.value = l ? l.nota || "" : ""; it.placeholder = "Qué es…"; it.dataset.k = `otras-nota-${c}-${k ?? "n"}`;
      it.addEventListener("change", () => { const ls = copia(); if (k == null) ls.push({ cuenta:c, nota:it.value.trim(), total:null, mes:{} }); else ls[k].nota = it.value.trim(); guardarL(ls); }); tn.append(it); }
    else tn.textContent = l ? l.nota || "" : "";
    const sg = lado === "A" ? 1 : -1, s0 = ok ? (M.S0.get(c) || 0) * sg : null;
    tr.append(tc, tn, el("td","n", s0 == null ? "" : eur(s0) || "0"));
    const meses = l ? l.meses : MES.map(() => 0), sum = meses.reduce((a, x) => a + x, 0);
    const setLinea = f => { const ls = copia(); if (k == null){ const nl = { cuenta:c, nota:"", total:null, mes:{} }; f(nl); ls.push(nl); } else f(ls[k]); return guardarL(ls); };
    const tt = el("td","n cie-acu");
    if (ed && !calc){ const x = pin(l ? l.total : null, null, `otras-total-${c}-${k ?? "n"}`, "Variación del año con el signo del balance (+ aumenta la partida, − la reduce): lo que no esté escrito en un mes se reparte a partes iguales", n => setLinea(L => { L.total = n; })); x.placeholder = eur(sum) || "0"; tt.append(x); }
    else tt.textContent = eur(sum);
    tr.append(tt);
    meses.forEach((v, i) => { const td = el("td","n" + (i < i0 ? " pto-mcerr" : ""));
      if (i >= i0 && ed && !calc){ const fijo = l && i in l.fijos;
        td.append(pin(v, fijo ? null : "pto-sug", `otras-${c}-${k ?? "n"}-${i}`, fijo ? "Escrito a mano: bórralo para que vuelva al reparto" : "Escribe un importe para fijar este mes (el resto del total se reparte en los demás)", n => setLinea(L => { if (n == null) delete L.mes[i]; else L.mes[i] = n; }))); }
      else if (i >= i0) td.textContent = eur(v);
      tr.append(td); });
    tr.append(el("td","n cie-acu", s0 == null ? "" : eur(s0 + sum) || "0"));
    if (ed){ const ta = el("td","pto-capex-acc");
      if (l && Object.keys(l.fijos).length){ const b = el("button","btn small","↺"); b.type = "button"; b.title = "Reparto constante: borra los meses escritos a mano";
        b.addEventListener("click", () => { const ls = copia(); ls[k].total = l.total == null ? sum : l.total; ls[k].mes = {}; guardarL(ls); }); ta.append(b); }
      if (l){ const bx = el("button","btn small","×"); bx.type = "button"; bx.title = M.S0.has(c) ? "Quitar la variación (la cuenta se queda como en la apertura)" : "Quitar esta cuenta";
        bx.addEventListener("click", () => { const ls = copia(); ls.splice(k, 1); guardarL(ls); }); ta.append(bx); }
      tr.append(ta); }
    tb.append(tr);
  };
  // Fuera: inmovilizado y su amortización (se mueven con «Inversiones» y la amortización de la cuenta de resultados) y las
  // reservas y resultados (los mueve el resultado del año); sí aportaciones de socios (118), capital y subvenciones
  const fuera = c => /^(2[0-3]|28|29[0-2]|11[0-7]|12)/.test(c);
  const det = M.B0.det || new Map();
  BAL.forEach((b, ib) => {
    const ctas = (det.get(b.id) || []).map(d => d.cuenta).filter(c => /^[1-5]/.test(c) && !fuera(c) && !cuentaCalculada(c, M.circSet, M.ops) && Math.abs(M.S0.get(c) || 0) >= 0.5 && !usadas.has(c));
    if (!ctas.length) return;
    // Rótulo con la partida de la que cuelga (p. ej. «V. Inversiones financieras a largo plazo › 5. Otros activos financieros»)
    let pad = null; for (let j = ib - 1; j >= 0 && b.niv >= 3; j--) if (BAL[j].niv === 2){ pad = BAL[j]; break; }
    const g = el("tr","pto-hgr"), gt = el("td",null, (pad ? pad.lab + " › " : "") + b.lab); gt.colSpan = ncol; g.append(gt); tb.append(g);
    for (const c of [...new Set(ctas)].sort()){ usadas.add(c);
      const idx = OX.lineas.map((l, k) => l.cuenta === c ? k : -1).filter(k => k >= 0);
      if (idx.length) idx.forEach(k => fila(c, k, b.lado)); else fila(c, null, b.lado); }
  });
  const extra = OX.lineas.map((l, k) => k).filter(k => !usadas.has(String(OX.lineas[k].cuenta || "")));
  if (extra.length){ const g = el("tr","pto-hgr"), gt = el("td",null,"Otras cuentas (no están en la apertura)"); gt.colSpan = ncol; g.append(gt); tb.append(g);
    for (const k of extra) fila(String(OX.lineas[k].cuenta || ""), k, null); }
  box.append(w);
  if (OX.aviso) box.append(el("p","cie-aviso", OX.aviso));
  box.append(el("p","hint", "Las cuentas del balance de partida que no salen de las hipótesis (inversiones financieras, impuestos diferidos, fianzas, créditos, aportaciones de socios, subvenciones, provisiones, otros pasivos financieros…). Sin nada escrito se mantienen como en la apertura. Para preverlas, escribe la variación del año (se reparte a partes iguales) o el importe de cada mes, con el signo del balance: + aumenta la partida y − la reduce (devolución de una fianza: −; ampliación de capital: +). La contrapartida es la tesorería. Clientes, proveedores, existencias, IVA, personal, impuesto, préstamos con cuadro, líneas de circulante y tesorería los calcula el presupuesto; el inmovilizado se mueve con «Inversiones» y la amortización, y las reservas con el resultado. Cancelar una póliza es bajar su límite en Financiación."));
}
// Existencias a fin de mes: por defecto con los días de existencias; se puede escribir un % sobre la cifra de negocio del año
// o un importe, para todos los meses o mes a mes (manda lo último). Los meses cerrados muestran el real.
function tablaExi(box, ctx, M, R, hip, ed){
  const i0 = M.i0, VA = M.ventasAno, e = hip.exi_obj || {}, mO = e.m || {}, hayAlgo = !!(e.g || Object.keys(mO).length);
  const guardarE = o => ctx.guardarHip({ exi_obj: o && (o.g || Object.keys(o.m || {}).length) ? o : null });
  const hx = el("div","pto-capex-h"); hx.append(el("h3","pto-h3","Existencias a fin de mes"));
  if (ed && hayAlgo){ const b = el("button","btn small","Volver a los días"); b.type = "button"; b.title = "Borra lo escrito y calcula las existencias con los días de existencias de las hipótesis";
    b.addEventListener("click", () => guardarE(null)); hx.append(b); }
  box.append(hx);
  const val = Array(12).fill(null);
  for (let k = 1; k <= i0; k++){ let s2 = 0; for (const [c, a] of R.B.acu) if (ES.exi(c)) s2 += a[k]; val[k - 1] = s2; }
  for (const m of M.meses) val[m.i] = m.exi;
  const w = el("div","tblwrap pto-capex-w"), t = el("table","tbl pto-capex"); w.append(t);
  const h = el("tr"); h.append(el("th",null,""), el("th","n cie-acu", "Todos los meses"));
  MES.forEach((m, i) => h.append(el("th","n" + (i < i0 ? " pto-mcerr" : ""), `${m}${i < i0 ? " real" : ""}`)));
  t.createTHead().append(h); const tb = t.createTBody();
  const fila = (tipo, lab, tit, fmt, conv) => {
    const tr = el("tr"), tl = el("td",null,lab); tl.title = tit; tr.append(tl);
    const tg = el("td","n cie-acu");
    if (ed){ const x = el("input","pin pin-s" + (e.g && e.g.t === tipo ? "" : " pto-sug")); x.value = e.g && e.g.t === tipo ? fmt(+e.g.v) : ""; x.dataset.k = `exi-g-${tipo}`;
      x.title = "Para todos los meses que faltan (borra lo escrito en cada mes)";
      x.addEventListener("change", async () => { const n = x.value.trim() === "" ? null : parseNum(x.value); if (Number.isNaN(n)){ toast("Escribe un número"); return; } await guardarE(n == null ? { m:{} } : { g:{ t:tipo, v:n }, m:{} }); });
      tg.append(x); }
    else if (e.g && e.g.t === tipo) tg.textContent = fmt(+e.g.v);
    tr.append(tg);
    for (let i = 0; i < 12; i++){ const td = el("td","n" + (i < i0 ? " pto-mcerr" : "")), v = val[i] == null ? null : conv(val[i]);
      if (i >= i0 && ed){ const propio = mO[i] && mO[i].t === tipo, x = el("input","pin pin-s" + (propio ? "" : " pto-sug")); x.value = v == null ? "" : fmt(v); x.dataset.k = `exi-${tipo}-${i}`;
        x.title = propio ? "Escrito en este mes: bórralo para que vuelva a «Todos los meses» o a los días" : "Calculado: escribe otro valor para fijar este mes";
        x.addEventListener("change", async () => { const n = x.value.trim() === "" ? null : parseNum(x.value); if (Number.isNaN(n)){ toast("Escribe un número"); return; }
          const m2 = { ...mO }; if (n == null) delete m2[i]; else m2[i] = { t:tipo, v:n }; await guardarE({ ...e, m:m2 }); });
        td.append(x); }
      else td.textContent = v == null ? "" : fmt(v);
      tr.append(td); }
    tb.append(tr);
  };
  fila("p", "% s/ cifra de negocio del año", `Cifra de negocio del año: ${eur(VA)} €`, v => num(v, 1), v => VA ? v / VA * 100 : null);
  fila("a", "Existencias (€)", "Saldo de existencias (grupo 3) a fin de mes", v => eur(v), v => v);
  box.append(w);
  box.append(el("p","hint", `Sin escribir nada, existencias = consumo medio mensual del año × días de existencias / 30 (hipótesis de arriba). Puedes escribir un % sobre la cifra de negocio del año o un importe, en «Todos los meses» o en un mes concreto: manda lo último que escribas (lo escrito en un mes, sobre «Todos los meses»; escribir en «Todos los meses» borra lo de cada mes). En gris, lo calculado.${i0 ? " Los meses cerrados muestran el real." : ""}`));
}

// Detalle de una sugerencia: fórmula con los importes y tablas con los datos reales de los que sale
function dlgDetalle(x, M){
  const D = M.sug.det(x.k); if (!D) return;
  let dlg = document.getElementById("dlgPtoSug"); if (dlg) dlg.remove(); dlg = el("dialog"); dlg.id = "dlgPtoSug"; dlg.style.maxWidth = "min(1100px, 96vw)"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; dlg.append(f);
  f.append(el("h2",null, x.lab), el("p","sub", `Sugerida: ${num(M.sug[x.k], x.d)} ${x.u} · datos reales de ${M.R.Y0} hasta ${MESL[M.R.h - 1]} (Finanzas › Cierres)`));
  f.append(el("p","pto-formula", D.formula));
  const fmt = (v, t) => v == null || (typeof v === "number" && !isFinite(v)) ? "" : t === "e" ? eur(v) : t === "p" ? num(v * 100, 2) + " %" : t === "d" ? num(v, 0) : String(v);
  for (const T of D.tablas){
    f.append(el("h3","pto-h3", T.titulo));
    const w = el("div","tblwrap"), t = el("table","tbl pto-dtab"); w.append(t);
    const sub = el("div","pto-sub");
    const hr = el("tr"); T.cols.forEach(([lab, ty], i) => { const th = el("th", ty === "t" ? null : "n", lab);
      if (T.cab && T.cab[i]){ th.classList.add("pto-cab"); th.title = "Pincha para ver las cuentas"; th.addEventListener("click", () => { const U = T.cab[i](); sub.textContent = "";
        sub.append(el("h3","pto-h3", U.titulo)); const w2 = el("div","tblwrap"), t2 = el("table","tbl pto-dtab"); w2.append(t2);
        const h2 = el("tr"); for (const [l2, y2] of U.cols) h2.append(el("th", y2 === "t" ? null : "n", l2)); t2.createTHead().append(h2); const b2 = el("tbody"); t2.append(b2);
        for (const r of U.filas){ const tr = el("tr", r.tot ? "wk" : null); r.c.forEach((v, k2) => tr.append(el("td", U.cols[k2][1] === "t" ? null : "n", fmt(v, U.cols[k2][1])))); b2.append(tr); }
        sub.append(w2); sub.scrollIntoView({ block:"nearest" }); }); }
      hr.append(th); }); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    for (const r of T.filas){ const tr = el("tr", r.tot ? "wk" : null); r.c.forEach((v, i) => tr.append(el("td", T.cols[i][1] === "t" ? null : "n", fmt(v, T.cols[i][1])))); tb.append(tr); }
    f.append(w, sub);
  }
  if (D.nota) f.append(el("p","hint", D.nota));
  const a = el("div","actions"), ok = el("button","btn primary","Cerrar"); a.append(ok); f.append(a);
  dlg.showModal();
}

const conSigno = (r, sg) => sg < 0 && r ? { ...r, nota:[r.nota, "Los importes del cálculo van con el signo contable (debe +, haber −); en el balance esta cuenta se muestra con el signo cambiado."].filter(Boolean).join(" ") } : r;
function vistaBal(box, M, colsM, ctx){
  const todos = [M.B0, ...M.BM], filas = [], ed = ctx.puedeEd, hip = (ctx.D.bal && ctx.D.bal.hip) || {};
  const AJ = hip.apertura && hip.apertura.base === M.ajBase ? hip.apertura.ctas || {} : {};
  const guardarAj = ctas => ctx.guardarHip({ apertura: Object.keys(ctas).length ? { base:M.ajBase, ctas } : null });
  const ponSaldo = (c, saldo) => { const ctas = { ...AJ }; const orig = M.ajOrig.has(c) ? M.ajOrig.get(c) : (M.S0.get(c) || 0);
    if (Math.abs(saldo - orig) < 0.005) delete ctas[c]; else ctas[c] = Math.round(saldo * 100) / 100; return guardarAj(ctas); };
  // Cabecera de la apertura: ajustes manuales, cuadre y alta de cuentas
  const cab = el("div","pto-ap");
  const nAj = Object.keys(AJ).length;
  cab.append(el("span", null, nAj ? `Apertura con ${nAj} ${nAj === 1 ? "saldo cambiado" : "saldos cambiados"} a mano (en azul; pasa el ratón para ver el del cierre).` : (ed ? "Pincha en un importe de la columna «Apert.» de una cuenta para cambiar su saldo de apertura (lo que esperas a 31/12)." : "")));
  if (ed && nAj){ const b = el("button","btn small","Volver al cierre"); b.type = "button"; b.title = "Quita todos los cambios de la apertura"; b.addEventListener("click", () => guardarAj({})); cab.append(" ", b); }
  if (Math.abs(M.cuadre0) > 0.5){
    cab.append(el("span","pto-rojo", ` La apertura no cuadra: activo − (patrimonio neto + pasivo) = ${eur(M.cuadre0)} €.`));
    if (ed){ const b = el("button","btn small","Cuadrar contra tesorería"); b.type = "button"; b.title = `Ajusta la cuenta ${M.aCaja} por la diferencia`; b.addEventListener("click", () => ponSaldo(M.aCaja, (M.S0.get(M.aCaja) || 0) - M.cuadre0)); cab.append(" ", b); }
  }
  if (ed){
    const fa = el("span","pto-ap-add"), ic = el("input"), iv = el("input"), b = el("button","btn small","Añadir cuenta");
    ic.placeholder = "Cuenta (9 dígitos)"; ic.inputMode = "numeric"; iv.placeholder = "Saldo (deudor +, acreedor −)"; iv.inputMode = "decimal"; b.type = "button";
    b.addEventListener("click", () => { const c = ic.value.trim(), n = parseNum(iv.value); if (!/^\d{9}$/.test(c)){ toast("La cuenta tiene que tener 9 dígitos"); return; } if (n == null || Number.isNaN(n)){ toast("Escribe el saldo"); return; } ponSaldo(c, n); });
    fa.append(ic, iv, b); cab.append(fa);
  }
  box.append(cab);
  const hoja = new Set(BAL.filter((b, i) => !(BAL[i + 1] && BAL[i + 1].niv > b.niv)).map(b => b.id));
  for (const b of BAL){
    const v = todos.map(x => x.val.get(b.id) || 0);
    if (b.niv > 0 && v.every(x => Math.abs(x) < 0.5)) continue;
    filas.push({ key:"bal|" + b.id, niv:b.niv, lab:b.lab, vals:v, cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null });
    if (!hoja.has(b.id)) continue;
    const ctas = new Map(); todos.forEach((x, i) => { for (const d of x.det.get(b.id) || []){ const a = ctas.get(d.cuenta) || Array(todos.length).fill(0); a[i] += d.v; ctas.set(d.cuenta, a); } });
    for (const [c, a] of [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((x, y) => x[0].localeCompare(y[0])))
      { const sg = b.lado === "A" ? 1 : -1, aj = M.ajOrig.has(c) ? `Cambiado a mano. En el cierre: ${eur(sg * M.ajOrig.get(c))} €` : null;
        filas.push({ key:`bal|${b.id}|${c}`, niv:b.niv + 1, lab:`${c} · ${M.nombres(c)}`, vals:a, cls:"cie-lin", aj, calc: j => j ? conSigno(explicaSaldo(M, c, j - 1), sg) : { formula:[`Saldo de apertura = ${M.ajOrig.has(c) ? "cambiado a mano" : M.proy ? `balance previsto a 31/12/${M.R.Y0} (proyección del año anterior)` : `cierre de ${MESL[M.R.h - 1]} ${M.R.Y0}`}`] }, ed0: ed && !/^(121|113)000099$/.test(c) ? n => ponSaldo(c, sg * n) : null }); }
  }
  const ctrl = todos.map(x => (x.val.get("ACT") || 0) - (x.val.get("PNP") || 0));
  filas.push({ key:"bal|ctrl", niv:0, lab:"Control: activo − (patrimonio neto + pasivo)", vals:ctrl, cls:"cie-calc", rojo: v => Math.abs(v) >= 0.5 });
  tabla(box, null, colsM, filas, { lab0:"Balance según el PGC (saldo a fin de mes)" });
  box.append(el("p","hint","Pincha en cualquier importe de un mes para ver el cálculo. Mismo balance según el PGC que Finanzas › Cierres. Apertura = último cierre del año anterior con su resultado pasado a reservas, salvo los saldos que cambies a mano (se escriben con el signo del balance; si el cambio descuadra la apertura, cuádrala contra tesorería o cambiando otra cuenta). Las cuentas «(previsión)» recogen lo que mueve el presupuesto: clientes, existencias, proveedores y acreedores se recalculan con los días de las hipótesis; los préstamos bajan según su cuadro (con el corto plazo = lo que vence en los 12 meses siguientes); las líneas de circulante cuadran la tesorería; el resto de cuentas se mantiene como en la apertura."));
}

function vistaTes(box, M, Y, R, nodos){
  const F = k => M.meses.map(m => m.f[k]), Dk = k => M.meses.map(m => m.f.d[k] || 0), tot = a => [...a, a.reduce((x, y) => x + (y || 0), 0)];
  const n = M.meses.length, ult = n - 1, ML = j => MESL[M.meses[j].i], MLa = j => MESL[M.meses[j].i - 1];
  const cols = [...M.meses.map(m => ({ lab:`${MES[m.i]} ${String(Y).slice(2)}${M.rfAnio && !m.real ? " prev." : ""}`, cls: M.rfAnio && !m.real ? "cie-prev" : null })), { lab: n === 12 ? `Total ${Y}` : n === 1 ? `Total ${MES[M.meses[0].i]}` : `Total ${MES[M.meses[0].i]}-dic`, cls:"cie-acu" }];
  const filas = [], fila = (key, niv, lab, vals, cls, extra) => filas.push({ key:"t|" + key, niv, lab, vals, cls, ...(extra || {}) });
  // Partidas de la cuenta de resultados del presupuesto (con su detalle hasta la cuenta o la persona), devengado del mes
  const arbol = (n, key, niv) => { for (const h of n.hijos || []){ fila(key + "›" + h.lab, niv, h.lab, tot(h.meses), "cie-lin", (h.hijos || []).length ? null : { calcP: j => ({ formula:[`Importe del presupuesto de «${h.lab}» en ${ML(j)} = ${eur(h.meses[j] || 0)}`], nota:"Sale de las pestañas de gastos y personal del presupuesto (allí está su cálculo); en la tesorería se le suma el IVA y la variación del saldo pendiente." }) }); arbol(h, key + "›" + h.lab, niv + 1); } };
  const letra = (L, key, niv, lab) => { const n = nodos && nodos[L]; if (!n) return; fila(key, niv, lab, tot(n.meses)); arbol(n, key, niv + 1); };
  const ivaTxt = a => `IVA ${a}`;
  fila("exp", 0, "Flujo de explotación", tot(F("explotacion")), "wk");
  fila("cob", 1, "Cobros de clientes", tot(F("cobros")));
  fila("cob|a", 2, "Cifra de negocio del mes", tot(Dk("cobA")), "cie-lin");
  fila("cob|i", 2, ivaTxt("repercutido (ventas en España)"), tot(Dk("cobIva")), "cie-lin");
  fila("cob|v", 2, "− Aumento del saldo de clientes (lo vendido que queda por cobrar)", tot(Dk("cobVar")), "cie-lin");
  fila("cob|s", 3, "Saldo de clientes al final del mes", [...Dk("cliFin"), M.meses[ult].f.d.cliFin], "cie-lin");
  fila("otr", 1, "Otros ingresos y extraordinarios", tot(F("otros")));
  fila("pro", 1, "Pagos a proveedores", tot(F("pagosProv")));
  fila("pro|c", 2, "Consumo del mes", tot(Dk("prCons")), "cie-lin");
  fila("pro|e", 2, "Variación de existencias (compras − consumo)", tot(Dk("prExi")), "cie-lin");
  fila("pro|i", 2, ivaTxt("soportado de las compras"), tot(Dk("prIva")), "cie-lin");
  fila("pro|v", 2, "+ Aumento del saldo de proveedores (lo comprado que queda por pagar)", tot(Dk("prVar")), "cie-lin");
  fila("acr", 1, "Pagos a acreedores (servicios y otros gastos)", tot(F("pagosAcr")));
  letra("E", "acr|e", 2, "E. Coste de ventas del mes");
  letra("G", "acr|g", 2, "G. Otros gastos de explotación del mes");
  fila("acr|i", 2, ivaTxt("soportado de los gastos"), tot(Dk("acIva")), "cie-lin");
  fila("acr|v", 2, "+ Aumento del saldo de acreedores", tot(Dk("acVar")), "cie-lin");
  fila("per", 1, "Pagos de personal (nóminas, S. Social y retenciones)", tot(F("pagosPers")));
  letra("D", "per|d", 2, "D. Personal directo del mes");
  letra("F", "per|f", 2, "F. Personal de estructura del mes");
  fila("per|i", 2, ivaTxt("soportado de las facturas de personal (ETT)"), tot(Dk("peIva")), "cie-lin");
  fila("per|v", 2, "+ Aumento de lo pendiente (S. Social y retenciones que se pagan el mes siguiente)", tot(Dk("peVar")), "cie-lin");
  fila("iva", 1, "Liquidaciones de IVA", tot(F("iva")));
  const liq = M.meses.map(m => m.f.d.ivaLiq), ap = liq.map(x => x && x.apertura ? -Math.max(0, x.total) : 0);
  if (ap.some(v => Math.abs(v) >= 0.5)) fila("iva|ap", 2, "IVA pendiente de la apertura (472, 477, 470 y 475 del cierre)", tot(ap), "cie-lin");
  const pago = x => x && !x.apertura && x.total > 0;
  fila("iva|r", 2, "IVA repercutido del mes anterior", tot(liq.map(x => pago(x) ? -x.rep : 0)), "cie-lin");
  fila("iva|s", 2, "− IVA soportado del mes anterior", tot(liq.map(x => pago(x) ? -x.sop : 0)), "cie-lin");
  fila("iva|c", 2, "− IVA a compensar de meses anteriores", tot(liq.map(x => pago(x) ? -x.arr : 0)), "cie-lin");
  fila("is", 1, `Impuesto sobre beneficios de ${Y - 1}`, tot(F("is")));
  fila("inv", 0, "Inversiones (capex con IVA)", tot(F("capex")), "wk");
  fila("inv|c", 1, "Capex del mes", tot(Dk("kCap")), "cie-lin");
  fila("inv|i", 1, ivaTxt("soportado de las inversiones"), tot(Dk("kIva")), "cie-lin");
  fila("lib", 0, "Flujo de caja libre", tot(F("libre")), "cie-calc");
  if ((M.OL || []).length){ fila("otb", 0, "Resto de partidas de balance", tot(F("otrasBal")), "wk");
    M.OL.forEach((l, k) => fila("otb|" + k, 1, `${l.cuenta} · ${l.nota || M.nombres(l.cuenta)}`, tot(M.meses.map(m => ((m.f.d && m.f.d.otras) || [])[k] || 0)), "cie-lin")); }
  fila("fin", 0, "Financiación", tot(M.meses.map(m => m.f.intereses + m.f.prestamos)), "wk");
  const ops = (M.meses.find(m => m.f.d && m.f.d.ops && m.f.d.ops.length) || { f:{ d:{} } }).f.d.ops || [], opV = (id, k) => M.meses.map(m => ((m.f.d.ops || []).find(o => o.id === id) || {})[k] || 0);
  fila("int", 1, "Intereses de préstamos (según sus cuadros)", tot(F("intP")));
  for (const o of ops) fila("int|" + o.id, 2, o.nombre, tot(opV(o.id, "int")), "cie-lin");
  fila("inc", 1, M.jl ? "Resto del resultado financiero (circulante, comisiones, ingresos financieros…)" : "Coste de las líneas de circulante", tot(F("intC")));
  if (!M.jl) fila("inc|b", 2, `Dispuesto del mes anterior × ${num(M.H.coste_circ_pct, 2)} % / 12`, tot(F("intC")), "cie-lin");
  fila("cap", 1, "Cuotas de préstamos (capital)", tot(F("prestamos")));
  for (const o of ops) fila("cap|" + o.id, 2, o.nombre, tot(opV(o.id, "cap")), "cie-lin");
  fila("nec", 0, "Excedente (+) / necesidad (−) del mes", tot(F("necesidad")), "cie-calc", { rojo: v => v < -0.5 });
  fila("cir", 0, "Disposición (+) / devolución (−) de líneas de circulante", tot(F("circulante")), "wk");
  fila("ci", 0, "Tesorería al inicio", [...F("cajaIni"), M.meses[0].f.cajaIni], "cie-lin");
  fila("cf", 0, "Tesorería al final", [...F("cajaFin"), M.meses[ult].f.cajaFin], "cie-calc");
  fila("cd", 0, "Circulante dispuesto a fin de mes", [...F("circFin"), M.meses[ult].f.circFin], "cie-calc");
  if (R.limPool) fila("lim", 0, "Disponible en el pool (límite del CRM − dispuesto)", [...M.meses.map(m => R.limPool - m.circ), R.limPool - M.meses[ult].circ], "cie-lin", { rojo: v => v < -0.5 });
  // La matemática de cada importe (pinchando en él)
  const mm = j => M.meses[j], H = M.H, dd = (n, d = 0) => num(n, d);
  const med = (k, tit, j, dias, nombre) => atrasTxt(mm(j).x.mv[k], tit, dias, nombre);
  const saldoTxt = (nom, ini, fin, signo) => `${signo < 0 ? "−" : "+"} Aumento del saldo de ${nom} = ${signo < 0 ? "−(" : ""}saldo final − saldo inicial${signo < 0 ? ")" : ""} = ${signo < 0 ? "−(" : ""}${eur(fin)} − ${eur(ini)}${signo < 0 ? ")" : ""} = ${eur(signo * (fin - ini))}`;
  const C = {
    "cob|a": j => ({ formula:[`Cifra de negocio (A) del presupuesto en ${ML(j)} = ${eur(mm(j).x.A)}`] }),
    "cob|i": j => ({ formula:[`IVA repercutido = cifra de negocio × % ventas en España × IVA = ${eur(mm(j).x.A)} × ${dd(mm(j).x.nac * 100, 1)} % × ${dd(mm(j).x.iva * 100)} % = ${eur(mm(j).x.rep)}`] }),
    "cob|v": j => { const d = mm(j).f.d, md = med("v", "Ventas con IVA", j, H.dias_cobro, "Saldo de clientes a fin de mes"); return { formula:[md.formula, saldoTxt("clientes", d.cliIni, d.cliFin, -1)], filas:md.filas }; },
    "cob|s": j => { const md = med("v", "Ventas con IVA", j, H.dias_cobro, "Saldo de clientes a fin de mes"); return { formula:[md.formula], filas:md.filas }; },
    "pro|c": j => ({ formula:[`Consumos (C) del presupuesto en ${ML(j)} = ${eur(-mm(j).x.consumo)}`] }),
    "pro|e": j => { const m = mm(j), ini = j ? mm(j - 1).exi : M.exi0; return { formula:[m.exiTxt.replace("Existencias =", "Existencias a fin de mes ="), `Compras − consumo = −(existencias finales − iniciales) = −(${eur(m.exi)} − ${eur(ini)}) = ${eur(-(m.exi - ini))}`] }; },
    "pro|i": j => { const x = mm(j).x; return { formula:[`IVA soportado = compras × % de compras con IVA × IVA = ${eur(x.compras)} × ${dd(x.gc * 100, 1)} % × ${dd(x.iva * 100)} % = ${eur(x.sopC)}`, `Compras = consumo + variación de existencias = ${eur(x.consumo)} + ${eur(x.compras - x.consumo)} = ${eur(x.compras)}`] }; },
    "pro|v": j => { const m = mm(j), ini = m.prov - m.f.d.prVar, md = med("cm", "Compras con IVA", j, H.dias_prov, "Saldo de proveedores a fin de mes"); return { formula:[md.formula, saldoTxt("proveedores", ini, m.prov, 1)], filas:md.filas }; },
    "acr|i": j => { const x = mm(j).x; return { formula:[`IVA soportado = (coste de ventas + otros gastos) × % de gastos con IVA × IVA = ${eur(x.ext)} × ${dd(x.gi * 100, 1)} % × ${dd(x.iva * 100)} % = ${eur(x.sopG)}`] }; },
    "acr|v": j => { const m = mm(j), ini = m.acr - m.f.d.acVar, md = med("ex", "Gastos con IVA", j, H.dias_acr, "Saldo de acreedores a fin de mes"); return { formula:[md.formula, saldoTxt("acreedores", ini, m.acr, 1)], filas:md.filas }; },
    "per|i": j => { const x = mm(j).x; return { formula:[`IVA de ETT = coste de personal × % facturado con IVA × IVA = ${eur(x.cp)} × ${dd(x.gp * 100, 1)} % × ${dd(x.iva * 100)} % = ${eur(x.sopP)}`] }; },
    "per|v": j => { const x = mm(j).x, ini = x.persN - mm(j).f.d.peVar; return { formula:[`Pendiente a fin de mes = coste de personal × % pendiente = ${eur(x.cp)} × ${dd(H.pers_dif_pct, 1)} % = ${eur(x.persN)}`, saldoTxt("pendiente de personal", ini, x.persN, 1)] }; },
    "iva|ap": j => ({ formula:[`IVA pendiente en la apertura (472, 477, 470 y 475) = ${eur(M.P0.ivaPend0)}: se paga en enero si sale a pagar.`] }),
    "iva|r": j => { const l = mm(j).f.d.ivaLiq; return l && !l.apertura ? { formula:[`IVA repercutido de ${MLa(j)} = ${eur(l.rep)}; se paga en ${ML(j)}`] } : null; },
    "iva|s": j => { const l = mm(j).f.d.ivaLiq; return l && !l.apertura ? { formula:[`IVA soportado de ${MLa(j)} (compras + gastos + inversiones) = ${eur(-l.sop)}; se descuenta del pago`] } : null; },
    "iva|c": j => { const l = mm(j).f.d.ivaLiq; return l && !l.apertura ? { formula:[`IVA a compensar que venía de meses anteriores = ${eur(l.arr)}`] } : null; },
    "is": j => ({ formula:[`Impuesto sobre beneficios de ${Y - 1} (saldo de la 4752 en la apertura) = ${eur(M.P0.is0)}; se paga en julio.`] }),
    "otr": j => ({ formula:[`Otros ingresos (B) + extraordinarios (K) del presupuesto en ${ML(j)} = ${eur(mm(j).f.otros)}: se cobran o pagan al contado.`] }),
    "inv|c": j => ({ formula:[`Capex de ${ML(j)} según las hipótesis = ${eur(-mm(j).f.d.kCap)}`] }),
    "inv|i": j => ({ formula:[`IVA del capex = ${eur(-mm(j).f.d.kCap)} × ${dd(mm(j).x.iva * 100)} % = ${eur(mm(j).x.sopK)}`] }),
    "lib": j => { const f = mm(j).f; return { formula:[`Flujo de caja libre = flujo de explotación + inversiones = ${eur(f.explotacion)} + ${eur(f.capex)} = ${eur(f.libre)}`] }; },
    "inc|b": j => { const x = mm(j).x; return { formula:[`Dispuesto a fin del mes anterior × coste / 12 = ${eur(x.circIni)} × ${dd(H.coste_circ_pct, 2)} % / 12 = ${eur(x.intC)}`] }; },
    "nec": j => { const f = mm(j).f; return { formula:[`Excedente o necesidad = flujo de caja libre + intereses + cuotas de capital + otras partidas de balance = ${eur(f.libre)} + ${eur(f.intereses)} + ${eur(f.prestamos)} + ${eur(f.otrasBal || 0)} = ${eur(f.necesidad)}`] }; },
    "otb": j => ({ formula:[`Suma de las líneas de «Resto de partidas de balance» de ${ML(j)} = ${eur(mm(j).f.otrasBal || 0)}`], nota:"El aumento de una partida de activo (p. ej. una fianza) consume tesorería y su disminución la aporta; en el pasivo y el patrimonio neto, al revés." }),
    "cir": j => { const f = mm(j).f, pre = f.cajaIni + f.necesidad; return { formula:[`Tesorería antes de circulante = tesorería al inicio + excedente o necesidad = ${eur(f.cajaIni)} + ${eur(f.necesidad)} = ${eur(pre)}`,
      pre < H.caja_min ? `Baja de la mínima (${eur(H.caja_min)}): se dispone ${eur(H.caja_min)} − ${eur(pre)} = ${eur(f.circulante)}` : `Por encima de la mínima (${eur(H.caja_min)}): se devuelve el excedente hasta el dispuesto: mín(${eur(pre - H.caja_min)}; ${eur(mm(j).x.circIni)}) = ${eur(-f.circulante)}`] }; },
    "ci": j => ({ formula:[j ? `Tesorería al final de ${MLa(j)} = ${eur(mm(j).f.cajaIni)}` : `Tesorería (57) de la apertura = ${eur(mm(0).f.cajaIni)}`] }),
    "cf": j => { const f = mm(Math.min(j, ult)).f; return { formula:[`Tesorería al final = al inicio + excedente o necesidad + circulante = ${eur(f.cajaIni)} + ${eur(f.necesidad)} + ${eur(f.circulante)} = ${eur(f.cajaFin)}`] }; },
    "cd": j => { const x = mm(Math.min(j, ult)).x; return { formula:[`Dispuesto al final = al inicio + disposición − devolución = ${eur(x.circIni)} + ${eur(x.dCirc)} = ${eur(x.circIni + x.dCirc)}`] }; },
    "lim": j => { const c2 = mm(Math.min(j, ult)).circ; return { formula:[`Límite del pool (CRM Financiero) − dispuesto = ${eur(R.limPool)} − ${eur(c2)} = ${eur(R.limPool - c2)}`] }; },
  };
  (M.OL || []).forEach((l, k) => { C["otb|" + k] = j => { const v = l.meses[mm(j).i] || 0; return { formula:[`${l.nota || "Línea"} · cuenta ${l.cuenta} (${l.lado === "A" ? "activo" : "patrimonio neto y pasivo"}): variación prevista en ${ML(j)} = ${eur(v)} → efecto en tesorería ${eur(l.lado === "A" ? -v : v)}`] }; }; });
  for (const o of ops){ C["int|" + o.id] = j => ({ formula:[`Intereses de ${o.nombre} con vencimiento en ${ML(j)} según su cuadro de amortización = ${eur(-opV(o.id, "int")[j])}`] });
    C["cap|" + o.id] = j => ({ formula:[`Capital de ${o.nombre} con vencimiento en ${ML(j)} según su cuadro de amortización = ${eur(-opV(o.id, "cap")[j])}`] }); }
  for (const r of filas){ const k = r.key.slice(2), fn = C[k], fijo = ["ci","cf","cd","lim","cob|s"].includes(k);
    r.calc = j => { if (j < n && M.meses[j].real) return { formula:[`${ML(j)} es un mes cerrado: importe real (variación de la tesorería y del circulante dispuesto según el cierre). El desglose por flujos solo se calcula en los meses previstos.`] };
      if (j < n) return fn ? fn(j) : r.calcP ? r.calcP(j) : null; if (fijo) return fn ? fn(k === "ci" ? 0 : ult) : null; const ms = r.vals.slice(0, n).map((v, i) => [`${ML(i)}`, v || 0]).filter(y => Math.abs(y[1]) >= 0.005);
      return { formula:[`Total = suma de los ${n} meses = ${eur(r.vals[n])}`], filas:[...ms, ["Total", r.vals[n], 1]] }; }; }
  // Fuera las filas de detalle sin importe
  const vacia = r => r.vals.every(x => x == null || Math.abs(x) < 0.5);
  const out = []; let quitado = null;
  for (const r of filas){ if (quitado != null && r.niv > quitado) continue; quitado = null; if (r.niv > 0 && vacia(r)){ quitado = r.niv; continue; } out.push(r); }
  if (M.rfAnio){ cols.pop(); for (const r of out) r.vals = r.vals.slice(0, n); }   // rolling forecast con el año entero: sin total (los meses reales solo tienen el resumen)
  tabla(box, null, cols, out, { lab0:"Tesorería previsional" });
  box.append(el("p","hint", `Pincha en cualquier importe para ver el cálculo. Cada flujo se despliega en sus componentes: lo devengado en el mes (con el detalle de la cuenta de resultados del presupuesto hasta la cuenta o la persona), el IVA y la variación de los saldos de clientes, proveedores, acreedores y personal. Cobros = ventas con IVA menos el aumento del saldo de clientes; pagos = compras o gastos con IVA menos el aumento del saldo de proveedores o acreedores. El IVA del mes se liquida el mes siguiente (si sale a compensar, se arrastra). Gastos financieros = intereses de cada préstamo según su cuadro + coste del circulante sobre el dispuesto del mes anterior. Si la tesorería baja de la mínima se dispone de las líneas de circulante, y los excedentes las devuelven. Dispuesto de circulante en la apertura: ${eur(M.circ0)} €.`));
}

function filasEoaf(E, PER, M){
  const R = [], add = (key, niv, lab, fn, cls) => R.push({ key:"e|" + key, niv, lab, vals:E.map(fn), cls });
  const nA = PER.length - 1, ML = j => M.etq ? M.etq(j) : MESL[M.meses[j].i], MLa = j => M.etqA ? M.etqA(j) : MESL[M.meses[j].i - 1];   // nA = columna del año (Proyecciones: etq/etqA = años)
  // Detalle por cuenta de un epígrafe: variación del saldo de cada cuenta en cada periodo (signo s: +1 / −1)
  const ctas = (B, pref) => { const m = new Map(); for (const [id, L] of B.det) if (id === pref || id.startsWith(pref + ".")) for (const d of L) m.set(d.cuenta, (m.get(d.cuenta) || 0) + d.v); return m; };
  const porCuenta = (key, pref, s, cond) => {
    const V = new Map();
    PER.forEach((P, j) => { const a = ctas(P.B0, pref), b = ctas(P.B1, pref);
      for (const c of new Set([...a.keys(), ...b.keys()])){ if (!V.has(c)) V.set(c, Array(PER.length).fill(0)); V.get(c)[j] = cond && !cond(E[j]) ? 0 : s * ((b.get(c) || 0) - (a.get(c) || 0)); } });
    for (const [c, v] of [...V].sort((x, y) => x[0].localeCompare(y[0]))) if (v.some(x => Math.abs(x) >= 0.5)) R.push({ key:`e|${key}|${c}`, niv:3, lab:`${c} · ${M.nombres(c)}`, vals:v, cls:"cie-lin",
      calc: j => { const P = PER[j], a = ctas(P.B0, pref).get(c) || 0, b = ctas(P.B1, pref).get(c) || 0, ano = j === nA, ini = ano || !j ? "la apertura" : `fin de ${MLa(j)}`, fin = ano ? `fin de diciembre` : `fin de ${ML(j)}`;
        const r = { formula:[`Variación = ${s < 0 ? "−(" : ""}saldo a ${fin} − saldo a ${ini}${s < 0 ? ")" : ""} = ${s < 0 ? "−(" : ""}${eur(b)} − ${eur(a)}${s < 0 ? ")" : ""} = ${eur(s * (b - a))}`], filas:[[`Saldo a ${ini} (como en el balance)`, a], [`Saldo a ${fin} (como en el balance)`, b], ["Variación", s * (b - a), 1]] };
        const e = M.etq ? null : explicaSaldo(M, c, ano ? nA - 1 : j); if (e) r.formula.push(...[].concat(e.formula).map(t => "Saldo a " + fin + ": " + t)); if (e && e.filas) r.filas.push(...e.filas); if (e && e.nota) r.nota = e.nota; return r; } });
  };
  const porPyg = (key, s, filtro, cond) => {
    const V = new Map();
    PER.forEach((P, j) => { for (const [c, v] of P.imp) if (filtro(c)){ if (!V.has(c)) V.set(c, Array(PER.length).fill(0)); V.get(c)[j] = cond && !cond(E[j]) ? 0 : s * v; } });
    for (const [c, v] of [...V].sort((x, y) => x[0].localeCompare(y[0]))) if (v.some(x => Math.abs(x) >= 0.5)) R.push({ key:`e|${key}|${c}`, niv:3, lab:`${c} · ${M.nombres(c)}`, vals:v, cls:"cie-lin",
      calc: j => ({ formula:[`Importe de la cuenta ${c} en la cuenta de resultados del presupuesto ${j === nA ? "del año" : `de ${ML(j)}`} = ${eur(PER[j].imp.get(c) || 0)} (debe +, haber −)${s < 0 ? ", con el signo cambiado" : ""} = ${eur(s * (PER[j].imp.get(c) || 0))}`] }) });
  };
  const amortDe = k => PER.map((P, j) => { let a = 0; for (const [c, v] of P.imp) if (c.startsWith("68" + k)) a += v; return a; });
  const pos = x => x > 0.5 ? x : 0, neg = x => x < -0.5 ? -x : 0, sum = (l, f) => l.reduce((s, x) => s + f(x.v), 0);
  add("O", 0, "A) ORÍGENES DE FONDOS", e => e.origenes, "cie-calc");
  add("O.ope", 1, "Recursos procedentes de las operaciones", e => pos(e.ope.total));
  add("O.ope.res", 2, "Resultado del periodo", e => e.ope.total > 0 ? e.ope.res : 0, "cie-lin"); porPyg("O.ope.res", -1, () => true, e => e.ope.total > 0);
  add("O.ope.am", 2, "+ Amortización del inmovilizado", e => e.ope.total > 0 ? e.ope.am : 0, "cie-lin"); porPyg("O.ope.am", 1, c => /^68[012]/.test(c), e => e.ope.total > 0);
  add("O.pn", 1, "Aumentos de patrimonio neto", e => sum(e.pn, pos));
  add("O.pnc", 1, "Aumentos de pasivo no corriente", e => sum(e.pnc, pos));
  for (const x of EOAF_PNC){ add("O.pnc." + x[0], 2, x[1], e => pos(e.pnc.find(y => y.id === x[0]).v), "cie-lin"); porCuenta("O.pnc." + x[0], x[0], 1, e => e.pnc.find(y => y.id === x[0]).v > 0.5); }
  add("O.anc", 1, "Desinversiones en activo no corriente", e => sum(e.anc, neg));
  add("A", 0, "B) APLICACIONES DE FONDOS", e => e.aplicaciones, "cie-calc");
  add("A.ope", 1, "Recursos aplicados en las operaciones", e => neg(e.ope.total)); porPyg("A.ope", 1, c => !/^68[012]/.test(c), e => e.ope.total < -0.5);
  add("A.anc", 1, "Inversiones en activo no corriente", e => sum(e.anc, pos));
  for (const x of EOAF_ANC){ add("A.anc." + x[0], 2, x[1], e => pos(e.anc.find(y => y.id === x[0]).v), "cie-lin");
    const cond = e => e.anc.find(y => y.id === x[0]).v > 0.5; porCuenta("A.anc." + x[0], x[0], 1, cond);
    if (x[2] != null){ const am = amortDe(x[2]); if (am.some(v => Math.abs(v) >= 0.5)) R.push({ key:`e|A.anc.${x[0]}|am`, niv:3, lab:"+ Amortización del periodo (la variación del neto ya la descuenta)", vals:am.map((v, j) => cond(E[j]) ? v : 0), cls:"cie-lin" }); } }
  add("A.pn", 1, "Disminuciones de patrimonio neto", e => sum(e.pn, neg));
  add("A.pnc", 1, "Cancelación o traspaso a corto plazo de pasivo no corriente", e => sum(e.pnc, neg));
  for (const x of EOAF_PNC){ add("A.pnc." + x[0], 2, x[1], e => neg(e.pnc.find(y => y.id === x[0]).v), "cie-lin"); porCuenta("A.pnc." + x[0], x[0], -1, e => e.pnc.find(y => y.id === x[0]).v < -0.5); }
  add("FM", 0, "C) VARIACIÓN DEL FONDO DE MANIOBRA (A − B)", e => e.varFM, "cie-calc");
  add("D", 0, "D) DETALLE DE LA VARIACIÓN DEL FONDO DE MANIOBRA", e => e.varFMdet, "wk");
  add("D.ac", 1, "Variación del activo corriente", e => e.ac.reduce((s, x) => s + x.v, 0));
  for (const x of EOAF_AC){ add("D.ac." + x[0], 2, x[1], e => e.ac.find(y => y.id === x[0]).v, "cie-lin"); porCuenta("D.ac." + x[0], x[0], 1); }
  add("D.pc", 1, "Variación del pasivo corriente (aumento = −)", e => e.pc.reduce((s, x) => s + x.v, 0));
  for (const x of EOAF_PC){ add("D.pc." + x[0], 2, x[1], e => e.pc.find(y => y.id === x[0]).v, "cie-lin"); porCuenta("D.pc." + x[0], x[0], -1); }
  add("fm0", 0, "Fondo de maniobra al inicio", e => e.fm0, "cie-lin");
  add("fm1", 0, "Fondo de maniobra al final", e => e.fm1, "cie-lin");
  const ac = (B) => (B.val.get("B") || 0), pc = (B) => (B.val.get("PC") || 0), cuando = (j, fin) => j === nA ? (fin ? "diciembre" : "la apertura") : fin ? ML(j) : j ? MLa(j) : "la apertura";
  const fmTxt = (B, j, fin) => `Activo corriente − pasivo corriente a ${fin ? "fin de " : ""}${cuando(j, fin)} = ${eur(ac(B))} − ${eur(pc(B))} = ${eur(ac(B) - pc(B))}`;
  for (const r of R){ const k = r.key.slice(2);
    if (k === "FM") r.calc = j => ({ formula:[`Orígenes − aplicaciones = ${eur(E[j].origenes)} − ${eur(E[j].aplicaciones)} = ${eur(E[j].varFM)}`, `Comprobación: fondo de maniobra final − inicial = ${eur(E[j].fm1)} − ${eur(E[j].fm0)} = ${eur(E[j].fm1 - E[j].fm0)}`] });
    if (k === "fm0") r.calc = j => ({ formula:[fmTxt(PER[j].B0, j, false)] });
    if (k === "fm1") r.calc = j => ({ formula:[fmTxt(PER[j].B1, j, true)] });
    if (/\|am$/.test(k)) r.calc = j => { const l = [...PER[j].imp].filter(([c]) => c.startsWith("68")).map(([c, v]) => [`${c} · ${M.nombres(c)}`, v]); return { formula:["Amortización del periodo en la cuenta de resultados (68x): se suma porque la variación del inmovilizado neto ya la ha restado."], filas:[...l, ["Total", r.vals[j], 1]] }; };
  }
  const vacia = r => r.vals.every(x => x == null || Math.abs(x) < 0.5);
  // Fuera las filas vacías y las cuentas de un epígrafe que se ha quitado
  const out = []; let quitado = null;
  for (const r of R){ if (quitado != null && r.niv > quitado) continue; quitado = null; if (r.niv > 0 && vacia(r)){ quitado = r.niv; continue; } out.push(r); }
  return out;
}
function vistaEoaf(box, M, Y){
  const E = M.meses.map((m, i) => eoaf(i ? M.BM[i - 1] : M.B0, M.BM[i], m.imp, M.R.como));
  const imp = new Map(); for (const m of M.meses) for (const [c, v] of m.imp) imp.set(c, (imp.get(c) || 0) + v);
  E.push(eoaf(M.B0, M.BM[M.BM.length - 1], imp, M.R.como));
  const ok = E.every(e => Math.abs(e.varFM - e.varFMdet) < 0.5);
  if (!ok) box.append(el("p","cie-aviso","El EOAF no cuadra: la variación del fondo de maniobra (A − B) no coincide con la del activo y el pasivo corriente."));
  const PER = M.meses.map((m, i) => ({ B0: i ? M.BM[i - 1] : M.B0, B1: M.BM[i], imp: m.imp })); PER.push({ B0:M.B0, B1:M.BM[M.BM.length - 1], imp });
  tabla(box, null, [...M.meses.map(m => ({ lab:`${MES[m.i]} ${String(Y).slice(2)}` })), { lab: M.meses.length === 12 ? `Año ${Y}` : M.meses.length === 1 ? `Total ${MES[M.meses[0].i]}` : `${MES[M.meses[0].i]}-dic ${Y}`, cls:"cie-acu" }], filasEoaf(E, PER, M), { lab0:"Estado de origen y aplicación de fondos" });
  box.append(el("p","hint","Mismo cuadro de financiación que Finanzas › Cierres oficiales, mes a mes (del balance del mes anterior al del mes) y del año (de la apertura a diciembre). Pincha en cualquier importe para ver el cálculo. Recursos de las operaciones = resultado + amortizaciones. Cada epígrafe se despliega hasta la variación de cada cuenta (en el resultado, cada cuenta de gastos e ingresos)."));
}

function vistaRat(box, M, Y, pyg, R){
  const eb = ebitda(pyg), todos = [M.B0, ...M.BM], ventas = (pyg.A || []).reduce((a, b) => a + (b || 0), 0);
  const filas = filasRatios(todos, todos.map(() => ventas), todos.map(() => eb), `del presupuesto (${eur(eb)} €)`);
  tabla(box, null, [{ lab:"Apert.", cls:"cie-acu" }, ...M.meses.map(m => ({ lab:`${MES[m.i]} ${String(Y).slice(2)}` }))], filas, { lab0:"Ratios a fin de mes" });
  box.append(el("p","hint", RAT_NOTA + ` Calculados con el balance previsional de cada mes; NOF sobre ventas y DFN/EBITDA, con las ventas (${eur(ventas)} €) y el EBITDA del año.`));
}

// ---------- Rolling forecast de Cierres: balance, tesorería, EOAF y ratios de los meses que faltan ----------
// ctx: { Y, H (último mes real), pyg (A..L por meses 0..11: real + previsto, con el signo de la cuenta de resultados),
//        hip (hipótesis guardadas en el rolling forecast), guardarHip(patch), puedeEd, onM(M) (opcional: recibe el motor) }
// Parte del balance real de H del mismo año (sin cerrar el resultado) y mueve los meses H+1..12 con las mismas hipótesis
// que el presupuesto; financieros e impuesto son los de la cuenta de resultados del rolling forecast.
export function tabBalanceRF(box, ctx){
  const Y = ctx.Y, Rb = S.base.get(Y);
  if (!Rb){ cargarBase(Y); box.append(el("div","card empty",`Cargando el cierre de ${Y} y la financiación…`)); return; }
  if (Rb.error){ box.append(el("div","card empty", "No se han podido cargar los datos reales: " + (Rb.msg || ""))); return; }
  if (Rb.sinCierre){ box.append(el("div","card empty", `No hay cierre de ${Y} cargado.`)); return; }
  const H = Math.min(ctx.H, Rb.h), R = { ...Rb, h:H }, hip = ctx.hip || {};
  if (H >= 12){ box.append(el("div","card empty","El año está cerrado: no hay meses que prever.")); return; }
  const M = motor(R, Y, ctx.pyg, hip, { desde:H, jl:true });
  if (ctx.onM) ctx.onM(M);
  box.append(el("p","hint pto-bal-ref", `Balance de partida: cierre de ${MESL[H - 1]} ${Y}${R.fichero ? ` (${R.fichero})` : ""}, con el resultado del año en curso. ${H === 11 ? "Se prevé diciembre" : `Se mueve de ${MESL[H]} a diciembre`} con la cuenta de resultados del rolling forecast (financieros e impuesto incluidos) y estas hipótesis.`));
  for (const a of M.avisos) box.append(el("p","cie-aviso", a));
  const ult = M.BM[M.BM.length - 1], eb = ebitda(ctx.pyg), r12 = ratios(ult, M.meses[M.meses.length - 1], eb), r0 = ratios(M.B0, null, eb);
  const maxCirc = Math.max(...M.meses.map(m => m.circ)), mMax = M.meses.find(m => m.circ === maxCirc);
  const k = el("div","kpis");
  const kpi = (t, v, d, mal) => { const c = el("div","kpi" + (mal ? " bad" : "")); c.append(el("small",null,t), el("b",null,v)); if (d) c.append(el("span","delta" + (d.c ? " " + d.c : ""), d.t)); return c; };
  const dv = (a, b, inv) => { const x = a - b; return { t:`${x > 0 ? "+" : ""}${eur(x) || "0"} € frente a ${MES[H - 1]}`, c: Math.abs(x) < 0.5 ? "" : (x > 0) !== !!inv ? "up" : "down" }; };
  k.append(kpi(`Tesorería · dic ${Y}`, eur(M.meses[M.meses.length - 1].caja) + " €", dv(M.meses[M.meses.length - 1].caja, M.caja0)),
    kpi(`Fondo de maniobra · dic ${Y}`, eur(r12.fm) + " €", dv(r12.fm, r0.fm), r12.fm < 0),
    kpi(`Deuda financiera neta · dic ${Y}`, eur(r12.dfn) + " €", dv(r12.dfn, r0.dfn, true)),
    kpi("Máximo dispuesto de circulante", eur(maxCirc) + " €", { t: `${MESL[mMax.i]}${R.limPool ? ` · límite del pool ${eur(R.limPool)} €` : ""}`, c: R.limPool && maxCirc > R.limPool ? "down" : "" }, R.limPool && maxCirc > R.limPool));
  box.append(k);
  const ctl = el("div","ctrl"), sg = el("div","seg");
  for (const [v, t] of [["hip","Hipótesis"],["bal","Balance"],["tes","Tesorería"],["eoaf","EOAF"],["rat","Ratios"]]){ const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", String(S.vistaRF === v)); b.addEventListener("click", () => { S.vistaRF = v; render(); }); sg.append(b); }
  const fl = el("div","fld"); fl.append(el("span",null,"Vista"), sg); ctl.append(fl);
  if (S.vistaRF !== "hip") botonesGrupos(ctl);
  box.append(ctl);
  const cx = { D:{ p:{ anio:Y }, bal:{ hip } }, pyg:ctx.pyg, puedeEd:ctx.puedeEd, guardarHip:ctx.guardarHip, nodos:null };
  if (S.vistaRF === "hip") vistaHip(box, cx, M, R);
  else if (S.vistaRF === "bal") vistaBalRF(box, M);
  else if (S.vistaRF === "tes"){ vistaTes(box, anioCompleto(M), Y, R, null); box.append(el("p","hint","Meses cerrados: tesorería, circulante dispuesto y excedente o necesidad reales (variación de la tesorería menos la del circulante); el desglose por flujos se calcula en los meses previstos.")); }
  else if (S.vistaRF === "eoaf") vistaEoafRF(box, M);
  else vistaRatRF(box, M, ctx.pyg, R);
}

// Motor del rolling forecast sin pintar (para guardar su balance a 31/12). Devuelve null mientras carga o si no hay cierre.
export function motorRF(Y, H, pyg, hip){
  const Rb = S.base.get(Y); if (!Rb){ cargarBase(Y); return null; } if (Rb.error || Rb.sinCierre) return null;
  const h = Math.min(H, Rb.h); if (h >= 12) return null;
  return motor({ ...Rb, h }, Y, pyg, hip || {}, { desde:h, jl:true });
}

// ---------- Rolling forecast: el año entero (meses reales + previstos) ----------
// Copia del motor con los meses reales delante (m.real), para que las vistas pinten de enero a diciembre
function anioCompleto(M){
  const P = M.pre, reales = [];
  for (let k = 1; k <= M.i0; k++){
    const dc = P.circ[k] - P.circ[k - 1], dcaja = P.caja[k] - P.caja[k - 1];
    reales.push({ real:true, i:k - 1, s:P.s[k], imp:P.imp[k], f:{ d:{ ops:[] }, cajaIni:P.caja[k - 1], cajaFin:P.caja[k], circFin:P.circ[k], circulante:dc, necesidad:dcaja - dc }, circ:P.circ[k], caja:P.caja[k] });
  }
  return { ...M, rfAnio:true, meses:[...reales, ...M.meses], BM:[...P.B.slice(1), ...M.BM], B0:P.B[0] };
}
// Balance: saldos a fin de cada mes y movimientos (apertura · movimientos del ejercicio, desplegables por meses · saldo final)
function vistaBalRF(box, M){
  const A = anioCompleto(M), Y = M.Y, todos = [A.B0, ...A.BM], nm = A.meses.length;
  const lab = j => j ? `${MES[A.meses[j - 1].i]} ${String(Y).slice(2)}${A.meses[j - 1].real ? "" : " prev."}` : `31/12/${String(Y - 1).slice(2)}`;
  const filasDe = (valFn) => {
    const filas = [], hoja = new Set(BAL.filter((b, i) => !(BAL[i + 1] && BAL[i + 1].niv > b.niv)).map(b => b.id));
    for (const b of BAL){
      const v = valFn(j => todos[j].val.get(b.id) || 0);
      if (b.niv > 0 && v.every(x => Math.abs(x || 0) < 0.5)) continue;
      filas.push({ key:"bal|" + b.id, niv:b.niv, lab:b.lab, vals:v, cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null });
      if (!hoja.has(b.id)) continue;
      const ctas = new Map(); todos.forEach((x, i) => { for (const d of x.det.get(b.id) || []){ const a = ctas.get(d.cuenta) || Array(todos.length).fill(0); a[i] += d.v; ctas.set(d.cuenta, a); } });
      for (const [c, a] of [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((x, y) => x[0].localeCompare(y[0]))){
        const sg = b.lado === "A" ? 1 : -1;
        filas.push({ key:`bal|${b.id}|${c}`, niv:b.niv + 1, lab:`${c} · ${M.nombres(c)}`, vals:valFn(j => a[j]), cls:"cie-lin", calc: j => { const jj = valFn.col ? valFn.col(j) : j; return jj > 0 && jj <= nm ? conSigno(explicaSaldo(A, c, jj - 1), sg) : null; } });
      }
    }
    return filas;
  };
  // 1) Saldos a fin de mes
  const sal = f => Array.from({ length:todos.length }, (_, j) => f(j)); sal.col = j => j;
  const f1 = filasDe(sal);
  const ctrl = todos.map(x => (x.val.get("ACT") || 0) - (x.val.get("PNP") || 0));
  f1.push({ key:"bal|ctrl", niv:0, lab:"Control: activo − (patrimonio neto + pasivo)", vals:ctrl, cls:"cie-calc", rojo: v => Math.abs(v) >= 0.5 });
  box.append(el("h3","pto-h3","Balance a fin de mes (saldos acumulados)"));
  tabla(box, null, todos.map((_, j) => ({ lab:lab(j), cls: j === 0 ? "cie-acu" : A.meses[j - 1].real ? null : "cie-prev" })), f1, { lab0:"Balance según el PGC" });
  // 2) Movimientos: apertura, movimientos del ejercicio (mes a mes si se despliegan) y saldo final
  const verM = S.movMeses, bar = el("div","pto-dbar"), tb = el("button","btn small", verM ? "▾ Agrupar los meses" : "▸ Ver los movimientos de cada mes"); tb.type = "button";
  tb.addEventListener("click", () => { S.movMeses = !S.movMeses; render(); }); bar.append(el("h3","pto-h3","Balance: apertura y movimientos del ejercicio"), tb); box.append(bar);
  const colsM = [{ lab:`Apertura 31/12/${String(Y - 1).slice(2)}`, cls:"cie-acu" }];
  if (verM) for (let j = 1; j < todos.length; j++) colsM.push({ lab:`Mov. ${lab(j)}`, cls: A.meses[j - 1].real ? null : "cie-prev" });
  colsM.push({ lab:`Movimientos ${Y}`, cls:"cie-acu" }, { lab:`Saldo ${lab(todos.length - 1)}`, cls:"cie-acu" });
  const mov = f => { const v = [f(0)]; if (verM) for (let j = 1; j < todos.length; j++) v.push(f(j) - f(j - 1)); v.push(f(todos.length - 1) - f(0), f(todos.length - 1)); return v; };
  mov.col = j => verM && j >= 1 && j < todos.length ? j : j === 0 ? 0 : -1;
  const f2 = filasDe(mov);
  tabla(box, null, colsM, f2, { lab0:"Balance según el PGC" });
  box.append(el("p","hint", `Meses cerrados: balance real de Finanzas › Cierres (como la pestaña «Balance (PGC)»). Meses «prev.»: rolling forecast (pincha en un importe de una cuenta para ver el cálculo). Apertura = balance a 31/12/${Y - 1}; movimientos del ejercicio = saldo final − apertura (despliega para verlos mes a mes).`));
}
function vistaEoafRF(box, M){
  const A = anioCompleto(M), Y = M.Y, todos = [A.B0, ...A.BM];
  const E = A.meses.map((m, i) => eoaf(todos[i], todos[i + 1], m.imp, M.R.como));
  const imp = new Map(); for (const m of A.meses) for (const [c, v] of m.imp) imp.set(c, (imp.get(c) || 0) + v);
  E.push(eoaf(todos[0], todos[todos.length - 1], imp, M.R.como));
  if (!E.every(e => Math.abs(e.varFM - e.varFMdet) < 0.5)) box.append(el("p","cie-aviso","El EOAF no cuadra: la variación del fondo de maniobra (A − B) no coincide con la del activo y el pasivo corriente."));
  const PER = A.meses.map((m, i) => ({ B0:todos[i], B1:todos[i + 1], imp:m.imp })); PER.push({ B0:todos[0], B1:todos[todos.length - 1], imp });
  tabla(box, null, [...A.meses.map(m => ({ lab:`${MES[m.i]} ${String(Y).slice(2)}${m.real ? "" : " prev."}`, cls: m.real ? null : "cie-prev" })), { lab:`Año ${Y}`, cls:"cie-acu" }], filasEoaf(E, PER, A), { lab0:"Estado de origen y aplicación de fondos" });
  box.append(el("p","hint","Cada mes, del balance del mes anterior al del mes; el año, del 31/12 anterior a diciembre. Meses cerrados con el real de Cierres; meses «prev.» con el rolling forecast."));
}
function vistaRatRF(box, M, pyg, R){
  const A = anioCompleto(M), Y = M.Y, todos = [A.B0, ...A.BM], eb = ebitda(pyg), ventas = (pyg.A || []).reduce((a, b) => a + (b || 0), 0);
  const filas = filasRatios(todos, todos.map(() => ventas), todos.map(() => eb), `del año (rolling forecast, ${eur(eb)} €)`);
  tabla(box, null, todos.map((_, j) => ({ lab: j ? `${MES[A.meses[j - 1].i]} ${String(Y).slice(2)}${A.meses[j - 1].real ? "" : " prev."}` : `31/12/${String(Y - 1).slice(2)}`, cls: j === 0 ? "cie-acu" : A.meses[j - 1].real ? null : "cie-prev" })), filas, { lab0:"Ratios a fin de mes" });
  box.append(el("p","hint", RAT_NOTA + " Calculados con el balance de cada mes: real en los meses cerrados y rolling forecast en los previstos."));
}

// ---------- Cierres internos › Real vs presupuesto: balance y tesorería ----------
// Real: balance de cada mes cerrado del año (Finanzas › Cierres, el mismo balance según el PGC). Presupuesto: el balance
// previsto del presupuesto elegido, calculado igual que en Presupuestos › Balance y tesorería (su apertura, sus hipótesis y su
// cuenta de resultados). Se compara por partidas del PGC (el presupuesto usa cuentas de previsión, no las contables).
// ctx: { Y, H, pyg (cuenta de resultados del presupuesto por letra, 12 meses, sin J ni L), hip, vista: "bal" | "tes", nombre }
export function tabBalanceRvP(box, ctx){
  const { Y } = ctx, R0 = S.base.get(Y - 1), RY = S.base.get(Y);
  if (!R0) cargarBase(Y - 1); if (!RY) cargarBase(Y);
  if (!R0 || !RY){ box.append(el("div","card empty",`Cargando los cierres de ${Y - 1} y ${Y} y la financiación…`)); return; }
  for (const [x, a] of [[R0, Y - 1], [RY, Y]]){
    if (x.error){ box.append(el("div","card empty", "No se han podido cargar los datos reales: " + (x.msg || ""))); return; }
    if (x.sinCierre){ box.append(el("div","card empty", a === Y - 1 ? `No hay cierre de ${a} cargado: es el balance de partida del presupuesto.` : `No hay cierre de ${a} cargado.`)); return; }
  }
  const hip = ctx.hip || {}, rfs = R0.rf || [], rfSel = hip.apertura_rf ? rfs.find(x => `${x.modo}|${x.presupuesto_id}` === hip.apertura_rf) : null;
  const M = motor(R0, Y, ctx.pyg, hip, rfSel ? { S0:rfSel.c31.saldos, hist:rfSel.c31 } : {});
  const H = Math.min(ctx.H, RY.h);
  // Real: apertura (0) y meses cerrados 1..H
  const real = [];
  for (let k = 0; k <= H; k++){
    const sk = new Map(); for (const [c, a] of RY.B.acu) if (Math.abs(a[k]) >= 0.005) sk.set(c, a[k]);
    let caja = 0, circ = 0; for (const [c, v] of sk){ if (ES.caja(c)) caja += v; if (M.circSet.has(c)) circ -= v; }
    real.push({ B:balancePGC(sk, { como:RY.como, cierreAnterior: k === 0 }), caja, circ });
  }
  const ppto = [{ B:M.B0, caja:M.caja0, circ:M.circ0 }, ...M.meses.map((m, i) => ({ B:M.BM[i], caja:m.caja, circ:m.circ }))];
  const apLab = rfSel ? `del rolling forecast ${rfSel.modo === "ppto" ? "sobre presupuesto" : "con datos actuales"} guardado (31/12/${Y - 1})` : `del cierre de ${MESL[R0.h - 1]} ${Y - 1}`;
  for (const a of M.avisos) box.append(el("p","cie-aviso", a));
  const ml = `${MES[H - 1]} ${String(Y).slice(2)}`;
  if (ctx.vista === "tes"){
    // Evolución mes a mes de las magnitudes de tesorería y circulante: real, presupuesto y desviación
    const eb = ebitda(ctx.pyg), r = x => ratios(x.B, null, eb), v = (x, id) => x.B.val.get(id) || 0;
    const MAG = [
      ["caja", "Tesorería (efectivo)", x => x.caja, 1],
      ["circ", "Circulante dispuesto (pólizas, descuento, confirming…)", x => x.circ, -1],
      ["dfn", "Deuda financiera neta", x => r(x).dfn, -1],
      ["fm", "Fondo de maniobra", x => r(x).fm, 1],
      ["nof", "NOF (necesidades operativas de fondos)", x => r(x).nof, -1],
      ["cli", "Deudores comerciales", x => v(x, "B.III"), -1],
      ["exi", "Existencias", x => v(x, "B.II"), -1],
      ["prov", "Acreedores comerciales", x => v(x, "PC.V"), 1],
    ];
    const cols = []; for (let m = 1; m <= H; m++) cols.push({ lab:`${MES[m - 1]} ${String(Y).slice(2)}` });
    const filas = [];
    for (const [k, lab, f, bueno] of MAG){
      const R = cols.map((_, j) => f(real[j + 1])), P = cols.map((_, j) => f(ppto[j + 1]));
      const Dv = R.map((x, j) => x - P[j]);
      filas.push({ key:"rvp|" + k, niv:0, lab, vals:Dv, cls:"wk", nota:"desviación", rojo: x => x * bueno < -0.5,
        calc: j => ({ formula:[`Real − presupuesto = ${eur(R[j])} − ${eur(P[j])} = ${eur(Dv[j])}`], nota: bueno > 0 ? "Positiva = mejor que el presupuesto (más alto)." : "Negativa = mejor que el presupuesto (más bajo)." }) });
      filas.push({ key:`rvp|${k}|r`, niv:1, lab:"Real", vals:R, cls:"cie-lin" }, { key:`rvp|${k}|p`, niv:1, lab:"Presupuesto", vals:P, cls:"cie-lin" });
    }
    tabla(box, null, cols, filas, { lab0:"Saldo a fin de mes" });
    box.append(el("p","hint", `Cada magnitud muestra la desviación (real − presupuesto) a fin de mes; despliégala para ver el real y el presupuesto. En rojo, la desviación desfavorable (menos tesorería o fondo de maniobra, o más deuda, circulante dispuesto, NOF, clientes o existencias, o menos crédito de acreedores, que el presupuesto). Real: balance de Finanzas › Cierres; circulante dispuesto = saldo acreedor de las cuentas marcadas como «Circulante» en la deuda. Presupuesto: «${ctx.nombre || ""}», balance de Presupuestos › Balance y tesorería, que parte ${apLab}.`));
    return;
  }
  // Balance a fin del mes elegido, por partidas del PGC: real, presupuesto y desviación, separando la que ya venía de la apertura
  const r0 = real[0].B, p0 = ppto[0].B, rH = real[H].B, pH = ppto[H].B;
  const cols = [{ lab:`Real ${ml}`, cls:"cie-acu" }, { lab:`Presupuesto ${ml}` }, { lab:"Desviación" }, { lab:"Var. %", fmt:"pct" }, { lab:"De la apertura" }, { lab:`Generada en ${Y}` }];
  const filas = [];
  for (const b of BAL){
    const g = (B, id) => B.val.get(id) || 0, a = g(rH, b.id), pp = g(pH, b.id), ar = g(r0, b.id), ap = g(p0, b.id);
    if (b.niv > 0 && [a, pp, ar, ap].every(x => Math.abs(x) < 0.5)) continue;
    const d = a - pp, d0 = ar - ap;
    filas.push({ key:"rvp|" + b.id, niv:b.niv, lab:b.lab, vals:[a, pp, d, pp ? d / Math.abs(pp) : null, d0, d - d0], cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null,
      calc: j => j === 2 ? { formula:[`Real − presupuesto = ${eur(a)} − ${eur(pp)} = ${eur(d)}`] }
        : j === 4 ? { formula:[`Real − presupuesto en la apertura (31/12/${Y - 1}) = ${eur(ar)} − ${eur(ap)} = ${eur(d0)}`], nota:`La apertura del presupuesto parte ${apLab}; la real, el cierre de diciembre de ${Y - 1} (o el último cargado).` }
        : j === 5 ? { formula:[`Desviación − la que venía de la apertura = ${eur(d)} − ${eur(d0)} = ${eur(d - d0)}`] } : null });
  }
  tabla(box, null, cols, filas, { lab0:`Balance según el PGC a fin de ${MESL[H - 1]}` });
  box.append(el("p","hint", `Real: balance de Finanzas › Cierres a fin de ${MESL[H - 1]} de ${Y}. Presupuesto: «${ctx.nombre || ""}», balance previsto del mismo mes en Presupuestos › Balance y tesorería, que parte ${apLab}. Desviación = real − presupuesto (en activo, positiva = más saldo; en patrimonio neto y pasivo, positiva = más saldo acreedor). «De la apertura» = la diferencia que ya había al empezar el año; «Generada en ${Y}» = el resto, lo que se ha separado del presupuesto en los meses cerrados. El presupuesto lleva el resultado de ${Y - 1} a reservas desde el 1 de enero y el real lo mantiene como resultado pendiente de aplicar hasta que se registre la aplicación. Pincha en una desviación para ver el cálculo.`));
}

// ---------- Proyecciones (Fase 3): balance, tesorería, EOAF y ratios de cada año proyectado ----------
// El año 1 es el presupuesto base tal cual (su apertura: último cierre o rolling forecast, y sus hipótesis). Cada año
// siguiente parte del balance previsto a 31/12 del anterior (el resultado pasa a reservas) y se mueve con su cuenta de
// resultados proyectada y sus hipótesis: las que no se escriben son las aplicadas el año anterior. Financieros (J) e
// impuesto (L) los calcula el motor (préstamos según sus cuadros, coste del circulante e impuesto sobre el resultado).
export const HIP_PROY = HIP.filter(x => x.k !== "rappel_pct");
// Apertura de un año proyectado: saldos de diciembre del anterior con el resultado (6, 7, 129) y las reservas de previsión
// juntos, y las cuentas de previsión del año (que el motor rehace) pasadas a sus cuentas «de años anteriores»
function aperturaSig(Mp){
  const s = Mp.meses[Mp.meses.length - 1].s, o = {}; let res = 0;
  const add = (c, v) => { o[c] = (o[c] || 0) + v; };
  for (const [c, v] of s){
    if (/^[67]/.test(c) || /^129/.test(c) || c === "113000099" || c === "121000099") res += v;
    else if (c === "475200099") add("475200098", v);
    else if (c === "213000099") add("213000098", v);
    else if (c === "281300099") add("281300098", v);
    else add(c, v);
  }
  if (Math.abs(res) >= 0.005) add(res > 0 ? "121000099" : "113000099", res);
  return o;
}
// «Datos reales» del año anterior para el motor (flujos de los dos últimos meses y saldos): los de la proyección del año anterior
function realSig(R, Mp, pyg){
  const acu = new Map(), ks = new Set(Mp.S0.keys()); for (const m of Mp.meses) for (const c of m.s.keys()) ks.add(c);
  for (const c of ks) acu.set(c, [Mp.S0.get(c) || 0, ...Mp.meses.map(m => m.s.get(c) || 0)]);
  const real = []; for (const L of Object.keys(pyg)) (pyg[L] || []).forEach((v, i) => { if (v) real.push({ mes:i + 1, g1:L + ".", g2:"", cuenta:"", importe:v }); });
  return { ...R, Y0:Mp.Y, h:12, B:{ acu }, real, dh:[], biva:null, brep:null, rf:[], fichero:null, proy:true };
}
// base: { pyg (A..K por meses, sin J ni L), hip (las del presupuesto) }; anios: [{ Y, pyg, hip:{clave:valor}, capex }]
// Devuelve { cargando } mientras se lee el cierre, { error } / { sinCierre }, o { Ms:[motor de cada año], R0, apLab }
export function motorProyeccion(Yb, base, anios){
  const Y0 = Yb - 1, Rb = S.base.get(Y0);
  if (!Rb){ cargarBase(Y0); return { cargando:true }; }
  if (Rb.error) return { error:Rb.msg || "sin permiso de Cierres" };
  if (Rb.sinCierre) return { sinCierre:true, Y0 };
  const hipB = base.hip || {}, rfSel = hipB.apertura_rf ? (Rb.rf || []).find(x => `${x.modo}|${x.presupuesto_id}` === hipB.apertura_rf) : null;
  const M0 = motor(Rb, Yb, base.pyg, hipB, rfSel ? { S0:rfSel.c31.saldos, hist:rfSel.c31 } : {}); M0.ebitdaAnual = ebitda(base.pyg);
  const apLab = rfSel ? `rolling forecast ${rfSel.modo === "ppto" ? "sobre presupuesto" : "con datos actuales"} a 31/12/${Y0}` : `cierre de ${MESL[Rb.h - 1]} ${Y0}${Rb.h < 12 ? ` (como si fuera el 31/12/${Y0})` : ""}`;
  const Ms = [M0]; let R = Rb, Mp = M0, pp = base.pyg;
  for (const a of anios){
    R = realSig(R, Mp, pp);
    // Hipótesis del año: las escritas en el año; las de la tabla (días, IVA…) que no se escriben, las aplicadas el año anterior.
    // Inversiones, objetivos de existencias y otras partidas de balance son de cada año (no se heredan).
    const hip = { ...Mp.H, ...(a.hip || {}) };
    // Bases negativas pendientes: lo que queda del año anterior, salvo que se escriba en el año
    const binEsc = a.hip && a.hip.bin_pend != null && a.hip.bin_pend !== "";
    if (!binEsc) hip.bin_pend = Math.round(Mp.binFin * 100) / 100;
    const M = motor(R, a.Y, a.pyg, hip, { S0:aperturaSig(Mp) });
    // Días de la apertura (columna «Apert.» de los ratios): los de diciembre del año anterior
    const u = Mp.meses[Mp.meses.length - 1], d = (sal, b) => u[b] ? Math.abs(u[sal]) / u[b] * 30 : null;
    M.sug = { ...M.sug, bin_pend:Math.round(Mp.binFin * 100) / 100, dias_cobro:d("cli","bCli"), dias_prov:d("prov","bProv"), dias_acr:d("acr","bAcr"), dias_exist:d("exi","bExi"), det:k => k === "bin_pend" ? { formula:[`Pendientes al empezar ${a.Y - 1} − compensadas en ${a.Y - 1} + base negativa de ${a.Y - 1} = ${eur(Mp.H.bin_pend || 0)} − ${eur(Mp.binComp)} + ${eur(Math.max(0, Mp.binFin - (Mp.H.bin_pend || 0) + Mp.binComp))} = ${eur(Mp.binFin)}`], tablas:[] } : { formula:[`Días a 31/12/${a.Y - 1} en la proyección de ${a.Y - 1}.`] } };
    M.proy = true; M.ebitdaAnual = ebitda(a.pyg); Ms.push(M); Mp = M; pp = a.pyg;
  }
  return { Ms, R0:Rb, apLab, rfSel };
}
// Cifras de balance de un año (para la lista y la comparación de escenarios)
export function resumenBalProy(P, k){
  const M = P.Ms[k]; if (!M) return null;
  const u = M.meses[M.meses.length - 1], B = M.BM[M.BM.length - 1], eb = M.ebitdaAnual || 0;
  const r = ratios(B, u, eb), circ = M.meses.map(m => m.circ), mx = Math.max(...circ);
  return { caja:u.caja, circ:u.circ, fm:r.fm, dfn:r.dfn, dfnEbitda:r.dfnEbitda, pn:B.val.get("PN") || 0, maxCirc:mx, mesMax:M.meses[circ.indexOf(mx)].i, res:M.meses.reduce((s, m) => s + m.bai + m.L, 0), autonomia:r.autonomia, eb };
}

// ctx: { P (motorProyeccion), anios:[Yb..Yb+N], pygs:[pyg de cada año], hipEsc(k) → hipótesis escritas del año k (1..N),
//        hipBase (las del presupuesto base), puedeEd, guardarHip(k, patch), base:{ id, nombre }, cambiarBase(), nota(txt) }
export function tabBalanceProy(box, ctx){
  const P = ctx.P;
  if (P.cargando){ box.append(el("div","card empty",`Cargando el cierre de ${ctx.anios[0] - 1} y la financiación…`)); return; }
  if (P.error){ box.append(el("div","card empty", "No se han podido cargar los datos reales (hace falta permiso de Cierres): " + P.error)); return; }
  if (P.sinCierre){ box.append(el("div","card empty", `No hay cierre de ${P.Y0} cargado en Finanzas › Cierres: es el balance de partida del presupuesto base.`)); return; }
  const Ms = P.Ms, A = ctx.anios, N = A.length - 1;
  if (S.proyAnio != null && !A.includes(S.proyAnio)) S.proyAnio = null;
  const ya = S.proyAnio, k = ya == null ? null : A.indexOf(ya), M = k == null ? null : Ms[k];
  // Referencia del balance de partida y del presupuesto base
  const ref = el("p","hint pto-bal-ref");
  ref.append(document.createTextNode(`Presupuesto base: «${ctx.base.nombre}» ${A[0]} · balance de partida: ${P.apLab} · `));
  ctx.nota(`El año ${A[0]} es el presupuesto base tal cual: su balance de partida (el último cierre o el rolling forecast que tenga elegido) y sus hipótesis de balance, que se cambian en el propio presupuesto (pestaña Balance y tesorería). Cada año siguiente parte del balance previsto a 31/12 del anterior, con su resultado pasado a reservas. Para tomar otro escenario de presupuesto como base, «Cambiar el presupuesto base».`);
  const vb = el("a",null,"Abrir el presupuesto base"); vb.href = "#presupuesto-" + ctx.base.id; ref.append(vb);
  if (ctx.cambiarBase){ ref.append(" · "); const cb = el("a",null,"Cambiar el presupuesto base"); cb.href = "#"; cb.addEventListener("click", e => { e.preventDefault(); ctx.cambiarBase(); }); ref.append(cb); }
  box.append(ref);
  // Avisos del balance de partida (un descuadre de la apertura se arrastra a todos los años: se avisa una vez)
  for (const a of Ms[0].avisos) box.append(el("p","cie-aviso", a));
  Ms.slice(1).forEach((X, j) => { if (Math.abs(X.cuadre0 - Ms[0].cuadre0) > 1) box.append(el("p","cie-aviso", `${A[j + 1]}: el balance de partida no cuadra (diferencia ${eur(X.cuadre0)} €).`)); });
  // KPIs: del año elegido o de toda la proyección
  const lim = P.R0.limPool, rs = Ms.map((_, j) => resumenBalProy(P, j));
  const kk = M ? [k] : Ms.map((_, j) => j), ult = rs[kk[kk.length - 1]], ini = k ? rs[k - 1] : null;
  const resT = kk.reduce((s, j) => s + rs[j].res, 0), mx = kk.reduce((b, j) => rs[j].maxCirc > b.v ? { v:rs[j].maxCirc, j } : b, { v:-Infinity, j:kk[0] });
  const kp = el("div","kpis"), Yf = A[kk[kk.length - 1]];
  const kpi = (t, v, d, mal) => { const c = el("div","kpi" + (mal ? " bad" : "")); c.append(el("small",null,t), el("b",null,v)); if (d) c.append(el("span","delta" + (d.c ? " " + d.c : ""), d.t)); return c; };
  const dv = (a, b, inv) => { if (b == null) return null; const x = a - b; return { t:`${x > 0 ? "+" : ""}${eur(x) || "0"} € frente a ${A[k - 1]}`, c: Math.abs(x) < 0.5 ? "" : (x > 0) !== !!inv ? "up" : "down" }; };
  kp.append(kpi(M ? `Resultado ${ya}` : `Resultado acumulado ${A[0]}-${A[N]}`, eur(resT) + " €", null, resT < 0),
    kpi(`Fondo de maniobra · dic ${Yf}`, eur(ult.fm) + " €", ini && dv(ult.fm, ini.fm), ult.fm < 0),
    kpi(`Deuda financiera neta · dic ${Yf}`, eur(ult.dfn) + " €", ini && dv(ult.dfn, ini.dfn, true)),
    kpi("Máximo dispuesto de circulante", eur(mx.v) + " €", { t:`${MESL[rs[mx.j].mesMax]} ${A[mx.j]}${lim ? ` · límite del pool ${eur(lim)} €` : ""}`, c: lim && mx.v > lim ? "down" : "" }, lim && mx.v > lim));
  box.append(kp);
  if (lim){ const sup = []; Ms.forEach((X, j) => { const m2 = X.meses.filter(m => m.circ > lim).map(m => MES[m.i]); if (m2.length && kk.includes(j)) sup.push(`${A[j]} (${m2.join(", ")})`); });
    if (sup.length) box.append(el("p","cie-aviso", `La necesidad de circulante supera el límite del pool (${eur(lim)} € según el CRM Financiero) en ${sup.join("; ")}.`)); }
  // Controles: año (todos o uno) y vista
  const ctl = el("div","ctrl");
  const sa = el("div","seg"), bt = (t, v, tit) => { const b = el("button",null,t); b.type = "button"; if (tit) b.title = tit; b.setAttribute("aria-pressed", String(S.proyAnio === v)); b.addEventListener("click", () => { S.proyAnio = v; render(); }); sa.append(b); };
  bt("Todos los años", null, "Un dato por año (saldos a 31/12, flujos del año)"); A.forEach((y, j) => bt(j ? String(y) : `${y} (base)`, y, "Mes a mes de " + y));
  const fa = el("div","fld"); fa.append(el("span",null,"Años"), sa); ctl.append(fa);
  const sv = el("div","seg");
  for (const [v, t] of VISTAS_BAL){ const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", String((S.vistaP || "hip") === v)); b.addEventListener("click", () => { S.vistaP = v; render(); }); sv.append(b); }
  const fv = el("div","fld"); fv.append(el("span",null,"Vista"), sv); ctl.append(fv);
  const vista = S.vistaP || "hip";
  if (vista !== "hip") botonesGrupos(ctl);
  box.append(ctl);
  if (vista === "hip") return vistaHipProy(box, ctx, Ms, k);
  if (M){
    const Y = A[k], cx = { D:{ p:{ anio:Y }, bal:{ hip:{} } }, puedeEd:false };
    if (vista === "bal") vistaBal(box, M, [{ lab:`Apert.`, cls:"cie-acu" }, ...MES.map(m => ({ lab:`${m} ${String(Y).slice(2)}` }))], cx);
    else if (vista === "tes") vistaTes(box, M, Y, M.R, null);
    else if (vista === "eoaf") vistaEoaf(box, M, Y);
    else if (vista === "deu") vistaDeuda(box, M, Y);
    else vistaRat(box, M, Y, ctx.pygs[k], M.R);
    return;
  }
  if (vista === "bal") vistaBalProy(box, Ms, A, ctx.nota);
  else if (vista === "tes") vistaTesProy(box, Ms, A, P.R0, ctx.nota);
  else if (vista === "eoaf") vistaEoafProy(box, Ms, A, ctx.nota);
  else if (vista === "deu") vistaDeudaProy(box, Ms, A, ctx.nota);
  else vistaRatProy(box, Ms, A, ctx.nota);
}

// Hipótesis por año: el año base (las aplicadas en el presupuesto, sin editar) y cada año proyectado
function vistaHipProy(box, ctx, Ms, kSel){
  const A = ctx.anios, N = A.length - 1, ed = ctx.puedeEd;
  const w = el("div","tblwrap"), t = el("table","tbl pto-hip pry-bhip"); w.append(t);
  const cg = el("colgroup"); cg.append(Object.assign(el("col"), { style:"width:30%" }), Object.assign(el("col"), { style:"width:12%" }));
  for (let j = 0; j <= N; j++) cg.append(Object.assign(el("col"), { style:`width:${58 / (N + 1)}%` }));
  t.append(cg);
  const hr = el("tr"); hr.append(el("th",null,"Hipótesis"), el("th",null,"Unidad"));
  A.forEach((y, j) => { const th = el("th","n", j ? String(y) : `${y} (base)`); if (!j) th.title = "Las aplicadas en el presupuesto base: se cambian en el presupuesto (pestaña Balance y tesorería)"; hr.append(th); });
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const celda = (j, val, d, escrito, clave, tit) => {
    const td = el("td","n"), x = HIP.find(h => h.k === clave), f = v => x ? fmtHip(x, v) : num(v, d);
    if (!j || !ed){ td.textContent = val == null ? "" : f(val); if (j && !escrito) td.classList.add("pry-her"); return td; }
    const i = el("input","pin pin-s"); i.value = val == null ? "" : f(val); i.dataset.k = `bh${j}|${clave}`; i.title = tit;
    if (!escrito) i.classList.add("pto-sug");
    i.addEventListener("focus", () => i.select());
    i.addEventListener("change", async () => { const v = i.value.trim() === "" ? null : parseNum(i.value); if (Number.isNaN(v)){ toast("Escribe un número"); return; } await ctx.guardarHip(j, { [clave]:v }); });
    td.append(i); return td;
  };
  // Resumen de las líneas de cada año (se detallan eligiendo el año)
  const res = (lab, u, fn, tit) => { const tr = el("tr","pry-bres"); const tl = el("td",null,lab); tl.title = tit; tr.append(tl, el("td","pto-u", u));
    A.forEach((y, j) => { const v = fn(j), td = el("td","n" + (j && v === "" ? " pry-her" : "")); td.textContent = v; tr.append(td); }); tb.append(tr); };
  const hipJ = j => j ? ctx.hipEsc(j) : ctx.hipBase || {};
  for (const [glab, xs] of porGrupos(HIP_PROY)){
  filaGrupo(tb, glab, N + 3);
  for (const x of xs){
    const tr = el("tr"); const tl = el("td",null,x.lab); tl.title = x.como; tr.append(tl, el("td","pto-u", x.u));
    A.forEach((y, j) => { const esc = j ? ctx.hipEsc(j) : {}; tr.append(celda(j, Ms[j].H[x.k], x.d, j && esc[x.k] != null, x.k, x.k === "bin_pend" ? `Valor de ${y}. Vacío = las que quedan al acabar ${y - 1} (${num(Ms[j - 1] ? Ms[j - 1].binFin : null, 0)})` : `Valor de ${y}. Vacío = el del año anterior (${num(Ms[j - 1] ? Ms[j - 1].H[x.k] : null, x.d)})`)); });
    tb.append(tr);
  }
  if (xs[0].g === "bins"){
  res("Bases negativas compensadas en el año", "€", j => eur(Ms[j].binComp) || "0", "Lo que se compensa de las bases negativas pendientes con el resultado antes de impuestos del año (límite del art. 26 LIS)");
  res("Bases negativas pendientes al acabar el año", "€", j => eur(Ms[j].binFin) || "0", "Pendientes al empezar − compensadas + base negativa del año: son las del año siguiente");
  }
  }
  filaGrupo(tb, "Resto de balance" + (kSel ? "" : `: elige un año arriba (${A[1] || ""}…) para editar sus líneas por meses`), N + 3);
  res("Inversiones (capex)", "€", j => eur(Ms[j].capexM.reduce((s, c) => s + (c || 0), 0)) || "0", "Total de las líneas de inversión del año (elige el año para detallarlas por proyecto y mes)");
  res("Existencias objetivo", "", j => { const e = (hipJ(j).exi_obj) || {}, nm = Object.keys(e.m || {}).length; return e.g && e.g.v != null && e.g.v !== "" ? (e.g.t === "p" ? `${num(+e.g.v, 1)} % ventas` : `${eur(+e.g.v)} €`) + (nm ? ` (+${nm} meses)` : "") : nm ? `${nm} meses` : "por días"; }, "Existencias a fin de mes: por los días de existencias o con un % sobre ventas o un importe (elige el año para escribirlos)");
  res("Resto de partidas de balance", "€", j => { const ls = otrasMeses(hipJ(j)).lineas; return ls.length ? `${ls.length} · ${eur(ls.reduce((s, l) => s + l.meses.reduce((a, b) => a + b, 0), 0)) || "0"}` : ""; }, "Número de líneas y variación neta prevista (con el signo del balance). Elige el año para verlas y escribirlas.");
  box.append(w);
  // Año elegido: inversiones, existencias y otras partidas de balance por meses
  if (kSel != null){
    const M = Ms[kSel], edK = ed && kSel > 0, cx = { guardarHip: patch => ctx.guardarHip(kSel, patch) };
    box.append(el("h3","pto-h3", `Detalle de ${A[kSel]}${kSel ? "" : " (presupuesto base: se cambia en el presupuesto)"}`));
    tablaCapex(box, cx, M, M.R, hipJ(kSel), edK);
    tablaExi(box, cx, M, M.R, hipJ(kSel), edK);
    tablaOtras(box, cx, M, M.R, hipJ(kSel), edK);
  } else box.append(el("p","hint","Elige un año arriba para detallar sus inversiones, sus objetivos de existencias y el resto de partidas de balance mes a mes."));
  ctx.nota(`Hipótesis de balance de cada año. ${A[0]} (base) = las aplicadas en el presupuesto «${ctx.base.nombre}» (se cambian allí). En los años proyectados, lo que no se escribe en la tabla (en gris) es lo del año anterior; borra un valor para volver a heredarlo. Inversiones, existencias objetivo y otras partidas de balance son de cada año: elige el año para escribirlas por líneas y meses (lo que no se reparte por meses va a partes iguales). La amortización es la de la cuenta de resultados (I). Sin objetivo, existencias = consumo medio mensual del año × días / 30. Los financieros (J: préstamos según sus cuadros + coste del circulante sobre el dispuesto) y el impuesto (L: % sobre el resultado positivo acumulado del año, que se paga en julio del siguiente) se calculan aquí y pasan a la cuenta de resultados de la proyección. Pasa el ratón por el nombre de cada hipótesis para ver cómo se sugirió en el presupuesto.`);
}

const finAnio = M => M.BM[M.BM.length - 1];
function vistaBalProy(box, Ms, A, nota){
  const todos = [Ms[0].B0, ...Ms.map(finAnio)], filas = [];
  const cols = [{ lab:`31/12/${String(A[0] - 1).slice(2)} (apert.)`, cls:"cie-acu" }, ...A.map(y => ({ lab:`31/12/${String(y).slice(2)}` }))];
  const hoja = new Set(BAL.filter((b, i) => !(BAL[i + 1] && BAL[i + 1].niv > b.niv)).map(b => b.id));
  const nombres = c => { for (const M of Ms){ const n = M.nombres(c); if (n) return n; } return ""; };
  for (const b of BAL){
    const v = todos.map(x => x.val.get(b.id) || 0);
    if (b.niv > 0 && v.every(x => Math.abs(x) < 0.5)) continue;
    filas.push({ key:"pb|" + b.id, niv:b.niv, lab:b.lab, vals:v, cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null });
    if (!hoja.has(b.id)) continue;
    const ctas = new Map(); todos.forEach((x, i) => { for (const d of x.det.get(b.id) || []){ const a = ctas.get(d.cuenta) || Array(todos.length).fill(0); a[i] += d.v; ctas.set(d.cuenta, a); } });
    for (const [c, a] of [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((x, y) => x[0].localeCompare(y[0]))){
      const sg = b.lado === "A" ? 1 : -1;
      filas.push({ key:`pb|${b.id}|${c}`, niv:b.niv + 1, lab:`${c} · ${nombres(c)}`, vals:a, cls:"cie-lin", calc: j => j ? conSigno(explicaSaldo(Ms[j - 1], c, Ms[j - 1].meses.length - 1), sg) : { formula:[`Saldo de apertura del presupuesto base (${A[0]}).`] } });
    }
  }
  filas.push({ key:"pb|ctrl", niv:0, lab:"Control: activo − (patrimonio neto + pasivo)", vals:todos.map(x => (x.val.get("ACT") || 0) - (x.val.get("PNP") || 0)), cls:"cie-calc", rojo: v => Math.abs(v) >= 0.5 });
  tabla(box, null, cols, filas, { lab0:"Balance según el PGC (saldo a 31/12)" });
  nota("Saldos a 31/12 de cada año (pincha en el saldo de una cuenta para ver su cálculo de diciembre). Para verlo mes a mes, elige el año arriba. El resultado de cada año pasa a reservas al abrir el siguiente; las inversiones, la amortización y el impuesto previstos de años anteriores quedan en sus cuentas «de años anteriores».");
}
function vistaTesProy(box, Ms, A, R0, nota){
  const cols = [...A.map((y, j) => ({ lab: j ? String(y) : `${y} (base)` })), { lab:`Total ${A[0]}-${A[A.length - 1]}`, cls:"cie-acu" }];
  const sumF = (M, k) => M.meses.reduce((s, m) => s + (m.f[k] || 0), 0);
  const filas = [], fila = (key, niv, lab, k, cls, o = {}) => { const v = Ms.map(M => o.fn ? o.fn(M) : sumF(M, k)); filas.push({ key:"pt|" + key, niv, lab, vals: o.sinTot ? [...v, o.tot ?? null] : [...v, v.reduce((s, x) => s + (x || 0), 0)], cls,
    calc: j => j >= Ms.length ? null : o.fn ? (o.calc ? o.calc(Ms[j], j) : null) : { formula:[`Suma de los 12 meses de ${A[j]} = ${eur(sumF(Ms[j], k))}`], filas:Ms[j].meses.map(m => [`${MES[m.i]} ${A[j]}`, m.f[k] || 0]).concat([["Total", sumF(Ms[j], k), 1]]), nota:"El cálculo de cada mes está en la vista Tesorería de ese año (elige el año arriba)." } }); };
  fila("exp", 0, "Flujo de explotación", "explotacion", "wk");
  fila("cob", 1, "Cobros de clientes", "cobros", "cie-lin"); fila("pro", 1, "Pagos a proveedores", "pagosProv", "cie-lin"); fila("acr", 1, "Pagos a acreedores", "pagosAcr", "cie-lin");
  fila("per", 1, "Pagos de personal", "pagosPers", "cie-lin"); fila("iva", 1, "Liquidaciones de IVA", "iva", "cie-lin"); fila("is", 1, "Impuesto sobre beneficios del año anterior", "is", "cie-lin"); fila("otr", 1, "Otros ingresos y extraordinarios", "otros", "cie-lin");
  fila("cap", 0, "Inversiones (con IVA)", "capex", "wk");
  fila("lib", 0, "Flujo libre (explotación + inversiones)", "libre", "cie-calc");
  if (Ms.some(M => (M.OL || []).length)) fila("otb", 0, "Resto de partidas de balance", "otrasBal", "wk");
  fila("fin", 0, "Financiación", null, "wk", { fn: M => sumF(M, "intereses") + sumF(M, "prestamos") });
  fila("int", 1, "Gastos financieros", "intereses", "cie-lin"); fila("pre", 1, "Devolución de préstamos (capital)", "prestamos", "cie-lin");
  fila("nec", 0, "Excedente (+) o necesidad (−) del año", "necesidad", "cie-calc");
  fila("cir", 0, "Disposición (+) o devolución (−) de circulante", "circulante", "cie-lin");
  fila("ci", 0, "Tesorería al inicio", null, "cie-lin", { fn: M => M.meses[0].f.cajaIni, sinTot:true, tot:Ms[0].meses[0].f.cajaIni });
  fila("cf", 0, "Tesorería al final", null, "cie-calc", { fn: M => M.meses[M.meses.length - 1].f.cajaFin, sinTot:true, tot:Ms[Ms.length - 1].meses[11].f.cajaFin });
  fila("cd", 0, "Circulante dispuesto a 31/12", null, "cie-calc", { fn: M => M.meses[M.meses.length - 1].circ, sinTot:true, tot:Ms[Ms.length - 1].meses[11].circ });
  fila("cm", 0, "Máximo dispuesto de circulante en el año", null, "cie-lin", { fn: M => Math.max(...M.meses.map(m => m.circ)), sinTot:true, tot:Math.max(...Ms.flatMap(M => M.meses.map(m => m.circ))),
    calc: M => { const c = M.meses.map(m => m.circ), mx = Math.max(...c); return { formula:[`Mayor dispuesto a fin de mes de ${M.Y}: ${MESL[M.meses[c.indexOf(mx)].i]} = ${eur(mx)}`], filas:M.meses.map(m => [`${MES[m.i]} ${M.Y}`, m.circ]) }; } });
  if (R0.limPool) fila("lim", 0, "Disponible en el pool en el peor mes (límite − máximo dispuesto)", null, "cie-lin", { fn: M => R0.limPool - Math.max(...M.meses.map(m => m.circ)), sinTot:true, tot:null });
  if (R0.limPool) filas[filas.length - 1].rojo = v => v != null && v < -0.5;
  tabla(box, null, cols, filas, { lab0:"Tesorería por años" });
  nota("Flujos de cada año (suma de sus 12 meses; pincha para ver los meses). El desglose y el cálculo de cada flujo están en la vista Tesorería de cada año. Si la tesorería baja de la mínima se dispone de las líneas de circulante y los excedentes las devuelven.");
}
function vistaEoafProy(box, Ms, A, nota){
  const PER = Ms.map(M => { const imp = new Map(); for (const m of M.meses) for (const [c, v] of m.imp) imp.set(c, (imp.get(c) || 0) + v); return { B0:M.B0, B1:finAnio(M), imp }; });
  const impT = new Map(); for (const p of PER) for (const [c, v] of p.imp) impT.set(c, (impT.get(c) || 0) + v);
  PER.push({ B0:Ms[0].B0, B1:finAnio(Ms[Ms.length - 1]), imp:impT });
  const E = PER.map(p => eoaf(p.B0, p.B1, p.imp, Ms[0].R.como));
  if (!E.every(e => Math.abs(e.varFM - e.varFMdet) < 0.5)) box.append(el("p","cie-aviso","El EOAF no cuadra: la variación del fondo de maniobra (A − B) no coincide con la del activo y el pasivo corriente."));
  const Mp = { meses:Ms.map(() => ({ i:11 })), nombres:c => { for (const M of Ms){ const n = M.nombres(c); if (n) return n; } return ""; }, etq: j => `diciembre de ${A[j]}`, etqA: j => `diciembre de ${A[j] - 1}` };
  tabla(box, null, [...A.map((y, j) => ({ lab: j ? String(y) : `${y} (base)` })), { lab:`${A[0]}-${A[A.length - 1]}`, cls:"cie-acu" }], filasEoaf(E, PER, Mp), { lab0:"Estado de origen y aplicación de fondos" });
  nota("Cuadro de financiación de cada año (del balance a 31/12 del anterior al de 31/12 del año) y de toda la proyección (de la apertura del presupuesto base al último año). Pincha en cualquier importe para ver el cálculo.");
}
function vistaRatProy(box, Ms, A, nota){
  const todos = [Ms[0].B0, ...Ms.map(finAnio)], col = j => Ms[Math.max(0, j - 1)];
  const filas = filasRatios(todos, todos.map((_, j) => col(j).ventasAno), todos.map((_, j) => col(j).ebitdaAnual), "del año");
  tabla(box, null, [{ lab:`31/12/${String(A[0] - 1).slice(2)} (apert.)`, cls:"cie-acu" }, ...A.map(y => ({ lab:`31/12/${String(y).slice(2)}` }))], filas, { lab0:"Ratios a 31/12" });
  nota(RAT_NOTA + " Calculados con el balance a 31/12 de cada año, con las ventas y el EBITDA de ese año (la apertura, con los del año base).");
}

// ---------- Informe de la proyección (Exportar informe): pinta una sección en «box» sin controles ----------
// sec: bal | tes | eoaf | deu | rat. anios: años elegidos (comparativo) o anio: un año mes a mes. def: nivel desplegado.
export function pintarProyInforme(box, P, pygs, sec, o){
  const g = { def:S.def, ab:S.ab }; S.def = o.def ?? 1; S.ab = new Map();
  const nota = t => box.append(el("p","hint", t));
  try {
    if (o.anio == null){
      const A = o.anios, Ms = A.map(y => P.Ms.find(M => M.Y === y)).filter(Boolean);
      if (sec === "bal") vistaBalProy(box, Ms, A, nota);
      else if (sec === "tes") vistaTesProy(box, Ms, A, P.R0, nota);
      else if (sec === "eoaf") vistaEoafProy(box, Ms, A, nota);
      else if (sec === "deu") vistaDeudaProy(box, Ms, A, nota);
      else if (sec === "rat") vistaRatProy(box, Ms, A, nota);
    } else {
      const k = P.Ms.findIndex(M => M.Y === o.anio), M = P.Ms[k], Y = o.anio; if (!M) return;
      if (sec === "bal") vistaBal(box, M, [{ lab:"Apert.", cls:"cie-acu" }, ...MES.map(m => ({ lab:`${m} ${String(Y).slice(2)}` }))], { D:{ p:{ anio:Y }, bal:{ hip:{} } }, puedeEd:false });
      else if (sec === "tes") vistaTes(box, M, Y, M.R, null);
      else if (sec === "eoaf") vistaEoaf(box, M, Y);
      else if (sec === "deu") vistaDeuda(box, M, Y);
      else if (sec === "rat") vistaRat(box, M, Y, pygs[k], M.R);
    }
  } finally { S.def = g.def; S.ab = g.ab; }
}
