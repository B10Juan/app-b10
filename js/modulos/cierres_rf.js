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

const R = { fin:null, modo:"ppto", sel:new Map(), lista:null, listaErr:null, listaCargando:false, ppto:new Map(), dat:new Map(), datCargado:new Set(), datCargando:new Set(), datErr:false };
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
// Previsión por letra y mes (H+1..12) en «Importe PyG» (ingresos +, gastos −)
function prevision(H, B, S, d){
  const F = {}; for (const L of LET) F[L] = z13();
  const g = L => (d.g || {})[L] || {};
  const val = (L, m, base) => { const x = g(L); if (x.m && x.m[m] != null) return x.m[m] * sgn(L); return base; };
  for (let m = H + 1; m <= 12; m++){
    for (const L of LET){
      if (L === "L") continue;
      const T = tipoDe(L, S), p = g(L).p; let b = 0;
      if (T.tipo === "ppto"){ const bp = B[L] ? B[L].m[m] : 0; b = p != null ? bp * (1 + p / 100) : bp; }
      else if (T.tipo === "pctA") b = (p != null ? -p / 100 : T.r) * F.A[m];
      else if (T.tipo === "mes") b = p != null ? p * sgn(L) : T.v;
      else if (T.tipo === "fin") b = finMes(T, m, p != null ? p / 100 : T.r);
      F[L][m] = val(L, m, b);
      if (L === "A") continue;
    }
    // Impuesto: sobre el resultado antes de impuestos del mes
    const T = tipoDe("L", S), p = g("L").p, bai = calcColumna(gr => gr[0] === "L" ? 0 : F[gr[0]][m]).BAI;
    let b = 0;
    if (T.tipo === "ppto"){ const bp = B.L ? B.L.m[m] : 0; b = p != null ? bp * (1 + p / 100) : bp; }
    else b = (p != null ? -p / 100 : T.r) * bai;
    F.L[m] = val("L", m, b);
  }
  return F;
}
// Cuenta de resultados combinada (real hasta H, previsión después) con el mismo formato que pygAnio: { m, cta }
function combinada(ctx, Y, H, P, B, F){
  const m = new Map(), cta = new Map(P.cta);
  const add = (k, i, v) => { let a = m.get(k); if (!a){ a = z13(); m.set(k, a); } a[i] += v; };
  for (const [k, a] of P.m) for (let i = 1; i <= H; i++) if (a[i]) add(k, i, a[i]);
  for (const L of LET){
    const g = GN(L);
    // Pesos de las cuentas: real del año (en amortización, el último mes); en el modo presupuesto, sus cuentas (otros gastos y extraordinarios)
    const pesos = new Map();
    if (R.modo === "real") for (const [c, x] of P.cta) if (x.g1 === g){ const a = P.m.get("C|" + c); const w = L === "I" ? (a ? a[H] : 0) : suma(a, 1, H); if (Math.abs(w) >= 0.005) pesos.set(c, w); }
    for (let i = H + 1; i <= 12; i++){
      const v = F[L][i]; if (!v) continue;
      add("G|" + g, i, v);
      let resto = v;
      if (R.modo === "real"){
        const W = [...pesos.values()].reduce((s, x) => s + x, 0);
        if (Math.abs(W) >= 0.5) for (const [c, w] of pesos){ const x = cta.get(c); const y = v * w / W; add("C|" + c, i, y); add(`S|${g}|${x.g2}`, i, y); resto -= y; }
      } else if (B[L] && B[L].ctas.size && B[L].m[i]){
        const k = v / B[L].m[i];
        for (const [c, a] of B[L].ctas){
          const x = ctx.cta(Y, c); if (x.g1 !== g) continue;
          const g2 = x.g2 || "(sin subgrupo)"; if (!cta.has(c)) cta.set(c, { g1:g, g2 });
          const y = a[i] * k; add("C|" + c, i, y); add(`S|${g}|${cta.get(c).g2}`, i, y); resto -= y;
        }
      }
      if (Math.abs(resto) >= 0.005) add(`S|${g}|${SIN_DESGLOSE[R.modo]}`, i, resto);
    }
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
  ctl.append(fld("Previsión", seg([["ppto","Sobre presupuesto","Los meses que faltan siguen el presupuesto"],["real","Con datos actuales","Los meses que faltan se proyectan con variables sugeridas a partir del real del año"]], R.modo, v => { R.modo = v; render(); })));
  const sp = el("select"); sp.dataset.k = "rf-ppto";
  if (!ptos.length) sp.append(new Option(R.listaErr ? "Sin acceso a Presupuestos" : `No hay presupuestos de ${Y}`, 0));
  for (const p of ptos) sp.append(new Option(`${p.nombre}${p.oficial ? " (oficial)" : p.es_base ? " (base del año)" : ""}`, p.id));
  sp.value = id; sp.disabled = !ptos.length; sp.addEventListener("change", () => { R.sel.set(Y, +sp.value); render(); });
  ctl.append(fld("Presupuesto", sp));
  const fi = fld("Venta del inmueble", seg([[true,"Incluida"],[false,"Excluida"]], C.inm, v => { C.inm = v; render(); })); fi.classList.add("cie-inm"); fi.classList.toggle("off", !C.inm); ctl.append(fi);
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "rf", 0); ctl.append(acc); box.append(ctl);

  if (H >= 12){ box.append(el("div","card empty", `El año ${Y} está cerrado hasta diciembre: no queda ningún mes por prever. Elige un mes anterior en «Hasta el mes de» para ver la previsión desde ese mes.`)); }
  if (pp && pp.error) box.append(el("p","cie-aviso","No se ha podido leer el presupuesto elegido."));
  if (R.modo === "ppto" && !id) box.append(el("p","cie-aviso", R.listaErr ? "No tienes acceso a Presupuestos: sin presupuesto, los meses previstos quedan a 0 salvo lo que se escriba a mano. Usa «Con datos actuales»." : `No hay ningún presupuesto de ${Y}: los meses previstos quedan a 0 salvo lo que se escriba a mano. Usa «Con datos actuales» o crea el presupuesto.`));
  if (R.datErr) box.append(el("p","cie-aviso","No se puede guardar el rolling forecast: falta ejecutar la migración 88 (tabla finanzas.cierre_rf). Lo que cambies se verá hasta recargar."));

  const S = sugerencias(P, H, B, R.modo === "real" && H < 12 ? finSugerido(ctx, Y, H, P) : null), F = prevision(H, B, S, d), X = combinada(ctx, Y, H, P, B, F);
  if (R.modo === "real" && S.J && S.J.sinCuadros) box.append(el("p","cie-aviso","Financieros: no se han encontrado préstamos en Financiación; los financieros previstos salen solo del % sobre la deuda."));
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

  if (H < 12) hipotesis(box, ctx, Y, H, id, B, S, F, d, ed, P);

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
  box.append(el("p","hint", `Meses reales: cierre contable (como «PyG analítica evolución mensual»). Meses «prev.»: ${R.modo === "ppto" ? "presupuesto elegido; en otros gastos y extraordinarios se reparte por cuenta como en el presupuesto y el resto va a «Previsión del presupuesto (sin desglose por cuenta)»" : "variables de arriba; el importe de cada grupo se reparte entre sus cuentas con el peso que tienen en el real del año (amortización: el del último mes)"}. Presupuesto: total del año de cada grupo (cuenta de resultados de Presupuestos › Resumen, con financieros e impuesto si están calculados en «Balance y tesorería»). Real ${Yp || "N-1"}: año completo. Importes en euros: ingresos en positivo y gastos en negativo.`));
}

// Hipótesis de los meses previstos: una fila por grupo, con lo sugerido (pinchando, de dónde sale), el valor para todos
// los meses y cada mes (editable). Manda lo último que se pone.
function hipotesis(box, ctx, Y, H, id, B, S, F, d, ed, P){
  const { eur } = ctx;
  const card = el("div","card cie-rfhip"); box.append(card);
  const hd = el("div","pto-dbar"); hd.append(el("h3","cie-h3", R.modo === "ppto" ? "Previsión de los meses que faltan · sobre el presupuesto" : "Previsión de los meses que faltan · con datos actuales"));
  if (ed && d.g && Object.keys(d.g).length){ const r = el("button","btn small", R.modo === "ppto" ? "Volver al presupuesto" : "Volver a lo sugerido"); r.type = "button"; r.addEventListener("click", () => guardar(Y, id, { ...d, g:{} })); hd.append(r); }
  card.append(hd);
  const t = el("table","tbl cie-tbl cie-rfh cie-estrecha"), th = t.createTHead(), hr = el("tr");
  hr.append(el("th",null,"Grupo"), el("th",null,"Cómo se calcula"), el("th",null, R.modo === "ppto" ? "Base" : "Sugerido"), el("th","n", R.modo === "ppto" ? "% s/ presupuesto" : "Aplicado"));
  for (let m = H + 1; m <= 12; m++) hr.append(el("th","n cie-prev", mesTxtC(m, Y)));
  hr.append(el("th","n cie-acu","Total previsto"), el("th")); th.append(hr);
  const tb = el("tbody"); t.append(tb);
  const set = (L, x) => guardar(Y, id, { ...d, g:{ ...(d.g || {}), [L]: x } });
  for (const L of LET){
    const T = R.modo === "ppto" ? { tipo:"ppto", txt:"Presupuesto del mes", corto:"Presupuesto" } : S[L];
    const x = (d.g || {})[L] || {}, real = P.m.get("G|" + GN(L)), hayReal = real && real.some(v => Math.abs(v) >= 0.5), hayB = B[L] && B[L].m.some(v => Math.abs(v) >= 0.5);
    const hayX = x.p != null || (x.m && Object.keys(x.m).length);
    if (!hayReal && !hayB && !hayX && !F[L].some(v => Math.abs(v) >= 0.5)) continue;
    const tr = el("tr", hayX ? "cie-rfmod" : null);
    tr.append(el("td","cie-rfg", GN(L)));
    const tdc = el("td","cie-rfc", T.tipo === "ppto" ? (hayB ? "Presupuesto del mes" + (x.p != null ? " ± %" : "") : "Sin presupuesto: 0") : T.txt);
    tdc.title = T.tipo === "ppto" ? (hayB ? "Presupuesto de cada mes previsto" : "No hay importe en el presupuesto: 0 salvo lo que se escriba") : (T.largo || T.txt); tr.append(tdc);
    const ts = el("td"); const a = el("a","cie-lnk", T.tipo === "ppto" ? (hayB ? `${eurS(sumaPrev(B[L].m, H) * sgn(L))} €` : "—") : T.corto); a.href = "#"; a.title = "De dónde sale"; a.addEventListener("click", e => { e.preventDefault(); dlgOrigen(ctx, Y, H, L, T, B, P, F); }); ts.append(a); tr.append(ts);
    // Valor para todos los meses previstos
    const unidad = T.tipo === "fin" ? "% mes" : T.tipo === "ppto" || T.tipo === "pctA" || T.tipo === "pctBAI" ? "%" : "€/mes";
    const tdp = el("td","n");
    if (T.tipo === "ppto" && !hayB && x.p == null){ /* sin presupuesto: el % no tiene sobre qué aplicarse */ }
    else if (ed){
      const i = el("input","pin pin-s"); i.dataset.k = `rf-p-${L}`; i.value = x.p == null ? "" : x.p.toLocaleString("es-ES", { maximumFractionDigits:2 });
      i.placeholder = T.tipo === "ppto" ? "0" : T.tipo === "mes" ? eurS(T.v * sgn(L)) : T.tipo === "fin" ? (T.r * 100).toLocaleString("es-ES", { maximumFractionDigits:3 }) : (Math.abs(T.r) * 100).toLocaleString("es-ES", { maximumFractionDigits:1 });
      i.title = T.tipo === "ppto" ? "% sobre el presupuesto de cada mes previsto (+5 = un 5 % más; vacío = el presupuesto). Borra lo escrito mes a mes." : T.tipo === "mes" ? `Importe al mes${sgn(L) < 0 ? " (gasto en positivo)" : CONSIGNO.has(L) ? " (con su signo: ingreso +, gasto −)" : ""}; vacío = lo sugerido. Borra lo escrito mes a mes.` : T.tipo === "fin" ? "% mensual sobre la deuda de circulante para todo lo que no son intereses de préstamos (0,35 = un 0,35 % al mes); los intereses de los préstamos salen siempre de sus cuadros. Vacío = lo sugerido. Borra lo escrito mes a mes." : "% (en positivo); vacío = lo sugerido. Borra lo escrito mes a mes.";
      i.addEventListener("change", () => { const n = parseNum(i.value); if (Number.isNaN(n)){ toast("Número mal escrito"); i.value = x.p == null ? "" : String(x.p); return; } set(L, { p:n, m:{} }); });
      tdp.append(i, el("small","cie-nota", unidad));
    } else tdp.textContent = x.p == null ? "" : `${x.p.toLocaleString("es-ES", { maximumFractionDigits:2 })} ${unidad}`;
    tr.append(tdp);
    // Meses previstos
    for (let m = H + 1; m <= 12; m++){
      const td = el("td","n cie-prev"), man = x.m && x.m[m] != null;
      if (ed){
        const i = el("input","pin pin-m" + (man ? " cie-rfman" : "")); i.dataset.k = `rf-${L}-${m}`; i.value = eurS(F[L][m] * sgn(L)); i.style.width = "84px";
        i.title = man ? "Escrito a mano (vacíalo para volver al cálculo)" : "Calculado; escribe un importe para fijar este mes" + (sgn(L) < 0 ? " (gasto en positivo)" : "");
        i.addEventListener("change", () => { const n = i.value.trim() === "" ? null : parseNum(i.value); if (Number.isNaN(n)){ toast("Importe mal escrito"); i.value = eurS(F[L][m] * sgn(L)); return; }
          const mm = { ...(x.m || {}) }; if (n == null) delete mm[m]; else mm[m] = n; set(L, { ...x, m:mm }); });
        td.append(i);
      } else td.textContent = eurS(F[L][m] * sgn(L));
      tr.append(td);
    }
    tr.append(el("td","n cie-acu", eurS(sumaPrev(F[L], H) * sgn(L))));
    const tdr = el("td");
    if (ed && hayX){ const r = el("button","btn small","↺"); r.type = "button"; r.title = R.modo === "ppto" ? "Volver al presupuesto" : "Volver a lo sugerido"; r.addEventListener("click", () => { const g = { ...(d.g || {}) }; delete g[L]; guardar(Y, id, { ...d, g }); }); tdr.append(r); }
    tr.append(tdr); tb.append(tr);
  }
  const w = el("div","tblwrap"); w.append(t); card.append(w);
  card.append(el("p","hint", (ed ? "Escribe un valor en la columna de todos los meses o en un mes concreto; manda lo último que se pone (un valor para todos los meses borra lo escrito mes a mes). Gastos en positivo; financieros y extraordinarios con su signo. " : puedeEd() ? "" : "Solo lectura: para cambiar la previsión hace falta el permiso de edición de Cierres. ") + "Pincha en lo sugerido para ver de dónde sale. Los cambios se guardan para este año, modo y presupuesto, y los ve todo el equipo."));
}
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
