// APP B10 · Finanzas › Cierres internos › Rolling forecast
// Cuenta de resultados analítica del año con el REAL de Cierres hasta el mes elegido (por defecto, el último cerrado) y una
// PREVISIÓN para los meses que faltan. Dos modos:
//  · Sobre presupuesto: cada grupo (A…L) sigue el presupuesto elegido mes a mes.
//  · Con datos actuales: cada grupo se proyecta con una variable sugerida a partir del real del año (ventas: las del
//    presupuesto; consumos y coste de ventas: % s/ ventas; personal, otros gastos, otros ingresos y financieros: media
//    mensual; amortización: la del último mes; extraordinarios: 0; impuesto: % s/ resultado antes de impuestos).
// En los dos modos cada grupo se puede cambiar con un valor para todos los meses previstos (% s/ presupuesto o la variable)
// o mes a mes, y manda lo último que se pone: un valor nuevo para todos los meses borra los meses escritos a mano.
// Datos: real = v_cierre_saldos (como el resto de Cierres); presupuesto = Presupuestos (misma cuenta de resultados que su
// Resumen); lo que se cambia se guarda en finanzas.cierre_rf (migración 88).
import { sb, render } from "../app.js";
import { el, toast } from "../util.js";
import { calcColumna, PYG_GRUPOS, suma, MESES, MESES_L } from "./cierres_calc.js";
import { pygDePresupuesto, listaPresupuestos } from "./presupuestos.js";
import { cuadroConIntereses } from "./financiacion.js";
import { tabBalanceRF, motorRF, olvidarBase } from "./pto_balance.js";

const R = { ver:(() => { try { return localStorage.getItem("rfVer") || "pyg"; } catch(e){ return "pyg"; } })(), snap:new Map(), hipOculta:(() => { try { return !!localStorage.getItem("rfHipOculta"); } catch(e){ return false; } })(), abH:new Set(), fin:null, modo:"ppto", sel:new Map(), lista:null, listaErr:null, listaCargando:false, ppto:new Map(), dat:new Map(), datCargado:new Set(), datCargando:new Set(), datErr:false };
const fz = () => sb.schema("finanzas");
const LET = PYG_GRUPOS.map(g => g[0]), GN = L => PYG_GRUPOS.find(g => g[0] === L);
const ING = new Set(["A","B","H"]), CONSIGNO = new Set(["J","K"]);
// Signo de lo que se escribe: ingresos en positivo; gastos en positivo (se restan); financieros y extraordinarios con su signo
const sgn = L => ING.has(L) || CONSIGNO.has(L) ? 1 : -1;
const SIN_DESGLOSE = { ppto:"Previsión del presupuesto (sin desglose por cuenta)", real:"Previsión sin desglose por cuenta" };
const z13 = () => Array(13).fill(0);

function parseNum(t){
  t = String(t ?? "").replace(/[€%\s]/g, ""); if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t); return isFinite(n) ? n : NaN;
}
const pct1 = v => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";

// ---------- Carga: presupuestos del año, su cuenta de resultados y los cambios guardados ----------
async function cargarLista(){
  if (R.listaCargando) return; R.listaCargando = true;
  try { R.lista = await listaPresupuestos(); R.listaErr = null; }
  catch(e){ console.warn("Rolling forecast: no se pueden leer los presupuestos", e); R.lista = []; R.listaErr = e; }
  finally { R.listaCargando = false; render(); }
}
async function cargarPpto(id){
  R.ppto.set(id, "cargando");
  try { const r = await pygDePresupuesto(id, { sinFin:false }); R.ppto.set(id, r ? { G:r.G, p:r.p } : { error:true }); }
  catch(e){ console.error(e); R.ppto.set(id, { error:true }); }
  finally { render(); }
}
async function cargarDat(Y){
  if (R.datCargando.has(Y)) return; R.datCargando.add(Y);
  try {
    const { data, error } = await fz().from("cierre_rf").select("anio,modo,presupuesto_id,datos").eq("anio", Y); if (error) throw error;
    for (const r of data) R.dat.set(`${r.anio}|${r.modo}|${r.presupuesto_id || 0}`, r.datos || {});
    R.datErr = false;
  } catch(e){ console.warn("Rolling forecast: sin la tabla cierre_rf (¿migración 88?)", e); R.datErr = true; }
  finally { R.datCargado.add(Y); R.datCargando.delete(Y); render(); }
}
// Préstamos y leasing de Financiación con sus cuadros (intereses y capital de cada mes)
async function cargarFin(){
  R.fin = "cargando";
  try {
    const ops = await fz().from("fin_operaciones").select("*"); if (ops.error) throw ops.error;
    const cu = []; for (let i = 0; ; i += 1000){ const { data, error } = await fz().from("fin_cuadros").select("*").order("operacion_id").order("version").order("fecha").range(i, i + 999); if (error) throw error; cu.push(...data); if (data.length < 1000) break; }
    R.fin = { ops:ops.data, cuadros:cu.map(f => ({ ...f, capital:+f.capital, interes:f.interes == null ? null : +f.interes, pendiente:f.pendiente == null ? null : +f.pendiente })) };
  } catch(e){ console.warn("Rolling forecast: sin los cuadros de Financiación", e); R.fin = { error:true, ops:[], cuadros:[] }; }
  finally { render(); }
}
// Intereses y capital de los préstamos por mes del año Y (operaciones que están como deuda en contabilidad)
function prestamosMes(Y){
  const int = z13(), cap = z13(), F = R.fin && R.fin.ops ? R.fin : { ops:[], cuadros:[] };
  for (const op of F.ops){
    if (op.en_balance === false) continue;
    const filas = F.cuadros.filter(f => f.operacion_id === op.id); if (!filas.length) continue;
    for (const f of cuadroConIntereses(op, filas).filas){ if (+f.fecha.slice(0, 4) !== Y) continue; const m = +f.fecha.slice(5, 7); int[m] += f.int || 0; cap[m] += +f.capital || 0; }
  }
  return { int, cap };
}
// Financieros (J) con datos actuales: intereses de los préstamos según sus cuadros + un % mensual sobre la deuda de
// CIRCULANTE por el resto (pólizas, descuento, confirming, comisiones…), sacado de los últimos 3 meses cerrados para recoger
// los cambios recientes de tipos y condiciones; lo demás del grupo J (ingresos financieros, diferencias de cambio) con su
// media de esos 3 meses. Circulante = cuentas con «Tipo Deuda» Circulante, sin las cuentas de los préstamos y leasing de
// Financiación (p. ej. su parte a corto plazo) ni las de arrendamiento financiero (la financiación de impuestos sí es circulante). Deuda de circulante prevista = la del último cierre.
function finSugerido(ctx, Y, H, P){
  const B = ctx.bal(Y), g = GN("J"), n = Math.min(3, H), d0 = H - n + 1;
  const dePrest = new Set(((R.fin && R.fin.ops) || []).flatMap(o => o.cuentas || []));
  const esCirc = c => { const k = ctx.cta(Y, c); return (k.deuda1 || "").trim() === "Circulante" && !dePrest.has(c) && !/arrendamiento financiero/i.test(k.n4 || ""); };
  const deuda = z13(); let nCtas = 0; if (B) for (const [c, acu] of B.acu) if (esCirc(c)){ nCtas++; for (let i = 0; i <= 12; i++) deuda[i] -= acu[i] || 0; }
  const ctas = [...P.cta].filter(([, x]) => x.g1 === g).map(([c]) => c), gfC = ctas.filter(c => /^66/.test(c) && !/^668/.test(c) && !/^662[012]/.test(c));   // sin diferencias de cambio ni intereses de deudas con grupo, asociadas y vinculadas (van con su media, como los ingresos financieros)
  const gf = z13(), jr = P.m.get("G|" + g) || z13();
  for (let i = 1; i <= H; i++) gf[i] = -gfC.reduce((t, c) => t + ((P.m.get("C|" + c) || [])[i] || 0), 0);   // gasto en positivo
  const { int, cap } = prestamosMes(Y);
  let GF = 0, IP = 0, RJ = 0, Dm = 0;
  for (let i = d0; i <= H; i++){ GF += gf[i]; IP += int[i]; RJ += jr[i] + gf[i]; Dm += (deuda[i - 1] + deuda[i]) / 2; }
  Dm /= n;
  const r = Dm > 0 ? Math.max(0, (GF - IP) / n / Dm) : 0, resto = RJ / n;
  const dprev = z13(); dprev[H] = deuda[H]; for (let m = H + 1; m <= 12; m++) dprev[m] = deuda[H];
  const periodo = n === 1 ? MESES_L[H - 1] : `${MESES[d0 - 1]}-${MESES[H - 1]}`;
  return { tipo:"fin", r, int, cap, deuda, dprev, gf, resto, d0, n, GF, IP, Dm, periodo, nCtas, nExcl:[...dePrest].length, sinCuadros: !R.fin || R.fin.error || !R.fin.ops.length,
    txt:`Préstamos + % s/ circulante (${periodo})`, largo:`Intereses de los préstamos (cuadros de Financiación) + % mensual sobre la deuda de circulante (${periodo})`, corto:`${pct2(r * 100)}/mes s/ circulante` };
}
const pct2 = v => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:2, maximumFractionDigits:3 }) + " %";
// Financieros previstos de un mes con el % mensual r
const finMes = (T, m, r) => -(T.int[m] || 0) - r * (T.dprev[m - 1] + T.dprev[m]) / 2 + T.resto;
async function guardar(Y, id, d){
  const k = `${Y}|${R.modo}|${id || 0}`; R.dat.set(k, d); render();
  try {
    const { error } = await fz().from("cierre_rf").upsert({ anio:Y, modo:R.modo, presupuesto_id:id || 0, datos:d, actualizado_en:new Date().toISOString() }, { onConflict:"anio,modo,presupuesto_id" });
    if (error) throw error; R.datErr = false;
  } catch(e){ console.error(e); R.datErr = true; toast("No se ha guardado (¿está ejecutada la migración 88?). El cambio se mantiene hasta recargar."); render(); }
}

// ---------- Cálculo ----------
// Presupuesto por letra: 12 meses (índice 1..12) y, en otros gastos y extraordinarios, las cuentas con su importe
function datosPpto(G){
  const out = {};
  for (const L of LET){
    const n = G && G[L]; if (!n) continue;
    const m = z13(); n.meses.forEach((v, i) => m[i + 1] = v || 0);
    const ctas = new Map();
    const hojas = x => x.hijos && x.hijos.length ? x.hijos.forEach(hojas) : (() => { const c = /^(\d{6,12})\s·/.exec(x.lab || ""); if (c){ const a = ctas.get(c[1]) || z13(); x.meses.forEach((v, i) => a[i + 1] += v || 0); ctas.set(c[1], a); } })();
    if (L === "G" || L === "K") hojas(n);
    out[L] = { m, ctas };
  }
  return out;
}
// Sugerencias del modo «con datos actuales» a partir del real (meses 1..H)
function sugerencias(P, H, B, fin){
  const real = L => P.m.get("G|" + GN(L)) || z13(), ytd = L => suma(real(L), 1, H);
  const A = ytd("A"), v = calcColumna(g => suma(P.m.get("G|" + g), 1, H)), S = {};
  for (const L of LET){
    const y = ytd(L), media = y / H;
    if (L === "A") S.A = B.A ? { tipo:"ppto", txt:"Presupuesto del mes", corto:"Presupuesto" } : { tipo:"mes", v:media, txt:"Media mensual (sin presupuesto)", largo:"Media mensual del real del año (no hay presupuesto)", corto:`${eurS(media)} €/mes` };
    else if (L === "C" || L === "E") S[L] = { tipo:"pctA", r: A ? y / A : 0, txt:"% s/ ventas del real", largo:"% sobre las ventas del real del año" };
    else if (L === "I") S[L] = { tipo:"mes", v: real(L)[H] || 0, txt:`Último mes (${MESES[H - 1]})`, largo:`La del último mes (${MESES_L[H - 1]})` };
    else if (L === "K") S[L] = { tipo:"mes", v:0, txt:"0 si no se escribe", largo:"0 salvo que se escriba" };
    else if (L === "J" && fin) S[L] = fin;
    else if (L === "L") S[L] = { tipo:"pctBAI", r: v.BAI > 0 ? y / v.BAI : 0, txt: v.BAI <= 0 ? "0: resultado a. i. negativo" : Math.abs(y) < 0.5 ? "0: sin impuesto en el real" : "% s/ resultado a. i. del real",
      largo: v.BAI <= 0 ? "0: el resultado antes de impuestos del real es negativo" : Math.abs(y) < 0.5 ? "0: no hay impuesto contabilizado en el real del año (escribe el % si quieres preverlo)" : "% sobre el resultado antes de impuestos del real del año" };
    else S[L] = { tipo:"mes", v:media, txt:"Media mensual del real", largo: L === "D" || L === "F" ? "Coste mensual medio del real del año" : "Media mensual del real del año" };
    if (S[L].tipo === "pctA") S[L].corto = `${pct1(Math.abs(S[L].r) * 100)} de las ventas`;
    if (S[L].tipo === "pctBAI") S[L].corto = `${pct1(Math.abs(S[L].r) * 100)} del result. a. i.`;
    if (S[L].tipo === "mes" && !S[L].corto) S[L].corto = `${eurS(S[L].v * sgn(L))} €/mes`;
  }
  return S;
}
const eurS = v => { const r = Math.round(v || 0); return (r < 0 ? "-" : "") + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
// Tipo de cada grupo en el modo actual
const tipoDe = (L, S) => R.modo === "ppto" ? { tipo:"ppto", txt:"Presupuesto del mes", corto:"Presupuesto" } : S[L];
// ---------- Motor: previsión por grupo y por cuenta ----------
// Cuentas de cada grupo: las del real del año y, en el modo presupuesto, las del presupuesto (con su subgrupo)
function cuentasGrupo(ctx, Y, P, B, L){
  const g = GN(L), out = new Map();
  for (const [c, x] of P.cta) if (x.g1 === g) out.set(c, x.g2 || "(sin subgrupo)");
  if (R.modo === "ppto" && B[L]) for (const c of B[L].ctas.keys()){ const x = ctx.cta(Y, c); if (x.g1 === g && !out.has(c)) out.set(c, x.g2 || "(sin subgrupo)"); }
  return out;
}
// Para cada mes previsto: objetivo del grupo (su regla, el valor para todos los meses o el mes escrito a mano) repartido
// entre sus cuentas según la base de cada una (con datos actuales, la misma regla aplicada al real de la cuenta; sobre
// presupuesto, las cuentas del presupuesto y el resto con el peso de cada cuenta en el real). Una cuenta escrita a mano
// (valor para todos los meses o un mes) manda sobre el reparto. Lo que no se puede repartir va a «sin desglose».
// Devuelve F (grupo), Fc (cuenta), PS (sin desglose), CT (cuentas por grupo) y SC (sugerencia por cuenta).
function motor(ctx, Y, H, P, B, S, d){
  const F = {}, Fc = new Map(), PS = {}, CT = {}, SC = new Map();
  const real = c => P.m.get("C|" + c) || z13(), ytd = c => suma(real(c), 1, H);
  const gd = L => (d.g || {})[L] || {}, cd = c => (d.c || {})[c] || {};
  const Aytd = suma(P.m.get("G|" + GN("A")), 1, H), vR = calcColumna(g => suma(P.m.get("G|" + g), 1, H));
  for (const L of LET){ F[L] = z13(); PS[L] = z13(); CT[L] = cuentasGrupo(ctx, Y, P, B, L); for (const c of CT[L].keys()) Fc.set(c, z13()); }
  for (const L of LET){
    const T = tipoDe(L, S), ctas = [...CT[L].keys()], W = ctas.reduce((t, c) => t + ytd(c), 0);
    for (const c of ctas){
      const y = ytd(c); let sc;
      if (R.modo === "ppto") sc = { tipo:"ppto", pres:!!(B[L] && B[L].ctas.has(c)) };
      else if (T.tipo === "mes") sc = { tipo:"mes", v: L === "I" ? real(c)[H] : L === "K" ? 0 : y / H };
      else if (T.tipo === "pctA") sc = { tipo:"pctA", r: Aytd ? y / Aytd : 0 };
      else if (T.tipo === "pctBAI") sc = { tipo:"pctBAI", r: vR.BAI > 0 ? y / vR.BAI : 0 };
      else sc = { tipo:T.tipo, w: Math.abs(W) >= 0.5 ? y / W : 0 };   // ventas del presupuesto y financieros: reparto con el peso del real
      SC.set(c, sc);
    }
  }
  const regla = (L, T, p, m, BAIm) => {
    if (T.tipo === "ppto"){ const bp = B[L] ? B[L].m[m] : 0; return p != null ? bp * (1 + p / 100) : bp; }
    if (T.tipo === "pctA") return (p != null ? sgn(L) * p / 100 : T.r) * F.A[m];
    if (T.tipo === "mes") return p != null ? p * sgn(L) : T.v;
    if (T.tipo === "fin") return finMes(T, m, p != null ? p / 100 : T.r);
    if (T.tipo === "pctBAI") return (p != null ? sgn(L) * p / 100 : T.r) * BAIm;
    return 0;
  };
  for (let m = H + 1; m <= 12; m++){
    for (const L of LET){
      const T = tipoDe(L, S), x = gd(L), ctas = [...CT[L].keys()];
      const BAIm = L === "L" ? calcColumna(gr => gr[0] === "L" ? 0 : F[gr[0]][m]).BAI : 0;
      const tgt = x.m && x.m[m] != null ? x.m[m] * sgn(L) : regla(L, T, x.p, m, BAIm), sug = regla(L, T, null, m, BAIm);
      // Base de cada cuenta
      const base = new Map(); let pb = 0;
      if (R.modo === "ppto"){
        const bc = B[L] ? B[L].ctas : new Map(); let rem = B[L] ? B[L].m[m] : 0;
        for (const c of ctas) if (bc.has(c)){ base.set(c, bc.get(c)[m]); rem -= bc.get(c)[m]; }
        const otras = ctas.filter(c => !bc.has(c)), W = otras.reduce((t, c) => t + ytd(c), 0);
        if (Math.abs(rem) >= 0.005){ if (Math.abs(W) >= 0.5) for (const c of otras) base.set(c, rem * ytd(c) / W); else pb = rem; }
      } else {
        let hayPeso = false;
        for (const c of ctas){ const sc = SC.get(c); const v = sc.tipo === "mes" ? sc.v : sc.tipo === "pctA" ? sc.r * F.A[m] : sc.tipo === "pctBAI" ? sc.r * BAIm : sc.w * sug; if (sc.w) hayPeso = true; base.set(c, v); }
        if ((T.tipo === "ppto" || T.tipo === "fin") && !hayPeso) pb = sug;
      }
      const sb = [...base.values()].reduce((a, b) => a + b, 0) + pb, k = Math.abs(sb) >= 0.5 ? tgt / sb : null;
      let tot = 0;
      for (const c of ctas){
        const y = cd(c), sc = SC.get(c), b = base.get(c) || 0; let v;
        if (y.m && y.m[m] != null) v = y.m[m] * sgn(L);
        else if (y.p != null) v = sc.tipo === "mes" ? y.p * sgn(L) : sc.tipo === "pctA" ? sgn(L) * y.p / 100 * F.A[m] : sc.tipo === "pctBAI" ? sgn(L) * y.p / 100 * BAIm : b * (1 + y.p / 100);
        else v = k != null ? b * k : 0;
        Fc.get(c)[m] = v; tot += v;
      }
      PS[L][m] = k != null ? pb * k : tgt;
      F[L][m] = tot + PS[L][m];
    }
  }
  return { F, Fc, PS, CT, SC };
}
// Cuenta de resultados combinada (real hasta H, previsión después) con el mismo formato que pygAnio: { m, cta }
function combinada(Y, H, P, M){
  const m = new Map(), cta = new Map(P.cta);
  const add = (k, i, v) => { let a = m.get(k); if (!a){ a = z13(); m.set(k, a); } a[i] += v; };
  for (const [k, a] of P.m) for (let i = 1; i <= H; i++) if (a[i]) add(k, i, a[i]);
  for (const L of LET){
    const g = GN(L);
    for (const [c, g2] of M.CT[L]){
      if (!cta.has(c)) cta.set(c, { g1:g, g2 });
      const a = M.Fc.get(c); for (let i = H + 1; i <= 12; i++) if (a[i]){ add("C|" + c, i, a[i]); add(`S|${g}|${cta.get(c).g2}`, i, a[i]); add("G|" + g, i, a[i]); }
    }
    for (let i = H + 1; i <= 12; i++) if (Math.abs(M.PS[L][i]) >= 0.005){ add(`S|${g}|${SIN_DESGLOSE[R.modo]}`, i, M.PS[L][i]); add("G|" + g, i, M.PS[L][i]); }
  }
  return { m, cta };
}

// ---------- Pantalla ----------
export function tabRF(box, Y, H, ctx){
  const { C, pyg, D, carga, fld, seg, kpi, deltaTxt, eur, pctf, varf, mesTxt, puedeEd, filasPyg, tablaArbol, botonesPlegar } = ctx;
  if (!R.lista && !R.listaErr){ cargarLista(); box.append(el("div","card empty","Cargando los presupuestos…")); return; }
  if (!R.datCargado.has(Y)){ cargarDat(Y); box.append(el("div","card empty","Cargando el rolling forecast…")); return; }
  if (R.modo === "real" && (!R.fin || R.fin === "cargando")){ if (!R.fin) cargarFin(); box.append(el("div","card empty","Cargando los préstamos de Financiación…")); return; }
  const ptos = (R.lista || []).filter(p => p.anio === Y);
  if (!R.sel.has(Y)){ const o = ptos.find(p => p.oficial) || ptos.find(p => p.es_base) || ptos[0]; R.sel.set(Y, o ? o.id : 0); }
  const id = R.sel.get(Y) || 0;
  if (id && !R.ppto.has(id)) cargarPpto(id);
  const pp = id ? R.ppto.get(id) : null;
  if (pp === "cargando"){ box.append(el("div","card empty","Cargando el presupuesto…")); return; }
  const B = pp && pp.G ? datosPpto(pp.G) : {};
  const P = pyg(Y), Yp = D(Y - 1) && carga(Y - 1) ? Y - 1 : null, Pp = Yp ? pyg(Yp) : null;
  const ed = puedeEd() && H < 12, k = `${Y}|${R.modo}|${id}`, d = R.dat.get(k) || {};

  // Controles
  const ctl = el("div","ctrl cie-sub");
  const desp = (k, opts, val, on, title) => { const x = el("select"); x.dataset.k = k; if (title) x.title = title; for (const [v, t] of opts) x.append(new Option(t, v)); x.value = val; x.addEventListener("change", () => on(x.value)); return x; };
  ctl.append(fld("Previsión", desp("rf-modo", [["ppto","Sobre presupuesto"],["real","Con datos actuales"]], R.modo, v => { R.modo = v; render(); }, "Sobre presupuesto: los meses que faltan siguen el presupuesto. Con datos actuales: se proyectan con variables sugeridas a partir del real del año")));
  const sp = el("select"); sp.dataset.k = "rf-ppto";
  if (!ptos.length) sp.append(new Option(R.listaErr ? "Sin acceso a Presupuestos" : `No hay presupuestos de ${Y}`, 0));
  for (const p of ptos) sp.append(new Option(`${p.nombre}${p.oficial ? " (oficial)" : p.es_base ? " (base del año)" : ""}`, p.id));
  sp.value = id; sp.disabled = !ptos.length; sp.addEventListener("change", () => { R.sel.set(Y, +sp.value); render(); });
  ctl.append(fld("Presupuesto", sp));
  const fi = fld("Venta del inmueble", seg([[true,"Incluida"],[false,"Excluida"]], C.inm, v => { C.inm = v; render(); })); fi.classList.add("cie-inm"); fi.classList.toggle("off", !C.inm); ctl.append(fi);
  ctl.prepend(fld("Ver", desp("rf-ver", [["pyg","Cuenta de resultados"],["bal","Balance y tesorería"]], R.ver, v => { R.ver = v; try { localStorage.setItem("rfVer", v); } catch(e){} render(); })));
  const acc = el("div","acc"); const defNiv = R.ver === "pyg" ? botonesPlegar(acc, "rf", 0) : 0; ctl.append(acc); box.append(ctl);

  if (H >= 12){ box.append(el("div","card empty", `El año ${Y} está cerrado hasta diciembre: no queda ningún mes por prever. Elige un mes anterior en «Hasta el mes de» para ver la previsión desde ese mes.`)); }
  if (pp && pp.error) box.append(el("p","cie-aviso","No se ha podido leer el presupuesto elegido."));
  if (R.modo === "ppto" && !id) box.append(el("p","cie-aviso", R.listaErr ? "No tienes acceso a Presupuestos: sin presupuesto, los meses previstos quedan a 0 salvo lo que se escriba a mano. Usa «Con datos actuales»." : `No hay ningún presupuesto de ${Y}: los meses previstos quedan a 0 salvo lo que se escriba a mano. Usa «Con datos actuales» o crea el presupuesto.`));
  if (R.datErr) box.append(el("p","cie-aviso","No se puede guardar el rolling forecast: falta ejecutar la migración 88 (tabla finanzas.cierre_rf). Lo que cambies se verá hasta recargar."));

  const S = sugerencias(P, H, B, R.modo === "real" && H < 12 ? finSugerido(ctx, Y, H, P) : null), M = motor(ctx, Y, H, P, B, S, d), F = M.F, X = combinada(Y, H, P, M);
  if (R.modo === "real" && S.J && S.J.sinCuadros) box.append(el("p","cie-aviso","Financieros: no se han encontrado préstamos en Financiación; los financieros previstos salen solo del % sobre la deuda."));
  // Cuenta de resultados del rolling forecast por meses (0..11) para el balance; su balance previsto a 31/12 se guarda para
  // que Presupuestos y Proyecciones lo puedan usar como apertura (eligiendo el rolling forecast)
  const pygRF = {}; for (const L of LET){ const a = X.m.get("G|" + GN(L)) || z13(); pygRF[L] = Array.from({ length:12 }, (_, i) => a[i + 1] || 0); }
  const guardarHip = patch => guardar(Y, id, { ...d, bal:{ ...(d.bal || {}), ...patch } });
  // «Guardar cambios»: fija el balance previsto a 31/12 que usan Presupuestos y Proyecciones (no se guarda solo)
  if (H < 12){
    const MB = motorRF(Y, H, pygRF, d.bal || {}), sal = MB ? saldos31(MB) : null, c31 = d.cierre31;
    const igual = !!(c31 && sal && JSON.stringify(c31.saldos) === JSON.stringify(sal) && c31.H === MB.i0 && JSON.stringify(c31.pyg) === JSON.stringify(pygRF));   // pyg: Presupuestos cuenta hacia atrás los días de cobro y pago con sus meses previstos
    const fecha = c31 && c31.calculado ? new Date(c31.calculado).toLocaleString("es-ES", { day:"2-digit", month:"2-digit", year:"2-digit", hour:"2-digit", minute:"2-digit" }) : null;
    const fg = el("div","fld cie-rfsave"), b = el("button","btn", R.guardando31 ? "Guardando…" : igual ? "Guardado ✓" : "Guardar cambios"); b.type = "button";
    b.classList.toggle("pend", !igual); b.disabled = !ed || !sal || igual || !!R.guardando31;
    b.title = !ed ? "Necesitas permiso de edición en Cierres" : "Fija este rolling forecast (su balance previsto a 31/12) para que Presupuestos y Proyecciones lo usen como balance de partida";
    b.addEventListener("click", async () => {
      const p = ptos.find(x => x.id === id); R.guardando31 = true; render();
      try { await guardar(Y, id, { ...d, cierre31:{ H:MB.i0, modo:R.modo, presupuesto: p ? p.nombre : null, saldos:sal, pyg:pygRF, calculado:new Date().toISOString() } }); olvidarBase(Y); }   // olvidarBase: Presupuestos y Proyecciones vuelven a leer los rolling forecast guardados
      finally { R.guardando31 = false; render(); }
      if (!R.datErr) toast("Rolling forecast guardado: Presupuestos y Proyecciones ya lo pueden usar como balance de partida.");
    });
    fg.append(el("span", null, !c31 ? "Sin guardar para Presupuestos" : igual ? `Guardado el ${fecha}` : c31.H !== MB.i0 ? `Guardado con real hasta ${MESES_L[(c31.H || 1) - 1]}: hay cierres nuevos` : `Cambios sin guardar (guardado el ${fecha})`), b);
    ctl.insertBefore(fg, acc);
  }
  if (R.ver === "bal"){
    if (H >= 12) return;
    tabBalanceRF(box, { Y, H, pyg:pygRF, hip:d.bal || {}, guardarHip, puedeEd:ed });
    box.append(el("p","hint", `La cuenta de resultados es la del rolling forecast ${R.modo === "ppto" ? "sobre presupuesto" : "con datos actuales"} (vista «Cuenta de resultados»). Con «Guardar cambios» se fija su balance previsto a 31/12: en Presupuestos y Proyecciones › Balance y tesorería se puede elegir como balance de partida (usan lo último guardado).`));
    return;
  }
  const totX = (d0, h) => calcColumna(g => suma(X.m.get("G|" + g), d0, h));
  const vRF = totX(1, 12), vB = id && Object.keys(B).length ? calcColumna(g => B[g[0]] ? suma(B[g[0]].m, 1, 12) : 0) : null;
  const vP = Pp ? calcColumna(g => suma(Pp.m.get("G|" + g), 1, 12)) : null;
  const dl = (a, b, t) => b ? deltaTxt(a, b, t) : null;
  const kk = el("div","kpis");
  kk.append(kpi(`Cifra de negocio ${Y} (RF)`, eur(vRF.A) + " €", dl(vRF.A, vB && vB.A, "vs presupuesto")),
    kpi(`EBITDA ${Y} (RF)`, eur(vRF.EBITDA) + " €", dl(vRF.EBITDA, vB && vB.EBITDA, "vs presupuesto") || { t:`${pctf(vRF.pEBITDA)} s/ ingresos` }),
    kpi(`Resultado antes de impuestos ${Y} (RF)`, eur(vRF.BAI) + " €", dl(vRF.BAI, vB && vB.BAI, "vs presupuesto"), vRF.BAI < 0 ? "bad" : ""),
    kpi(`Resultado del ejercicio ${Y} (RF)`, eur(vRF.RN) + " €", vP ? dl(vRF.RN, vP.RN, `vs ${Yp}`) : null, vRF.RN < 0 ? "bad" : ""));
  box.append(kk);

  if (H < 12) hipotesis(box, ctx, Y, H, id, B, S, M, d, ed, P);

  // Tabla: 12 meses (real y previstos), total del año y comparación con el presupuesto y con el año anterior
  const cols = [];
  for (let m = 1; m <= 12; m++) cols.push({ d:m, h:m, lab: mesTxt(m, Y) + (m > H ? " prev." : ""), cls: m > H ? "cie-prev" : null, title: m > H ? "Mes previsto" : "Real (cierre contable)" });
  const iT = cols.length; cols.push({ d:1, h:12, lab:`Total ${Y} RF`, cls:"cie-acu" }); cols.push({ tipo:"pcn", i:iT, lab:"% s/ cifra", fmt:"pct" });
  const grupos = [{ lab:`${Y}: real ${H === 1 ? MESES[0] : "ene-" + MESES[H - 1]}${H < 12 ? ` + previsión ${H + 1 === 12 ? MESES[11] : MESES[H] + "-dic"}` : ""}`, n:12 }, { lab:"Año", n:2 }];
  let iB = null, iP = null;
  if (vB){ iB = cols.length; cols.push({ ppto:true, lab:"Presupuesto" }, { tipo:"dif", i:iT, j:iB, lab:"Diferencia", fmt:"dif" }, { tipo:"var", i:iT, j:iB, lab:"Var. %", fmt:"var" }); grupos.push({ lab:"Frente al presupuesto", n:3 }); }
  if (vP){ iP = cols.length; cols.push({ np:true, lab:`Real ${Yp}` }, { tipo:"dif", i:iT, j:iP, lab:"Diferencia", fmt:"dif" }, { tipo:"var", i:iT, j:iP, lab:"Var. %", fmt:"var" }); grupos.push({ lab:`Frente a ${Yp}`, n:3 }); }
  const colCalc = cols.map(c => c.tipo ? null : c.ppto ? vB : c.np ? vP : totX(c.d, c.h));
  const filas = filasPyg(Y, Yp, [X]);
  const valor = (f, c, i) => {
    if (f.calc) return colCalc[i] ? colCalc[i][f.calc.id] : null;
    if (c.ppto){ const L = f.grupo ? f.grupo[0] : null; return L && B[L] ? suma(B[L].m, 1, 12) : null; }
    const M = c.np ? Pp : X, d0 = c.np ? 1 : c.d, h = c.np ? 12 : c.h; if (!M) return null;
    if (f.sumaDe) return f.sumaDe.reduce((t, kx) => t + suma(M.m.get(kx), d0, h), 0);
    if (f.pctDe){ const A = colCalc[i] && colCalc[i].A, x = suma(M.m.get(f.pctDe), d0, h); return A && x ? x / A : null; }
    return suma(M.m.get(f.grupo ? "G|" + f.grupo : f.key), d0, h);
  };
  for (const f of filas){
    const raw = cols.map((c, i) => c.tipo ? null : valor(f, c, i));
    f.vals = cols.map((c, i) => {
      if (!c.tipo) return raw[i];
      if (f.fmt === "pct") return c.tipo === "dif" ? { t: raw[c.i] != null && raw[c.j] != null ? ((raw[c.i] - raw[c.j]) * 100 > 0 ? "+" : "") + ((raw[c.i] - raw[c.j]) * 100).toLocaleString("es-ES", { maximumFractionDigits:1 }) + " pp" : "" } : { t:"" };
      if (c.tipo === "var") return raw[c.i] && raw[c.j] ? varf(raw[c.i], raw[c.j]) : null;
      if (c.tipo === "dif") return raw[c.i] == null || raw[c.j] == null ? null : raw[c.i] - raw[c.j];
      if (c.tipo === "pcn"){ const A = colCalc[c.i] && colCalc[c.i].A; return A && raw[c.i] ? raw[c.i] / A : null; }
      return null;
    });
    if (f.cuenta) f.click = () => ctx.dlgCuenta({ anio:Y, cuenta:f.cuenta, hasta:H, signo:-1, pyg:true });
    if (/\|Previsión (del presupuesto )?sin desglose/.test(f.key)) f.cls = "cie-singrupo";
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Rolling forecast", grupos, cls:"cie-pyg cie-rf", tab:"rf" });
  box.append(el("p","hint", `Meses reales: cierre contable (como «PyG analítica evolución mensual»). Meses «prev.»: ${R.modo === "ppto" ? "presupuesto elegido; las cuentas que tiene el presupuesto (otros gastos y extraordinarios) con su importe y el resto de cada grupo repartido entre sus cuentas con el peso que tienen en el real del año (si no hay real, en «Previsión del presupuesto (sin desglose por cuenta)»)" : "variables de arriba, calculadas cuenta a cuenta con el real de cada cuenta (ventas del presupuesto y financieros: repartidos con el peso de cada cuenta en el real del año)"}; lo escrito a mano en una cuenta manda. Presupuesto: total del año de cada grupo (cuenta de resultados de Presupuestos › Resumen, con financieros e impuesto si están calculados en «Balance y tesorería»). Real ${Yp || "N-1"}: año completo. Importes en euros: ingresos en positivo y gastos en negativo.`));
}

// Hipótesis de los meses previstos: una fila por grupo, desplegable por subgrupo hasta las cuentas contables, con lo
// sugerido (pinchando, de dónde sale), el valor para todos los meses y cada mes (editables en grupo y en cuenta).
// Manda lo último que se pone: un valor del grupo borra lo escrito en sus cuentas; lo escrito en una cuenta borra los
// meses escritos a mano del grupo (el % o valor del grupo para todos los meses se sigue aplicando al resto de cuentas).
function hipotesis(box, ctx, Y, H, id, B, S, M, d, ed, P){
  const { eur } = ctx, F = M.F;
  const card = el("div","card cie-rfhip" + (R.hipOculta ? " cie-rfoculta" : "")); box.append(card);
  const hd = el("div","pto-dbar"), tg = el("button","pto-tog cie-rfhtog", R.hipOculta ? "▸" : "▾"); tg.type = "button"; tg.title = R.hipOculta ? "Ver las hipótesis" : "Agrupar las hipótesis (solo queda el rolling forecast)";
  tg.addEventListener("click", () => { R.hipOculta = !R.hipOculta; try { localStorage.setItem("rfHipOculta", R.hipOculta ? "1" : ""); } catch(e){} conScroll(); });
  const h3 = el("h3","cie-h3", R.modo === "ppto" ? "Hipótesis · previsión de los meses que faltan sobre el presupuesto" : "Hipótesis · previsión de los meses que faltan con datos actuales");
  h3.style.cursor = "pointer"; h3.addEventListener("click", () => tg.click());
  hd.append(tg, h3);
  if (R.hipOculta){ const n = Object.keys(d.g || {}).length + Object.keys(d.c || {}).length; hd.append(el("span","cie-nota", n ? `${n} cambio${n === 1 ? "" : "s"} guardado${n === 1 ? "" : "s"}` : "Sin cambios: lo sugerido")); card.append(hd); return; }
  const hayAlgo = Object.keys(d.g || {}).length || Object.keys(d.c || {}).length;
  if (ed && hayAlgo){ const r = el("button","btn small", R.modo === "ppto" ? "Volver al presupuesto" : "Volver a lo sugerido"); r.type = "button"; r.addEventListener("click", () => guardar(Y, id, { ...d, g:{}, c:{} })); hd.append(r); }
  const xb = el("div","acc"), hTodo = R.abH.has("*"), xbb = el("button","btn small", hTodo ? "Agrupar todo" : "Desplegar todo"); xbb.type = "button";
  xbb.addEventListener("click", () => { R.abH = hTodo ? new Set() : new Set(["*"]); conScroll(); }); xb.append(xbb);
  hd.append(xb); card.append(hd);
  const t = el("table","tbl cie-tbl cie-rfh cie-estrecha"), th = t.createTHead(), hr = el("tr");
  hr.append(el("th",null,"Grupo · subgrupo · cuenta"), el("th",null,"Cómo se calcula"), el("th",null, R.modo === "ppto" ? "Base" : "Sugerido"), el("th","n", R.modo === "ppto" ? "% s/ presupuesto" : "Aplicado"));
  for (let m = H + 1; m <= 12; m++) hr.append(el("th","n cie-prev", mesTxtC(m, Y)));
  hr.append(el("th","n cie-acu","Total previsto"), el("th")); th.append(hr);
  const tb = el("tbody"); t.append(tb);
  const abierto = k => R.abH.has("*") || R.abH.has(k);
  const tog = (k, td) => { const b = el("button","pto-tog", abierto(k) ? "▾" : "▸"); b.type = "button"; b.addEventListener("click", () => { if (R.abH.has("*")){ R.abH = new Set(); } else if (R.abH.has(k)) R.abH.delete(k); else R.abH.add(k); conScroll(); }); td.append(b); };
  const G = () => ({ g:{ ...(d.g || {}) }, c:{ ...(d.c || {}) } });
  const guardarX = x => guardar(Y, id, { ...d, ...x });
  // Setters con la regla «manda lo último»
  const setGp = (L, p) => { const x = G(); x.g[L] = { p, m:{} }; for (const c of M.CT[L].keys()) delete x.c[c]; guardarX(x); };
  const setGm = (L, m, v) => { const x = G(), o = x.g[L] || {}; const mm = { ...(o.m || {}) }; if (v == null) delete mm[m]; else mm[m] = v; x.g[L] = { ...o, m:mm };
    if (v != null) for (const c of M.CT[L].keys()) if (x.c[c] && x.c[c].m && x.c[c].m[m] != null){ const cm = { ...x.c[c].m }; delete cm[m]; x.c[c] = { ...x.c[c], m:cm }; } guardarX(x); };
  const setCp = (L, c, p) => { const x = G(); x.c[c] = { p, m:{} }; if (x.g[L]) x.g[L] = { ...x.g[L], m:{} }; guardarX(x); };
  const setCm = (L, c, m, v) => { const x = G(), o = x.c[c] || {}; const mm = { ...(o.m || {}) }; if (v == null) delete mm[m]; else mm[m] = v; x.c[c] = { ...o, m:mm };
    if (v != null && x.g[L] && x.g[L].m && x.g[L].m[m] != null){ const gm = { ...x.g[L].m }; delete gm[m]; x.g[L] = { ...x.g[L], m:gm }; } guardarX(x); };
  const borrarG = L => { const x = G(); delete x.g[L]; for (const c of M.CT[L].keys()) delete x.c[c]; guardarX(x); };
  const borrarC = c => { const x = G(); delete x.c[c]; guardarX(x); };
  const inMes = (k, val, man, L, on) => { const i = el("input","pin pin-m" + (man ? " cie-rfman" : "")); i.dataset.k = k; i.value = eurS(val * sgn(L)); i.style.width = "84px";
    i.title = man ? "Escrito a mano (vacíalo para volver al cálculo)" : "Calculado; escribe un importe para fijar este mes" + (sgn(L) < 0 ? " (gasto en positivo)" : "");
    i.addEventListener("change", () => { const n = i.value.trim() === "" ? null : parseNum(i.value); if (Number.isNaN(n)){ toast("Importe mal escrito"); i.value = eurS(val * sgn(L)); return; } on(n); }); return i; };
  const inP = (k, p, ph, title, on) => { const i = el("input","pin pin-s"); i.dataset.k = k; i.value = p == null ? "" : p.toLocaleString("es-ES", { maximumFractionDigits:3 }); i.placeholder = ph; i.title = title;
    i.addEventListener("change", () => { const n = i.value.trim() === "" ? null : parseNum(i.value); if (Number.isNaN(n)){ toast("Número mal escrito"); i.value = p == null ? "" : String(p); return; } on(n); }); return i; };
  const unidadDe = tipo => tipo === "fin" ? "% mes" : tipo === "ppto" || tipo === "pctA" || tipo === "pctBAI" ? "%" : "€/mes";
  const celdasMes = (tr, L, arr, edit) => { for (let m = H + 1; m <= 12; m++){ const td = el("td","n cie-prev"); if (edit) td.append(edit(m)); else td.textContent = eurS(arr[m] * sgn(L)); tr.append(td); } tr.append(el("td","n cie-acu", eurS(sumaPrev(arr, H) * sgn(L)))); };
  const nada = a => !a.some(v => Math.abs(v) >= 0.5);

  for (const L of LET){
    const T = R.modo === "ppto" ? { tipo:"ppto", txt:"Presupuesto del mes", corto:"Presupuesto" } : S[L];
    const x = (d.g || {})[L] || {}, real = P.m.get("G|" + GN(L)), hayReal = real && real.some(v => Math.abs(v) >= 0.5), hayB = B[L] && B[L].m.some(v => Math.abs(v) >= 0.5);
    const ctas = [...M.CT[L]].filter(([c]) => !nada(M.Fc.get(c)) || Math.abs(suma(P.m.get("C|" + c), 1, H)) >= 0.5 || (d.c || {})[c]);
    const hayXc = ctas.some(([c]) => (d.c || {})[c]), hayX = x.p != null || (x.m && Object.keys(x.m).length) || hayXc;
    if (!hayReal && !hayB && !hayX && nada(F[L])) continue;
    const kG = "G|" + L, tr = el("tr", "wk" + (hayX ? " cie-rfmod" : "")), tdg = el("td","cie-rfg");
    if (ctas.length || !nada(M.PS[L])) tog(kG, tdg); tdg.append(document.createTextNode(GN(L))); tr.append(tdg);
    const tdc = el("td","cie-rfc", T.tipo === "ppto" ? (hayB ? "Presupuesto del mes" + (x.p != null ? " ± %" : "") : "Sin presupuesto: 0") : T.txt);
    tdc.title = T.tipo === "ppto" ? (hayB ? "Presupuesto de cada mes previsto" : "No hay importe en el presupuesto: 0 salvo lo que se escriba") : (T.largo || T.txt); tr.append(tdc);
    const ts = el("td"); const a = el("a","cie-lnk", T.tipo === "ppto" ? (hayB ? `${eurS(sumaPrev(B[L].m, H) * sgn(L))} €` : "—") : T.corto); a.href = "#"; a.title = "De dónde sale"; a.addEventListener("click", e => { e.preventDefault(); dlgOrigen(ctx, Y, H, L, T, B, P, F); }); ts.append(a); tr.append(ts);
    const unidad = unidadDe(T.tipo), tdp = el("td","n");
    if (T.tipo === "ppto" && !hayB && x.p == null){ /* sin presupuesto: el % no tiene sobre qué aplicarse */ }
    else if (ed){
      const ph = T.tipo === "ppto" ? "0" : T.tipo === "mes" ? eurS(T.v * sgn(L)) : T.tipo === "fin" ? (T.r * 100).toLocaleString("es-ES", { maximumFractionDigits:3 }) : (Math.abs(T.r) * 100).toLocaleString("es-ES", { maximumFractionDigits:1 });
      const tt = T.tipo === "ppto" ? "% sobre el presupuesto de cada mes previsto (+5 = un 5 % más; vacío = el presupuesto)." : T.tipo === "mes" ? `Importe al mes${sgn(L) < 0 ? " (gasto en positivo)" : CONSIGNO.has(L) ? " (con su signo: ingreso +, gasto −)" : ""}; vacío = lo sugerido.` : T.tipo === "fin" ? "% mensual sobre la deuda de circulante para todo lo que no son intereses de préstamos (0,35 = un 0,35 % al mes); los intereses de los préstamos salen siempre de sus cuadros. Vacío = lo sugerido." : "% (en positivo); vacío = lo sugerido.";
      tdp.append(inP(`rf-p-${L}`, x.p, ph, tt + " Borra lo escrito mes a mes y en sus cuentas.", n => setGp(L, n)), el("small","cie-nota", unidad));
    } else tdp.textContent = x.p == null ? "" : `${x.p.toLocaleString("es-ES", { maximumFractionDigits:3 })} ${unidad}`;
    tr.append(tdp);
    celdasMes(tr, L, F[L], ed ? m => inMes(`rf-${L}-${m}`, F[L][m], x.m && x.m[m] != null, L, n => setGm(L, m, n)) : null);
    const tdr = el("td"); if (ed && hayX){ const r = el("button","btn small","↺"); r.type = "button"; r.title = (R.modo === "ppto" ? "Volver al presupuesto" : "Volver a lo sugerido") + " (grupo y sus cuentas)"; r.addEventListener("click", () => borrarG(L)); tdr.append(r); }
    tr.append(tdr); tb.append(tr);
    if (!abierto(kG)) continue;
    // Subgrupos y cuentas
    const subs = new Map(); for (const [c, g2] of ctas){ if (!subs.has(g2)) subs.set(g2, []); subs.get(g2).push(c); }
    for (const [g2, lc] of [...subs].sort((a, b) => a[0].localeCompare(b[0], "es", { numeric:true }))){
      const kS = `S|${L}|${g2}`, sum = z13(); for (const c of lc){ const a2 = M.Fc.get(c); for (let m = H + 1; m <= 12; m++) sum[m] += a2[m]; }
      const trs = el("tr","cie-rfsub"), tds = el("td"); tds.style.paddingLeft = "24px"; tog(kS, tds); tds.append(document.createTextNode(g2)); trs.append(tds, el("td"), el("td"), el("td"));
      celdasMes(trs, L, sum, null); trs.append(el("td")); tb.append(trs);
      if (!abierto(kS)) continue;
      for (const c of lc.sort()){
        const sc = M.SC.get(c), y = (d.c || {})[c] || {}, hayC = y.p != null || (y.m && Object.keys(y.m).length), Fa = M.Fc.get(c);
        const trc = el("tr", hayC ? "cie-rfmod" : null), tdn = el("td","cie-rfcta"), nom = ctx.nomCta(c); tdn.style.paddingLeft = "48px"; tdn.textContent = nom; tdn.title = nom; trc.append(tdn);
        const como = sc.tipo === "mes" ? (L === "I" ? `Último mes (${MESES[H - 1]})` : L === "K" ? "0 si no se escribe" : "Media mensual del real") : sc.tipo === "pctA" ? "% s/ ventas del real" : sc.tipo === "pctBAI" ? "% s/ result. a. i. del real"
          : R.modo === "ppto" ? (sc.pres ? "Presupuesto de la cuenta" : "Presupuesto × peso en el real") : sc.tipo === "fin" ? "Reparto con su peso en el real" : "Presupuesto × peso en el real";
        trc.append(el("td","cie-rfc", como));
        const sug = sc.tipo === "mes" ? `${eurS(sc.v * sgn(L))} €/mes` : sc.tipo === "pctA" || sc.tipo === "pctBAI" ? `${pct1(Math.abs(sc.r) * 100)}` : `${eurS(sumaPrev(Fa, H) * sgn(L))} €`;
        const tsg = el("td"); const al = el("a","cie-lnk", sug); al.href = "#"; al.title = "Ver el real de la cuenta"; al.addEventListener("click", e => { e.preventDefault(); ctx.dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:-1, pyg:true }); }); tsg.append(al); trc.append(tsg);
        const tdpc = el("td","n");
        if (ed && sc.tipo !== "fin"){
          const tipoU = R.modo === "ppto" ? "ppto" : sc.tipo;
          const ph = tipoU === "mes" ? eurS(sc.v * sgn(L)) : tipoU === "pctA" || tipoU === "pctBAI" ? (Math.abs(sc.r) * 100).toLocaleString("es-ES", { maximumFractionDigits:1 }) : "0";
          const tt = tipoU === "mes" ? `Importe al mes de esta cuenta${sgn(L) < 0 ? " (gasto en positivo)" : ""}; vacío = el reparto del grupo.` : tipoU === "ppto" ? "% sobre la base de la cuenta en cada mes previsto; vacío = el reparto del grupo." : "% (en positivo) de esta cuenta; vacío = el reparto del grupo.";
          tdpc.append(inP(`rf-cp-${c}`, y.p, ph, tt + " Borra lo escrito mes a mes en la cuenta y en su grupo.", n => setCp(L, c, n)), el("small","cie-nota", unidadDe(tipoU)));
        } else if (y.p != null) tdpc.textContent = `${y.p.toLocaleString("es-ES", { maximumFractionDigits:3 })} ${unidadDe(sc.tipo)}`;
        trc.append(tdpc);
        celdasMes(trc, L, Fa, ed ? m => inMes(`rf-c-${c}-${m}`, Fa[m], y.m && y.m[m] != null, L, n => setCm(L, c, m, n)) : null);
        const tdrc = el("td"); if (ed && hayC){ const r = el("button","btn small","↺"); r.type = "button"; r.title = "Volver al reparto del grupo"; r.addEventListener("click", () => borrarC(c)); tdrc.append(r); }
        trc.append(tdrc); tb.append(trc);
      }
    }
    if (!nada(M.PS[L])){ const trp = el("tr","cie-rfsub cie-singrupo"), tdq = el("td"); tdq.style.paddingLeft = "24px"; tdq.textContent = SIN_DESGLOSE[R.modo]; trp.append(tdq, el("td"), el("td"), el("td")); celdasMes(trp, L, M.PS[L], null); trp.append(el("td")); tb.append(trp); }
  }
  const w = el("div","tblwrap"); w.append(t); card.append(w);
  card.append(el("p","hint", (ed ? "Escribe un valor en la columna de todos los meses o en un mes concreto, en el grupo o en una cuenta; manda lo último que se pone (el valor de un grupo borra lo escrito en sus cuentas; lo escrito en una cuenta borra los meses escritos a mano del grupo). Gastos en positivo; financieros y extraordinarios con su signo. " : puedeEdTxt(ctx)) + "Pincha en lo sugerido para ver de dónde sale (en las cuentas, su real). Los cambios se guardan para este año, modo y presupuesto, y los ve todo el equipo."));
}
const puedeEdTxt = ctx => ctx.puedeEd() ? "" : "Solo lectura: para cambiar la previsión hace falta el permiso de edición de Cierres. ";
// Abrir o cerrar filas del cuadro sin perder la posición de la página
const conScroll = () => { const y = window.scrollY; render(); requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y))); };
const mesTxtC = (m, a) => `${MESES[m - 1]} ${String(a).slice(2)} prev.`;
const sumaPrev = (a, H) => { let s = 0; for (let i = H + 1; i <= 12; i++) s += a[i] || 0; return s; };

// De dónde sale lo sugerido: real del año por mes del grupo (y de las ventas o del resultado si es un %) y el cálculo
function dlgOrigen(ctx, Y, H, L, T, B, P, F){
  const { eur, dialogo } = ctx;
  if (T.tipo === "fin") return dlgFin(ctx, Y, H, T, F);
  const { dlg, f } = dialogo("dlgRfOrigen", `${GN(L)} · de dónde sale`, T.tipo === "ppto" ? "Presupuesto elegido, mes a mes" : (T.largo || T.txt), "1500px");
  const real = k => P.m.get("G|" + GN(k)) || z13();
  const t = el("table","tbl cie-tbl cie-rfo"), hr = el("tr"); hr.append(el("th",null,""));
  for (let m = 1; m <= 12; m++) hr.append(el("th","n" + (m > H ? " cie-prev" : ""), `${MESES[m - 1]}${m > H ? " prev." : ""}`));
  hr.append(el("th","n cie-acu", "Total")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  const fila = (lab, a, cls, fmt) => { const tr = el("tr", cls || null); tr.append(el("td",null,lab)); let s = 0; for (let m = 1; m <= 12; m++){ const v = a[m]; s += v || 0; tr.append(el("td","n" + (m > H ? " cie-prev" : ""), v == null ? "" : fmt ? fmt(v) : eur(v))); } tr.append(el("td","n cie-acu", fmt ? "" : eur(s))); tb.append(tr); };
  const soloReal = a => a.map((v, i) => i >= 1 && i <= H ? v : null);
  if (T.tipo === "ppto"){ if (B[L]) fila("Presupuesto", B[L].m, "wk"); fila(`Real ${Y}`, soloReal(real(L))); }
  else {
    fila(`Real ${Y} · ${GN(L)}`, soloReal(real(L)), "wk");
    if (T.tipo === "pctA"){ const A = real("A"); fila(`Real ${Y} · ventas (A)`, soloReal(A)); fila("% sobre ventas", A.map((v, i) => i >= 1 && i <= H && v ? real(L)[i] / v : null), "cie-pct", v => ctx.pctf(Math.abs(v))); }
    if (T.tipo === "pctBAI"){ const bai = Array.from({ length:13 }, (_, i) => i >= 1 && i <= H ? calcColumna(g => (P.m.get("G|" + g) || z13())[i]).BAI : null); fila(`Real ${Y} · resultado antes de impuestos`, bai); }
  }
  fila(`Previsión aplicada`, F[L].map((v, i) => i > H ? v : null), "cie-calc");
  const w = el("div","tblwrap"); w.append(t); f.append(w);
  const yt = suma(real(L), 1, H), A = suma(real("A"), 1, H);
  const txt = T.tipo === "pctA" ? `${GN(L)} ene-${MESES[H - 1]}: ${eur(yt)} € ÷ ventas ene-${MESES[H - 1]}: ${eur(A)} € = ${pct1(Math.abs(T.r) * 100)}. Cada mes previsto = ese % × las ventas previstas del mes.`
    : T.tipo === "pctBAI" ? `Impuesto ene-${MESES[H - 1]}: ${eur(yt)} € sobre el resultado antes de impuestos del mismo periodo = ${pct1(Math.abs(T.r) * 100)}. Cada mes previsto = ese % × el resultado antes de impuestos previsto del mes.`
    : T.tipo === "mes" && L === "I" ? `Amortización de ${MESES_L[H - 1]}: ${eur(T.v)} €, la misma para cada mes previsto.`
    : T.tipo === "mes" && L === "K" ? "Los extraordinarios no se proyectan: 0 salvo lo que se escriba."
    : T.tipo === "mes" ? `${GN(L)} ene-${MESES[H - 1]}: ${eur(yt)} € ÷ ${H} meses = ${eur(T.v)} € al mes (último mes, ${MESES_L[H - 1]}: ${eur(real(L)[H])} €).`
    : B[L] ? "Importe del presupuesto de cada mes; con un % se aplica sobre él." : "No hay importe en el presupuesto para este grupo.";
  f.append(el("p","hint", txt));
  dlg.showModal();
}

// De dónde salen los financieros: por mes, gastos financieros reales, intereses de los préstamos, resto, deuda y % del resto
function dlgFin(ctx, Y, H, T, F){
  const { eur, dialogo } = ctx;
  const { dlg, f } = dialogo("dlgRfOrigen", "J. Resultados financieros · de dónde sale", T.largo, "1500px");
  const t = el("table","tbl cie-tbl cie-rfo"), hr = el("tr"); hr.append(el("th",null,""));
  for (let m = 1; m <= 12; m++) hr.append(el("th","n" + (m > H ? " cie-prev" : m >= T.d0 ? " cie-acu" : ""), `${MESES[m - 1]}${m > H ? " prev." : ""}`));
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const fila = (lab, fn, cls, fmt) => { const tr = el("tr", cls || null); tr.append(el("td",null,lab)); for (let m = 1; m <= 12; m++){ const v = fn(m); tr.append(el("td","n" + (m > H ? " cie-prev" : m >= T.d0 ? " cie-acu" : ""), v == null ? "" : fmt ? fmt(v) : eur(v))); } tb.append(tr); };
  fila("Gastos financieros bancarios reales (66 sin 668 ni 6620-6622)", m => m <= H ? T.gf[m] : null, "wk");
  fila("Intereses de los préstamos (cuadros)", m => T.int[m] || 0);
  const restoP = m => -F.J[m] - (T.int[m] || 0) + T.resto;   // en los meses previstos, lo que sale del % aplicado (sugerido o escrito)
  fila("Resto (pólizas, descuento, confirming, comisiones…)", m => m <= H ? T.gf[m] - (T.int[m] || 0) : restoP(m));
  fila("Deuda de circulante a fin de mes (sin préstamos)", m => m <= H ? T.deuda[m] : T.dprev[m]);
  fila("% del resto s/ circulante medio del mes", m => { const d = m <= H ? (T.deuda[m - 1] + T.deuda[m]) / 2 : (T.dprev[m - 1] + T.dprev[m]) / 2; const x = m <= H ? T.gf[m] - (T.int[m] || 0) : restoP(m); return d > 0 ? x / d * 100 : null; }, "cie-pct", v => pct2(v));
  fila("Financieros previstos (grupo J)", m => m > H ? F.J[m] : null, "cie-calc");
  const w = el("div","tblwrap"); w.append(t); f.append(w);
  f.append(el("p","hint", `Periodo para el %: ${T.periodo} (columnas resaltadas), los últimos ${T.n} meses cerrados, para recoger los cambios recientes del euríbor y de las condiciones. `
    + `Gastos financieros bancarios ${T.periodo} (cuentas 66 sin diferencias de cambio 668 ni intereses de deudas con grupo, asociadas y vinculadas 6620-6622): ${eur(T.GF)} € − intereses de los préstamos según sus cuadros: ${eur(T.IP)} € = ${eur(T.GF - T.IP)} € de resto; ÷ ${T.n} meses ÷ deuda de circulante media ${eur(T.Dm)} € = ${pct2(T.r * 100)} al mes (≈ ${pct2(T.r * 1200)} anual). `
    + `Cada mes previsto: intereses de los préstamos de su cuadro + ese % × la deuda de circulante (la del último cierre) `
    + `+ lo demás del grupo J (ingresos financieros, diferencias de cambio, intereses con grupo y vinculadas…) con su media de ${T.periodo}: ${eur(T.resto)} € al mes. `
    + `Circulante: ${T.nCtas} cuentas con «Tipo Deuda» Circulante, sin las cuentas de los préstamos y leasing de Financiación (también su parte a corto plazo) ni las de arrendamiento financiero; la financiación de impuestos cuenta como circulante. `
    + (T.sinCuadros ? "No hay préstamos en Financiación: los intereses de préstamos van a 0 y todo sale del %." : "Préstamos y leasing de Finanzas › Tesorería › Financiación que están como deuda en contabilidad.")));
  dlg.showModal();
}

// Balance previsto a 31/12 (saldos por cuenta, redondeados) del rolling forecast
function saldos31(M){
  const s = M.meses[M.meses.length - 1].s, sal = {}; for (const [c, v] of [...s].sort((a, b) => a[0] < b[0] ? -1 : 1)) if (Math.abs(v) >= 0.005) sal[c] = Math.round(v * 100) / 100;
  return sal;
}
