// APP B10 · Finanzas › Cierres internos › Real vs presupuesto (Fase 4)
// Compara el real de los meses cerrados con el presupuesto elegido (por defecto, el oficial del año):
//  · Cuenta de resultados analítica: el mes, el acumulado o la desviación mes a mes, con la estructura de Cierres. El
//    presupuesto se compara por grupo (A…L) y, en otros gastos (G) y extraordinarios (K), también por cuenta, que es como
//    se presupuestan; en el resto de grupos las cuentas solo llevan el real.
//  · Balance y tesorería: balance real de Cierres frente al balance previsto del presupuesto (pto_balance.js).
// Datos: real = v_cierre_saldos (como el resto de Cierres); presupuesto = Presupuestos (misma cuenta de resultados que su
// Resumen, con financieros e impuesto calculados en su «Balance y tesorería").
import { render } from "../app.js";
import { el } from "../util.js";
import { calcColumna, PYG_GRUPOS, suma, MESES, MESES_L } from "./cierres_calc.js";
import { pygDePresupuesto, listaPresupuestos } from "./presupuestos.js";
import { tabBalanceRvP } from "./pto_balance.js";

const V = { lista:null, listaErr:null, listaCargando:false, sel:new Map(), ppto:new Map(), per:"acum", ver:"pyg" };
const LET = PYG_GRUPOS.map(g => g[0]), GN = L => PYG_GRUPOS.find(g => g[0] === L);
const CON_CUENTAS = new Set(["G","K"]);   // grupos que el presupuesto tiene por cuenta contable
const RESTO = "Presupuesto sin cuenta contable";
const z13 = () => Array(13).fill(0);

async function cargarLista(){
  if (V.listaCargando) return; V.listaCargando = true;
  try { V.lista = await listaPresupuestos(); V.listaErr = null; }
  catch(e){ console.warn("Real vs presupuesto: no se pueden leer los presupuestos", e); V.lista = []; V.listaErr = e; }
  finally { V.listaCargando = false; render(); }
}
async function cargarPpto(id){
  V.ppto.set(id, "cargando");
  try { const r = await pygDePresupuesto(id, { sinFin:false }); V.ppto.set(id, r ? { G:r.G, p:r.p, bal:r.bal || { hip:{} } } : { error:true }); }
  catch(e){ console.error(e); V.ppto.set(id, { error:true }); }
  finally { render(); }
}

// Cuenta de resultados del presupuesto con el formato de Cierres (claves G|, S|, C| y meses 1..12). Las cuentas de G y K
// van en el subgrupo que tienen en Cierres; lo que no tiene cuenta, en «Presupuesto sin cuenta contable».
function pygPpto(G, ctaDe){
  const m = new Map(), cta = new Map(), letras = new Set();
  const add = (k, a) => { let x = m.get(k); if (!x){ x = z13(); m.set(k, x); } for (let i = 1; i <= 12; i++) x[i] += a[i] || 0; };
  for (const L of LET){
    const n = G && G[L]; if (!n) continue; letras.add(L);
    const g = GN(L), tot = z13(); n.meses.forEach((v, i) => tot[i + 1] = v || 0); add("G|" + g, tot);
    if (!CON_CUENTAS.has(L)) continue;
    const resto = tot.slice();
    const hojas = x => { if (x.hijos && x.hijos.length){ x.hijos.forEach(hojas); return; }
      const c = /^(\d{6,12})\s·/.exec(x.lab || ""); if (!c) return;
      const a = z13(); x.meses.forEach((v, i) => a[i + 1] = v || 0);
      const k = ctaDe(c[1]), g2 = k.g1 === g && k.g2 ? k.g2 : RESTO;
      if (!cta.has(c[1])) cta.set(c[1], { g1:g, g2 });
      add("C|" + c[1], a); add(`S|${g}|${cta.get(c[1]).g2}`, a); for (let i = 1; i <= 12; i++) resto[i] -= a[i]; };
    hojas(n);
    if (resto.some(v => Math.abs(v) >= 0.5)) add(`S|${g}|${RESTO}`, resto);
  }
  return { m, cta, letras };
}

export function tabRVP(box, Y, H, ctx){
  const { C, pyg, fld, seg, kpi, deltaTxt, eur, pctf, varf, mesTxt, filasPyg, tablaArbol, botonesPlegar, cta, dlgCuenta } = ctx;
  if (!V.lista && !V.listaErr){ cargarLista(); box.append(el("div","card empty","Cargando los presupuestos…")); return; }
  const ptos = (V.lista || []).filter(p => p.anio === Y);
  if (!V.sel.has(Y)){ const o = ptos.find(p => p.oficial) || ptos.find(p => p.es_base) || ptos[0]; V.sel.set(Y, o ? o.id : 0); }
  const id = V.sel.get(Y) || 0;
  if (id && !V.ppto.has(id)) cargarPpto(id);
  const pp = id ? V.ppto.get(id) : null;

  // Controles
  const ctl = el("div","ctrl cie-sub");
  const desp = (k, opts, val, on) => { const x = el("select"); x.dataset.k = k; for (const [v, t] of opts) x.append(new Option(t, v)); x.value = val; x.addEventListener("change", () => on(x.value)); return x; };
  ctl.append(fld("Ver", desp("rvp-ver", [["pyg","Cuenta de resultados"],["bal","Balance"],["tes","Tesorería y circulante"]], V.ver, v => { V.ver = v; render(); })));
  const sp = el("select"); sp.dataset.k = "rvp-ppto";
  if (!ptos.length) sp.append(new Option(V.listaErr ? "Sin acceso a Presupuestos" : `No hay presupuestos de ${Y}`, 0));
  for (const p of ptos) sp.append(new Option(`${p.nombre}${p.oficial ? " (oficial)" : p.es_base ? " (base del año)" : ""}`, p.id));
  sp.value = id; sp.disabled = !ptos.length; sp.addEventListener("change", () => { V.sel.set(Y, +sp.value); render(); });
  ctl.append(fld("Presupuesto", sp));
  if (V.ver === "pyg"){
    ctl.append(fld("Periodo", seg([["acum", `Acumulado ene-${MESES[H - 1]}`],["mes", `Solo ${MESES_L[H - 1]}`],["evo","Desviación mes a mes"]], V.per, v => { V.per = v; render(); })));
    const fi = fld("Venta del inmueble", seg([[true,"Incluida"],[false,"Excluida"]], C.inm, v => { C.inm = v; render(); })); fi.classList.add("cie-inm"); fi.classList.toggle("off", !C.inm); ctl.append(fi);
  }
  const acc = el("div","acc"); const defNiv = V.ver === "pyg" ? botonesPlegar(acc, "rvp", 0) : 0; ctl.append(acc); box.append(ctl);

  if (!id){ box.append(el("div","card empty", V.listaErr ? "No tienes acceso a Presupuestos: hace falta para comparar con el presupuesto." : `No hay ningún presupuesto de ${Y} con el que comparar: créalo en Finanzas › Presupuestos.`)); return; }
  if (pp === "cargando" || !pp){ box.append(el("div","card empty","Cargando el presupuesto…")); return; }
  if (pp.error){ box.append(el("div","card empty","No se ha podido leer el presupuesto elegido.")); return; }
  const nombre = (ptos.find(p => p.id === id) || {}).nombre || "";

  if (V.ver !== "pyg"){
    const pg = {}; for (const L of ["A","B","C","D","E","F","G","H","I","K"]) if (pp.G[L]) pg[L] = pp.G[L].meses.slice();
    tabBalanceRvP(box, { Y, H, pyg:pg, hip:(pp.bal && pp.bal.hip) || {}, vista:V.ver, nombre });
    return;
  }

  // ---------- Cuenta de resultados ----------
  const P = pyg(Y), X = pygPpto(pp.G, c => cta(Y, c) || {});
  const d0 = V.per === "mes" ? H : 1;
  const tot = (M, d, h) => calcColumna(g => suma(M.m.get("G|" + g), d, h));
  const vR = tot(P, d0, H), vP = tot(X, d0, H);
  const lab = V.per === "mes" ? `${MESES_L[H - 1]} ${Y}` : `ene-${MESES[H - 1]} ${Y}`;
  const kk = el("div","kpis");
  kk.append(kpi(`Cifra de negocio · ${lab}`, eur(vR.A) + " €", deltaTxt(vR.A, vP.A, "vs presupuesto")),
    kpi(`EBITDA · ${lab}`, eur(vR.EBITDA) + " €", deltaTxt(vR.EBITDA, vP.EBITDA, "vs presupuesto")),
    kpi(`Resultado antes de impuestos · ${lab}`, eur(vR.BAI) + " €", deltaTxt(vR.BAI, vP.BAI, "vs presupuesto"), vR.BAI < 0 ? "bad" : ""),
    kpi(`Resultado del ejercicio · ${lab}`, eur(vR.RN) + " €", deltaTxt(vR.RN, vP.RN, "vs presupuesto"), vR.RN < 0 ? "bad" : ""));
  box.append(kk);
  if (!X.letras.has("J") || !X.letras.has("L")) box.append(el("p","cie-aviso", `El presupuesto «${nombre}» no tiene calculados ${!X.letras.has("J") && !X.letras.has("L") ? "los financieros ni el impuesto" : !X.letras.has("J") ? "los financieros" : "el impuesto"}: se calculan al abrir su «Balance y tesorería» en Finanzas › Presupuestos.`));

  // Columnas: src r = real, p = presupuesto, pa = presupuesto del año entero; tipo = columnas calculadas
  const cols = [], grupos = [];
  if (V.per === "evo"){
    for (let m = 1; m <= H; m++) cols.push({ tipo:"dm", d:m, h:m, lab:mesTxt(m, Y), fmt:"dif", title:"Real − presupuesto del mes" });
    cols.push({ tipo:"dm", d:1, h:H, lab:`Acum. ene-${MESES[H - 1]}`, fmt:"dif", cls:"cie-acu" });
    grupos.push({ lab:"Desviación: real − presupuesto", n:H }, { lab:"Acumulado", n:1 });
  } else {
    cols.push({ src:"r", d:d0, h:H, lab:"Real", cls:"cie-acu" }, { tipo:"pcn", i:0, lab:"% s/ cifra", fmt:"pct" },
      { src:"p", d:d0, h:H, lab:"Presupuesto" }, { tipo:"pcn", i:2, lab:"% s/ cifra", fmt:"pct" },
      { tipo:"dif", i:0, j:2, lab:"Desviación", fmt:"dif" }, { tipo:"var", i:0, j:2, lab:"Var. %", fmt:"var" });
    grupos.push({ lab: V.per === "mes" ? `${MESES_L[H - 1]} ${Y}` : `Acumulado enero-${MESES_L[H - 1]} ${Y}`, n:6 });
    if (V.per === "acum" && H < 12){ cols.push({ src:"p", d:1, h:12, lab:`Presupuesto ${Y}` }, { tipo:"av", i:0, j:6, lab:"Grado de avance", fmt:"pct", title:"Real acumulado / presupuesto del año" }); grupos.push({ lab:"Año entero", n:2 }); }
  }
  const colCalc = cols.map(c => c.src === "r" ? tot(P, c.d, c.h) : c.src === "p" ? tot(X, c.d, c.h) : c.tipo === "dm" ? { r:tot(P, c.d, c.h), p:tot(X, c.d, c.h) } : null);
  const filas = filasPyg(Y, null, [X]);
  // Valor de una fila: real (r) o presupuesto (p) de los meses d..h. En el presupuesto, por debajo del grupo solo hay importes
  // en los grupos que se presupuestan por cuenta (G y K); en el resto, null.
  const valor = (f, src, d, h, cc) => {
    if (f.calc) return cc ? cc[f.calc.id] : null;
    const M = src === "r" ? P : X;
    if (src === "p" && !f.grupo){ const g = grupoDeFila(f, X, P); if (!(g && CON_CUENTAS.has(g[0]))) return null; }
    if (f.sumaDe) return f.sumaDe.reduce((t, k) => t + suma(M.m.get(k), d, h), 0);
    if (f.pctDe){ const A = cc && cc.A, x = suma(M.m.get(f.pctDe), d, h); return A && x ? x / A : null; }
    return suma(M.m.get(f.grupo ? "G|" + f.grupo : f.key), d, h);
  };
  for (const f of filas){
    const raw = cols.map((c, i) => c.src ? valor(f, c.src, c.d, c.h, colCalc[i]) : null);
    f.vals = cols.map((c, i) => {
      if (c.src) return raw[i];
      if (c.tipo === "dm"){
        const r = valor(f, "r", c.d, c.h, colCalc[i].r), p = valor(f, "p", c.d, c.h, colCalc[i].p);
        if (r == null || p == null) return null;
        return f.fmt === "pct" ? ppDif(r, p) : r - p;
      }
      if (f.fmt === "pct") return c.tipo === "dif" ? (raw[c.i] != null && raw[c.j] != null ? ppDif(raw[c.i], raw[c.j]) : { t:"" }) : { t:"" };
      if (c.tipo === "pcn"){ const A = colCalc[c.i] && colCalc[c.i].A; return A && raw[c.i] ? raw[c.i] / A : null; }
      if (c.tipo === "var") return raw[c.i] && raw[c.j] ? varf(raw[c.i], raw[c.j]) : null;
      if (c.tipo === "dif") return raw[c.i] == null || raw[c.j] == null ? null : raw[c.i] - raw[c.j];
      if (c.tipo === "av") return raw[c.i] != null && raw[c.j] && (raw[c.i] / raw[c.j]) >= 0 ? raw[c.i] / raw[c.j] : null;
      return null;
    });
    if (f.cuenta) f.click = () => dlgCuenta({ anio:Y, cuenta:f.cuenta, hasta:H, signo:-1, pyg:true });
    if (f.key.endsWith("|" + RESTO)) f.cls = "cie-singrupo";
  }
  // Desviación mes a mes: fuera las líneas sin presupuesto (todo en blanco)
  const vis = V.per === "evo" ? filas.filter(f => f.calc || f.grupo || f.vals.some(v => v != null && !(typeof v === "object" && !v.t))) : filas;
  tablaArbol(box, null, cols, vis, defNiv, { lab0:"Cuenta de resultados analítica", grupos, cls:"cie-pyg cie-rvp", tab:"rvp" });
  box.append(el("p","hint", `Real: cierre contable (como «PyG analítica evolución mensual»). Presupuesto: «${nombre}» (cuenta de resultados de Presupuestos › Resumen, con financieros e impuesto si están calculados en su «Balance y tesorería»). Se compara por grupo; en otros gastos de la explotación y extraordinarios también por cuenta, porque se presupuestan así (lo presupuestado sin cuenta va en «${RESTO}»). En el resto de grupos las cuentas solo llevan el real. Desviación = real − presupuesto: en verde lo que mejora el resultado y en rojo lo que lo empeora (ingresos en positivo y gastos en negativo). En las filas de %, la desviación va en puntos porcentuales.${V.per === "acum" && H < 12 ? " Grado de avance = real acumulado / presupuesto del año entero." : ""}`));
}
// Diferencia en puntos porcentuales entre dos % (filas de % s/ ventas)
function ppDif(a, b){ if (a == null || b == null) return { t:"" }; const x = (a - b) * 100; return { t:(x > 0 ? "+" : "") + x.toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " pp" }; }
// Grupo (A…L) al que pertenece una fila de subgrupo, agrupación o cuenta
function grupoDeFila(f, X, P){
  const k = f.key;
  if (/^[SAP]\|/.test(k)) return k.split("|")[1];
  if (k.startsWith("C|")){ const c = k.slice(2), x = X.cta.get(c) || P.cta.get(c); return x ? x.g1 : null; }
  return null;
}
