// APP B10 · Finanzas › Cierres internos y Cierres oficiales (mismos datos, distintas pestañas)
// Réplica del informe de Power BI «B10 Financiero» a partir de los asientos de la hoja «Combinar1» de «Cierre AAAA.xlsx»:
// cuenta de resultados analítica (mensual y comparativa con el año anterior, con o sin la venta del inmueble), balance,
// fondo de maniobra y NOF (financiación de la compañía), capex y deuda con gastos financieros.
// Datos en el esquema «finanzas» (migración 48). Permiso: «cierres».
import { sb, render, cabecera, infoCabecera, nivel } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { datosA } from "../datos_a.js";
import { pasoEspera, sinEspera } from "../espera.js";
import { procesarCombinar, pygAnio, calcColumna, PYG_GRUPOS, PYG_CALC, suma, balanceAnio, MESES, MESES_L } from "./cierres_calc.js";
import { BAL, PG, balancePGC, pygPGC } from "./cierres_pgc.js";
import { eoaf, EOAF_ANC, EOAF_PN, EOAF_PNC, EOAF_AC, EOAF_PC } from "./cierres_eoaf.js";
import { pdfInforme } from "./cierres_pdf.js";
import { tabRF } from "./cierres_rf.js";
import { tabRVP } from "./cierres_rvp.js";
import { conBalDesplegado } from "./pto_balance.js";
import { avisosCuadros } from "./financiacion.js";
import { renderProv, provTrasCarga } from "./cierres_prov.js";

const C = { cargas:null, loading:false, datos:new Map(), cargando:new Set(), tab:"pyg", tabM:{ internos:"pyg", oficiales:"pygpgc" }, anio:null, hasta:null, pctMes:false, cmpPer:"acum", inm:true,
  bancos:[], ab:new Map(), def:{}, msg:null, pgcVista:"acum", pgcVacias:false, reglas:null,
  compEst:"bal", compPer:"cierre", compBal:null, compPyg:null, eoafAnios:null, pdfSel:null };
const fz = () => sb.schema("finanzas");
const puedeEd = () => nivel("cierres") === "editar";
// Dos pantallas con los mismos datos: cierres internos (analítica) y cierres oficiales (estados según el PGC)
const MODOS = {
  internos: { ruta:"cierres", titulo:"Cierres internos", sub:"Cuenta de resultados analítica, balance (el oficial, según el PGC), fondo de maniobra y NOF, capex y deuda a partir de los asientos contables (hoja Combinar1 del fichero de cierre).",
    tabs:[["pyg","PyG analítica evolución mensual"],["pygcmp","PyG analítica comparativa N-1"],["rf","Rolling forecast"],["rvp","Real vs presupuesto"],["balpgc","Balance (PGC)"],["fm","Fondo de maniobra y NOF"],["capex","Capex"],["deuda","Deuda y financieros"]] },
  oficiales: { ruta:"cierres-oficiales", titulo:"Cierres oficiales", sub:"Pérdidas y ganancias y balance según el modelo normal del Plan General de Contabilidad, comparativa entre años y estado de origen y aplicación de fondos, a partir de los mismos asientos contables.",
    tabs:[["pygpgc","Pérdidas y ganancias (PGC)"],["balpgc","Balance (PGC)"],["comp","Comparativa"],["eoaf","EOAF (origen y aplicación de fondos)"]] },
  provisionales: { ruta:"cierres-provisionales", titulo:"Cierres provisionales", sub:null, tabs:[["prov","Comparar"]] },
};
const irA = (modo, tab) => { C.tabM[modo] = tab; if (location.hash !== "#" + MODOS[modo].ruta) location.hash = MODOS[modo].ruta; else render(); };

// ---------- Formatos ----------
const eur = v => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v); if (!r) return Math.abs(v) < 0.005 ? "" : "0";
  return (r < 0 ? "-" : "") + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const pctf = (v, d = 1) => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
const varf = (a, b) => { if (!a || !b || !isFinite(a) || !isFinite(b)) return null; return (a - b) / Math.abs(b); };
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const mesTxt = (m, a) => `${MESES[m - 1]} ${String(a).slice(2)}`;

// ---------- Carga de datos ----------
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
async function cargarCargas(){
  C.loading = true;
  try{
    const { data, error } = await fz().from("cierre_cargas").select("*").order("anio", { ascending:false }); if (error) throw error;
    C.cargas = data;
    await leerGrupos();
    if (data.length && (!C.anio || !data.some(c => c.anio === C.anio))){ C.anio = data[0].anio; C.hasta = data[0].hasta_mes || 12; }
  } catch(e){ console.error(e); toast("No se han podido cargar los cierres. ¿Está ejecutada la migración 48 y el esquema «finanzas» expuesto?"); C.cargas = []; C.error = true; }
  C.loading = false; render();
}
// ---------- Agrupación de la 629 (tabla cierre_grupos): nivel por encima de la cuenta en la analítica ----------
async function leerGrupos(){
  const { data, error } = await fz().from("cierre_grupos").select("cuenta,grupo").order("cuenta");
  if (error){ console.warn(error); C.grupos = new Map(); C.gruposError = true; return; }
  C.grupos = new Map(data.map(r => [r.cuenta, r.grupo])); C.gruposError = false;
}
// Prefijos (3 dígitos) que llevan agrupación: los de las cuentas de la tabla (629 y 631)
const prefGrupos = () => new Set([...(C.grupos || new Map()).keys()].map(c => c.slice(0, 3)));
// Grupo de una cuenta: el suyo o, si se trata como otra cuenta (regla «tratar como»), el de esa cuenta
function grupoDe(a, c){
  const G = C.grupos; if (!G || !G.size) return null;
  if (G.has(c)) return G.get(c);
  const k = cta(a, c), d = k.como || (cta(a - 1, c) || {}).como; if (d && G.has(d)) return G.get(d);
  return null;
}
const necesitaGrupo = c => prefGrupos().has(c.slice(0, 3));
// Cuentas de gastos de los años indicados que deberían tener agrupación y no la tienen
function sinGrupo(anios){
  const m = new Map();
  for (const a of anios){ const P = a && pyg(a, true); if (!P) continue;
    for (const c of P.cta.keys()) if (necesitaGrupo(c) && !grupoDe(a, c)) m.set(c, (m.get(c) || 0) + suma(P.m.get("C|" + c), 1, 12)); }
  return [...m].sort((x, y) => x[0].localeCompare(y[0]));
}
async function cargarAnio(a){
  if (C.cargando.has(a) || C.datos.has(a)) return; C.cargando.add(a);
  try{
    const [s, c] = await Promise.all([
      paginar(() => fz().from("v_cierre_saldos").select("anio,mes,cuenta,tipo,inmueble,importe,apuntes").eq("anio", a).order("cuenta").order("mes")),
      paginar(() => fz().from("cierre_cuentas").select("*").eq("anio", a).order("cuenta")),
    ]);
    for (const x of s){ x.importe = +x.importe || 0; }
    C.datos.set(a, { saldos:s, cuentas:new Map(c.map(x => [x.cuenta, x])), pyg:{}, bal:null });
  } catch(e){ console.error(e); toast(`No se han podido cargar los datos de ${a}.`); C.datos.set(a, { saldos:[], cuentas:new Map(), pyg:{}, bal:null, error:true }); }
  C.cargando.delete(a); render();
}
const carga = a => (C.cargas || []).find(c => c.anio === a) || null;
const D = a => C.datos.get(a) || null;
// PyG analítica de un año. Si no es el año en pantalla, sus cuentas se agrupan con la estructura (G1/G2) del año en pantalla
// cuando la cuenta existe en los dos: así la comparación no separa el mismo concepto si el nombre del grupo cambió entre ficheros
// (p. ej. «2. Alquieres» en un año y «2. Alquileres» en otro).
// Las cuentas que solo están en ese año pasan al grupo/subgrupo al que fueron la mayoría de las cuentas que tenían su misma agrupación.
const estructuraDe = (a, ref) => {
  const d = D(a), r = ref !== a ? D(ref) : null; if (!r) return d.cuentas;
  const votos = new Map();
  for (const [c, x] of d.cuentas){ const y = r.cuentas.get(c); if (!x.g1 || !y || !y.g1) continue; const k = x.g1 + "|" + x.g2, n = y.g1 + "|" + y.g2, v = votos.get(k) || new Map(); v.set(n, (v.get(n) || 0) + 1); votos.set(k, v); }
  const destino = new Map([...votos].map(([k, v]) => [k, [...v].sort((p, q) => q[1] - p[1])[0][0]]));
  const m = new Map();
  for (const [c, x] of d.cuentas){
    const y = r.cuentas.get(c);
    if (y && y.g1) m.set(c, { ...x, g1:y.g1, g2:y.g2 });
    else if (x.g1 && destino.has(x.g1 + "|" + x.g2)){ const [g1, g2] = destino.get(x.g1 + "|" + x.g2).split("|"); m.set(c, { ...x, g1, g2 }); }
    else m.set(c, x);
  }
  return m;
};
const pyg = (a, inm = C.inm) => { const d = D(a); if (!d) return null; const ref = D(C.anio) ? C.anio : a, k = (inm ? "con" : "sin") + "|" + ref; return d.pyg[k] || (d.pyg[k] = pygAnio(d.saldos, estructuraDe(a, ref), inm)); };
const bal = a => { const d = D(a); if (!d) return null; return d.bal || (d.bal = balanceAnio(d.saldos)); };
const cta = (a, c) => { const d = D(a); return (d && d.cuentas.get(c)) || {}; };
// Cuenta: nombre de este año o, si no está, del año anterior
const nomCta = c => { const x = cta(C.anio, c).nombre || cta(C.anio - 1, c).nombre || ""; return `${c} · ${x.trim()}`; };

// Nombres de partidas del PGC abreviados para que quepan en una línea (el nombre completo sale al pasar el ratón)
const abrev = t => String(t || "").replace(/\bempresas\b/gi, "emp.").replace(/\bcorto plazo\b/gi, "c/p").replace(/\blargo plazo\b/gi, "l/p")
  .replace(/de inmovilizado no financiero/gi, "de inmov. no financiero").replace(/enajenaciones de instrumentos financieros/gi, "enajen. de instr. financieros")
  .replace(/\((\d+)(?:\+\d+){3,}\+(\d+)\)/g, "($1 a $2)").replace(/PROCEDENTE DE OPERACIONES CONTINUADAS/g, "PROC. DE OPER. CONTINUADAS")
  .replace(/\bVariación de existencias\b/g, "Var. de existencias").replace(/\bAdministraciones Públicas\b/g, "AA.PP.")
  .replace(/materias primas y otras materias consumibles/gi, "mat. primas y otras mat. consumibles").replace(/otros instrumentos financieros/gi, "otros instr. financieros");

// ---------- Árbol plegable ----------
// filas: { key, niv, lab, vals[], cls, fmt:"pct", click, nota } · los grupos se pliegan; abierto por defecto si niv < defNiv
const abierto = (key, niv, defNiv) => C.ab.has(key) ? C.ab.get(key) : niv < defNiv;
document.addEventListener("keydown", e => { if (e.key === "Escape" && C.full && !document.querySelector("dialog[open]")){ C.full = null; render(); } });
function tablaArbol(box, titulo, cols, filas, defNiv, opts = {}){
  if (titulo) box.append(el("h3","cie-h3", titulo));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl" + (opts.cls ? " " + opts.cls : "") + (cols.length <= 6 && !/cie-estrecha/.test(opts.cls || "") ? " cie-estrecha" : "")); w.append(t); // tablas de pocas columnas: ajustadas a la izquierda
  const th = t.createTHead();
  if (opts.grupos){
    // Separación entre bloques de columnas: la primera columna de cada bloque (salvo el primero) lleva un margen y una línea a la izquierda
    let n0 = 0; opts.grupos.forEach((g, gi) => { if (gi && cols[n0]) cols[n0] = { ...cols[n0], cls:((cols[n0].cls || "") + " cie-gini").trim() }; n0 += g.n; });
    const tr = el("tr","cie-gr"); tr.append(el("th")); opts.grupos.forEach((g, gi) => { const x = el("th","n" + (gi ? " cie-gini" : ""), g.lab); x.colSpan = g.n; tr.append(x); }); th.append(tr);
  }
  const hr = el("tr"); hr.append(el("th", null, opts.lab0 || "")); for (const c of cols){ const x = el("th","n" + (c.cls ? " " + c.cls : ""), c.lab); if (c.title) x.title = c.title; hr.append(x); } th.append(hr);
  const tb = el("tbody"); t.append(tb);
  let oculto = null;
  filas.forEach((f, i) => {
    const niv = f.niv || 0;
    if (oculto != null && niv > oculto) return; oculto = null;
    const hijos = !f.calc && filas[i + 1] && (filas[i + 1].niv || 0) > niv;
    const ab = hijos ? (C.ab.has(f.key) ? C.ab.get(f.key) : f.abrir != null && opts.tab && C.def[opts.tab] == null ? f.abrir : niv < defNiv) : true;
    const tr = el("tr", f.cls || null), td = el("td"); td.style.paddingLeft = (8 + 16 * niv) + "px"; tr.dataset.k = f.key;
    if (hijos){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab));
      b.addEventListener("click", () => {
        C.ab.set(f.key, !ab);
        // Al desplegar se ve solo el nivel siguiente: los subgrupos de dentro quedan agrupados
        if (!ab) for (let j = i + 1; j < filas.length && (filas[j].niv || 0) > niv; j++){ const g = filas[j]; if (!g.calc && filas[j + 1] && (filas[j + 1].niv || 0) > (g.niv || 0)) C.ab.set(g.key, false); }
        mantenerVista(b, f.key);
        render();
      }); td.append(b); }
    else td.style.paddingLeft = (8 + 16 * niv + 24) + "px";
    const lab = f.click ? f.lab : abrev(f.lab); // las etiquetas de estructura se abrevian; los nombres de cuenta, no
    const txtLargo = String((f.labLargo || f.lab) || "") + (f.nota ? " · " + f.nota : ""); td.title = txtLargo; // texto completo al pasar el ratón (la celda va en una línea con «…»)
    if (f.click){ const a = el("a","cie-lnk", lab); a.href = "#"; a.title = txtLargo + " · " + (f.titleClick || "Ver los apuntes"); a.addEventListener("click", e => { e.preventDefault(); f.click(); }); td.append(a); }
    else if (hijos){ const sp = el("span","cie-togtxt", lab); sp.addEventListener("click", () => td.querySelector(".pto-tog")?.click()); td.append(sp); } // el texto de un grupo también despliega
    else td.append(document.createTextNode(lab));
    if (f.nota) td.append(el("small","cie-nota", f.nota));
    tr.append(td);
    f.vals.forEach((v, j) => {
      const c = cols[j] || {}, fmt = f.fmt === "pct" || c.fmt === "pct" ? "pct" : c.fmt || "eur";
      let txt = "", cls = "n" + (c.cls ? " " + c.cls : "");
      if (v && typeof v === "object"){ txt = v.t; if (v.c) cls += " " + v.c; }
      else txt = fmt === "pct" ? pctf(v) : fmt === "pp" ? (v == null ? "" : (v > 0 ? "+" : "") + pctf(v)) : eur(v);
      if (fmt === "var" && v != null && typeof v !== "object"){ txt = (v > 0 ? "+" : "") + pctf(v); if (Math.abs(v) >= 0.0005) cls += v > 0 ? " up" : " down"; }
      if ((fmt === "dif" || fmt === "difInv") && v != null && typeof v !== "object" && Math.abs(v) >= 0.5){ txt = (v > 0 ? "+" : "") + eur(v); cls += (v > 0) === (fmt === "dif") ? " up" : " down"; }
      tr.append(el("td", cls, txt));
    });
    tb.append(tr);
    if (hijos && !ab) oculto = niv;
  });
  // Botón para ampliar la tabla a toda la pantalla (solo la tabla; Esc o «Reducir» vuelve). Se mantiene al desplegar o cambiar filtros.
  const grande = cols.length > 6 && !box.closest("dialog");
  if (grande){
    const kF = `${C.tab}|${opts.tab || titulo || opts.lab0 || ""}`, full = C.full === kF;
    const caja = el("div","cie-tblbox" + (full ? " cie-full" : "")), bar = el("div","cie-tblbar");
    if (full){
      bar.append(el("strong","cie-tbltit", titulo || opts.lab0 || ""));
      // Desplegar / Agrupar todo de la pestaña, también a pantalla completa
      const acc = el("div","cie-tblacc");
      const o = box.querySelector(".acc .cie-plegar");
      if (o){ const x = el("button","btn small", o.textContent); x.type = "button"; x.addEventListener("click", () => o.click()); acc.append(x); }
      bar.append(acc);
    }
    const b = el("button","btn small cie-ampliar", full ? "Reducir ✕" : "Ampliar ⤢"); b.type = "button"; b.title = full ? "Volver a la vista normal (Esc)" : "Ver solo esta tabla a pantalla completa";
    b.addEventListener("click", () => { C.full = full ? null : kF; render(); });
    // Fuera de pantalla completa, el botón va junto a «Desplegar / Agrupar todo» de la pestaña (la primera tabla grande); el resto, encima de su tabla
    const acc0 = !full && box.querySelector(".ctrl .acc");
    if (acc0 && !acc0.querySelector(".cie-ampliar")){ acc0.append(b); caja.append(w); }
    else { bar.append(b); caja.append(bar, w); }
    box.append(caja);
  } else box.append(w);
  return t;
}
// Al desplegar o agrupar una fila la tabla se vuelve a pintar: se conserva el desplazamiento (de la tabla y de la página)
// y la fila pulsada se queda en el mismo sitio de la pantalla, sin saltar arriba.
function mantenerVista(btn, key){
  const y0 = btn.getBoundingClientRect().top, wraps = [...document.querySelectorAll(".cie-wrap")], iw = wraps.indexOf(btn.closest(".cie-wrap"));
  const sw = wraps.map(w => [w.scrollTop, w.scrollLeft]), se = document.scrollingElement, sy = se ? se.scrollTop : 0;
  const anc = []; for (let e = btn.closest(".cie-wrap")?.parentElement; e; e = e.parentElement) if (e.scrollTop) anc.push([e, e.scrollTop]);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const nw = [...document.querySelectorAll(".cie-wrap")];
    nw.forEach((w, i) => { if (sw[i]){ w.scrollTop = sw[i][0]; w.scrollLeft = sw[i][1]; } });
    for (const [e, v] of anc) if (e.isConnected) e.scrollTop = v;
    if (se) se.scrollTop = sy;
    const tr = [...document.querySelectorAll(".cie-tbl tr[data-k]")].find(t => t.dataset.k === key); if (!tr) return;
    const dy = tr.getBoundingClientRect().top - y0; if (Math.abs(dy) < 1) return;
    const w = nw[iw]; if (w && w.scrollHeight > w.clientHeight) w.scrollTop += dy; else if (se) se.scrollTop += dy;
  }));
}
// Agrega hojas con ruta de grupos en filas de árbol (grupos ordenados por nombre, con su suma)
function arbolDe(hojas, prefijo){
  const raiz = { hijos:new Map(), hojas:[] };
  for (const h of hojas){
    let n = raiz;
    for (const p of h.ruta){ if (!n.hijos.has(p)) n.hijos.set(p, { hijos:new Map(), hojas:[], lab:p }); n = n.hijos.get(p); }
    n.hojas.push(h);
  }
  const ord = (a, b) => String(a).localeCompare(String(b), "es", { numeric:true });
  const filas = [];
  const sumaNodo = n => { const s = []; const add = v => v.forEach((x, i) => s[i] = (s[i] || 0) + (x || 0)); n.hojas.forEach(h => add(h.vals)); n.hijos.forEach(c => add(sumaNodo(c))); return n.suma = s; };
  sumaNodo(raiz);
  const baja = (n, niv, clave) => {
    for (const k of [...n.hijos.keys()].sort(ord)){ const c = n.hijos.get(k), key = clave + "›" + k; filas.push({ key, niv, lab:k, vals:c.suma, cls: niv === 0 ? "wk" : niv === 1 ? "cie-n2" : null }); baja(c, niv + 1, key); }
    for (const h of [...n.hojas].sort((a, b) => ord(a.lab, b.lab))) filas.push({ ...h, niv, key: clave + "›" + h.key });
  };
  baja(raiz, 0, prefijo);
  return { filas, total: raiz.suma };
}
function botonesPlegar(acc, tab, defNiv){
  // Un solo botón: con todo desplegado dice «Agrupar todo»; si no, «Desplegar todo»
  const niv = C.def[tab] ?? defNiv, todo = niv >= 99;
  const b = el("button","btn small cie-plegar", todo ? "Agrupar todo" : "Desplegar todo"); b.type = "button";
  b.addEventListener("click", () => { C.ab = new Map(); C.def[tab] = todo ? 0 : 99; render(); });
  acc.append(b); return niv;
}
const seg = (opts, val, on) => { const s = el("div","seg"); for (const [v, t, title] of opts){ const b = el("button", null, t); b.type = "button"; if (title) b.title = title; b.setAttribute("aria-pressed", String(val === v)); b.addEventListener("click", () => on(v)); s.append(b); } return s; };
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
const eurK = v => (eur(v) || "0") + " €";
const kpi = (t, v, s, cls) => { const d = el("div","kpi" + (cls ? " " + cls : "")); d.append(el("small",null,t), el("b",null,v)); if (s){ const x = el("span","delta" + (s.c ? " " + s.c : ""), s.t || s); d.append(x); } return d; };
const deltaTxt = (a, b, txt) => { const v = varf(a, b); return v == null ? { t:txt || "" } : { t:`${v > 0 ? "+" : ""}${pctf(v)} ${txt || ""}`.trim(), c: v > 0 ? "up" : v < 0 ? "down" : "" }; };

// ---------- Pantalla ----------
export function renderCierres(app, modo = "internos"){
  const M = MODOS[modo] || MODOS.internos, TABS = M.tabs;
  if (!TABS.some(t => t[0] === C.tabM[modo])) C.tabM[modo] = TABS[0][0];
  C.tab = C.tabM[modo]; C.modo = modo;
  document.title = M.titulo;
  cabecera(app, M.titulo, M.sub, { txt:"Finanzas" }, "cierres");
  // Explicación y datos del fichero: tras la «i» junto al título (común a la app)
  const info = infoCabecera(app) || el("div");
  const box = el("div","pad cie"); box.style.paddingBottom = "32px"; app.append(box);
  if (!C.cargas){ if (!C.loading) cargarCargas(); box.append(el("div","card empty","Cargando…")); return; }
  if (modo === "provisionales"){
    renderProv(box, info, { C, fz, paginar, puedeEd, fld, seg, kpi, eur, varf, tablaArbol, botonesPlegar, dialogo, render,
      nomCta: c => { for (const a of [C.anio, C.anio - 1]){ const x = cta(a, c).nombre; if (x) return `${c} · ${x.trim()}`; } return c; },
      olvidarVigentes: () => { C.datos.clear(); C.cargas = null; } });
    return;
  }
  if (!C.cargas.length){
    box.append(el("div","card empty", C.error ? "No se han podido leer los cierres (revisa la migración 48)." : "Todavía no hay ningún cierre cargado. Sube el fichero «Cierre AAAA.xlsx» en «Actualizar datos»."));
    cargaBox(box); return;
  }
  // Solo se muestran meses cerrados: el mes elegido nunca pasa del último mes cerrado del año
  const Y = C.anio, cY = carga(Y), HC = (cY && cY.hasta_mes) || 12, H = Math.min(C.hasta || HC, HC);
  for (const a of [Y, Y - 1]) if (carga(a) && !C.datos.has(a)) cargarAnio(a);

  // Controles generales
  const ctl = el("div","ctrl");
  const sa = el("select"); for (const c of C.cargas) sa.append(new Option(String(c.anio), c.anio)); sa.value = Y; sa.dataset.k = "cie-anio";
  sa.addEventListener("change", () => { C.anio = +sa.value; C.hasta = (carga(C.anio) || {}).hasta_mes || 12; render(); });
  const sm = el("select"); for (let m = 1; m <= HC; m++) sm.append(new Option(MESES_L[m - 1] + (m === HC ? " (último cerrado)" : ""), m)); sm.value = H; sm.dataset.k = "cie-mes";
  sm.addEventListener("change", () => { C.hasta = +sm.value; render(); });
  ctl.append(fld("Año", sa), fld("Hasta el mes de", sm));
  const acc = el("div","acc");
  if (puedeEd()){ const ga = el("button","btn","Años…"); ga.type = "button"; ga.title = "Añadir (subir el fichero de cierre) o eliminar años"; ga.addEventListener("click", () => { const d = box.querySelector("details.cargas"); if (d){ d.open = true; d.scrollIntoView({ behavior:"smooth", block:"start" }); } }); acc.append(ga); }
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarDesplegado(modo, `Cierre ${Y} ${(TABS.find(t => t[0] === C.tab) || [])[1]} ${MESES[H - 1]}`)); acc.append(ex);
  if (modo === "oficiales"){ const pd = el("button","btn","Exportar a PDF"); pd.type = "button"; pd.addEventListener("click", () => dlgPdf(Y, H)); acc.append(pd); }
  ctl.append(acc); box.append(ctl);
  if (cY) info.append(el("p", null, `Datos del fichero «${cY.fichero || "Cierre " + Y}» (hoja Combinar1), cargado el ${fec((cY.cargado_en || "").slice(0,10))}: ${(+cY.filas || 0).toLocaleString("es-ES")} apuntes, último mes cerrado: ${MESES_L[HC - 1]}${HC < 12 ? " (los meses posteriores no se muestran hasta que se marquen como cerrados en «Años…»)" : ""}. ${carga(Y - 1) ? `Se compara con ${Y - 1}.` : `No hay datos de ${Y - 1} para comparar: carga «Cierre ${Y - 1}.xlsx».`}`));

  const tabs = el("nav","tabs");
  for (const [k, t] of TABS){ const a = el("a",null,t); a.href = "#" + M.ruta; if (C.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); C.tabM[modo] = k; render(); }); tabs.append(a); }
  box.append(tabs);
  const cont = el("div","cie-cont"); box.append(cont);
  if (!D(Y) || (carga(Y - 1) && !D(Y - 1))){ cont.append(el("div","card empty","Cargando los saldos…")); cargaBox(box); return; }
  if (C.tab === "balpgc") tabBalPGC(cont, Y, H);
  else if (C.tab === "comp") tabComparativa(cont, Y, H);
  else if (C.tab === "eoaf") tabEoaf(cont, Y, H);
  else if (C.tab === "pygpgc") tabPygPGC(cont, Y, H);
  else if (C.tab === "fm") tabFM(cont, Y, H);
  else if (C.tab === "capex") tabCapex(cont, Y, H);
  else if (C.tab === "deuda") tabDeuda(cont, Y, H);
  else if (C.tab === "pygcmp") tabPyg(cont, Y, H, "cmp");
  else if (C.tab === "rf") tabRF(cont, Y, H, { C, pyg, D, carga, cta, fld, seg, kpi, deltaTxt, eur, pctf, varf, mesTxt, puedeEd, filasPyg, tablaArbol, botonesPlegar, dlgCuenta, dialogo, bal, nomCta });
  else if (C.tab === "rvp") tabRVP(cont, Y, H, { C, pyg, fld, seg, kpi, deltaTxt, eur, pctf, varf, mesTxt, filasPyg, tablaArbol, botonesPlegar, cta, dlgCuenta });
  else tabPyg(cont, Y, H);
  cargaBox(box);
}

// Exportar a Excel: la pestaña se pinta aparte con todo desplegado; en Excel el detalle queda agrupado por niveles (esquema)
function exportarDesplegado(modo, nombre){
  const g = { ab:C.ab, def:{ ...C.def }, full:C.full }, host = el("div"); host.style.cssText = "position:fixed;left:-30000px;top:0;width:1800px"; document.body.append(host);
  C.ab = new Map(); C.def[C.tab] = 99; C.full = null;
  try { conBalDesplegado(() => renderCierres(host, modo)); exportarVista(host.querySelector(".cie-cont") || host, nombre); }
  catch(e){ console.error(e); toast("No se ha podido exportar: " + e.message); }
  finally { host.remove(); C.ab = g.ab; C.def = g.def; C.full = g.full; }
}

// ================= Cuenta de resultados =================
// Valor de una fila de la PyG en un periodo (a, d..h)
// otros: cuentas de resultados adicionales con el mismo formato (p. ej. la del rolling forecast, con cuentas solo presupuestadas)
function filasPyg(Y, Yp, otros = []){
  const P = pyg(Y), Pp = Yp ? pyg(Yp) : null;
  const claves = (pre) => { const s = new Set(); for (const X of [P, Pp, ...otros]) if (X) for (const k of X.m.keys()) if (k.startsWith(pre)) s.add(k.slice(pre.length)); return s; };
  const G = claves("G|"), filas = [], hechos = new Set();
  const ord = (a, b) => a.localeCompare(b, "es", { numeric:true });
  const calc = c => { if (hechos.has(c.id)) return; hechos.add(c.id); filas.push({ key:"calc" + c.id, niv:0, lab:c.lab, calc:c, cls: c.pct ? "cie-pct" : "cie-calc", fmt: c.pct ? "pct" : null }); };
  for (const g of PYG_GRUPOS){
    const L = g[0];
    PYG_CALC.filter(c => c.antes === L).forEach(calc);
    if (G.has(g)){
      filas.push({ key:"G|" + g, niv:0, lab:g, cls:"wk", grupo:g });
      for (const s of [...claves("S|" + g + "|")].sort(ord)){
        filas.push({ key:`S|${g}|${s}`, niv:1, lab:s, cls:"cie-n2" });
        if (g.startsWith("E.")) filas.push({ key:`P|${g}|${s}`, niv:2, lab:"% s/ cifra de negocio", cls:"cie-pct", fmt:"pct", pctDe:`S|${g}|${s}` });
        const ctas = new Set(); for (const X of [P, Pp, ...otros]) if (X) for (const [c, v] of X.cta) if (v.g1 === g && v.g2 === s) ctas.add(c);
        // Agrupación de la 629: grupo por encima de las cuentas; las que deberían tenerlo y no lo tienen van a «Sin agrupar»
        const porGrupo = new Map(), sueltas = [];
        for (const c of [...ctas].sort()){
          const gr = grupoDe(Y, c) || (Yp && grupoDe(Yp, c)) || (necesitaGrupo(c) ? "Sin agrupar" : null);
          if (gr){ if (!porGrupo.has(gr)) porGrupo.set(gr, []); porGrupo.get(gr).push(c); } else sueltas.push(c);
        }
        const nomG = [...porGrupo.keys()].sort((a, b) => (a === "Sin agrupar") - (b === "Sin agrupar") || ord(a, b));
        for (const gr of nomG){
          const cs = porGrupo.get(gr);
          filas.push({ key:`A|${g}|${s}|${gr}`, niv:2, lab:gr, cls: gr === "Sin agrupar" ? "cie-singrupo" : "cie-n3", sumaDe:cs.map(c => "C|" + c), title: gr === "Sin agrupar" ? "Cuentas sin agrupación: asígnales grupo en «Años y actualización de datos › Agrupación de la 629»" : null });
          for (const c of cs) filas.push({ key:"C|" + c, niv:3, lab:nomCta(c), cuenta:c });
        }
        for (const c of sueltas) filas.push({ key:"C|" + c, niv:2, lab:nomCta(c), cuenta:c });
      }
    }
    PYG_CALC.filter(c => c.tras === L).forEach(calc);
  }
  return filas;
}
// modo "mes": evolución mensual del año (sin comparar con N-1); modo "cmp": comparativa con N-1 de un mes o del acumulado
function tabPyg(box, Y, H, modo = "mes"){
  const Yp = D(Y - 1) && carga(Y - 1) ? Y - 1 : null;
  const cmp = modo === "cmp", soloMes = cmp && C.cmpPer === "mes";
  const ctl = el("div","ctrl cie-sub");
  if (cmp){
    ctl.append(fld("Periodo", seg([["acum", `Acumulado enero-${MESES_L[H - 1]}`],["mes", `Solo ${MESES_L[H - 1]}`]], C.cmpPer, v => { C.cmpPer = v; render(); })));
    const sm = el("select"); for (let m = 1; m <= hastaDe(Y); m++) sm.append(new Option(MESES_L[m - 1], m)); sm.value = H; sm.dataset.k = "cie-mescmp";
    sm.addEventListener("change", () => { C.hasta = +sm.value; render(); }); ctl.append(fld(C.cmpPer === "mes" ? "Mes" : "Hasta el mes de", sm));
  } else ctl.append(fld("% s/ cifra de negocio por mes", seg([[false,"Ocultar"],[true,"Mostrar"]], C.pctMes, v => { C.pctMes = v; render(); })));
  const nInm = new Set([...(carga(Y) || {}).inmueble_asientos || [], ...((Yp && carga(Yp) || {}).inmueble_asientos || [])]).size;
  const fi = fld("Venta del inmueble", seg([[true,"Incluida"],[false,"Excluida"]], C.inm, v => { C.inm = v; render(); }));
  fi.classList.add("cie-inm"); fi.classList.toggle("off", !C.inm); fi.title = "Asientos de la venta del inmueble (beneficio por venta de inmovilizado y sus facturas). Excluirlos deja la cuenta de resultados de la actividad.";
  ctl.append(fi);
  const vi = el("button","btn small", `Ver asientos (${nInm})`); vi.type = "button"; vi.addEventListener("click", () => dlgInmueble(Y, Yp)); ctl.append(vi);
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "pyg", 0); ctl.append(acc); box.append(ctl);

  // Indicadores del acumulado
  const col = (a, d, h, inm = C.inm) => { const P = pyg(a, inm); return P ? calcColumna(g => suma(P.m.get("G|" + g), d, h)) : null; };
  const d0 = soloMes ? H : 1;
  const v = col(Y, d0, H), vp = Yp ? col(Yp, d0, H) : null, vCon = col(Y, d0, H, true), vSin = col(Y, d0, H, false);
  const per = soloMes || H === 1 ? `en ${MESES_L[H - 1]}` : `ene-${MESES[H - 1]}`;
  const k = el("div","kpis");
  k.append(
    kpi(`Cifra de negocio ${per}`, eur(v.A) + " €", vp ? deltaTxt(v.A, vp.A, `vs ${Yp}`) : null),
    kpi(`EBITDA ${per}`, eur(v.EBITDA) + " €", { t:`${pctf(v.pEBITDA)} s/ ingresos${vp ? ` · ${Yp}: ${eur(vp.EBITDA)} €` : ""}` }),
    kpi(`Resultado antes de impuestos ${per}`, eur(v.BAI) + " €", vp ? deltaTxt(v.BAI, vp.BAI, `vs ${Yp}`) : null, v.BAI < 0 ? "bad" : ""),
    kpi("Efecto de la venta del inmueble", (vCon.BAI - vSin.BAI > 0 ? "+" : "") + eur(vCon.BAI - vSin.BAI) + " €", { t: C.inm ? "incluido en el resultado" : "excluido del resultado" }, "cie-kinm"),
  );
  box.append(k);

  // Columnas
  let cols, grupos = null;
  if (cmp){
    if (!Yp){ box.append(el("div","card empty", `No hay datos de ${Y - 1} para comparar: carga «Cierre ${Y - 1}.xlsx» en «Años…».`)); return; }
    const pl = soloMes ? (a => mesTxt(H, a)) : (a => H === 1 ? mesTxt(1, a) : `Ene-${MESES[H - 1]} ${String(a).slice(2)}`);
    cols = [{ a:Y, d:d0, h:H, lab:pl(Y), cls:"cie-acu" }, { tipo:"pcn", i:0, lab:"% s/ cifra", fmt:"pct" },
      { a:Yp, d:d0, h:H, lab:pl(Yp) }, { tipo:"pcn", i:2, lab:"% s/ cifra", fmt:"pct" },
      { tipo:"dif", i:0, j:2, lab:"Diferencia", fmt:"dif" }, { tipo:"var", i:0, j:2, lab:"Var. %", fmt:"var" }];
    const tp = soloMes ? MESES_L[H - 1] : `enero-${MESES_L[H - 1]}`;
    grupos = [{ lab:`${Y} (${tp})`, n:2 }, { lab:`${Yp} (${tp})`, n:2 }, { lab:`${Y} frente a ${Yp}`, n:2 }];
  } else {
    // Evolución mensual: meses, acumulado y % s/ cifra; opcionalmente el % s/ cifra de cada mes
    cols = []; for (let m = 1; m <= H; m++){ cols.push({ a:Y, d:m, h:m, lab:mesTxt(m, Y) }); if (C.pctMes) cols.push({ tipo:"pcn", i:cols.length - 1, lab:"%", fmt:"pct", cls:"cie-pctm", title:`% s/ cifra de negocio de ${MESES_L[m - 1]}` }); }
    cols.push({ a:Y, d:1, h:H, lab:`Acum. ${Y}`, cls:"cie-acu" }); cols.push({ tipo:"pcn", i:cols.length - 1, lab:"% s/ cifra", fmt:"pct" });
  }
  const colCalc = cols.map(c => c.tipo ? null : col(c.a, c.d, c.h));
  const filas = filasPyg(Y, Yp);
  const valor = (f, c, i) => {
    if (f.calc) return colCalc[i] ? colCalc[i][f.calc.id] : null;
    const P = pyg(c.a); if (!P) return null;
    if (f.sumaDe) return f.sumaDe.reduce((t, k) => t + suma(P.m.get(k), c.d, c.h), 0);
    if (f.pctDe){ const A = colCalc[i] && colCalc[i].A, x = suma(P.m.get(f.pctDe), c.d, c.h); return A && x ? x / A : null; }
    const key = f.grupo ? "G|" + f.grupo : f.key; return suma(P.m.get(key), c.d, c.h);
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
    if (f.cuenta) f.click = () => dlgCuenta({ anio:Y, cuenta:f.cuenta, hasta:H, signo:-1, pyg:true, cmp: cmp ? Yp : null });
    // En la comparativa, las agrupaciones (grupo, subgrupo, grupo 629) abren su desglose comparado con el año anterior
    else if (cmp && !f.calc && !f.pctDe && (f.grupo || /^(S|A)\|/.test(f.key))) { f.click = () => dlgGrupoCmp(Y, Yp, H, f); f.titleClick = "Ver el desglose mensual comparado con " + Yp; }
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0: cmp ? "PyG analítica comparativa N-1" : "PyG analítica evolución mensual", grupos, cls:"cie-pyg" + (cmp ? " cie-estrecha" : ""), tab: cmp ? "pygcmp" : "pyg" });
  // Cuentas de gastos e ingresos sin agrupación analítica en TABLA ESTRUCTURAS: no entran en la cuenta de resultados
  const sinG = new Map(); for (const x of D(Y).saldos) if (x.tipo === "E" && x.mes <= H && /^[67]/.test(x.cuenta) && !cta(Y, x.cuenta).g1 && (C.inm || !x.inmueble)) sinG.set(x.cuenta, (sinG.get(x.cuenta) || 0) - x.importe);
  const sg = [...sinG].filter(([, v]) => Math.abs(v) >= 0.5);
  if (sg.length) box.append(el("p","cie-aviso", `Cuentas de resultados sin agrupación analítica en «TABLA ESTRUCTURAS» (no salen arriba): ${sg.map(([c, v]) => `${nomCta(c)} (${eur(v)} €)`).join("; ")}. Asígnales G1/G2 en el Excel y vuelve a cargar el fichero.`));
  // Cuentas de la 629/631 sin agrupación: salen en «Sin agrupar»
  if (C.gruposError) box.append(el("p","cie-aviso", "No se ha podido leer la agrupación de la 629 (tabla cierre_grupos). ¿Está ejecutada la migración 53?"));
  const sgr = sinGrupo(cmp ? [Y, Yp] : [Y]);
  if (sgr.length){
    const p = el("p","cie-aviso", `${sgr.length === 1 ? "Hay 1 cuenta" : `Hay ${sgr.length} cuentas`} de los grupos ${[...prefGrupos()].sort().join(" y ")} sin agrupación (salen en «Sin agrupar»): ${sgr.map(([c]) => nomCta(c)).join("; ")}. `);
    if (puedeEd()){ const b = el("button","btn small","Asignar grupo"); b.type = "button"; b.addEventListener("click", () => dlgGrupos(sgr.map(([c]) => c))); p.append(b); }
    else p.append(document.createTextNode("Pide a quien mantiene los cierres que les asigne grupo."));
    box.append(p);
  }
  box.append(el("p","hint", `Importes en euros: ingresos en positivo y gastos en negativo (como «Importe PyG»). Los % de margen y costes son sobre la cifra de negocio; el EBITDA y el resultado, sobre los ingresos de explotación.${cmp ? " Diferencia y Var. %: positivo = mejora el resultado; en las filas de porcentaje, la diferencia va en puntos porcentuales (pp)." : ""} Pulsa una cuenta para ver los apuntes por proveedor y mes.` + (C.inm ? "" : ` Venta del inmueble EXCLUIDA: no cuentan los asientos de la venta${cmp ? " (ni en este año ni en el de comparación)" : ""}.`)));
}

// ================= Estados según el PGC (modelo normal) =================
// Cuenta cuya partida del PGC se usa: regla «solo PGC» o «tratar como»
const comoDe = a => { const d = D(a), m = new Map(); if (d) for (const c of d.cuentas.values()) if (c.pgc || c.como) m.set(c.cuenta, c.pgc || c.como); return m; };
// Saldos acumulados por cuenta a fin del mes h (h = 0: apertura = 31/12 del año anterior)
function saldosA(a, h){ const B = bal(a), m = new Map(); if (B) for (const [c, acu] of B.acu) m.set(c, acu[h]); return m; }
// Importes de gastos e ingresos (debe +) de los meses d..h
function importesPyg(a, d, h){ const B = bal(a), m = new Map(); if (B) for (const [c, mov] of B.mov) if (/^[67]/.test(c)) m.set(c, suma(mov, d, h)); return m; }
function avisoSin(box, sin, que){
  if (!sin.length) return;
  box.append(el("p","cie-aviso cie-mal", `Cuentas sin partida del PGC en ${que}: ${sin.map(x => nomCta(x.cuenta)).join("; ")}. No pueden faltar: revisa el número de cuenta o añade una regla «tratar como» en «Actualizar datos».`));
}
function controlPGC(box, oks){
  const d = el("div","cie-ctrlpgc");
  for (const [ok, txt] of oks){ const s = el("span", ok ? "ok" : "mal", (ok ? "✓ " : "✗ ") + txt); d.append(s); }
  box.append(d);
}
function tabBalPGC(box, Y, H){
  const ctl = el("div","ctrl cie-sub");
  const ch = el("label","cie-chk"); const cb = el("input"); cb.type = "checkbox"; cb.checked = C.pgcVacias; cb.addEventListener("change", () => { C.pgcVacias = cb.checked; render(); }); ch.append(cb, document.createTextNode(" Mostrar partidas sin importe"));
  ctl.append(ch);
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "balpgc", 99); ctl.append(acc); box.append(ctl);
  const como = comoDe(Y);
  const f0 = `${String(new Date(Date.UTC(Y, H, 0)).getUTCDate()).padStart(2,"0")}/${String(H).padStart(2,"0")}/${Y}`, f1 = `31/12/${Y - 1}`;
  // Importe y % sobre el total del activo de cada fecha; después la diferencia en euros y en %
  const cols = [{ lab:f0, cls:"cie-acu" }, { lab:"% s/ activo", fmt:"pct", title:`% sobre el total del activo a ${f0}` }, { lab:f1 }, { lab:"% s/ activo", fmt:"pct", title:`% sobre el total del activo a ${f1}` },
    { lab:"Diferencia", fmt:"dif", title:`${f0} − ${f1}` }, { lab:"Var. %", fmt:"var", title:`Diferencia / |${f1}|` }];
  const grupos = [{ lab:f0, n:2 }, { lab:f1, n:2 }, { lab:`${f0} frente a ${f1}`, n:2 }];
  const E = [balancePGC(saldosA(Y, H), { como }), balancePGC(saldosA(Y, 0), { como, cierreAnterior:true })];
  const TA = E.map(e => e.val.get("ACT") || 0);
  const ext = v => [v[0], TA[0] ? v[0] / TA[0] : null, v[1], TA[1] ? v[1] / TA[1] : null, v[0] - v[1], varf(v[0], v[1])];
  const Pr = pygPGC(importesPyg(Y, 1, H), { como });
  const cuadra = E.every(e => Math.abs((e.val.get("ACT") || 0) - (e.val.get("PNP") || 0)) < 0.5);
  const resOk = Math.abs((E[0].val.get("PN.A1.VII") || 0) - (Pr.val.get("A.5") || 0)) < 0.5;
  controlPGC(box, [[cuadra, "Total activo = total patrimonio neto y pasivo en las dos fechas"], [resOk, `Resultado del ejercicio del balance = resultado de la cuenta de pérdidas y ganancias (${eur(Pr.val.get("A.5"))} €)`], [!E[0].sin.length && !E[1].sin.length, "Todas las cuentas tienen partida"]]);
  avisoSin(box, [...E[0].sin, ...E[1].sin.filter(x => !E[0].sin.some(y => y.cuenta === x.cuenta))], "el balance");
  const filas = [];
  const hojaNiv = new Set(BAL.filter((b, i) => !(BAL[i + 1] && BAL[i + 1].niv > b.niv)).map(b => b.id));
  for (const b of BAL){
    const v = E.map(e => e.val.get(b.id) || 0);
    if (!C.pgcVacias && b.niv > 0 && v.every(x => Math.abs(x) < 0.5)) continue;
    filas.push({ key:"bp|" + b.id, niv:b.niv, lab:abrev(b.lab), labLargo:b.lab, vals:ext(v), cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null, abrir:true });
    if (hojaNiv.has(b.id)){
      const ctas = new Map(); E.forEach((e, i) => { for (const x of e.det.get(b.id) || []){ const key = /^[67]/.test(x.cuenta) ? "PYG" : x.cuenta; const a = ctas.get(key) || [0, 0]; a[i] += x.v; ctas.set(key, a); } });
      const lst = [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((a, b) => a[0].localeCompare(b[0]));
      if (lst.length) filas[filas.length - 1].abrir = false;
      for (const [c, a] of lst) filas.push({ key:`bp|${b.id}|${c}`, niv:b.niv + 1, lab: c === "PYG" ? "Gastos e ingresos del periodo (grupos 6 y 7)" : nomCta(c) + (como.get(c) ? ` (tratada como ${como.get(c)})` : ""), vals:ext(a), cls:"cie-lin",
        click: c === "PYG" ? () => (C.modo === "internos" ? irA("internos", "pyg") : irA("oficiales", "pygpgc")) : () => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo: BAL.find(x => x.id === b.id).lado === "A" ? 1 : -1, apertura:true }), titleClick: c === "PYG" ? "Ver la cuenta de pérdidas y ganancias" : null });
    }
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0:`Balance al cierre de ${MESES_L[H - 1]} de ${Y}`, grupos, tab:"balpgc", cls:"cie-pgc cie-estrecha" });
  box.append(el("p","hint", "Balance según el modelo normal del Plan General de Contabilidad, clasificando cada cuenta por su número (no por las agrupaciones del Excel). Por su saldo: tesorería acreedora → deudas con entidades de crédito; 551 y 5525 deudoras → otros activos financieros y acreedoras → otros pasivos financieros. Las retenciones y pagos a cuenta (473) van con los activos por impuesto corriente. En los cierres intermedios el resultado del año anterior aún sin aplicar (cuenta 129) va en «Resultados de ejercicios anteriores» y el del periodo en «Resultado del ejercicio»; en la columna del 31 de diciembre, la 129 es el resultado de ese año. Incluye la venta del inmueble. % s/ activo: sobre el total del activo de cada fecha (el patrimonio neto y el pasivo, también sobre el total del activo, que es igual). Var. % = diferencia / |importe del 31 de diciembre anterior|. Pulsa ▸ en una partida para ver sus cuentas."));
}
function tabPygPGC(box, Y, H){
  const Yp = D(Y - 1) && carga(Y - 1) ? Y - 1 : null;
  const ctl = el("div","ctrl cie-sub");
  ctl.append(fld("Vista", seg([["acum", Yp ? `Acumulado ${Y} y ${Yp}` : "Acumulado"],["mensual","Mensual"]], C.pgcVista, v => { C.pgcVista = v; render(); })));
  const ch = el("label","cie-chk"); const cb = el("input"); cb.type = "checkbox"; cb.checked = C.pgcVacias; cb.addEventListener("change", () => { C.pgcVacias = cb.checked; render(); }); ch.append(cb, document.createTextNode(" Mostrar partidas sin importe"));
  ctl.append(ch);
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "pygpgc", 99); ctl.append(acc); box.append(ctl);
  let cols, per;
  if (C.pgcVista === "mensual"){ per = Array.from({ length:H }, (_, i) => [Y, i + 1, i + 1]); per.push([Y, 1, H]); cols = [...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) })), { lab:`Acum. ${Y}`, cls:"cie-acu" }]; }
  else { per = [[Y, 1, H]]; cols = [{ lab:`Ene-${MESES[H - 1]} ${Y}`, cls:"cie-acu" }]; if (Yp){ per.push([Yp, 1, H]); cols.push({ lab:`Ene-${MESES[H - 1]} ${Yp}` }, { lab:"Variación", fmt:"dif" }, { lab:"Var. %", fmt:"var" }); } }
  const E = per.map(([a, d, h]) => pygPGC(importesPyg(a, d, h), { como:comoDe(a) }));
  const iAcum = C.pgcVista === "mensual" ? H : 0;
  const B = balancePGC(saldosA(Y, H), { como:comoDe(Y) });
  controlPGC(box, [[Math.abs((B.val.get("PN.A1.VII") || 0) - (E[iAcum].val.get("A.5") || 0)) < 0.5, `Resultado del ejercicio = partida A-1.VII del balance a ${MESES_L[H - 1]} (${eur(E[iAcum].val.get("A.5"))} €)`], [E.every(e => !e.sin.length), "Todas las cuentas de gastos e ingresos tienen partida"]]);
  const sinT = []; for (const e of E) for (const x of e.sin) if (!sinT.some(y => y.cuenta === x.cuenta)) sinT.push(x);
  avisoSin(box, sinT, "la cuenta de pérdidas y ganancias");
  const vals = id => { const v = E.map(e => e.val.get(id) || 0); if (C.pgcVista !== "mensual" && Yp) v.push(v[0] - v[1], v[0] && v[1] ? (v[0] - v[1]) / Math.abs(v[1]) : null); return v; };
  const filas = [];
  const conSub = new Set(PG.filter(r => r.id.includes(".") && !r.id.startsWith("A.")).map(r => r.id.split(".")[0]));
  for (const r of PG){
    const v = vals(r.id), nE = E.length;
    if (!r.suma && !C.pgcVacias && v.slice(0, nE).every(x => Math.abs(x) < 0.5)) continue;
    filas.push({ key:"pp|" + r.id, niv:r.niv, lab:abrev(r.lab), labLargo:r.lab, vals:v, cls: r.suma ? "cie-calc" : r.niv === 0 ? "wk" : null, calc: !!r.suma, abrir: conSub.has(r.id) });
    if (r.suma || conSub.has(r.id)) continue;
    const ctas = new Map(); E.forEach((e, i) => { for (const x of e.det.get(r.id) || []){ const a = ctas.get(x.cuenta) || Array(nE).fill(0); a[i] += x.v; ctas.set(x.cuenta, a); } });
    const lst = [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((a, b) => a[0].localeCompare(b[0]));
    if (lst.length) filas[filas.length - 1].abrir = false;
    const como = comoDe(Y);
    for (const [c, a] of lst){ const w = a.slice(); if (C.pgcVista !== "mensual" && Yp) w.push(a[0] - a[1], a[0] && a[1] ? (a[0] - a[1]) / Math.abs(a[1]) : null);
      filas.push({ key:`pp|${r.id}|${c}`, niv:r.niv + 1, lab:nomCta(c) + (como.get(c) ? ` (tratada como ${como.get(c)})` : ""), vals:w, cls:"cie-lin", click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:-1, pyg:true }) }); }
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Cuenta de pérdidas y ganancias", tab:"pygpgc", cls:"cie-pgc" + (C.pgcVista === "mensual" ? "" : " cie-estrecha") });
  box.append(el("p","hint","Cuenta de pérdidas y ganancias según el modelo normal del Plan General de Contabilidad, clasificando cada cuenta por su número (no por la analítica del Excel). Ingresos en positivo y gastos en negativo. Incluye la venta del inmueble (en la partida 11.b). Pulsa ▸ en una partida para ver sus cuentas."));
}

// ================= Comparativa de años y EOAF (cierres oficiales) =================
const anioMin = () => Math.min(...(C.cargas || []).map(c => c.anio));
const cargados = () => (C.cargas || []).map(c => c.anio).sort((a, b) => b - a);
const hastaDe = a => (carga(a) || {}).hasta_mes || 12;
const finMes = (a, h) => `${String(new Date(Date.UTC(a, h, 0)).getUTCDate()).padStart(2,"0")}/${String(h).padStart(2,"0")}/${a}`;
// Mes de corte de un año en la comparativa: el último cerrado de cada año o el mismo mes en todos
const corte = (a, H) => C.compPer === "mes" ? Math.min(H, hastaDe(a)) : hastaDe(a);
// Años con balance: los cargados y el anterior a cada uno (su saldo de apertura es el balance a 31/12 de ese año)
function aniosBalance(H){
  const s = new Set(cargados());
  for (const a of cargados()) if (!carga(a - 1) && (C.compPer !== "mes" || H === 12)) s.add(a - 1);
  return [...s].sort((a, b) => b - a);
}
function balanceDe(a, H){
  if (carga(a)){ const h = corte(a, H); return { anio:a, lab:finMes(a, h), B: balancePGC(saldosA(a, h), { como:comoDe(a) }) }; }
  if (carga(a + 1)) return { anio:a, lab:finMes(a, 12), B: balancePGC(saldosA(a + 1, 0), { como:comoDe(a + 1), cierreAnterior:true }), apertura:true };
  return null;
}
function pygDe(a, H){ const h = corte(a, H); return { anio:a, h, lab: h === 12 ? `Ejercicio ${a}` : `Ene-${MESES[h - 1]} ${a}`, P: pygPGC(importesPyg(a, 1, h), { como:comoDe(a) }) }; }
// Selección de años de una pestaña: por defecto los tres más recientes disponibles
function selAnios(clave, disp, n = 3){
  if (!C[clave]) C[clave] = disp.slice(0, n);
  C[clave] = C[clave].filter(a => disp.includes(a));
  if (!C[clave].length && disp.length) C[clave] = disp.slice(0, 1);
  return C[clave];
}
function chipsAnios(disp, sel, on, title){
  const s = el("div","seg cie-anios");
  for (const a of disp){ const b = el("button", null, String(a)); b.type = "button"; b.setAttribute("aria-pressed", String(sel.includes(a))); if (title) b.title = title(a);
    b.addEventListener("click", () => { const n = sel.includes(a) ? sel.filter(x => x !== a) : [...sel, a]; if (n.length) on(n); }); s.append(b); }
  return s;
}
const signo = v => v == null ? "" : (v > 0 ? "+" : "") + eur(v);
const pctS = v => v == null || !isFinite(v) ? "" : (v > 0 ? "+" : "") + pctf(v);
// Datos de la comparativa de balances: columnas (más reciente primero) y filas del árbol
function datosCompBalE(E){
  const tot = E.map(e => e.B.val.get("ACT") || 0);
  const filas = [];
  const hijos = new Set(BAL.filter((b, i) => BAL[i + 1] && BAL[i + 1].niv > b.niv).map(b => b.id));
  for (const b of BAL){
    const v = E.map(e => e.B.val.get(b.id) || 0);
    if (!C.pgcVacias && b.niv > 0 && v.every(x => Math.abs(x) < 0.5)) continue;
    filas.push({ id:b.id, niv:b.niv, lab:b.lab, v, pct: v.map((x, i) => tot[i] && Math.abs(x) >= 0.5 ? x / tot[i] : null), hijos:hijos.has(b.id) });
  }
  // Quitar la marca de grupo a las partidas cuyos hijos se han ocultado por no tener importe
  filas.forEach((f, i) => { if (f.hijos && !(filas[i + 1] && filas[i + 1].niv > f.niv)) f.hijos = false; });
  return { E, filas };
}
function datosCompPygE(E){
  const cn = E.map(e => e.P.val.get("1") || 0);
  const filas = [];
  const conSub = new Set(PG.filter(r => r.id.includes(".") && !r.id.startsWith("A.")).map(r => r.id.split(".")[0]));
  for (const r of PG){
    const v = E.map(e => e.P.val.get(r.id) || 0);
    if (!r.suma && !C.pgcVacias && v.every(x => Math.abs(x) < 0.5)) continue;
    filas.push({ id:r.id, niv:r.niv, lab:r.lab, v, pct: v.map((x, i) => cn[i] && Math.abs(x) >= 0.5 ? x / cn[i] : null), suma: !!r.suma, hijos: conSub.has(r.id) });
  }
  filas.forEach((f, i) => { if (f.hijos && !(filas[i + 1] && filas[i + 1].niv > f.niv)) f.hijos = false; });
  return { E, filas };
}
// Columnas de pares consecutivos: variación y % de variación del más reciente frente al anterior
const pares = n => Array.from({ length: Math.max(0, n - 1) }, (_, i) => [i, i + 1]);
function tabComparativa(box, Y, H){
  const ctl = el("div","ctrl cie-sub");
  ctl.append(fld("Estado", seg([["bal","Balance"],["pyg","Pérdidas y ganancias"]], C.compEst, v => { C.compEst = v; render(); })));
  ctl.append(fld("Fecha de cada año", seg([["cierre","Último mes cerrado"],["mes",`A ${MESES_L[H - 1]} en todos`]], C.compPer, v => { C.compPer = v; render(); })));
  const disp = C.compEst === "pyg" ? cargados() : aniosBalance(H);
  const sel = selAnios(C.compEst === "pyg" ? "compPyg" : "compBal", disp);
  ctl.append(fld("Años a comparar", chipsAnios(disp, sel, n => { C[C.compEst === "pyg" ? "compPyg" : "compBal"] = n; render(); },
    a => carga(a) ? `${a}: cargado hasta ${MESES_L[hastaDe(a) - 1]}` : `${a}: balance a 31/12 tomado de la apertura de ${a + 1} (no hay cuenta de pérdidas y ganancias de ${a})`)));
  const ch = el("label","cie-chk"); const cb = el("input"); cb.type = "checkbox"; cb.checked = C.pgcVacias; cb.addEventListener("change", () => { C.pgcVacias = cb.checked; render(); }); ch.append(cb, document.createTextNode(" Mostrar partidas sin importe"));
  ctl.append(ch);
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "comp" + C.compEst, 99); ctl.append(acc); box.append(ctl);
  const falta = sel.filter(a => carga(a) && !D(a)); if (falta.length){ falta.forEach(cargarAnio); box.append(el("div","card empty","Cargando los saldos…")); return; }
  const pyg = C.compEst === "pyg";
  const ord = sel.slice().sort((a, b) => b - a);
  const { E, filas } = pyg ? datosCompPygE(ord.map(a => pygDe(a, H))) : datosCompBalE(ord.map(a => balanceDe(a, H)).filter(Boolean));
  const P = pares(E.length);
  const cols = [], grupos = [];
  E.forEach((e, i) => { cols.push({ lab:"Importe", cls: i === 0 ? "cie-acu" : null }, { lab: pyg ? "% s/ cifra" : "% s/ total", fmt:"pct", title: pyg ? "% sobre el importe neto de la cifra de negocios" : "% sobre el total del activo" }); grupos.push({ lab:e.lab, n:2 }); });
  for (const [i, j] of P){ cols.push({ lab:"Variación", cls: "cie-sep" }, { lab:"% var.", fmt:"pct" }); grupos.push({ lab:`${E[i].anio} vs ${E[j].anio}`, n:2 }); }
  const out = filas.map(f => {
    const vals = []; f.v.forEach((x, i) => vals.push(x, f.pct[i]));
    for (const [i, j] of P){
      const dlt = f.v[i] - f.v[j], vr = varf(f.v[i], f.v[j]);
      if (pyg){ // ingresos +, gastos −: una variación positiva mejora el resultado
        const c = Math.abs(dlt) < 0.5 ? "" : dlt > 0 ? "up" : "down";
        vals.push({ t:signo(dlt), c }, { t:pctS(vr), c: vr == null ? "" : c });
      } else vals.push({ t: Math.abs(dlt) < 0.5 ? "" : signo(dlt) }, { t:pctS(vr) });
    }
    const abrir = pyg ? false : f.niv <= 1 || ["PNC.II","PC.III","PC.V"].includes(f.id);
    return { key:`cmp|${C.compEst}|${f.id}`, niv:f.niv, lab:abrev(f.lab), labLargo:f.lab, vals, abrir: f.hijos ? abrir : undefined, calc: pyg && f.suma,
      cls: pyg ? (f.suma ? "cie-calc" : f.niv === 0 ? "wk" : null) : (f.niv === 0 ? "cie-calc" : f.niv === 1 ? "wk" : f.niv === 2 ? "cie-n2" : null) };
  });
  tablaArbol(box, null, cols, out, defNiv, { lab0: pyg ? "Cuenta de pérdidas y ganancias" : "Balance", grupos, tab:"comp" + C.compEst, cls:"cie-pgc cie-comp cie-estrecha" });
  const ap = E.filter(e => e.apertura).map(e => e.anio);
  box.append(el("p","hint", (pyg
    ? "Cuenta de pérdidas y ganancias según el PGC (modelo normal). Ingresos en positivo y gastos en negativo; % sobre el importe neto de la cifra de negocios de cada año. Variación: positiva (verde) = mejora el resultado; % var. sobre el valor absoluto del año anterior. "
    : "Balance según el PGC (modelo normal). % sobre el total del activo (igual al total de patrimonio neto y pasivo) de cada fecha. Variación = año más reciente − año anterior; % var. sobre el valor absoluto del año anterior. ")
    + (ap.length ? `El balance a 31/12/${ap.join(", 31/12/")} sale del asiento de apertura del año siguiente (no está cargado el fichero de ese año). ` : "")
    + "Incluye la venta del inmueble. Pulsa ▸ para ver el detalle de una partida."));
}

// EOAF: un periodo por año (del 31/12 anterior al último mes cerrado) y el acumulado de los años elegidos
function periodoEoaf(a){ const h = hastaDe(a); return { a, d:a, h, lab: h === 12 ? String(a) : `${a} (ene-${MESES[h - 1]})`,
  B0: balancePGC(saldosA(a, 0), { como:comoDe(a), cierreAnterior:true }), B1: balancePGC(saldosA(a, h), { como:comoDe(a) }), imp: importesPyg(a, 1, h), como:comoDe(a) }; }
function datosEoaf(anios){
  const sel = anios.slice().sort((a, b) => a - b);
  const per = sel.map(periodoEoaf).map(p => ({ ...p, E: eoaf(p.B0, p.B1, p.imp, p.como) }));
  let acum = null, sinAcum = null;
  if (sel.length > 1){
    const a0 = sel[0], a1 = sel[sel.length - 1], todos = []; for (let a = a0; a <= a1; a++) todos.push(a);
    const faltan = todos.filter(a => !carga(a));
    if (faltan.length) sinAcum = `No se calcula el acumulado ${a0}-${a1}: falta cargar ${faltan.join(", ")}.`;
    else if (todos.some(a => !D(a))) todos.forEach(cargarAnio);
    else {
      const imp = new Map(), como = new Map();
      for (const a of todos){ for (const [c, v] of importesPyg(a, 1, hastaDe(a))) imp.set(c, (imp.get(c) || 0) + v); for (const [c, x] of comoDe(a)) como.set(c, x); }
      const B0 = per[0].B0, B1 = per[per.length - 1].B1;
      acum = { lab:`Acumulado ${a0}-${a1}`, acum:true, B0, B1, E: eoaf(B0, B1, imp, como) };
    }
  }
  const cols = acum ? [...per, acum] : per;
  // Filas: { key, niv, lab, v[], tipo }
  const R = [], add = (key, niv, lab, fn, tipo, nota) => R.push({ key, niv, lab, v: cols.map(c => fn(c.E)), tipo, nota });
  const pos = x => x > 0.5 ? x : null, neg = x => x < -0.5 ? -x : null, sum = (l, f) => l.reduce((s, x) => s + (f(x.v) || 0), 0);
  add("ope", 0, "Recursos procedentes de las operaciones", E => E.ope.total, "grupo");
  add("ope.res", 1, "Resultado del periodo", E => E.ope.res);
  add("ope.am", 1, "+ Amortización del inmovilizado", E => E.ope.am);
  add("ope.s9", 1, "− Imputación de subvenciones de inmovilizado", E => -E.ope.s9);
  add("ope.r11", 1, "− Deterioro y resultado por enajenaciones del inmovilizado", E => -E.ope.r11);
  add("O", 0, "A) ORÍGENES DE FONDOS", E => E.origenes, "total");
  add("O.ope", 1, "Recursos procedentes de las operaciones", E => pos(E.ope.total));
  add("O.pn", 1, "Aumentos de patrimonio neto", E => sum(E.pn, pos) || null, "sub");
  for (const x of EOAF_PN) add("O.pn." + x[0], 2, x[1], E => pos(E.pn.find(y => y.id === x[0]).v));
  add("O.pnc", 1, "Aumentos de pasivo no corriente", E => sum(E.pnc, pos) || null, "sub");
  for (const x of EOAF_PNC) add("O.pnc." + x[0], 2, x[1], E => pos(E.pnc.find(y => y.id === x[0]).v));
  add("O.anc", 1, "Desinversiones en activo no corriente", E => sum(E.anc, neg) || null, "sub");
  for (const x of EOAF_ANC) add("O.anc." + x[0], 2, x[1], E => neg(E.anc.find(y => y.id === x[0]).v));
  add("A", 0, "B) APLICACIONES DE FONDOS", E => E.aplicaciones, "total");
  add("A.ope", 1, "Recursos aplicados en las operaciones", E => neg(E.ope.total));
  add("A.anc", 1, "Inversiones en activo no corriente", E => sum(E.anc, pos) || null, "sub");
  for (const x of EOAF_ANC) add("A.anc." + x[0], 2, x[1], E => pos(E.anc.find(y => y.id === x[0]).v));
  add("A.pn", 1, "Disminuciones de patrimonio neto", E => sum(E.pn, neg) || null, "sub");
  for (const x of EOAF_PN) add("A.pn." + x[0], 2, x[1], E => neg(E.pn.find(y => y.id === x[0]).v));
  add("A.pnc", 1, "Cancelación o traspaso a corto plazo de pasivo no corriente", E => sum(E.pnc, neg) || null, "sub");
  for (const x of EOAF_PNC) add("A.pnc." + x[0], 2, x[1], E => neg(E.pnc.find(y => y.id === x[0]).v));
  add("FM", 0, "C) VARIACIÓN DEL FONDO DE MANIOBRA (A − B)", E => E.varFM, "total");
  add("D", 0, "D) DETALLE DE LA VARIACIÓN DEL FONDO DE MANIOBRA", E => E.varFMdet, "grupo", "+ aumenta / − disminuye el fondo de maniobra");
  add("D.ac", 1, "Variación del activo corriente", E => E.ac.reduce((s, x) => s + x.v, 0), "sub");
  for (const x of EOAF_AC) add("D.ac." + x[0], 2, x[1], E => E.ac.find(y => y.id === x[0]).v);
  add("D.pc", 1, "Variación del pasivo corriente (aumento = −)", E => E.pc.reduce((s, x) => s + x.v, 0), "sub");
  for (const x of EOAF_PC) add("D.pc." + x[0], 2, x[1], E => E.pc.find(y => y.id === x[0]).v);
  add("fm0", 0, "Fondo de maniobra al inicio", E => E.fm0, "info");
  add("fm1", 0, "Fondo de maniobra al final", E => E.fm1, "info");
  // Fuera las filas sin importe en ningún periodo (menos los totales)
  const vacia = r => r.v.every(x => x == null || Math.abs(x) < 0.5);
  let filas = R.filter(r => r.tipo === "total" || r.tipo === "grupo" || r.tipo === "info" || !vacia(r));
  filas = filas.filter((r, i) => r.tipo !== "sub" || (filas[i + 1] && filas[i + 1].niv > r.niv));
  return { cols, filas, sinAcum, ok: cols.every(c => Math.abs(c.E.varFM - c.E.varFMdet) < 0.5 && Math.abs(c.E.varFM - (c.E.fm1 - c.E.fm0)) < 0.5) };
}
function tabEoaf(box, Y, H){
  const ctl = el("div","ctrl cie-sub");
  const disp = cargados(), sel = selAnios("eoafAnios", disp);
  ctl.append(fld("Años", chipsAnios(disp, sel, n => { C.eoafAnios = n; render(); }, a => `${a}: del 31/12/${a - 1} al ${finMes(a, hastaDe(a))}`)));
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "eoaf", 99); ctl.append(acc); box.append(ctl);
  const falta = sel.filter(a => !D(a)); if (falta.length){ falta.forEach(cargarAnio); box.append(el("div","card empty","Cargando los saldos…")); return; }
  const R = datosEoaf(sel);
  controlPGC(box, [[R.ok, "Variación del fondo de maniobra (A − B) = variación del activo corriente menos el pasivo corriente del balance"]]);
  const cols = R.cols.map(c => ({ lab:c.lab, cls: c.acum ? "cie-acu" : null, title: c.acum ? "Del balance de inicio del primer año al de cierre del último, con los gastos e ingresos de todos los años" : `Del 31/12/${c.a - 1} al ${finMes(c.a, c.h)}` }));
  const filas = R.filas.map(r => ({ key:"eoaf|" + r.key, niv:r.niv, lab:r.lab, nota:r.nota, abrir: r.tipo === "sub" ? false : undefined,
    vals: r.v.map(x => r.tipo === "info" || r.key.startsWith("D") || r.key === "FM" || r.key.startsWith("ope") ? (x == null || Math.abs(x) < 0.5 ? { t:"" } : { t:signo(x) }) : x),
    cls: r.tipo === "total" ? "cie-calc" : r.tipo === "grupo" ? "wk" : r.tipo === "sub" ? "cie-n2" : r.tipo === "info" ? "cie-lin" : null }));
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Estado de origen y aplicación de fondos", tab:"eoaf", cls:"cie-pgc cie-comp cie-estrecha" });
  if (R.sinAcum) box.append(el("p","cie-aviso", R.sinAcum));
  box.append(el("p","hint","Cuadro de financiación a partir de los balances según el PGC al inicio y al final de cada periodo y de su cuenta de pérdidas y ganancias. Recursos de las operaciones = resultado + amortizaciones − imputación de subvenciones − resultado por enajenación o deterioro del inmovilizado (el beneficio de la venta del inmueble no es un recurso de las operaciones: lo cobrado por la venta aparece como desinversión). Inversiones o desinversiones en activo no corriente = variación del valor neto + amortización − resultado por enajenación o deterioro de ese epígrafe. Fondos propios sin el resultado del periodo: aportaciones, dividendos y movimientos directos de reservas. Con dos o más años se añade el acumulado (necesita todos los años intermedios cargados)."));
}

// ================= Informe en PDF =================
// Formato de los importes en el PDF: negativos entre paréntesis (en rojo)
const ePdf = v => { if (v == null || !isFinite(v) || Math.abs(v) < 0.5) return { t:"" }; return v < 0 ? { t:`(${eur(-v)})`, neg:true } : { t:eur(v) }; };
const pPdf = v => v == null || !isFinite(v) ? "" : pctf(v).replace(" %", "%");
const ppTxt = v => `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 })} p.p.`;
const ratioTxt = (v, d = 2, suf = "") => v == null || !isFinite(v) ? "-" : v.toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + suf;
const fechaLarga = (a, h) => `${new Date(Date.UTC(a, h, 0)).getUTCDate()} de ${MESES_L[h - 1]} de ${a}`;
// Tabla comparativa (balance o PyG) para el PDF
function tablaCompPdf(D2, pyg, nivMax, etiqueta, titulo, nota){
  const P = pares(D2.E.length);
  const cab1 = [{ content:"Concepto", rowSpan:2 }], cab2 = [];
  D2.E.forEach(e => { cab1.push({ content:e.lab, colSpan:2 }); cab2.push("Importe", pyg ? "% s/ ventas" : "% s/ total"); });
  for (const [i, j] of P){ cab1.push({ content:`${D2.E[i].anio} vs ${D2.E[j].anio}`, colSpan:2 }); cab2.push("Variación", "% var."); }
  const filas = D2.filas.filter(f => f.niv <= nivMax).map(f => {
    const c = [f.lab]; f.v.forEach((x, i) => c.push(ePdf(x), pPdf(f.pct[i])));
    for (const [i, j] of P){ const d = f.v[i] - f.v[j], vr = varf(f.v[i], f.v[j]); const b = pyg && Math.abs(d) >= 0.5 ? d > 0 : null;
      c.push({ t: Math.abs(d) < 0.5 ? "" : signo(d), bien:b }, { t: vr == null ? "" : pctS(vr).replace(" %", "%"), bien:b }); }
    const estilo = pyg ? (f.suma ? "calc" : null) : (f.niv === 0 ? "total" : f.niv === 1 ? "grupo" : f.niv === 2 && nivMax > 2 ? "sub" : null);
    return { c, niv: pyg ? f.niv : Math.max(0, f.niv - 1), estilo };
  });
  const nCol = 1 + 2 * D2.E.length + 2 * P.length;
  return { tipo:"tabla", etiqueta, titulo, cab: D2.E.length > 1 ? [cab1, cab2] : [["Concepto", D2.E[0].lab, pyg ? "% s/ ventas" : "% s/ total"]],
    filas, anchos:[nCol > 7 ? 92 : 120], nota, fuente: filas.length > 30 ? 6.6 : filas.length > 18 || nCol > 9 ? 7 : 7.6, compacto: filas.length > 18 };
}
function tablaEoafPdf(R, nivMax, etiqueta){
  const cab = [["Concepto", ...R.cols.map(c => c.lab)]];
  const filas = R.filas.filter(r => r.niv <= nivMax).map(r => ({ niv:r.niv, estilo: r.tipo === "total" ? "total" : r.tipo === "grupo" ? "grupo" : r.tipo === "sub" ? "sub" : null,
    c:[r.lab + (r.nota && nivMax > 1 ? ` (${r.nota})` : ""), ...r.v.map(x => x == null || Math.abs(x) < 0.5 ? "" : (r.tipo === "info" || r.key.startsWith("D") || r.key === "FM" || r.key.startsWith("ope") ? signo(x) : eur(x)))] }));
  return { tipo:"tabla", etiqueta, titulo:"Estado de Origen y Aplicación de Fondos", cab, filas, anchos:[120], compacto: filas.length > 22, fuente: filas.length > 22 ? 7 : 7.6,
    nota:"Recursos de las operaciones = resultado + amortizaciones - imputación de subvenciones - resultado por enajenación o deterioro del inmovilizado. Las inversiones y desinversiones en activo no corriente son la variación del valor neto más su amortización y menos su resultado por enajenación o deterioro. C) = A) - B) = variación del activo corriente menos la del pasivo corriente." };
}
// Balance detallado: activo en una página y patrimonio neto y pasivo en otra
function partirBal(sec, detalle){
  const i = sec.filas.findIndex(f => f.c[0] === "PATRIMONIO NETO Y PASIVO");
  if (!detalle || i <= 0) return [sec];
  const a = { ...sec, titulo:`${sec.titulo} · Activo`, filas:sec.filas.slice(0, i), nota:null }, b = { ...sec, titulo:`${sec.titulo} · Patrimonio neto y pasivo`, filas:sec.filas.slice(i) };
  for (const x of [a, b]){ x.compacto = x.filas.length > 18; x.fuente = x.filas.length > 30 ? 6.6 : x.compacto ? 7 : sec.fuente; }
  return [a, b];
}
// Asegura que los años están cargados antes de generar el PDF
async function asegurar(anios){
  for (const a of anios) if (carga(a) && !D(a)) cargarAnio(a);
  for (let i = 0; i < 600 && anios.some(a => carga(a) && !D(a)); i++) await new Promise(r => setTimeout(r, 100));
}
function dlgPdf(Y, H){
  const { dlg, f } = dialogo("dlgCiePdf", "Exportar a PDF", `Informe de los cierres oficiales con el formato de la información financiera para bancos. Fecha de corte: ${fechaLarga(Y, H)} (año y mes elegidos arriba).`, "640px");
  const OPC = [["portada","Portada",true],["resumen","Resumen ejecutivo (indicadores)",true],["activo","Composición del activo",true],["financ","Composición de la financiación (PN y pasivo)",true],
    ["pyg",`Pérdidas y ganancias ene-${MESES[H - 1]} ${Y}${carga(Y - 1) ? ` y ${Y - 1}` : ""}`,true],["balance",`Balance a ${finMes(Y, H)} y a 31/12/${Y - 1}`,true],
    ["compBal",`Comparativa de balances (${(C.compBal || aniosBalance(H).slice(0, 3)).join(", ")})`,false],["compPyg",`Comparativa de pérdidas y ganancias (${(C.compPyg || cargados().slice(0, 3)).join(", ")})`,false],
    ["eoaf",`Estado de origen y aplicación de fondos (${(C.eoafAnios || cargados().slice(0, 3)).slice().sort().join(", ")})`,false],["ratios","Ratios financieros",true]];
  const sel = C.pdfSel || (C.pdfSel = new Set(OPC.filter(o => o[2]).map(o => o[0])));
  const box = el("div","cie-pdfopc");
  for (const [k, t] of OPC){ const l = el("label","cie-chk"); const cb = el("input"); cb.type = "checkbox"; cb.checked = sel.has(k); cb.addEventListener("change", () => { cb.checked ? sel.add(k) : sel.delete(k); }); l.append(cb, document.createTextNode(" " + t)); box.append(l); }
  f.append(el("h4",null,"Páginas que se incluyen"), box);
  f.append(el("p","hint","Los años de las comparativas y del EOAF son los elegidos en sus pestañas."));
  const bar = el("div","cie-dlgbar");
  const det = el("select"); det.append(new Option("Resumido (masas y epígrafes)","res"), new Option("Detallado (con subepígrafes)","det")); det.value = C.pdfDet || "res"; det.addEventListener("change", () => C.pdfDet = det.value);
  const tit = el("input"); tit.value = C.pdfTit || "Información Financiera"; tit.addEventListener("input", () => C.pdfTit = tit.value);
  const pie = el("input"); pie.value = C.pdfPie || "B10 — Información financiera confidencial"; pie.addEventListener("input", () => C.pdfPie = pie.value);
  bar.append(fld("Detalle de las tablas", det), fld("Título de la portada", tit), fld("Pie de página", pie)); f.append(bar);
  const err = el("p","hint"); f.append(err);
  const acts = el("div","actions"); const go = el("button","btn primary","Generar PDF"); go.type = "button"; acts.append(go); f.append(acts);
  go.addEventListener("click", async () => {
    if (!sel.size){ err.textContent = "Marca al menos una página."; return; }
    go.disabled = true; go.textContent = "Generando…";
    try { await informePdf(Y, H, sel, det.value === "det", tit.value.trim(), pie.value.trim()); dlg.close(); toast("PDF descargado"); }
    catch(e){ console.error(e); err.textContent = "No se ha podido generar el PDF: " + (e.message || e); }
    go.disabled = false; go.textContent = "Generar PDF";
  });
  dlg.showModal();
}
async function informePdf(Y, H, sel, detalle, titulo, pieTxt){
  const anios = new Set([Y, Y - 1]);
  if (sel.has("compBal")) (C.compBal || aniosBalance(H).slice(0, 3)).forEach(a => { anios.add(a); anios.add(a + 1); });
  if (sel.has("compPyg")) (C.compPyg || cargados().slice(0, 3)).forEach(a => anios.add(a));
  if (sel.has("eoaf")){ const e = C.eoafAnios || cargados().slice(0, 3); for (let a = Math.min(...e); a <= Math.max(...e); a++) anios.add(a); }
  await asegurar([...anios]);
  const fec = finMes(Y, H), fecP = `31/12/${Y - 1}`, per = H === 12 ? `Ejercicio ${Y}` : `Enero-${MESES_L[H - 1]} ${Y}`;
  const etiq = `Cierre a ${fec}`;
  const como = comoDe(Y);
  const B1 = balancePGC(saldosA(Y, H), { como }), B0 = balancePGC(saldosA(Y, 0), { como, cierreAnterior:true });
  const P1 = pygPGC(importesPyg(Y, 1, H), { como });
  const g = (B, id) => B.val.get(id) || 0;
  const act1 = g(B1, "ACT"), act0 = g(B0, "ACT"), pn1 = g(B1, "PN"), pn0 = g(B0, "PN"), cn = P1.val.get("1") || 0, res = P1.val.get("A.5") || 0;
  const pas = B => g(B, "PNC") + g(B, "PC");
  const aut1 = act1 ? pn1 / act1 : null, aut0 = act0 ? pn0 / act0 : null;
  const liq1 = g(B1, "PC") ? g(B1, "B") / g(B1, "PC") : null, liq0 = g(B0, "PC") ? g(B0, "B") / g(B0, "PC") : null;
  const end1 = pn1 ? pas(B1) / pn1 : null, end0 = pn0 ? pas(B0) / pn0 : null;
  const fm1 = g(B1, "B") - g(B1, "PC"), fm0 = g(B0, "B") - g(B0, "PC");
  const vtxt = (a, b) => { const v = varf(a, b); return v == null ? "" : `${v > 0 ? "+" : ""}${pctf(v).replace(" %", "%")} vs ${fecP}`; };
  const secciones = [];
  const nivBal = detalle ? 3 : 2, nivPg = detalle ? 1 : 0, nivE = detalle ? 2 : 1;
  if (sel.has("resumen")){
    const mExp = cn ? (P1.val.get("A.1") || 0) / cn : null, mNeto = cn ? res / cn : null;
    const puntos = [
      `Resultado ${H === 12 ? `del ejercicio ${Y}` : `de ${per.toLowerCase()}`}: ${eur(res)} €${mNeto != null ? `, margen neto del ${pPdf(mNeto)} sobre la cifra de negocios (${eur(cn)} €)` : ""}${mExp != null ? `; margen de explotación del ${pPdf(mExp)}` : ""}.`,
      `Endeudamiento (pasivo / patrimonio neto): ${ratioTxt(end1, 2, "x")} a ${fec}, frente a ${ratioTxt(end0, 2, "x")} a ${fecP}. Autonomía financiera: ${pPdf(aut1)} (${pPdf(aut0)} a ${fecP}).`,
      `Fondo de maniobra: ${eur(fm1)} € a ${fec}, frente a ${eur(fm0)} € a ${fecP} (${fm1 - fm0 >= 0 ? "aumenta" : "disminuye"} en ${eur(Math.abs(fm1 - fm0))} €).`,
      `Ratio de liquidez (activo corriente / pasivo corriente): ${ratioTxt(liq1)} a ${fec}, frente a ${ratioTxt(liq0)} a ${fecP}.`,
    ];
    if ((P1.val.get("20") || 0) === 0) puntos.push("No hay gasto ni ingreso por impuesto sobre beneficios registrado a la fecha de corte.");
    secciones.push({ tipo:"kpis", etiqueta:etiq, titulo:"Resumen Ejecutivo", tituloPuntos:"Datos del periodo", puntos, kpis:[
      { ic:"A", v:eurK(act1), lab:"Total activo", sub:vtxt(act1, act0), bien:null },
      { ic:"PN", v:eurK(pn1), lab:"Patrimonio neto", sub:vtxt(pn1, pn0), bien: pn1 >= pn0 },
      { ic:"R", v:eurK(res), lab:"Resultado del ejercicio", sub:`${per}${mNeto != null ? ` · margen ${pPdf(mNeto)}` : ""}`, bien: res >= 0 },
      { ic:"%", v:pPdf(aut1), lab:"Autonomía financiera", sub: aut1 != null && aut0 != null ? `${ppTxt(aut1 - aut0)} vs ${fecP}` : "", bien: aut1 != null && aut0 != null ? aut1 >= aut0 : null },
    ] });
  }
  const masa = (B, ids) => ids.map(id => ({ id, v:g(B, id), lab:(BAL.find(b => b.id === id) || {}).lab }));
  const compo = (titulo, centro, ids, colores) => {
    const filas = [], partes = [];
    ids.forEach((id, i) => {
      const b = BAL.find(x => x.id === id), v = g(B1, id);
      partes.push({ lab:b.lab.replace(/^[A-C]\)\s*/, ""), v, color:colores[i] });
      filas.push({ c:[b.lab, ePdf(v), pPdf(act1 ? v / act1 : null)], estilo:"grupo", niv:0 });
      const i0 = BAL.indexOf(b);
      for (let k = i0 + 1; k < BAL.length && BAL[k].niv > b.niv; k++){ const h = BAL[k]; if (h.niv !== b.niv + 1) continue; const w = g(B1, h.id); if (Math.abs(w) < 0.5) continue; filas.push({ c:[h.lab, ePdf(w), pPdf(act1 ? w / act1 : null)], niv:1 }); }
    });
    filas.push({ c:[centro, ePdf(act1), "100,0%"], estilo:"total", niv:0 });
    return { tipo:"donut", etiqueta:"Balance de situación", titulo, centro, total:eurK(act1), partes, cab:[["Concepto", fec, "%"]], filas, anchos:[100], fuente:7.2 };
  };
  if (sel.has("activo")) secciones.push(compo("Composición del Activo", "Total activo", ["A","B"], [[42,120,214],[235,104,52]]));
  if (sel.has("financ")) secciones.push(compo("Composición de la Financiación (PN y Pasivo)", "Total PN y pasivo", ["PN","PNC","PC"], [[42,120,214],[235,104,52],[27,175,122]]));
  if (sel.has("pyg")){
    const E = [{ anio:Y, lab:H === 12 ? String(Y) : `Ene-${MESES[H - 1]} ${Y}`, P:P1 }];
    if (carga(Y - 1) && D(Y - 1)) E.push({ anio:Y - 1, lab:H === 12 ? String(Y - 1) : `Ene-${MESES[H - 1]} ${Y - 1}`, P: pygPGC(importesPyg(Y - 1, 1, Math.min(H, hastaDe(Y - 1))), { como:comoDe(Y - 1) }) });
    const t = tablaCompPdf(datosCompPygE(E), true, nivPg, `Periodo ${per}`, "Cuenta de Pérdidas y Ganancias",
      (P1.val.get("20") || 0) === 0 ? "Nota: no hay provisión del impuesto sobre sociedades registrada a la fecha de corte." : "Ingresos en positivo y gastos entre paréntesis. % sobre el importe neto de la cifra de negocios.");
    const mExp = cn ? (P1.val.get("A.1") || 0) / cn : null, mFin = cn ? (P1.val.get("A.2") || 0) / cn : null, mNeto = cn ? res / cn : null;
    if (E.length === 1) t.lateral = { titulo:"Márgenes clave", items:[{ v:pPdf(mExp), lab:"Margen de explotación" }, { v:pPdf(mFin), lab:"Margen financiero" }, { v:pPdf(mNeto), lab:"Margen neto" }] };
    secciones.push(t);
  }
  if (sel.has("balance")) secciones.push(...partirBal(tablaCompPdf(datosCompBalE([{ anio:Y, lab:fec, B:B1 }, { anio:Y - 1, lab:fecP, B:B0 }]), false, nivBal, "Balance de situación", `Balance a ${fec}`, "Balance según el modelo normal del Plan General de Contabilidad. % sobre el total del activo."), detalle));
  if (sel.has("compBal")){ const a = (C.compBal || aniosBalance(H).slice(0, 3)); const E = a.slice().sort((x, y) => y - x).map(x => balanceDe(x, H)).filter(Boolean);
    secciones.push(...partirBal(tablaCompPdf(datosCompBalE(E), false, nivBal, "Comparativa de balances", `Balance: ${E.map(e => e.lab).join(" / ")}`, "Balance según el PGC. % sobre el total del activo de cada fecha; variación del año más reciente frente al anterior."), detalle)); }
  if (sel.has("compPyg")){ const a = (C.compPyg || cargados().slice(0, 3)); const E = a.slice().sort((x, y) => y - x).map(x => pygDe(x, H));
    secciones.push(tablaCompPdf(datosCompPygE(E), true, nivPg, "Comparativa de resultados", "Cuenta de Pérdidas y Ganancias comparada", "Ingresos en positivo y gastos entre paréntesis. % sobre el importe neto de la cifra de negocios de cada año.")); }
  if (sel.has("eoaf")){ const R = datosEoaf(C.eoafAnios || cargados().slice(0, 3)); secciones.push(tablaEoafPdf(R, nivE, R.cols.length > 1 ? `Periodos ${R.cols.map(c => c.lab).join(" · ")}` : `Periodo ${R.cols[0].lab}`)); }
  if (sel.has("ratios")){
    const flecha = (a, b, mejorSube) => a == null || b == null || Math.abs(a - b) < 1e-9 ? null : (a > b) === mejorSube;
    secciones.push({ tipo:"kpis", etiqueta:`Comparativa ${fec} vs ${fecP}`, titulo:"Ratios Financieros", oscuro:true, tituloPuntos:"Definiciones", kpis:[
      { ic:"L", v:ratioTxt(liq1), lab:"Ratio de liquidez (activo corriente / pasivo corriente)", ref:`${fecP}: ${ratioTxt(liq0)}`, sub: flecha(liq1, liq0, true) == null ? "" : liq1 > liq0 ? "Sube" : "Baja", bien:flecha(liq1, liq0, true) },
      { ic:"E", v:ratioTxt(end1, 2, "x"), lab:"Endeudamiento (pasivo / patrimonio neto)", ref:`${fecP}: ${ratioTxt(end0, 2, "x")}`, sub: flecha(end1, end0, false) == null ? "" : end1 > end0 ? "Sube" : "Baja", bien:flecha(end1, end0, false) },
      { ic:"%", v:pPdf(aut1), lab:"Autonomía financiera (patrimonio neto / total)", ref:`${fecP}: ${pPdf(aut0)}`, sub: aut1 != null && aut0 != null ? ppTxt(aut1 - aut0) : "", bien:flecha(aut1, aut0, true) },
      { ic:"FM", v:eurK(fm1), lab:"Fondo de maniobra (activo corriente - pasivo corriente)", ref:`${fecP}: ${eurK(fm0)}`, sub: Math.abs(fm1 - fm0) < 0.5 ? "" : `${fm1 > fm0 ? "Aumenta" : "Disminuye"} en ${eurK(Math.abs(fm1 - fm0))}`, bien:flecha(fm1, fm0, true) },
    ], puntos:[ "Ratios calculados con el balance según el PGC a cada fecha. Pasivo = pasivo no corriente + pasivo corriente.", "Fondo de maniobra negativo: parte del activo no corriente se financia con pasivo corriente." ].slice(0, fm1 < 0 ? 2 : 1) });
  }
  const meses = `${fechaLarga(Y, H)}`;
  await pdfInforme({ portada: sel.has("portada"), titulo: titulo || "Información Financiera", subtitulo:"Balance de Situación y Cuenta de Pérdidas y Ganancias", corte:`Cierre a ${meses}`,
    pie: pieTxt || "B10 — Información financiera confidencial", nombre:`B10 Informacion financiera ${Y}-${String(H).padStart(2,"0")}`, secciones });
}

const esPyg = c => /^[67]/.test(c);
// ================= Fondo de maniobra y NOF =================
// Balance PGC a fin de cada mes 0..H (0 = 31/12 del año anterior)
function balancesMes(Y, H){ const como = comoDe(Y); return Array.from({ length:H + 1 }, (_, i) => balancePGC(saldosA(Y, i), { como, cierreAnterior: i === 0 })); }
function seriesFM(Y, H){
  const B = bal(Y), s = { AC:Array(13).fill(0), PC:Array(13).fill(0), NOF:Array(13).fill(0), CAPEX:Array(13).fill(0), FP:Array(13).fill(0), END:Array(13).fill(0) };
  // Fondo de maniobra con el activo y el pasivo corriente del balance según el PGC
  balancesMes(Y, H).forEach((e, i) => { s.AC[i] = e.val.get("B") || 0; s.PC[i] = e.val.get("PC") || 0; });
  for (const [c, acu] of B.acu){
    const k = cta(Y, c);
    for (let i = 0; i <= 12; i++){
      const v = acu[i];
      const nof = (k.nof || "").replace(/\s+/g, "");
      if (nof.startsWith("1.")) s.NOF[i] += v; else if (nof.startsWith("2.")) s.CAPEX[i] += v; else if (nof.startsWith("3.")) s.FP[i] -= v; else if (nof.startsWith("4.")) s.END[i] -= v;
    }
  }
  s.FM = s.AC.map((x, i) => x - s.PC[i]);
  return s;
}
function grafico(box, titulo, series, etiquetas){
  const W = 760, Hh = 220, pl = 64, pr = 12, pt = 14, pb = 28;
  const todos = series.flatMap(s => s.vals), mn = Math.min(0, ...todos), mx = Math.max(0, ...todos), rng = (mx - mn) || 1;
  const x = i => pl + (W - pl - pr) * (etiquetas.length === 1 ? 0.5 : i / (etiquetas.length - 1)), y = v => pt + (Hh - pt - pb) * (1 - (v - mn) / rng);
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"); svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`); svg.setAttribute("class","cie-graf"); svg.setAttribute("role","img"); svg.setAttribute("aria-label", titulo);
  const mk = (t, at) => { const e = document.createElementNS(ns, t); for (const k in at) e.setAttribute(k, at[k]); svg.append(e); return e; };
  const paso = Math.pow(10, Math.floor(Math.log10(rng / 4))), st = [1,2,2.5,5,10].map(m => m * paso).find(m => rng / m <= 6) || paso * 10;
  for (let v = Math.ceil(mn / st) * st; v <= mx + 1e-6; v += st){ mk("line", { x1:pl, x2:W - pr, y1:y(v), y2:y(v), class: Math.abs(v) < 1e-6 ? "cero" : "rej" }); const t = mk("text", { x:pl - 6, y:y(v) + 4, "text-anchor":"end" }); t.textContent = Math.abs(v) < st / 2 ? "0" : (Math.abs(v) >= 1e6 ? (v / 1e6).toLocaleString("es-ES", { maximumFractionDigits:1 }) + " M" : Math.round(v / 1000).toLocaleString("es-ES") + " k"); }
  etiquetas.forEach((e, i) => { const t = mk("text", { x:x(i), y:Hh - 8, "text-anchor":"middle" }); t.textContent = e; });
  series.forEach((s, j) => {
    mk("polyline", { points: s.vals.map((v, i) => `${x(i)},${y(v)}`).join(" "), class:"l" + j, fill:"none" });
    s.vals.forEach((v, i) => { const c = mk("circle", { cx:x(i), cy:y(v), r:3.5, class:"p" + j }); const tt = document.createElementNS(ns, "title"); tt.textContent = `${s.lab} · ${etiquetas[i]}: ${eur(v)} €`; c.append(tt); });
  });
  const card = el("div","card cie-gcard"); card.append(el("h3","cie-h3", titulo));
  const ley = el("div","cie-ley"); series.forEach((s, j) => { const sp = el("span","s" + j, s.lab); ley.append(sp); }); card.append(ley, svg); box.append(card);
}
function tabFM(box, Y, H){
  const S = seriesFM(Y, H), ix = Array.from({ length:H + 1 }, (_, i) => i), et = ix.map(i => i ? mesTxt(i, Y) : "Apert.");
  const dl = (a, b, inv) => { const d = a - b; return { t:`${d > 0 ? "+" : ""}${eur(d) || "0"} € desde la apertura`, c: Math.abs(d) < 0.5 ? "" : (d > 0) !== !!inv ? "up" : "down" }; };
  const k = el("div","kpis");
  k.append(kpi(`Fondo de maniobra · ${MESES_L[H - 1]}`, eur(S.FM[H]) + " €", dl(S.FM[H], S.FM[0]), S.FM[H] < 0 ? "bad" : ""),
    kpi("NOF (necesidades operativas de fondos)", eur(S.NOF[H]) + " €", dl(S.NOF[H], S.NOF[0])),
    kpi("Capex (activo no corriente neto)", eur(S.CAPEX[H]) + " €", { t:`${S.CAPEX[H] - S.CAPEX[0] > 0 ? "+" : ""}${eur(S.CAPEX[H] - S.CAPEX[0])} € desde la apertura` }),
    kpi("Fondos propios", eur(S.FP[H]) + " €", dl(S.FP[H], S.FP[0])),
    kpi("Endeudamiento financiero", eur(S.END[H]) + " €", dl(S.END[H], S.END[0], true)));
  box.append(k);

  const acc = el("div","ctrl cie-sub"); const a2 = el("div","acc"); const defNiv = botonesPlegar(a2, "fm", 1); acc.append(el("span","hint","Grupos desplegables: pulsa ▸ para ver el detalle por cuenta."), a2); box.append(acc);
  // 1) Financiación de la compañía: aplicaciones (NOF + capex) y orígenes (fondos propios + endeudamiento)
  const B = bal(Y), hojas = [];
  const GR = { "1":["Aplicaciones","1. NOF (necesidades operativas de fondos)", 1], "2":["Aplicaciones","2. Capex (activo no corriente)", 1], "3":["Orígenes","3. Fondos propios", -1], "4":["Orígenes","4. Endeudamiento financiero", -1] };
  const agrPyg = new Map();
  for (const [c, acu] of B.acu){
    const kk = cta(Y, c), n = (kk.nof || "").trim().slice(0, 1), g = GR[n]; if (!g) continue;
    const v = [acu[0], acu[H], acu[H] - acu[0]].map(x => x * g[2]);
    if (esPyg(c)){ const key = "PYG"; const h = agrPyg.get(key); if (h){ h.vals = h.vals.map((x, i) => x + v[i]); } else { const x = { key, lab:"Resultado del ejercicio (grupos 6 y 7)", vals:v, ruta:[g[0], g[1], kk.n3 || "", kk.n4 || ""].filter(Boolean), click:() => irA("internos", "pyg"), titleClick:"Ver la cuenta de resultados" }; agrPyg.set(key, x); hojas.push(x); } continue; }
    hojas.push({ key:c, cuenta:c, lab:nomCta(c), vals:v, ruta:[g[0], g[1], kk.n3 || "", kk.n4 || ""].filter(Boolean), click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:g[2], apertura:true }) });
  }
  const { filas } = arbolDe(hojas.filter(h => h.vals.some(x => Math.abs(x) >= 0.5)), "fin");
  tablaArbol(box, "Financiación de la compañía (aplicaciones y orígenes)", [{ lab:"Apertura" }, { lab:`Fin de ${MESES_L[H - 1]}`, cls:"cie-acu" }, { lab:"Variación", fmt:"dif" }], filas, defNiv, { lab0:"Aplicaciones = orígenes" });
  // 2) Fondo de maniobra por meses (activo y pasivo corriente del balance según el PGC)
  const EB = balancesMes(Y, H), como = comoDe(Y), r2 = { filas:[] };
  const dentro = b => b.id === "B" || b.id.startsWith("B.") || b.id === "PC" || b.id.startsWith("PC.");
  const hojaB = new Set(BAL.filter((b, i) => !(BAL[i + 1] && BAL[i + 1].niv > b.niv)).map(b => b.id));
  for (const b of BAL.filter(dentro)){
    const v = ix.map(i => EB[i].val.get(b.id) || 0);
    if (b.niv > 1 && v.every(x => Math.abs(x) < 0.5)) continue;
    r2.filas.push({ key:"fmp|" + b.id, niv:b.niv - 1, lab:abrev(b.lab), labLargo:b.lab, vals:v, cls: b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null });
    if (!hojaB.has(b.id)) continue;
    const ctas = new Map(); EB.forEach((e, i) => { for (const x of e.det.get(b.id) || []){ const a = ctas.get(x.cuenta) || Array(H + 1).fill(0); a[i] += x.v; ctas.set(x.cuenta, a); } });
    const s2 = b.lado === "A" ? 1 : -1;
    for (const [c, a] of [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((x, y) => x[0].localeCompare(y[0])))
      r2.filas.push({ key:`fmp|${b.id}|${c}`, niv:b.niv, lab:nomCta(c) + (como.get(c) ? ` (tratada como ${como.get(c)})` : ""), vals:a, cls:"cie-lin", click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:s2, apertura:true }) });
  }
  r2.filas.push({ key:"fmcalc", niv:0, lab:"Fondo de maniobra (activo corriente − pasivo corriente)", vals:ix.map(i => S.FM[i]), cls:"cie-calc", calc:true });
  tablaArbol(box, "Fondo de maniobra por meses (balance según el PGC)", ix.map(i => ({ lab:et[i], cls: i === 0 ? "cie-acu" : null })), r2.filas, defNiv, { lab0:"Saldo a fin de mes" });
  box.append(el("p","hint","NOF = existencias, clientes, administraciones, tesorería y periodificaciones menos proveedores, acreedores y otras deudas no financieras (columna «Nof» de la hoja). Capex = inmovilizado neto. Aplicaciones (NOF + capex) = orígenes (fondos propios + endeudamiento). El fondo de maniobra se calcula con el activo y el pasivo corriente del balance según el PGC."));
}

// ================= Capex =================
function tabCapex(box, Y, H){
  const d = D(Y), B = bal(Y);
  // Movimientos sin la venta del inmueble (inversión real) y bajas por la venta
  const sinInm = new Map(), inm = new Map();
  for (const s of d.saldos){ if (s.tipo !== "E" || s.mes > H) continue; const m = s.inmueble ? inm : sinInm; m.set(s.cuenta, (m.get(s.cuenta) || 0) + s.importe); }
  const esANC = c => cta(Y, c).n2 === "1. ACTIVO NO CORRIENTE";
  let inv = 0, amo = 0, baja = 0;
  for (const [c, v] of sinInm) if (esANC(c) && /^2/.test(c)){ if (/^28/.test(c)) amo -= v; else if (/^2[0-3]/.test(c)) inv += v; }
  for (const [c, v] of inm) if (esANC(c) && /^2/.test(c)) baja -= v;
  const k = el("div","kpis"), per = `ene-${MESES[H - 1]} ${Y}`;
  k.append(kpi(`Inversión en inmovilizado ${per}`, eur(inv) + " €", { t:"altas netas en cuentas 20 a 23, sin la venta del inmueble" }),
    kpi(`Amortización acumulada del año`, eur(amo) + " €", { t:"aumento de las cuentas 28 (sin la venta)" }),
    kpi("Baja por la venta del inmueble", eur(baja) + " €", { t:"valor neto contable dado de baja" }));
  box.append(k);
  const ctl = el("div","ctrl cie-sub"); const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "capex", 2); ctl.append(el("span","hint","Movimientos del mes en las cuentas de activo no corriente (debe +)."), acc); box.append(ctl);
  const cols = [{ lab:"Apertura", cls:"cie-acu" }, ...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) })), { lab:"Movim. año", cls:"cie-acu" }, { lab:`Saldo ${MESES[H - 1]}`, cls:"cie-acu" }];
  // Apuntes del año (los mismos que usan las altas y bajas): al pulsar una cuenta se despliegan debajo; mientras se cargan, la cuenta abre su ventana
  const apL = (C.apInm || new Map()).get(`${Y}|${(carga(Y) || {}).carga}`);
  const apANC = Array.isArray(apL) ? apL.filter(x => x.mes <= H).reduce((m, x) => (m.get(x.cuenta) || m.set(x.cuenta, []).get(x.cuenta)).push(x) && m, new Map()) : null;
  const hojas = [];
  for (const [c, acu] of B.acu){
    if (!esANC(c)) continue; const kk = cta(Y, c), mov = B.mov.get(c);
    const v = [acu[0], ...mov.slice(1, H + 1), suma(mov, 1, H), acu[H]];
    if (v.every(x => Math.abs(x) < 0.5)) continue;
    const aps = apANC ? (apANC.get(c) || []) : null;
    hojas.push({ key:c, cuenta:c, lab:nomCta(c), vals:v, ruta:[kk.n3 || "Sin clasificar", kk.n4 || ""].filter(Boolean), nota: kk.capex || null,
      ...(aps && aps.length ? { apuntes:aps, signo:1 } : { click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:1, apertura:false }) }) });
  }
  const r0 = arbolDe(hojas, "capex"), total = r0.total;
  const filas = conApuntes(r0.filas, H + 3, m => [m, H + 1]); // apertura | meses | movim. año | saldo
  filas.push({ key:"tot", niv:0, lab:"Total activo no corriente", vals:total, cls:"cie-calc", calc:true });
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Activo no corriente" });
  altasBajas(box, Y, H);
}
// Apuntes desplegables bajo cada cuenta: las filas con «apuntes» llevan debajo una fila por apunte (fecha · asiento · texto)
// con su importe en las columnas que indica col(mes) (la del mes y la del total). n = número de columnas de la tabla.
const fFechaAp = (d, m) => { const x = String(d || ""); return /^\d{4}-\d{2}-\d{2}/.test(x) ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : MESES[m - 1]; };
function conApuntes(filas, n, col){
  return filas.flatMap(f => {
    if (!f.apuntes) return [f];
    const hijos = [...f.apuntes].sort((a, b) => String(a.fecha || a.mes).localeCompare(String(b.fecha || b.mes)) || String(a.asiento).localeCompare(String(b.asiento), "es", { numeric:true }))
      .map((x, i) => { const v = Array(n).fill(null); for (const c of col(x.mes)) v[c] = (f.signo || 1) * x.importe;
        return { key:f.key + "|ap" + i, niv:f.niv + 1, lab:`${fFechaAp(x.fecha, x.mes)} · as. ${x.asiento} · ${x.texto || "(sin texto)"}`, vals:v, cls:"cie-lin cie-apu" }; });
    return [{ ...f, apuntes:undefined }, ...hijos];
  });
}
// Altas y bajas del inmovilizado (cuentas 20 a 23) a partir de los apuntes:
// · Traspasos entre cuentas de inmovilizado (neto cero en el asiento): ni alta ni baja.
// · Baja real: abono en 20-23 cuyo asiento mueve también la amortización (28), un resultado por enajenación (67x/77x) o es de la venta del inmueble.
// · Anulación: abono sin lo anterior que casa con un cargo del año en la misma cuenta y por el mismo importe (retrocesiones, asientos anulados): se restan de las altas.
// · Corrección sin alta en el año: abono sin lo anterior y sin pareja (anula un asiento de otro año o reclasifica): se resta de las altas, a revisar.
function altasBajas(box, Y, H){
  const w = el("div"); box.append(w);
  const clave = `${Y}|${(carga(Y) || {}).carga}`;
  C.apInm = C.apInm || new Map();
  const ap = C.apInm.get(clave);
  if (!ap){
    w.append(el("div","card empty","Cargando las altas y bajas de inmovilizado…"));
    if (!C.apInmCargando){ C.apInmCargando = true;
      const q = (d, h) => paginar(() => fz().from("v_cierre_apuntes").select("mes,fecha,asiento,cuenta,texto,importe,inmueble").eq("anio", Y).eq("tipo","E").gte("cuenta", d).lt("cuenta", h).order("cuenta").order("mes"));
      Promise.all([q("200000000","300000000"), q("670000000","680000000"), q("770000000","780000000"), q("474000000","475000000")])
        .then(([a, b, c, d]) => { C.apInm.set(clave, [...a, ...b, ...c, ...d]); }).catch(e => { console.error(e); C.apInm.set(clave, { error:true }); }).finally(() => { C.apInmCargando = false; render(); });
    }
    return;
  }
  if (ap.error){ w.append(el("p","cie-aviso","No se han podido leer los apuntes de inmovilizado.")); return; }
  const esInm = c => /^2[0-3]/.test(c), esAm = c => /^28/.test(c), esRes = c => /^(67|77)/.test(c);
  const A = ap.filter(x => x.mes <= H), k = x => x.mes + "|" + x.asiento;
  const porAs = new Map(); for (const x of A){ const o = porAs.get(k(x)) || { n:0, d:0, h:0, am:false, res:false }; if (esInm(x.cuenta)){ o.n += x.importe; if (x.importe > 0) o.d++; else if (x.importe < 0) o.h++; } if (esAm(x.cuenta)) o.am = true; if (esRes(x.cuenta)) o.res = true; porAs.set(k(x), o); }
  const traspaso = new Set([...porAs].filter(([, o]) => o.d && o.h && Math.abs(o.n) < 0.5).map(([kk]) => kk));
  const inm = A.filter(x => esInm(x.cuenta) && !traspaso.has(k(x)));
  const cargos = inm.filter(x => x.importe > 0), abonos = inm.filter(x => x.importe < 0);
  const real = x => { const o = porAs.get(k(x)) || {}; return o.am || o.res || !!x.inmueble; };
  const bajas = abonos.filter(real), corr = abonos.filter(x => !real(x));
  // Emparejar cada corrección con un cargo de la misma cuenta y el mismo importe (el más cercano en fecha, sin repetir)
  const usados = new Set(), anul = [], sinPar = [];
  for (const x of corr){
    const cand = cargos.filter(y => !usados.has(y) && y.cuenta === x.cuenta && Math.abs(y.importe + x.importe) < 0.01).sort((a, b) => Math.abs(a.mes - x.mes) - Math.abs(b.mes - x.mes));
    if (cand.length){ usados.add(cand[0]); anul.push(x); } else sinPar.push(x);
  }
  const asBaja = new Set(bajas.map(k));
  const hojasDe = (lista, signo, pre) => {
    const m = new Map();
    for (const x of lista){ const a = m.get(x.cuenta) || Array(H + 1).fill(0); a[x.mes - 1] += signo * x.importe; a[H] += signo * x.importe; m.set(x.cuenta, a); }
    return [...m].filter(([, a]) => a.some(v => Math.abs(v) >= 0.5)).map(([c, a]) => { const kk = cta(Y, c); return { key:pre + c, cuenta:c, lab:nomCta(c) + (lista.some(x => x.cuenta === c && x.inmueble) ? " · venta del inmueble" : ""), vals:a, ruta:[kk.n3 || "Sin clasificar"], apuntes:lista.filter(x => x.cuenta === c), signo }; });
  };
  const cero = () => Array(H + 1).fill(0), tot = r => r.total.length ? r.total : cero();
  const bloque = (lista, signo, pre, lab, cls, labLargo) => { const r = arbolDe(hojasDe(lista, signo, pre), pre); const t = tot(r); return { t, filas: lista.length ? [{ key:pre + "|tot", niv:0, lab, labLargo, vals:t, cls }, ...conApuntes(r.filas.map(f => ({ ...f, niv:f.niv + 1 })), H + 1, m => [m - 1, H])] : [] }; };
  const cols = [...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) })), { lab:`Total ene-${MESES[H - 1]}`, cls:"cie-acu" }];
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "capexab", 1);
  const ctl = el("div","ctrl cie-sub"); ctl.append(el("h3",null,"Altas y bajas de inmovilizado"), acc); w.append(ctl);
  // Altas: brutas − anulaciones − correcciones = netas
  const bA = bloque(cargos, 1, "ab", "Altas brutas (cargos en 20-23)", "wk", "Altas brutas: cargos (debe) en las cuentas 20 a 23");
  const bN = bloque(anul, 1, "an", `Anulaciones de altas del año (${anul.length} apunte${anul.length === 1 ? "" : "s"})`, "wk", `Anulaciones de altas del año: retrocesiones y asientos anulados (${anul.length} apunte${anul.length === 1 ? "" : "s"})`);
  const bC = bloque(sinPar, 1, "ac", `Correcciones sin alta en el año (revisar ${sinPar.length})`, "wk cie-singrupo", `Correcciones sin alta en el año: anulan asientos de otros años o reclasifican (revisar: ${sinPar.length} apunte${sinPar.length === 1 ? "" : "s"})`);
  const netas = bA.t.map((v, i) => v + bN.t[i] + bC.t[i]);
  tablaArbol(w, "Altas", cols, [...bA.filas, ...bN.filas, ...bC.filas, { key:"alta|net", niv:0, lab:"Altas netas", vals:netas, cls:"cie-calc", calc:true }], defNiv, { lab0:"Altas de inmovilizado", tab:"capexab" });
  // Bajas reales: coste, amortización acumulada dada de baja y valor neto contable
  const bB = bloque(bajas, -1, "bc", "Coste dado de baja (abonos en 20-23)", "wk", "Coste dado de baja: abonos (haber) en las cuentas 20 a 23");
  const bAm = bloque(A.filter(x => esAm(x.cuenta) && x.importe > 0 && asBaja.has(k(x))), -1, "ba", "Amort. acumulada dada de baja (cargos en 28)", "wk", "Amortización acumulada dada de baja: cargos en la 28 de esos mismos asientos");
  tablaArbol(w, "Bajas", cols, [...bB.filas, ...bAm.filas, { key:"baja|vnc", niv:0, lab:"Valor neto contable de las bajas", vals:bB.t.map((v, i) => v + bAm.t[i]), cls:"cie-calc", calc:true }], defNiv, { lab0:"Bajas de inmovilizado", tab:"capexab" });
  w.append(el("p","hint", `Altas: cargos (debe) en las cuentas 20 a 23. Baja real: abono (haber) en 20-23 cuyo asiento mueve también la amortización acumulada (28) o un resultado por enajenación (671/771), o es de la venta del inmueble. Un abono que no es baja real es una corrección: si en el año hay un alta en la misma cuenta y por el mismo importe, se anulan entre sí (por ejemplo, una retrocesión); si no, se resta de las altas como corrección a revisar. No cuentan los traspasos entre cuentas de inmovilizado (${traspaso.size} asiento${traspaso.size === 1 ? "" : "s"}). Pulsa una cuenta para ver sus apuntes.`));
}

// ================= Deuda y gastos financieros =================
function tabDeuda(box, Y, H){
  const B = bal(Y);
  const deuda = [...B.acu].filter(([c]) => cta(Y, c).deuda1).map(([c, acu]) => ({ c, acu, k:cta(Y, c) }));
  const bancos = [...new Set(deuda.map(x => x.k.banco || "Sin entidad"))].sort((a, b) => a.localeCompare(b, "es"));
  C.bancos = C.bancos.filter(b => bancos.includes(b));
  const ctl = el("div","ctrl cie-sub");
  const sg = el("div","seg cie-bancos");
  for (const b of bancos){ const x = el("button", null, b); x.type = "button"; x.setAttribute("aria-pressed", String(C.bancos.includes(b))); x.addEventListener("click", () => { C.bancos = C.bancos.includes(b) ? C.bancos.filter(y => y !== b) : [...C.bancos, b]; render(); }); sg.append(x); }
  ctl.append(fld("Datos", seg([["acum","Acumulados"],["mensual","Mensuales"]], C.deuVista || "acum", v => { C.deuVista = v; render(); })));
  ctl.append(fld("Entidad financiera (sin selección = todas)", sg));
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "deuda", 1); ctl.append(acc); box.append(ctl);
  const mens = C.deuVista === "mensual";
  const sel = deuda.filter(x => !C.bancos.length || C.bancos.includes(x.k.banco || "Sin entidad"));
  const ix = Array.from({ length:H + 1 }, (_, i) => i);
  const tot = ix.map(i => -sel.reduce((s, x) => s + x.acu[i], 0));
  const k = el("div","kpis");
  const porTipo = t => -sel.filter(x => (x.k.deuda1 || "").trim() === t).reduce((s, x) => s + x.acu[H], 0);
  const dd = tot[H] - tot[0];
  k.append(kpi(`Deuda financiera · ${MESES_L[H - 1]}`, eur(tot[H]) + " €", { t:`${dd > 0 ? "+" : ""}${eur(dd)} € desde la apertura`, c: dd > 0 ? "down" : dd < 0 ? "up" : "" }),
    kpi("Circulante (pólizas, anticipos, confirming…)", eurK(porTipo("Circulante"))), kpi("Préstamos", eurK(porTipo("Prestamos"))), kpi("Deudas con socios", eurK(porTipo("Deudas con Socios"))));
  box.append(k);
  // Deuda: acumulados = saldo a fin de cada mes (con la apertura y la variación del año); mensuales = variación de cada mes
  const colsD = mens ? [...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y), fmt:"difInv" })), { lab:`Variación ene-${MESES[H - 1]}`, fmt:"difInv", cls:"cie-acu", title:"Menos deuda en verde" }]
    : [...ix.map(i => ({ lab: i ? mesTxt(i, Y) : "Apertura", cls: i === 0 || i === H ? "cie-acu" : null })), { lab:"Variación", fmt:"difInv", title:"Menos deuda en verde" }];
  const valsD = acu => { const v = ix.map(i => -acu[i]); return mens ? [...Array.from({ length:H }, (_, i) => v[i + 1] - v[i]), v[H] - v[0]] : [...v, v[H] - v[0]]; };
  const hojaD = (x, ruta) => ({ key:x.c, cuenta:x.c, lab:nomCta(x.c), vals:valsD(x.acu), ruta, click:() => dlgCuenta({ anio:Y, cuenta:x.c, hasta:H, signo:-1, apertura:true }) });
  const conSaldo = x => ix.some(i => Math.abs(x.acu[i]) >= 0.5);
  const hojas = sel.filter(conSaldo).map(x => hojaD(x, [(x.k.deuda1 || "").trim(), (x.k.deuda2 || "").trim(), x.k.banco || "Sin entidad"].filter(Boolean)));
  const r1 = arbolDe(hojas, "deu"); r1.filas.push({ key:"t", niv:0, lab:"Total deuda financiera", vals:r1.total || [], cls:"cie-calc", calc:true });
  tablaArbol(box, `Deuda por línea de financiación (${mens ? "variación de cada mes" : "saldo a fin de mes"})`, colsD, r1.filas, defNiv, { lab0:"Tipo · detalle · entidad" });
  const h2 = sel.filter(conSaldo).map(x => hojaD(x, [x.k.banco || "Sin entidad", (x.k.deuda1 || "").trim()].filter(Boolean)));
  const r2 = arbolDe(h2, "ent"); r2.filas.push({ key:"t", niv:0, lab:"Total", vals:r2.total || [], cls:"cie-calc", calc:true });
  tablaArbol(box, `Deuda por entidad financiera (${mens ? "variación de cada mes" : "saldo a fin de mes"})`, colsD, r2.filas, defNiv, { lab0:"Entidad · tipo" });

  // Gastos financieros: grupo J de la cuenta de resultados (mensuales o acumulados desde enero)
  const Yp = D(Y - 1) && carga(Y - 1) ? Y - 1 : null, P = pyg(Y), Pp = Yp ? pyg(Yp) : null, g = "J. Resultados financieros";
  const ctas = new Set(); for (const X of [P, Pp]) if (X) for (const [c, v] of X.cta) if (v.g1 === g) ctas.add(c);
  const cols = [...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) })), { lab:`Acum. ${Y}`, cls:"cie-acu" }];
  if (Yp) cols.push({ lab:`Acum. ${Yp}` }, { lab:"Var. %", fmt:"var" });
  const serie = a => [...Array.from({ length:H }, (_, i) => suma(a, mens ? i + 1 : 1, i + 1)), suma(a, 1, H)];
  const fila = key => { const a = P.m.get(key), b = Pp ? Pp.m.get(key) : null; const v = serie(a); if (Yp){ const y2 = suma(b, 1, H); v.push(y2, varf(v[H], y2)); } return v; };
  const hj = [...ctas].sort().map(c => ({ key:c, cuenta:c, lab:nomCta(c), vals:fila("C|" + c), ruta:[(P.cta.get(c) || (Pp && Pp.cta.get(c)) || {}).g2 || ""], click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:-1, pyg:true }) }));
  const r3 = arbolDe(hj, "fin");
  for (const f of r3.filas) if (f.niv === 0 && Yp){ f.vals = f.vals.slice(); f.vals[H + 2] = varf(f.vals[H], f.vals[H + 1]); }
  const tJ = fila("G|" + g); r3.filas.push({ key:"tJ", niv:0, lab:"Resultado financiero", vals:tJ, cls:"cie-calc", calc:true });
  // Coste de la deuda: gastos financieros (sin diferencias de cambio, cuentas 668) sobre la deuda financiera media del periodo (toda la deuda, sin filtro de entidad)
  const deudaT = ix.map(i => -deuda.reduce((s2, x) => s2 + x.acu[i], 0));
  const gfM = Array.from({ length:H }, (_, i) => -[...ctas].filter(c => /^66/.test(c) && !/^668/.test(c)).reduce((t, c) => t + suma(P.m.get("C|" + c), i + 1, i + 1), 0));
  const media = (d0, h0) => { let t = 0; for (let i = d0 - 1; i <= h0; i++) t += deudaT[i] * (i === d0 - 1 || i === h0 ? 0.5 : 1); return t / (h0 - d0 + 1); };
  const pc = (d0, h0) => { const m = media(d0, h0), gf = gfM.slice(d0 - 1, h0).reduce((a, b) => a + b, 0); return m ? gf / m : null; };
  const pMes = [...Array.from({ length:H }, (_, i) => pc(mens ? i + 1 : 1, i + 1)), pc(1, H)];
  const pAnu = [...Array.from({ length:H }, (_, i) => { const d0 = mens ? i + 1 : 1, x = pc(d0, i + 1); return x == null ? null : x * 12 / (i + 2 - d0); }), (() => { const x = pc(1, H); return x == null ? null : x * 12 / H; })()];
  const vacios = Yp ? [{ t:"" }, { t:"" }] : [];
  r3.filas.push({ key:"pgd", niv:0, lab:`% gastos financieros s/ deuda media (${mens ? "del mes" : "acumulado"})`, vals:[...pMes, ...vacios], fmt:"pct", cls:"cie-pct" },
    { key:"pgda", niv:0, lab:"% anualizado (coste medio de la deuda)", vals:[...pAnu, ...vacios], fmt:"pct", cls:"cie-pct" });
  tablaArbol(box, `Gastos e ingresos financieros (grupo J de la cuenta de resultados, ${mens ? "cada mes" : "acumulado desde enero"})`, cols, r3.filas, defNiv, { lab0:"Subgrupo · cuenta" });
  box.append(el("p","hint","Deuda en positivo (saldo acreedor). Acumulados: saldo a fin de cada mes y gastos acumulados desde enero; mensuales: variación de la deuda en cada mes (en verde si baja) y gastos de cada mes. Clasificación por tipo, detalle y entidad de las columnas «Tipo Deuda», «Detalle Deuda» y «Bancos» de la hoja. Gastos financieros en negativo, como en la cuenta de resultados. % gastos financieros s/ deuda = gastos financieros de las cuentas 66 sin las diferencias de cambio (668) / deuda financiera media del periodo (media de los saldos de inicio y fin de cada mes, toda la deuda aunque se filtre una entidad); el % anualizado lo lleva a 12 meses para compararlo con los tipos de interés."));
}

// ================= Desglose de una cuenta =================
function dialogo(id, titulo, sub, ancho){
  let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog","cie-dlg"); dlg.id = id; dlg.style.maxWidth = ancho || "1180px"; document.body.append(dlg);
  const f = el("div"); dlg.append(f); const h = el("div","cie-dlgh"); h.append(el("h2",null,titulo)); const x = el("button","btn small","Cerrar"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(x); f.append(h);
  if (sub) f.append(el("p","sub",sub)); dlg.addEventListener("close", () => dlg.remove()); return { dlg, f };
}
// o: { anio, cuenta, hasta, signo (−1 PyG / pasivo), pyg (aplica el filtro del inmueble), apertura (incluye el saldo de apertura) }
async function dlgCuenta(o){
  const nom = nomCta(o.cuenta), d = D(o.anio);
  const nAp = d.saldos.filter(s => s.cuenta === o.cuenta && s.tipo === "E" && s.mes <= o.hasta).reduce((s, x) => s + (+x.apuntes || 0), 0);
  const st = { mes: nAp > 4000 ? o.hasta : 0, datos:new Map(), abiertos:new Set(), q:"" };
  const { dlg, f } = dialogo("dlgCieCta", nom, `${o.anio} · apuntes ${o.pyg ? "de la cuenta de resultados (gastos en negativo)" : o.signo < 0 ? "(saldo acreedor en positivo)" : "(debe en positivo)"}${o.pyg && !C.inm ? " · sin la venta del inmueble" : ""}.`, "1680px");
  const cuerpo = el("div"); f.append(cuerpo); dlg.showModal();
  const pinta = async () => {
    cuerpo.textContent = "";
    const bar = el("div","cie-dlgbar");
    const sm = el("select"); if (nAp <= 4000) sm.append(new Option(`Enero a ${MESES_L[o.hasta - 1]} (por meses)`, 0)); for (let m = 1; m <= o.hasta; m++) sm.append(new Option(MESES_L[m - 1], m)); sm.value = st.mes;
    sm.addEventListener("change", () => { st.mes = +sm.value; st.abiertos.clear(); pinta(); });
    const q = el("input"); q.type = "search"; q.placeholder = "Buscar proveedor, texto o asiento"; q.value = st.q; q.addEventListener("input", () => { st.q = q.value; clearTimeout(st.t); st.t = setTimeout(pinta, 250); });
    bar.append(fld("Periodo", sm), fld("Buscar", q));
    if (nAp > 4000) bar.append(el("span","hint", `La cuenta tiene ${nAp.toLocaleString("es-ES")} apuntes: se ven mes a mes.`));
    const exb = el("button","btn small","Exportar a Excel"); exb.type = "button"; exb.addEventListener("click", () => exportarVista(cuerpo, `${o.cuenta} ${o.anio}`)); bar.append(exb);
    cuerpo.append(bar);
    const k = String(st.mes);
    if (!st.datos.has(k)){
      cuerpo.append(el("p","hint","Cargando apuntes…"));
      try{
        const rows = await paginar(() => { let x = fz().from("v_cierre_apuntes").select("mes,fecha,asiento,texto,nombre,tipo,origen,importe,inmueble").eq("anio", o.anio).eq("cuenta", o.cuenta).eq("tipo","E"); x = st.mes ? x.eq("mes", st.mes) : x.lte("mes", o.hasta); return x.order("fecha").order("asiento"); });
        st.datos.set(k, rows.map(r => ({ ...r, v:(+r.importe || 0) * o.signo })));
      } catch(e){ console.error(e); cuerpo.lastChild.textContent = "No se han podido cargar los apuntes."; return; }
      return pinta();
    }
    let L = st.datos.get(k);
    const fuera = o.pyg && !C.inm ? L.filter(r => r.inmueble) : [];
    if (fuera.length) L = L.filter(r => !r.inmueble);
    const qq = st.q.trim().toLowerCase(); if (qq) L = L.filter(r => `${r.nombre || ""} ${r.texto || ""} ${r.asiento || ""}`.toLowerCase().includes(qq));
    const agrupa = rows => { const gm = new Map(); for (const r of rows){ const g = r.nombre || (r.origen === "Excel" ? "Ajustes Excel" : "(sin proveedor: por texto)"); if (!gm.has(g)) gm.set(g, []); gm.get(g).push(r); } return [...gm].map(([g, rs]) => ({ g, rs, s:rs.reduce((s, r) => s + r.v, 0) })).sort((a, b) => Math.abs(b.s) - Math.abs(a.s)); };
    const orden = agrupa(L);
    const meses = st.mes ? [st.mes] : Array.from({ length:o.hasta }, (_, i) => i + 1);
    const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl"); w.append(t);
    const hr = el("tr"); hr.append(el("th",null,"Proveedor / acreedor · apunte")); if (meses.length > 1) for (const m of meses) hr.append(el("th","n", mesTxt(m, o.anio))); hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const tot = Array(13).fill(0); for (const { rs } of orden) for (const r of rs) tot[r.mes] += r.v;
    // Filas por proveedor (desplegables a sus apuntes); pref separa el estado de cada año; ind = sangría
    const pintaGrupos = (lista, pref, ind) => {
      for (const { g, rs, s } of lista){
        const pm = Array(13).fill(0); for (const r of rs) pm[r.mes] += r.v;
        const kk = pref + g, ab = st.abiertos.has(kk), tr = el("tr","cie-n2"), td = el("td"); if (ind) td.style.paddingLeft = ind + "px";
        const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.addEventListener("click", () => { if (ab) st.abiertos.delete(kk); else st.abiertos.add(kk); pinta(); });
        td.append(b, document.createTextNode(g), el("small","cie-nota", `${rs.length} apunte${rs.length === 1 ? "" : "s"}`)); tr.append(td);
        if (meses.length > 1) for (const m of meses) tr.append(el("td","n", eur(pm[m])));
        tr.append(el("td","n cie-acu", eur(s))); tb.append(tr);
        if (ab){
          const MAX = 400;
          for (const r of rs.slice(0, MAX)){
            const tl = el("tr","cie-lin"), c0 = el("td"); c0.style.paddingLeft = (ind + 34) + "px";
            c0.append(el("span","cie-fec", fec(r.fecha)), el("span","cie-as", r.asiento || ""), document.createTextNode(" " + (r.texto || ""))); if (r.inmueble) c0.append(el("span","tag warn","venta inmueble"));
            tl.append(c0);
            if (meses.length > 1) for (const m of meses) tl.append(el("td","n", r.mes === m ? eur(r.v) : ""));
            tl.append(el("td","n cie-acu", eur(r.v))); tb.append(tl);
          }
          if (rs.length > MAX){ const tl = el("tr"), c = el("td","hint", `… y ${rs.length - MAX} apuntes más (usa el buscador o elige un mes).`); c.colSpan = meses.length + 2; tl.append(c); tb.append(tl); }
        }
      }
    };
    // Comparativa con el año anterior (desde la PyG comparativa N-1, sin buscador): fila del año actual arriba y del anterior debajo, ambas desplegables a sus proveedores; después las variaciones
    const Pc = o.cmp && !qq ? pyg(o.cmp) : null;
    const filaN = (lab, vals, total, cls, fmt, tog) => {
      const tr = el("tr", cls), td0 = el("td"); if (tog) td0.append(tog); td0.append(document.createTextNode(lab)); tr.append(td0);
      const celda = (v, extra) => { let txt = "", c = "n" + (extra || ""); if (v == null || !isFinite(v)) txt = ""; else if (fmt === "var"){ txt = (v > 0 ? "+" : "") + pctf(v); if (Math.abs(v) >= 0.0005) c += v > 0 ? " up" : " down"; } else if (fmt === "dif"){ txt = Math.abs(v) >= 0.5 ? (v > 0 ? "+" : "") + eur(v) : ""; if (Math.abs(v) >= 0.5) c += v > 0 ? " up" : " down"; } else txt = eur(v); return el("td", c, txt); };
      if (meses.length > 1) for (const m of meses) tr.append(celda(vals[m])); tr.append(celda(total, " cie-acu")); return tr;
    };
    const tog = (clave, def) => { const ab = st[clave] ?? def; const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.addEventListener("click", () => { st[clave] = !ab; pinta(); }); return [ab, b]; };
    const serie = (acum) => {
      const a = Array(13).fill(null), b = Array(13).fill(null);
      for (const m of meses){ const d0 = acum ? 1 : m; a[m] = 0; for (let x = d0; x <= m; x++) a[m] += tot[x]; b[m] = suma(Pc.m.get("C|" + o.cuenta), d0, m); }
      const d0T = acum || meses.length > 1 ? 1 : meses[0], hT = meses[meses.length - 1];
      let aT = 0; for (let x = d0T; x <= hT; x++) aT += tot[x]; const bT = suma(Pc.m.get("C|" + o.cuenta), d0T, hT);
      return { a, b, aT, bT, dif:a.map((v, i) => v == null ? null : v - b[i]), vr:a.map((v, i) => v == null ? null : varf(v, b[i])) };
    };
    const bloqueCmp = (tbody, acum) => {
      const S = serie(acum);
      tbody.append(filaN(acum ? `Acumulado ${o.anio}` : String(o.anio), S.a, S.aT, "wk"));
      tbody.append(filaN(acum ? `Acumulado ${o.cmp}` : String(o.cmp), S.b, S.bT, "wk"), filaN("Variación (€)", S.dif, S.aT - S.bT, null, "dif"), filaN("Variación (%)", S.vr, varf(S.aT, S.bT), null, "var"));
    };
    if (Pc){
      const S = serie(false);
      const [abY, tY] = tog("abY", true); tb.append(filaN(String(o.anio), S.a, S.aT, "wk", null, tY));
      if (abY) pintaGrupos(orden, "Y|", 22);
      const [abP, tP] = tog("abP", false); tb.append(filaN(String(o.cmp), S.b, S.bT, "wk", null, tP));
      if (abP){
        st.datosP = st.datosP || new Map();
        if (!st.datosP.has(k)){
          const tl = el("tr"), c = el("td","hint","Cargando los apuntes de " + o.cmp + "…"); c.colSpan = meses.length + 2; tl.append(c); tb.append(tl);
          paginar(() => { let x = fz().from("v_cierre_apuntes").select("mes,fecha,asiento,texto,nombre,tipo,origen,importe,inmueble").eq("anio", o.cmp).eq("cuenta", o.cuenta).eq("tipo","E"); x = st.mes ? x.eq("mes", st.mes) : x.lte("mes", o.hasta); return x.order("fecha").order("asiento"); })
            .then(rows => { st.datosP.set(k, rows.map(r => ({ ...r, v:(+r.importe || 0) * o.signo }))); }).catch(e => { console.error(e); st.datosP.set(k, []); }).finally(() => pinta());
        } else {
          let LP = st.datosP.get(k); if (o.pyg && !C.inm) LP = LP.filter(r => !r.inmueble);
          pintaGrupos(agrupa(LP), "P|", 22);
        }
      }
      tb.append(filaN("Variación (€)", S.dif, S.aT - S.bT, null, "dif"), filaN("Variación (%)", S.vr, varf(S.aT, S.bT), null, "var"));
    } else {
      pintaGrupos(orden, "", 0);
      const tf = el("tr","wk"); tf.append(el("td",null,"Total")); if (meses.length > 1) for (const m of meses) tf.append(el("td","n", eur(tot[m]))); tf.append(el("td","n cie-acu", eur(meses.reduce((s, m) => s + tot[m], 0)))); tb.append(tf);
    }
    if (!orden.length) cuerpo.append(el("p","hint","No hay apuntes" + (qq ? " con ese texto." : ".")));
    else {
      // Gráfico mensual (barras) y acumulado (líneas) frente al año anterior, como en Análisis de demanda
      const Yg = o.cmp || o.anio - 1, Pg = o.pyg && !qq && meses.length > 1 ? (o.cmp ? Pc : pyg(Yg)) : null;
      if (Pg){ const bb = Array(13).fill(0); for (const m of meses) bb[m] = suma(Pg.m.get("C|" + o.cuenta), m, m); cuerpo.append(graficoCmp(tot, bb, o.anio, Yg, o.hasta)); }
      cuerpo.append(w);
      // Mismo bloque con los datos acumulados desde enero, en una tabla aparte
      if (Pc && meses.length > 1){
        cuerpo.append(el("h3","cie-h3", `Acumulado desde enero: ${o.anio} frente a ${o.cmp}`));
        const w2 = el("div","tblwrap cie-wrap"), t2 = el("table","tbl fija cie-tbl"); w2.append(t2);
        const h2 = el("tr"); h2.append(el("th",null,"Acumulado a fin de")); for (const m of meses) h2.append(el("th","n", mesTxt(m, o.anio))); h2.append(el("th","n cie-acu","Total")); t2.createTHead().append(h2);
        const tb2 = el("tbody"); t2.append(tb2); bloqueCmp(tb2, true); cuerpo.append(w2);
      }
    }
    if (fuera.length) cuerpo.append(el("p","hint", `No se muestran ${fuera.length} apuntes de la venta del inmueble (${eur(fuera.reduce((s, r) => s + r.v, 0))} €): está excluida.`));
    textoCompleto(cuerpo);
  };
  pinta();
}

// Desglose mensual de una agrupación de la PyG analítica (grupo, subgrupo o grupo 629) comparado con el año anterior
function dlgGrupoCmp(Y, Yp, H, f){
  const P = pyg(Y), Pp = pyg(Yp);
  const key = f.grupo ? "G|" + f.grupo : f.key;
  const ctasDe = (g1, g2) => { const s = new Set(); for (const X of [P, Pp]) if (X) for (const [c, v] of X.cta) if (v.g1 === g1 && (g2 == null || v.g2 === g2)) s.add(c); return [...s].sort(); };
  // Filas de detalle: grupo → subgrupos → (agrupación de la 629, si la hay) → cuentas; subgrupo → (agrupación) → cuentas; grupo 629 → cuentas
  const nodosDe = ctas => {
    const porG = new Map(), sueltas = [];
    for (const c of ctas){ const gr = grupoDe(Y, c) || grupoDe(Yp, c) || (necesitaGrupo(c) ? "Sin agrupar" : null); if (gr){ if (!porG.has(gr)) porG.set(gr, []); porG.get(gr).push(c); } else sueltas.push(c); }
    const gs = [...porG.keys()].sort((a, b) => (a === "Sin agrupar") - (b === "Sin agrupar") || a.localeCompare(b, "es"));
    return [...gs.map(g => ({ lab:g, id:"A|" + g, hijos:porG.get(g).map(c => ({ cuenta:c })) })), ...sueltas.map(c => ({ cuenta:c }))];
  };
  let det;
  if (f.grupo){ const subs = new Set(); for (const X of [P, Pp]) if (X) for (const k of X.m.keys()) if (k.startsWith(`S|${f.grupo}|`)) subs.add(k.slice(f.grupo.length + 3)); det = [...subs].sort((a, b) => a.localeCompare(b, "es", { numeric:true })).map(s => ({ lab:s, id:`S|${f.grupo}|${s}`, key:`S|${f.grupo}|${s}`, hijos:nodosDe(ctasDe(f.grupo, s)) })); }
  else if (f.sumaDe) det = f.sumaDe.map(k => ({ cuenta:k.slice(2) }));
  else { const [, g1, g2] = f.key.split("|"); det = nodosDe(ctasDe(g1, g2)); }
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const valY = (k, d0, h) => suma(P.m.get(k), d0, h), valP = (k, d0, h) => suma(Pp.m.get(k), d0, h);
  const totY = (d0, h) => f.sumaDe ? f.sumaDe.reduce((t, k) => t + valY(k, d0, h), 0) : valY(key, d0, h);
  const totP = (d0, h) => f.sumaDe ? f.sumaDe.reduce((t, k) => t + valP(k, d0, h), 0) : valP(key, d0, h);
  const { dlg, f:cu } = dialogo("dlgCieGr", f.lab, `${Y} frente a ${Yp} · importes de la cuenta de resultados (gastos en negativo)${C.inm ? "" : " · sin la venta del inmueble"}. Pulsa una cuenta para ver sus apuntes.`, "1680px");
  const abiertos = new Set();
  const celda = (v, fmt, extra) => { let txt = "", c = "n" + (extra || ""); if (v == null || !isFinite(v)) txt = ""; else if (fmt === "var"){ txt = (v > 0 ? "+" : "") + pctf(v); if (Math.abs(v) >= 0.0005) c += v > 0 ? " up" : " down"; } else if (fmt === "dif"){ txt = Math.abs(v) >= 0.5 ? (v > 0 ? "+" : "") + eur(v) : ""; if (Math.abs(v) >= 0.5) c += v > 0 ? " up" : " down"; } else txt = eur(v); return el("td", c, txt); };
  const fila = (tb, lab, vals, total, cls, fmt, nodoLab) => { const tr = el("tr", cls); const td = el("td"); if (nodoLab) td.append(nodoLab); else td.append(document.createTextNode(lab)); tr.append(td); for (const m of meses) tr.append(celda(vals[m], fmt)); tr.append(celda(total, fmt, " cie-acu")); tb.append(tr); return tr; };
  const lnk = (c, pad) => { const sp = el("span"); if (pad) sp.style.paddingLeft = pad; const a = el("a","cie-lnk", nomCta(c)); a.title = nomCta(c); a.href = "#"; a.addEventListener("click", e => { e.preventDefault(); dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:-1, pyg:true, cmp:Yp }); }); sp.append(a); return sp; };
  const tabla = (acum) => {
    const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl"); w.append(t);
    const hr = el("tr"); hr.append(el("th",null, acum ? "Acumulado a fin de" : "Detalle")); for (const m of meses) hr.append(el("th","n", mesTxt(m, Y))); hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const rango = m => acum ? [1, m] : [m, m];
    // Detalle de un año (val = valores de ese año); pref separa el estado desplegado de cada año
    // Valor de un nodo: el de su clave o la suma de sus cuentas
    const cuentasDe = d => d.cuenta ? [d.cuenta] : d.hijos.flatMap(cuentasDe);
    const valN = (val, d, d0, h) => d.cuenta ? val("C|" + d.cuenta, d0, h) : d.key ? val(d.key, d0, h) : cuentasDe(d).reduce((t, c) => t + val("C|" + c, d0, h), 0);
    const detalle = (val, pref, lista = det, niv = 1) => {
      for (const d of lista){
        const v = Array(13).fill(null); for (const m of meses) v[m] = valN(val, d, m, m);
        const tot = valN(val, d, 1, H); if (v.every(x => !x) && !tot) continue;
        if (d.cuenta){ fila(tb, "", v, tot, "cie-lin", null, lnk(d.cuenta, (niv * 22) + "px")); continue; }
        const kk = pref + d.id, ab = abiertos.has(kk);
        const sp = el("span"); sp.style.paddingLeft = (niv * 22) + "px"; const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.addEventListener("click", () => { if (ab) abiertos.delete(kk); else abiertos.add(kk); pinta(); }); sp.append(b, document.createTextNode(d.lab));
        fila(tb, "", v, tot, niv === 1 ? "cie-n2" : "cie-n3", null, sp);
        if (ab) detalle(val, pref, d.hijos, niv + 1);
      }
    };
    const a = Array(13).fill(null), b = Array(13).fill(null); for (const m of meses){ const [d0, h] = rango(m); a[m] = totY(d0, h); b[m] = totP(d0, h); }
    const aT = totY(1, H), bT = totP(1, H);
    if (acum){ fila(tb, `Acumulado ${Y}`, a, aT, "wk"); fila(tb, `Acumulado ${Yp}`, b, bT, "wk"); }
    else {
      // Año actual arriba y anterior debajo, ambos desplegables a su detalle
      const cab = (anio, clave, def, vals, tot, val) => { const ab = abiertos.has(clave) ? true : abiertos.has("!" + clave) ? false : def; const sp = el("span"), bt = el("button","pto-tog", ab ? "▾" : "▸"); bt.type = "button"; bt.addEventListener("click", () => { abiertos.delete(clave); abiertos.delete("!" + clave); abiertos.add(ab ? "!" + clave : clave); pinta(); }); sp.append(bt, document.createTextNode(String(anio))); fila(tb, "", vals, tot, "wk", null, sp); if (ab) detalle(val, clave + "|"); };
      cab(Y, "Y", true, a, aT, valY); cab(Yp, "P", false, b, bT, valP);
    }
    fila(tb, "Variación (€)", a.map((v, i) => v == null ? null : v - b[i]), aT - bT, null, "dif");
    fila(tb, "Variación (%)", a.map((v, i) => v == null ? null : varf(v, b[i])), varf(aT, bT), null, "var");
    return w;
  };
  const cuerpo = el("div"); cu.append(cuerpo);
  let pinta = () => {
    cuerpo.textContent = "";
    const bar = el("div","cie-dlgbar"); const exb = el("button","btn small","Exportar a Excel"); exb.type = "button"; exb.addEventListener("click", () => exportarVista(cuerpo, `${f.lab} ${Y} frente a ${Yp}`)); bar.append(exb); cuerpo.append(bar);
    const ga = Array(13).fill(0), gb = Array(13).fill(0); for (const m of meses){ ga[m] = totY(m, m); gb[m] = totP(m, m); }
    cuerpo.append(graficoCmp(ga, gb, Y, Yp, H), tabla(false), el("h3","cie-h3", `Acumulado desde enero: ${Y} frente a ${Yp}`), tabla(true));
  };
  const pinta0 = pinta; pinta = () => { pinta0(); textoCompleto(cuerpo); };
  pinta(); dlg.showModal();
}
// Desgloses: la primera columna va en una sola línea (cortada con «…»); al pasar el ratón se ve el texto completo
function textoCompleto(raiz){ for (const td of raiz.querySelectorAll(".cie-tbl tbody td:first-child")) if (!td.title) td.title = td.textContent.replace(/\s+/g, " ").trim(); }
// Gráfico comparativo (como en Análisis de demanda): arriba barras por mes de los dos años; abajo el acumulado desde enero en líneas.
// Si los importes son gastos (negativos), se dibujan en positivo para leerlos como barras; con signos mezclados el eje incluye el cero.
function graficoCmp(a0, b0, Y, Yp, H){
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const tA = meses.reduce((t, m) => t + (a0[m] || 0), 0), tB = meses.reduce((t, m) => t + (b0[m] || 0), 0);
  const gasto = tA + tB < 0, sg = gasto ? -1 : 1, a = a0.map(v => sg * (v || 0)), b = b0.map(v => sg * (v || 0));
  const C1 = "var(--dem-azul, #7A1F2B)", C0 = "#B9B2AB", INK = "var(--ink-2, #555)", GRID = "var(--line, #E6E1DB)";
  const W = 1500, L = 76, R = 24, pw = W - L - R, n = H, cw = pw / n;
  const ca = [0], cb = [0]; for (const m of meses){ ca[m] = ca[m - 1] + a[m]; cb[m] = cb[m - 1] + b[m]; }
  const kf = v => { if (Math.abs(v) < 0.5) return "0"; const x = Math.abs(v); return x >= 1e6 ? (v / 1e6).toLocaleString("es-ES", { maximumFractionDigits:2 }) + " M" : x >= 1e3 ? Math.round(v / 1e3).toLocaleString("es-ES") + " k" : Math.round(v).toLocaleString("es-ES"); };
  const eje = (lo, hi) => { const span = Math.max(1, hi - lo), p = Math.pow(10, Math.floor(Math.log10(span))), q = span / p, st = (q <= 2 ? 0.5 : q <= 5 ? 1 : 2) * p; return { paso:st, lo:Math.floor(lo / st) * st, hi:Math.max(st, Math.ceil(hi / st) * st) }; };
  const vb = meses.flatMap(m => [a[m], b[m]]), vc = meses.flatMap(m => [ca[m], cb[m]]);
  const eB = eje(Math.min(0, ...vb), Math.max(0, ...vb)), eC = eje(Math.min(0, ...vc), Math.max(0, ...vc));
  const txt = (x, y, t, an = "middle", ex = "") => `<text x="${x}" y="${y}" text-anchor="${an}" font-size="11" fill="${INK}" ${ex}>${t}</text>`;
  const t1 = 34, h1 = 170, t2 = t1 + h1 + 56, h2 = 150, alto = t2 + h2 + 30;
  let s = "";
  const yb = v => t1 + h1 - ((v - eB.lo) / (eB.hi - eB.lo)) * h1, y0 = yb(0);
  for (let v = eB.lo; v <= eB.hi + 1e-9; v += eB.paso) s += `<line x1="${L}" x2="${L + pw}" y1="${yb(v)}" y2="${yb(v)}" stroke="${GRID}"/>` + txt(L - 8, yb(v) + 4, kf(v), "end");
  const bw = Math.min(26, (cw - 12) / 2);
  for (const m of meses){ const cx = L + (m - 0.5) * cw;
    const barra = (x, v, c) => `<rect x="${x}" y="${Math.min(yb(v), y0)}" width="${bw}" height="${Math.abs(yb(v) - y0)}" rx="3" fill="${c}"/>`;
    s += barra(cx - bw - 1, b[m], C0) + barra(cx + 1, a[m], C1) + txt(cx, t1 + h1 + 16, MESES[m - 1]); }
  s += `<line x1="${L}" x2="${L + pw}" y1="${y0}" y2="${y0}" stroke="${INK}"/>` + txt(L, t1 - 14, "Mensual" + (gasto ? " (gasto, en positivo)" : ""), "start", 'font-weight="700"');
  const yc = v => t2 + h2 - ((v - eC.lo) / (eC.hi - eC.lo)) * h2;
  for (let v = eC.lo; v <= eC.hi + 1e-9; v += eC.paso) s += `<line x1="${L}" x2="${L + pw}" y1="${yc(v)}" y2="${yc(v)}" stroke="${GRID}"/>` + txt(L - 8, yc(v) + 4, kf(v), "end");
  const pts = arr => meses.map(m => `${L + (m - 0.5) * cw},${yc(arr[m])}`).join(" ");
  s += `<polyline points="${pts(cb)}" fill="none" stroke="${C0}" stroke-width="2.5" stroke-dasharray="6 4"/><polyline points="${pts(ca)}" fill="none" stroke="${C1}" stroke-width="2.5"/>`;
  for (const m of meses){ const x = L + (m - 0.5) * cw;
    s += `<circle cx="${x}" cy="${yc(cb[m])}" r="4" fill="#fff" stroke="${C0}" stroke-width="2"/><circle cx="${x}" cy="${yc(ca[m])}" r="4" fill="${C1}" stroke="#fff" stroke-width="1.5"/>` + txt(x, t2 + h2 + 18, MESES[m - 1]); }
  s += txt(L, t2 - 14, "Acumulado desde enero" + (gasto ? " (gasto, en positivo)" : ""), "start", 'font-weight="700"');
  s += txt(L + (n - 0.5) * cw, yc(ca[n]) - 10, `${Y}: ${kf(ca[n])} €`, "end", 'font-weight="700"') + txt(L + (n - 0.5) * cw - 8, Math.min(yc(cb[n]) + 20, t2 + h2 - 6), `${Yp}: ${kf(cb[n])} €`, "end");
  for (const m of meses){ const x = L + (m - 1) * cw;
    s += `<rect class="dem-hit" data-m="${m}" data-k="m" x="${x}" y="${t1}" width="${cw}" height="${h1}" fill="transparent"/><rect class="dem-hit" data-m="${m}" data-k="c" x="${x}" y="${t2}" width="${cw}" height="${h2}" fill="transparent"/>`; }
  const lg = `<g transform="translate(${L + pw - 470},8)"><rect width="14" height="10" rx="2" fill="${C1}"/>${txt(20,9,`${Y} (barras)`,"start")}<rect x="104" width="14" height="10" rx="2" fill="${C0}"/>${txt(124,9,`${Yp} (barras)`,"start")}<line x1="212" x2="234" y1="5" y2="5" stroke="${C1}" stroke-width="2.5"/>${txt(240,9,`${Y} acumulado`,"start")}<line x1="342" x2="364" y1="5" y2="5" stroke="${C0}" stroke-width="2.5" stroke-dasharray="6 4"/>${txt(370,9,`${Yp} acumulado`,"start")}</g>`;
  s += `<line x1="0" x2="${W}" y1="${t1 + h1 + 30}" y2="${t1 + h1 + 30}" stroke="${GRID}"/>`; // separa el mensual del acumulado
  const w = el("div","dem-graf cie-grafbox");
  w.innerHTML = `<svg viewBox="0 0 ${W} ${alto}" width="100%" role="img" aria-label="Gráfico: ${Y} frente a ${Yp}, mensual y acumulado (los datos están en las tablas)" style="display:block">${lg}${s}</svg>`;
  // Ventanita con los importes reales (con su signo de la cuenta de resultados) del mes
  const tip = el("div","dem-tip"); tip.hidden = true; w.append(tip);
  w.addEventListener("mousemove", ev => {
    const r = ev.target.closest && ev.target.closest(".dem-hit"); if (!r){ tip.hidden = true; return; }
    const m = +r.dataset.m, ac = r.dataset.k === "c", va = sg * (ac ? ca[m] : a[m]), vbb = sg * (ac ? cb[m] : b[m]), v = varf(va, vbb);
    tip.textContent = ""; tip.append(el("b",null, ac ? `Acumulado a fin de ${MESES_L[m - 1].toLowerCase()}` : MESES_L[m - 1]));
    for (const [yy, vv, c] of [[Y, va, "c1"], [Yp, vbb, "c0"]]){ const d = el("div"); d.append(el("i", c), document.createTextNode(`${yy}: ${eur(vv)} €`)); tip.append(d); }
    if (v != null && isFinite(v)) tip.append(el("div", v > 0 ? "up" : v < 0 ? "down" : null, `Variación: ${va - vbb > 0 ? "+" : ""}${eur(va - vbb)} € (${v > 0 ? "+" : ""}${pctf(v)})`));
    tip.hidden = false;
    const bx = w.getBoundingClientRect(); let x = ev.clientX - bx.left + 14, y = ev.clientY - bx.top + 14;
    if (x + 260 > bx.width) x = ev.clientX - bx.left - 270; tip.style.left = x + "px"; tip.style.top = y + "px";
  });
  w.addEventListener("mouseleave", () => { tip.hidden = true; });
  return w;
}
// Asientos de la venta del inmueble de los años en pantalla
async function dlgInmueble(Y, Yp){
  const { dlg, f } = dialogo("dlgCieInm", "Asientos de la venta del inmueble", "Se detectan al cargar el fichero: los que tocan las cuentas 771 / 671 (resultado por venta de inmovilizado), los que hablan de la venta del inmueble o la nave, las facturas que esos asientos anulan o modifican y, si el fichero la tiene, la columna «Asiento vta inmueble». Al excluirlos se quitan todas sus líneas de la cuenta de resultados.", "980px");
  const cuerpo = el("div"); f.append(cuerpo); cuerpo.append(el("p","hint","Cargando…")); dlg.showModal();
  cuerpo.textContent = "";
  for (const a of [Y, Yp].filter(Boolean)){
    const c = carga(a), lst = (c && c.inmueble_asientos) || [], mot = (c && c.inmueble_motivo) || {};
    cuerpo.append(el("h3","cie-h3", `${a}: ${lst.length} asiento${lst.length === 1 ? "" : "s"}`));
    if (!lst.length) continue;
    let rows = [];
    try{ rows = await paginar(() => fz().from("v_cierre_apuntes").select("mes,fecha,asiento,cuenta,texto,importe").eq("anio", a).in("asiento", lst).order("fecha").order("asiento").order("cuenta")); }
    catch(e){ console.error(e); cuerpo.append(el("p","hint","No se han podido cargar.")); continue; }
    const w = el("div","tblwrap"), t = el("table","tbl cie-tbl cie-inmt"); w.append(t);
    const hr = el("tr"); for (const h of ["Fecha","Cuenta","Texto","Debe / haber","Efecto en resultados"]) hr.append(el("th", /Debe|Efecto/.test(h) ? "n" : null, h)); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb); let ant = null, totR = 0;
    for (const r of rows){
      if (r.asiento !== ant){ ant = r.asiento; const tr = el("tr","cie-n2"), td = el("td", null, `Asiento ${r.asiento}${mot[r.asiento] ? " · " + mot[r.asiento] : ""}`); td.colSpan = 5; tr.append(td); tb.append(tr); }
      const k = cta(a, r.cuenta), res = k.g1 ? -(+r.importe || 0) : null; if (res) totR += res;
      const tr = el("tr"); tr.append(el("td",null,fec(r.fecha)), el("td",null,nomCta(r.cuenta)), el("td",null,r.texto || ""), el("td","n", eur(+r.importe)), el("td","n", res == null ? "" : eur(res))); tb.append(tr);
    }
    const tf = el("tr","wk"); const c0 = el("td",null,"Efecto total en la cuenta de resultados"); c0.colSpan = 4; tf.append(c0, el("td","n", eur(totR))); tb.append(tf);
    cuerpo.append(w);
  }
}

// ================= Carga del fichero =================
function cargaBox(box){
  if (!puedeEd()) return;
  const d = el("details","card cargas"); d.style.marginTop = "18px"; if (!C.cargas || !C.cargas.length) d.open = true;
  d.append(el("summary",null,"Años y actualización de datos (fichero «Cierre AAAA.xlsx», hoja Combinar1)"));
  d.append(el("p","hint","Para añadir un año o actualizarlo, sube su fichero de cierre en Administración › Actualización de datos: el año sale de las fechas de los apuntes. Para quitar un año, pulsa «Eliminar» en la lista de abajo."));
  d.append(el("p","hint","Se lee la hoja «Combinar1» y se sustituyen todos los apuntes de ese año (los demás años no cambian). Los ejercicios cerrados (años anteriores ya cargados) quedan protegidos: para sustituirlos se pide confirmación. El fichero es grande: la lectura tarda unos segundos y la subida, uno o dos minutos. Se descarta el asiento «Cierre del ejercicio» y se marcan los asientos de la venta del inmueble."));
  const msg = C.msg || (C.msg = el("p","hint upmsg"));
  d.append(datosA("cierres"), msg);
  reglasBox(d);
  gruposBox(d);
  if (C.cargas && C.cargas.length){
    d.append(el("h4",null,"Años cargados"));
    const t = el("table","tbl cie-anios-t"), tb = el("tbody"); t.append(tb);
    for (const c of C.cargas){
      const cerrado = c.anio < new Date().getFullYear(), tr = el("tr");
      tr.append(el("td",null,`${cerrado ? "🔒 " : ""}${c.anio}${cerrado ? " (cerrado)" : ""}`),
        el("td",null,`${c.fichero || ""}, ${(+c.filas || 0).toLocaleString("es-ES")} apuntes, cargado el ${fec((c.cargado_en || "").slice(0,10))}${(c.avisos || []).length ? " · " + c.avisos.join(" ") : ""}`));
      // Último mes cerrado: lo marca el usuario; los meses posteriores no se muestran en ninguna pestaña
      const tdM = el("td"), sc = el("select"); sc.title = "Último mes cerrado: los meses posteriores no se muestran";
      for (let m = 1; m <= 12; m++) sc.append(new Option(`Cerrado hasta ${MESES_L[m - 1].toLowerCase()}`, m)); sc.value = c.hasta_mes || 12;
      sc.addEventListener("change", async () => {
        const v = +sc.value, { error } = await fz().from("cierre_cargas").update({ hasta_mes:v }).eq("anio", c.anio);
        if (error){ console.error(error); toast("No se ha podido guardar el último mes cerrado."); sc.value = c.hasta_mes || 12; return; }
        c.hasta_mes = v; if (C.anio === c.anio) C.hasta = v; toast(`${c.anio}: cerrado hasta ${MESES_L[v - 1].toLowerCase()}.`); render();
      });
      tdM.append(sc); tr.append(tdM);
      const td = el("td"), b = el("button","btn small danger",`Eliminar ${c.anio}`); b.type = "button"; b.addEventListener("click", () => dlgEliminarAnio(c)); td.append(b); tr.append(td); tb.append(tr);
    }
    d.append(t);
  }
  box.append(d);
}
// Eliminar un año: borra sus apuntes, la clasificación de sus cuentas y su carga. Hay que escribir el año para confirmar.
function dlgEliminarAnio(c){
  const cerrado = c.anio < new Date().getFullYear();
  const { dlg, f } = dialogo("dlgCieBorrar", `Eliminar el año ${c.anio}`, `Se borran los ${(+c.filas || 0).toLocaleString("es-ES")} apuntes de ${c.anio} (fichero «${c.fichero || ""}») y la clasificación de sus cuentas, en los cierres internos y en los oficiales. No se puede deshacer: para recuperarlo hay que volver a subir el fichero.${cerrado ? ` ${c.anio} es un ejercicio cerrado: sin él no hay comparativa con ${c.anio} ni balance de apertura de ${c.anio + 1} desde sus propios datos.` : ""} Las reglas de cuentas no se borran.`, "600px");
  const inp = el("input"); inp.placeholder = String(c.anio); inp.inputMode = "numeric";
  const bar = el("div","cie-dlgbar"); bar.append(fld(`Escribe ${c.anio} para confirmar`, inp)); f.append(bar);
  const msg = el("p","hint"); f.append(msg);
  const acts = el("div","actions"); const no = el("button","btn","Cancelar"), si = el("button","btn primary danger",`Eliminar ${c.anio}`); no.type = si.type = "button"; si.disabled = true; acts.append(no, si); f.append(acts);
  inp.addEventListener("input", () => { si.disabled = inp.value.trim() !== String(c.anio); });
  no.addEventListener("click", () => dlg.close());
  si.addEventListener("click", async () => {
    si.disabled = no.disabled = inp.disabled = true;
    try{
      // Primero la carga: los apuntes dejan de verse aunque el borrado de apuntes tarde
      msg.textContent = "Borrando la carga…"; let r = await fz().from("cierre_cargas").delete().eq("anio", c.anio); if (r.error) throw r.error;
      r = await fz().from("cierre_cuentas").delete().eq("anio", c.anio); if (r.error) throw r.error;
      for (let m = 1; m <= 12; m++){ msg.textContent = `Borrando los apuntes de ${MESES_L[m - 1]}…`; r = await fz().from("cierre_apuntes").delete().eq("anio", c.anio).eq("carga", c.carga).eq("mes", m); if (r.error) throw r.error; }   // los cierres provisionales del año se conservan
      toast(`Año ${c.anio} eliminado`); dlg.close();
      C.datos.clear(); C.cargas = null; if (C.anio === c.anio) C.anio = null; C.compBal = C.compPyg = C.eoafAnios = null; render();
    } catch(e){ console.error(e); msg.textContent = "No se ha podido eliminar: " + (e.message || "error") + ". Si la carga ya se ha borrado, el año no se ve; los apuntes que queden se limpian al volver a subir el fichero."; no.disabled = false; C.cargas = null; render(); }
  });
  dlg.showModal(); inp.focus();
}
// Reglas de cuentas (tabla cierre_reglas): se aplican en cada carga
async function leerReglas(){ const { data, error } = await fz().from("cierre_reglas").select("*").order("cuenta"); if (error) throw error; return C.reglas = data; }
// Apartado desplegable de «Años y actualización de datos»; recuerda si estaba abierto
function apartado(d, clave, titulo, abierto = false){
  const w = el("details","cie-reglas cie-apart"); d.append(w);
  C.secAb = C.secAb || new Map(); w.open = C.secAb.has(clave) ? C.secAb.get(clave) : abierto;
  const sm = el("summary"); sm.append(el("h4",null,titulo)); w.append(sm);
  w.addEventListener("toggle", () => C.secAb.set(clave, w.open));
  return w;
}
function reglasBox(d){
  const w = apartado(d, "reglas", `Reglas de cuentas${C.reglas ? ` (${C.reglas.length})` : ""}`);
  w.append(el("p","hint","Se aplican al cargar cada fichero: una regla nueva no cambia un año ya cargado hasta que se vuelve a subir su fichero. «Mover a»: los apuntes pasan a la otra cuenta (corrige un número erróneo). «Tratar como»: la cuenta conserva su número, pero toma la estructura del Excel y la partida del PGC de la otra cuenta. «Solo en el PGC»: la analítica no cambia; en el balance y la PyG oficiales se clasifica como la otra cuenta."));
  if (!C.reglas){ leerReglas().then(render).catch(e => { console.error(e); C.reglas = []; }); w.append(el("p","hint","Cargando…")); return; }
  if (!C.reglas.length){ w.append(el("p","hint","No hay reglas.")); return; }
  const t = el("table","tbl cie-tbl"); const hr = el("tr"); for (const h of ["Cuenta","Regla","Cuenta destino","Motivo",""]) hr.append(el("th",null,h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const r of C.reglas){
    const tr = el("tr"); tr.append(el("td",null,r.cuenta), el("td",null, r.tipo === "mover" ? "Mover a" : r.tipo === "pgc" ? "Solo en el PGC, como" : "Tratar como"), el("td",null,r.destino), el("td",null,r.nota || ""));
    const td = el("td"); const b = el("button","btn small","Quitar"); b.type = "button";
    b.addEventListener("click", async () => { const { error } = await fz().from("cierre_reglas").delete().eq("cuenta", r.cuenta); if (error){ toast("No se ha podido quitar la regla."); return; } toast(`Regla de la cuenta ${r.cuenta} quitada: se aplicará en la próxima carga.`); C.reglas = null; render(); });
    td.append(b); tr.append(td); tb.append(tr);
  }
  w.append(t);
}
// Mantenimiento de la agrupación de la 629 (tabla cierre_grupos). Se aplica al momento, sin volver a cargar ficheros.
const nombreEnAnios = c => { for (const x of (C.cargas || [])){ const n = cta(x.anio, c).nombre; if (n) return n.trim(); } return ""; };
const listaGrupos = () => [...new Set((C.grupos || new Map()).values())].sort((a, b) => a.localeCompare(b, "es"));
async function guardarGrupos(filas){
  const { error } = await fz().from("cierre_grupos").upsert(filas.map(f => ({ cuenta:f.cuenta, grupo:f.grupo, actualizado_en:new Date().toISOString() })));
  if (error){ console.error(error); toast("No se ha podido guardar la agrupación."); return false; }
  await leerGrupos(); return true;
}
function selGrupo(valor){
  const w = el("span","cie-selgr"); const sc = el("select"); sc.append(new Option("— elige —", ""));
  for (const g of listaGrupos()) sc.append(new Option(g, g)); sc.append(new Option("Nuevo grupo…", "_nuevo"));
  const nu = el("input"); nu.placeholder = "Nombre del grupo"; nu.style.display = "none";
  if (valor) sc.value = valor;
  sc.addEventListener("change", () => { nu.style.display = sc.value === "_nuevo" ? "" : "none"; if (sc.value === "_nuevo") nu.focus(); });
  w.append(sc, nu); w.valor = () => sc.value === "_nuevo" ? nu.value.trim() : sc.value; return w;
}
function gruposBox(d){
  const anios0 = (C.cargas || []).map(x => x.anio).filter(a => D(a)), pend0 = C.gruposError ? [] : sinGrupo(anios0);
  const w = apartado(d, "grupos", `Agrupación de la 629 (${(C.grupos || new Map()).size} cuentas${pend0.length ? `, ${pend0.length} sin agrupar` : ""})`, pend0.length > 0);
  w.append(el("p","hint","Grupo por encima de las cuentas contables en la cuenta de resultados analítica (cuentas 629 y 631). Se aplica al momento a todos los años, sin volver a cargar ficheros. Una cuenta que se trata como otra (regla «tratar como») toma el grupo de esa cuenta. Si aparece una cuenta nueva de estos grupos sin agrupación, sale en «Sin agrupar» y se avisa en la cuenta de resultados."));
  if (C.gruposError){ w.append(el("p","cie-aviso","No se ha podido leer la tabla cierre_grupos: ejecuta la migración 53 en Supabase.")); return; }
  const anios = (C.cargas || []).map(x => x.anio).filter(a => D(a));
  const pend = sinGrupo(anios);
  if (pend.length){
    const p = el("p","cie-aviso", `${pend.length === 1 ? "1 cuenta sin agrupación" : `${pend.length} cuentas sin agrupación`}: ${pend.map(([c]) => nomCta(c)).join("; ")}. `);
    const b = el("button","btn small","Asignar grupo"); b.type = "button"; b.addEventListener("click", () => dlgGrupos(pend.map(([c]) => c))); p.append(b); w.append(p);
  }
  const t = el("table","tbl cie-tbl"); const hr = el("tr"); for (const h of ["Cuenta","Descripción","Grupo",""]) hr.append(el("th",null,h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  // Cuentas agrupadas por grupo: cada grupo se despliega para ver y cambiar sus cuentas
  C.abGr = C.abGr || new Set();
  const porG = new Map(); for (const [c, g] of [...(C.grupos || new Map())].sort((x, y) => x[0].localeCompare(y[0]))){ if (!porG.has(g)) porG.set(g, []); porG.get(g).push(c); }
  const bar = el("div","acc"), gTodo = porG.size > 0 && [...porG.keys()].every(g => C.abGr.has(g)), bd = el("button","btn small", gTodo ? "Agrupar todo" : "Desplegar todo"); bd.type = "button";
  bd.addEventListener("click", () => { C.abGr = gTodo ? new Set() : new Set(porG.keys()); render(); });
  bar.append(bd); w.append(bar);
  for (const g of [...porG.keys()].sort((a, b) => a.localeCompare(b, "es"))){
    const ab = C.abGr.has(g), th = el("tr","wk cie-grrow"), tdh = el("td"); tdh.colSpan = 4;
    const tg = el("button","pto-tog", ab ? "▾" : "▸"); tg.type = "button"; tg.title = ab ? "Agrupar" : "Desplegar"; tg.setAttribute("aria-expanded", String(ab));
    tdh.append(tg, document.createTextNode(` ${g} (${porG.get(g).length} cuenta${porG.get(g).length === 1 ? "" : "s"})`)); th.append(tdh); tb.append(th);
    th.addEventListener("click", () => { if (ab) C.abGr.delete(g); else C.abGr.add(g); render(); });
    if (!ab) continue;
    for (const c of porG.get(g)) filaGrupo(tb, c, g);
  }
  // Fila para añadir una cuenta
  filaNuevaGrupo(tb);
  w.append(t);
}
function filaGrupo(tb, c, g){
  {
    const tr = el("tr"); tr.append(el("td","cie-ind",c), el("td",null,nombreEnAnios(c) || "—"));
    const tdG = el("td"), sg = selGrupo(g); tdG.append(sg);
    const tdB = el("td"); const bg = el("button","btn small","Guardar"), bq = el("button","btn small","Quitar"); bg.type = bq.type = "button";
    bg.addEventListener("click", async () => { const v = sg.valor(); if (!v){ toast("Elige o escribe un grupo."); return; } if (await guardarGrupos([{ cuenta:c, grupo:v }])){ toast(`Cuenta ${c} → ${v}.`); render(); } });
    bq.addEventListener("click", async () => { const { error } = await fz().from("cierre_grupos").delete().eq("cuenta", c); if (error){ toast("No se ha podido quitar."); return; } await leerGrupos(); toast(`Cuenta ${c} sin agrupación.`); render(); });
    tdB.append(bg, bq); tr.append(tdG, tdB); tb.append(tr);
  }
}
function filaNuevaGrupo(tb){
  const tr = el("tr"); const ic = el("input"); ic.placeholder = "Nº de cuenta (9 dígitos)"; ic.inputMode = "numeric"; ic.maxLength = 9;
  const nom = el("td","hint",""); ic.addEventListener("input", () => { nom.textContent = ic.value.length === 9 ? (nombreEnAnios(ic.value) || "no está en los años cargados") : ""; });
  const sg = selGrupo(""); const tdA = el("td"); const ba = el("button","btn small","Añadir"); ba.type = "button";
  ba.addEventListener("click", async () => { const c = ic.value.trim(), v = sg.valor(); if (!/^\d{9}$/.test(c)){ toast("La cuenta debe tener 9 dígitos."); return; } if (!v){ toast("Elige o escribe un grupo."); return; } if (await guardarGrupos([{ cuenta:c, grupo:v }])){ toast(`Cuenta ${c} → ${v}.`); render(); } });
  const td0 = el("td"); td0.append(ic); const td2 = el("td"); td2.append(sg); tdA.append(ba); tr.append(td0, nom, td2, tdA); tb.append(tr);
}
// Diálogo para asignar grupo a las cuentas que no lo tienen
function dlgGrupos(cuentas){
  const { dlg, f } = dialogo("dlgCieGrupos", "Asignar grupo a cuentas de la 629", "Elige el grupo de cada cuenta (o escribe uno nuevo). Se aplica al momento a todos los años.", "760px");
  const t = el("table","tbl cie-tbl"); const hr = el("tr"); for (const h of ["Cuenta","Grupo"]) hr.append(el("th",null,h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb); const sels = [];
  for (const c of cuentas){ const tr = el("tr"), td = el("td"), sg = selGrupo(""); td.append(sg); tr.append(el("td",null,nomCta(c)), td); tb.append(tr); sels.push([c, sg]); }
  const bar = el("div","cie-dlgbar"); const no = el("button","btn","Cancelar"), si = el("button","btn small","Guardar"); no.type = si.type = "button"; bar.append(no, si);
  f.append(t, bar);
  no.addEventListener("click", () => dlg.close());
  si.addEventListener("click", async () => {
    const filas = sels.map(([c, sg]) => ({ cuenta:c, grupo:sg.valor() })).filter(x => x.grupo);
    if (!filas.length){ toast("No has elegido ningún grupo."); return; }
    if (await guardarGrupos(filas)){ dlg.close(); toast(`${filas.length} cuenta${filas.length === 1 ? "" : "s"} agrupada${filas.length === 1 ? "" : "s"}.`); render(); }
  });
  dlg.showModal();
}
// Cuentas sin estructura: propone la cuenta más parecida y devuelve las reglas elegidas (o null si se cancela)
function dlgSinClasificar(lista){
  return new Promise(resolve => {
    const { dlg, f } = dialogo("dlgCieSin", "Cuentas que no están en la estructura", `El fichero trae ${lista.length} cuenta${lista.length === 1 ? "" : "s"} sin agrupación en «TABLA ESTRUCTURAS». Elige con qué cuenta se agrupa cada una (se propone la más parecida). La regla se guarda para las próximas cargas.`, "980px");
    const t = el("table","tbl cie-tbl"); const hr = el("tr"); for (const h of ["Cuenta","Importe del año","Regla","Cuenta"]) hr.append(el("th", h === "Importe del año" ? "n" : null, h)); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb); const sel = [];
    for (const x of lista){
      const tr = el("tr"); tr.append(el("td",null,`${x.cuenta} · ${x.nombre || ""}`), el("td","n", eur(x.importe)));
      const st = el("select"); st.append(new Option("Tratar como", "como"), new Option("Mover a", "mover"), new Option("Dejar sin estructura", ""));
      const sc = el("select"); for (const p of x.propuestas) sc.append(new Option(`${p.cuenta} · ${p.nombre}`, p.cuenta)); sc.append(new Option("Otra cuenta…", "_otra"));
      const ot = el("input"); ot.placeholder = "Nº de cuenta"; ot.style.display = x.propuestas.length ? "none" : ""; if (!x.propuestas.length) sc.value = "_otra";
      sc.addEventListener("change", () => { ot.style.display = sc.value === "_otra" ? "" : "none"; });
      st.addEventListener("change", () => { sc.disabled = ot.disabled = !st.value; });
      const td3 = el("td"); td3.append(st); const td4 = el("td"); td4.append(sc, ot); tr.append(td3, td4); tb.append(tr);
      sel.push({ x, st, sc, ot });
    }
    f.append(t);
    const bar = el("div","cie-dlgbar"); const ok = el("button","btn","Guardar y seguir con la carga"); const no = el("button","btn small","Cancelar la carga");
    ok.type = no.type = "button"; bar.append(ok, no); f.append(bar);
    let hecho = false;
    ok.addEventListener("click", () => {
      const reglas = [];
      for (const { x, st, sc, ot } of sel){ if (!st.value) continue; const d = sc.value === "_otra" ? ot.value.trim() : sc.value; if (!/^\d{3,}$/.test(d)){ toast(`Falta la cuenta destino de la ${x.cuenta}.`); return; }
        reglas.push({ cuenta:x.cuenta, tipo:st.value, destino:d, nota:`Al cargar: ${x.nombre || ""}`.trim() }); }
      hecho = true; dlg.close(); resolve(reglas);
    });
    no.addEventListener("click", () => { hecho = true; dlg.close(); resolve(null); });
    dlg.addEventListener("close", () => { if (!hecho) resolve(null); });
    dlg.showModal();
  });
}
// Ejercicio cerrado (año anterior al actual ya cargado): pide confirmación expresa antes de sustituirlo
function dlgEjercicioCerrado(anio, previa){
  return new Promise(resolve => {
    const { dlg, f } = dialogo("dlgCieCerrado", `Ejercicio ${anio} cerrado`, `El ejercicio ${anio} ya está cargado (${previa.fichero || "fichero sin nombre"}, ${fec((previa.cargado_en || "").slice(0,10))}) y es un año cerrado: sus datos son la base de la comparativa con el año anterior y del balance de apertura. Normalmente no hay que volver a cargarlo. Sustitúyelo solo si el cierre se ha rehecho o si has cambiado una regla de cuentas que deba aplicarse también a ${anio}.`, "620px");
    const bar = el("div","cie-dlgbar"); const no = el("button","btn","No cargar"); const si = el("button","btn small",`Sustituir ${anio} igualmente`);
    no.type = si.type = "button"; bar.append(no, si); f.append(bar);
    let hecho = false;
    no.addEventListener("click", () => { hecho = true; dlg.close(); resolve(false); });
    si.addEventListener("click", () => { hecho = true; dlg.close(); resolve(true); });
    dlg.addEventListener("close", () => { if (!hecho) resolve(false); });
    dlg.showModal();
  });
}
// Pregunta el último mes cerrado del año que se carga. Propuesta: el que ya tenía el año (si se recarga) o el detectado.
function dlgMesCerrado(anio, detectado, previa){
  return new Promise(resolve => {
    const hoy = new Date(), tope = anio === hoy.getFullYear() ? Math.max(1, hoy.getMonth()) : 12;
    const prop = Math.min(previa && previa.hasta_mes ? Math.min(previa.hasta_mes, detectado) : detectado, tope);
    const { dlg, f } = dialogo("dlgCieMes", `Último mes cerrado de ${anio}`, `El fichero trae apuntes hasta ${MESES_L[detectado - 1].toLowerCase()}${previa && previa.hasta_mes ? `; hasta ahora ${anio} estaba cerrado hasta ${MESES_L[previa.hasta_mes - 1].toLowerCase()}` : ""}. Indica el último mes contablemente cerrado: los meses posteriores no se mostrarán (sus datos se guardan igualmente y aparecerán cuando lo cambies en «Años…»).`, "620px");
    const sc = el("select"); for (let m = 1; m <= 12; m++) sc.append(new Option(MESES_L[m - 1], m)); sc.value = prop;
    f.append(fld("Último mes cerrado", sc));
    const bar = el("div","cie-dlgbar"); const no = el("button","btn","Cancelar la carga"), si = el("button","btn small","Continuar"); no.type = si.type = "button"; bar.append(no, si); f.append(bar);
    let hecho = false;
    no.addEventListener("click", () => { hecho = true; dlg.close(); resolve(null); });
    si.addEventListener("click", () => { hecho = true; dlg.close(); resolve(+sc.value); });
    dlg.addEventListener("close", () => { if (!hecho) resolve(null); });
    dlg.showModal();
  });
}
// o.prov: cierre provisional (Cierres provisionales): se guardan sus apuntes y su clasificación aparte, sin tocar el cierre vigente
// Subida desde Administración › Actualización de datos. Antes se leen los cierres cargados: protegen los ejercicios cerrados.
export async function subirCierre(file, msg, inp, o = {}){
  while (C.loading) await new Promise(r => setTimeout(r, 150));
  if (!C.cargas || C.error){ C.error = false; await cargarCargas(); }
  if (C.error) throw new Error("no se han podido leer los cierres ya cargados");
  return cargarFichero(file, msg, inp, o);
}
export const subirCierreProvisional = (file, msg, inp) => subirCierre(file, msg, inp, { prov:true, fin:provTrasCarga });
async function cargarFichero(file, msg, inp, o = {}){
  const set = t => { msg.textContent = t; pasoEspera(t); };
  let anio = null, carga = null;
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const buf = await file.arrayBuffer();
    const nombres = XLSX.read(buf, { type:"array", bookSheets:true }).SheetNames;
    const hoja = nombres.find(n => n.trim().toLowerCase() === "combinar1") || nombres.find(n => /^combinar/i.test(n.trim()));
    if (!hoja) throw new Error("El fichero no tiene la hoja «Combinar1».");
    set(`Leyendo la hoja «${hoja}»…`); await new Promise(r => setTimeout(r, 30));
    const wb = XLSX.read(buf, { type:"array", sheets:[hoja], dense:true, cellFormula:false, cellHTML:false, cellText:false, cellStyles:false });
    const filas = XLSX.utils.sheet_to_json(wb.Sheets[hoja], { header:1, raw:true, defval:null });
    let reglas = await leerReglas();
    let R = procesarCombinar(filas, reglas);
    if (R.sinClasificar.length){
      set(`Hay ${R.sinClasificar.length} cuenta(s) sin estructura: elige cómo agruparlas.`);
      const nuevas = await sinEspera(() => dlgSinClasificar(R.sinClasificar));
      if (nuevas === null){ set("Carga cancelada: no se ha cambiado nada."); inp.disabled = false; inp.value = ""; return; }
      if (nuevas.length){ const r = await fz().from("cierre_reglas").upsert(nuevas); if (r.error) throw r.error; reglas = await leerReglas(); R = procesarCombinar(filas, reglas); }
    }
    anio = R.anio;
    const previa = (C.cargas || []).find(c => +c.anio === +anio);
    if (!o.prov && previa && anio < new Date().getFullYear()){
      set(`El ejercicio ${anio} está cerrado y ya cargado.`);
      if (!await sinEspera(() => dlgEjercicioCerrado(anio, previa))){ set(`Carga cancelada: el ejercicio ${anio} no se ha tocado.`); inp.disabled = false; inp.value = ""; anio = null; return; }
    }
    // Último mes cerrado: se propone y el usuario lo confirma (la detección por volumen de apuntes no sabe si el mes está cerrado)
    const hasta = await sinEspera(() => dlgMesCerrado(anio, R.hasta, previa));
    if (!hasta){ set(`Carga cancelada: el ejercicio ${anio} no se ha tocado.`); inp.disabled = false; inp.value = ""; anio = null; return; }
    R.hasta = hasta;
    carga = Date.now();
    const A = R.apuntes;
    for (let i = 0; i < A.length; i += 2000){
      set(`Guardando apuntes de ${anio}: ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 2000, A.length).toLocaleString("es-ES")} de ${A.length.toLocaleString("es-ES")}…`);
      const r = await fz().from("cierre_apuntes").insert(A.slice(i, i + 2000).map(x => ({ ...x, carga }))); if (r.error) throw r.error;
    }
    if (o.prov){
      set("Guardando el cierre provisional…");
      const r = await fz().from("cierre_provisionales").insert({ carga, anio, fichero:file.name, hasta_mes:R.hasta, filas:A.length, inmueble_asientos:R.inmueble.asientos, inmueble_motivo:R.inmueble.motivo,
        cuentas:R.cuentas.map(({ anio:_, ...c }) => c), avisos:R.avisos, cargado_en:new Date().toISOString() });
      if (r.error) throw r.error;
      set(`Hecho: cierre provisional de ${anio} guardado (${A.length.toLocaleString("es-ES")} apuntes, hasta ${MESES_L[R.hasta - 1]}). El cierre vigente no ha cambiado. ${R.avisos.join(" ")}`);
      toast(`Cierre provisional de ${anio} guardado`);
      if (o.fin) o.fin(anio); inp.disabled = false; inp.value = ""; render(); return;
    }
    set("Guardando la clasificación de las cuentas…");
    let r = await fz().from("cierre_cuentas").delete().eq("anio", anio); if (r.error) throw r.error;
    r = await fz().from("cierre_cuentas").insert(R.cuentas); if (r.error) throw r.error;
    r = await fz().from("cierre_cargas").upsert({ anio, carga, fichero:file.name, hasta_mes:R.hasta, filas:A.length, inmueble_asientos:R.inmueble.asientos, inmueble_motivo:R.inmueble.motivo, avisos:R.avisos, cargado_en:new Date().toISOString() }); if (r.error) throw r.error;
    set("Borrando la carga anterior…");
    r = await fz().rpc("cierre_limpiar", { p_anio:anio }); if (r.error) console.warn(r.error);
    // Facturas con IVA español por cuenta y mes (hipótesis de IVA de Balance y tesorería): se calculan una vez aquí y se guardan (migración 92)
    set("Calculando las facturas con IVA…");
    r = await fz().rpc("cierre_calc_base_iva", { p_anio:anio }); if (r.error){ console.warn(r.error); R.avisos.push("No se han podido calcular las facturas con IVA (¿migración 92?): las hipótesis de IVA del balance previsional saldrán sin dato."); await fz().from("cierre_cargas").update({ avisos:R.avisos }).eq("anio", anio).eq("carga", carga); }
    // Préstamos: pendiente de cada cuadro (Financiación) frente al saldo contable al último mes cerrado
    try { const avc = await avisosCuadros(anio, R.hasta); if (avc.length){ R.avisos.push(...avc); await fz().from("cierre_cargas").update({ avisos:R.avisos }).eq("anio", anio).eq("carga", carga); } } catch(e){ console.warn("Aviso de cuadros", e); }
    set(`Hecho: ${A.length.toLocaleString("es-ES")} apuntes de ${anio} cargados, cerrado hasta ${MESES_L[R.hasta - 1]}. ${R.inmueble.asientos.length} asientos de la venta del inmueble. ${R.avisos.join(" ")}`);
    toast(`Cierre ${anio} actualizado`);
    C.datos.clear(); C.cargas = null; C.anio = anio; C.hasta = R.hasta; render();
  } catch(e){
    console.error(e); set("No se ha podido cargar: " + (e.message || "error"));
    if (anio && carga) await fz().from("cierre_apuntes").delete().eq("anio", anio).eq("carga", carga);
  }
  inp.disabled = false; inp.value = "";
}
