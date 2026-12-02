// APP B10 · Finanzas › Cierres mensuales
// Réplica del informe de Power BI «B10 Financiero» a partir de los asientos de la hoja «Combinar1» de «Cierre AAAA.xlsx»:
// cuenta de resultados analítica (mensual y comparativa con el año anterior, con o sin la venta del inmueble), balance,
// fondo de maniobra y NOF (financiación de la compañía), capex y deuda con gastos financieros.
// Datos en el esquema «finanzas» (migración 48). Permiso: «cierres».
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { procesarCombinar, pygAnio, calcColumna, PYG_GRUPOS, PYG_CALC, suma, balanceAnio, MESES, MESES_L } from "./cierres_calc.js";
import { BAL, PG, balancePGC, pygPGC } from "./cierres_pgc.js";

const C = { cargas:null, loading:false, datos:new Map(), cargando:new Set(), tab:"pyg", anio:null, hasta:null, vista:"mensual", inm:true,
  balVista:"saldo", bancos:[], ab:new Map(), def:{}, msg:null, pgcVista:"acum", pgcVacias:false, reglas:null };
const fz = () => sb.schema("finanzas");
const puedeEd = () => nivel("cierres") === "editar";
const TABS = [["pyg","Cuenta de resultados analítica"],["pygpgc","Pérdidas y ganancias (PGC)"],["balpgc","Balance (PGC)"],["balance","Balance por estructura"],["fm","Fondo de maniobra y NOF"],["capex","Capex"],["deuda","Deuda y financieros"]];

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
    if (data.length && (!C.anio || !data.some(c => c.anio === C.anio))){ C.anio = data[0].anio; C.hasta = data[0].hasta_mes || 12; }
  } catch(e){ console.error(e); toast("No se han podido cargar los cierres. ¿Está ejecutada la migración 48 y el esquema «finanzas» expuesto?"); C.cargas = []; C.error = true; }
  C.loading = false; render();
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
const pyg = (a, inm = C.inm) => { const d = D(a); if (!d) return null; const k = inm ? "con" : "sin"; return d.pyg[k] || (d.pyg[k] = pygAnio(d.saldos, d.cuentas, inm)); };
const bal = a => { const d = D(a); if (!d) return null; return d.bal || (d.bal = balanceAnio(d.saldos)); };
const cta = (a, c) => { const d = D(a); return (d && d.cuentas.get(c)) || {}; };
// Cuenta: nombre de este año o, si no está, del año anterior
const nomCta = c => { const x = cta(C.anio, c).nombre || cta(C.anio - 1, c).nombre || ""; return `${c} · ${x.trim()}`; };

// ---------- Árbol plegable ----------
// filas: { key, niv, lab, vals[], cls, fmt:"pct", click, nota } · los grupos se pliegan; abierto por defecto si niv < defNiv
const abierto = (key, niv, defNiv) => C.ab.has(key) ? C.ab.get(key) : niv < defNiv;
function tablaArbol(box, titulo, cols, filas, defNiv, opts = {}){
  if (titulo) box.append(el("h3","cie-h3", titulo));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl" + (opts.cls ? " " + opts.cls : "")); w.append(t);
  const th = t.createTHead();
  if (opts.grupos){ const tr = el("tr","cie-gr"); tr.append(el("th")); for (const g of opts.grupos){ const x = el("th","n", g.lab); x.colSpan = g.n; tr.append(x); } th.append(tr); }
  const hr = el("tr"); hr.append(el("th", null, opts.lab0 || "")); for (const c of cols){ const x = el("th","n" + (c.cls ? " " + c.cls : ""), c.lab); if (c.title) x.title = c.title; hr.append(x); } th.append(hr);
  const tb = el("tbody"); t.append(tb);
  let oculto = null;
  filas.forEach((f, i) => {
    const niv = f.niv || 0;
    if (oculto != null && niv > oculto) return; oculto = null;
    const hijos = !f.calc && filas[i + 1] && (filas[i + 1].niv || 0) > niv;
    const ab = hijos ? (C.ab.has(f.key) ? C.ab.get(f.key) : f.abrir != null && opts.tab && C.def[opts.tab] == null ? f.abrir : niv < defNiv) : true;
    const tr = el("tr", f.cls || null), td = el("td"); td.style.paddingLeft = (8 + 16 * niv) + "px";
    if (hijos){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Plegar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab));
      b.addEventListener("click", () => { C.ab.set(f.key, !ab); render(); }); td.append(b); }
    else td.style.paddingLeft = (8 + 16 * niv + 24) + "px";
    if (f.click){ const a = el("a","cie-lnk", f.lab); a.href = "#"; a.title = f.titleClick || "Ver los apuntes"; a.addEventListener("click", e => { e.preventDefault(); f.click(); }); td.append(a); }
    else td.append(document.createTextNode(f.lab));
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
  box.append(w);
  return t;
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
  const d = el("button","btn small","Desplegar todo"); d.type = "button"; d.addEventListener("click", () => { C.ab = new Map(); C.def[tab] = 99; render(); });
  const p = el("button","btn small","Plegar todo"); p.type = "button"; p.addEventListener("click", () => { C.ab = new Map(); C.def[tab] = 0; render(); });
  acc.append(d, p); return C.def[tab] ?? defNiv;
}
const seg = (opts, val, on) => { const s = el("div","seg"); for (const [v, t, title] of opts){ const b = el("button", null, t); b.type = "button"; if (title) b.title = title; b.setAttribute("aria-pressed", String(val === v)); b.addEventListener("click", () => on(v)); s.append(b); } return s; };
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
const eurK = v => (eur(v) || "0") + " €";
const kpi = (t, v, s, cls) => { const d = el("div","kpi" + (cls ? " " + cls : "")); d.append(el("small",null,t), el("b",null,v)); if (s){ const x = el("span","delta" + (s.c ? " " + s.c : ""), s.t || s); d.append(x); } return d; };
const deltaTxt = (a, b, txt) => { const v = varf(a, b); return v == null ? { t:txt || "" } : { t:`${v > 0 ? "+" : ""}${pctf(v)} ${txt || ""}`.trim(), c: v > 0 ? "up" : v < 0 ? "down" : "" }; };

// ---------- Pantalla ----------
export function renderCierres(app){
  document.title = "Cierres mensuales";
  cabecera(app, "Cierres mensuales", "Cuenta de resultados analítica, balance, fondo de maniobra, capex y deuda a partir de los asientos contables (hoja Combinar1 del fichero de cierre).", { txt:"Finanzas" }, "cierres");
  const box = el("div","pad cie"); box.style.paddingBottom = "32px"; app.append(box);
  if (!C.cargas){ if (!C.loading) cargarCargas(); box.append(el("div","card empty","Cargando…")); return; }
  if (!C.cargas.length){
    box.append(el("div","card empty", C.error ? "No se han podido leer los cierres (revisa la migración 48)." : "Todavía no hay ningún cierre cargado. Sube el fichero «Cierre AAAA.xlsx» en «Actualizar datos»."));
    cargaBox(box); return;
  }
  const Y = C.anio, cY = carga(Y), H = C.hasta || (cY && cY.hasta_mes) || 12;
  for (const a of [Y, Y - 1]) if (carga(a) && !C.datos.has(a)) cargarAnio(a);

  // Controles generales
  const ctl = el("div","ctrl");
  const sa = el("select"); for (const c of C.cargas) sa.append(new Option(String(c.anio), c.anio)); sa.value = Y; sa.dataset.k = "cie-anio";
  sa.addEventListener("change", () => { C.anio = +sa.value; C.hasta = (carga(C.anio) || {}).hasta_mes || 12; render(); });
  const sm = el("select"); for (let m = 1; m <= 12; m++) sm.append(new Option(MESES_L[m - 1] + (cY && m === cY.hasta_mes ? " (último cerrado)" : ""), m)); sm.value = H; sm.dataset.k = "cie-mes";
  sm.addEventListener("change", () => { C.hasta = +sm.value; render(); });
  ctl.append(fld("Año", sa), fld("Hasta el mes de", sm));
  const acc = el("div","acc");
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, `Cierre ${Y} ${(TABS.find(t => t[0] === C.tab) || [])[1]} ${MESES[H - 1]}`)); acc.append(ex);
  ctl.append(acc); box.append(ctl);
  if (cY) box.append(el("p","hint", `Datos del fichero «${cY.fichero || "Cierre " + Y}» (hoja Combinar1), cargado el ${fec((cY.cargado_en || "").slice(0,10))}: ${(+cY.filas || 0).toLocaleString("es-ES")} apuntes, cerrado hasta ${MESES_L[(cY.hasta_mes || 12) - 1]}. ${carga(Y - 1) ? `Se compara con ${Y - 1}.` : `No hay datos de ${Y - 1} para comparar: carga «Cierre ${Y - 1}.xlsx».`}`));

  const tabs = el("nav","tabs");
  for (const [k, t] of TABS){ const a = el("a",null,t); a.href = "#cierres"; if (C.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); C.tab = k; render(); }); tabs.append(a); }
  box.append(tabs);
  const cont = el("div","cie-cont"); box.append(cont);
  if (!D(Y) || (carga(Y - 1) && !D(Y - 1))){ cont.append(el("div","card empty","Cargando los saldos…")); cargaBox(box); return; }
  if (C.tab === "balance") tabBalance(cont, Y, H);
  else if (C.tab === "balpgc") tabBalPGC(cont, Y, H);
  else if (C.tab === "pygpgc") tabPygPGC(cont, Y, H);
  else if (C.tab === "fm") tabFM(cont, Y, H);
  else if (C.tab === "capex") tabCapex(cont, Y, H);
  else if (C.tab === "deuda") tabDeuda(cont, Y, H);
  else tabPyg(cont, Y, H);
  cargaBox(box);
}

// ================= Cuenta de resultados =================
// Valor de una fila de la PyG en un periodo (a, d..h)
function filasPyg(Y, Yp){
  const P = pyg(Y), Pp = Yp ? pyg(Yp) : null;
  const claves = (pre) => { const s = new Set(); for (const X of [P, Pp]) if (X) for (const k of X.m.keys()) if (k.startsWith(pre)) s.add(k.slice(pre.length)); return s; };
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
        const ctas = new Set(); for (const X of [P, Pp]) if (X) for (const [c, v] of X.cta) if (v.g1 === g && v.g2 === s) ctas.add(c);
        for (const c of [...ctas].sort()) filas.push({ key:"C|" + c, niv:2, lab:nomCta(c), cuenta:c });
      }
    }
    PYG_CALC.filter(c => c.tras === L).forEach(calc);
  }
  return filas;
}
function tabPyg(box, Y, H){
  const Yp = D(Y - 1) && carga(Y - 1) ? Y - 1 : null;
  const ctl = el("div","ctrl cie-sub");
  ctl.append(fld("Vista", seg([["mensual","Mensual"],["comparativa", Yp ? `Comparativa con ${Yp}` : "Comparativa", Yp ? null : `No hay datos de ${Y - 1}`]], C.vista, v => { C.vista = v; render(); })));
  const nInm = new Set([...(carga(Y) || {}).inmueble_asientos || [], ...((Yp && carga(Yp) || {}).inmueble_asientos || [])]).size;
  const fi = fld("Venta del inmueble", seg([[true,"Incluida"],[false,"Excluida"]], C.inm, v => { C.inm = v; render(); }));
  fi.classList.add("cie-inm"); fi.classList.toggle("off", !C.inm); fi.title = "Asientos de la venta del inmueble (beneficio por venta de inmovilizado y sus facturas). Excluirlos deja la cuenta de resultados de la actividad.";
  ctl.append(fi);
  const vi = el("button","btn small", `Ver asientos (${nInm})`); vi.type = "button"; vi.addEventListener("click", () => dlgInmueble(Y, Yp)); ctl.append(vi);
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "pyg", 1); ctl.append(acc); box.append(ctl);

  // Indicadores del acumulado
  const col = (a, d, h, inm = C.inm) => { const P = pyg(a, inm); return P ? calcColumna(g => suma(P.m.get("G|" + g), d, h)) : null; };
  const v = col(Y, 1, H), vp = Yp ? col(Yp, 1, H) : null, vCon = col(Y, 1, H, true), vSin = col(Y, 1, H, false);
  const per = H === 1 ? `en ${MESES_L[0]}` : `ene-${MESES[H - 1]}`;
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
  if (C.vista === "comparativa" && Yp){
    cols = [{ a:Y, d:H, h:H, lab:mesTxt(H, Y) }, { a:Yp, d:H, h:H, lab:mesTxt(H, Yp) }, { tipo:"var", i:0, j:1, lab:"Var. %", fmt:"var" },
      { a:Y, d:1, h:H, lab:`Acum. ${Y}`, cls:"cie-acu" }, { a:Yp, d:1, h:H, lab:`Acum. ${Yp}` }, { tipo:"dif", i:3, j:4, lab:"Diferencia", fmt:"dif" }, { tipo:"var", i:3, j:4, lab:"Var. %", fmt:"var" },
      { tipo:"pcn", i:3, lab:"% s/ cifra", fmt:"pct", title:`% sobre la cifra de negocio acumulada de ${Y}` }];
    grupos = [{ lab:`${MESES_L[H - 1]}`, n:3 }, { lab:`Acumulado enero-${MESES_L[H - 1]}`, n:5 }];
  } else {
    cols = []; for (let m = 1; m <= H; m++) cols.push({ a:Y, d:m, h:m, lab:mesTxt(m, Y) });
    cols.push({ a:Y, d:1, h:H, lab:`Acum. ${Y}`, cls:"cie-acu" }); cols.push({ tipo:"pcn", i:H, lab:"% s/ cifra", fmt:"pct" });
    if (Yp){ cols.push({ a:Yp, d:1, h:H, lab:`Acum. ${Yp}`, title:`Mismo periodo de ${Yp}` }); cols.push({ tipo:"var", i:H, j:H + 2, lab:"Var. %", fmt:"var" }); }
  }
  const colCalc = cols.map(c => c.tipo ? null : col(c.a, c.d, c.h));
  const filas = filasPyg(Y, Yp);
  const valor = (f, c, i) => {
    if (f.calc) return colCalc[i] ? colCalc[i][f.calc.id] : null;
    const P = pyg(c.a); if (!P) return null;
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
    if (f.cuenta) f.click = () => dlgCuenta({ anio:Y, cuenta:f.cuenta, hasta:H, signo:-1, pyg:true });
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Cuenta de resultados analítica", grupos, cls:"cie-pyg" });
  // Cuentas de gastos e ingresos sin agrupación analítica en TABLA ESTRUCTURAS: no entran en la cuenta de resultados
  const sinG = new Map(); for (const x of D(Y).saldos) if (x.tipo === "E" && x.mes <= H && /^[67]/.test(x.cuenta) && !cta(Y, x.cuenta).g1 && (C.inm || !x.inmueble)) sinG.set(x.cuenta, (sinG.get(x.cuenta) || 0) - x.importe);
  const sg = [...sinG].filter(([, v]) => Math.abs(v) >= 0.5);
  if (sg.length) box.append(el("p","cie-aviso", `Cuentas de resultados sin agrupación analítica en «TABLA ESTRUCTURAS» (no salen arriba): ${sg.map(([c, v]) => `${nomCta(c)} (${eur(v)} €)`).join("; ")}. Asígnales G1/G2 en el Excel y vuelve a cargar el fichero.`));
  box.append(el("p","hint", "Importes en euros: ingresos en positivo y gastos en negativo (como «Importe PyG»). Los % de margen y costes son sobre la cifra de negocio; el EBITDA y el resultado, sobre los ingresos de explotación. Var. %: positivo = mejora el resultado. Pulsa una cuenta para ver los apuntes por proveedor y mes." + (C.inm ? "" : " Venta del inmueble EXCLUIDA: no cuentan los asientos de la venta (ni en este año ni en el de comparación).")));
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
  const cols = [{ lab:`${String(new Date(Date.UTC(Y, H, 0)).getUTCDate()).padStart(2,"0")}/${String(H).padStart(2,"0")}/${Y}`, cls:"cie-acu" }, { lab:`31/12/${Y - 1}` }];
  const E = [balancePGC(saldosA(Y, H), { como }), balancePGC(saldosA(Y, 0), { como, cierreAnterior:true })];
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
    filas.push({ key:"bp|" + b.id, niv:b.niv, lab:b.lab, vals:v, cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null, abrir:true });
    if (hojaNiv.has(b.id)){
      const ctas = new Map(); E.forEach((e, i) => { for (const x of e.det.get(b.id) || []){ const key = /^[67]/.test(x.cuenta) ? "PYG" : x.cuenta; const a = ctas.get(key) || [0, 0]; a[i] += x.v; ctas.set(key, a); } });
      const lst = [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((a, b) => a[0].localeCompare(b[0]));
      if (lst.length) filas[filas.length - 1].abrir = false;
      for (const [c, a] of lst) filas.push({ key:`bp|${b.id}|${c}`, niv:b.niv + 1, lab: c === "PYG" ? "Gastos e ingresos del periodo (grupos 6 y 7)" : nomCta(c) + (como.get(c) ? ` (tratada como ${como.get(c)})` : ""), vals:a, cls:"cie-lin",
        click: c === "PYG" ? () => { C.tab = "pygpgc"; render(); } : () => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo: BAL.find(x => x.id === b.id).lado === "A" ? 1 : -1, apertura:true }), titleClick: c === "PYG" ? "Ver la cuenta de pérdidas y ganancias" : null });
    }
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0:`Balance al cierre de ${MESES_L[H - 1]} de ${Y}`, tab:"balpgc", cls:"cie-pgc" });
  box.append(el("p","hint", "Balance según el modelo normal del Plan General de Contabilidad, clasificando cada cuenta por su número (no por las agrupaciones del Excel). Por su saldo: tesorería acreedora → deudas con entidades de crédito; 551 y 5525 deudoras → otros activos financieros y acreedoras → otros pasivos financieros. Las retenciones y pagos a cuenta (473) van con los activos por impuesto corriente. En los cierres intermedios el resultado del año anterior aún sin aplicar (cuenta 129) va en «Resultados de ejercicios anteriores» y el del periodo en «Resultado del ejercicio»; en la columna del 31 de diciembre, la 129 es el resultado de ese año. Incluye la venta del inmueble. Pulsa ▸ en una partida para ver sus cuentas."));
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
    filas.push({ key:"pp|" + r.id, niv:r.niv, lab:r.lab, vals:v, cls: r.suma ? "cie-calc" : r.niv === 0 ? "wk" : null, calc: !!r.suma, abrir: conSub.has(r.id) });
    if (r.suma || conSub.has(r.id)) continue;
    const ctas = new Map(); E.forEach((e, i) => { for (const x of e.det.get(r.id) || []){ const a = ctas.get(x.cuenta) || Array(nE).fill(0); a[i] += x.v; ctas.set(x.cuenta, a); } });
    const lst = [...ctas].filter(([, a]) => a.some(x => Math.abs(x) >= 0.5)).sort((a, b) => a[0].localeCompare(b[0]));
    if (lst.length) filas[filas.length - 1].abrir = false;
    const como = comoDe(Y);
    for (const [c, a] of lst){ const w = a.slice(); if (C.pgcVista !== "mensual" && Yp) w.push(a[0] - a[1], a[0] && a[1] ? (a[0] - a[1]) / Math.abs(a[1]) : null);
      filas.push({ key:`pp|${r.id}|${c}`, niv:r.niv + 1, lab:nomCta(c) + (como.get(c) ? ` (tratada como ${como.get(c)})` : ""), vals:w, cls:"cie-lin", click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:-1, pyg:true }) }); }
  }
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Cuenta de pérdidas y ganancias", tab:"pygpgc", cls:"cie-pgc" });
  box.append(el("p","hint","Cuenta de pérdidas y ganancias según el modelo normal del Plan General de Contabilidad, clasificando cada cuenta por su número (no por la analítica del Excel). Ingresos en positivo y gastos en negativo. Incluye la venta del inmueble (en la partida 11.b). Pulsa ▸ en una partida para ver sus cuentas."));
}

// ================= Balance =================
// Signo de presentación: activo en positivo (debe) y pasivo / patrimonio en positivo (haber)
const signoN1 = n1 => n1 === "PASIVO" ? -1 : 1;
const esPyg = c => /^[67]/.test(c);
function hojasBalance(Y, H, filtro, vals){
  const B = bal(Y), hojas = new Map();
  for (const [c, acu] of B.acu){
    const k = cta(Y, c); if (!filtro(k, c)) continue;
    const s = signoN1(k.n1), v = vals(acu, B.mov.get(c), c).map(x => x * s);
    const pg = esPyg(c), key = pg ? "PYG|" + (k.n4 || "") : c;
    const h = hojas.get(key);
    if (h){ h.vals = h.vals.map((x, i) => x + v[i]); continue; }
    hojas.set(key, { key, cuenta: pg ? null : c, lab: pg ? "Cuentas de gastos e ingresos (grupos 6 y 7)" : nomCta(c), vals:v, k,
      ruta:[k.n1 || "Sin clasificar", k.n2 || "", k.n3 || "", k.n4 || ""].filter(Boolean), titleClick: pg ? "Ver la cuenta de resultados" : null });
  }
  return [...hojas.values()].filter(h => h.vals.some(x => Math.abs(x) >= 0.5));
}
function tabBalance(box, Y, H){
  const ctl = el("div","ctrl cie-sub");
  ctl.append(fld("Ver", seg([["saldo","Saldos a fin de mes"],["mov","Movimientos del mes"]], C.balVista, v => { C.balVista = v; render(); })));
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "balance", 2); ctl.append(acc); box.append(ctl);
  const saldo = C.balVista === "saldo";
  const cols = saldo ? [{ lab:"Apertura", cls:"cie-acu" }, ...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) }))]
    : [...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) })), { lab:`Total ${Y}`, cls:"cie-acu" }];
  const vals = (acu, mov) => saldo ? acu.slice(0, H + 1) : [...mov.slice(1, H + 1), suma(mov, 1, H)];
  const hojas = hojasBalance(Y, H, () => true, vals);
  for (const h of hojas) h.click = h.cuenta ? () => dlgCuenta({ anio:Y, cuenta:h.cuenta, hasta:H, signo:signoN1(h.k.n1), apertura:true }) : () => { C.tab = "pyg"; render(); };
  const { filas } = arbolDe(hojas, "bal");
  // Comprobación: activo − pasivo (debe ser 0)
  const tA = filas.find(f => f.niv === 0 && f.lab === "ACTIVO"), tP = filas.find(f => f.niv === 0 && f.lab === "PASIVO");
  if (tA && tP){ const dif = tA.vals.map((x, i) => x - tP.vals[i]); const sinC = hojas.filter(h => h.ruta[0] === "Sin clasificar").map(h => h.cuenta || "grupos 6 y 7");
    filas.push({ key:"dif", niv:0, lab:"Diferencia activo − pasivo (comprobación)", nota: dif.some(x => Math.abs(x) >= 1) && sinC.length ? `cuentas sin clasificar en TABLA ESTRUCTURAS: ${sinC.join(", ")}` : null, vals:dif.map(x => Math.abs(x) < 1 ? { t:"0" } : x), cls:"cie-pct", calc:true }); }
  tablaArbol(box, null, cols, filas, defNiv, { lab0: saldo ? "Balance · saldo a fin de mes" : "Balance · movimiento del mes" });
  box.append(el("p","hint", "Activo en positivo (saldo deudor) y patrimonio neto y pasivo en positivo (saldo acreedor). «Resultado del ejercicio» = gastos e ingresos del año hasta cada mes (sin el asiento de cierre). Pulsa una cuenta para ver sus apuntes."));
}

// ================= Fondo de maniobra y NOF =================
function seriesFM(Y, H){
  const B = bal(Y), s = { AC:Array(13).fill(0), PC:Array(13).fill(0), NOF:Array(13).fill(0), CAPEX:Array(13).fill(0), FP:Array(13).fill(0), END:Array(13).fill(0) };
  for (const [c, acu] of B.acu){
    const k = cta(Y, c);
    for (let i = 0; i <= 12; i++){
      const v = acu[i];
      if (k.n2 === "2. ACTIVO CORRIENTE") s.AC[i] += v;
      if (k.n2 === "3. PASIVO CORRIENTE") s.PC[i] -= v;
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
  grafico(box, "Evolución mensual del fondo de maniobra y de las NOF", [{ lab:"Fondo de maniobra", vals:ix.map(i => S.FM[i]) }, { lab:"NOF", vals:ix.map(i => S.NOF[i]) }, { lab:"Endeudamiento", vals:ix.map(i => S.END[i]) }], et);

  const acc = el("div","ctrl cie-sub"); const a2 = el("div","acc"); const defNiv = botonesPlegar(a2, "fm", 1); acc.append(el("span","hint","Grupos desplegables: pulsa ▸ para ver el detalle por cuenta."), a2); box.append(acc);
  // 1) Financiación de la compañía: empleos (NOF + capex) y recursos (fondos propios + endeudamiento)
  const B = bal(Y), hojas = [];
  const GR = { "1":["Empleos","1. NOF (necesidades operativas de fondos)", 1], "2":["Empleos","2. Capex (activo no corriente)", 1], "3":["Recursos","3. Fondos propios", -1], "4":["Recursos","4. Endeudamiento financiero", -1] };
  const agrPyg = new Map();
  for (const [c, acu] of B.acu){
    const kk = cta(Y, c), n = (kk.nof || "").trim().slice(0, 1), g = GR[n]; if (!g) continue;
    const v = [acu[0], acu[H], acu[H] - acu[0]].map(x => x * g[2]);
    if (esPyg(c)){ const key = "PYG"; const h = agrPyg.get(key); if (h){ h.vals = h.vals.map((x, i) => x + v[i]); } else { const x = { key, lab:"Resultado del ejercicio (grupos 6 y 7)", vals:v, ruta:[g[0], g[1], kk.n3 || "", kk.n4 || ""].filter(Boolean), click:() => { C.tab = "pyg"; render(); }, titleClick:"Ver la cuenta de resultados" }; agrPyg.set(key, x); hojas.push(x); } continue; }
    hojas.push({ key:c, cuenta:c, lab:nomCta(c), vals:v, ruta:[g[0], g[1], kk.n3 || "", kk.n4 || ""].filter(Boolean), click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:g[2], apertura:true }) });
  }
  const { filas } = arbolDe(hojas.filter(h => h.vals.some(x => Math.abs(x) >= 0.5)), "fin");
  tablaArbol(box, "Financiación de la compañía (empleos y recursos)", [{ lab:"Apertura" }, { lab:`Fin de ${MESES_L[H - 1]}`, cls:"cie-acu" }, { lab:"Variación", fmt:"dif" }], filas, defNiv, { lab0:"Empleos = recursos" });
  // 2) Fondo de maniobra por meses
  const hf = [];
  for (const [c, acu] of B.acu){
    const kk = cta(Y, c); const ac = kk.n2 === "2. ACTIVO CORRIENTE", pc = kk.n2 === "3. PASIVO CORRIENTE"; if (!ac && !pc) continue;
    const s = ac ? 1 : -1; hf.push({ key:c, cuenta:c, lab:nomCta(c), vals:ix.map(i => acu[i] * s), ruta:[ac ? "Activo corriente" : "Pasivo corriente", kk.n3 || "", kk.n4 || ""].filter(Boolean), click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:s, apertura:true }) });
  }
  const r2 = arbolDe(hf.filter(h => h.vals.some(x => Math.abs(x) >= 0.5)), "fm");
  r2.filas.push({ key:"fmcalc", niv:0, lab:"Fondo de maniobra (activo corriente − pasivo corriente)", vals:ix.map(i => S.FM[i]), cls:"cie-calc", calc:true });
  tablaArbol(box, "Fondo de maniobra por meses", ix.map(i => ({ lab:et[i], cls: i === 0 ? "cie-acu" : null })), r2.filas, defNiv, { lab0:"Saldo a fin de mes" });
  box.append(el("p","hint","NOF = existencias, clientes, administraciones, tesorería y periodificaciones menos proveedores, acreedores y otras deudas no financieras (columna «Nof» de la hoja). Capex = inmovilizado neto. Empleos (NOF + capex) = recursos (fondos propios + endeudamiento)."));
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
  const hojas = [];
  for (const [c, acu] of B.acu){
    if (!esANC(c)) continue; const kk = cta(Y, c), mov = B.mov.get(c);
    const v = [acu[0], ...mov.slice(1, H + 1), suma(mov, 1, H), acu[H]];
    if (v.every(x => Math.abs(x) < 0.5)) continue;
    hojas.push({ key:c, cuenta:c, lab:nomCta(c), vals:v, ruta:[kk.n3 || "Sin clasificar", kk.n4 || ""].filter(Boolean), nota: kk.capex || null, click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:1, apertura:false }) });
  }
  const { filas, total } = arbolDe(hojas, "capex");
  filas.push({ key:"tot", niv:0, lab:"Total activo no corriente", vals:total, cls:"cie-calc", calc:true });
  tablaArbol(box, null, cols, filas, defNiv, { lab0:"Activo no corriente" });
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
  ctl.append(fld("Entidad financiera (sin selección = todas)", sg));
  const acc = el("div","acc"); const defNiv = botonesPlegar(acc, "deuda", 1); ctl.append(acc); box.append(ctl);
  const sel = deuda.filter(x => !C.bancos.length || C.bancos.includes(x.k.banco || "Sin entidad"));
  const ix = Array.from({ length:H + 1 }, (_, i) => i);
  const tot = ix.map(i => -sel.reduce((s, x) => s + x.acu[i], 0));
  const k = el("div","kpis");
  const porTipo = t => -sel.filter(x => (x.k.deuda1 || "").trim() === t).reduce((s, x) => s + x.acu[H], 0);
  const dd = tot[H] - tot[0];
  k.append(kpi(`Deuda financiera · ${MESES_L[H - 1]}`, eur(tot[H]) + " €", { t:`${dd > 0 ? "+" : ""}${eur(dd)} € desde la apertura`, c: dd > 0 ? "down" : dd < 0 ? "up" : "" }),
    kpi("Circulante (pólizas, anticipos, confirming…)", eurK(porTipo("Circulante"))), kpi("Préstamos", eurK(porTipo("Prestamos"))), kpi("Deudas con socios", eurK(porTipo("Deudas con Socios"))));
  box.append(k);
  const hojas = sel.map(x => ({ key:x.c, cuenta:x.c, lab:nomCta(x.c), vals:ix.map(i => -x.acu[i]), ruta:[(x.k.deuda1 || "").trim(), (x.k.deuda2 || "").trim(), x.k.banco || "Sin entidad"].filter(Boolean),
    click:() => dlgCuenta({ anio:Y, cuenta:x.c, hasta:H, signo:-1, apertura:true }) })).filter(h => h.vals.some(v => Math.abs(v) >= 0.5));
  const r1 = arbolDe(hojas, "deu"); r1.filas.push({ key:"t", niv:0, lab:"Total deuda financiera", vals:r1.total || [], cls:"cie-calc", calc:true });
  tablaArbol(box, "Deuda por línea de financiación (saldo a fin de mes)", ix.map(i => ({ lab: i ? mesTxt(i, Y) : "Apertura", cls: i === 0 || i === H ? "cie-acu" : null })), r1.filas, defNiv, { lab0:"Tipo · detalle · entidad" });
  const h2 = sel.map(x => ({ key:x.c, cuenta:x.c, lab:nomCta(x.c), vals:[-x.acu[0], -x.acu[H], -(x.acu[H] - x.acu[0])], ruta:[x.k.banco || "Sin entidad", (x.k.deuda1 || "").trim()].filter(Boolean),
    click:() => dlgCuenta({ anio:Y, cuenta:x.c, hasta:H, signo:-1, apertura:true }) })).filter(h => h.vals.some(v => Math.abs(v) >= 0.5));
  const r2 = arbolDe(h2, "ent"); r2.filas.push({ key:"t", niv:0, lab:"Total", vals:r2.total || [], cls:"cie-calc", calc:true });
  tablaArbol(box, "Deuda por entidad financiera", [{ lab:"Apertura" }, { lab:`Fin de ${MESES_L[H - 1]}`, cls:"cie-acu" }, { lab:"Variación", fmt:"difInv", title:"Menos deuda en verde" }], r2.filas, 1, { lab0:"Entidad · tipo" });

  // Gastos financieros: grupo J de la cuenta de resultados
  const Yp = D(Y - 1) && carga(Y - 1) ? Y - 1 : null, P = pyg(Y), Pp = Yp ? pyg(Yp) : null, g = "J. Resultados financieros";
  const ctas = new Set(); for (const X of [P, Pp]) if (X) for (const [c, v] of X.cta) if (v.g1 === g) ctas.add(c);
  const cols = [...Array.from({ length:H }, (_, i) => ({ lab:mesTxt(i + 1, Y) })), { lab:`Acum. ${Y}`, cls:"cie-acu" }];
  if (Yp) cols.push({ lab:`Acum. ${Yp}` }, { lab:"Var. %", fmt:"var" });
  const fila = key => { const a = P.m.get(key), b = Pp ? Pp.m.get(key) : null; const v = [...Array.from({ length:H }, (_, i) => suma(a, i + 1, i + 1)), suma(a, 1, H)]; if (Yp){ const y2 = suma(b, 1, H); v.push(y2, varf(v[H], y2)); } return v; };
  const hj = [...ctas].sort().map(c => ({ key:c, cuenta:c, lab:nomCta(c), vals:fila("C|" + c), ruta:[(P.cta.get(c) || (Pp && Pp.cta.get(c)) || {}).g2 || ""], click:() => dlgCuenta({ anio:Y, cuenta:c, hasta:H, signo:-1, pyg:true }) }));
  const r3 = arbolDe(hj, "fin");
  for (const f of r3.filas) if (f.niv === 0 && Yp){ f.vals = f.vals.slice(); f.vals[H + 2] = varf(f.vals[H], f.vals[H + 1]); }
  const tJ = fila("G|" + g); r3.filas.push({ key:"tJ", niv:0, lab:"Resultado financiero", vals:tJ, cls:"cie-calc", calc:true });
  tablaArbol(box, "Gastos e ingresos financieros (grupo J de la cuenta de resultados)", cols, r3.filas, 1, { lab0:"Subgrupo · cuenta" });
  box.append(el("p","hint","Deuda en positivo (saldo acreedor). Clasificación por tipo, detalle y entidad de las columnas «Tipo Deuda», «Detalle Deuda» y «Bancos» de la hoja. Gastos financieros en negativo, como en la cuenta de resultados."));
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
  const { dlg, f } = dialogo("dlgCieCta", nom, `${o.anio} · apuntes ${o.pyg ? "de la cuenta de resultados (gastos en negativo)" : o.signo < 0 ? "(saldo acreedor en positivo)" : "(debe en positivo)"}${o.pyg && !C.inm ? " · sin la venta del inmueble" : ""}.`);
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
    const grupos = new Map(); for (const r of L){ const g = r.nombre || (r.origen === "Excel" ? "Ajustes Excel" : "(sin proveedor: por texto)"); if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(r); }
    const meses = st.mes ? [st.mes] : Array.from({ length:o.hasta }, (_, i) => i + 1);
    const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl"); w.append(t);
    const hr = el("tr"); hr.append(el("th",null,"Proveedor / acreedor · apunte")); if (meses.length > 1) for (const m of meses) hr.append(el("th","n", mesTxt(m, o.anio))); hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const tot = Array(13).fill(0);
    const orden = [...grupos].map(([g, rs]) => ({ g, rs, s:rs.reduce((s, r) => s + r.v, 0) })).sort((a, b) => Math.abs(b.s) - Math.abs(a.s));
    for (const { g, rs, s } of orden){
      const pm = Array(13).fill(0); for (const r of rs){ pm[r.mes] += r.v; tot[r.mes] += r.v; }
      const ab = st.abiertos.has(g), tr = el("tr","cie-n2"), td = el("td");
      const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.addEventListener("click", () => { if (ab) st.abiertos.delete(g); else st.abiertos.add(g); pinta(); });
      td.append(b, document.createTextNode(g), el("small","cie-nota", `${rs.length} apunte${rs.length === 1 ? "" : "s"}`)); tr.append(td);
      if (meses.length > 1) for (const m of meses) tr.append(el("td","n", eur(pm[m])));
      tr.append(el("td","n cie-acu", eur(s))); tb.append(tr);
      if (ab){
        const MAX = 400;
        for (const r of rs.slice(0, MAX)){
          const tl = el("tr","cie-lin"), c0 = el("td"); c0.style.paddingLeft = "34px";
          c0.append(el("span","cie-fec", fec(r.fecha)), el("span","cie-as", r.asiento || ""), document.createTextNode(" " + (r.texto || ""))); if (r.inmueble) c0.append(el("span","tag warn","venta inmueble"));
          tl.append(c0);
          if (meses.length > 1) for (const m of meses) tl.append(el("td","n", r.mes === m ? eur(r.v) : ""));
          tl.append(el("td","n cie-acu", eur(r.v))); tb.append(tl);
        }
        if (rs.length > MAX){ const tl = el("tr"), c = el("td","hint", `… y ${rs.length - MAX} apuntes más (usa el buscador o elige un mes).`); c.colSpan = meses.length + 2; tl.append(c); tb.append(tl); }
      }
    }
    const tf = el("tr","wk"); tf.append(el("td",null,"Total")); if (meses.length > 1) for (const m of meses) tf.append(el("td","n", eur(tot[m]))); tf.append(el("td","n cie-acu", eur(meses.reduce((s, m) => s + tot[m], 0)))); tb.append(tf);
    if (!orden.length) cuerpo.append(el("p","hint","No hay apuntes" + (qq ? " con ese texto." : ".")));
    else cuerpo.append(w);
    if (fuera.length) cuerpo.append(el("p","hint", `No se muestran ${fuera.length} apuntes de la venta del inmueble (${eur(fuera.reduce((s, r) => s + r.v, 0))} €): está excluida.`));
  };
  pinta();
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
  d.append(el("summary",null,"Actualizar datos (fichero «Cierre AAAA.xlsx», hoja Combinar1)"));
  d.append(el("p","hint","Elige el fichero de cierre de un año. Se lee la hoja «Combinar1» y se sustituyen todos los apuntes de ese año (los demás años no cambian). Los ejercicios cerrados (años anteriores ya cargados) quedan protegidos: para sustituirlos se pide confirmación. El fichero es grande: la lectura tarda unos segundos y la subida, uno o dos minutos. Se descarta el asiento «Cierre del ejercicio» y se marcan los asientos de la venta del inmueble."));
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm,.xlsb";
  const msg = C.msg || (C.msg = el("p","hint upmsg"));
  inp.addEventListener("change", () => { if (inp.files[0]) cargarFichero(inp.files[0], msg, inp); });
  d.append(inp, msg);
  reglasBox(d);
  if (C.cargas && C.cargas.length){ const ul = el("ul"); ul.style.cssText = "font-size:13px;color:var(--ink-2)"; for (const c of C.cargas) ul.append(el("li",null,`${c.anio < new Date().getFullYear() ? "🔒 " : ""}${c.anio}${c.anio < new Date().getFullYear() ? " (cerrado)" : ""}: ${c.fichero || ""}, ${(+c.filas || 0).toLocaleString("es-ES")} apuntes, cerrado hasta ${MESES_L[(c.hasta_mes || 12) - 1]}, cargado el ${fec((c.cargado_en || "").slice(0,10))}${(c.avisos || []).length ? " · " + c.avisos.join(" ") : ""}`)); d.append(ul); }
  box.append(d);
}
// Reglas de cuentas (tabla cierre_reglas): se aplican en cada carga
async function leerReglas(){ const { data, error } = await fz().from("cierre_reglas").select("*").order("cuenta"); if (error) throw error; return C.reglas = data; }
function reglasBox(d){
  const w = el("div","cie-reglas"); d.append(w);
  w.append(el("h4",null,"Reglas de cuentas"), el("p","hint","Se aplican al cargar cada fichero: una regla nueva no cambia un año ya cargado hasta que se vuelve a subir su fichero. «Mover a»: los apuntes pasan a la otra cuenta (corrige un número erróneo). «Tratar como»: la cuenta conserva su número, pero toma la estructura del Excel y la partida del PGC de la otra cuenta. «Solo en el PGC»: la analítica no cambia; en el balance y la PyG oficiales se clasifica como la otra cuenta."));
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
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; };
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
      const nuevas = await dlgSinClasificar(R.sinClasificar);
      if (nuevas === null){ set("Carga cancelada: no se ha cambiado nada."); inp.disabled = false; inp.value = ""; return; }
      if (nuevas.length){ const r = await fz().from("cierre_reglas").upsert(nuevas); if (r.error) throw r.error; reglas = await leerReglas(); R = procesarCombinar(filas, reglas); }
    }
    anio = R.anio;
    const previa = (C.cargas || []).find(c => +c.anio === +anio);
    if (previa && anio < new Date().getFullYear()){
      set(`El ejercicio ${anio} está cerrado y ya cargado.`);
      if (!await dlgEjercicioCerrado(anio, previa)){ set(`Carga cancelada: el ejercicio ${anio} no se ha tocado.`); inp.disabled = false; inp.value = ""; anio = null; return; }
    }
    carga = Date.now();
    const A = R.apuntes;
    for (let i = 0; i < A.length; i += 2000){
      set(`Guardando apuntes de ${anio}: ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 2000, A.length).toLocaleString("es-ES")} de ${A.length.toLocaleString("es-ES")}…`);
      const r = await fz().from("cierre_apuntes").insert(A.slice(i, i + 2000).map(x => ({ ...x, carga }))); if (r.error) throw r.error;
    }
    set("Guardando la clasificación de las cuentas…");
    let r = await fz().from("cierre_cuentas").delete().eq("anio", anio); if (r.error) throw r.error;
    r = await fz().from("cierre_cuentas").insert(R.cuentas); if (r.error) throw r.error;
    r = await fz().from("cierre_cargas").upsert({ anio, carga, fichero:file.name, hasta_mes:R.hasta, filas:A.length, inmueble_asientos:R.inmueble.asientos, inmueble_motivo:R.inmueble.motivo, avisos:R.avisos, cargado_en:new Date().toISOString() }); if (r.error) throw r.error;
    set("Borrando la carga anterior…");
    r = await fz().rpc("cierre_limpiar", { p_anio:anio }); if (r.error) console.warn(r.error);
    set(`Hecho: ${A.length.toLocaleString("es-ES")} apuntes de ${anio} cargados, cerrado hasta ${MESES_L[R.hasta - 1]}. ${R.inmueble.asientos.length} asientos de la venta del inmueble. ${R.avisos.join(" ")}`);
    toast(`Cierre ${anio} actualizado`);
    C.datos.clear(); C.cargas = null; C.anio = anio; C.hasta = R.hasta; render();
  } catch(e){
    console.error(e); set("No se ha podido cargar: " + (e.message || "error"));
    if (anio && carga) await fz().from("cierre_apuntes").delete().eq("anio", anio).eq("carga", carga);
  }
  inp.disabled = false; inp.value = "";
}
