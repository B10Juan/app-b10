// APP B10 · Finanzas › Inventario valorado
// Valoración del inventario al cierre de cada mes por Grupo contable › Familia de producto › referencia (ITEMID + CONFIGID),
// en unidades o en valor, con filtro de almacenes, búsqueda, orden por columna, análisis de diferencias entre dos cierres
// y el detalle de dónde sale el coste de cada referencia. Datos en el esquema «finanzas» (migración 59). Permiso: «inventario».
import { sb, ctx, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista, ddMulti } from "../util.js";

const MESES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const MESES_L = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
const ORD_GRUPO = ["Materias Primas","Producto Comercializado","Productos Fabricados","Producto Semi-Terminado","Otros","Moldes"];
const S = { cierres:null, lineas:null, loading:false, error:false, tab:"resumen", ver:"valor", desde:null, hasta:null,
  alm:[], q:"", f:{ grupo:[], familia:[], criterio:[] }, orden:{ col:"lab", dir:1 }, ab:new Map(), def:1, difA:null, difB:null, msg:null };
const fz = () => sb.schema("finanzas");
const puedeEd = () => nivel("inventario") === "editar";

// ---------- Formatos ----------
const mlab = k => `${MESES[+k.slice(5,7) - 1]}-${k.slice(2,4)}`;
const mlarga = k => `${MESES_L[+k.slice(5,7) - 1]} ${k.slice(0,4)}`;
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
// Miles con punto también en cifras de 4 dígitos (toLocaleString no los agrupa en español)
const num = (v, d = 0) => { if (v == null || !isFinite(v)) return ""; if (Math.abs(v) < 0.005) return "";
  const [e, dd] = Math.abs(v).toFixed(d).split("."); return (v < 0 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (dd ? "," + dd : ""); };
const fmtV = v => num(v, S.ver === "valor" ? 0 : 2);
const pctf = v => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";
const ordGrupo = g => { const i = ORD_GRUPO.indexOf(g); return i < 0 ? 99 : i; };

// ---------- Carga ----------
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
async function cargar(){
  S.loading = true;
  try{
    const { data, error } = await fz().from("inv_cierres").select("*").order("mes"); if (error) throw error;
    S.cierres = data;
    const L = await paginar(() => fz().from("v_inv_lineas").select("mes,searchkey,itemid,nombre,grupo,familia,almacen,uds,coste_unit,valor,criterio,origen,fecha_origen").order("mes").order("searchkey").order("almacen"));
    for (const x of L){ x.uds = +x.uds || 0; x.valor = +x.valor || 0; x.grupo = x.grupo || "(sin grupo)"; x.familia = x.familia || "(sin familia)"; x.almacen = x.almacen || "(sin almacén)"; }
    S.lineas = L;
    const ms = data.map(c => c.mes);
    if (ms.length){ if (!ms.includes(S.desde)) S.desde = ms[0]; if (!ms.includes(S.hasta)) S.hasta = ms[ms.length - 1];
      if (!ms.includes(S.difB)) S.difB = ms[ms.length - 1]; if (!ms.includes(S.difA)) S.difA = ms[Math.max(0, ms.length - 2)]; }
  } catch(e){ console.error(e); toast("No se ha podido leer el inventario. ¿Está ejecutada la migración 59?"); S.cierres = []; S.lineas = []; S.error = true; }
  S.loading = false; render();
}

// ---------- Agregación ----------
// Referencias con sus importes por mes (unidades y valor), aplicando almacenes y filtros
function referencias(){
  const almOk = x => !S.alm.length || S.alm.includes(x.almacen);
  const q = S.q.trim().toLowerCase();
  const refs = new Map();
  for (const x of S.lineas){
    if (!almOk(x)) continue;
    if (S.f.grupo.length && !S.f.grupo.includes(x.grupo)) continue;
    if (S.f.familia.length && !S.f.familia.includes(x.familia)) continue;
    if (q && !(x.searchkey + " " + (x.nombre || "")).toLowerCase().includes(q)) continue;
    let r = refs.get(x.searchkey);
    if (!r){ r = { k:x.searchkey, nombre:x.nombre, grupo:x.grupo, familia:x.familia, m:new Map(), crit:new Map() }; refs.set(x.searchkey, r); }
    const a = r.m.get(x.mes) || { u:0, v:0 }; a.u += x.uds; a.v += x.valor; r.m.set(x.mes, a);
    if (x.criterio) r.crit.set(x.mes, x.criterio);
  }
  if (S.f.criterio.length){ for (const [k, r] of refs){ const c = r.crit.get(S.hasta) || ""; if (!S.f.criterio.includes(c || "(sin criterio)")) refs.delete(k); } }
  return [...refs.values()];
}
const val = (acc, mes) => { const a = acc.get(mes); return a ? (S.ver === "valor" ? a.v : a.u) : 0; };
function arbol(refs){
  const raiz = { lab:"Total", hijos:new Map(), acc:new Map() };
  const sumar = (n, r) => { for (const [mes, a] of r.m){ const b = n.acc.get(mes) || { u:0, v:0 }; b.u += a.u; b.v += a.v; n.acc.set(mes, b); } };
  for (const r of refs){
    sumar(raiz, r);
    if (!raiz.hijos.has(r.grupo)) raiz.hijos.set(r.grupo, { lab:r.grupo, niv:0, hijos:new Map(), acc:new Map() });
    const g = raiz.hijos.get(r.grupo); sumar(g, r);
    if (!g.hijos.has(r.familia)) g.hijos.set(r.familia, { lab:r.familia, niv:1, hijos:new Map(), acc:new Map() });
    const f = g.hijos.get(r.familia); sumar(f, r);
    f.hijos.set(r.k, { lab:r.k, niv:2, ref:r, hijos:new Map(), acc:r.m });
  }
  return raiz;
}
// Orden de los hijos: por la columna elegida (cabecera) dentro de cada nivel
function ordenar(n, clave){
  const h = [...n.hijos.values()];
  const { col, dir } = S.orden;
  if (col === "lab") return h.sort((a, b) => a.niv === 0 ? ordGrupo(a.lab) - ordGrupo(b.lab) || a.lab.localeCompare(b.lab, "es") : dir * a.lab.localeCompare(b.lab, "es"));
  if (col === "nombre") return h.sort((a, b) => dir * String((a.ref && a.ref.nombre) || a.lab).localeCompare(String((b.ref && b.ref.nombre) || b.lab), "es"));
  return h.sort((a, b) => dir * (clave(a) - clave(b)));
}
const abierto = (key, niv) => S.ab.has(key) ? S.ab.get(key) : niv < S.def;
function filas(raiz, clave){
  const out = [];
  const baja = (n, k0) => { for (const c of ordenar(n, clave)){ const key = k0 + "›" + c.lab, tiene = c.hijos.size > 0, ab = tiene && abierto(key, c.niv); out.push({ key, c, tiene, ab }); if (ab) baja(c, key); } };
  baja(raiz, ""); return out;
}

// ---------- Componentes ----------
const seg = (opts, v, on) => { const s = el("div","seg"); for (const [k, t] of opts){ const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", String(v === k)); b.addEventListener("click", () => on(k)); s.append(b); } return s; };
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
const kpi = (t, v, s, cls) => { const d = el("div","kpi"); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta" + (cls ? " " + cls : ""), s)); return d; };
function thOrden(tr, lab, col, cls){
  const th = el("th", cls || null); const b = el("button","inv-ord", lab + (S.orden.col === col ? (S.orden.dir > 0 ? " ▲" : " ▼") : "")); b.type = "button"; b.title = "Ordenar por esta columna";
  b.addEventListener("click", () => { S.orden = S.orden.col === col ? { col, dir:-S.orden.dir } : { col, dir: col === "lab" || col === "nombre" ? 1 : -1 }; render(); });
  th.append(b); tr.append(th); return th;
}
function celdaLab(tr, f){
  const c = f.c, td = el("td"); td.style.paddingLeft = (8 + 16 * c.niv + (f.tiene ? 0 : 24)) + "px";
  if (f.tiene){ const b = el("button","pto-tog", f.ab ? "▾" : "▸"); b.type = "button"; b.title = f.ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(f.ab));
    b.addEventListener("click", () => { S.ab.set(f.key, !f.ab); render(); }); td.append(b); td.append(document.createTextNode(c.lab)); }
  else { const a = el("button","inv-ref", c.lab); a.type = "button"; a.title = "Ver de dónde sale la valoración"; a.addEventListener("click", () => detalle(c.ref)); td.append(a); }
  tr.append(td);
  const tn = el("td","inv-nom", c.ref ? (c.ref.nombre || "") : ""); tr.append(tn);
}

// ---------- Pantalla ----------
export function renderInventario(app){
  document.title = "Inventario valorado";
  cabecera(app, "Inventario valorado", "Existencias al cierre de cada mes por grupo contable, familia y referencia, en unidades o en valor, con su variación entre cierres y el origen del coste de cada referencia.", { txt:"Finanzas" }, "inventario");
  const box = el("div","pad cie mar inv"); box.style.paddingBottom = "32px"; app.append(box);
  if (!S.cierres){ if (!S.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  if (!S.cierres.length){ box.append(el("div","card empty", S.error ? "No se ha podido leer el inventario (revisa la migración 59)." : "Todavía no hay cierres cargados. Sube el Excel de carga en «Actualizar datos».")); cargaBox(box); return; }
  const meses = S.cierres.map(c => c.mes);

  const tabs = el("nav","tabs");
  for (const [k, t] of [["resumen","Resumen"],["dif","Análisis de diferencias"]]){
    const a = el("a",null,t); a.href = "#inventario"; if (S.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; render(); }); tabs.append(a);
  }
  box.append(tabs);

  // Controles
  const ctl = el("div","ctrl"); ctl.style.marginTop = "12px";
  if (S.tab === "resumen") ctl.append(fld("Ver", seg([["valor","Valor €"],["uds","Unidades"]], S.ver, v => { S.ver = v; render(); })));
  const selMes = (v, on, k) => { const s = el("select"); s.dataset.k = k; for (const m of meses) s.append(new Option(mlarga(m), m)); s.value = v; s.addEventListener("change", () => on(s.value)); return s; };
  if (S.tab === "resumen"){
    ctl.append(fld("Desde", selMes(S.desde, v => { S.desde = v; if (S.hasta < v) S.hasta = v; render(); }, "inv-desde")));
    ctl.append(fld("Hasta", selMes(S.hasta, v => { S.hasta = v; if (S.desde > v) S.desde = v; render(); }, "inv-hasta")));
  } else {
    ctl.append(fld("Periodo A", selMes(S.difA, v => { S.difA = v; render(); }, "inv-a")));
    ctl.append(fld("Periodo B", selMes(S.difB, v => { S.difB = v; render(); }, "inv-b")));
  }
  const qi = el("input"); qi.type = "search"; qi.placeholder = "Referencia o descripción"; qi.value = S.q; qi.dataset.k = "inv-q";
  qi.addEventListener("input", () => { S.q = qi.value; clearTimeout(S.tq); S.tq = setTimeout(render, 250); });
  ctl.append(fld("Buscar", qi));
  const acc = el("div","acc");
  const ex = el("button","btn","Exportar a Excel"); ex.type = "button";
  ex.addEventListener("click", () => exportarVista(box.querySelector(".inv-cont"), S.tab === "resumen" ? `Inventario ${S.ver === "valor" ? "valor" : "unidades"} ${mlab(S.desde)} a ${mlab(S.hasta)}` : `Inventario diferencias ${mlab(S.difA)} ${mlab(S.difB)}`));
  acc.append(ex); ctl.append(acc); box.append(ctl);

  // Filtros por columna (selección múltiple)
  const fil = el("div","ctrl fil mar-fil"); const rr = () => render();
  const opciones = (campo, extra) => { const s = new Map(); for (const x of S.lineas){ const v = extra ? extra(x) : x[campo]; if (!S.alm.length || S.alm.includes(x.almacen)) s.set(v, (s.get(v) || 0) + 1); } return [...s.keys()].sort((a, b) => campo === "grupo" ? ordGrupo(a) - ordGrupo(b) : String(a).localeCompare(String(b), "es")).map(v => ({ v, l:v })); };
  const almOpts = [...new Set(S.lineas.map(x => x.almacen))].sort().map(v => ({ v, l:v }));
  fil.append(ddMulti(ctx.ui, "inv-alm", "Almacenes", almOpts, S.alm, sel => { S.alm = sel; render(); }, rr));
  fil.append(ddMulti(ctx.ui, "inv-grupo", "Grupo contable", opciones("grupo"), S.f.grupo, sel => { S.f.grupo = sel; S.ab = new Map(); render(); }, rr));
  const famOpts = (() => { const s = new Set(); for (const x of S.lineas) if (!S.f.grupo.length || S.f.grupo.includes(x.grupo)) s.add(x.familia); return [...s].sort((a, b) => a.localeCompare(b, "es")).map(v => ({ v, l:v })); })();
  fil.append(ddMulti(ctx.ui, "inv-fam", "Familia de producto", famOpts, S.f.familia, sel => { S.f.familia = sel; S.ab = new Map(); render(); }, rr));
  const critOpts = (() => { const s = new Set(); const mh = S.tab === "dif" ? S.difB : S.hasta; for (const x of S.lineas) if (x.mes === mh) s.add(x.criterio || "(sin criterio)"); return [...s].sort((a, b) => a.localeCompare(b, "es")).map(v => ({ v, l:v })); })();
  fil.append(ddMulti(ctx.ui, "inv-crit", `Criterio (${mlab(S.tab === "dif" ? S.difB : S.hasta)})`, critOpts, S.f.criterio, sel => { S.f.criterio = sel; render(); }, rr));
  if (S.alm.length || S.q || Object.values(S.f).some(a => a.length)){ const b = el("button","btn small","Quitar filtros"); b.type = "button"; b.addEventListener("click", () => { S.alm = []; S.q = ""; S.f = { grupo:[], familia:[], criterio:[] }; S.ab = new Map(); render(); }); fil.append(b); }
  box.append(fil);

  const bar = el("div","mar-bar");
  bar.append(el("p","hint", S.ver === "uds" && S.tab === "resumen" ? "Unidades de cada referencia: no son sumables entre familias (kg, litros, unidades…); los totales en unidades son orientativos." : "Pulsa una referencia para ver de dónde sale su valoración. Pulsa la cabecera de una columna para ordenar."));
  const d = el("button","btn small","Desplegar todo"); d.type = "button"; d.addEventListener("click", () => { S.ab = new Map(); S.def = 9; render(); });
  const p = el("button","btn small","Agrupar todo"); p.type = "button"; p.addEventListener("click", () => { S.ab = new Map(); S.def = 1; render(); });
  bar.append(d, p); box.append(bar);

  const cont = el("div","inv-cont"); box.append(cont);
  const refs = referencias();
  if (S.tab === "resumen") tabResumen(cont, refs, meses.filter(m => m >= S.desde && m <= S.hasta)); else tabDif(cont, refs);
  notas(box); cargaBox(box);
}

function tabResumen(box, refs, ms){
  const raiz = arbol(refs);
  // KPI del último mes elegido frente al anterior
  const u = ms[ms.length - 1], p = ms.length > 1 ? ms[ms.length - 2] : null;
  const k = el("div","kpis"); const tv = m => { const a = raiz.acc.get(m); return a ? (S.ver === "valor" ? a.v : a.u) : 0; };
  const vu = tv(u), vp = p ? tv(p) : null, dv = p ? vu - vp : null;
  k.append(kpi(`${S.ver === "valor" ? "Valor" : "Unidades"} ${mlarga(u).toLowerCase()}`, S.ver === "valor" ? num(vu) + " €" : num(vu), p ? `${dv >= 0 ? "+" : ""}${num(dv)}${S.ver === "valor" ? " €" : ""} frente a ${mlab(p)}` : null, dv == null ? null : dv >= 0 ? "up" : "down"));
  k.append(kpi("Referencias con existencias", refs.filter(r => (r.m.get(u) || {}).u).length.toLocaleString("es-ES")));
  box.append(k);
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-estrecha inv-tbl"); w.append(t);
  const th = t.createTHead(), hr = el("tr"); thOrden(hr, "Grupo › Familia › Referencia", "lab"); thOrden(hr, "Descripción", "nombre");
  for (const m of ms){ thOrden(hr, mlab(m), m, "n cie-sep"); hr.append(el("th","n inv-pct","%")); }
  th.append(hr);
  const tb = el("tbody"); t.append(tb);
  const col = S.orden.col, clave = n => val(n.acc, ms.includes(col) ? col : u);
  for (const f of filas(raiz, clave)){
    const tr = el("tr", f.c.niv === 0 ? "wk" : f.c.niv === 1 ? "cie-n2" : "cie-lin"); celdaLab(tr, f);
    for (const m of ms){ const v = val(f.c.acc, m), tot = val(raiz.acc, m); tr.append(el("td","n cie-sep", fmtV(v)), el("td","n inv-pct", tot ? pctf(v / tot) : "")); }
    tb.append(tr);
  }
  const tr = el("tr","cie-calc"); tr.append(el("td",null,"Total"), el("td"));
  for (const m of ms){ tr.append(el("td","n cie-sep", fmtV(val(raiz.acc, m))), el("td","n inv-pct", val(raiz.acc, m) ? "100,0 %" : "")); }
  tb.append(tr); box.append(w);
}

function tabDif(box, refs){
  // Unidades (A, B, diferencia y %) a continuación de la descripción; después el valor de cada cierre con su peso sobre el total
  const A = S.difA, B = S.difB, raiz = arbol(refs);
  const U = (n, m) => { const a = n.acc.get(m); return a ? a.u : 0; }, V = (n, m) => { const a = n.acc.get(m); return a ? a.v : 0; };
  const vA = V(raiz, A), vB = V(raiz, B), dv = vB - vA;
  const k = el("div","kpis");
  k.append(kpi(`Valor ${mlarga(A).toLowerCase()}`, num(vA) + " €"), kpi(`Valor ${mlarga(B).toLowerCase()}`, num(vB) + " €"),
    kpi("Diferencia de valor", `${dv >= 0 ? "+" : ""}${num(dv)} €`, vA ? pctf(dv / Math.abs(vA)) : null, dv >= 0 ? "up" : "down"));
  box.append(k);
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-estrecha inv-tbl"); w.append(t);
  const g = el("tr","cie-gr"); g.append(el("th"), el("th"));
  const gu = el("th","cie-sep","Unidades"); gu.colSpan = 4; const gv = el("th","cie-sep","Valor €"); gv.colSpan = 4; g.append(gu, gv);
  const hr = el("tr"); thOrden(hr, "Grupo › Familia › Referencia", "lab"); thOrden(hr, "Descripción", "nombre");
  thOrden(hr, mlab(A), "UA", "n cie-sep"); thOrden(hr, mlab(B), "UB", "n"); thOrden(hr, "Diferencia", "D", "n"); thOrden(hr, "Diferencia %", "P", "n");
  thOrden(hr, mlab(A), "VA", "n cie-sep"); hr.append(el("th","n inv-pct","% total")); thOrden(hr, mlab(B), "VB", "n"); hr.append(el("th","n inv-pct","% total"));
  t.createTHead().append(g, hr);
  const tb = el("tbody"); t.append(tb);
  const dif = n => U(n, B) - U(n, A);
  const clave = n => { const c = S.orden.col; const a = U(n, A);
    return c === "UA" ? a : c === "UB" ? U(n, B) : c === "VA" ? V(n, A) : c === "VB" ? V(n, B) : c === "P" ? (a ? dif(n) / Math.abs(a) : 0) : dif(n); };
  if (!["UA","UB","D","P","VA","VB","lab","nombre"].includes(S.orden.col)) S.orden = { col:"lab", dir:1 };
  const n2 = v => num(v, 2);
  for (const f of filas(raiz, clave)){
    const tr = el("tr", f.c.niv === 0 ? "wk" : f.c.niv === 1 ? "cie-n2" : "cie-lin"); celdaLab(tr, f);
    const a = U(f.c, A), b = U(f.c, B), d = b - a, xa = V(f.c, A), xb = V(f.c, B);
    tr.append(el("td","n cie-sep", n2(a)), el("td","n", n2(b)), el("td","n " + (d > 0.005 ? "up" : d < -0.005 ? "down" : ""), n2(d)), el("td","n", a ? pctf(d / Math.abs(a)) : b ? "nuevo" : ""),
      el("td","n cie-sep", num(xa)), el("td","n inv-pct", vA ? pctf(xa / vA) : ""), el("td","n", num(xb)), el("td","n inv-pct", vB ? pctf(xb / vB) : ""));
    tb.append(tr);
  }
  const ua = U(raiz, A), ub = U(raiz, B);
  const tr = el("tr","cie-calc"); tr.append(el("td",null,"Total"), el("td"), el("td","n cie-sep", n2(ua)), el("td","n", n2(ub)), el("td","n", n2(ub - ua)), el("td","n", ua ? pctf((ub - ua) / Math.abs(ua)) : ""),
    el("td","n cie-sep", num(vA)), el("td","n inv-pct", vA ? "100,0 %" : ""), el("td","n", num(vB)), el("td","n inv-pct", vB ? "100,0 %" : ""));
  tb.append(tr); box.append(w);
  box.append(el("p","hint","Unidades de cada referencia: no son sumables entre familias (kg, litros, unidades…); los totales en unidades son orientativos."));
}

// ---------- Detalle de una referencia ----------
async function detalle(r){
  let dlg = document.getElementById("dlgInv"); if (dlg) dlg.remove();
  dlg = el("dialog","cie-dlg"); dlg.id = "dlgInv"; dlg.style.maxWidth = "1440px"; document.body.append(dlg);
  const f = el("div"); dlg.append(f);
  const h = el("div","cie-dlgh"); h.append(el("h2",null, `${r.k} · ${r.nombre || ""}`)); const x = el("button","btn small","Cerrar"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(x); f.append(h);
  f.append(el("p","sub", `${r.grupo} › ${r.familia}${S.alm.length ? " · almacenes: " + S.alm.join(", ") : ""}`));
  const bar = el("div","cie-dlgbar"); const cuerpo = el("div");
  const exb = el("button","btn small","Exportar a Excel"); exb.type = "button"; exb.addEventListener("click", () => exportarVista(cuerpo, r.k)); bar.append(exb); f.append(bar, cuerpo);
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
  // Valoración por cierre
  const L = S.lineas.filter(x => x.searchkey === r.k && (!S.alm.length || S.alm.includes(x.almacen)));
  const porMes = new Map(); for (const x of L){ const a = porMes.get(x.mes) || { u:0, v:0, crit:x.criterio, org:x.origen, fo:x.fecha_origen, alm:new Map() }; a.u += x.uds; a.v += x.valor; a.alm.set(x.almacen, (a.alm.get(x.almacen) || 0) + x.uds); porMes.set(x.mes, a); }
  cuerpo.append(el("h3","cie-h3","Valoración en cada cierre"));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl cie-tbl cie-estrecha inv-dt"); w.append(t);
  const hr = el("tr"); for (const c of ["Cierre","Versión","Unidades","Coste unitario €","Valor €","Criterio","Origen del coste","Fecha del origen","Almacenes"]) hr.append(el("th", /Unidades|€/.test(c) ? "n" : null, c)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const c of S.cierres){ const a = porMes.get(c.mes); if (!a) continue;
    const tr = el("tr"); tr.append(el("td",null,mlarga(c.mes)), el("td",null, c.version === "Javier" ? "Javier" : "Criterios nuevos"), el("td","n", num(a.u, 2)), el("td","n", a.u ? num(a.v / a.u, 4) : ""), el("td","n", num(a.v, 2)),
      el("td","inv-crit", a.crit || ""), el("td","inv-org", a.org || ""), el("td",null, fec(a.fo)), el("td","inv-alm", [...a.alm].filter(([, u]) => u).map(([k, u]) => `${k}: ${num(u, 2)}`).join(" · ")));
    tb.append(tr); }
  cuerpo.append(w);
  // Capas (de dónde sale el coste)
  const cap = el("div"); cuerpo.append(cap); cap.append(el("p","hint","Cargando el detalle del coste…"));
  try{
    const { data, error } = await fz().from("v_inv_capas").select("*").eq("searchkey", r.k).order("mes").order("orden"); if (error) throw error;
    cap.textContent = "";
    if (!data.length){ cap.append(el("p","hint","Sin detalle de capas: en los cierres de Javier solo consta su criterio y coste unitario.")); return; }
    cap.append(el("h3","cie-h3","De dónde sale el coste (capas aplicadas)"));
    const w2 = el("div","tblwrap cie-wrap"), t2 = el("table","tbl cie-tbl cie-estrecha inv-dt"); w2.append(t2);
    const h2 = el("tr"); for (const c of ["Cierre","Origen","Fecha","Documento","Proveedor","Unidades","Precio €","Importe €"]) h2.append(el("th", /Unidades|€/.test(c) ? "n" : null, c)); t2.createTHead().append(h2);
    const b2 = el("tbody"); t2.append(b2);
    for (const c of data){ const tr = el("tr"); tr.append(el("td",null,mlarga(c.mes)), el("td","inv-org",c.origen || ""), el("td",null,fec(c.fecha)), el("td","inv-doc",c.documento || ""), el("td","inv-doc",c.proveedor || ""), el("td","n",num(+c.uds,2)), el("td","n",num(+c.precio,4)), el("td","n",num(+c.importe,2))); b2.append(tr); }
    cap.append(w2);
  } catch(e){ console.error(e); cap.textContent = "No se ha podido leer el detalle."; }
}

// ---------- Notas y carga ----------
function notas(box){
  const ul = el("ul","hint inv-notas");
  for (const c of S.cierres) ul.append(el("li",null, `${mlarga(c.mes)}: ${c.version === "Javier" ? "valoración de Javier tal cual" : "criterios nuevos"}${c.nota ? " · " + c.nota : ""} (${c.fichero || ""}).`));
  box.append(el("h3","cie-h3","Cierres cargados"), ul);
}
function cargaBox(box){
  if (!puedeEd()) return;
  const d = el("details","card cargas"); d.style.marginTop = "18px"; if (!S.cierres || !S.cierres.length) d.open = true;
  d.append(el("summary",null,"Actualizar datos (Excel de carga del inventario valorado)"));
  d.append(el("p","hint","Elige el Excel «Inventario_valorado_carga_….xlsx» (hojas «Cierres», «Lineas» y «Capas»). Se sustituyen los meses que traiga; el resto no se toca."));
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx";
  const msg = S.msg || (S.msg = el("p","hint upmsg"));
  inp.addEventListener("change", () => { if (inp.files[0]) cargarFichero(inp.files[0], msg, inp); });
  d.append(inp, msg); box.append(d);
}
const txt = v => v == null ? null : String(v).trim();
const dia = v => { if (v == null || v === "") return null; if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`; const s = String(v).trim(); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0,10) : null; };
const nm = v => v == null || v === "" ? null : +v;
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; }, hechas = [];
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type:"array", dense:true, cellDates:true, cellFormula:false, cellHTML:false, cellText:false, cellStyles:false });
    const hoja = n => { const h = wb.SheetNames.find(x => x.trim().toLowerCase() === n); if (!h) throw new Error(`El fichero no tiene la hoja «${n}».`); return XLSX.utils.sheet_to_json(wb.Sheets[h], { raw:true, defval:null }); };
    const C = hoja("cierres"), L = hoja("lineas"), K = hoja("capas");
    for (const c of C){
      const mes = dia(c.mes); if (!mes) continue;
      const carga = Date.now(), h = { mes, carga, activa:false }; hechas.push(h);
      const lin = L.filter(x => dia(x.mes) === mes).map(x => ({ carga, mes, itemid:txt(x.itemid), configid:txt(x.configid) || "", searchkey:txt(x.searchkey), nombre:txt(x.nombre), grupo:txt(x.grupo), familia:txt(x.familia), almacen:txt(x.almacen),
        uds:nm(x.uds) || 0, coste_unit:nm(x.coste_unit), valor:nm(x.valor) || 0, criterio:txt(x.criterio), origen:txt(x.origen), fecha_origen:dia(x.fecha_origen) }));
      const cap = K.filter(x => dia(x.mes) === mes).map(x => ({ carga, mes, searchkey:txt(x.searchkey), orden:nm(x.orden), origen:txt(x.origen), fecha:dia(x.fecha), documento:txt(x.documento), proveedor:txt(x.proveedor), uds:nm(x.uds), precio:nm(x.precio), importe:nm(x.importe) }));
      for (let i = 0; i < lin.length; i += 2000){ set(`${mlarga(mes)}: guardando líneas ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 2000, lin.length).toLocaleString("es-ES")} de ${lin.length.toLocaleString("es-ES")}…`);
        const r = await fz().from("inv_lineas").insert(lin.slice(i, i + 2000)); if (r.error) throw r.error; }
      for (let i = 0; i < cap.length; i += 2000){ const r = await fz().from("inv_capas").insert(cap.slice(i, i + 2000)); if (r.error) throw r.error; }
      const r = await fz().from("inv_cierres").upsert({ mes, carga, version:txt(c.version) || "Nueva", fichero:txt(c.fichero) || file.name, nota:txt(c.nota), filas:lin.length,
        uds:lin.reduce((s, x) => s + x.uds, 0), valor:lin.reduce((s, x) => s + x.valor, 0), cargado_en:new Date().toISOString() }); if (r.error) throw r.error;
      h.activa = true; const l = await fz().rpc("inv_limpiar", { p_mes:mes }); if (l.error) console.warn(l.error);
    }
    set(`Hecho: ${hechas.map(h => mlarga(h.mes)).join(", ")}.`); toast("Inventario actualizado");
    S.cierres = null; S.lineas = null; render();
  } catch(e){
    console.error(e); set("No se ha podido cargar: " + (e.message || "error"));
    for (const h of hechas){ if (!h.activa){ await fz().from("inv_lineas").delete().eq("mes", h.mes).eq("carga", h.carga); await fz().from("inv_capas").delete().eq("mes", h.mes).eq("carga", h.carga); } }
  }
  inp.disabled = false; inp.value = "";
}
