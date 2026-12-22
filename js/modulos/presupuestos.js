// APP B10 · Finanzas › Presupuestos
// Presupuestos con nombre agrupados por año. Cada año tiene una «Base»; los demás se crean copiando la base (u otro
// presupuesto) y cambiando partidas. Formato analítico: Ventas · Gastos variables · Fijos.
// En esta versión: FIJOS = Personal de estructura (RRHH M.O.E + M.O.I) y Gastos de explotación (cuentas 62x).
// Datos en el esquema «finanzas» de Supabase (migración 34). El detalle por persona exige además el permiso «rrhh».
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista, guardarLibro } from "../util.js";
import { PYG_GRUPOS, PYG_CALC, calcColumna } from "./cierres_calc.js";
import { PGC3 } from "../pgc.js";
import { tabBalance, pintarParaExportar, VISTAS_BAL } from "./pto_balance.js";

const P = { lista:null, loading:false, det:new Map(), cargando:new Set(), tab:"resumen", abiertas:new Set(), cmp:null, cmpCuentas:false, sel:new Set(), real:new Map(), plegEst:new Set(), plegGas:new Set(), plegRes:new Set(), plegVen:new Set(), plegVar:new Set(), distAb:new Set(), resVista:"meses", abM:new Map(), defM:0, apu:new Map() };
const fz = () => sb.schema("finanzas");
const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
// Nombres de grupo: los habituales en B10 y, para cualquier otro subgrupo de 3 dígitos, el del Plan General Contable (js/pgc.js)
const GRUPOS = { ...PGC3, "621":"Arrendamientos y cánones", "622":"Reparaciones y conservación", "623":"Servicios de profesionales independientes",
  "624":"Transportes", "625":"Primas de seguros", "626":"Servicios bancarios y similares", "627":"Publicidad, propaganda y relaciones públicas",
  "628":"Suministros", "629":"Otros servicios", "631":"Otros tributos" };
const CLASIF = ["M.O.E","M.O.I"];
const CLASIF_TXT = { "M.O.E":"M.O.E · mano de obra de estructura", "M.O.I":"M.O.I · mano de obra indirecta" };
const TOPE_BASE = 5101.2;   // base máxima de cotización mensual que usa Personas (2026)

// Importe con punto de miles también en 4 cifras (1.609) y d decimales
const eur = (v, d = 0) => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v * 10 ** d) / 10 ** d; if (!r) return "0";
  const [e, f] = Math.abs(r).toFixed(d).split("."); return (r < 0 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (f ? "," + f : ""); };
const pctf = v => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { maximumFractionDigits:2 }) + " %";
const varf = (a, b) => !b ? "" : ((a - b) / Math.abs(b) * 100 > 0 ? "+" : "") + ((a - b) / Math.abs(b) * 100).toLocaleString("es-ES", { maximumFractionDigits:1 }) + " %";
const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
const nz = v => v == null || v === "" ? null : +v;
const mesLab = k => k ? `${MES[+k.slice(5,7) - 1]} ${k.slice(2,4)}` : "";
// Números escritos a la española: 1.234,56 · 1234,56 · 1.500 (miles) · 1500.5
function parseNum(t){
  t = String(t ?? "").replace(/[€%\s]/g, ""); if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t); return isFinite(n) ? n : NaN;
}
const puedeEd = () => nivel("presupuestos") === "editar";
const veoPersonas = () => !!nivel("rrhh");
const edPersonas = () => puedeEd() && veoPersonas();

// ---------- Cálculos (los mismos que las vistas v_pto_personas y v_pto_gastos de la base de datos) ----------
export function calcPersona(l, p){
  const inc = l.incremento_pct ?? p.incremento_pct ?? 0;
  const bruto = l.bruto_manual ?? (+l.bruto_ref || 0) * (1 + inc / 100);
  const ss = l.ss_fija ? (+l.ss_ref || 0) : bruto * (+l.tipo_ss_pct || 0) / 100, mes = bruto + ss;
  // Por meses: el calculado (coste del mes × la parte del mes que entra en «meses») o el importe puesto a mano
  const def = mesesDef(mes, l.meses), porMes = def.map((v, i) => l.importes_mes && l.importes_mes[i] != null ? +l.importes_mes[i] : v);
  return { inc, bruto, ss, mes, def, porMes, anual: sum(porMes, v => v), aMano: !!(l.importes_mes && l.importes_mes.some(v => v != null)) };
}
// Ventas: anual repartido por meses según los días laborables; reparto por unidad de negocio en % (vacío = resto)
export function calcVentas(V){
  const anual = V.v ? V.v.importe_anual : 0, dias = V.v ? V.v.dias : Array(12).fill(0), td = sum(dias, x => x);
  // Reparto por meses: estacionalidad (calculada con las ventas reales de los dos años anteriores, o escrita a mano) o días laborables
  const reparto = V.v && V.v.reparto === "dias" ? "dias" : "estacional";
  const pctDias = dias.map(d => td ? d / td * 100 : 100 / 12), pctCalc = V.est && V.est.ok ? V.est.calc : null, ov = V.v && V.v.estac_pct;
  let pctAplic = null, sumaPct = null, estacional = false;
  if (reparto === "estacional"){ const a = Array.from({ length:12 }, (_, i) => ov && ov[i] != null ? +ov[i] : pctCalc ? pctCalc[i] : null);
    if (a.every(x => x != null)){ pctAplic = a; sumaPct = sum(a, x => x); estacional = sumaPct > 0; } }
  const peso = estacional ? pctAplic.map(x => x / sumaPct) : dias.map(d => td ? d / td : 1 / 12), meses = peso.map(w => anual * w);
  const hijos = pid => V.uen.filter(u => (u.padre_id ?? null) === pid);
  const nodos = [], avisos = [];
  const baja = (pid, frac, niv) => {
    const H = hijos(pid); if (!H.length) return;
    const fijo = sum(H.filter(u => u.pct != null), u => u.pct), restos = H.filter(u => u.pct == null);
    if (restos.length > 1) avisos.push(`Hay ${restos.length} líneas «resto» en el mismo nivel: solo puede haber una.`);
    if (fijo > 100.0001) avisos.push(`Los % de un mismo nivel suman ${eur(fijo, 2)} %: más del 100 %.`);
    if (!restos.length && Math.abs(fijo - 100) > 0.0001) avisos.push(`Los % de un mismo nivel suman ${eur(fijo, 2)} % y no hay línea «resto».`);
    for (const u of H){
      const pct = u.pct != null ? u.pct : (restos.length === 1 ? Math.max(0, 100 - fijo) : 0), f = frac * pct / 100;
      nodos.push({ u, niv, pct, resto: u.pct == null, frac: f, anual: anual * f, meses: meses.map(m => m * f) });
      baja(u.id, f, niv + 1);
    }
  };
  baja(null, 1, 0);
  return { anual, dias, td, peso, meses, nodos, avisos, reparto, estacional, pctDias, pctCalc, pctAplic, sumaPct, aMano: !!(ov && ov.some(x => x != null)), sinDatos: reparto === "estacional" && !estacional };
}
// Gastos variables sobre ventas (consumo, M.O.D): ventas brutas del mes × %, o el importe puesto a mano en el mes
export const VARIABLES = [["consumo","Consumos"],["mod","M.O.D · mano de obra directa (con ETT)"],["transporte","Transportes de ventas"],["comision","Comisiones"],["promocion","Promociones"]];
export function calcVariable(V, k){
  const CV = calcVentas(V), pct = V.v ? V.v[k + "_pct"] : null, ov = V.v ? V.v[k + "_mes"] : null;
  const fijo = k === "mod" && V.v && V.v.mod_reparto === "fijo";   // M.O.D fija: coste anual / 12 (la plantilla no sube y baja cada mes)
  const def = fijo ? Array(12).fill(pct == null ? 0 : CV.anual * pct / 100 / 12) : CV.meses.map(m => pct == null ? 0 : m * pct / 100), porMes = def.map((d, i) => ov && ov[i] != null ? ov[i] : d);
  const anual = sum(porMes, x => x);
  return { pct, fijo, def, porMes, anual, ventas:CV.meses, ventasAnual:CV.anual, aMano: !!(ov && ov.some(x => x != null)), hay: pct != null || !!(ov && ov.some(x => x != null)) };
}
// Estacionalidad de las ventas: % de cada mes con las ventas brutas reales (cuentas 700-705) de los años indicados.
// Año completo: ventas del mes / ventas del año. Año en curso (cerrado hasta el mes h): los meses 1..h se reparten el peso que
// esos meses tienen en los años completos, en proporción a sus ventas; los meses que faltan no cuentan. % calculado = media de
// los años con dato en ese mes, llevado a sumar 100.
export function calcEstacionalidad(filas, hastaDe, anios){
  const Y = anios.map(a => { const m = Array(12).fill(0); let hay = false, ult = 0;
    for (const x of filas) if (x.anio === a){ m[x.mes - 1] += x.importe; hay = true; if (Math.abs(x.importe) > 0.5) ult = Math.max(ult, x.mes); }
    return { anio:a, ventas:m, hasta: Math.min(12, hastaDe(a) || ult), hay }; }).filter(y => y.hay && y.hasta > 0);
  const comp = Y.filter(y => y.hasta === 12);
  for (const y of comp){ const t = sum(y.ventas, x => x); y.total = t; y.pct = y.ventas.map(v => t ? v / t * 100 : null); }
  const ref = comp.length ? Array.from({ length:12 }, (_, i) => sum(comp, y => y.pct[i]) / comp.length) : null;
  for (const y of Y.filter(y => y.hasta < 12)){
    const parte = sum(y.ventas.slice(0, y.hasta), x => x); y.total = parte; y.parcial = true;
    y.pctParte = y.ventas.map((v, i) => i < y.hasta && parte ? v / parte * 100 : null);
    y.pesoRef = ref ? sum(ref.slice(0, y.hasta), x => x) : null;
    y.pct = ref ? y.pctParte.map(v => v == null ? null : v * y.pesoRef / 100) : null;
  }
  const media = Array.from({ length:12 }, (_, i) => { const v = Y.filter(y => y.pct && y.pct[i] != null).map(y => y.pct[i]); return v.length ? sum(v, x => x) / v.length : null; });
  const ok = media.every(x => x != null), tm = ok ? sum(media, x => x) : 0;
  return { anios:Y, media, calc: ok && tm ? media.map(x => x / tm * 100) : null, ok: ok && tm > 0 };
}
export const mesesDef = (mes, meses) => Array.from({ length:12 }, (_, i) => mes * Math.max(0, Math.min(1, (+meses || 0) - i)));
export function calcGasto(g, p, dets){
  const D = dets || [];
  const base = g.usar_detalle ? sum(D, d => d.importe_anual) : (+g.base_anual || 0);
  const pct = g.pct ?? p.ipc_pct ?? 0, calculado = base * (1 + pct / 100);
  return { base, pct, calculado, importe: g.importe_manual ?? calculado, detalle: sum(D, d => d.importe_anual), sinImporte: D.filter(d => d.importe_anual == null).length };
}
const numRow = (r, ks) => { for (const k of ks) if (r[k] != null) r[k] = +r[k]; return r; };

// ---------- Carga ----------
const arrN = a => Array.isArray(a) ? a.map(x => x == null ? null : +x) : null;
// Fila de pto_ventas con los números convertidos
const normVentas = x => ({ ...x, importe_anual:+x.importe_anual || 0, dias:(x.dias || []).map(d => +d || 0), consumo_pct:nz(x.consumo_pct), consumo_mes:arrN(x.consumo_mes), mod_pct:nz(x.mod_pct), mod_mes:arrN(x.mod_mes),
  transporte_pct:nz(x.transporte_pct), transporte_mes:arrN(x.transporte_mes), comision_pct:nz(x.comision_pct), comision_mes:arrN(x.comision_mes), promocion_pct:nz(x.promocion_pct), promocion_mes:arrN(x.promocion_mes), amort_anual:nz(x.amort_anual), extra_mes:arrN(x.extra_mes), estac_pct:arrN(x.estac_pct) });
async function cargarLista(){
  P.loading = true;
  try{
    const [p, g, t, v] = await Promise.all([
      fz().from("presupuestos").select("*").order("anio", { ascending:false }).order("es_base", { ascending:false }).order("nombre"),
      fz().from("v_pto_gastos").select("presupuesto_id,grupo,cuenta,importe"),
      fz().from("v_pto_personas_totales").select("*"),
      fz().from("pto_ventas").select("*"),
    ]);
    for (const r of [p, g, t, v]) if (r.error) throw r.error;
    P.ventasL = new Map(v.data.map(x => [x.presupuesto_id, { v:normVentas(x), uen:[] }]));
    P.lista = p.data.map(x => numRow(x, ["ipc_pct","incremento_pct"]));
    P.totG = new Map(); P.totP = new Map();
    for (const r of g.data){ const k = r.presupuesto_id; P.totG.set(k, (P.totG.get(k) || 0) + (+r.importe || 0)); }
    for (const r of t.data){ const k = r.presupuesto_id; const x = P.totP.get(k) || { "M.O.E":0, "M.O.I":0, personas:0 }; x[r.clasificacion] += +r.coste_anual || 0; x.personas += +r.personas || 0; P.totP.set(k, x); }
  } catch(e){ console.error(e); toast("No se han podido cargar los presupuestos. ¿Está ejecutada la migración 34 y el esquema «finanzas» expuesto?"); P.lista = []; P.totG = new Map(); P.totP = new Map(); }
  P.loading = false; render();
}
async function cargarDet(id){
  if (P.cargando.has(id)) return; P.cargando.add(id);
  try{
    const { data:p, error } = await fz().from("presupuestos").select("*").eq("id", id).maybeSingle(); if (error) throw error;
    if (!p){ P.det.set(id, { noExiste:true }); return; }
    numRow(p, ["ipc_pct","incremento_pct"]);
    const g = await fz().from("pto_gastos").select("*").eq("presupuesto_id", id).order("grupo").order("orden").order("cuenta"); if (g.error) throw g.error;
    const ids = g.data.map(x => x.id);
    const d = ids.length ? await fz().from("pto_gastos_detalle").select("*").in("gasto_id", ids).order("orden").order("id") : { data:[] }; if (d.error) throw d.error;
    let personas = null, totales = [];
    if (veoPersonas()){ const r = await fz().from("pto_personas").select("*").eq("presupuesto_id", id).order("clasificacion").order("departamento").order("orden").order("nombre"); if (r.error) throw r.error; personas = r.data.map(x => { numRow(x, ["bruto_ref","ss_ref","tipo_ss_pct","incremento_pct","bruto_manual","meses"]); x.importes_mes = Array.isArray(x.importes_mes) ? x.importes_mes.map(v => v == null ? null : +v) : null; return x; }); }
    else { const r = await fz().from("v_pto_personas_totales").select("*").eq("presupuesto_id", id); if (r.error) throw r.error; totales = r.data; }
    // Base del año para comparar (si este no es la base)
    let base = null;
    const b = await fz().from("presupuestos").select("id,nombre").eq("anio", p.anio).eq("es_base", true).maybeSingle();
    if (b.data && b.data.id !== id){
      const [bg, bt] = await Promise.all([fz().from("v_pto_gastos").select("cuenta,grupo,importe").eq("presupuesto_id", b.data.id), fz().from("v_pto_personas_totales").select("*").eq("presupuesto_id", b.data.id)]);
      base = { ...b.data, gastos:new Map((bg.data || []).map(x => [x.cuenta, +x.importe || 0])), grupos:{}, rrhh:{ "M.O.E":0, "M.O.I":0 } };
      for (const x of bg.data || []) base.grupos[x.grupo] = (base.grupos[x.grupo] || 0) + (+x.importe || 0);
      for (const x of bt.data || []) base.rrhh[x.clasificacion] += +x.coste_anual || 0;
    }
    const det = new Map(); for (const x of d.data){ numRow(x, ["importe_anual"]); if (!det.has(x.gasto_id)) det.set(x.gasto_id, []); det.get(x.gasto_id).push(x); }
    try { await cargarReal([p.anio - 2, p.anio - 1]); } catch(e){ console.warn("Sin datos reales", e); }
    let est = null;
    try { est = await cargarEstacionalidad(p.anio); } catch(e){ console.warn("Sin ventas reales para la estacionalidad", e); est = { ok:false, error:true, anios:[] }; }
    const [vv, vu] = await Promise.all([fz().from("pto_ventas").select("*").eq("presupuesto_id", id).maybeSingle(), fz().from("pto_ventas_uen").select("*").eq("presupuesto_id", id).order("orden").order("id")]);
    if (vv.error) throw vv.error; if (vu.error) throw vu.error;
    const ventas = { v: vv.data ? normVentas(vv.data) : null, uen:(vu.data || []).map(x => numRow(x, ["pct"])), est };
    const extra = await cargarExtra(id, p.anio);
    // Balance y tesorería (migración 86): hipótesis y financieros / impuesto calculados
    let bal = { hip:{} };
    try { const r = await fz().from("pto_balance").select("*").eq("presupuesto_id", id).maybeSingle(); if (r.error) throw r.error;
      if (r.data) bal = { ...r.data, hip:r.data.hip || {}, j_mes:Array.isArray(r.data.j_mes) ? r.data.j_mes.map(Number) : null, l_mes:Array.isArray(r.data.l_mes) ? r.data.l_mes.map(Number) : null }; }
    catch(e){ console.warn("Sin balance del presupuesto (¿migración 86?)", e); }
    P.det.set(id, { p, ventas, extra, bal, gastos:g.data.map(x => { numRow(x, ["base_anual","pct","importe_manual"]); x.distrib = x.distrib || "constante"; x.distrib_pct = Array.isArray(x.distrib_pct) ? x.distrib_pct.map(v => v == null ? null : +v) : null; return x; }), detalle:det, personas, totales, base });
  } catch(e){ console.error(e); toast("No se ha podido cargar el presupuesto."); P.det.set(id, { error:true }); }
  finally { P.cargando.delete(id); render(); }
}
// Para Proyecciones: cuenta de resultados analítica (por meses) de un presupuesto, con la misma lógica que su Resumen
// o.sinFin (por defecto): sin financieros (J) ni impuesto (L); Cierres › Rolling forecast los pide con { sinFin:false }
export async function pygDePresupuesto(id, o = { sinFin:true }){
  for (let i = 0; i < 300 && P.cargando.has(id); i++) await new Promise(r => setTimeout(r, 100));
  let D = P.det.get(id);
  if (!D || D.error){ P.det.delete(id); await cargarDet(id); D = P.det.get(id); }
  if (!D || D.error) throw new Error("No se ha podido cargar el presupuesto base");
  if (D.noExiste) return null;
  return { p:D.p, G:pygPresupuesto(D, o) };
}
export const listaPresupuestos = async () => { const r = await fz().from("presupuestos").select("id,nombre,anio,es_base,oficial").order("anio", { ascending:false }).order("es_base", { ascending:false }).order("nombre"); if (r.error) throw r.error; return r.data; };
// ---------- K. Resultados extraordinarios por cuenta (migración 79) ----------
// Cuentas del grupo K de la cuenta analítica (finanzas.cierre_cuentas) con su real de los dos años anteriores (finanzas.real_pyg)
const signoK = c => String(c).startsWith("7") ? 1 : -1;   // 7xx = ingreso; el resto, gasto
async function cargarExtra(id, anio){
  try{
    const [ex, kc, kr] = await Promise.all([
      fz().from("pto_extraordinarios").select("*").eq("presupuesto_id", id),
      fz().from("cierre_cuentas").select("anio,cuenta,nombre,g2").like("g1", "K.%").order("anio"),
      fz().from("real_pyg").select("anio,cuenta,cuenta_nombre,g2,importe").like("g1", "K.%").in("anio", [anio - 2, anio - 1]).range(0, 9999),
    ]);
    if (ex.error) throw ex.error;
    const cu = new Map();
    for (const c of kc.data || []) cu.set(c.cuenta, { cuenta:c.cuenta, nombre:(c.nombre || "").trim(), g2:c.g2 || "(sin subgrupo)" });   // la del último año manda
    const real = new Map();
    for (const r of kr.data || []){ if (!cu.has(r.cuenta)) cu.set(r.cuenta, { cuenta:r.cuenta, nombre:(r.cuenta_nombre || "").trim(), g2:r.g2 || "(sin subgrupo)" });
      const x = real.get(r.cuenta) || {}; x[r.anio] = (x[r.anio] || 0) + (+r.importe || 0); real.set(r.cuenta, x); }
    const lineas = new Map(ex.data.map(x => [x.cuenta, { ...x, importe_anual:+x.importe_anual || 0 }]));
    for (const l of lineas.values()) if (!cu.has(l.cuenta)) cu.set(l.cuenta, { cuenta:l.cuenta, nombre:l.nombre || "", g2:"(sin subgrupo)" });
    return { lineas, real, cuentas:[...cu.values()].sort((a, b) => a.g2.localeCompare(b.g2) || a.cuenta.localeCompare(b.cuenta)) };
  } catch(e){ console.warn("Extraordinarios por cuenta no disponibles (¿migración 79?)", e); return { lineas:new Map(), real:new Map(), cuentas:[], error:true }; }
}
function tablaExtraCuentas(box, D){
  const p = D.p, X = D.extra, ed = puedeEd(), a1 = p.anio - 2, a2 = p.anio - 1;
  if (!X || X.error){ box.append(el("p","hint","El importe anual por cuenta necesita la migración 79.")); return; }
  const usada = c => X.lineas.has(c.cuenta) || Object.values(X.real.get(c.cuenta) || {}).some(v => Math.abs(v) >= 0.5);
  const vis = P.extraTodas ? X.cuentas : X.cuentas.filter(usada);
  const bar = el("div","pto-dbar"); bar.append(el("h4","pto-h4","Importe anual por cuenta"));
  const lb = el("label","pto-chk"), ck = el("input"); ck.type = "checkbox"; ck.checked = !!P.extraTodas; ck.addEventListener("change", () => { P.extraTodas = ck.checked; render(); });
  lb.append(ck, document.createTextNode(` Ver todas las cuentas del grupo (${X.cuentas.length})`)); bar.append(lb); box.append(bar);
  if (!vis.length){ box.append(el("p","hint", X.cuentas.length ? "Ninguna cuenta del grupo tiene movimientos en los dos años anteriores. Marca «Ver todas las cuentas del grupo»." : "No hay cuentas del grupo K en los cierres cargados.")); return; }
  const t = el("table","tbl pto-ven pto-ext"), hr = el("tr");
  for (const [h, n] of [["Cuenta",0],[`Real ${a1}`,1],[`Real ${a2}`,1],[`Importe anual ${p.anio}`,1],["Por mes",1],["En la cuenta de resultados",1]]) hr.append(el("th", n ? "n" : null, h));
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  let tot = 0;
  for (const g2 of [...new Set(vis.map(c => c.g2))]){
    // Subgrupos desplegables (▾ / ▸); el total del subgrupo se ve también plegado
    P.plegExt = P.plegExt || new Set(); const pleg = P.plegExt.has(g2), Cs = vis.filter(c => c.g2 === g2);
    const totG = Cs.reduce((s, c) => { const l = X.lineas.get(c.cuenta); return s + (l && l.importe_anual ? signoK(c.cuenta) * l.importe_anual : 0); }, 0);
    const gr = el("tr","wk"), td = el("td"), bt = el("button","pto-tog", pleg ? "▸" : "▾"); bt.type = "button"; bt.title = pleg ? "Desplegar" : "Agrupar"; bt.setAttribute("aria-expanded", String(!pleg));
    bt.addEventListener("click", () => { if (pleg) P.plegExt.delete(g2); else P.plegExt.add(g2); render(); });
    tot += totG; td.append(bt, document.createTextNode(g2)); td.colSpan = 4; gr.append(td, el("td","n", totG ? eur(totG / 12) : ""), el("td","n", totG ? eur(totG) : "")); tb.append(gr);
    for (const c of pleg ? [] : Cs){
      const l = X.lineas.get(c.cuenta), v = l ? l.importe_anual : null, r = X.real.get(c.cuenta) || {}, sg = signoK(c.cuenta);
      const tr = el("tr"); tr.append(el("td","pto-desc2", `${c.cuenta} · ${c.nombre}`), el("td","n", r[a1] ? eur(r[a1]) : ""), el("td","n", r[a2] ? eur(r[a2]) : ""));
      const tdi = el("td","n");
      if (ed){ const i = el("input","pin"); i.style.width = "110px"; i.value = v == null ? "" : eur(v); i.dataset.k = "kx" + c.cuenta; i.title = (sg > 0 ? "Ingreso" : "Gasto") + ": escríbelo en positivo. Vacío = sin importe";
        i.addEventListener("focus", () => i.select());
        i.addEventListener("change", () => { const n = parseNum(i.value); if (Number.isNaN(n)){ toast("Importe mal escrito"); i.value = v == null ? "" : eur(v); return; } guardarExtra(D, c, n == null || n === 0 ? null : Math.abs(n)); });
        tdi.append(i); }
      else tdi.textContent = v == null ? "" : eur(v);
      const pyg = v ? sg * v : 0;
      tr.append(tdi, el("td","n", v ? eur(sg * v / 12) : ""), el("td","n", v ? eur(pyg) : "")); tb.append(tr);
    }
  }
  const ft = el("tr","wk"); ft.append(el("td",null,"Total por cuenta"), el("td"), el("td"), el("td"), el("td","n", tot ? eur(tot / 12) : ""), el("td","n", eur(tot))); tb.append(ft);
  const w = el("div","tblwrap"); w.append(t); box.append(w,
    el("p","hint","Importe anual de cada cuenta, en positivo: las cuentas 7xx son ingresos (suman) y las demás gastos (restan). Se reparte a partes iguales en los 12 meses. El real de los dos años anteriores (de los cierres) sirve de referencia. Se suma a lo que se escriba mes a mes en la tabla de abajo."));
}
async function guardarExtra(D, c, v){
  const X = D.extra;
  if (v == null){
    if (!X.lineas.has(c.cuenta)) return;
    const r = await fz().from("pto_extraordinarios").delete().eq("presupuesto_id", D.p.id).eq("cuenta", c.cuenta).select("id");
    if (r.error || !r.data.length){ console.error(r.error); toast("No se ha podido guardar (¿permiso de edición?)"); return recargarDet(D.p.id); }
    X.lineas.delete(c.cuenta);
  } else {
    const row = { presupuesto_id:D.p.id, cuenta:c.cuenta, nombre:c.nombre || null, importe_anual:v, actualizado_en:new Date().toISOString() };
    const r = await fz().from("pto_extraordinarios").upsert(row, { onConflict:"presupuesto_id,cuenta" }).select("*");
    if (r.error || !r.data.length){ console.error(r.error); toast("No se ha podido guardar: " + ((r.error && r.error.message) || "sin permiso de edición en Presupuestos")); return recargarDet(D.p.id); }
    X.lineas.set(c.cuenta, { ...r.data[0], importe_anual:+r.data[0].importe_anual || 0 });
  }
  P.lista = null; render();
}
const recargarDet = id => { P.det.delete(id); P.lista = null; cargarDet(id); };

async function guardar(tabla, id, patch, D){
  // .select(): si la base de datos no deja cambiar la fila (permisos) no da error, solo no devuelve nada; así se detecta
  let { data, error } = await fz().from(tabla).update(patch).eq("id", id).select("id");
  if (!error && (!data || !data.length)) error = { message:"no se ha cambiado nada en la base de datos (sin permiso de edición en Presupuestos, o la línea ya no existe). Vuelve a cargar la página." };
  if (error){ console.error(error); toast("No se ha podido guardar: " + (error.message || "")); if (D) recargarDet(D.p.id); return false; }
  P.lista = null; return true;
}

// ---------- Entrada ----------
export function renderPresupuestos(app, ruta){
  // presupuesto-<id>[/<pestaña>[/<cuenta, grupo o persona>]]: desde Comparar se abre el presupuesto en la partida (ver irA)
  const m = /^presupuesto-(\d+)(?:\/(\w+)(?:\/(.+))?)?$/.exec(ruta), c = /^presupuestos-comparar\/([\d,]+)$/.exec(ruta);
  // Al entrar en una pantalla (no en cada repintado) se vuelven a leer los datos: así se ven los cambios que hayan guardado otros usuarios
  if (ruta !== P.ultRuta){ P.ultRuta = ruta; if (m){ P.det.delete(+m[1]); const cl = m[3] ? m[3].split("/") : []; P.ir = m[2] ? { tab:m[2], clave:cl[0] || null, nombre:cl.slice(1).join("/") || null, ruta, solo:!!cl[0] } : null; } else if (c){ for (const x of c[1].split(",")) P.det.delete(+x); P.abC = null; } else P.lista = null; }
  if (m) return detalle(app, +m[1]);
  if (c) return comparar(app, c[1].split(",").map(Number));
  return lista(app);
}

// «i» de información junto al título (como en Cierres y Proyecciones): recoge el subtítulo y las explicaciones de la lista
function infoTitulo(app, textos){
  const brand = app.querySelector("header.top .brand"), h1 = brand && brand.querySelector("h1"); if (!h1) return;
  const p = brand.querySelector(":scope > p"); if (p) p.remove();
  const box = el("div","cie-infobox"); for (const t of textos) box.append(el("p", null, t));
  const b = el("button","cie-info","i"); b.type = "button"; b.title = "Información de esta pantalla"; b.setAttribute("aria-expanded", String(!!P.info)); box.hidden = !P.info;
  b.addEventListener("click", e => { e.stopPropagation(); P.info = !P.info; box.hidden = !P.info; b.setAttribute("aria-expanded", String(P.info)); });
  box.addEventListener("click", e => e.stopPropagation());
  if (!infoTitulo.ok){ infoTitulo.ok = true; const cerrar = () => { if (!P.info) return; P.info = false; document.querySelectorAll(".pto-brand .cie-infobox").forEach(x => { x.hidden = true; }); document.querySelectorAll(".pto-brand .cie-info").forEach(x => x.setAttribute("aria-expanded","false")); };
    document.addEventListener("click", cerrar); document.addEventListener("keydown", e => { if (e.key === "Escape") cerrar(); }); }
  h1.append(b); brand.classList.add("cie-brand", "pto-brand"); brand.append(box);
}

// ---------- Lista por años ----------
function lista(app){
  document.title = "Presupuestos";
  cabecera(app, "Presupuestos", null, { txt:"Finanzas" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  if (!P.lista){ if (!P.loading) cargarLista(); box.append(el("div","card empty","Cargando presupuestos…")); return; }
  const acc = el("div","acc pry-acc");
  if (P.sel.size >= 2){ const cb = el("button","btn","Comparar seleccionados (" + P.sel.size + ")"); cb.addEventListener("click", () => { location.hash = "presupuestos-comparar/" + [...P.sel].join(","); }); acc.append(cb); }
  if (puedeEd()){ const nb = el("button","btn primary","Nuevo presupuesto"); nb.addEventListener("click", () => dlgNuevo()); acc.append(nb); }
  if (!P.lista.length){ const c0 = el("div","pry-gcab"); c0.append(el("span"), acc); box.append(c0); box.append(el("div","card empty", puedeEd() ? "Todavía no hay presupuestos. Crea la base del año con «Nuevo presupuesto» (marcando «Es la base del año») o ejecuta el script 34b con la base de la hoja 62." : "Todavía no hay presupuestos.")); return; }
  const anios = [...new Set(P.lista.map(x => x.anio))].sort((a,b) => b - a);
  anios.forEach((a, gi) => {
    const L = P.lista.filter(x => x.anio === a);
    // Botones (comparar y nuevo) a la altura del primer año, sin la franja blanca de arriba
    const cab = el("div","pry-gcab"); cab.append(el("h2","pto-anio", String(a))); if (gi === 0) cab.append(acc); box.append(cab);
    const w = el("div","tblwrap"), t = el("table","tbl pto-lista"); w.append(t); box.append(w);
    const hr = el("tr"); for (const [h, n, title] of [["",0],["Presupuesto",0],["",0],["Ventas",1,"Ventas brutas del año (pestaña Ventas)"],["Consumos",1],["M.O.D",1,"Mano de obra directa, con ETT"],["Costes variables",1,"Comisiones, transportes de ventas y promociones"],["Mg. contribución",1,"Ventas − consumos − M.O.D − costes variables"],["M.O.E",1,"Personal de estructura: M.O.E y M.O.I"],["Gastos de explotación",1,"Cuentas 62x"],["EBITDA",1,"Mg. contribución − M.O.E − gastos de explotación"],["Dif. EBITDA con la base",1],["Modificado",0],["",0]]){ const th = el("th", n ? "n" : null, h); if (title) th.title = title; hr.append(th); }
    t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    const base = L.find(x => x.es_base), rB = base ? resumenLista(base.id) : null;
    for (const x of L){
      const tr = el("tr", x.es_base ? "pto-base" : null);
      const ck = el("input"); ck.type = "checkbox"; ck.checked = P.sel.has(x.id); ck.title = "Seleccionar para comparar"; ck.setAttribute("aria-label","Seleccionar " + x.nombre + " para comparar");
      ck.addEventListener("change", () => { if (ck.checked) P.sel.add(x.id); else P.sel.delete(x.id); render(); });
      const tdc = el("td"); tdc.append(ck);
      const lk = el("a",null,x.nombre); lk.href = "#presupuesto-" + x.id; const tdn = el("td"); tdn.append(lk); if (x.descripcion) tdn.append(el("small","pto-desc", x.descripcion));
      const tags = el("td"); if (x.es_base) tags.append(el("span","tag neutral","Base")); if (x.oficial) tags.append(el("span","tag ok","Oficial"));
      const R = resumenLista(x.id);
      const imp = (v, cls, pct) => { const td = el("td","n" + (cls ? " " + cls : ""), R.hayVentas || v ? eur(v) : ""); if (pct && R.ventas) td.append(el("small","pto-pctl", pctf(Math.round(v / R.ventas * 1000) / 10))); return td; };
      const md = new Date(x.actualizado_en).toLocaleDateString("es-ES", { day:"2-digit", month:"2-digit", year:"numeric" });
      const dif = rB && !x.es_base ? R.ebitda - rB.ebitda : null;
      tr.append(tdc, tdn, tags, imp(R.ventas), imp(R.consumo, null, true), imp(R.mod, null, true), imp(R.cvar, null, true), imp(R.mg, "pto-b", true), imp(R.est), imp(R.gas), imp(R.ebitda, "pto-b" + (R.ebitda < 0 ? " pto-neg" : ""), true),
        el("td","n" + (dif == null || Math.abs(dif) < 0.5 ? "" : dif > 0 ? " pto-up" : " pto-down"), dif == null ? "" : Math.abs(dif) < 0.5 ? "0" : (dif > 0 ? "+" : "") + eur(dif)), el("td",null,md));
      const ac = el("td","pto-acc");
      if (puedeEd()){
        const dup = el("button","btn small","Duplicar"); dup.addEventListener("click", () => dlgNuevo(x)); ac.append(dup);
        const of = el("button","btn small", x.oficial ? "Quitar oficial" : "Marcar oficial"); of.title = "El oficial es el presupuesto aprobado del año (solo puede haber uno)";
        of.addEventListener("click", async () => { const r = await fz().rpc("marcar_oficial", { p_id:x.id, p_oficial:!x.oficial }); if (r.error){ console.error(r.error); return toast("No se ha podido cambiar"); } P.lista = null; render(); }); ac.append(of);
        const del = el("button","btn small danger","Eliminar"); del.addEventListener("click", () => eliminar(x)); ac.append(del);
      }
      tr.append(ac); tb.append(tr);
    }
  });
  infoTitulo(app, ["Presupuestos con nombre por año. Cada año tiene una base; los demás se crean a partir de ella o de otro presupuesto, cambiando partidas.", "Importes anuales en euros. Ventas = ventas brutas (pestaña Ventas). Costes variables = comisiones, transportes de ventas y promociones. Mg. contribución = ventas − consumos − M.O.D − costes variables. M.O.E = personal de estructura (coste empresa de M.O.E y M.O.I). Gastos de explotación = cuentas 62x. EBITDA = Mg. contribución − M.O.E − gastos de explotación. Debajo, el % sobre las ventas. Dif. EBITDA con la base: positiva (verde) = mejor que la base. Marca dos o más presupuestos para compararlos partida a partida."]);
}
// Cuenta de resultados resumida de un presupuesto para la lista (los mismos cálculos que el detalle)
function resumenLista(id){
  const V = P.ventasL && P.ventasL.get(id), rr = P.totP.get(id) || { "M.O.E":0, "M.O.I":0 };
  const va = k => V ? calcVariable(V, k).anual : 0;
  const ventas = V ? calcVentas(V).anual : 0, consumo = va("consumo"), mod = va("mod"), cvar = va("comision") + va("transporte") + va("promocion");
  const mg = ventas - consumo - mod - cvar, est = rr["M.O.E"] + rr["M.O.I"], gas = P.totG.get(id) || 0;
  return { hayVentas: !!ventas, ventas, consumo, mod, cvar, mg, est, gas, ebitda: mg - est - gas };
}

async function eliminar(x){
  if (!confirm(`¿Eliminar el presupuesto «${x.nombre}» (${x.anio}) con todas sus partidas?${x.es_base ? "\n\nEs la BASE del año: los presupuestos copiados de ella no se borran." : ""}\n\nNo se puede deshacer.`)) return;
  const { error } = await fz().from("presupuestos").delete().eq("id", x.id);
  if (error){ console.error(error); return toast("No se ha podido eliminar"); }
  P.sel.delete(x.id); P.det.delete(x.id); P.lista = null; toast("Presupuesto eliminado"); render();
}

// ---------- Nuevo / duplicar ----------
function dialogo(id, titulo, sub){
  let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog"); dlg.id = id; dlg.style.maxWidth = "560px"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f); f.append(el("h2",null,titulo)); if (sub) f.append(el("p","sub",sub)); return { dlg, f };
}
const campo = (lab, node, hint) => { const x = el("div","f"); x.append(el("label",null,lab), node); if (hint) x.append(el("span","hint",hint)); return x; };
function botones(f, dlg, txt, extra){ const a = el("div","actions"); if (extra) a.append(extra); const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary", txt || "Guardar"); a.append(cn, ok); f.append(a); return ok; }

function dlgNuevo(origen){
  const L = P.lista || [];
  const { dlg, f } = dialogo("dlgPtoNuevo", origen ? "Duplicar presupuesto" : "Nuevo presupuesto", origen ? `Se copian todas las partidas de «${origen.nombre}» (${origen.anio}): personas, cuentas, detalle por proveedor y porcentajes.` : "Puedes partir de la base del año, de otro presupuesto (se copian todas sus partidas) o crearlo vacío.");
  const anio = el("input"); anio.type = "number"; anio.min = 2020; anio.max = 2100; anio.value = origen ? origen.anio : (L[0] ? L[0].anio : new Date().getFullYear());
  const nom = el("input"); nom.autocomplete = "off"; nom.placeholder = "Ej.: IPC 3 %, Con nueva comercial…"; if (origen) nom.value = origen.nombre + " (copia)";
  const des = el("input"); des.autocomplete = "off"; des.placeholder = "Qué cambia respecto a la base (opcional)";
  const src = el("select");
  const pintaSrc = () => {
    const a = +anio.value, v = src.value; src.textContent = "";
    if (!origen){ src.append(new Option("Vacío (sin partidas)", "")); }
    const base = L.find(x => x.anio === a && x.es_base);
    const ord = [...L].sort((x, y) => (y.anio === a) - (x.anio === a) || y.anio - x.anio || (y.es_base - x.es_base));
    for (const x of ord) src.append(new Option(`${x.anio} · ${x.nombre}${x.es_base ? " (base)" : ""}${x.oficial ? " (oficial)" : ""}`, x.id));
    src.value = origen ? origen.id : (v && [...src.options].some(o => o.value === v) ? v : (base ? base.id : ""));
    esb.disabled = !!base; lb.title = base ? `El año ${a} ya tiene base: «${base.nombre}»` : "";
    if (base) esb.checked = false;
  };
  const esb = el("input"); esb.type = "checkbox"; const lb = el("label","chk"); lb.append(esb, " Es la base del año");
  f.append(campo("Año", anio), campo("Nombre", nom, "Único dentro del año."), campo("Descripción", des), campo("Partir de", src), lb);
  anio.addEventListener("input", pintaSrc); pintaSrc();
  const err = el("span","err"); f.append(err);
  const ok = botones(f, dlg, origen ? "Duplicar" : "Crear");
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    const a = +anio.value, n = nom.value.trim();
    if (!a || a < 2020 || a > 2100){ err.textContent = "Indica un año válido."; return anio.focus(); }
    if (!n){ err.textContent = "Ponle un nombre."; return nom.focus(); }
    if (L.some(x => x.anio === a && x.nombre.toLowerCase() === n.toLowerCase())){ err.textContent = `Ya hay un presupuesto «${n}» en ${a}.`; return nom.focus(); }
    ok.disabled = true; let id;
    if (src.value){
      const r = await fz().rpc("copiar_presupuesto", { p_origen:+src.value, p_anio:a, p_nombre:n, p_descripcion:des.value.trim() || null });
      if (r.error){ ok.disabled = false; console.error(r.error); err.textContent = "No se ha podido crear: " + r.error.message; return; }
      id = r.data;
      if (esb.checked) await fz().from("presupuestos").update({ es_base:true }).eq("id", id);
    } else {
      const r = await fz().from("presupuestos").insert({ anio:a, nombre:n, descripcion:des.value.trim() || null, es_base:esb.checked }).select("id").single();
      if (r.error){ ok.disabled = false; console.error(r.error); err.textContent = "No se ha podido crear: " + r.error.message; return; }
      id = r.data.id;
    }
    dlg.close(); P.lista = null; toast("Presupuesto creado"); location.hash = "presupuesto-" + id;
  });
  dlg.showModal(); nom.focus();
}

// ---------- Detalle de un presupuesto ----------
// Exportar a Excel: se eligen las pestañas (y las vistas de Balance y tesorería); cada una va en su hoja de un mismo libro
const TABS_PTO = [["resumen","Resumen analítico"],["ventas","Ventas"],["variables","Gastos variables"],["estructura","Personal de estructura"],["gastos","Gastos de explotación"],["otros","Amortizaciones y extraordinarios"]];
function dlgExportar(D){
  let dlg = document.getElementById("dlgPtoExp"); if (dlg) dlg.remove(); dlg = el("dialog"); dlg.id = "dlgPtoExp"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; dlg.append(f);
  f.append(el("h2",null,"Exportar a Excel"), el("p","sub","Elige lo que quieres exportar: cada pestaña va en su propia hoja del mismo libro."));
  const ops = [...TABS_PTO.map(([k, t]) => ({ k, t })), ...VISTAS_BAL.map(([v, t]) => ({ k:"balance", v, t:`Balance y tesorería · ${t}` }))];
  const lista = el("div","pto-exp"), cks = [];
  const todos = el("label","pto-exp-todos"), ct = el("input"); ct.type = "checkbox"; ct.checked = true; todos.append(ct, " Todos");
  for (const o of ops){ const l = el("label"), c = el("input"); c.type = "checkbox"; c.checked = true; c.addEventListener("change", () => { ct.checked = cks.every(x => x.c.checked); }); l.append(c, " " + o.t); lista.append(l); cks.push({ o, c }); }
  ct.addEventListener("change", () => cks.forEach(x => { x.c.checked = ct.checked; }));
  const dl = el("label","pto-exp-todos"), cd = el("input"); cd.type = "checkbox"; cd.checked = true; dl.append(cd, " Con todo el detalle desplegado en Balance y tesorería");
  f.append(todos, lista, dl);
  const a = el("div","actions"), no = el("button","btn","Cancelar"), ok = el("button","btn primary","Exportar"); ok.type = "button"; a.append(no, ok); f.append(a);
  ok.addEventListener("click", async () => {
    const sel = cks.filter(x => x.c.checked).map(x => x.o); if (!sel.length){ toast("Elige al menos una pestaña"); return; }
    ok.disabled = true; ok.textContent = "Exportando…";
    const p = D.p, nombre = `Presupuesto ${p.anio} ${p.nombre}`, wb = XLSX.utils.book_new(), usados = new Set(), tab0 = P.tab;
    const cont = el("div","pto"); cont.style.cssText = "position:fixed;left:-30000px;top:0;width:1800px"; document.body.append(cont);
    try {
      for (const o of sel){ cont.textContent = ""; P.tab = o.k;
        if (o.k === "balance") await pintarParaExportar(cont, ctxBalance(D), o.v, cd.checked);
        else if (o.k === "ventas") tabVentas(cont, D); else if (o.k === "variables") tabVariables(cont, D); else if (o.k === "estructura") tabEstructura(cont, D);
        else if (o.k === "gastos") tabGastos(cont, D); else if (o.k === "otros") tabOtros(cont, D); else if (P.resVista === "meses") tabResumenMeses(cont, D); else tabResumen(cont, D);
        exportarVista(cont, nombre, { wb, usados, prefijo:o.t.replace("Balance y tesorería · ", "") });
      }
      if (!wb.SheetNames.length){ toast("No hay tablas que exportar en lo elegido"); return; }
      guardarLibro(wb, nombre); dlg.close();
    } catch (e){ console.error(e); toast("No se ha podido exportar: " + e.message); }
    finally { P.tab = tab0; cont.remove(); ok.disabled = false; ok.textContent = "Exportar"; }
  });
  dlg.showModal();
}

function detalle(app, id){
  const D = P.det.get(id);
  if (!D){ cargarDet(id); cabecera(app, "Presupuesto", null, { txt:"Finanzas › Presupuestos" }, "presupuestos"); app.append(el("div","pad card empty","Cargando presupuesto…")); return; }
  if (D.noExiste || D.error){ cabecera(app, "Presupuesto", null, { txt:"Finanzas › Presupuestos" }, "presupuestos"); const c = el("div","pad card empty", D.noExiste ? "Este presupuesto no existe (puede que se haya eliminado)." : "No se ha podido cargar."); const a = el("a",null," Volver a la lista"); a.href = "#presupuestos"; c.append(a); app.append(c); P.det.delete(id); return; }
  const p = D.p; document.title = `Presupuesto ${p.anio}: ${p.nombre}`;
  cabecera(app, p.nombre.includes(String(p.anio)) ? p.nombre : `${p.nombre} · ${p.anio}`, p.descripcion || (p.es_base ? "Base del año: punto de partida de los demás presupuestos." : null), { txt:"Finanzas › Presupuestos" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);

  // Cabecera: etiquetas y porcentajes junto al título; acciones y «volver» arriba a la derecha
  const hdr = app.querySelector("header.top"), h1 = hdr && hdr.querySelector(".brand h1");
  const linea = el("div","pto-titulo");
  if (h1){ h1.replaceWith(linea); linea.append(h1); }
  const tg = el("div","pto-tags"); if (p.es_base) tg.append(el("span","tag neutral","Base del año")); if (p.oficial) tg.append(el("span","tag ok","Oficial")); if (D.base) tg.append(el("span","hint","Se compara con «" + D.base.nombre + "»"));
  const par = (lab, k, hint) => { const d = el("div","fld pto-par"); const i = el("input","pin pin-s"); i.value = pctf(p[k]).replace(" %",""); i.title = hint; i.disabled = !puedeEd(); i.dataset.k = "pto-" + k;
    i.addEventListener("change", async () => { const v = parseNum(i.value); if (v == null || isNaN(v)){ toast("Escribe un porcentaje"); i.value = pctf(p[k]).replace(" %",""); return; } if (await guardar("presupuestos", p.id, { [k]:v }, D)){ p[k] = v; render(); } });
    d.append(el("span",null,lab), i); return d; };
  linea.append(tg, par("% IPC gastos", "ipc_pct", "Se aplica a todas las cuentas de gastos que no tengan su propio %"), par("% incremento salarial", "incremento_pct", "Se aplica al bruto de todas las personas que no tengan su propio %"));
  const acc = el("div","pto-hacc");
  if (puedeEd()){ const rn = el("button","btn","Nombre y descripción"); rn.addEventListener("click", () => dlgRenombrar(D)); acc.append(rn); }
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => dlgExportar(D)); acc.append(ex);
  const vl = el("a","btn","‹ Todos los presupuestos"); vl.href = "#presupuestos"; acc.append(vl);
  if (hdr) hdr.append(acc); else box.append(acc);

  // La cuenta pinchada no está en este presupuesto (solo en el otro): se crea vacía para poder completarla
  if (P.ir && !P.ir.listo && !P.ir.creada && P.ir.clave && /^\d{9}$/.test(P.ir.clave) && puedeEd()){
    const cta = P.ir.clave, I = P.ir;
    if (I.tab === "gastos" && !D.gastos.some(g => g.cuenta === cta)){ I.creada = true;
      const gr = cta.slice(0, 3), mx = Math.max(0, ...D.gastos.filter(g => g.grupo === gr).map(g => +g.orden || 0));
      fz().from("pto_gastos").insert({ presupuesto_id:id, grupo:gr, cuenta:cta, descripcion:I.nombre || null, base_anual:0, orden:mx + 10 }).then(r => {
        if (r.error){ console.error(r.error); toast("No se ha podido añadir la cuenta: " + r.error.message); return; }
        toast(`La cuenta ${cta} no estaba en este presupuesto: se ha añadido a 0 para que la completes`); P.lista = null; recargarDet(id); });
      box.append(el("div","card empty",`Añadiendo la cuenta ${cta} a este presupuesto…`)); return;
    }
    if (I.tab === "otros" && D.extra && !D.extra.error && !D.extra.lineas.has(cta) && !D.extra.cuentas.some(c => c.cuenta === cta)){ I.creada = true;
      fz().from("pto_extraordinarios").insert({ presupuesto_id:id, cuenta:cta, nombre:I.nombre || null, importe_anual:0 }).then(r => {
        if (r.error){ console.error(r.error); toast("No se ha podido añadir la cuenta: " + r.error.message); return; }
        toast(`La cuenta ${cta} no estaba en este presupuesto: se ha añadido a 0 para que la completes`); recargarDet(id); });
      box.append(el("div","card empty",`Añadiendo la cuenta ${cta} a este presupuesto…`)); return;
    }
  }
  if (P.ir && !P.ir.listo){ P.ir.listo = true; P.tab = P.ir.tab;   // primera vez: pestaña y grupos desplegados para que se vea la partida
    if (P.ir.tab === "gastos" && P.ir.clave) P.plegGas.delete(P.ir.clave.slice(0, 3));
    if (P.ir.tab === "estructura") P.plegEst.clear();
    if (P.ir.tab === "otros"){ if (P.plegExt) P.plegExt.clear(); if (P.ir.clave) P.extraTodas = true; } }
  const tabs = el("nav","tabs");
  for (const [k, t] of [["resumen","Resumen analítico"],["ventas","Ventas"],["variables","Gastos variables"],["estructura","Personal de estructura"],["gastos","Gastos de explotación"],["otros","Amortizaciones y extraordinarios"],["balance","Balance y tesorería"]]){
    const a = el("a",null,t); a.href = "#presupuesto-" + id; if (P.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); P.tab = k; if (P.ir) P.ir.solo = false; render(); }); tabs.append(a);
  }
  box.append(tabs);
  if (P.ir) setTimeout(() => irA(box), 0);
  if (P.tab === "ventas") tabVentas(box, D);
  else if (P.tab === "variables") tabVariables(box, D);
  else if (P.tab === "estructura") tabEstructura(box, D);
  else if (P.tab === "gastos") tabGastos(box, D);
  else if (P.tab === "otros") tabOtros(box, D);
  else if (P.tab === "balance") tabBalance(box, ctxBalance(D));
  else {
    // Resumen: por meses (estructura de la cuenta de resultados analítica de Cierres) o anual
    const ctl = el("div","ctrl"), sg = el("div","seg");
    for (const [v, t] of [["meses","Por meses"],["anual","Anual"]]){ const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", String(P.resVista === v)); b.addEventListener("click", () => { P.resVista = v; render(); }); sg.append(b); }
    const f = el("div","fld"); f.append(el("span",null,"Vista"), sg); ctl.append(f);
    if (P.resVista === "meses"){ const acc = el("div","acc");
      const d1 = el("button","btn small","Desplegar todo"); d1.type = "button"; d1.addEventListener("click", () => { P.abM = new Map(); P.defM = 99; render(); });
      const d2 = el("button","btn small","Agrupar todo"); d2.type = "button"; d2.addEventListener("click", () => { P.abM = new Map(); P.defM = 0; render(); });
      acc.append(d1, d2); ctl.append(acc); }
    box.append(ctl);
    if (P.resVista === "meses") tabResumenMeses(box, D); else tabResumen(box, D);
  }
}

// Contexto para la pestaña Balance y tesorería (pto_balance.js)
function ctxBalance(D){
  const id = D.p.id, G = pygPresupuesto(D, { sinFin:true }), pyg = {};
  for (const L of ["A","B","C","D","E","F","G","H","I","K"]) if (G[L]) pyg[L] = G[L].meses.slice();
  const nodos = { D:G.D, E:G.E, F:G.F, G:G.G };   // detalle de la cuenta de resultados para la tesorería
  const upsert = async patch => {
    const r = await fz().from("pto_balance").upsert({ presupuesto_id:id, ...patch, actualizado_en:new Date().toISOString() }, { onConflict:"presupuesto_id" }).select("*");
    if (r.error || !r.data || !r.data.length){ console.error(r.error); toast("No se ha podido guardar (¿migración 86?)"); return false; }
    const x = r.data[0]; D.bal = { ...x, hip:x.hip || {}, j_mes:Array.isArray(x.j_mes) ? x.j_mes.map(Number) : null, l_mes:Array.isArray(x.l_mes) ? x.l_mes.map(Number) : null }; return true;
  };
  return { D, pyg, nodos, puedeEd:puedeEd(),
    guardarHip: async patch => { const h = { ...((D.bal && D.bal.hip) || {}) }; for (const [k, v] of Object.entries(patch)){ if (v == null) delete h[k]; else h[k] = v; } if (await upsert({ hip:h })) render(); },
    guardarCalc: async (j, l, ap) => { const h = { ...((D.bal && D.bal.hip) || {}), aplicadas:ap }; if (await upsert({ hip:h, j_mes:j, l_mes:l, calculado_en:new Date().toISOString() })) render(); } };
}

function dlgRenombrar(D){
  const p = D.p, { dlg, f } = dialogo("dlgPtoNombre", "Nombre y descripción");
  const nom = el("input"); nom.value = p.nombre; const des = el("input"); des.value = p.descripcion || "";
  f.append(campo("Nombre", nom), campo("Descripción", des)); const err = el("span","err"); f.append(err); botones(f, dlg);
  f.addEventListener("submit", async ev => { ev.preventDefault(); const n = nom.value.trim(); if (!n){ err.textContent = "El nombre no puede quedar vacío."; return; }
    const { error } = await fz().from("presupuestos").update({ nombre:n, descripcion:des.value.trim() || null }).eq("id", p.id);
    if (error){ err.textContent = error.code === "23505" ? `Ya hay un presupuesto «${n}» en ${p.anio}.` : "No se ha podido guardar."; return; }
    p.nombre = n; p.descripcion = des.value.trim() || null; P.lista = null; dlg.close(); render(); });
  dlg.showModal(); nom.focus();
}

// Totales del presupuesto (para el resumen)
function totales(D){
  const p = D.p, rr = { "M.O.E":0, "M.O.I":0 }, np = { "M.O.E":0, "M.O.I":0 };
  if (D.personas) for (const l of D.personas){ rr[l.clasificacion] += calcPersona(l, p).anual; np[l.clasificacion]++; }
  else for (const t of D.totales){ rr[t.clasificacion] += +t.coste_anual || 0; np[t.clasificacion] += +t.personas || 0; }
  const gr = {}; for (const g of D.gastos){ gr[g.grupo] = (gr[g.grupo] || 0) + calcGasto(g, p, D.detalle.get(g.id)).importe; }
  return { rr, np, gr, est: rr["M.O.E"] + rr["M.O.I"], gas: sum(Object.values(gr), x => x) };
}

// ---------- Cuenta de resultados analítica del presupuesto, por meses (misma estructura que Finanzas › Cierres) ----------
// Importes con el signo de «Importe PyG»: ingresos en positivo y gastos en negativo.
function pygPresupuesto(D, o = {}){
  const p = D.p, RR = realDe(D), V = D.ventas, CV = calcVentas(V), neg = a => a.map(x => -x), z = () => Array(12).fill(0);
  const sumN = hs => { const s = z(); for (const h of hs) h.meses.forEach((v, i) => s[i] += v || 0); return s; };
  const nodo = (lab, meses, hijos = [], nota = null) => ({ lab, meses: meses || sumN(hijos), hijos, nota });
  const G = {};
  // A. Cifra de negocio: ventas brutas del presupuesto, con su reparto por unidad de negocio
  if (V.v && CV.anual){
    const uen = [], porId = new Map();
    for (const n of CV.nodos){ const x = nodo(n.u.nombre, n.meses, [], `${pctf(n.pct)}${n.resto ? " (resto)" : ""}`); porId.set(n.u.id, x); if (n.u.padre_id != null && porId.has(n.u.padre_id)) porId.get(n.u.padre_id).hijos.push(x); else uen.push(x); }
    G.A = nodo("Ventas (cifra bruta)", CV.meses, uen.length ? uen : []);
    G.A = { ...G.A, meses: CV.meses, hijos: [G.A] };
    // Rappels y pronto pago (Balance y tesorería): la cifra del presupuesto es neta; por encima, ventas brutas y rappels
    const hb = (D.bal && D.bal.hip) || {}, rp = hb.rappel_pct != null && hb.rappel_pct !== "" ? +hb.rappel_pct : hb.aplicadas ? +hb.aplicadas.rappel_pct : null;
    if (rp > 0 && rp < 100){
      const k = 1 / (1 - rp / 100), esc = n => ({ ...n, meses:n.meses.map(x => x * k), hijos:n.hijos.map(esc) });
      const br = esc(G.A.hijos[0]); br.lab = "Ventas brutas"; br.nota = `cifra neta / (1 − ${pctf(rp)})`;
      G.A = { ...G.A, hijos:[br, nodo("Rappels y descuentos por pronto pago", CV.meses.map(x => x - x * k), [], `${pctf(rp)} de las ventas brutas`)] };
    }
  }
  // C, D y E: gastos variables (% sobre ventas)
  const VR = Object.fromEntries(VARIABLES.map(([k, lab]) => [k, { lab, C:calcVariable(V, k) }]));
  const var1 = k => VR[k].C.hay ? nodo(VR[k].lab, neg(VR[k].C.porMes), [], VR[k].C.pct != null ? `${pctf(VR[k].C.pct)} de las ventas` : null) : null;
  if (VR.consumo.C.hay) G.C = nodo(null, null, [var1("consumo")]);
  if (VR.mod.C.hay) G.D = nodo(null, null, [var1("mod")]);
  const e = ["comision","promocion","transporte"].map(var1).filter(Boolean); if (e.length) G.E = nodo(null, null, e);
  // F. Personal de estructura: por sección y departamento (con el detalle por persona si hay permiso)
  if (D.personas && D.personas.length){
    const sec = [];
    for (const c of CLASIF){ const X = D.personas.filter(l => l.clasificacion === c); if (!X.length) continue;
      const deps = [...new Set(X.map(l => l.departamento || "Sin departamento"))].map(d => nodo(d, null, X.filter(l => (l.departamento || "Sin departamento") === d).map(l => nodo(l.nombre, neg(calcPersona(l, p).porMes)))));
      sec.push(nodo(CLASIF_TXT[c], null, deps)); }
    G.F = nodo(null, null, sec);
  } else if (D.totales && D.totales.length){
    G.F = nodo(null, null, CLASIF.map(c => { const a = sum(D.totales.filter(t => t.clasificacion === c), t => +t.coste_anual || 0); return a ? nodo(CLASIF_TXT[c], Array(12).fill(-a / 12), [], "anual / 12 (sin permiso de Personas)") : null; }).filter(Boolean));
  }
  // G. Otros gastos de explotación: cuentas 62x con su distribución mensual, por grupo de 3 dígitos
  if (D.gastos.length){
    const nomC = g => { const r = RR ? ((RR.c2.get(g.cuenta) || RR.c1.get(g.cuenta) || [])[0] || {}).cuenta_nombre : null; return `${g.cuenta} · ${(r || g.descripcion || "").trim()}`; };
    const grs = [...new Set(D.gastos.map(g => g.grupo))].sort();
    G.G = nodo(null, null, grs.map(gr => nodo(`${gr} · ${GRUPOS[gr] || ""}`, null, D.gastos.filter(g => g.grupo === gr).map(g => { const c = calcGasto(g, p, D.detalle.get(g.id)), ds = calcDist(g, RR); return nodo(nomC(g), ds.pct.map(x => -c.importe * x / 100)); }))));
  }
  // I. Amortizaciones: importe anual a partes iguales; K. Extraordinarios: importe de cada mes escrito a mano
  if (V.v && V.v.amort_anual) G.I = nodo(null, null, [nodo("Amortizaciones", Array(12).fill(-V.v.amort_anual / 12), [], "importe anual / 12")]);
  // K. Extraordinarios: importe anual por cuenta (anual / 12, por subgrupo) y lo escrito a mano mes a mes
  const kh = [], EX = D.extra;
  if (EX && EX.lineas.size){
    const subs = [...new Set(EX.cuentas.map(c => c.g2))].sort();
    for (const g2 of subs){ const hs = EX.cuentas.filter(c => c.g2 === g2 && EX.lineas.has(c.cuenta) && EX.lineas.get(c.cuenta).importe_anual).map(c => nodo(`${c.cuenta} · ${c.nombre}`, Array(12).fill(signoK(c.cuenta) * EX.lineas.get(c.cuenta).importe_anual / 12), [], "importe anual / 12")); if (hs.length) kh.push(nodo(g2, null, hs)); }
  }
  if (V.v && V.v.extra_mes && V.v.extra_mes.some(x => x != null && x !== 0)) kh.push(nodo("Otros (a mano, mes a mes)", V.v.extra_mes.map(x => +x || 0), [], "a mano"));
  if (kh.length) G.K = nodo(null, null, kh);
  // J y L: los calcula la pestaña Balance y tesorería (préstamos según sus cuadros, circulante e impuesto)
  const BL = D.bal || {}, hay = a => Array.isArray(a) && a.some(x => Math.abs(x) >= 0.005);
  if (!o.sinFin && hay(BL.j_mes)) G.J = nodo(null, null, [nodo("Gastos financieros (préstamos y circulante)", BL.j_mes.slice(), [], "calculado en Balance y tesorería")]);
  if (!o.sinFin && hay(BL.l_mes)) G.L = nodo(null, null, [nodo("Impuesto sobre beneficios", BL.l_mes.slice(), [], "calculado en Balance y tesorería")]);
  return G;
}

// ---------- Amortizaciones (importe anual / 12) y resultados extraordinarios (a mano, mes a mes) ----------
function tabOtros(box, D){
  const p = D.p, ed = puedeEd(), V = D.ventas, v = V.v || {}, mesAno = m => `${MESC[m]} ${String(p.anio).slice(2)}`;
  // Amortizaciones
  const s1 = el("div","card pto-var"); box.append(s1);
  const c1 = el("div","pto-dbar"); c1.append(el("h3","pto-h3","I. Amortizaciones"));
  const fa = el("div","fld"), ia = el("input","pin"); ia.style.width = "130px"; ia.value = v.amort_anual == null ? "" : eur(v.amort_anual, 2); ia.placeholder = "importe anual"; ia.disabled = !ed; ia.dataset.k = "pto-amort";
  ia.addEventListener("change", () => { const n = parseNum(ia.value); if (Number.isNaN(n) || (n != null && n < 0)){ toast("Importe mal escrito (en positivo)"); ia.value = v.amort_anual == null ? "" : eur(v.amort_anual, 2); return; } guardarVentas(D, { amort_anual:n }); });
  fa.append(el("span",null,`Amortizaciones ${p.anio} (anual)`), ia); c1.append(fa); s1.append(c1);
  const t1 = el("table","tbl pto-meses pto-ven"), h1 = el("tr"); h1.append(el("th",null,"")); for (let m = 0; m < 12; m++) h1.append(el("th","n", mesAno(m))); h1.append(el("th","n","Total")); t1.createTHead().append(h1);
  const b1 = el("tbody"); t1.append(b1); const r1 = el("tr","wk"); r1.append(el("td",null,"Amortizaciones"));
  for (let m = 0; m < 12; m++) r1.append(el("td","n", v.amort_anual ? eur(v.amort_anual / 12) : "")); r1.append(el("td","n", v.amort_anual ? eur(v.amort_anual) : "")); b1.append(r1);
  const w1 = el("div","tblwrap"); w1.append(t1); s1.append(w1, el("p","hint","Escribe el importe anual en positivo; se reparte a partes iguales entre los 12 meses y en la cuenta de resultados sale como gasto (en negativo)."));
  // Extraordinarios
  const s2 = el("div","card pto-var"); box.append(s2);
  s2.append(el("h3","pto-h3","K. Resultados extraordinarios"));
  tablaExtraCuentas(s2, D);
  s2.append(el("h4","pto-h4","Otros, a mano mes a mes"));
  const ex = v.extra_mes ? v.extra_mes.slice() : Array(12).fill(null);
  const t2 = el("table","tbl pto-meses pto-ven"), h2 = el("tr"); h2.append(el("th",null,"")); for (let m = 0; m < 12; m++) h2.append(el("th","n", mesAno(m))); h2.append(el("th","n","Total")); t2.createTHead().append(h2);
  const b2 = el("tbody"); t2.append(b2); const r2 = el("tr","wk"); r2.append(el("td",null,"Otros"));
  ex.forEach((x, i) => { const td = el("td","n");
    if (ed){ const ii = el("input","pin pin-m"); ii.style.width = "78px"; ii.value = x == null ? "" : eur(x); ii.dataset.k = "ext" + i; ii.title = "Ingreso en positivo, gasto en negativo; vacío = 0";
      ii.addEventListener("change", () => { const n = ii.value.trim() === "" ? null : parseNum(ii.value); if (Number.isNaN(n)){ toast("Importe mal escrito"); ii.value = x == null ? "" : eur(x); return; }
        const a = ex.slice(); a[i] = n; guardarVentas(D, { extra_mes: a.some(y => y != null) ? a : null }); }); td.append(ii); }
    else td.textContent = x == null ? "" : eur(x);
    r2.append(td); });
  r2.append(el("td","n", eur(sum(ex, y => +y || 0)))); b2.append(r2);
  const w2 = el("div","tblwrap"); w2.append(t2); s2.append(w2, el("p","hint","Escribe a mano el importe de cada mes: ingresos en positivo y gastos en negativo (como en la cuenta de resultados). Vacío = 0."));
  box.append(el("p","hint","Los resultados financieros se calcularán más adelante a partir de la deuda mensual; el impuesto sobre beneficios no se presupuesta."));
}

function tabResumenMeses(box, D){
  const p = D.p, G = pygPresupuesto(D), filas = [];
  const tot = m => m ? [...m, m.reduce((a, b) => a + (b || 0), 0)] : null;   // 12 meses + total
  const letra = L => G[L] ? tot(G[L].meses) : null;
  // Columnas calculadas (márgenes, EBITDA…) con las fórmulas de Cierres; los grupos sin presupuesto cuentan como 0
  const cols = Array.from({ length:13 }, (_, i) => calcColumna(g => { const t = letra(g[0]); return t ? t[i] : 0; }));
  const hechos = new Set(), calc = c => { if (hechos.has(c.id)) return; hechos.add(c.id); filas.push({ key:"calc" + c.id, niv:0, lab:c.lab, vals: cols.map(v => v[c.id]), cls: c.pct ? "cie-pct" : "cie-calc", pct:!!c.pct, calc:true }); };
  const baja = (n, niv, clave) => { for (const h of n.hijos){ const k = clave + "›" + h.lab; filas.push({ key:k, niv, lab:h.lab, vals: tot(h.meses), cls: niv === 1 ? "cie-n2" : niv >= 3 ? "cie-lin" : null, nota:h.nota }); baja(h, niv + 1, k); } };
  for (const g of PYG_GRUPOS){
    const L = g[0];
    PYG_CALC.filter(c => c.antes === L).forEach(calc);
    filas.push({ key:"G|" + g, niv:0, lab:g, cls:"wk", vals: letra(L), sin: !G[L] });
    if (G[L]) baja(G[L], 1, "G|" + g);
    PYG_CALC.filter(c => c.tras === L).forEach(calc);
  }
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg"); w.append(t);
  const hr = el("tr"); hr.append(el("th",null,"Cuenta de resultados analítica"));
  for (let m = 0; m < 12; m++) hr.append(el("th","n", `${MESC[m]} ${String(p.anio).slice(2)}`));
  hr.append(el("th","n cie-acu", `Total ${p.anio}`), el("th","n","% s/ cifra")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  const A = cols[12].A;
  let oculto = null;
  filas.forEach((f, i) => {
    const niv = f.niv;
    if (oculto != null && niv > oculto) return; oculto = null;
    const hijos = !f.calc && filas[i + 1] && filas[i + 1].niv > niv;
    const ab = hijos ? (P.abM.has(f.key) ? P.abM.get(f.key) : niv < P.defM) : true;
    const tr = el("tr", f.cls || null), td = el("td"); td.style.paddingLeft = (8 + 16 * niv + (hijos ? 0 : 24)) + "px";
    if (hijos){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab));
      b.addEventListener("click", () => { P.abM.set(f.key, !ab); if (!ab) for (let j = i + 1; j < filas.length && filas[j].niv > niv; j++){ const x = filas[j]; if (!x.calc && filas[j + 1] && filas[j + 1].niv > x.niv) P.abM.set(x.key, false); } render(); }); td.append(b); }
    td.append(document.createTextNode(f.lab)); if (f.nota) td.append(el("small","cie-nota", f.nota)); if (f.sin) td.append(el("small","cie-nota","sin presupuesto"));
    tr.append(td);
    const vals = f.vals || Array(13).fill(null);
    vals.forEach((v, j) => tr.append(el("td","n" + (j === 12 ? " cie-acu" : ""), f.pct ? (v == null ? "" : pctf(Math.round(v * 1000) / 10)) : (f.sin || v == null ? "" : eur(v)))));
    tr.append(el("td","n", f.pct || f.sin || !A || vals[12] == null ? "" : pctf(Math.round(vals[12] / A * 1000) / 10)));
    tb.append(tr);
    if (hijos && !ab) oculto = niv;
  });
  box.append(w);
  box.append(el("p","hint", `Misma estructura que la cuenta de resultados analítica de Finanzas › Cierres: ingresos en positivo y gastos en negativo. A = ventas brutas del presupuesto (pestaña Ventas, repartidas por días laborables); C, D y E = % sobre ventas (pestaña Gastos variables); F = coste de cada persona mes a mes; G = cuentas de gastos de explotación con su distribución mensual. I = amortizaciones (importe anual / 12) y K = extraordinarios a mano (pestaña Amortizaciones y extraordinarios). J = gastos financieros e L = impuesto, calculados en la pestaña Balance y tesorería (préstamos según sus cuadros, coste del circulante e impuesto sobre el resultado). Con el % de rappels de esa pestaña, A se desglosa en ventas brutas y rappels. Otros ingresos y trabajos para el inmovilizado no están presupuestados (cuentan como 0).`));
}

function tabResumen(box, D){
  const T = totales(D), B = D.base;
  const bEst = B ? B.rrhh["M.O.E"] + B.rrhh["M.O.I"] : null, bGas = B ? sum(Object.values(B.grupos), x => x) : null;
  const w = el("div","tblwrap"), t = el("table","tbl pto-res"); w.append(t);
  const H = ["Cuenta analítica","Mensual","Anual"]; if (B) H.push("Base", "Dif. base", "%");
  const hr = el("tr"); H.forEach((h, i) => hr.append(el("th", i ? "n" : null, h))); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  const difCls = d => Math.abs(d) < 0.5 ? "" : d > 0 ? " pto-mas" : " pto-menos";
  // Las filas se apuntan primero y se pintan al final: así se sabe cuáles tienen filas debajo (desplegables)
  const filas = [], fila = (lab, anual, o = {}) => filas.push({ lab, anual, o });
  const pintaFila = (lab, anual, o, clave) => {
    const tr = el("tr", o.cls || null); const td = el("td"); td.style.paddingLeft = (10 + 18 * (o.niv || 0)) + "px";
    if (clave){ const pl = P.plegRes.has(clave), b = el("button","pto-tog", pl ? "▸" : "▾"); b.type = "button"; b.title = pl ? "Desplegar" : "Agrupar"; b.setAttribute("aria-expanded", String(!pl));
      b.addEventListener("click", () => { if (P.plegRes.has(clave)) P.plegRes.delete(clave); else P.plegRes.add(clave); render(); }); td.append(b); tr.classList.add("pto-plegable"); }
    else td.style.paddingLeft = (10 + 18 * (o.niv || 0) + 24) + "px";
    td.append(o.link ? Object.assign(el("a",null,lab), { href:"#", onclick:e => { e.preventDefault(); P.tab = o.link; render(); } }) : document.createTextNode(lab)); if (o.nota) td.append(el("small","pto-desc", o.nota));
    tr.append(td);
    const sinPto = anual == null;
    if (sinPto){ const x = el("td","pto-pend", o.pendTxt || "Sin presupuesto"); x.colSpan = 2; tr.append(x); }
    else tr.append(el("td","n",eur(anual / 12)), el("td","n",eur(anual)));
    if (B){ const b = o.base; if (sinPto) tr.append(el("td"), el("td"), el("td")); else tr.append(el("td","n", b == null ? "" : eur(b)), el("td","n" + (b != null ? difCls(anual - b) : ""), b == null || Math.abs(anual - b) < 0.5 ? "" : (anual - b > 0 ? "+" : "") + eur(anual - b)), el("td","n", b == null ? "" : varf(anual, b))); }
    tb.append(tr);
  };
  const pend = { pendTxt:"Pendiente de construir" };
  const CV = calcVentas(D.ventas);
  if (D.ventas.v) fila("Ventas", CV.anual, { cls:"wk", link:"ventas" }); else fila("Ventas", null, { cls:"wk", ...pend });
  for (const n of CV.nodos) fila(n.u.nombre, n.anual, { niv:1 + n.niv, nota:`${pctf(n.pct)}${n.resto ? " (resto)" : ""}` });
  const VR = VARIABLES.map(([k, lab]) => ({ k, lab, C:calcVariable(D.ventas, k) })), hayVar = VR.filter(x => x.C.hay);
  const notaVar = x => CV.anual ? `${pctf(Math.round(x.C.anual / CV.anual * 10000) / 100)} de las ventas${x.C.aMano ? " (con meses a mano)" : ""}` : null;
  const faltan = VR.filter(x => !x.C.hay).map(x => x.lab.split(" ·")[0].toLowerCase());
  if (hayVar.length) fila("Gastos variables", sum(hayVar, x => x.C.anual), { cls:"wk", link:"variables", nota: faltan.length ? "falta presupuestar: " + faltan.join(", ") : null });
  else fila("Gastos variables", null, { cls:"wk", ...pend });
  const CDV = ["comision","promocion","transporte"];   // costes de ventas
  for (const x of VR.filter(x => !CDV.includes(x.k))) if (x.C.hay) fila(x.lab, x.C.anual, { niv:1, nota:notaVar(x) }); else fila(x.lab, null, { niv:1, ...pend });
  // Costes de ventas («E. Coste de Ventas» de la analítica): comisiones, promociones y transportes, por cuenta contable
  const CVs = VR.filter(x => CDV.includes(x.k)), CVh = CVs.filter(x => x.C.hay), porAn = { "3, Comisiones":"comision", "4. Promociones":"promocion", "5. Transportes Ventas":"transporte" };
  if (CVh.length) fila("Costes de ventas", sum(CVh, x => x.C.anual), { niv:1, link:"variables", nota: CVh.length < CVs.length ? "falta: " + CVs.filter(x => !x.C.hay).map(x => x.lab.toLowerCase()).join(", ") : (CV.anual ? `${pctf(Math.round(sum(CVh, x => x.C.anual) / CV.anual * 10000) / 100)} de las ventas` : null) }); else fila("Costes de ventas", null, { niv:1, ...pend });
  const ctasCV = new Map();   // analítica -> Map(cuenta -> nombre), con las cuentas que han tenido gasto en los años cargados
  for (const R of [P.real.get(D.p.anio - 2), P.real.get(D.p.anio - 1)]) for (const x of (R ? R.filas : [])) if (ANALITICA_VARIABLE.has(x.analitica)){
    if (!ctasCV.has(x.analitica)) ctasCV.set(x.analitica, new Map()); ctasCV.get(x.analitica).set(x.cuenta, (x.cuenta_nombre || "").trim()); }
  for (const [an, lab] of [["3, Comisiones","Comisiones"],["4. Promociones","Promociones"],["5. Transportes Ventas","Transportes de ventas"]]){
    const X = VR.find(x => x.k === porAn[an]);
    if (X && X.C.hay) fila(lab, X.C.anual, { niv:2, nota:notaVar(X) }); else fila(lab, null, { niv:2, pendTxt:"" });
    for (const [cta, nom] of [...(ctasCV.get(an) || new Map())].sort()) fila(`${cta} · ${nom}`, null, { niv:3, pendTxt: X && X.C.hay ? "en el % del grupo" : "" });
  }
  fila("Fijos", T.est + T.gas, { cls:"wk", base: B ? bEst + bGas : null });
  fila("Personal de estructura", T.est, { niv:1, cls:"pto-sub", base:bEst, link:"estructura" });
  fila(CLASIF_TXT["M.O.E"], T.rr["M.O.E"], { niv:2, base: B ? B.rrhh["M.O.E"] : null, nota: T.np["M.O.E"] ? `${T.np["M.O.E"]} ${T.np["M.O.E"] === 1 ? "persona" : "personas"}` : null });
  fila(CLASIF_TXT["M.O.I"], T.rr["M.O.I"], { niv:2, base: B ? B.rrhh["M.O.I"] : null, nota: T.np["M.O.I"] ? `${T.np["M.O.I"]} ${T.np["M.O.I"] === 1 ? "persona" : "personas"}` : null });
  fila("Gastos de explotación", T.gas, { niv:1, cls:"pto-sub", base:bGas, link:"gastos" });
  const grs = [...new Set([...Object.keys(T.gr), ...(B ? Object.keys(B.grupos) : [])])].sort();
  for (const g of grs) fila(`${g} · ${GRUPOS[g] || ""}`, T.gr[g] || 0, { niv:2, base: B ? (B.grupos[g] || 0) : null });
  const pila = []; let oculto = null;
  filas.forEach((f, i) => {
    const niv = f.o.niv || 0; pila.length = niv; pila[niv] = f.lab; const clave = pila.join(" › ");
    if (oculto != null && niv > oculto) return; oculto = null;
    const tieneHijos = filas[i + 1] && (filas[i + 1].o.niv || 0) > niv;
    pintaFila(f.lab, f.anual, f.o, tieneHijos ? clave : null);
    if (tieneHijos && P.plegRes.has(clave)) oculto = niv;
  });
  box.append(w);
  const n = [];
  if (!D.personas) n.push("No tienes el permiso de Personas: ves el personal de estructura solo en totales.");
  n.push("Mensual = anual / 12. Personal de estructura = coste empresa (bruto con la prorrata de la paga de verano + Seguridad Social de empresa) × meses de cada persona.");
  box.append(el("p","hint", n.join(" ")));
}

// Guarda en pto_ventas (la crea si el presupuesto aún no tiene ventas)
async function guardarVentas(D, patch){
  const p = D.p, V = D.ventas;
  const r = V.v ? await fz().from("pto_ventas").update(patch).eq("presupuesto_id", p.id).select("presupuesto_id") : await fz().from("pto_ventas").insert({ presupuesto_id:p.id, importe_anual:0, dias:Array(12).fill(0), ...patch }).select("presupuesto_id");
  if (!r.error && (!r.data || !r.data.length)) r.error = { message:"no se ha cambiado nada en la base de datos (sin permiso de edición en Presupuestos). Vuelve a cargar la página." };
  if (r.error){ console.error(r.error); toast("No se ha podido guardar: " + r.error.message); recargarDet(p.id); return; }
  V.v = { presupuesto_id:p.id, importe_anual:0, dias:Array(12).fill(0), ...(V.v || {}), ...patch }; P.lista = null; render();
}

// ---------- Gastos variables: consumo, M.O.D y costes de ventas como % de las ventas brutas, mes a mes ----------
function tabVariables(box, D){
  const p = D.p, ed = puedeEd(), V = D.ventas, CV = calcVentas(V);
  if (!V.v || !CV.anual) box.append(el("p","pto-aviso","Primero indica las ventas del año en la pestaña Ventas: los consumos, la M.O.D y los costes de ventas se calculan como % de las ventas."));
  for (const [k, lab] of VARIABLES){
    const C = calcVariable(V, k), sec = el("div","card pto-var"); box.append(sec);
    const cab = el("div","pto-dbar"), plg = P.plegVar.has(k), tg = el("button","pto-tog", plg ? "▸" : "▾"); tg.type = "button"; tg.title = plg ? "Desplegar" : "Agrupar";
    tg.addEventListener("click", () => { if (P.plegVar.has(k)) P.plegVar.delete(k); else P.plegVar.add(k); render(); });
    const h = el("h3","pto-h3"); h.append(tg, document.createTextNode(lab)); cab.append(h);
    const fp = el("div","fld"), ip = el("input","pin pin-s"); ip.value = C.pct == null ? "" : eur(C.pct, 2).replace(/,00$/, ""); ip.placeholder = "%"; ip.disabled = !ed; ip.dataset.k = "vp-" + k;
    ip.addEventListener("change", () => { const n = parseNum(ip.value); if (Number.isNaN(n) || (n != null && (n < 0 || n > 100))){ toast("Porcentaje entre 0 y 100"); ip.value = C.pct == null ? "" : eur(C.pct, 2); return; } guardarVentas(D, { [k + "_pct"]:n }); });
    fp.append(el("span",null,"% sobre ventas brutas"), ip); cab.append(fp);
    if (k === "mod"){ const fm = el("div","fld"), sgm = el("div","seg");
      for (const [v, t2, tt] of [["ventas","Según las ventas del mes","Cada mes = ventas del mes × %"],["fijo","Fijo: anual / 12","Coste anual (ventas anuales × %) / 12: la plantilla de fábrica no sube y baja de un mes a otro"]]){
        const b = el("button", null, t2); b.type = "button"; b.title = tt; const on = (C.fijo ? "fijo" : "ventas") === v; b.setAttribute("aria-pressed", String(on)); b.disabled = !ed && !on;
        if (ed) b.addEventListener("click", () => { if (!on) guardarVentas(D, { mod_reparto:v }); }); sgm.append(b); }
      fm.append(el("span",null,"Reparto mensual"), sgm); cab.append(fm); }
    cab.append(el("span","pto-cnt", `${lab.split(" ·")[0]} ${p.anio}: ${eur(C.anual)} € · ${C.ventasAnual ? eur(C.anual / C.ventasAnual * 100, 2) : "0"} % de las ventas`));
    sec.append(cab);
    if (plg) continue;
    const w = el("div","tblwrap"), t = el("table","tbl pto-meses pto-ven"); w.append(t);
    const hr = el("tr"); for (const x of ["Concepto", ...MESC, "Total"]) hr.append(el("th", x === "Concepto" ? null : "n", x)); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const r1 = el("tr"); r1.append(el("td","pto-desc2","Ventas brutas")); for (const m of C.ventas) r1.append(el("td","n pto-desc2",eur(m))); r1.append(el("td","n pto-desc2",eur(C.ventasAnual))); tb.append(r1);
    const r2 = el("tr"); r2.append(el("td","pto-desc2",`Calculado (${C.pct == null ? "sin %" : eur(C.pct, 2).replace(/,00$/, "") + " %" + (C.fijo ? " × ventas anuales / 12" : "")})`)); for (const d of C.def) r2.append(el("td","n pto-desc2",eur(d))); r2.append(el("td","n pto-desc2",eur(sum(C.def, x => x)))); tb.append(r2);
    const r3 = el("tr","wk"); r3.append(el("td",null,`Presupuesto ${p.anio}`));
    C.porMes.forEach((v, i) => { const td = el("td","n"), mano = V.v && V.v[k + "_mes"] && V.v[k + "_mes"][i] != null;
      if (ed){ const ii = el("input","pin pin-m" + (mano ? " pto-propio" : "")); ii.style.width = "78px"; ii.value = eur(v); ii.dataset.k = `vm-${k}${i}`; ii.title = "Vacío = el calculado";
        ii.addEventListener("change", () => { const n = ii.value.trim() === "" ? null : parseNum(ii.value); if (Number.isNaN(n)){ toast("Importe mal escrito"); ii.value = eur(v); return; }
          const a = (V.v && V.v[k + "_mes"] ? V.v[k + "_mes"].slice() : Array(12).fill(null)); a[i] = n == null || Math.abs(n - C.def[i]) < 0.5 ? null : n;
          guardarVentas(D, { [k + "_mes"]: a.some(x => x != null) ? a : null }); }); td.append(ii); }
      else { td.textContent = eur(v); if (mano) td.classList.add("pto-propio"); }
      r3.append(td); });
    r3.append(el("td","n",eur(C.anual))); tb.append(r3);
    const r4 = el("tr"); r4.append(el("td","pto-desc2","% sobre ventas")); C.porMes.forEach((v, i) => r4.append(el("td","n pto-desc2", C.ventas[i] ? eur(v / C.ventas[i] * 100, 1) + " %" : ""))); r4.append(el("td","n pto-desc2", C.ventasAnual ? eur(C.anual / C.ventasAnual * 100, 1) + " %" : "")); tb.append(r4);
    sec.append(w);
    if (ed && C.aMano){ const bq = el("button","btn small","Volver al calculado en todos los meses"); bq.addEventListener("click", () => guardarVentas(D, { [k + "_mes"]:null })); const bb = el("div","pto-dbar"); bb.append(bq); sec.append(bb); }
  }
  box.append(el("p","hint",`Cada mes = ventas brutas del mes (pestaña Ventas) × %; la M.O.D puede ir fija (ventas anuales × % / 12), porque la plantilla de fábrica se dimensiona para el año. Puedes escribir otro importe en cualquier mes (queda en azul); vacío = el calculado. Transportes, comisiones y promociones son los costes de ventas del resumen analítico.`));
}

// ---------- Ventas: anual × días laborables de cada mes; reparto por unidad de negocio ----------
function tabVentas(box, D){
  const p = D.p, ed = puedeEd(), V = D.ventas, C = calcVentas(V);
  const guardarV = patch => guardarVentas(D, patch);
  const ctl = el("div","ctrl"), fa = el("div","fld"), ia = el("input","pin"); ia.value = eur(C.anual, 2); ia.disabled = !ed; ia.dataset.k = "pto-vanual"; ia.style.width = "140px";
  ia.addEventListener("change", () => { const n = parseNum(ia.value); if (n == null || Number.isNaN(n)){ toast("Importe mal escrito"); ia.value = eur(C.anual, 2); return; } guardarV({ importe_anual:n }); });
  fa.append(el("span",null,`Ventas ${p.anio} (anual)`), ia); ctl.append(fa);
  // Reparto mensual: estacionalidad de las ventas reales (por defecto) o días laborables
  const fr = el("div","fld"), sg = el("div","seg");
  for (const [v, t2, tt] of [["estacional",`Estacionalidad (ventas ${p.anio - 2} y ${p.anio - 1})`,"% de cada mes calculado con las ventas brutas reales; se puede cambiar a mano"],["dias","Días laborables","Ventas del mes = anual × días laborables del mes / días del año"]]){
    const b = el("button", null, t2); b.type = "button"; b.title = tt; b.setAttribute("aria-pressed", String(C.reparto === v)); b.disabled = !ed && C.reparto !== v;
    if (ed) b.addEventListener("click", () => { if (C.reparto !== v) guardarV({ reparto:v }); }); sg.append(b); }
  fr.append(el("span",null,"Reparto mensual de las ventas"), sg); ctl.append(fr); box.append(ctl);
  if (C.sinDatos) box.append(el("p","pto-aviso", D.ventas.est && D.ventas.est.error ? "No se han podido leer las ventas reales para calcular la estacionalidad: de momento se reparte por días laborables." : `No hay ventas reales suficientes de ${p.anio - 2} y ${p.anio - 1} (cuentas 700-705 de los cierres) para calcular la estacionalidad: de momento se reparte por días laborables. Puedes escribir el % de cada mes.`));
  const w = el("div","tblwrap"), t = el("table","tbl pto-meses pto-ven"); w.append(t);
  const hr = el("tr"); for (const h of ["", "%", ...MESC, "Total", ""]) hr.append(el("th", h && h !== "" ? "n" : null, h)); hr.firstChild.textContent = "Concepto"; t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  // Días laborables
  const rd = el("tr"); rd.append(el("td",null,"Días laborables"), el("td"));
  C.dias.forEach((d, i) => { const td = el("td","n"); if (ed){ const ip = el("input","pin pin-m"); ip.value = eur(d, 2).replace(/,00$/, ""); ip.dataset.k = "vd" + i;
      ip.addEventListener("change", () => { const n = parseNum(ip.value); if (n == null || Number.isNaN(n) || n < 0){ toast("Número de días mal escrito"); ip.value = eur(d); return; } const dd = C.dias.slice(); dd[i] = n; guardarV({ dias:dd }); }); td.append(ip); }
    else td.textContent = eur(d, 2).replace(/,00$/, ""); rd.append(td); });
  rd.append(el("td","n pto-b", eur(C.td, 2).replace(/,00$/, "")), el("td")); tb.append(rd);
  const pc = v => v == null ? "" : eur(v, 1) + " %";
  const rpd = el("tr", C.reparto === "dias" ? "pto-b" : null); rpd.append(el("td","pto-desc2","% días laborables"), el("td")); for (const x of C.pctDias) rpd.append(el("td","n pto-desc2", pc(x))); rpd.append(el("td","n pto-desc2","100 %"), el("td")); tb.append(rpd);
  if (C.reparto === "estacional"){
    // % calculado: al pulsar se ve cómo se ha calculado
    const rc = el("tr"); rc.append(el("td","pto-desc2",`% estacionalidad calculado (${p.anio - 2}-${p.anio - 1})`), el("td"));
    for (let i = 0; i < 12; i++){ const td = el("td","n"); if (C.pctCalc){ const a = el("button","pto-lnk", pc(C.pctCalc[i])); a.type = "button"; a.title = "Ver cómo se ha calculado"; a.addEventListener("click", () => dlgEstacionalidad(D)); td.append(a); } else td.textContent = "—"; rc.append(td); }
    const tdc = el("td","n"); if (C.pctCalc){ const a = el("button","pto-lnk","100 %"); a.type = "button"; a.title = "Ver cómo se ha calculado"; a.addEventListener("click", () => dlgEstacionalidad(D)); tdc.append(a); } rc.append(tdc, el("td")); tb.append(rc);
    // % aplicado: el calculado o el escrito a mano en cada mes
    const ra = el("tr","pto-b"); ra.append(el("td",null,"% aplicado"), el("td"));
    const ov = V.v && V.v.estac_pct;
    for (let i = 0; i < 12; i++){
      const td = el("td","n"), val = C.pctAplic ? C.pctAplic[i] : null, mano = ov && ov[i] != null;
      if (ed){ const ip = el("input","pin pin-m" + (mano ? " pto-propio" : "")); ip.value = val == null ? "" : eur(val, 2); ip.dataset.k = "ve" + i; ip.title = "Vacío = el % calculado";
        ip.addEventListener("change", () => { const n = ip.value.trim() === "" ? null : parseNum(ip.value); if (Number.isNaN(n) || (n != null && (n < 0 || n > 100))){ toast("Porcentaje entre 0 y 100"); ip.value = val == null ? "" : eur(val, 2); return; }
          const a = ov ? ov.slice() : Array(12).fill(null); a[i] = n == null || (C.pctCalc && Math.abs(n - C.pctCalc[i]) < 0.005) ? null : Math.round(n * 10000) / 10000;
          guardarV({ estac_pct: a.some(x => x != null) ? a : null }); }); td.append(ip); }
      else { td.textContent = pc(val); if (mano) td.classList.add("pto-propio"); }
      ra.append(td);
    }
    const desc = C.sumaPct != null && Math.abs(C.sumaPct - 100) > 0.005;
    ra.append(el("td","n" + (desc ? " pto-down" : ""), C.sumaPct == null ? "" : eur(C.sumaPct, 2) + " %"), el("td")); tb.append(ra);
    if (ed && (C.aMano || desc)){ const tr = el("tr"), td = el("td"); td.colSpan = 16; const bar = el("div","pto-dbar");
      if (desc){ const b = el("button","btn small","Ajustar al 100 %"); b.type = "button"; b.title = "Reparte la diferencia en proporción a cada mes"; b.addEventListener("click", () => guardarV({ estac_pct: C.pctAplic.map(x => Math.round(x / C.sumaPct * 100 * 10000) / 10000) })); bar.append(b); }
      if (C.aMano){ const b = el("button","btn small","Volver al % calculado"); b.type = "button"; b.addEventListener("click", () => guardarV({ estac_pct:null })); bar.append(b); }
      if (desc) bar.append(el("span","pto-aviso",`Los % suman ${eur(C.sumaPct, 2)} %: las ventas de cada mes se calculan con su parte sobre ese total, para que el año sume las ventas anuales.`));
      td.append(bar); tr.append(td); tb.append(tr); }
  }
  const rv = el("tr","wk"); rv.append(el("td",null,"Ventas"), el("td","n","100 %")); for (const m of C.meses) rv.append(el("td","n",eur(m))); rv.append(el("td","n",eur(C.anual)), el("td")); tb.append(rv);
  // Por unidad de negocio
  const sep = el("tr","pto-sep"), tds = el("td",null,"Por unidad de negocio (% sobre el nivel de arriba; % vacío = resto)"); tds.colSpan = 16; sep.append(tds); tb.append(sep);
  let ocultoV = null;
  C.nodos.forEach((n, k) => {
    if (ocultoV != null && n.niv > ocultoV) return; ocultoV = null;
    const u = n.u, tr = el("tr", n.niv ? null : "pto-sub"), tn = el("td"), conHijos = C.nodos[k + 1] && C.nodos[k + 1].niv > n.niv;
    tn.style.paddingLeft = (10 + 20 * n.niv + (conHijos ? 0 : 24)) + "px"; tn.style.whiteSpace = "nowrap";
    if (conHijos){ const pl = P.plegVen.has(u.id), b = el("button","pto-tog", pl ? "▸" : "▾"); b.type = "button"; b.title = pl ? "Desplegar" : "Agrupar"; b.setAttribute("aria-expanded", String(!pl));
      b.addEventListener("click", () => { if (P.plegVen.has(u.id)) P.plegVen.delete(u.id); else P.plegVen.add(u.id); render(); }); tn.append(b); tr.classList.add("pto-plegable");
      if (pl) ocultoV = n.niv; }
    if (ed){ const i = el("input","pin-t"); i.value = u.nombre; i.dataset.k = "vn" + u.id; i.style.minWidth = "0"; i.style.width = n.niv ? "130px" : "150px";
      i.addEventListener("change", async () => { const v = i.value.trim(); if (!v){ toast("El nombre no puede quedar vacío"); i.value = u.nombre; return; } if (await guardar("pto_ventas_uen", u.id, { nombre:v }, D)){ u.nombre = v; render(); } }); tn.append(i); }
    else tn.textContent = u.nombre;
    const tp = el("td","n");
    if (ed){ const i = el("input","pin pin-s"); i.value = u.pct == null ? "" : eur(u.pct, 2).replace(/,00$/, ""); i.placeholder = `resto ${eur(n.pct, 2).replace(/,00$/, "")}`; i.dataset.k = "vp" + u.id; i.title = "Vacío = el resto hasta el 100 %";
      i.addEventListener("change", async () => { const v = parseNum(i.value); if (Number.isNaN(v) || (v != null && (v < 0 || v > 100))){ toast("Porcentaje entre 0 y 100"); i.value = u.pct == null ? "" : eur(u.pct, 2); return; } if (await guardar("pto_ventas_uen", u.id, { pct:v }, D)){ u.pct = v; render(); } }); tp.append(i); }
    else tp.textContent = eur(n.pct, 2).replace(/,00$/, "") + " %" + (n.resto ? " (resto)" : "");
    tr.append(tn, tp); for (const m of n.meses) tr.append(el("td","n",eur(m))); tr.append(el("td","n pto-b",eur(n.anual)));
    const ta = el("td","pto-acc");
    if (ed){
      if (!n.niv){ const bs = el("button","btn small","＋ sublínea"); bs.title = `Añadir una línea dentro de ${u.nombre}`; bs.addEventListener("click", () => nuevaUen(u.id)); ta.append(bs); }
      const bq = el("button","btn small danger","Quitar"); bq.addEventListener("click", async () => { if (!confirm(`¿Quitar «${u.nombre}»${V.uen.some(x => x.padre_id === u.id) ? " y sus sublíneas" : ""}?`)) return;
        const r = await fz().from("pto_ventas_uen").delete().eq("id", u.id); if (r.error) return toast("No se ha podido quitar"); recargarDet(p.id); }); ta.append(bq);
    }
    tr.append(ta); tb.append(tr);
  });
  box.append(w);
  async function nuevaUen(padre){
    const nom = prompt(padre ? "Nombre de la sublínea:" : "Nombre de la unidad de negocio:", ""); if (nom === null || !nom.trim()) return;
    const mx = Math.max(0, ...V.uen.filter(x => (x.padre_id ?? null) === padre).map(x => x.orden || 0));
    const r = await fz().from("pto_ventas_uen").insert({ presupuesto_id:p.id, padre_id:padre, nombre:nom.trim(), pct:0, orden:mx + 10 }); if (r.error) return toast("No se ha podido añadir: " + r.error.message); recargarDet(p.id);
  }
  if (ed){ const bar = el("div","pto-dbar"), b = el("button","btn","Añadir unidad de negocio"); b.addEventListener("click", () => nuevaUen(null)); bar.append(b); box.append(bar); }
  for (const a of [...new Set(C.avisos)]) box.append(el("p","pto-aviso", a));
  box.append(el("p","hint",(C.estacional ? `Ventas de cada mes = ventas anuales × % aplicado del mes. El % calculado sale de las ventas brutas reales de ${p.anio - 2} y ${p.anio - 1} (pulsa un % para ver el cálculo); escribe otro % en cualquier mes si quieres cambiarlo (queda en azul). Los días laborables se muestran como referencia.` : `Ventas de cada mes = ventas anuales × días laborables del mes / días laborables del año (${eur(C.td, 2).replace(/,00$/, "")}).`) + ` Cada unidad de negocio es un % de su nivel (las sublíneas, de su unidad); la línea con el % vacío se lleva el resto hasta el 100 %.`));
}

// Cómo se ha calculado la estacionalidad: ventas reales por mes de los dos años anteriores, sus %, la media y los días laborables
function dlgEstacionalidad(D){
  const p = D.p, E = D.ventas.est, C = calcVentas(D.ventas), ed = puedeEd();
  const { dlg, f } = dialogo("dlgPtoEstac", `Estacionalidad de las ventas · cálculo del % de cada mes`, `Ventas brutas reales (cuentas 700 a 705 de los cierres contables, sin descuentos ni rappels) de ${p.anio - 2} y ${p.anio - 1}.`);
  dlg.style.maxWidth = "1240px"; dlg.style.width = "96vw";
  if (!E || !E.anios.length){ f.append(el("p","hint","No hay ventas reales cargadas.")); }
  else {
    const t = el("table","tbl pto-desg pto-estac"), h1 = el("tr"), h2 = el("tr");
    const g = (lab, n) => { const th = el("th","n pto-hgrp", lab); th.colSpan = n; h1.append(th); };
    const th0 = el("th",null,"Mes"); th0.rowSpan = 2; h1.append(th0);
    for (const y of E.anios){
      if (y.parcial){ g(`${y.anio} (cerrado hasta ${MESC[y.hasta - 1]})`, 3); h2.append(el("th","n","Ventas"), el("th","n",`% s/ ene-${MESC[y.hasta - 1]}`), el("th","n","% del año")); }
      else { g(String(y.anio), 2); h2.append(el("th","n","Ventas"), el("th","n","% del año")); }
    }
    g("Resultado", 4); h2.append(el("th","n","% calculado (media)"), el("th","n",`% días lab. ${p.anio}`), el("th","n","Diferencia"), el("th","n","% aplicado"));
    t.createTHead().append(h1, h2); const tb = el("tbody"); t.append(tb);
    const pc = v => v == null ? "—" : eur(v, 2) + " %";
    for (let i = 0; i < 12; i++){
      const tr = el("tr"); tr.append(el("td",null,MESES_TXT[i]));
      for (const y of E.anios){ const fuera = y.parcial && i >= y.hasta;
        tr.append(el("td","n" + (fuera ? " pto-desc2" : ""), fuera ? (Math.abs(y.ventas[i]) > 0.5 ? eur(y.ventas[i]) + " (no cuenta)" : "—") : eur(y.ventas[i])));
        if (y.parcial) tr.append(el("td","n pto-desc2", pc(y.pctParte[i])));
        tr.append(el("td","n", pc(y.pct ? y.pct[i] : null))); }
      const cal = E.calc ? E.calc[i] : null, dif = cal != null ? cal - C.pctDias[i] : null;
      tr.append(el("td","n pto-b", pc(cal)), el("td","n", pc(C.pctDias[i])), el("td","n" + (dif == null || Math.abs(dif) < 0.05 ? "" : dif > 0 ? " pto-up" : " pto-down"), dif == null ? "" : (dif > 0 ? "+" : "") + eur(dif, 2) + " p.p."), el("td","n" + (D.ventas.v && D.ventas.v.estac_pct && D.ventas.v.estac_pct[i] != null ? " pto-propio" : ""), pc(C.pctAplic ? C.pctAplic[i] : null)));
      tb.append(tr);
    }
    const tt = el("tr","wk"); tt.append(el("td",null,"Total"));
    for (const y of E.anios){ tt.append(el("td","n", eur(y.parcial ? y.total : sum(y.ventas, x => x)))); if (y.parcial) tt.append(el("td","n","100 %")); tt.append(el("td","n", y.pct ? pc(sum(y.pct.filter(x => x != null), x => x)) : "—")); }
    tt.append(el("td","n","100 %"), el("td","n","100 %"), el("td"), el("td","n", C.sumaPct == null ? "" : pc(C.sumaPct))); tb.append(tt);
    const w = el("div","tblwrap"); w.append(t); f.append(w);
    const parc = E.anios.find(y => y.parcial), comp = E.anios.filter(y => !y.parcial);
    const pasos = [
      comp.length ? `${comp.map(y => y.anio).join(" y ")}: % del año = ventas del mes / ventas del año.` : null,
      parc ? `${parc.anio} solo está cerrado hasta ${MESES_TXT[parc.hasta - 1].toLowerCase()}: primero se calcula el % de cada mes sobre las ventas de enero a ${MESES_TXT[parc.hasta - 1].toLowerCase()}; después se lleva al peso que esos meses tienen en ${comp.map(y => y.anio).join(" y ") || "los años completos"} (${parc.pesoRef == null ? "—" : eur(parc.pesoRef, 2) + " %"}), para que sea comparable con un año completo. Los meses sin cerrar no cuentan.` : null,
      "% calculado = media de los años con dato en el mes, llevada a sumar el 100 %.",
      `Diferencia = % calculado − % de días laborables de ${p.anio} (positivo: ese mes vende más de lo que le tocaría por días).`,
    ].filter(Boolean);
    const ul = el("ul","hint"); for (const x of pasos) ul.append(el("li",null,x)); f.append(ul);
  }
  const a = el("div","actions");
  if (ed && E && E.ok && D.ventas.v && D.ventas.v.estac_pct){ const b = el("button","btn","Aplicar el % calculado a todos los meses"); b.type = "button"; b.addEventListener("click", () => { dlg.close(); guardarVentas(D, { estac_pct:null }); }); a.append(b); }
  const c = el("button","btn primary","Cerrar"); c.type = "button"; c.addEventListener("click", () => dlg.close()); a.append(c); f.append(a);
  dlg.showModal();
}

// ---------- Personal de estructura (RRHH) ----------
function tabEstructura(box, D){
  const p = D.p;
  if (!D.personas){
    box.append(el("p","hint","El detalle por persona (bruto y coste) solo lo ven quienes tienen además el permiso de Personas. Estos son los totales por departamento."));
    const w = el("div","tblwrap"), t = el("table","tbl"); w.append(t); const hr = el("tr"); for (const [h, n] of [["Sección / departamento",0],["Personas",1],["Bruto anual",1],["Coste empresa anual",1]]) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    for (const c of CLASIF){ const X = D.totales.filter(x => x.clasificacion === c); if (!X.length) continue;
      const tr = el("tr","wk"); tr.append(el("td",null,CLASIF_TXT[c]), el("td","n",eur(sum(X, x => x.personas))), el("td","n",eur(sum(X, x => x.bruto_anual))), el("td","n",eur(sum(X, x => x.coste_anual)))); tb.append(tr);
      for (const x of X){ const r = el("tr"); r.append(el("td",null,x.departamento), el("td","n",eur(+x.personas)), el("td","n",eur(+x.bruto_anual)), el("td","n",eur(+x.coste_anual))); tb.append(r); } }
    box.append(w); return;
  }
  const ctl = el("div","ctrl");
  if (edPersonas()){
    const cb = el("button","btn primary","Cargar personas de las nóminas"); cb.title = "Añade las personas de M.O.E y M.O.I con su última nómina sin incidencias"; cb.addEventListener("click", () => dlgCargarNominas(D)); ctl.append(cb);
    const ab = el("button","btn","＋ Añadir persona"); ab.title = "Una persona de la app (con su última nómina) o una persona nueva, vacante o incorporación sin nómina"; ab.addEventListener("click", () => dlgPersona(D, null)); ctl.append(ab);
  }
  box.append(ctl);
  if (!D.personas.length){ box.append(el("div","card empty", edPersonas() ? "Sin personas. Pulsa «Cargar personas de las nóminas» o «＋ Añadir persona»." : "Sin personas.")); return; }
  // Plegar / desplegar por sección y departamento
  const todos = []; for (const c of CLASIF){ todos.push(c); for (const d of new Set(D.personas.filter(l => l.clasificacion === c).map(l => l.departamento || "Sin departamento"))) todos.push(c + "|" + d); }
  const bp = el("button","btn", P.plegEst.size ? "Desplegar todo" : "Agrupar por secciones");
  bp.addEventListener("click", () => { if (P.plegEst.size) P.plegEst.clear(); else for (const k of todos) if (k.includes("|")) P.plegEst.add(k); render(); }); ctl.append(bp);
  const w = el("div","tblwrap pto-scroll"), t = el("table","tbl pto-pers"); w.append(t);
  const hr = el("tr"); for (const [h, n] of [["Persona",0],["Nómina ref.",0],["Bruto ref./mes",1],["% incr.",1],["Bruto pto./mes",1],["SS empresa/mes",1],["Coste empresa/mes",1],["Meses",1],["Coste anual",1]]) hr.append(el("th", n ? "n" : null, h));
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  // Fila de subtotal (sección, departamento o total): suma de brutos, SS y costes
  const filaSuma = (cls, lab, niv, L, C, clave) => {
    const tr = el("tr", cls); const td = el("td"); td.colSpan = 2; td.style.paddingLeft = (10 + 16 * niv) + "px";
    if (clave){ const pl = P.plegEst.has(clave); const b = el("button","pto-tog", pl ? "▸" : "▾"); b.type = "button"; b.title = pl ? "Desplegar" : "Agrupar"; b.setAttribute("aria-expanded", String(!pl));
      b.addEventListener("click", () => { if (P.plegEst.has(clave)) P.plegEst.delete(clave); else P.plegEst.add(clave); render(); }); td.append(b); tr.classList.add("pto-plegable"); }
    td.append(document.createTextNode(lab), el("small","pto-cnt", ` · ${L.length} ${L.length === 1 ? "persona" : "personas"}`));
    tr.append(td, el("td","n",eur(sum(L, l => l.bruto_ref), 2)), el("td"), el("td","n",eur(sum(C, x => x.bruto), 2)), el("td","n",eur(sum(C, x => x.ss), 2)), el("td","n",eur(sum(C, x => x.mes), 2)), el("td"), el("td","n",eur(sum(C, x => x.anual))));
    tb.append(tr);
  };
  for (const c of CLASIF){
    const X = D.personas.filter(l => l.clasificacion === c); if (!X.length) continue;
    const cX = X.map(l => calcPersona(l, p));
    filaSuma("wk", CLASIF_TXT[c], 0, X, cX, c);
    if (P.plegEst.has(c)) continue;
    const deps = [...new Set(X.map(l => l.departamento || "Sin departamento"))];
    for (const d of deps){
      const Y = X.filter(l => (l.departamento || "Sin departamento") === d), cY = Y.map(l => calcPersona(l, p)), clave = c + "|" + d;
      filaSuma("pto-sub", d, 1, Y, cY, clave);
      if (P.plegEst.has(clave)) continue;
      Y.forEach((l, i) => {
        const k = cY[i], tr = el("tr","pto-fila"); tr.title = "Pulsa para ver el cálculo, el coste por meses y el real del año anterior";
        const tn = el("td"); tn.style.paddingLeft = "48px"; tn.append(document.createTextNode(l.nombre)); if (!l.codigo) tn.append(el("span","tag neutral pto-mini","sin nómina")); if (l.comentario) tn.append(el("small","pto-desc", l.comentario));
        const avisos = []; if (l.ss_fija) avisos.push("SS en el tope"); if (l.bruto_manual != null) avisos.push("bruto a mano"); if (k.aMano) avisos.push("importes por mes"); else if (l.meses < 12) avisos.push(eur(l.meses, 2) + " meses");
        if (avisos.length) tn.append(el("small","pto-aviso", avisos.join(" · ")));
        tr.append(tn, el("td",null, mesLab(l.ref_periodo)), el("td","n",eur(l.bruto_ref, 2)), el("td","n" + (l.incremento_pct != null ? " pto-propio" : ""), l.bruto_manual != null ? "—" : pctf(k.inc)),
          el("td","n" + (l.bruto_manual != null ? " pto-propio" : ""),eur(k.bruto, 2)), el("td","n",eur(k.ss, 2)), el("td","n",eur(k.mes, 2)), el("td","n" + (k.aMano ? " pto-propio" : ""), k.aMano ? "por meses" : eur(l.meses, 2)), el("td","n pto-b",eur(k.anual)));
        tr.addEventListener("click", () => dlgPersona(D, l)); tb.append(tr);
      });
    }
  }
  filaSuma("wk pto-total", "Total personal de estructura", 0, D.personas, D.personas.map(l => calcPersona(l, p)), null);
  box.append(w);
  box.append(el("p","hint",`Bruto ref. = bruto de la nómina de referencia + prorrata de la paga de verano (la de Navidad ya va prorrateada en la nómina). Bruto pto. = bruto ref. × (1 + % incremento); en azul, valores propios de la línea. SS empresa = bruto pto. × tipo de SS de la nómina de referencia; si la persona cotiza por el tope, se mantiene la SS de la nómina (la base máxima de ${p.anio} aún no se ha aplicado). Coste anual = (bruto + SS) × meses, o la suma de los importes por mes si se han cambiado (en azul, «por meses»). Pulsa una persona para ver y cambiar su coste mes a mes y su coste real del año anterior.`));
}

async function dlgCargarNominas(D){
  const p = D.p, rr = sb.schema("rrhh");
  const { dlg, f } = dialogo("dlgPtoNom", "Cargar personas de las nóminas", "Personas de nómina de M.O.E y M.O.I. Para cada una se toma su última nómina sin incidencias (sin IT, indemnización ni finiquito): bruto + prorrata de la paga de verano y Seguridad Social de empresa.");
  dlg.style.maxWidth = "760px"; const cont = el("div"); cont.append(el("p","hint","Cargando nóminas…")); f.append(cont); dlg.showModal();
  let pers, nom, dep;
  try{
    const a = await rr.from("personas").select("codigo,nombre,tipo_vinculo,clasificacion,departamento,fecha_baja,puesto").eq("tipo_vinculo","Nómina").in("clasificacion", CLASIF).order("nombre"); if (a.error) throw a.error;
    pers = a.data; const cods = pers.map(x => x.codigo); nom = [];
    for (let i = 0; ; i += 1000){ const r = await rr.from("nomina_mensual").select(NOM_COLS).in("codigo", cods).gt("base_cc", 0).order("periodo").range(i, i + 999); if (r.error) throw r.error; nom.push(...r.data); if (r.data.length < 1000) break; }
    dep = await rr.from("departamentos").select("nombre,orden").order("orden");
  } catch(e){ console.error(e); cont.textContent = "No se han podido leer las nóminas."; return; }
  const ordenDep = new Map((dep.data || []).map((d, i) => [d.nombre, i]));
  const refDe = c => refNomina(nom.filter(n => n.codigo === c));
  const ya = new Map(D.personas.filter(l => l.codigo).map(l => [l.codigo, l]));
  cont.textContent = "";
  const w = el("div","tblwrap"); w.style.maxHeight = "50vh"; const t = el("table","tbl"); w.append(t);
  const hr = el("tr"); for (const [h, n] of [["",0],["Persona",0],["Sección · dpto.",0],["Nómina ref.",0],["Bruto/mes",1],["SS emp./mes",1],["Coste/mes",1]]) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb); const filas = [];
  for (const x of pers){
    const r = refDe(x.codigo), en = ya.has(x.codigo), baja = x.fecha_baja && x.fecha_baja < `${p.anio}-01-01`;
    const encS = /encargad[oa] (de )?secci/i.test(x.puesto || "");
    const tr = el("tr"); const ck = el("input"); ck.type = "checkbox"; ck.checked = !en && !x.fecha_baja && !!r && !encS; ck.disabled = en || !r;
    const tn = el("td",null,x.nombre); if (en) tn.append(el("small","pto-desc","ya está en el presupuesto")); if (encS) tn.append(el("small","pto-aviso","encargado de sección: va en M.O.D")); if (x.fecha_baja) tn.append(el("small","pto-aviso",`baja ${x.fecha_baja.split("-").reverse().join("/")}`)); if (!r) tn.append(el("small","pto-aviso","sin nóminas cargadas")); if (r && !r.limpio) tn.append(el("small","pto-aviso","todas sus nóminas tienen incidencias")); if (r && r.tope) tn.append(el("small","pto-aviso","cotiza por el tope"));
    const tdc = el("td"); tdc.append(ck);
    tr.append(tdc, tn, el("td",null,`${x.clasificacion} · ${x.departamento || "—"}`), el("td",null, r ? mesLab(r.periodo) : ""), el("td","n", r ? eur(r.bruto, 2) : ""), el("td","n", r ? eur(r.ss, 2) : ""), el("td","n", r ? eur(r.bruto + r.ss, 2) : ""));
    if (baja) tr.style.opacity = ".55";
    tb.append(tr); filas.push({ x, r, ck, en });
  }
  cont.append(w);
  const upd = el("input"); upd.type = "checkbox"; const lu = el("label","chk"); lu.append(upd, " Actualizar también la nómina de referencia de las personas que ya están (no toca el bruto a mano, el % propio, los meses ni el comentario)");
  cont.append(lu, el("p","hint","Las personas con fecha de baja y los encargados de sección (se presupuestan como M.O.D) salen sin marcar. Las ETT y la M.O.D no se cargan aquí."));
  const err = el("span","err"); f.append(err);
  const ok = botones(f, dlg, "Cargar");
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); ok.disabled = true;
    const nuevas = filas.filter(z => z.ck.checked && !z.en && z.r).map((z, i) => ({ presupuesto_id:p.id, codigo:z.x.codigo, nombre:z.x.nombre, clasificacion:z.x.clasificacion, departamento:z.x.departamento,
      ref_periodo:z.r.periodo, bruto_ref:round2(z.r.bruto), ss_ref:round2(z.r.ss), tipo_ss_pct:round4(z.r.tipo), ss_fija:z.r.tope, orden:(ordenDep.get(z.x.departamento) ?? 99) * 1000 + i }));
    if (nuevas.length){ const r = await fz().from("pto_personas").insert(nuevas); if (r.error){ ok.disabled = false; console.error(r.error); err.textContent = "No se ha podido cargar: " + r.error.message; return; } }
    let act = 0;
    if (upd.checked) for (const z of filas.filter(z => z.en && z.r)){ const l = ya.get(z.x.codigo);
      const r = await fz().from("pto_personas").update({ ref_periodo:z.r.periodo, bruto_ref:round2(z.r.bruto), ss_ref:round2(z.r.ss), tipo_ss_pct:round4(z.r.tipo), ss_fija:z.r.tope }).eq("id", l.id); if (!r.error) act++; }
    dlg.close(); toast(`${nuevas.length} personas añadidas${upd.checked ? `, ${act} actualizadas` : ""}`); P.lista = null; recargarDet(p.id);
  });
}
const round2 = v => Math.round(v * 100) / 100, round4 = v => Math.round(v * 10000) / 10000;
// Nómina de referencia de una persona: la última sin incidencias (sin IT, indemnización ni finiquito); bruto + prorrata de la paga de verano
const NOM_COLS = "periodo,codigo,bruto,ss_empresa,base_cc,prorrata_extra,it_enfermedad,indemnizacion,vacaciones_finiquito";
function refNomina(N){
  N = N.map(n => numRow({ ...n }, ["bruto","ss_empresa","base_cc","prorrata_extra","it_enfermedad","indemnizacion","vacaciones_finiquito"])).sort((a, b) => a.periodo < b.periodo ? -1 : 1); if (!N.length) return null;
  const L = N.filter(n => n.bruto > 0 && !n.it_enfermedad && !n.indemnizacion && !n.vacaciones_finiquito), ref = (L.length ? L : N)[(L.length ? L : N).length - 1];
  const bruto = ref.bruto + (ref.prorrata_extra || 0);
  return { periodo:ref.periodo, bruto, ss:ref.ss_empresa, tipo: bruto ? ref.ss_empresa / bruto * 100 : 0, tope: ref.base_cc >= TOPE_BASE - 0.5 && bruto > ref.base_cc + 1, limpio:!!L.length };
}

function dlgPersona(D, l){
  const p = D.p, nueva = !l, ed = edPersonas();
  const v = Object.assign({ clasificacion:"M.O.E", meses:12, bruto_ref:0, ss_ref:0, tipo_ss_pct:null, ss_fija:false }, l || {});
  const { dlg, f } = dialogo("dlgPtoPersona", nueva ? "Añadir persona al personal de estructura" : v.nombre,
    nueva ? "Elige una persona de la app (se toma su última nómina sin incidencias) o deja «Persona nueva» para una vacante o incorporación: entonces indica su bruto mensual (con las pagas prorrateadas) y el tipo de Seguridad Social de empresa." : (v.codigo ? `Código ${v.codigo}` : "Sin nómina en la app") + (v.ref_periodo ? ` · nómina de referencia ${mesLab(v.ref_periodo)}` : ""));
  dlg.style.maxWidth = "1280px"; dlg.style.width = "98vw";
  const inp = (val, ph) => { const i = el("input","pin"); i.value = val == null ? "" : eur(val, 2); if (ph) i.placeholder = ph; i.disabled = !ed; return i; };
  const nom = el("input"); nom.value = v.nombre || ""; nom.disabled = !ed;
  const cla = el("select"); for (const c of CLASIF) cla.append(new Option(CLASIF_TXT[c], c)); cla.value = v.clasificacion; cla.disabled = !ed;
  const dep = el("input"); dep.value = v.departamento || ""; dep.setAttribute("list","ptoDeps"); dep.disabled = !ed;
  const dl = el("datalist"); dl.id = "ptoDeps"; for (const d of [...new Set(D.personas.map(x => x.departamento).filter(Boolean))].sort()) dl.append(new Option(d)); f.append(dl);
  const bref = inp(v.bruto_ref), inc = inp(v.incremento_pct, `${eur(p.incremento_pct, 2)} (el del presupuesto)`);
  const bmes = inp(v.bruto_manual, "calculado"), banual = inp(v.bruto_manual != null ? v.bruto_manual * 12 : null, "calculado");
  const tss = inp(v.tipo_ss_pct, nueva ? "obligatorio" : ""), ssf = el("input"); ssf.type = "checkbox"; ssf.checked = !!v.ss_fija; ssf.disabled = !ed;
  const ssref = inp(v.ss_ref), mes = inp(v.meses), com = el("input"); com.value = v.comentario || ""; com.disabled = !ed;
  if (v.codigo){ bref.disabled = true; ssref.disabled = true; }
  const res = el("div","pto-calc");
  // Nueva línea: elegir una persona de la app y tomar su nómina de referencia
  let elegida = null;
  const selP = el("select"); selP.append(new Option("— Persona nueva, vacante o incorporación (sin nómina) —", ""));
  const infoP = el("span","hint");
  if (nueva){
    selP.disabled = true; selP.append(new Option("Cargando personas…", "_"));
    (async () => {
      const rr = sb.schema("rrhh"), ya = new Set(D.personas.map(x => x.codigo).filter(Boolean));
      const a = await rr.from("personas").select("codigo,nombre,tipo_vinculo,clasificacion,departamento,puesto,fecha_baja").eq("tipo_vinculo","Nómina").order("nombre");
      selP.querySelector('option[value="_"]').remove();
      if (a.error){ console.error(a.error); infoP.textContent = "No se han podido leer las personas."; return; }
      const L = a.data.filter(x => x.codigo && !ya.has(x.codigo) && (!x.fecha_baja || x.fecha_baja >= `${p.anio}-01-01`));
      for (const c of ["M.O.E","M.O.I","M.O.D"]){ const X = L.filter(x => x.clasificacion === c); if (!X.length) continue; const og = el("optgroup"); og.label = c; for (const x of X) og.append(new Option(`${x.nombre} · ${x.departamento || "—"}${x.puesto ? " · " + x.puesto : ""}`, x.codigo)); selP.append(og); }
      const otros = L.filter(x => !["M.O.E","M.O.I","M.O.D"].includes(x.clasificacion)); if (otros.length){ const og = el("optgroup"); og.label = "Sin sección"; for (const x of otros) og.append(new Option(`${x.nombre} · ${x.departamento || "—"}`, x.codigo)); selP.append(og); }
      selP.disabled = false; selP._lista = L;
    })();
    selP.addEventListener("change", async () => {
      elegida = null; infoP.textContent = ""; bref.disabled = ssref.disabled = false;
      const x = (selP._lista || []).find(y => y.codigo === selP.value); if (!x){ pinta(); return; }
      nom.value = x.nombre; if (CLASIF.includes(x.clasificacion)) cla.value = x.clasificacion; dep.value = x.departamento || "";
      infoP.textContent = "Leyendo sus nóminas…";
      const r = await sb.schema("rrhh").from("nomina_mensual").select(NOM_COLS).eq("codigo", x.codigo).gt("base_cc", 0).order("periodo");
      if (selP.value !== x.codigo) return;
      const ref = r.error ? null : refNomina(r.data || []);
      if (!ref){ infoP.textContent = "Sin nóminas cargadas en la app: escribe el bruto y el tipo de SS a mano."; elegida = { codigo:x.codigo }; pinta(); return; }
      elegida = { codigo:x.codigo, ref_periodo:ref.periodo };
      bref.value = eur(ref.bruto, 2); ssref.value = eur(ref.ss, 2); tss.value = eur(ref.tipo, 4); ssf.checked = ref.tope; bref.disabled = ssref.disabled = true;
      infoP.textContent = `Nómina de referencia ${mesLab(ref.periodo)}${ref.limpio ? "" : " (todas sus nóminas tienen incidencias)"}: bruto + prorrata ${eur(ref.bruto, 2)} €, SS empresa ${eur(ref.ss, 2)} €${ref.tope ? " (cotiza por el tope)" : ""}.${x.clasificacion === "M.O.D" ? " Está en M.O.D en Personas: elige su sección en el presupuesto." : ""}`;
      pinta();
    });
  }
  const g2 = (...a) => { const d = el("div","f2"); d.append(...a); return d; };
  const lss = el("label","chk"); lss.append(ssf, " SS fija (cotiza por el tope: se mantiene la SS de empresa de referencia)");
  if (nueva) f.append(campo("Persona de la app", selP), infoP);
  f.append(g2(campo("Nombre", nom), campo("Sección", cla)), g2(campo("Departamento", dep), campo("Meses en el año", mes, "12 = todo el año; p. ej. 9 si entra en abril.")),
    el("h3","pto-h3","Bruto mensual"),
    g2(campo("Bruto de referencia / mes", bref, v.codigo ? "Nómina + prorrata paga de verano (de las nóminas)." : "Con las pagas prorrateadas."), campo("% incremento", inc, "Vacío = el del presupuesto.")),
    g2(campo("Bruto presupuestado / mes (a mano)", bmes, "Si lo escribes, sustituye al calculado con el %."), campo("Bruto presupuestado / año (a mano)", banual, "= mensual × 12.")),
    el("h3","pto-h3","Seguridad Social de empresa"),
    g2(campo("Tipo SS empresa (% sobre el bruto)", tss, v.codigo ? "SS empresa / bruto de la nómina de referencia." : null), campo("SS empresa de referencia / mes", ssref)), lss,
    campo("Comentario", com), res);
  // Coste por meses del año del presupuesto: el calculado, o el importe que se escriba en el mes (p. ej. una baja)
  const ovr = Array.from({ length:12 }, (_, i) => v.importes_mes && v.importes_mes[i] != null ? +v.importes_mes[i] : null);
  const mt = el("table","tbl pto-desg pto-meses"), mh = el("tr"); for (const h of ["", ...MESC, "Total"]) mh.append(el("th", h ? "n" : null, h)); mt.createTHead().append(mh);
  const mb = el("tbody"); mt.append(mb);
  const rCal = el("tr"), rPto = el("tr","wk"), cCal = [], cIn = [];
  rCal.append(el("td","pto-desc2","Calculado")); rPto.append(el("td",null,`Presupuesto ${p.anio}`));
  for (let i = 0; i < 12; i++){
    const c = el("td","n pto-desc2"); cCal.push(c); rCal.append(c);
    const td = el("td","n"), ip = el("input","pin pin-m"); ip.disabled = !ed; ip.dataset.k = "pm" + i;
    ip.addEventListener("input", () => { ovr[i] = ip.value.trim() === "" ? null : parseNum(ip.value); pinta(); });
    ip.addEventListener("change", () => { if (ovr[i] == null) pinta(); });
    td.append(ip); cIn.push(ip); rPto.append(td);
  }
  const tCal = el("td","n pto-desc2"), tPto = el("td","n pto-b"); rCal.append(tCal); rPto.append(tPto); mb.append(rCal, rPto);
  const mbar = el("div","pto-dbar");
  if (ed){ const bq = el("button","btn small","Volver al calculado en todos los meses"); bq.type = "button"; bq.addEventListener("click", () => { ovr.fill(null); pinta(); }); mbar.append(bq); }
  mbar.append(el("span","hint","Escribe el coste empresa del mes donde no sea el calculado (por ejemplo, los meses de baja). Vacío = el calculado. En azul, los meses cambiados."));
  const mw = el("div","tblwrap"); mw.append(mt);
  f.append(el("h3","pto-h3",`Coste empresa por meses ${p.anio}`), mw, mbar);
  // Coste real del año anterior por meses (nóminas de Personas), como el desglose de los proveedores
  if (v.codigo){
    const ar = p.anio - 1, rb = el("div"), cargando = el("p","hint","Cargando las nóminas…"); rb.append(el("h3","pto-h3",`Coste real ${ar} (nóminas)`), cargando); f.append(rb);
    (async () => {
      const q = await sb.schema("rrhh").from("nomina_mensual").select("periodo,bruto,ss_empresa,coste_empresa,paga_extra,it_enfermedad,indemnizacion").eq("codigo", v.codigo).gte("periodo", `${ar}-01-01`).lte("periodo", `${ar}-12-31`);
      cargando.remove();
      if (q.error){ console.error(q.error); rb.append(el("p","hint","No se han podido cargar las nóminas.")); return; }
      const N = (q.data || []).map(n => ({ m:+n.periodo.slice(5,7), bruto:+n.bruto || 0, ss:+n.ss_empresa || 0, ce:n.coste_empresa == null ? null : +n.coste_empresa, extra:+n.paga_extra || 0, it:+n.it_enfermedad || 0, ind:+n.indemnizacion || 0 }));
      if (!N.length){ rb.append(el("p","hint",`Sin nóminas de ${ar}.`)); return; }
      const t = el("table","tbl pto-desg pto-meses"), h = el("tr"); for (const x of ["", ...MESC, "Total"]) h.append(el("th", x ? "n" : null, x)); t.createTHead().append(h);
      const b = el("tbody"); t.append(b);
      const filas = [["Bruto", n => n.bruto], ["de ello, IT (baja)", n => n.it, true], ["SS empresa", n => n.ss], ["Paga extra", n => n.extra, true], ["Indemnización", n => n.ind, true], ["Coste total", n => (n.ce ?? n.bruto + n.ss) + n.extra, false, "wk"]];
      for (const [lab, fn, opc, cls] of filas){
        if (opc && !N.some(n => Math.abs(fn(n)) >= 0.005)) continue;
        const tr = el("tr", cls || null); tr.append(el("td", cls ? null : "pto-desc2", lab));
        for (let m = 1; m <= 12; m++){ const X = N.filter(n => n.m === m); tr.append(el("td","n", X.length ? eur(sum(X, fn), 2) : "")); }
        tr.append(el("td","n pto-b", eur(sum(N, fn), 2))); b.append(tr);
      }
      const w2 = el("div","tblwrap"); w2.append(t); rb.append(w2);
      rb.append(el("p","hint","Bruto con la prorrata de la paga de Navidad; la paga de verano va en «Paga extra» el mes en que se cobra. En los meses de baja (IT) la empresa adelanta la prestación y la descuenta de la Seguridad Social: por eso la SS de empresa puede salir negativa."));
    })();
  }
  const leer = () => {
    const x = { nombre:nom.value.trim(), clasificacion:cla.value, departamento:dep.value.trim() || null, bruto_ref:parseNum(bref.value) ?? 0, incremento_pct:parseNum(inc.value),
      bruto_manual:parseNum(bmes.value), tipo_ss_pct:parseNum(tss.value), ss_fija:ssf.checked, ss_ref:parseNum(ssref.value) ?? 0, meses:parseNum(mes.value), comentario:com.value.trim() || null };
    // Importes por mes: solo los que difieren del calculado
    const k0 = calcPersona({ ...x, tipo_ss_pct:x.tipo_ss_pct ?? 0, meses:x.meses ?? 12, importes_mes:null }, p);
    const im = ovr.map((o, i) => o == null || Number.isNaN(o) || Math.abs(o - k0.def[i]) < 0.005 ? null : round2(o));
    x.importes_mes = im.some(o => o != null) ? im : null;
    return x;
  };
  const pinta = () => {
    const x = leer(); res.textContent = "";
    if ([x.bruto_ref, x.incremento_pct, x.bruto_manual, x.tipo_ss_pct, x.ss_ref, x.meses, ...ovr].some(n => Number.isNaN(n))){ res.append(el("p","err","Hay algún número mal escrito.")); return; }
    const k = calcPersona({ ...x, tipo_ss_pct:x.tipo_ss_pct ?? 0, meses:x.meses ?? 12 }, p);
    for (let i = 0; i < 12; i++){ cCal[i].textContent = eur(k.def[i], 2); const cambia = x.importes_mes && x.importes_mes[i] != null; cIn[i].classList.toggle("pto-propio", !!cambia);
      if (ovr[i] == null && document.activeElement !== cIn[i]) cIn[i].value = eur(k.def[i], 2); }
    tCal.textContent = eur(sum(k.def, v => v), 2); tPto.textContent = eur(k.anual, 2);
    const t = el("table","tbl"); const tb = el("tbody"); t.append(tb);
    const fila = (a, b, c, bold) => { const tr = el("tr", bold ? "wk" : null); tr.append(el("td",null,a), el("td","n",b), el("td","n",c)); tb.append(tr); };
    const th = el("tr"); for (const h of ["","Mensual","Anual"]) th.append(el("th", h ? "n" : null, h)); t.createTHead().append(th);
    fila(x.bruto_manual != null ? "Bruto (a mano)" : `Bruto: ${eur(x.bruto_ref, 2)} × (1 + ${eur(k.inc, 2)} %)`, eur(k.bruto, 2), eur(k.bruto * 12));
    fila(x.ss_fija ? "SS empresa (fija, tope)" : `SS empresa: bruto × ${eur(x.tipo_ss_pct ?? 0, 2)} %`, eur(k.ss, 2), eur(k.ss * 12));
    fila("Coste empresa", eur(k.mes, 2), eur(k.mes * 12), true);
    if (k.aMano) fila("Coste en el año (con los importes por mes)", "", eur(k.anual), true);
    else if ((x.meses ?? 12) !== 12) fila(`Coste en el año (${eur(x.meses ?? 12, 2)} meses)`, "", eur(k.anual), true);
    if (v.codigo && v.bruto_ref){ const tr = el("tr"); const td = el("td","pto-desc",`Nómina de referencia ${mesLab(v.ref_periodo)}: bruto + prorrata ${eur(v.bruto_ref, 2)} + SS empresa ${eur(v.ss_ref, 2)} = ${eur(v.bruto_ref + v.ss_ref, 2)} €/mes`); td.colSpan = 3; tr.append(td); tb.append(tr); }
    res.append(t);
  };
  for (const i of [bref, inc, bmes, tss, ssref, mes]) i.addEventListener("input", pinta);
  ssf.addEventListener("change", pinta);
  bmes.addEventListener("input", () => { const n = parseNum(bmes.value); banual.value = n == null || isNaN(n) ? "" : eur(n * 12, 2); });
  banual.addEventListener("input", () => { const n = parseNum(banual.value); bmes.value = n == null || isNaN(n) ? "" : eur(n / 12, 2); pinta(); });
  pinta();
  const err = el("span","err"); f.append(err);
  let extra = null;
  if (ed && !nueva){ extra = el("button","btn danger","Quitar del presupuesto"); extra.type = "button"; extra.style.marginRight = "auto";
    extra.addEventListener("click", async () => { if (!confirm(`¿Quitar a ${v.nombre} de este presupuesto?`)) return; const r = await fz().from("pto_personas").delete().eq("id", v.id); if (r.error){ err.textContent = "No se ha podido quitar."; return; } dlg.close(); P.lista = null; recargarDet(p.id); }); }
  if (!ed){ const a = el("div","actions"); const c = el("button","btn primary","Cerrar"); c.type = "button"; c.addEventListener("click", () => dlg.close()); a.append(c); f.append(a); dlg.showModal(); return; }
  const ok = botones(f, dlg, nueva ? "Añadir" : "Guardar", extra);
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = ""; const x = leer();
    if (!x.nombre){ err.textContent = "Pon un nombre (o «Vacante …»)."; return nom.focus(); }
    if ([x.bruto_ref, x.incremento_pct, x.bruto_manual, x.tipo_ss_pct, x.ss_ref, x.meses, ...ovr].some(n => Number.isNaN(n))){ err.textContent = "Hay algún número mal escrito."; return; }
    if (x.tipo_ss_pct == null && !x.ss_fija){ err.textContent = "Indica el tipo de Seguridad Social de empresa."; return tss.focus(); }
    if (x.meses == null || x.meses < 0 || x.meses > 12){ err.textContent = "Los meses deben estar entre 0 y 12."; return mes.focus(); }
    if (!x.bruto_ref && x.bruto_manual == null){ err.textContent = "Indica el bruto de referencia o el bruto presupuestado."; return; }
    x.tipo_ss_pct = x.tipo_ss_pct ?? 0;
    if (v.codigo){ delete x.bruto_ref; delete x.ss_ref; }
    if (nueva && elegida){ x.codigo = elegida.codigo; if (elegida.ref_periodo) x.ref_periodo = elegida.ref_periodo; }
    ok.disabled = true;
    const r = nueva ? await fz().from("pto_personas").insert({ ...x, presupuesto_id:p.id, orden:99999 }) : await fz().from("pto_personas").update(x).eq("id", v.id);
    if (r.error){ ok.disabled = false; console.error(r.error); err.textContent = "No se ha podido guardar: " + r.error.message; return; }
    dlg.close(); P.lista = null; recargarDet(p.id);
  });
  dlg.showModal(); (nueva ? nom : bmes).focus();
}

// ---------- Real de años anteriores (finanzas.real_gastos, de los ficheros «Cierre AAAA») ----------
// Analíticas de 62x que son gastos VARIABLES (comisiones, transportes de ventas, promociones): no van en fijos
const ANALITICA_VARIABLE = new Set(["3, Comisiones","5. Transportes Ventas","4. Promociones"]);
async function cargarReal(anios){
  const falta = anios.filter(a => !P.real.has(a)); if (!falta.length) return;
  const [r, c] = await Promise.all([
    (async () => { const out = []; for (let i = 0; ; i += 1000){ const q = await fz().from("real_gastos").select("anio,mes,cuenta,cuenta_nombre,proveedor,analitica,importe").in("anio", falta).range(i, i + 999); if (q.error) throw q.error; out.push(...q.data); if (q.data.length < 1000) break; } return out; })(),
    fz().from("real_cargas").select("*").in("anio", falta),
  ]);
  if (c.error) throw c.error;
  for (const a of falta) P.real.set(a, { filas: r.filter(x => x.anio === a).map(x => ({ ...x, importe:+x.importe || 0 })), meta: (c.data || []).find(x => x.anio === a) || null });
}
// Ventas brutas reales (cuentas 700-705 de la cuenta de resultados analítica, finanzas.real_pyg) de los dos años anteriores
async function cargarEstacionalidad(anio){
  const anios = [anio - 2, anio - 1], filas = [];
  for (let i = 0; ; i += 1000){ const q = await fz().from("real_pyg").select("anio,mes,cuenta,importe").in("anio", anios).like("cuenta", "70%").range(i, i + 999); if (q.error) throw q.error; filas.push(...q.data); if (q.data.length < 1000) break; }
  const F = filas.filter(x => /^70[0-5]/.test(x.cuenta)).map(x => ({ anio:+x.anio, mes:+x.mes, importe:+x.importe || 0 }));
  return calcEstacionalidad(F, a => { const r = P.real.get(a); return r && r.meta ? r.meta.hasta_mes : null; }, anios);
}
// Real del año N-1 (en curso) para un presupuesto del año N
function realDe(D){
  const a1 = D.p.anio - 2, a2 = D.p.anio - 1, R1 = P.real.get(a1), R2 = P.real.get(a2);
  if (!R1 && !R2) return null;
  const hasta = 12;   // todo lo que hay en el fichero del año
  const f1 = R1 ? R1.filas : [], f2 = R2 ? R2.filas : [];
  const idx = (F) => { const m = new Map(); for (const x of F){ if (!m.has(x.cuenta)) m.set(x.cuenta, []); m.get(x.cuenta).push(x); } return m; };
  return { a1, a2, hasta, R1, R2, c1:idx(f1), c2:idx(f2) };
}
const sumMes = (F, hasta) => sum((F || []).filter(x => !hasta || x.mes <= hasta), x => x.importe);
const MESC = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const MESES_TXT = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
// Celda de real de una cuenta: año N-1 de enero al mes elegido; al pulsar, el desglose por meses
function celdasReal(tr, RR, cuenta, nombre, D){
  const F1 = RR.c1.get(cuenta), F2 = RR.c2.get(cuenta);
  const y1 = sumMes(F1), p1 = sumMes(F1, RR.hasta), p2 = sumMes(F2, RR.hasta);
  const link = v => { const td = el("td","n pto-real"); if (!F2){ td.textContent = ""; return td; } const a = el("a",null, eur(v)); a.href = "#"; a.title = "Ver por meses, proveedores y asientos";
    a.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); dlgDesglose(D, cuenta, nombre); }); td.append(a); return td; };
  tr.append(link(p2));
  return { y1, p1, p2 };
}
// Proveedor del detalle del presupuesto ↔ proveedor de contabilidad: por palabras del proveedor o del concepto
const normTxt = s => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]+/g, " ");
const STOP = new Set(["sl","sa","slu","sau","s","l","u","de","del","la","el","y","los","las","spain","espana","service","services","servicios","s.l","coche","inmovilizado"]);
const ALIAS = { vw:"volkswagen" };   // abreviaturas habituales en el detalle
const palabras = s => normTxt(s).split(/\s+/).map(w => ALIAS[w] || w).filter(w => w.length >= 4 && !STOP.has(w));
function emparejar(dets, provsReal){
  const P2 = provsReal.map(n => ({ n, w:new Set(palabras(n)) }));
  const out = new Map();   // detalle id -> proveedor contable (o null)
  for (const d of dets){
    const ws = palabras(`${d.proveedor || ""} ${d.concepto || ""}`);
    const c = P2.filter(x => ws.some(w => x.w.has(w)));
    out.set(d.id, c.length === 1 ? c[0].n : null);
  }
  return out;
}

// ---------- Gastos de explotación (62x) ----------
function celdaNum(val, ed, onSave, o = {}){
  const td = el("td","n" + (o.cls ? " " + o.cls : ""));
  if (!ed){ td.textContent = val == null ? "" : (o.pct ? pctf(val) : eur(val, o.d ?? 0)); return td; }
  // o.hereda: valor que se aplica cuando la celda está vacía (p. ej. el % del presupuesto); se ve en gris y se puede sobrescribir
  const her = o.hereda != null && val == null, txtHer = her ? eur(o.hereda, 2) : null;
  const i = el("input","pin" + (o.pct ? " pin-s" : "") + (her ? " pin-her" : "")); i.value = val == null ? (her ? txtHer : "") : eur(val, o.pct ? 2 : 2); if (o.ph) i.placeholder = o.ph; if (o.title) i.title = o.title; if (o.key) i.dataset.k = o.key;
  i.addEventListener("click", e => e.stopPropagation());
  i.addEventListener("focus", () => i.select());   // al entrar se selecciona: lo que se escriba sustituye al valor
  i.addEventListener("input", () => i.classList.remove("pin-her"));
  i.addEventListener("change", async () => {
    if (her && i.value.trim() === txtHer) return;   // sin cambios: sigue tomando el valor heredado
    const n = parseNum(i.value); if (Number.isNaN(n)){ toast("Número mal escrito"); i.value = val == null ? (her ? txtHer : "") : eur(val, 2); return; } if (n == null && !o.vacio){ toast("Este importe no puede quedar vacío"); i.value = eur(val, 2); return; } await onSave(n); });
  td.append(i); return td;
}

// ---------- Distribución mensual de cada cuenta de gastos (migración 47) ----------
const DISTRIB = [["constante", a => "Constante (todos los meses iguales)"], ["personalizada", a => "Personalizada (cada mes a mano)"], ["anterior", a => `Como el ejercicio anterior (${a - 1})`], ["anterior2", a => `Como ${a - 2}`]];
const DISTRIB_TXT = (k, a) => ({ constante:"Constante", personalizada:"Personalizada", anterior:`Como ${a - 1}`, anterior2:`Como ${a - 2}` })[k] || "Constante";
// % de cada mes (suman 100); para «como el ejercicio anterior» salen del gasto real de la cuenta en ese año
function pesosReal(RR, cuenta, cual){
  const F = RR ? (cual === "anterior2" ? RR.c1 : RR.c2).get(cuenta) || [] : [], m = Array(12).fill(0);
  for (const x of F) m[x.mes - 1] += x.importe; const t = sum(m, v => v);
  return t > 0 && m.every(v => v >= 0) ? m.map(v => v / t * 100) : null;
}
function calcDist(g, RR){
  const cte = Array(12).fill(100 / 12);
  if (g.distrib === "personalizada"){ const v = (g.distrib_pct || cte).map(x => +x || 0), t = sum(v, x => x); return { pct:v, aviso: Math.abs(t - 100) > 0.05 ? `suma ${eur(t, 2)} %` : null }; }
  if (g.distrib === "anterior" || g.distrib === "anterior2"){ const w = pesosReal(RR, g.cuenta, g.distrib); return w ? { pct:w } : { pct:cte, aviso:"sin gasto real: constante" }; }
  return { pct:cte };
}
function filaDistrib(D, g, c, nc, RR){
  const p = D.p, ed = puedeEd(), ds = calcDist(g, RR);
  const tr = el("tr","pto-det pto-dcab"), td = el("td"); td.colSpan = nc; const box = el("div","pto-dbox"); td.append(box); tr.append(td);
  const bar = el("div","pto-dbar"), sl = el("select","pto-btipo"); for (const [k, t] of DISTRIB) sl.append(new Option(t(p.anio), k)); sl.value = g.distrib; sl.disabled = !ed;
  sl.addEventListener("change", async () => { const v = sl.value, patch = { distrib:v };
    if (v === "personalizada" && !g.distrib_pct) patch.distrib_pct = ds.pct.map(x => Math.round(x * 100) / 100);   // parte del reparto que había
    if (await guardar("pto_gastos", g.id, patch, D)){ Object.assign(g, patch); render(); } });
  bar.append(el("b",null,`Distribución mensual de ${g.cuenta}`), sl); box.append(bar);
  const t = el("table","tbl pto-desg pto-meses"), h = el("tr"); for (const x of ["", ...MESC, "Total"]) h.append(el("th", x ? "n" : null, x)); t.createTHead().append(h);
  const b = el("tbody"); t.append(b);
  // Se puede escribir el % o el importe de cualquier mes; al hacerlo la cuenta pasa a «Personalizada»
  const guardaPct = async a => { const patch = { distrib:"personalizada", distrib_pct:a.map(x => Math.round(x * 10000) / 10000) }; if (await guardar("pto_gastos", g.id, patch, D)){ Object.assign(g, patch); render(); } };
  const r1 = el("tr"); r1.append(el("td",null,"% del año"));
  ds.pct.forEach((v, i) => { const tdm = el("td","n");
    if (ed){ const ii = el("input","pin pin-m" + (g.distrib === "personalizada" ? "" : " pin-calc")); ii.style.width = "54px"; ii.value = eur(v, 2); ii.dataset.k = `dp${g.id}-${i}`; ii.title = "% del importe anual en este mes";
      ii.addEventListener("change", () => { const n = parseNum(ii.value); if (n == null || Number.isNaN(n) || n < 0){ toast("Porcentaje mal escrito"); ii.value = eur(v, 2); return; }
        const a = ds.pct.slice(); a[i] = n; guardaPct(a); }); tdm.append(ii); }
    else tdm.textContent = eur(v, 2) + " %";
    r1.append(tdm); });
  const tp = sum(ds.pct, x => x); r1.append(el("td","n pto-b" + (Math.abs(tp - 100) > 0.05 ? " pto-mas" : ""), eur(tp, 2) + " %")); b.append(r1);
  const r2 = el("tr","wk"); r2.append(el("td",null,`Presupuesto ${p.anio} (€)`));
  ds.pct.forEach((v, i) => { const tdm = el("td","n"), imp = c.importe * v / 100;
    if (ed && c.importe){ const ii = el("input","pin pin-m" + (g.distrib === "personalizada" ? "" : " pin-calc")); ii.style.width = "68px"; ii.value = eur(imp); ii.dataset.k = `di${g.id}-${i}`; ii.title = "Importe de este mes";
      ii.addEventListener("change", () => { const n = parseNum(ii.value); if (n == null || Number.isNaN(n) || n < 0){ toast("Importe mal escrito"); ii.value = eur(imp); return; }
        const a = ds.pct.slice(); a[i] = n / c.importe * 100; guardaPct(a); }); tdm.append(ii); }
    else tdm.textContent = eur(imp);
    r2.append(tdm); });
  r2.append(el("td","n" + (Math.abs(tp - 100) > 0.05 ? " pto-mas" : ""), eur(c.importe * tp / 100))); b.append(r2);
  if (ed && Math.abs(tp - 100) > 0.05 && tp > 0){
    const rf = el("tr"), tdf = el("td"); tdf.colSpan = 14;
    const ba = el("button","btn small",`Ajustar al 100 % (${eur(c.importe)} €)`); ba.title = "Escala todos los meses en proporción para que sumen el 100 % del importe anual";
    ba.addEventListener("click", () => guardaPct(ds.pct.map(x => x * 100 / tp)));
    // O al revés: los importes escritos en los meses mandan y el anual pasa a ser su suma (queda como «Importe a mano»)
    const tm = c.importe * tp / 100, bm = el("button","btn small",`Ajustar los % a los importes (anual ${eur(tm)} €)`);
    bm.title = "Deja los importes de cada mes como están: el importe anual pasa a ser su suma (en «Importe a mano») y los % se recalculan para sumar el 100 %";
    bm.addEventListener("click", async () => { const patch = { importe_manual:Math.round(tm * 100) / 100, distrib:"personalizada", distrib_pct:ds.pct.map(x => Math.round(x * 100 / tp * 10000) / 10000) };
      if (await guardar("pto_gastos", g.id, patch, D)){ Object.assign(g, patch); render(); } });
    tdf.append(el("span","pto-aviso",`Los meses suman ${eur(tp, 2)} % (${eur(tm)} €), no el importe anual de ${eur(c.importe)} €. `), ba, document.createTextNode(" "), bm); rf.append(tdf); b.append(rf);
  }
  for (const [cual, an] of [["anterior", p.anio - 1], ["anterior2", p.anio - 2]]){
    const F = RR ? (cual === "anterior2" ? RR.c1 : RR.c2).get(g.cuenta) || [] : []; if (!F.length) continue;
    const m = Array(12).fill(0); for (const x of F) m[x.mes - 1] += x.importe; const tt = sum(m, v => v);
    const rr = el("tr"), rp = el("tr"); rr.append(el("td","pto-desc2",`Real ${an} (€)`)); rp.append(el("td","pto-desc2",`Real ${an} (%)`));
    m.forEach(v => { rr.append(el("td","n pto-desc2", Math.abs(v) < 0.5 ? "" : eur(v))); rp.append(el("td","n pto-desc2", tt && Math.abs(v) >= 0.5 ? eur(v / tt * 100, 1) + " %" : "")); });
    rr.append(el("td","n pto-desc2", eur(tt))); rp.append(el("td","n pto-desc2", tt ? "100 %" : "")); b.append(rr, rp);
  }
  const w = el("div","tblwrap"); w.append(t); box.append(w);
  box.append(el("p","hint", (ed ? "Puedes escribir el % o el importe de cualquier mes: la cuenta pasa a «Personalizada». " : "") + (g.distrib === "personalizada" ? "Los meses deben sumar el 100 % del importe anual." : g.distrib === "constante" ? "El importe anual se reparte a partes iguales: 1/12 cada mes." :
    `Se reparte con los % de cada mes del gasto real de la cuenta en ${g.distrib === "anterior" ? p.anio - 1 : p.anio - 2}${g.distrib === "anterior" && RR && RR.R2 && RR.R2.meta && RR.R2.meta.nota ? " (" + RR.R2.meta.nota + ")" : ""}.`)));
  return tr;
}

function tabGastos(box, D){
  const p = D.p, ed = puedeEd(), B = D.base, RR = realDe(D);
  if (RR && RR.R2 && RR.R2.meta && RR.R2.meta.nota) box.append(el("p","hint",`Real ${RR.a2}: ${RR.R2.meta.nota}`));
  // «Añadir cuenta», debajo de la tabla
  const pie = el("div","pto-dbar"); if (ed){ const ab = el("button","btn","Añadir cuenta"); ab.addEventListener("click", () => dlgCuenta(D)); pie.append(ab); }
  if (!D.gastos.length){ box.append(el("div","card empty", ed ? "Sin cuentas. Añádelas con «Añadir cuenta» o copia este presupuesto de la base." : "Sin cuentas."), pie); return; }
  const w = el("div","tblwrap pto-scroll"), t = el("table","tbl pto-gas"); w.append(t);
  const H = [["Cuenta",0],["Descripción",0],["Base",1],["%",1],["Calculado",1],["Importe a mano",1],["Anual",1,"pto"],["Mes de referencia",1,"pto"]];
  if (RR) H.push([`Real ${RR.a2}`,1]);
  if (B) H.push(["Base del año",1],["Dif.",1]); H.push(["Proveedores",0],["Distribución mensual",0]);
  // Cabecera en dos filas: «Presupuesto AAAA» agrupa Anual y Mes de referencia
  const thead = t.createTHead(), hr = el("tr","pto-h1"), hr2 = el("tr","pto-h2"); let grp = false;
  for (const [h, n, g] of H){
    if (g === "pto"){ if (!grp){ const th = el("th","pto-hgrp", `Presupuesto ${p.anio}`); th.colSpan = 2; hr.append(th); grp = true; } hr2.append(el("th","n", h)); continue; }
    const th = el("th", (n ? "n" : "") + (/^Real |ene–|^Var/.test(h) ? " pto-rh" : ""), h); th.rowSpan = 2; hr.append(th);
    // Agrupar / desagrupar todas las cuentas por su grupo de 3 dígitos (621, 622…)
    if (h === "Cuenta"){ const grs = [...new Set(D.gastos.map(g => g.grupo))], todo = grs.length && grs.every(gr => P.plegGas.has(gr));
      const bt = el("button","btn small pto-agr", todo ? "▸ Desagrupar" : "▾ Agrupar"); bt.type = "button"; bt.title = todo ? "Ver todas las cuentas de cada grupo" : "Ver solo el total de cada grupo de 3 dígitos (621, 622…)";
      bt.addEventListener("click", () => { if (todo) P.plegGas.clear(); else for (const gr of grs) P.plegGas.add(gr); render(); });
      th.textContent = ""; th.classList.add("pto-thagr"); th.append(bt, el("span","pto-thlab","Cuenta")); }
  }
  thead.append(hr, hr2);
  requestAnimationFrame(() => { const h = hr.offsetHeight; for (const th of hr2.children) th.style.top = h + "px"; });
  const tb = el("tbody"); t.append(tb); const nc = H.length;
  const enPto = new Set(D.gastos.map(g => g.cuenta));
  // Cuentas con gasto real (fijo) que no están en el presupuesto
  const fuera = new Map();
  if (RR) for (const [cta, F] of RR.c2) if (cta.startsWith("62") && !enPto.has(cta) && !F.every(x => ANALITICA_VARIABLE.has(x.analitica))) fuera.set(cta, F[0].cuenta_nombre);
  const grupos = [...new Set([...D.gastos.map(g => g.grupo), ...[...fuera.keys()].map(c => c.slice(0,3))])].sort();
  let tot = 0, totB = 0; const TR = { y1:0, p1:0, p2:0 };
  for (const gr of grupos){
    const G = D.gastos.filter(g => g.grupo === gr), C = G.map(g => calcGasto(g, p, D.detalle.get(g.id))), sG = sum(C, c => c.importe), bG = B ? (B.grupos[gr] || 0) : 0;
    const FG = [...fuera.keys()].filter(c => c.slice(0,3) === gr).sort();
    tot += sG; totB += bG;
    const trg = el("tr","wk pto-plegable"); const tdg = el("td"); tdg.colSpan = 2;
    { const pl = P.plegGas.has(gr); const b = el("button","pto-tog", pl ? "▸" : "▾"); b.type = "button"; b.title = pl ? "Desplegar las cuentas" : "Agrupar las cuentas"; b.setAttribute("aria-expanded", String(!pl));
      b.addEventListener("click", () => { if (P.plegGas.has(gr)) P.plegGas.delete(gr); else P.plegGas.add(gr); render(); }); tdg.append(b, document.createTextNode(`${gr} · ${GRUPOS[gr] || ""}`)); }
    const tdp = el("td","n"); tdp.colSpan = 3;
    if (ed && G.length){ const bp = el("button","btn small","% a todo el grupo"); bp.title = "Pone el mismo % a todas las cuentas del grupo";
      bp.addEventListener("click", async () => { const s = prompt(`% para todas las cuentas del grupo ${gr} (vacío = el % del presupuesto, ${pctf(p.ipc_pct)}):`, ""); if (s === null) return; const n = parseNum(s); if (Number.isNaN(n)) return toast("Número mal escrito");
        const r = await fz().from("pto_gastos").update({ pct:n }).eq("presupuesto_id", p.id).eq("grupo", gr); if (r.error) return toast("No se ha podido guardar"); G.forEach(g => g.pct = n); P.lista = null; render(); });
      tdp.append(bp); }
    trg.append(tdg, el("td","n",eur(sum(C, c => c.base))), tdp);
    trg.append(el("td","n",eur(sG)), el("td","n",eur(sG / 12)));
    const filasGrupo = [];   // las filas de cuentas se pintan después para poder sumar el real del grupo
    const RG = { y1:0, p1:0, p2:0 };
    G.forEach((g, i) => {
      const c = C[i], dets = D.detalle.get(g.id) || [], ab = P.abiertas.has(g.id) && dets.length;
      const tr = el("tr","pto-cta");
      const tdcta = el("td","pto-cta-cod",g.cuenta);
      const nomCont = RR ? ((RR.c2.get(g.cuenta) || RR.c1.get(g.cuenta) || [])[0] || {}).cuenta_nombre : null;
      const tdd = el("td","pto-dsc"); tdd.append(document.createTextNode(nomCont ? nomCont.trim() : (g.descripcion || ""))); if (!g.descripcion && !nomCont) tdd.append(el("small","pto-aviso","sin descripción")); if (g.comentario) tdd.append(el("small","pto-desc", g.comentario));
      for (const x of [tdcta, tdd]){ x.classList.add("pto-click"); x.title = `Ver el detalle de ${RR ? RR.a2 : p.anio - 1} por meses, proveedores y asientos`; x.addEventListener("click", () => dlgDesglose(D, g.cuenta, nomCont || g.descripcion)); }
      tr.append(tdcta, tdd);
      if (g.usar_detalle){ const td = el("td","n pto-propio", eur(c.base)); td.title = "Suma del detalle por proveedor"; tr.append(td); }
      else tr.append(celdaBase(D, g, ed));
      tr.append(celdaNum(g.pct, ed, async n => { if (await guardar("pto_gastos", g.id, { pct:n }, D)){ g.pct = n; render(); } }, { pct:true, vacio:true, hereda:p.ipc_pct ?? 0, ph:eur(p.ipc_pct, 2), title:`% de incremento de esta cuenta. En gris, el del presupuesto (${pctf(p.ipc_pct)}): escribe otro para cambiarlo solo aquí (queda en azul); bórralo para volver al del presupuesto`, key:`p${g.id}`, cls: g.pct != null ? "pto-propio" : "" }));
      tr.append(el("td","n" + (g.importe_manual != null ? " pto-tachado" : ""), eur(c.calculado)));
      tr.append(celdaNum(g.importe_manual, ed, async n => { if (await guardar("pto_gastos", g.id, { importe_manual:n }, D)){ g.importe_manual = n; render(); } }, { vacio:true, ph:"—", title:"Importe anual a dedo; vacío = el calculado", key:`m${g.id}`, cls: g.importe_manual != null ? "pto-propio" : "" }));
      tr.append(el("td","n pto-b",eur(c.importe)), el("td","n",eur(c.importe / 12)));
      if (RR){ const r = celdasReal(tr, RR, g.cuenta, nomCont || g.descripcion, D); RG.y1 += r.y1; RG.p1 += r.p1; RG.p2 += r.p2; }
      if (B){ const b = B.gastos.get(g.cuenta); tr.append(el("td","n", b == null ? "nueva" : eur(b)), difTd(c.importe, b ?? 0)); }
      // Solo las cuentas con subnivel (detalle por proveedor) se despliegan
      const tdv = el("td","pto-prov");
      if (dets.length){ const tb2 = el("button","btn small" + (ab ? " on" : ""), `${dets.length} ${ab ? "▴" : "▾"}`); tb2.title = dets.map(d => d.proveedor).filter(Boolean).join(", ");
        tb2.addEventListener("click", () => { if (P.abiertas.has(g.id)) P.abiertas.delete(g.id); else P.abiertas.add(g.id); render(); }); tdv.append(tb2);
        if (!g.usar_detalle && Math.abs(c.detalle - c.base) > 0.5 && !c.sinImporte) tdv.append(el("small","pto-aviso",`detalle ${eur(c.detalle)}`));
        if (c.sinImporte) tdv.append(el("small","pto-aviso",`${c.sinImporte} sin importe`)); }
      tr.append(tdv);
      { const ds = calcDist(g, RR), tdd = el("td","pto-dist-c"), bd = el("button","btn small" + (P.distAb.has(g.id) ? " on" : ""), `${DISTRIB_TXT(g.distrib, p.anio)} ${P.distAb.has(g.id) ? "▴" : "▾"}`);
        bd.title = "Ver y cambiar el reparto del importe anual por meses"; bd.addEventListener("click", () => { if (P.distAb.has(g.id)) P.distAb.delete(g.id); else P.distAb.add(g.id); render(); }); tdd.append(bd);
        if (ds.aviso) tdd.append(el("small","pto-aviso", ds.aviso)); tr.append(tdd); }
      filasGrupo.push(tr);
      if (ab) filasGrupo.push(filaDetalle(D, g, dets, c, nc, RR));
      if (P.distAb.has(g.id)) filasGrupo.push(filaDistrib(D, g, c, nc, RR));
    });
    for (const cta of FG){
      const tr = el("tr","pto-fuera-pto"); const nm = fuera.get(cta);
      const td2 = el("td","pto-dsc"); td2.append(document.createTextNode(nm || "")); td2.append(el("small","pto-aviso","con gasto real, no está en el presupuesto"));
      const tda = el("td"); tda.colSpan = 6;
      if (ed){ const ba = el("button","btn small","Añadir al presupuesto"); ba.title = "Añade la cuenta con base 0 para que le pongas el importe";
        ba.addEventListener("click", async () => { const mx = Math.max(0, ...D.gastos.filter(x => x.grupo === gr).map(x => x.orden || 0));
          const r = await fz().from("pto_gastos").insert({ presupuesto_id:p.id, grupo:gr, cuenta:cta, descripcion:(nm || "").trim() || null, base_anual:0, orden:mx + 10 }); if (r.error) return toast("No se ha podido añadir: " + r.error.message); P.lista = null; recargarDet(p.id); });
        tda.append(ba); }
      const tdc2 = el("td","pto-cta-cod pto-click",cta); tdc2.title = "Ver el detalle por meses, proveedores y asientos"; tdc2.addEventListener("click", () => dlgDesglose(D, cta, nm));
      tr.append(tdc2, td2, tda);
      const r = celdasReal(tr, RR, cta, nm, D); RG.y1 += r.y1; RG.p1 += r.p1; RG.p2 += r.p2;
      if (B) tr.append(el("td"), el("td")); tr.append(el("td"), el("td"));
      filasGrupo.push(tr);
    }
    if (RR){ trg.append(el("td","n",eur(RG.p2))); TR.y1 += RG.y1; TR.p1 += RG.p1; TR.p2 += RG.p2; }
    if (B) trg.append(el("td","n",eur(bG)), difTd(sG, bG)); trg.append(el("td"));
    { const tdd = el("td","pto-dist-c");
      if (ed && G.length){ const sl = el("select","pto-btipo"); sl.title = "Pone la misma distribución mensual a todas las cuentas del grupo"; sl.append(new Option("Aplicar a todo el grupo…", ""));
        for (const [k, t] of DISTRIB.filter(x => x[0] !== "personalizada")) sl.append(new Option(t(p.anio), k));
        sl.addEventListener("change", async () => { const v = sl.value; if (!v) return; const r = await fz().from("pto_gastos").update({ distrib:v }).eq("presupuesto_id", p.id).eq("grupo", gr); if (r.error) return toast("No se ha podido guardar"); G.forEach(g => g.distrib = v); P.lista = null; render(); });
        tdd.append(sl); }
      trg.append(tdd); }
    tb.append(trg); if (!P.plegGas.has(gr)) tb.append(...filasGrupo);
  }
  const tf = el("tr","wk"); const tdt = el("td",null,"Total gastos de explotación"); tdt.colSpan = 6; tf.append(tdt, el("td","n",eur(tot)), el("td","n",eur(tot / 12)));
  if (RR) tf.append(el("td","n",eur(TR.p2)));
  if (B) tf.append(el("td","n",eur(totB)), difTd(tot, totB)); tf.append(el("td"), el("td")); tb.append(tf);
  box.append(w, pie);
  box.append(el("p","hint",`Presupuesto anual = importe a mano si lo hay; si no, base × (1 + %). El % vacío toma el del presupuesto (${pctf(p.ipc_pct)}). En azul, valores propios de la cuenta. La base puede ser anual o el importe de un mes (× 12). Pulsa la cuenta para ver su detalle del año anterior por meses, proveedores y asientos. En «Distribución mensual» eliges cómo se reparte el importe anual por meses: constante, personalizada o como el gasto real de un año anterior.` +
    (RR ? ` Real = todo el gasto contabilizado de ${RR.a2} que hay en el fichero «Cierre ${RR.a2}» (hoja Combinar1); pulsa el importe o la cuenta para verlo por meses, proveedores y asientos. Las cuentas de comisiones, transportes de ventas y promociones no salen aquí: son gastos variables.` : "") +
    " Las cuentas con detalle por proveedor se despliegan en «Proveedores» con el real por proveedor."));
}
// Base de la cuenta: importe anual, o el de un mes (× 12), como en el Excel de presupuesto
function celdaBase(D, g, ed){
  const td = el("td","n pto-base-c"), mens = g.base_tipo === "mensual";
  const val = mens ? (g.base_mes ?? (+g.base_anual || 0) / 12) : g.base_anual;
  if (!ed){ td.append(document.createTextNode(eur(val, mens ? 2 : 0))); td.append(el("small","pto-desc", mens ? "al mes × 12" : "anual")); return td; }
  const i = el("input","pin"); i.value = eur(val, 2); i.dataset.k = `b${g.id}`; i.title = mens ? "Importe de un mes; el anual es × 12" : "Importe anual";
  i.addEventListener("click", e => e.stopPropagation());
  i.addEventListener("change", async () => { const n = parseNum(i.value); if (n == null || Number.isNaN(n)){ toast("Número mal escrito"); i.value = eur(val, 2); return; }
    const patch = mens ? { base_mes:n, base_anual:round2(n * 12) } : { base_anual:n };
    if (await guardar("pto_gastos", g.id, patch, D)){ Object.assign(g, patch); render(); } });
  const s = el("select","pto-btipo"); s.append(new Option("anual","anual"), new Option("mes × 12","mensual")); s.value = mens ? "mensual" : "anual"; s.title = "¿La base es el importe anual o el de un mes?";
  s.addEventListener("change", async () => { const m = s.value === "mensual";
    const patch = m ? { base_tipo:"mensual", base_mes:round2((+g.base_anual || 0) / 12) } : { base_tipo:"anual" };
    if (await guardar("pto_gastos", g.id, patch, D)){ Object.assign(g, patch); render(); } });
  td.append(i, s); return td;
}
// Detalle real de una cuenta por meses: proveedor ▸ asiento y texto (como la tabla dinámica del cierre)
async function dlgDesglose(D, cuenta, nombre){
  const anio = D.p.anio - 1;
  const { dlg, f } = dialogo("dlgPtoDesg", `${cuenta} ${(nombre || "").trim()} · ${anio}`, `Gasto contabilizado de ${anio} por meses (fichero «Cierre ${anio}», hoja Combinar1; gastos en positivo). Pulsa un proveedor para ver sus asientos.`);
  dlg.style.maxWidth = "1400px"; dlg.style.width = "98vw";
  const cont = el("div"); f.append(cont);
  const ac = el("div","actions"); const c = el("button","btn primary","Cerrar"); c.type = "button"; c.addEventListener("click", () => dlg.close()); ac.append(c); f.append(ac);
  dlg.showModal();
  const abiertos = new Set();
  const pinta = async () => {
    cont.textContent = ""; cont.append(el("p","hint","Cargando…"));
    try { if (!P.apu.has(anio)){ const out = []; for (let i = 0; ; i += 1000){ const q = await fz().from("real_apuntes").select("mes,cuenta,proveedor,asiento,texto,importe").eq("anio", anio).range(i, i + 999); if (q.error) throw q.error; out.push(...q.data); if (q.data.length < 1000) break; } P.apu.set(anio, out.map(x => ({ ...x, importe:-(+x.importe || 0) }))); } }
    catch(e){ console.error(e); cont.textContent = "No se ha podido cargar el detalle."; return; }
    const F = P.apu.get(anio).filter(x => x.cuenta === cuenta);
    cont.textContent = "";
    if (!F.length){ cont.append(el("p","hint",`Sin apuntes en ${anio}.`)); return; }
    const w = el("div","tblwrap pto-scroll"), t = el("table","tbl pto-desg"); w.append(t);
    const hr = el("tr"); for (const h of ["Proveedor","Asiento","Texto", ...MESC, "Total"]) hr.append(el("th", ["Proveedor","Asiento","Texto"].includes(h) ? null : "n", h)); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const meses = X => { const v = Array(12).fill(0); for (const x of X) v[x.mes - 1] += x.importe; return v; };
    const celdas = (tr, X) => { const v = meses(X); for (const m of v) tr.append(el("td","n", Math.abs(m) < 0.005 ? "" : eur(m, 2))); tr.append(el("td","n pto-b", eur(sum(X, x => x.importe), 2))); };
    const provs = [...new Set(F.map(x => x.proveedor || "(sin proveedor)"))].map(pv => ({ pv, X:F.filter(x => (x.proveedor || "(sin proveedor)") === pv) })).sort((a, b) => sum(b.X, x => x.importe) - sum(a.X, x => x.importe));
    for (const { pv, X } of provs){
      const ab = abiertos.has(pv), tr = el("tr","pto-sub pto-plegable"); const td = el("td"); td.colSpan = 3;
      const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; td.append(b, document.createTextNode(pv), el("small","pto-cnt",` · ${new Set(X.map(x => x.asiento)).size} asientos`));
      tr.append(td); celdas(tr, X); tr.style.cursor = "pointer"; tr.addEventListener("click", () => { if (abiertos.has(pv)) abiertos.delete(pv); else abiertos.add(pv); pinta(); }); tb.append(tr);
      if (ab){ const asientos = [...new Set(X.slice().sort((p1, p2) => p1.mes - p2.mes).map(x => x.asiento + "\u0001" + x.texto))];
        for (const k of asientos){ const [as, tx] = k.split("\u0001"); const Y = X.filter(x => x.asiento === as && x.texto === tx); const r = el("tr"); r.append(el("td"), el("td",null,as || ""), el("td","pto-desc2",tx || "")); celdas(r, Y); tb.append(r); } }
    }
    const tt = el("tr","wk"); const tdt = el("td",null,`Total ${cuenta}`); tdt.colSpan = 3; tt.append(tdt); celdas(tt, F); tb.append(tt);
    cont.append(w);
  };
  pinta();
}
const difTd = (a, b) => { const d = a - b; return el("td","n" + (d > 0.5 ? " pto-mas" : d < -0.5 ? " pto-menos" : ""), Math.abs(d) < 0.5 ? "" : (d > 0 ? "+" : "") + eur(d)); };

function filaDetalle(D, g, dets, c, nc, RR){
  const ed = puedeEd();
  const cab = el("tr","pto-det pto-dcab"); const tdx = el("td"); tdx.colSpan = nc; const box = el("div","pto-dbox");
  // Proveedores reales de la cuenta y su correspondencia con las líneas del presupuesto
  const F1 = RR ? RR.c1.get(g.cuenta) || [] : [], F2 = RR ? RR.c2.get(g.cuenta) || [] : [];
  const provsReal = [...new Set(F2.map(x => x.proveedor).filter(Boolean))];
  const emp = RR ? emparejar(dets, provsReal) : new Map();
  const t = el("table","pto-dtbl"); const hr = el("tr");
  const HD = [["Proveedor",0],["Concepto",0],["Importe anual",1],["Mensual",1],["Nota",0]];
  if (RR) HD.push(["Proveedor en contabilidad",0],[`Real ${RR.a2}`,1]);
  HD.push(["",0]);
  for (const [h, n] of HD) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
  const b = el("tbody"); t.append(b);
  const txt = (val, k, d) => { const td = el("td"); if (!ed){ td.textContent = val || ""; return td; } const i = el("input","pin-t"); i.value = val || ""; i.dataset.k = `d${d.id}${k}`;
    i.addEventListener("change", async () => { const v = i.value.trim() || null; if (await guardar("pto_gastos_detalle", d.id, { [k]:v }, D)){ d[k] = v; render(); } }); td.append(i); return td; };
  for (const d of dets){
    const tr = el("tr");
    tr.append(txt(d.proveedor, "proveedor", d), txt(d.concepto, "concepto", d));
    tr.append(celdaNum(d.importe_anual, ed, async n => { if (await guardar("pto_gastos_detalle", d.id, { importe_anual:n }, D)){ d.importe_anual = n; render(); } }, { vacio:true, ph:"sin importe", key:`da${d.id}` }));
    tr.append(celdaNum(d.importe_anual == null ? null : d.importe_anual / 12, ed, async n => { const a = n == null ? null : round2(n * 12); if (await guardar("pto_gastos_detalle", d.id, { importe_anual:a }, D)){ d.importe_anual = a; render(); } }, { vacio:true, ph:"", key:`dm${d.id}` }));
    tr.append(txt(d.nota, "nota", d));
    if (RR){ const pv = emp.get(d.id), prim = pv && dets.find(z => emp.get(z.id) === pv) === d;
      tr.append(el("td","pto-desc2", pv || "—"), el("td","n" + (pv && !prim ? " pto-desc2" : ""), !pv ? "" : prim ? eur(sumMes(F2.filter(x => x.proveedor === pv), RR.hasta)) : "en la línea de arriba")); }
    const tdb = el("td"); if (ed){ const x = el("button","btn small danger","Quitar"); x.addEventListener("click", async () => { if (!confirm(`¿Quitar «${d.proveedor || d.concepto || "esta línea"}» del detalle?`)) return; const r = await fz().from("pto_gastos_detalle").delete().eq("id", d.id); if (r.error) return toast("No se ha podido quitar"); D.detalle.set(g.id, dets.filter(z => z !== d)); P.lista = null; render(); }); tdb.append(x); } tr.append(tdb);
    b.append(tr);
  }
  const tf = el("tr","wk"); tf.append(el("td",null,"Suma del detalle"), el("td"), el("td","n",eur(c.detalle, 2)), el("td","n",eur(c.detalle / 12, 2)), el("td",null, g.usar_detalle ? "es la base de la cuenta" : `la base de la cuenta es ${eur(c.base)} (no usa el detalle)`));
  if (RR) tf.append(el("td"), el("td","n",eur(sumMes(F2, RR.hasta)))); tf.append(el("td")); b.append(tf);
  box.append(t);
  if (ed){
    const bar = el("div","pto-dbar");
    const add = el("button","btn small","＋ Añadir proveedor"); add.addEventListener("click", async () => { const r = await fz().from("pto_gastos_detalle").insert({ gasto_id:g.id, orden:(dets.length + 1) * 10 }).select("*").single(); if (r.error) return toast("No se ha podido añadir"); dets.push(r.data); D.detalle.set(g.id, dets); P.lista = null; render(); setTimeout(() => { const n = document.querySelector(`[data-k="d${r.data.id}proveedor"]`); if (n) n.focus(); }, 60); });
    const lu = el("label","chk"); const cu = el("input"); cu.type = "checkbox"; cu.checked = g.usar_detalle; cu.addEventListener("change", async () => { if (await guardar("pto_gastos", g.id, { usar_detalle:cu.checked }, D)){ g.usar_detalle = cu.checked; render(); } });
    lu.append(cu, " Base de la cuenta = suma del detalle");
    bar.append(add, lu); box.append(bar);
  }
  // Comparación por proveedor de contabilidad
  if (RR && provsReal.length){
    box.append(el("h3","pto-h3",`Real por proveedor (contabilidad) y presupuesto`));
    const t2 = el("table","pto-dtbl"); const h2 = el("tr");
    for (const [h, n] of [["Proveedor en contabilidad",0],[`Real ${RR.a2}`,1],["Presupuesto (líneas)",1]]) h2.append(el("th", n ? "n" : null, h));
    t2.createTHead().append(h2); const b2 = el("tbody"); t2.append(b2);
    const filas = provsReal.map(pv => { const Bq = F2.filter(x => x.proveedor === pv);
      const pres = dets.filter(d => emp.get(d.id) === pv); return { pv, p2:sumMes(Bq, RR.hasta), pres, ppto:sum(pres, d => d.importe_anual) }; })
      .sort((a, b2x) => b2x.p2 - a.p2);
    for (const x of filas){ const tr = el("tr"); tr.append(el("td",null,x.pv), el("td","n",eur(x.p2)), el("td","n", x.pres.length ? eur(x.ppto) : "—")); b2.append(tr); }
    const sinPar = dets.filter(d => !emp.get(d.id));
    if (sinPar.length){ const tr = el("tr"); tr.append(el("td","pto-desc2",`Líneas del presupuesto sin proveedor en contabilidad: ${sinPar.map(d => d.proveedor || d.concepto || "—").join(", ")}`), el("td"), el("td","n",eur(sum(sinPar, d => d.importe_anual))));
      tr.firstChild.colSpan = 1; b2.append(tr); }
    box.append(t2, el("p","hint","La correspondencia entre las líneas del presupuesto y los proveedores de contabilidad se hace por palabras del proveedor o del concepto (por ejemplo «Arval» con «ARVAL SERVICE LEASE, S.A.»). Si no coincide, cambia el nombre del proveedor en la línea."));
  }
  tdx.append(box); cab.append(tdx); return cab;
}

function dlgCuenta(D, g){
  const p = D.p, nueva = !g;
  const { dlg, f } = dialogo("dlgPtoCuenta", nueva ? "Añadir cuenta" : `Cuenta ${g.cuenta}`, nueva ? "Cuenta contable de gastos de explotación (62x). El grupo se toma de los tres primeros dígitos." : null);
  const cta = el("input"); cta.value = g ? g.cuenta : ""; cta.placeholder = "629000094"; cta.inputMode = "numeric"; cta.disabled = !nueva;
  const des = el("input"); des.value = g ? g.descripcion || "" : "";
  const bas = el("input","pin"); bas.value = g ? eur(g.base_anual, 2) : ""; bas.placeholder = "0";
  const com = el("input"); com.value = g ? g.comentario || "" : "";
  f.append(campo("Cuenta", cta), campo("Descripción", des)); if (nueva) f.append(campo("Base anual", bas)); f.append(campo("Comentario", com));
  const err = el("span","err"); f.append(err);
  let extra = null;
  if (!nueva){ extra = el("button","btn danger","Eliminar la cuenta"); extra.type = "button"; extra.style.marginRight = "auto";
    extra.addEventListener("click", async () => { if (!confirm(`¿Eliminar la cuenta ${g.cuenta} y su detalle de este presupuesto?`)) return; const r = await fz().from("pto_gastos").delete().eq("id", g.id); if (r.error){ err.textContent = "No se ha podido eliminar."; return; } dlg.close(); P.lista = null; recargarDet(p.id); }); }
  botones(f, dlg, nueva ? "Añadir" : "Guardar", extra);
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    const c = cta.value.trim();
    if (nueva){
      if (!/^\d{3,}$/.test(c)){ err.textContent = "La cuenta debe ser numérica."; return cta.focus(); }
      if (!c.startsWith("62")) { if (!confirm(`La cuenta ${c} no es del grupo 62 (servicios exteriores). ¿Añadirla igualmente?`)) return; }
      if (D.gastos.some(x => x.cuenta === c)){ err.textContent = "Esa cuenta ya está en el presupuesto."; return; }
      const b = parseNum(bas.value); if (Number.isNaN(b)){ err.textContent = "Base mal escrita."; return; }
      const mx = Math.max(0, ...D.gastos.filter(x => x.grupo === c.slice(0,3)).map(x => x.orden || 0));
      const r = await fz().from("pto_gastos").insert({ presupuesto_id:p.id, grupo:c.slice(0,3), cuenta:c, descripcion:des.value.trim() || null, base_anual:b ?? 0, comentario:com.value.trim() || null, orden:mx + 10 });
      if (r.error){ err.textContent = "No se ha podido añadir: " + r.error.message; return; }
    } else {
      const r = await fz().from("pto_gastos").update({ descripcion:des.value.trim() || null, comentario:com.value.trim() || null }).eq("id", g.id);
      if (r.error){ err.textContent = "No se ha podido guardar."; return; }
    }
    dlg.close(); P.lista = null; recargarDet(p.id);
  });
  dlg.showModal(); (nueva ? cta : des).focus();
}

// ---------- Comparar presupuestos ----------
// ---------- Comparar presupuestos: importes (cuenta analítica completa) y diferencias en lo escrito ----------
// Se cargan los presupuestos completos (como en el detalle), así se compara hasta el último dato.
function comparar(app, ids){
  document.title = "Comparar presupuestos";
  cabecera(app, "Comparar presupuestos", "La diferencia es siempre respecto al primero.", { txt:"Finanzas › Presupuestos" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  for (const id of ids) if (!P.det.has(id)) cargarDet(id);
  if (ids.some(id => !P.det.has(id))){ box.append(el("div","card empty","Cargando los presupuestos…")); return; }
  const Ds = ids.map(id => P.det.get(id)).filter(D => D && D.p);
  if (Ds.length < 2){ box.append(el("div","card empty","Elige al menos dos presupuestos que existan en la lista.")); return; }
  const hdr = app.querySelector("header.top"), hacc = el("div","pto-hacc");
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, P.cmpTab === "dif" ? "Diferencias entre presupuestos" : "Comparación de presupuestos"));
  const vl = el("a","btn","‹ Todos los presupuestos"); vl.href = "#presupuestos"; hacc.append(ex, vl); if (hdr) hdr.append(hacc); else box.append(hacc);
  const tabs = el("nav","tabs");
  for (const [k, t] of [["imp","Importes"],["dif","Diferencias"]]){ const a = el("a",null,t); a.href = location.hash; if ((P.cmpTab || "imp") === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); P.cmpTab = k; render(); }); tabs.append(a); }
  box.append(tabs);
  if (P.cmpTab === "dif") cmpDiferencias(box, Ds); else cmpImportes(box, Ds);
}
const nomPto = D => `${D.p.anio} · ${D.p.nombre}`;
// Enlace desde Comparar a la partida en su presupuesto (pestaña nueva del navegador, para modificarla)
// destino: { tab, clave } — clave = cuenta (9 dígitos), grupo (3 dígitos) o nombre de la persona
function enlaceIr(txt, D, dst){
  if (!dst) return document.createTextNode(txt);
  const a = el("a","pto-ir-lk", txt); a.href = `#presupuesto-${D.p.id}/${dst.tab}${dst.clave ? "/" + encodeURIComponent(dst.clave) + (dst.nombre ? "/" + encodeURIComponent(dst.nombre) : "") : ""}`; a.target = "_blank";
  // Se abre con window.open para que la pestaña nueva pueda cerrarse sola y avisar a esta de que recargue
  a.addEventListener("click", e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); try { localStorage.setItem("pto.volver", location.hash); } catch {} window.open(a.href, "_blank"); });
  a.title = `Abrir «${D.p.nombre}» en una pestaña nueva, en esta partida, para modificarla`; return a;
}
// Destino a partir de la ruta de etiquetas del árbol de la cuenta analítica (letra › … › hoja)
function destinoPyg(L, labs){
  const tab = { A:"ventas", C:"variables", D:"variables", E:"variables", F:"estructura", G:"gastos", I:"otros", K:"otros" }[L]; if (!tab) return null;
  const ult = labs[labs.length - 1] || "", cod = /^(\d{3,})\s·/.exec(ult);
  if ((L === "G" || L === "K") && cod) return { tab, clave:cod[1], nombre:ult.split(" · ").slice(1).join(" · ").trim() || null };
  if (L === "F" && labs.length >= 3) return { tab, clave:ult };   // persona (sección › departamento › persona)
  if ("CDE".includes(L) && labs.length) return { tab, clave:ult };   // consumos, M.O.D, comisiones…: su bloque en Gastos variables
  return { tab };
}
// Al abrir con destino: lleva la vista a la fila de la partida y la resalta
// Barra de la pestaña abierta desde Comparar: «Ver todo el presupuesto» y «Cerrar y volver a la comparación»
function barraVolver(box, I){
  if (box.querySelector(".pto-solo")) return;
  const bar = el("div","pto-solo"), acc = el("div","acc");
  if (I.solo){ const b = el("button","btn small","Ver todo el presupuesto"); b.addEventListener("click", () => { I.solo = false; render(); }); acc.append(b); }
  const c = el("button","btn small primary","Cerrar y volver a la comparación");
  c.addEventListener("click", () => {
    if (window.opener && !window.opener.closed){ try { window.opener.postMessage("pto-recargar", location.origin); } catch {} window.close(); }
    // Si el navegador no deja cerrar la pestaña (p. ej. abierta con el botón central), se vuelve a la comparación aquí mismo
    setTimeout(() => { let v = null; try { v = localStorage.getItem("pto.volver"); } catch {} location.hash = v || "presupuestos"; }, 150);
  });
  acc.append(c);
  bar.append(el("span",null, I.solo && I.clave ? `Solo se muestra «${I.clave}», que has abierto desde Comparar.` : "Has abierto este presupuesto desde Comparar."), acc);
  const tabs = box.querySelector("nav.tabs"); if (tabs) tabs.after(bar); else box.prepend(bar);
}
// La comparación recarga sus datos cuando la pestaña de un presupuesto se cierra con «Cerrar y volver»
window.addEventListener("message", e => {
  if (e.origin !== location.origin || e.data !== "pto-recargar") return;
  const c = /^presupuestos-comparar\/([\d,]+)$/.exec(decodeURIComponent(location.hash.replace(/^#/, "")));
  if (!c) return; for (const x of c[1].split(",")) P.det.delete(+x); render(); toast("Comparación actualizada");
});
function irA(box){
  const I = P.ir; if (!I) return;
  barraVolver(box, I);
  let fila = null, bloque = false;
  if (I.clave){ const k = I.clave.trim();
    for (const tr of box.querySelectorAll("tbody tr")){ const t = [...tr.cells].map(td => td.textContent.replace(/^[▾▸]\s*/, "").trim());
      if (t.some(x => x === k || x.startsWith(k + " ") || x.startsWith(k + " ·") || x.startsWith(k + "\u00a0"))){ fila = tr; break; } } }
  if (!fila && I.clave){ const h = [...box.querySelectorAll("h3")].find(x => x.textContent.replace(/^[▾▸]\s*/, "").trim().startsWith(I.clave.trim())); if (h){ fila = h.closest(".card") || h; bloque = true; } }   // bloques con título (Gastos variables)
  if (!fila){ if (!I.hecho && I.clave) toast(I.tab === "estructura" ? `${I.clave} no está en este presupuesto: añádela con «＋ Añadir persona»` : `No encuentro «${I.clave}» en esta pestaña`); I.hecho = true; I.solo = false; return; }
  // Solo la partida pinchada (con la cabecera de su tabla); «Ver todo el presupuesto» lo quita
  if (I.solo){
    const tarjeta = fila.closest(".card");
    for (const c of box.querySelectorAll(".card")) if (c !== tarjeta && !c.contains(fila) && !c.classList.contains("pry-aviso")) c.style.display = "none";
    for (const x of box.querySelectorAll("p.hint, .pto-dbar")) if (!bloque && !(tarjeta && tarjeta.contains(x) && x.classList.contains("pto-dbar"))) x.style.display = "none";
    if (!bloque){
      const tb = fila.parentElement, quedan = new Set([fila]);
      // Grupo de 3 dígitos: también sus cuentas (hasta el grupo siguiente)
      if (/^\d{3}$/.test(I.clave.trim())) for (let r = fila.nextElementSibling; r && !/^[▾▸]?\s*\d{3} ·/.test((r.cells[0] || {}).textContent || ""); r = r.nextElementSibling) quedan.add(r);
      for (const r of tb.rows) if (!quedan.has(r)) r.style.display = "none";
      for (const h of box.querySelectorAll("h4")) if (!h.closest(".pto-dbar")) h.style.display = "none";
      for (const t of box.querySelectorAll("table")) if (!t.contains(fila)) { const w = t.closest(".tblwrap") || t; if (!w.contains(fila)) w.style.display = "none"; }
    }
  }
  if (I.hecho) return;
  I.hecho = true;
  fila.classList.add("pto-ir"); fila.scrollIntoView({ block:"center" });
  const i = fila.querySelector("input:not([disabled])"); if (i) i.focus({ preventScroll:true });
  setTimeout(() => fila.classList.remove("pto-ir"), 4000);
}

// Pestaña Importes: la cuenta de resultados analítica de cada uno, en anual, desplegable hasta la cuenta / persona
function cmpImportes(box, Ds){
  const n = Ds.length, raiz = new Map();
  // Árbol común: misma etiqueta en el mismo sitio = misma partida
  const mete = (mapa, nodo, i, ruta, labs) => { for (const h of nodo.hijos){ const k = ruta + "›" + h.lab; let x = mapa.get(h.lab); if (!x){ x = { lab:h.lab, key:k, labs:[...labs, h.lab], vals:Array(n).fill(0), hijos:new Map() }; mapa.set(h.lab, x); } x.vals[i] += sum(h.meses, v => v); mete(x.hijos, h, i, k, x.labs); } };
  const tot = {};
  Ds.forEach((D, i) => { const G = pygPresupuesto(D); for (const g of PYG_GRUPOS){ const L = g[0]; if (!raiz.has(L)) raiz.set(L, new Map()); if (G[L]){ (tot[L] = tot[L] || Array(n).fill(0))[i] = sum(G[L].meses, v => v); mete(raiz.get(L), G[L], i, L, []); } } });
  const cols = Array.from({ length:n }, (_, i) => calcColumna(g => (tot[g[0]] || [])[i] || 0));
  const ctl = el("div","ctrl"), acc = el("div","acc");
  const lc = el("label","chk"), cc = el("input"); cc.type = "checkbox"; cc.checked = !!P.cmpSoloDif; cc.addEventListener("change", () => { P.cmpSoloDif = cc.checked; render(); }); lc.append(cc, " Solo partidas con diferencias"); ctl.append(lc);
  const d1 = el("button","btn small","Desplegar todo"); d1.type = "button"; d1.addEventListener("click", () => { P.abC = new Map(); P.defC = 99; render(); });
  const d2 = el("button","btn small","Agrupar todo"); d2.type = "button"; d2.addEventListener("click", () => { P.abC = new Map(); P.defC = 0; render(); });
  acc.append(d1, d2); ctl.append(acc); box.append(ctl);
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pto-cmp"); w.append(t); box.append(w);
  const hr = el("tr"); hr.append(el("th",null,"Cuenta de resultados analítica (anual)"));
  Ds.forEach((D, i) => { hr.append(el("th","n pto-ci" + (i ? "" : " cie-acu"), nomPto(D))); if (i) hr.append(el("th","n pto-cd","Dif."), el("th","n pto-cp","%")); });
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const hayDif = v => v.some(x => Math.abs(x - v[0]) >= 0.5);
  const p1 = (x, signo) => (signo && x > 0 ? "+" : "") + x.toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 });   // siempre un decimal
  const celdas = (tr, v, pct, dst) => v.forEach((x, i) => { const tdv = el("td","n pto-ci" + (i ? "" : " cie-acu")); tdv.append(pct ? document.createTextNode(x == null ? "" : p1(Math.round(x * 1000) / 10) + " %") : enlaceIr(eur(x), Ds[i], dst)); tr.append(tdv);
    if (i){ const d = x != null && v[0] != null ? x - v[0] : null, ok = d != null && Math.abs(d) >= (pct ? 0.0005 : 0.5);
      tr.append(el("td","n pto-cd" + (ok ? (d > 0 ? " pto-up" : " pto-down") : ""), !ok ? "" : pct ? p1(Math.round(d * 1000) / 10, true) + " p.p." : (d > 0 ? "+" : "") + eur(d)), el("td","n pto-cp", pct || !ok || !v[0] ? "" : p1(Math.round((x - v[0]) / v[0] * 1000) / 10, true) + " %")); } });   // % de variación de la partida (en un gasto, + = sube el gasto)
  const abierto = (k, niv) => P.abC && P.abC.has(k) ? P.abC.get(k) : niv < (P.defC ?? 1);
  const baja = (mapa, niv) => { for (const x of mapa.values()){
    const dif = hayDif(x.vals); if (P.cmpSoloDif && !dif) continue;
    const hijos = x.hijos.size > 0, ab = hijos && abierto(x.key, niv);
    const tr = el("tr", (niv === 1 ? "cie-n2" : niv >= 3 ? "cie-lin" : "") + (dif ? " pto-difrow" : "")), td = el("td"); td.style.paddingLeft = (8 + 16 * niv + (hijos ? 0 : 24)) + "px";
    if (hijos){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab)); b.addEventListener("click", () => { P.abC = P.abC || new Map(); P.abC.set(x.key, !ab); render(); }); td.append(b); }
    td.append(document.createTextNode(x.lab)); tr.append(td); celdas(tr, x.vals, false, destinoPyg(x.key[0], x.labs)); tb.append(tr);
    if (ab) baja(x.hijos, niv + 1); } };
  for (const g of PYG_GRUPOS){ const L = g[0];
    for (const c of PYG_CALC.filter(c => c.antes === L)){ const tr = el("tr", c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,c.lab)); celdas(tr, cols.map(v => v[c.id]), c.pct); tb.append(tr); }
    const v = tot[L] || Array(n).fill(0), m = raiz.get(L), hijos = m && m.size > 0, ab = hijos && abierto(L, 0);
    const tr = el("tr","wk" + (hayDif(v) ? " pto-difrow" : "")), td = el("td"); td.style.paddingLeft = (8 + (hijos ? 0 : 24)) + "px";
    if (hijos){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.setAttribute("aria-expanded", String(ab)); b.addEventListener("click", () => { P.abC = P.abC || new Map(); P.abC.set(L, !ab); render(); }); td.append(b); }
    td.append(document.createTextNode(g)); if (!hijos) td.append(el("small","cie-nota","sin presupuesto")); tr.append(td); celdas(tr, v, false, hijos ? destinoPyg(L, []) : null); tb.append(tr);
    if (ab) baja(m, 1);
    for (const c of PYG_CALC.filter(c => c.tras === L)){ const tr = el("tr", c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,c.lab)); celdas(tr, cols.map(v => v[c.id]), c.pct); tb.append(tr); }
  }
  box.append(el("p","hint","Importes anuales con el signo de la cuenta de resultados (gastos en negativo). Dif. = este presupuesto menos el primero: en verde mejora el resultado, en rojo lo empeora. Pulsando una cifra se abre ese presupuesto en una pestaña nueva, en esa partida, para modificarla. % = cuánto varía la partida (en un gasto, +3 % = el gasto sube un 3 %). Las filas con diferencias van marcadas. Para ver qué dato escrito provoca cada diferencia, pestaña «Diferencias»."));
}

// Pestaña Diferencias: cada dato escrito en los presupuestos (parámetros, %, meses, personas, cuentas, detalle por proveedor…)
// que no es igual en todos. Sirve para detectar cambios hechos en uno y no en otro.
function difPresupuestos(Ds){
  const n = Ds.length, out = [];
  const igual = (a, b) => { const na = a == null || a === "", nb = b == null || b === ""; if (na || nb) return na && nb; if (typeof a === "number" || typeof b === "number") return Math.abs(+a - +b) < 1e-6; return String(a) === String(b); };
  const add = (sec, partida, campo, vals, tipo, efecto, calc, mejor) => { if (vals.every(v => igual(v, vals[0]))) return; out.push({ sec, partida, campo, vals, tipo, efecto, calc:!!calc, mejor:mejor ?? (sec === "Ventas" ? 1 : -1) }); };
  const addArr = (sec, partida, campo, arrs, tipo, efecto) => { for (let m = 0; m < 12; m++) add(sec, partida, `${campo} · ${MESC[m]}`, arrs.map(a => a ? a[m] : null), tipo, efecto); };
  // 1. Generales
  add("Generales", "Presupuesto", "% IPC gastos", Ds.map(D => D.p.ipc_pct), "pct");
  add("Generales", "Presupuesto", "% incremento salarial", Ds.map(D => D.p.incremento_pct), "pct");
  // 2. Ventas
  const V = Ds.map(D => (D.ventas && D.ventas.v) || {});
  add("Ventas", "Ventas brutas", "Importe anual", V.map(v => v.importe_anual), "eur", Ds.map(D => calcVentas(D.ventas).anual));
  add("Ventas", "Reparto mensual", "Modo", V.map(v => v.reparto === "dias" ? "Días laborables" : v.importe_anual != null ? "Estacionalidad" : null), "txt");
  addArr("Ventas", "Reparto mensual", "% estacionalidad escrito", V.map(v => v.estac_pct), "pct");
  addArr("Ventas", "Reparto mensual", "Días laborables", V.map(v => v.dias), "num");
  const ruta = (u, L) => { const by = new Map(L.map(x => [x.id, x])), p = []; let x = u; for (let k = 0; x && k < 10; k++){ p.unshift(x.nombre); x = x.padre_id != null ? by.get(x.padre_id) : null; } return p.join(" › "); };
  const uens = Ds.map(D => new Map(((D.ventas && D.ventas.uen) || []).map(u => [ruta(u, D.ventas.uen), u])));
  for (const k of [...new Set(uens.flatMap(m => [...m.keys()]))].sort()){ const us = uens.map(m => m.get(k));
    add("Ventas", "UEN " + k, "Existe", us.map(u => u ? "Sí" : "No"), "txt"); add("Ventas", "UEN " + k, "% de reparto", us.map(u => u ? u.pct : null), "pct"); }
  // 3. Gastos variables
  for (const [k, lab] of VARIABLES){
    add("Gastos variables", lab, "% sobre ventas", V.map(v => v[k + "_pct"]), "pct", Ds.map(D => calcVariable(D.ventas, k).anual));
    addArr("Gastos variables", lab, "% escrito en el mes", V.map(v => v[k + "_mes"]), "pct");
  }
  add("Gastos variables", VARIABLES.find(x => x[0] === "mod")[1], "Reparto mensual", V.map(v => v.mod_reparto === "fijo" ? "Fijo: anual / 12" : "Según las ventas del mes"), "txt");
  // 4. Personal de estructura (por persona: código de nómina o, si no tiene, el nombre)
  if (Ds.every(D => D.personas)){
    const kP = l => l.codigo ? "c:" + l.codigo : "n:" + normTxt(l.nombre);
    const mapas = Ds.map(D => new Map(D.personas.map(l => [kP(l), l])));
    const claves = [...new Set(mapas.flatMap(m => [...m.keys()]))];
    const nombre = k => { for (const m of mapas) if (m.has(k)) return m.get(k).nombre; return k; };
    for (const k of claves.sort((a, b) => nombre(a).localeCompare(nombre(b)))){
      const ls = mapas.map(m => m.get(k)), nom = nombre(k), sec = "Personal de estructura", ef = ls.map((l, i) => l ? calcPersona(l, Ds[i].p).anual : 0);
      add(sec, nom, "Está en el presupuesto", ls.map(l => l ? "Sí" : "No"), "txt", ef);
      if (ls.filter(Boolean).length < 2) continue;
      for (const [c, lab, tipo] of [["clasificacion","Clasificación","txt"],["departamento","Departamento","txt"],["ref_periodo","Nómina de referencia","txt"],["bruto_ref","Bruto mensual de referencia","eur"],["ss_ref","SS empresa de referencia","eur"],["tipo_ss_pct","% SS empresa","pct"],["ss_fija","SS fija","txt"],["incremento_pct","% incremento propio","pct"],["bruto_manual","Bruto mensual a mano","eur"],["meses","Meses","num"],["comentario","Comentario","txt"]])
        add(sec, nom, lab, ls.map(l => !l ? null : c === "ss_fija" ? (l.ss_fija ? "Sí" : "No") : l[c]), tipo, ef);
      addArr(sec, nom, "Importe del mes a mano", ls.map(l => l && l.importes_mes), "eur", ef);
      add(sec, nom, "Coste anual (resultado)", ls.map((l, i) => l ? Math.round(calcPersona(l, Ds[i].p).anual * 100) / 100 : null), "eur", ef, true);
    }
  } else add("Personal de estructura", "Total (sin permiso de Personas no se ve por persona)", "Coste anual", Ds.map(D => sum(D.totales || [], t => +t.coste_anual || 0)), "eur");
  // 5. Gastos de explotación (por cuenta y, dentro, por línea de detalle)
  const gm = Ds.map(D => new Map(D.gastos.map(g => [g.cuenta, g])));
  for (const cta of [...new Set(gm.flatMap(m => [...m.keys()]))].sort()){
    const RR = realDe(Ds[0]), nr = RR ? ((RR.c2.get(cta) || RR.c1.get(cta) || [])[0] || {}).cuenta_nombre : null;
    const gs = gm.map(m => m.get(cta)), g0 = gs.find(Boolean), dsc = (nr || g0.descripcion || "").trim(), part = cta + (dsc ? " · " + dsc : ""), sec = "Gastos de explotación";
    const imp = gs.map((g, i) => g ? calcGasto(g, Ds[i].p, Ds[i].detalle.get(g.id)).importe : 0);
    add(sec, part, "Está en el presupuesto", gs.map(g => g ? "Sí" : "No"), "txt", imp);
    if (gs.filter(Boolean).length < 2) continue;
    for (const [c, lab, tipo] of [["base_anual","Base anual","eur"],["base_tipo","Base: anual o mensual","txt"],["base_mes","Base mensual","eur"],["usar_detalle","Usa el detalle por proveedor","txt"],["pct","% propio (sobre el IPC)","pct"],["importe_manual","Importe a mano","eur"],["distrib","Distribución mensual","txt"],["comentario","Comentario","txt"]])
      add(sec, part, lab, gs.map(g => !g ? null : c === "usar_detalle" ? (g.usar_detalle ? "Sí" : "No") : g[c]), tipo, imp);
    addArr(sec, part, "% del mes (distribución)", gs.map(g => g && g.distrib === "personalizada" ? g.distrib_pct : null), "pct", imp);
    const dk = d => normTxt((d.proveedor || "") + "|" + (d.concepto || ""));
    const dm = gs.map((g, i) => new Map(g ? (Ds[i].detalle.get(g.id) || []).map(d => [dk(d), d]) : []));
    for (const k of [...new Set(dm.flatMap(m => [...m.keys()]))]){ const ds = dm.map(m => m.get(k)), d0 = ds.find(Boolean), nd = [d0.proveedor, d0.concepto].filter(Boolean).join(" · ") || "(sin nombre)";
      add(sec, part, `Detalle «${nd}»: importe anual`, ds.map(d => d ? d.importe_anual : null), "eur", imp); }
    add(sec, part, "Importe anual (resultado)", imp.map(v => Math.round(v * 100) / 100), "eur", imp, true);
  }
  // 6. Amortizaciones y extraordinarios
  add("Amortizaciones y extraordinarios", "I. Amortizaciones", "Importe anual", V.map(v => v.amort_anual), "eur", V.map(v => +v.amort_anual || 0));
  addArr("Amortizaciones y extraordinarios", "K. Otros a mano", "Importe", V.map(v => v.extra_mes), "eur");
  const em = Ds.map(D => (D.extra && D.extra.lineas) || new Map());
  for (const cta of [...new Set(em.flatMap(m => [...m.keys()]))].sort()){ const ls = em.map(m => m.get(cta)), l0 = ls.find(Boolean);
    add("Amortizaciones y extraordinarios", `K. ${cta}${l0.nombre ? " · " + l0.nombre : ""}`, "Importe anual", ls.map(l => l ? l.importe_anual : null), "eur", ls.map(l => l ? l.importe_anual : 0), false, signoK(cta)); }
  return out;
}
// Destino de una fila de Diferencias (pestaña del presupuesto y partida)
function destinoDif(x){
  const tab = { "Generales":"resumen", "Ventas":"ventas", "Gastos variables":"variables", "Personal de estructura":"estructura", "Gastos de explotación":"gastos", "Amortizaciones y extraordinarios":"otros" }[x.sec];
  if (!tab) return null;
  const cod = /^(?:K\.\s*)?(\d{6,})(?:\s·\s(.*))?/.exec(x.partida);
  if (cod) return { tab, clave:cod[1], nombre:(cod[2] || "").trim() || null };
  if ((tab === "estructura" && !/^Total/.test(x.partida)) || tab === "variables") return { tab, clave:x.partida };
  return { tab };
}
function cmpDiferencias(box, Ds){
  const L = difPresupuestos(Ds).filter(x => P.difCalc || !x.calc), q = normTxt(P.cmpQ || "").trim();
  const F = q ? L.filter(x => normTxt(x.sec + " " + x.partida + " " + x.campo).includes(q)) : L;
  const ctl = el("div","ctrl"), f = el("div","fld"), inp = el("input"); inp.type = "search"; inp.placeholder = "Buscar partida, persona, cuenta…"; inp.value = P.cmpQ || ""; inp.dataset.k = "cmpq";
  inp.addEventListener("input", () => { P.cmpQ = inp.value; render(); }); f.append(el("span",null,"Buscar"), inp); ctl.append(f);
  const lc = el("label","chk"), cc = el("input"); cc.type = "checkbox"; cc.checked = !!P.difCalc; cc.addEventListener("change", () => { P.difCalc = cc.checked; render(); });
  lc.append(cc, " Incluir importes calculados"); lc.title = "Además de lo escrito, los importes que salen del cálculo (p. ej. todas las cuentas cambian si cambia el % IPC)"; ctl.append(lc);
  const acc = el("div","acc"), d1 = el("button","btn small","Desplegar todo"), d2 = el("button","btn small","Agrupar todo");
  d1.addEventListener("click", () => { P.difPleg = new Set(); render(); }); d2.addEventListener("click", () => { P.difPleg = new Set(L.map(x => x.sec)); render(); }); acc.append(d1, d2); ctl.append(acc); box.append(ctl);
  if (!L.length){ box.append(el("div","card empty","No hay diferencias: todo lo escrito es igual en los presupuestos elegidos.")); return; }
  const secs = [...new Set(L.map(x => x.sec))];
  const res = el("div","pto-difres"); for (const s of secs){ const c = L.filter(x => x.sec === s).length; const b = el("span","tag neutral", `${s}: ${c}`); res.append(b); } box.append(res);
  P.difPleg = P.difPleg || new Set();
  const w = el("div","tblwrap"), t = el("table","tbl pto-cmp pto-dif"); w.append(t); box.append(w);
  const hr = el("tr"); hr.append(el("th",null,"Partida"), el("th",null,"Dato")); Ds.forEach((D, i) => { hr.append(el("th","n pto-ci", nomPto(D))); if (i) hr.append(el("th","n pto-cd","Efecto en el importe")); }); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  const fmt = (v, tipo) => v == null || v === "" ? "—" : tipo === "eur" ? eur(+v, 2) : tipo === "pct" ? pctf(+v) : tipo === "num" ? String(+v) : String(v);
  for (const s of secs){
    const X = F.filter(x => x.sec === s); if (!X.length) continue;
    const pleg = P.difPleg.has(s) && !q, tr0 = el("tr","wk"), td0 = el("td"); td0.colSpan = 2 + Ds.length * 2 - 1;
    const b = el("button","pto-tog", pleg ? "▸" : "▾"); b.type = "button"; b.setAttribute("aria-expanded", String(!pleg)); b.addEventListener("click", () => { if (pleg) P.difPleg.delete(s); else P.difPleg.add(s); render(); });
    td0.append(b, document.createTextNode(`${s} · ${X.length} diferencia${X.length === 1 ? "" : "s"}`)); tr0.append(td0); tb.append(tr0);
    if (pleg) continue;
    let ant = null;
    for (const x of X){
      const prevPart = ant, tr = el("tr", x.calc ? "pto-difcalc" : null); tr.append(el("td","pto-desc2", x.partida === ant ? "" : x.partida), el("td",null,x.campo)); ant = x.partida;
      const dst = destinoDif(x);
      x.vals.forEach((v, i) => { const td = el("td","n pto-ci" + (i && !(v == null && x.vals[0] == null) && String(fmt(v, x.tipo)) !== String(fmt(x.vals[0], x.tipo)) ? " pto-difv" : "")); td.append(enlaceIr(fmt(v, x.tipo), Ds[i], dst)); tr.append(td);
        if (i){ const e = x.efecto && (x.partida !== prevPart || x.calc) ? x.efecto[i] - x.efecto[0] : null; tr.append(el("td","n pto-cd" + (e != null && Math.abs(e) >= 0.5 ? ((x.mejor > 0 ? e < 0 : e > 0) ? " pto-mas" : " pto-menos") : ""), e != null && Math.abs(e) >= 0.5 ? (e > 0 ? "+" : "") + eur(e) : "")); } });
      tb.append(tr);
    }
  }
  box.append(el("p","hint","Pulsando una cifra se abre ese presupuesto en una pestaña nueva, en esa partida, para modificarla. Cada fila es un dato escrito que no es igual en todos los presupuestos (comparado con el primero; en amarillo, lo que cambia). «—» = no está o está vacío (se usa el valor por defecto: el % del presupuesto, el calculado…). Personas: se emparejan por código de nómina o, si no lo tienen, por nombre; cuentas de gasto, por número de cuenta; el detalle, por proveedor y concepto. Por defecto solo salen datos escritos; con «Incluir importes calculados» salen también los resultados (coste de cada persona, importe de cada cuenta), útil cuando cambia algo general como el % IPC. «Efecto en el importe» (en la primera fila de cada partida): cuánto cambia el importe anual de esa partida respecto al primero (en ventas, más ventas; en gastos, más gasto); en rojo lo que empeora el resultado y en verde lo que lo mejora."));
}
