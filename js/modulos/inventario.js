// APP B10 · Finanzas › Inventario valorado
// Valoración del inventario al cierre de cada mes por Grupo contable › Familia de producto › referencia (ITEMID + CONFIGID),
// con pestañas por tipo de valoración, por estado comercial del artículo (Normal, A extinguir, Novedad…; maestros.articulo_estado)
// y de provisión por depreciación según los años sin movimiento (finanzas.inv_movimientos, migración 64),
// en unidades o en valor, con filtro de almacenes, búsqueda, orden por columna, análisis de diferencias entre dos cierres
// y el detalle de dónde sale el coste de cada referencia. Datos en el esquema «finanzas» (migración 59). Permiso: «inventario».
import { sb, ctx, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista, ddMulti, DD_NINGUNO, stamp } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";

const MESES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const MESES_L = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
const ORD_GRUPO = ["Materias Primas","Producto Comercializado","Productos Fabricados","Producto Semi-Terminado","Otros","Moldes"];
const S = { cierres:null, lineas:null, estados:[], estMap:new Map(), artEst:new Map(), loading:false, error:false, tab:"resumen", ver:"valor", desde:null, hasta:null,
  alm:[], q:"", f:{ grupo:[], tipo:[], estado:[], familia:[], criterio:[] }, orden:{ col:"lab", dir:1 }, ab:new Map(), def:1, difA:null, difB:null, msg:null };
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
// Tipos de valoración unificados (mismo nombre en los cierres de Javier y en los nuevos)
const ORD_TIPO = ["Tarifa B10IMP","Facturas","Acuerdo comercial","Price ficha AX","Escandallo de platos","Lista de materiales AX (LMat)","Ficheros revisión","Muebles (Javier)","TEAMS","Mínimo pestañas","Manual","Sin tipo identificado","Sin valoración","(sin tipo)"];
const ordTipo = t => { const i = ORD_TIPO.indexOf(t); return i < 0 ? 50 : i; };
// Estado comercial: la «@» al inicio de la descripción de AX indica artículo a extinguir; en pantalla se quita
const sinArroba = n => String(n || "").replace(/^\s*@+\s*/, "");
const ckey = (item, cfg) => item + "\u0001" + (cfg || "");
const ordEstado = n => { const e = S.estados.find(x => x.nombre === n); return e ? e.orden : 99; };
const colorEstado = n => { const e = S.estados.find(x => x.nombre === n); return e && e.color ? e.color : "#888"; };
const fm = () => sb.schema("maestros");

// ---------- Carga ----------
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
async function cargar(){
  S.loading = true;
  try{
    const { data, error } = await fz().from("inv_cierres").select("*").order("mes"); if (error) throw error;
    S.cierres = data;
    const L = await paginar(() => fz().from("v_inv_lineas").select("mes,searchkey,itemid,configid,nombre,grupo,familia,almacen,uds,coste_unit,valor,criterio,tipo,origen,fecha_origen").order("mes").order("searchkey").order("almacen"));
    for (const x of L){ x.uds = +x.uds || 0; x.valor = +x.valor || 0; x.grupo = x.grupo || "(sin grupo)"; x.familia = x.familia || "(sin familia)"; x.almacen = x.almacen || "(sin almacén)"; x.tipo = x.tipo || "(sin tipo)";
      x.configid = x.configid || ""; x.arroba = /^\s*@/.test(x.nombre || ""); x.nombre = sinArroba(x.nombre); }
    S.lineas = L;
    await cargarEstados();
    const ms = data.map(c => c.mes);
    if (ms.length){ if (!ms.includes(S.desde)) S.desde = ms[0]; if (!ms.includes(S.hasta)) S.hasta = ms[ms.length - 1];
      if (!ms.includes(S.difB)) S.difB = ms[ms.length - 1]; if (!ms.includes(S.difA)) S.difA = ms[Math.max(0, ms.length - 2)]; }
  } catch(e){ console.error(e); toast("No se ha podido leer el inventario. ¿Está ejecutada la migración 59?"); S.cierres = []; S.lineas = []; S.error = true; }
  S.loading = false; render();
}

// Estados comerciales: catálogo y estado de cada artículo + configuración. Sin migración 63 → se deduce de la «@».
async function cargarEstados(){
  try{
    const { data, error } = await fm().from("estados_comercial").select("*").eq("activo", true).order("orden"); if (error) throw error;
    S.estados = data;
    const A = await paginar(() => fm().from("articulo_estado").select("itemid,configid,estado,origen,nota,revisar,actualizado_en").order("itemid").order("configid"));
    S.artEst = new Map(A.map(a => [ckey(a.itemid, a.configid), a]));
  } catch(e){ console.warn("Sin estados comerciales (¿migración 63?)", e);
    S.estados = [{ codigo:"normal", nombre:"Normal", orden:10, color:"#2e7d32" }, { codigo:"extinguir", nombre:"A extinguir", orden:20, color:"#c62828" }]; S.artEst = new Map(); }
  aplicarEstados();
}
function aplicarEstados(){
  S.estMap = new Map(S.estados.map(e => [e.codigo, e.nombre]));
  for (const x of S.lineas){ const a = S.artEst.get(ckey(x.itemid, x.configid));
    x.estadoCod = a ? a.estado : (x.arroba ? "extinguir" : "normal"); x.estado = S.estMap.get(x.estadoCod) || x.estadoCod; }
}

// ---------- Agregación ----------
// Referencias con sus importes por mes (unidades y valor), aplicando almacenes y filtros
function referencias(nivel){
  const almOk = x => !S.alm.length || S.alm.includes(x.almacen);
  const q = S.q.trim().toLowerCase();
  const refs = new Map();
  for (const x of S.lineas){
    if (!almOk(x)) continue;
    if (S.f.grupo.length && !S.f.grupo.includes(x.grupo)) continue;
    if (S.f.familia.length && !S.f.familia.includes(x.familia)) continue;
    if (S.f.tipo.length && !S.f.tipo.includes(x.tipo)) continue;
    if (S.f.estado.length && !S.f.estado.includes(x.estado)) continue;
    if (q && !(x.searchkey + " " + (x.nombre || "")).toLowerCase().includes(q)) continue;
    const kk = nivel ? x.searchkey + "\u0001" + x[nivel] : x.searchkey;
    let r = refs.get(kk);
    if (!r){ r = { k:x.searchkey, nombre:x.nombre, grupo:x.grupo, familia:x.familia, tipo:x.tipo, estado:x.estado, itemid:x.itemid, configid:x.configid, m:new Map(), crit:new Map() }; refs.set(kk, r); }
    const a = r.m.get(x.mes) || { u:0, v:0 }; a.u += x.uds; a.v += x.valor; r.m.set(x.mes, a);
    if (x.criterio) r.crit.set(x.mes, x.criterio);
  }
  if (S.f.criterio.length){ for (const [k, r] of refs){ const c = r.crit.get(S.hasta) || ""; if (!S.f.criterio.includes(c || "(sin criterio)")) refs.delete(k); } }
  return [...refs.values()];
}
const val = (acc, mes) => { const a = acc.get(mes); return a ? (S.ver === "valor" ? a.v : a.u) : 0; };
function arbol(refs, nivel){
  const raiz = { lab:"Total", hijos:new Map(), acc:new Map() };
  const sumar = (n, r) => { for (const [mes, a] of r.m){ const b = n.acc.get(mes) || { u:0, v:0 }; b.u += a.u; b.v += a.v; n.acc.set(mes, b); } };
  for (const r of refs){
    sumar(raiz, r);
    if (!raiz.hijos.has(r.grupo)) raiz.hijos.set(r.grupo, { lab:r.grupo, niv:0, hijos:new Map(), acc:new Map() });
    const g = raiz.hijos.get(r.grupo); sumar(g, r);
    let p = g, nv = 1;
    if (nivel){ const v = r[nivel]; if (!g.hijos.has(v)) g.hijos.set(v, { lab:v, niv:1, tipo:nivel, hijos:new Map(), acc:new Map() }); p = g.hijos.get(v); sumar(p, r); nv = 2; }
    if (!p.hijos.has(r.familia)) p.hijos.set(r.familia, { lab:r.familia, niv:nv, hijos:new Map(), acc:new Map() });
    const f = p.hijos.get(r.familia); sumar(f, r);
    f.hijos.set(r.k, { lab:r.k, niv:nv + 1, ref:r, hijos:new Map(), acc:r.m });
  }
  return raiz;
}
// Orden de los hijos: por la columna elegida (cabecera) dentro de cada nivel
function ordenar(n, clave){
  const h = [...n.hijos.values()];
  const { col, dir } = S.orden;
  if (col === "lab") return h.sort((a, b) => a.niv === 0 ? ordGrupo(a.lab) - ordGrupo(b.lab) || a.lab.localeCompare(b.lab, "es") : a.tipo ? (a.tipo === "estado" ? ordEstado(a.lab) - ordEstado(b.lab) : ordTipo(a.lab) - ordTipo(b.lab)) : dir * a.lab.localeCompare(b.lab, "es"));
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
const chipEstado = n => { const sp = el("span","inv-chip", n || ""); sp.style.setProperty("--c", colorEstado(n)); return sp; };
const filaCls = c => c.ref ? "cie-lin" : c.niv === 0 ? "wk" : c.tipo ? "inv-tipo" : "cie-n2";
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
  const te = el("td","inv-est"); if (c.ref) te.append(chipEstado(c.ref.estado)); tr.append(te);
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
  for (const [k, t] of [["resumen","Resumen"],["tipo","Análisis por tipo de valoración"],["estado","Estado de los artículos"],["dif","Análisis de diferencias"],["prov","Provisión por depreciación"]]){
    const a = el("a",null,t); a.href = "#inventario"; if (S.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; render(); }); tabs.append(a);
  }
  box.append(tabs);

  // Controles
  const ctl = el("div","ctrl"); ctl.style.marginTop = "12px";
  if (S.tab !== "dif" && S.tab !== "prov") ctl.append(fld("Ver", seg([["valor","Valor €"],["uds","Unidades"]], S.ver, v => { S.ver = v; render(); })));
  const selMes = (v, on, k) => { const s = el("select"); s.dataset.k = k; for (const m of meses) s.append(new Option(mlarga(m), m)); s.value = v; s.addEventListener("change", () => on(s.value)); return s; };
  if (S.tab === "prov"){
    if (!meses.includes(P.mes)) P.mes = meses[meses.length - 1];
    ctl.append(fld("Cierre", selMes(P.mes, v => { P.mes = v; P.paramMes = null; render(); }, "inv-pmes")));
  } else if (S.tab !== "dif"){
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
  ex.addEventListener("click", () => exportarVista(box.querySelector(".inv-cont"), S.tab === "prov" ? `Provision depreciacion ${mlab(P.mes)}` : S.tab !== "dif" ? `Inventario ${S.tab === "tipo" ? "por tipo " : S.tab === "estado" ? "por estado " : ""}${S.ver === "valor" ? "valor" : "unidades"} ${mlab(S.desde)} a ${mlab(S.hasta)}` : `Inventario diferencias ${mlab(S.difA)} ${mlab(S.difB)}`));
  acc.append(ex); ctl.append(acc); box.append(ctl);

  // Filtros por columna (selección múltiple)
  const fil = el("div","ctrl fil mar-fil"); const rr = () => render();
  const opciones = (campo, extra) => { const s = new Map(); for (const x of S.lineas){ const v = extra ? extra(x) : x[campo]; if (!S.alm.length || S.alm.includes(x.almacen)) s.set(v, (s.get(v) || 0) + 1); } return [...s.keys()].sort((a, b) => campo === "grupo" ? ordGrupo(a) - ordGrupo(b) : String(a).localeCompare(String(b), "es")).map(v => ({ v, l:v })); };
  const almOpts = [...new Set(S.lineas.map(x => x.almacen))].sort().map(v => ({ v, l:v }));
  fil.append(ddMulti(ctx.ui, "inv-alm", "Almacenes", almOpts, S.alm, sel => { S.alm = sel; render(); }, rr));
  const tipoOpts = [...new Set(S.lineas.map(x => x.tipo))].sort((a, b) => ordTipo(a) - ordTipo(b) || a.localeCompare(b, "es")).map(v => ({ v, l:v }));
  fil.append(ddMulti(ctx.ui, "inv-grupo", "Grupo contable", opciones("grupo"), S.f.grupo, sel => { S.f.grupo = sel; S.ab = new Map(); render(); }, rr));
  const famOpts = (() => { const s = new Set(); for (const x of S.lineas) if (!S.f.grupo.length || S.f.grupo.includes(x.grupo)) s.add(x.familia); return [...s].sort((a, b) => a.localeCompare(b, "es")).map(v => ({ v, l:v })); })();
  fil.append(ddMulti(ctx.ui, "inv-tipo", "Tipo de valoración", tipoOpts, S.f.tipo, sel => { S.f.tipo = sel; S.ab = new Map(); render(); }, rr));
  const estOpts = S.estados.map(e => ({ v:e.nombre, l:e.nombre }));
  fil.append(ddMulti(ctx.ui, "inv-est", "Estado del artículo", estOpts, S.f.estado, sel => { S.f.estado = sel; S.ab = new Map(); render(); }, rr));
  fil.append(ddMulti(ctx.ui, "inv-fam", "Familia de producto", famOpts, S.f.familia, sel => { S.f.familia = sel; S.ab = new Map(); render(); }, rr));
  const critOpts = (() => { const s = new Set(); const mh = S.tab === "dif" ? S.difB : S.hasta; for (const x of S.lineas) if (x.mes === mh) s.add(x.criterio || "(sin criterio)"); return [...s].sort((a, b) => a.localeCompare(b, "es")).map(v => ({ v, l:v })); })();
  fil.append(ddMulti(ctx.ui, "inv-crit", `Criterio (${mlab(S.tab === "dif" ? S.difB : S.hasta)})`, critOpts, S.f.criterio, sel => { S.f.criterio = sel; render(); }, rr));
  if (S.alm.length || S.q || Object.values(S.f).some(a => a.length)){ const b = el("button","btn small","Quitar filtros"); b.type = "button"; b.addEventListener("click", () => { S.alm = []; S.q = ""; S.f = { grupo:[], tipo:[], estado:[], familia:[], criterio:[] }; S.ab = new Map(); render(); }); fil.append(b); }
  box.append(fil);

  const bar = el("div","mar-bar");
  bar.append(el("p","hint", S.ver === "uds" && S.tab !== "dif" ? "Unidades de cada referencia: no son sumables entre familias (kg, litros, unidades…); los totales en unidades son orientativos." : "Pulsa una referencia para ver de dónde sale su valoración. Pulsa la cabecera de una columna para ordenar."));
  const d = el("button","btn small","Desplegar todo"); d.type = "button"; d.addEventListener("click", () => { S.ab = new Map(); S.def = 9; render(); });
  const p = el("button","btn small","Agrupar todo"); p.type = "button"; p.addEventListener("click", () => { S.ab = new Map(); S.def = 1; render(); });
  bar.append(d, p); box.append(bar);

  const cont = el("div","inv-cont"); box.append(cont);
  const niv = S.tab === "tipo" ? "tipo" : S.tab === "estado" ? "estado" : null;
  const refs = referencias(niv);
  if (S.tab === "estado") barraEstados(cont, refs);
  if (S.tab === "prov") tabProv(cont, refs); else if (S.tab === "dif") tabDif(cont, refs); else tabResumen(cont, refs, meses.filter(m => m >= S.desde && m <= S.hasta), niv);
  notas(box); cargaBox(box);
}

function tabResumen(box, refs, ms, nivel){
  const raiz = arbol(refs, nivel);
  // KPI del último mes elegido frente al anterior
  const u = ms[ms.length - 1], p = ms.length > 1 ? ms[ms.length - 2] : null;
  const k = el("div","kpis"); const tv = m => { const a = raiz.acc.get(m); return a ? (S.ver === "valor" ? a.v : a.u) : 0; };
  const vu = tv(u), vp = p ? tv(p) : null, dv = p ? vu - vp : null;
  k.append(kpi(`${S.ver === "valor" ? "Valor" : "Unidades"} ${mlarga(u).toLowerCase()}`, S.ver === "valor" ? num(vu) + " €" : num(vu), p ? `${dv >= 0 ? "+" : ""}${num(dv)}${S.ver === "valor" ? " €" : ""} frente a ${mlab(p)}` : null, dv == null ? null : dv >= 0 ? "up" : "down"));
  k.append(kpi("Referencias con existencias", new Set(refs.filter(r => (r.m.get(u) || {}).u).map(r => r.k)).size.toLocaleString("es-ES")));
  if (nivel === "estado"){ const ex = S.estados.find(e => e.codigo === "extinguir"); if (ex){ const v = refs.filter(r => r.estado === ex.nombre).reduce((s, r) => s + val(r.m, u), 0);
    k.append(kpi(`${ex.nombre} ${mlab(u)}`, S.ver === "valor" ? num(v) + " €" : num(v), tv(u) ? pctf(v / tv(u)) + " del total" : null)); } }
  box.append(k);
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-estrecha inv-tbl"); w.append(t);
  const th = t.createTHead(), hr = el("tr"); thOrden(hr, nivel === "tipo" ? "Grupo › Tipo de valoración › Familia › Referencia" : nivel === "estado" ? "Grupo › Estado › Familia › Referencia" : "Grupo › Familia › Referencia", "lab"); thOrden(hr, "Descripción", "nombre"); hr.append(el("th",null,"Estado"));
  for (const m of ms){ thOrden(hr, mlab(m), m, "n cie-sep"); hr.append(el("th","n inv-pct","%")); }
  th.append(hr);
  const tb = el("tbody"); t.append(tb);
  const col = S.orden.col, clave = n => val(n.acc, ms.includes(col) ? col : u);
  for (const f of filas(raiz, clave)){
    if (ms.every(m => Math.abs(val(f.c.acc, m)) < 0.005)) continue;   // sin importe en ningún mes del periodo: no se muestra
    const tr = el("tr", filaCls(f.c)); celdaLab(tr, f);
    for (const m of ms){ const v = val(f.c.acc, m), tot = val(raiz.acc, m); tr.append(el("td","n cie-sep", fmtV(v)), el("td","n inv-pct", tot && Math.abs(v) >= 0.005 ? pctf(v / tot) : "")); }
    tb.append(tr);
  }
  const tr = el("tr","cie-calc"); tr.append(el("td",null,"Total"), el("td"), el("td"));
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
  const g = el("tr","cie-gr"); g.append(el("th"), el("th"), el("th"));
  const gu = el("th","cie-sep","Unidades"); gu.colSpan = 4; const gv = el("th","cie-sep","Valor €"); gv.colSpan = 6; g.append(gu, gv);
  const hr = el("tr"); thOrden(hr, "Grupo › Familia › Referencia", "lab"); thOrden(hr, "Descripción", "nombre"); hr.append(el("th",null,"Estado"));
  thOrden(hr, mlab(A), "UA", "n cie-sep"); thOrden(hr, mlab(B), "UB", "n"); thOrden(hr, "Diferencia", "D", "n"); thOrden(hr, "Diferencia %", "P", "n");
  thOrden(hr, mlab(A), "VA", "n cie-sep"); hr.append(el("th","n inv-pct","% total")); thOrden(hr, mlab(B), "VB", "n"); hr.append(el("th","n inv-pct","% total")); thOrden(hr, "Diferencia", "VD", "n"); thOrden(hr, "Diferencia %", "VP", "n");
  t.createTHead().append(g, hr);
  const tb = el("tbody"); t.append(tb);
  const dif = n => U(n, B) - U(n, A);
  const clave = n => { const c = S.orden.col; const a = U(n, A);
    const vd = V(n, B) - V(n, A);
    return c === "UA" ? a : c === "UB" ? U(n, B) : c === "VA" ? V(n, A) : c === "VB" ? V(n, B) : c === "VD" ? vd : c === "VP" ? (V(n, A) ? vd / Math.abs(V(n, A)) : 0) : c === "P" ? (a ? dif(n) / Math.abs(a) : 0) : dif(n); };
  if (!["UA","UB","D","P","VA","VB","VD","VP","lab","nombre"].includes(S.orden.col)) S.orden = { col:"lab", dir:1 };
  const n2 = v => num(v, 2);
  for (const f of filas(raiz, clave)){
    const tr = el("tr", filaCls(f.c)); celdaLab(tr, f);
    const a = U(f.c, A), b = U(f.c, B), d = b - a, xa = V(f.c, A), xb = V(f.c, B);
    if ([a, b, xa, xb].every(v => Math.abs(v) < 0.005)) continue;   // sin unidades ni valor en los dos cierres
    tr.append(el("td","n cie-sep", n2(a)), el("td","n", n2(b)), el("td","n " + (d > 0.005 ? "up" : d < -0.005 ? "down" : ""), n2(d)), el("td","n", a ? pctf(d / Math.abs(a)) : b ? "nuevo" : ""),
      el("td","n cie-sep", num(xa)), el("td","n inv-pct", vA && Math.abs(xa) >= 0.005 ? pctf(xa / vA) : ""), el("td","n", num(xb)), el("td","n inv-pct", vB && Math.abs(xb) >= 0.005 ? pctf(xb / vB) : ""),
      el("td","n " + (xb - xa > 0.5 ? "up" : xb - xa < -0.5 ? "down" : ""), num(xb - xa)), el("td","n", xa ? pctf((xb - xa) / Math.abs(xa)) : xb ? "nuevo" : ""));
    tb.append(tr);
  }
  const ua = U(raiz, A), ub = U(raiz, B);
  const tr = el("tr","cie-calc"); tr.append(el("td",null,"Total"), el("td"), el("td"), el("td","n cie-sep", n2(ua)), el("td","n", n2(ub)), el("td","n", n2(ub - ua)), el("td","n", ua ? pctf((ub - ua) / Math.abs(ua)) : ""),
    el("td","n cie-sep", num(vA)), el("td","n inv-pct", vA ? "100,0 %" : ""), el("td","n", num(vB)), el("td","n inv-pct", vB ? "100,0 %" : ""), el("td","n", num(dv)), el("td","n", vA ? pctf(dv / Math.abs(vA)) : ""));
  tb.append(tr); box.append(w);
  box.append(el("p","hint","Unidades de cada referencia: no son sumables entre familias (kg, litros, unidades…); los totales en unidades son orientativos."));
}

// ---------- Detalle de una referencia ----------
async function detalle(r){
  let dlg = document.getElementById("dlgInv"); if (dlg) dlg.remove();
  dlg = el("dialog","cie-dlg"); dlg.id = "dlgInv"; dlg.style.maxWidth = "1440px"; document.body.append(dlg);
  const f = el("div"); dlg.append(f);
  const h = el("div","cie-dlgh"); h.append(el("h2",null, `${r.k} · ${r.nombre || ""}`)); const x = el("button","btn small","Cerrar"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(x); f.append(h);
  f.append(estadoFicha(r));
  f.append(el("p","sub", `${r.grupo} › ${r.familia}${S.alm.length ? " · almacenes: " + S.alm.join(", ") : ""}`));
  const bar = el("div","cie-dlgbar"); const cuerpo = el("div");
  const exb = el("button","btn small","Exportar a Excel"); exb.type = "button"; exb.addEventListener("click", () => exportarVista(cuerpo, r.k)); bar.append(exb); f.append(bar, cuerpo);
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
  // Valoración por cierre
  const L = S.lineas.filter(x => x.searchkey === r.k && (!S.alm.length || S.alm.includes(x.almacen)));
  const porMes = new Map(); for (const x of L){ const a = porMes.get(x.mes) || { u:0, v:0, tipo:x.tipo, crit:x.criterio, org:x.origen, fo:x.fecha_origen, alm:new Map() }; a.u += x.uds; a.v += x.valor; a.alm.set(x.almacen, (a.alm.get(x.almacen) || 0) + x.uds); porMes.set(x.mes, a); }
  cuerpo.append(el("h3","cie-h3","Valoración en cada cierre"));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl cie-tbl cie-estrecha inv-dt"); w.append(t);
  const hr = el("tr"); for (const c of ["Cierre","Versión","Unidades","Coste unitario €","Valor €","Tipo de valoración","Criterio","Origen del coste","Fecha del origen","Almacenes"]) hr.append(el("th", /Unidades|€/.test(c) ? "n" : null, c)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const c of S.cierres){ const a = porMes.get(c.mes); if (!a) continue;
    const tr = el("tr"); tr.append(el("td",null,mlarga(c.mes)), el("td",null, c.version === "Javier" ? "Javier" : "Criterios nuevos"), el("td","n", num(a.u, 2)), el("td","n", a.u ? num(a.v / a.u, 4) : ""), el("td","n", num(a.v, 2)),
      el("td","inv-crit", a.tipo || ""), el("td","inv-crit", a.crit || ""), el("td","inv-org", a.org || ""), el("td",null, fec(a.fo)), el("td","inv-alm", [...a.alm].filter(([, u]) => u).map(([k, u]) => `${k}: ${num(u, 2)}`).join(" · ")));
    tb.append(tr); }
  cuerpo.append(w);
  // Movimientos por año (para la provisión por depreciación)
  const mv = el("div"); cuerpo.append(mv); movimientosFicha(mv, r);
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

// ---------- Estado comercial de los artículos ----------
const fecCorta = t => t ? new Date(t).toLocaleDateString("es-ES") : "";
// Bloque de estado en la ficha de una referencia (con cambio manual si hay permiso de edición)
function estadoFicha(r){
  const box = el("div","inv-estbox");
  const a = S.artEst.get(ckey(r.itemid, r.configid));
  const l1 = el("p"); l1.append(el("b",null,"Estado del artículo: "), chipEstado(r.estado));
  l1.append(document.createTextNode(a ? ` · ${a.origen}${a.actualizado_en ? " · " + fecCorta(a.actualizado_en) : ""}${a.nota ? " · " + a.nota : ""}` : " · deducido de la descripción de AX (aún sin registrar en el maestro de estados)"));
  box.append(l1);
  if (a && a.revisar) box.append(el("p","inv-revisar","Revisar: " + a.revisar));
  if (puedeEd()){
    const fr = el("div","inv-estedit"); const sel = el("select"); for (const e of S.estados) sel.append(new Option(e.nombre, e.codigo)); sel.value = a ? a.estado : r.estado && S.estados.find(e => e.nombre === r.estado)?.codigo || "normal";
    const nota = el("input"); nota.placeholder = "Nota (opcional)"; nota.value = a && a.nota || "";
    const b = el("button","btn small","Guardar estado"); b.type = "button";
    b.addEventListener("click", async () => {
      b.disabled = true;
      const { error } = await fm().from("articulo_estado").upsert({ itemid:r.itemid, configid:r.configid || "", estado:sel.value, origen:"Manual", nota:nota.value.trim() || null, revisar:null });
      b.disabled = false;
      if (error){ console.error(error); toast("No se ha podido guardar el estado (¿migración 63?)"); return; }
      toast("Estado guardado"); await cargarEstados(); document.getElementById("dlgInv")?.close(); render();
    });
    fr.append(el("span",null,"Cambiar a"), sel, nota, b); box.append(fr);
  }
  return box;
}

// Barra de la pestaña «Estado de los artículos»: plantilla, carga en bloque y artículos a revisar
function barraEstados(box, refs){
  const c = el("div","card inv-estbar");
  c.append(el("p","hint","El estado es por artículo + configuración. Los que empiezan por «@» en AX se marcan «A extinguir» al cargar el inventario; si en AX se quita la «@», no se cambia solo: queda para revisar. Para cambiar varios a la vez, descarga la plantilla, rellena «Estado nuevo» y súbela."));
  const fila = el("div","inv-estacc");
  const b1 = el("button","btn small","Descargar plantilla (artículos de la vista)"); b1.type = "button";
  const vistos = () => { const m = new Map(); for (const r of refs) if (!m.has(ckey(r.itemid, r.configid))) m.set(ckey(r.itemid, r.configid), r); return [...m.values()].sort((a, b) => a.k.localeCompare(b.k, "es")); };
  b1.addEventListener("click", () => plantillaEstados(vistos()));
  const b2 = el("button","btn small","Plantilla vacía"); b2.type = "button"; b2.addEventListener("click", () => plantillaEstados([]));
  fila.append(b1, b2);
  if (puedeEd()){
    const lab = el("label","btn small","Subir cambios de estado (Excel)"); const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx"; inp.hidden = true; lab.append(inp);
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => leerEstados(inp.files[0])).finally(() => { inp.value = ""; }); });
    fila.append(lab);
  }
  c.append(fila);
  const rev = [...S.artEst.values()].filter(a => a.revisar);
  if (rev.length){ const d = el("details","inv-rev"); d.append(el("summary",null, `${rev.length} artículo${rev.length > 1 ? "s" : ""} para revisar`));
    const ul = el("ul"); for (const a of rev.slice(0, 200)) ul.append(el("li",null, `${a.itemid}${a.configid ? " · " + a.configid : ""}: ${a.revisar}`)); d.append(ul); c.append(d); }
  box.append(c);
}

// Plantilla Excel. Con ExcelJS (se carga al pedirla) lleva desplegable en «Estado nuevo»; si no se puede cargar, sin desplegable.
const COLS_EST = ["Código artículo","Configuración","Descripción","Estado actual","Estado nuevo","Nota"];
function cargarScript(src){ return new Promise((ok, ko) => { if (window.ExcelJS) return ok(); const t = document.createElement("script"); t.src = src; t.onload = ok; t.onerror = ko; document.head.append(t); }); }
async function plantillaEstados(lista){
  const filas = lista.map(r => [r.itemid, r.configid || "", r.nombre || "", r.estado || "", "", ""]);
  const instr = [["Cómo rellenar la plantilla"], [""],
    ["1. Una fila por artículo + configuración. «Código artículo» es obligatorio."],
    ["2. «Configuración» vacía si el artículo no tiene; escribe * para aplicar el estado a todas las configuraciones del artículo."],
    ["3. «Estado nuevo»: uno de los estados de la lista de abajo (nombre o código). Si se deja vacío, la fila no se cambia."],
    ["4. «Descripción» y «Estado actual» son informativas: no se leen al subir."],
    ["5. «Nota» es opcional (motivo del cambio)."], ["6. Al subir, la app enseña un resumen y los errores antes de aplicar nada."], [""], ["Estados válidos"], ["Nombre","Código"],
    ...S.estados.map(e => [e.nombre, e.codigo])];
  const nombre = `Plantilla_estados_articulos_${stamp()}.xlsx`;
  try{
    await cargarScript("https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js");
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Estados artículos", { views:[{ state:"frozen", ySplit:1 }] });
    ws.columns = COLS_EST.map((h, i) => ({ header:h, width:[22,16,54,16,18,40][i] }));
    ws.getRow(1).eachCell(cl => { cl.font = { bold:true, color:{ argb:"FFFFFFFF" } }; cl.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FF17375D" } }; });
    for (const f of filas) ws.addRow(f);
    const n = Math.max(filas.length + 1, 500);
    const wi = wb.addWorksheet("Instrucciones"); for (const f of instr) wi.addRow(f); wi.getColumn(1).width = 110; wi.getRow(1).font = { bold:true, size:13 };
    const ini = instr.length - S.estados.length + 1, fin = instr.length;
    for (let i = 2; i <= n; i++){
      ws.getCell(`E${i}`).dataValidation = { type:"list", allowBlank:true, formulae:[`Instrucciones!$A$${ini}:$A$${fin}`], showErrorMessage:true, errorTitle:"Estado no válido", error:"Elige un estado de la lista" };
      ws.getCell(`E${i}`).fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFFFF2CC" } };
      for (const col of ["C","D"]) ws.getCell(`${col}${i}`).font = { color:{ argb:"FF777777" } };
    }
    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })); a.download = nombre; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch(e){
    console.warn("ExcelJS no disponible: plantilla sin desplegable", e);
    const wb = XLSX.utils.book_new(); const ws = XLSX.utils.aoa_to_sheet([COLS_EST, ...filas]); ws["!cols"] = [22,16,54,16,18,40].map(w => ({ wch:w }));
    XLSX.utils.book_append_sheet(wb, ws, "Estados artículos"); const wi = XLSX.utils.aoa_to_sheet(instr); wi["!cols"] = [{ wch:110 }, { wch:14 }]; XLSX.utils.book_append_sheet(wb, wi, "Instrucciones");
    XLSX.writeFile(wb, nombre);
  }
}

// Lectura del Excel de estados: validación y resumen antes de aplicar
const norm = t => String(t == null ? "" : t).normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
async function leerEstados(file){
  try{
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array" });
    const hn = wb.SheetNames.find(n => norm(n) === "estados articulos") || wb.SheetNames[0];
    const A = XLSX.utils.sheet_to_json(wb.Sheets[hn], { header:1, raw:false, defval:"" });
    const hi = A.findIndex(r => r.some(v => norm(v) === "codigo articulo")); if (hi < 0) throw new Error("No encuentro la columna «Código artículo». Usa la plantilla.");
    const H = A[hi].map(norm), col = n => H.indexOf(n);
    const cI = col("codigo articulo"), cC = col("configuracion"), cE = col("estado nuevo"), cN = col("nota");
    if (cE < 0) throw new Error("No encuentro la columna «Estado nuevo». Usa la plantilla.");
    const porNombre = new Map(); for (const e of S.estados){ porNombre.set(norm(e.nombre), e); porNombre.set(norm(e.codigo), e); }
    const combos = new Map(); const add = (i, c) => { if (!combos.has(i)) combos.set(i, new Set()); combos.get(i).add(c || ""); };
    for (const x of S.lineas) add(x.itemid, x.configid); for (const a of S.artEst.values()) add(a.itemid, a.configid);
    const actual = (i, c) => { const a = S.artEst.get(ckey(i, c)); if (a) return a.estado; const x = S.lineas.find(l => l.itemid === i && l.configid === c); return x ? x.estadoCod : null; };
    const cambios = [], errores = []; let iguales = 0, vacias = 0;
    A.slice(hi + 1).forEach((r, j) => {
      const fila = hi + j + 2, item = String(r[cI] || "").trim(), cfg = cC < 0 ? "" : String(r[cC] || "").trim(), en = String(r[cE] || "").trim(), nota = cN < 0 ? "" : String(r[cN] || "").trim();
      if (!item && !en) return;
      if (!en){ vacias++; return; }
      if (!item){ errores.push([fila, "", cfg, "Falta el código de artículo"]); return; }
      const e = porNombre.get(norm(en)); if (!e){ errores.push([fila, item, cfg, `Estado «${en}» no existe`]); return; }
      if (!combos.has(item)){ errores.push([fila, item, cfg, "El artículo no está en el inventario ni en el maestro de estados"]); return; }
      const cfgs = cfg === "*" ? [...combos.get(item)] : [cfg];
      if (cfg !== "*" && !combos.get(item).has(cfg)){ errores.push([fila, item, cfg, `Configuración no encontrada (este artículo tiene: ${[...combos.get(item)].map(c => c || "sin configuración").join(", ")})`]); return; }
      for (const c of cfgs){ const de = actual(item, c); if (de === e.codigo && !nota){ iguales++; continue; } cambios.push({ itemid:item, configid:c, estado:e.codigo, nota, de }); }
    });
    previewEstados(file.name, cambios, errores, iguales, vacias);
  } catch(e){ console.error(e); toast("No se ha podido leer el Excel: " + (e.message || "error")); }
}
function previewEstados(fichero, cambios, errores, iguales, vacias){
  let dlg = document.getElementById("dlgInvEst"); if (dlg) dlg.remove();
  dlg = el("dialog","cie-dlg"); dlg.id = "dlgInvEst"; dlg.style.maxWidth = "980px"; document.body.append(dlg);
  const h = el("div","cie-dlgh"); h.append(el("h2",null,"Cambios de estado · " + fichero)); const x = el("button","btn small","Cancelar"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(x); dlg.append(h);
  dlg.append(el("p","sub", `${cambios.length} cambio${cambios.length === 1 ? "" : "s"} para aplicar · ${iguales} sin cambio · ${vacias} fila${vacias === 1 ? "" : "s"} sin estado nuevo · ${errores.length} error${errores.length === 1 ? "" : "es"} (no se aplican)`));
  const nom = c => S.estMap.get(c) || c || "(sin registrar)";
  if (cambios.length){
    const res = new Map(); for (const c of cambios){ const k = nom(c.de) + " → " + nom(c.estado); res.set(k, (res.get(k) || 0) + 1); }
    const t = el("table","tbl cie-tbl cie-estrecha inv-dt"); const hr = el("tr"); hr.append(el("th",null,"Cambio"), el("th","n","Artículos")); t.createTHead().append(hr);
    const tb = el("tbody"); for (const [k, n] of res){ const tr = el("tr"); tr.append(el("td",null,k), el("td","n",String(n))); tb.append(tr); } t.append(tb);
    dlg.append(el("h3","cie-h3","Resumen"), t);
  }
  if (errores.length){
    const t = el("table","tbl cie-tbl cie-estrecha inv-dt"); const hr = el("tr"); for (const c of ["Fila","Código","Configuración","Motivo"]) hr.append(el("th",null,c)); t.createTHead().append(hr);
    const tb = el("tbody"); for (const e of errores.slice(0, 300)){ const tr = el("tr"); for (const v of e) tr.append(el("td", null, String(v))); tb.append(tr); } t.append(tb);
    const w = el("div","tblwrap cie-wrap"); w.append(t); dlg.append(el("h3","cie-h3","Errores"), w);
  }
  const bar = el("div","cie-dlgbar"); const msg = el("p","hint");
  const ap = el("button","btn","Aplicar " + cambios.length + " cambio" + (cambios.length === 1 ? "" : "s")); ap.type = "button"; ap.disabled = !cambios.length;
  ap.addEventListener("click", async () => {
    ap.disabled = true; msg.textContent = "Guardando…";
    try{
      for (let i = 0; i < cambios.length; i += 1000){ const p = cambios.slice(i, i + 1000).map(c => ({ itemid:c.itemid, configid:c.configid, estado:c.estado, nota:c.nota || null }));
        const r = await fm().rpc("articulo_estado_bloque", { p }); if (r.error) throw r.error; }
      toast(`Estados actualizados: ${cambios.length}`); dlg.close(); await cargarEstados(); render();
    } catch(e){ console.error(e); msg.textContent = "No se ha podido guardar: " + (e.message || "error"); ap.disabled = false; }
  });
  bar.append(ap, msg); dlg.append(bar);
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
}

// ---------- Provisión por depreciación ----------
// % de provisión = suma del % de cada año SIN movimiento (de los tipos elegidos) desde el último año con movimiento
// hasta el año del cierre, con un máximo del 100 %. Desde 2023. Los artículos en estado «Novedad» no se provisionan.
const TIPOS_MOV = ["Ventas","Producción","Compras","Recuentos","Traspasos","Activos fijos"];
const ANIO_INI = 2023;
const P = { mes:null, tipos:["Ventas","Producción","Compras"], pct:{}, paramMes:null, cache:new Map(), cargando:false, guardadas:null, cargas:null, orden:{ col:"prov", dir:-1 }, nota:"", solo:false, bucket:null, ajustes:null };
const anios = mes => { const out = []; for (let y = ANIO_INI; y <= +mes.slice(0,4); y++) out.push(y); return out; };
const pctAcum = (yUlt, ys) => Math.min(100, ys.filter(y => yUlt == null || y > yUlt).reduce((s, y) => s + (+P.pct[y] || 0), 0));
async function provDatos(){
  if (P.guardadas == null){ const r = await fz().from("inv_provisiones").select("*").order("mes"); P.guardadas = r.error ? [] : r.data; if (r.error) console.warn(r.error); }
  if (P.ajustes == null){ try{ const A = await paginar(() => fz().from("inv_provision_ajustes").select("itemid,configid,pct,nota,actualizado_en").order("itemid").order("configid")); P.ajustes = new Map(A.map(a => [ckey(a.itemid, a.configid || ""), a])); } catch(e){ console.warn("Sin ajustes de provisión (¿migración 66?)", e); P.ajustes = new Map(); } }
  if (P.cargas == null){ const r = await fz().from("inv_mov_cargas").select("*").order("anio"); P.cargas = r.error ? [] : r.data; if (r.error) console.warn(r.error); }
  // Parámetros: los guardados para ese cierre o, si no hay, los últimos guardados
  if (P.paramMes !== P.mes){ const g = P.guardadas.find(x => x.mes === P.mes) || P.guardadas[P.guardadas.length - 1];
    if (g){ P.tipos = [...g.tipos]; P.pct = { ...g.pct }; } P.paramMes = P.mes; }
  const key = P.mes + "|" + [...P.tipos].sort().join(",");
  if (!P.cache.has(key)){
    const rows = P.tipos.length ? await paginar(() => fz().rpc("inv_ultimo_mov", { p_hasta:P.mes, p_tipos:P.tipos })) : [];
    P.cache.set(key, new Map(rows.map(x => [ckey(x.itemid, x.configid || ""), x])));
  }
  return P.cache.get(key);
}
function tabProv(box, refs){
  const key = P.mes + "|" + [...P.tipos].sort().join(",");
  if (!P.cache.has(key) || P.guardadas == null || P.ajustes == null || P.paramMes !== P.mes){
    box.append(el("div","card empty","Calculando el último movimiento de cada artículo…"));
    if (!P.cargando){ P.cargando = true; provDatos().catch(e => { console.error(e); toast("No se han podido leer los movimientos (¿migración 64?)"); P.cache.set(key, new Map()); P.guardadas = P.guardadas || []; P.cargas = P.cargas || []; P.paramMes = P.mes; })
      .finally(() => { P.cargando = false; render(); }); }
    return;
  }
  const ult = P.cache.get(key), ys = anios(P.mes), yC = ys[ys.length - 1], mes = P.mes;
  if (!P.tipos.length){ const c = el("div","card inv-prov-par"); c.append(ddMulti(ctx.ui, "inv-ptipos", "Movimientos que cuentan", TIPOS_MOV.map(v => ({ v, l:v })), [DD_NINGUNO], sel => { P.tipos = !sel.length ? [...TIPOS_MOV] : TIPOS_MOV.filter(t => sel.includes(t)); render(); }, () => render()), el("p","inv-revisar","Elige al menos un tipo de movimiento para calcular la provisión.")); box.append(c); return; }
  // Sin los movimientos de todos los años no se calcula: todo saldría «sin movimiento» y provisionado
  const cargados = new Set((P.cargas || []).map(c => c.anio)), faltanMov = ys.filter(y => !cargados.has(y));
  if (faltanMov.length){
    const c = el("div","card inv-prov-par");
    c.append(el("p","inv-revisar", (P.cargas || []).length ? `Faltan los movimientos de ${faltanMov.join(", ")}. Sin ellos no se puede saber qué referencias se han movido y no se calcula la provisión.` : "Aún no hay movimientos cargados. Sin ellos no se puede saber qué referencias se han movido y no se calcula la provisión."));
    c.append(el("p","hint","Sube «Inventario_movimientos_2023-2026.xlsx» en «Actualizar datos» (al final de esta página). Después, cada carga mensual del inventario actualiza los movimientos del año en curso."));
    box.append(c); return;
  }
  const nov = S.estados.find(e => e.codigo === "novedad"), novN = nov ? nov.nombre : "Novedad";
  // Filas: referencias con valor en el cierre
  const filasP = [];
  for (const r of refs){ const a = r.m.get(mes); const v = a ? a.v : 0; if (v <= 0.005) continue;
    const u = ult.get(ckey(r.itemid, r.configid || "")), yU = u ? +u.ultima_fecha.slice(0,4) : null, excl = r.estado === novN;
    const sin = ys.filter(y => yU == null || y > yU).length, pctCalc = excl ? 0 : pctAcum(yU, ys);
    const aj = excl ? null : P.ajustes.get(ckey(r.itemid, r.configid || "")), pct = aj ? +aj.pct : pctCalc;
    filasP.push({ r, v, u:a.u, pctCalc, manual:!!aj, aj, ultF:u ? u.ultima_fecha : null, ultT:u ? u.tipo : "", anios:u && u.anios ? u.anios : (yU ? [yU] : []), yU, sin, pct, prov:v * pct / 100, excl }); }
  const tv = filasP.reduce((s, f) => s + f.v, 0), tp = filasP.reduce((s, f) => s + f.prov, 0);

  // Parámetros
  const par = el("div","card inv-prov-par");
  const fila1 = el("div","inv-prov-fila");
  const selT = P.tipos.length === TIPOS_MOV.length ? [] : P.tipos.length ? P.tipos : [DD_NINGUNO];
  fila1.append(ddMulti(ctx.ui, "inv-ptipos", "Movimientos que cuentan", TIPOS_MOV.map(v => ({ v, l:v })), selT, sel => { P.tipos = !sel.length ? [...TIPOS_MOV] : TIPOS_MOV.filter(t => sel.includes(t)); render(); }, () => render()));
  const pc = el("div","inv-prov-pct"); pc.append(el("span",null,"% por cada año sin movimiento:"));
  for (const y of ys){ const i = el("input"); i.type = "number"; i.min = "0"; i.max = "100"; i.step = "1"; i.value = P.pct[y] ?? ""; i.placeholder = "0"; i.dataset.k = "inv-pct-" + y;
    i.addEventListener("input", () => { P.pct[y] = i.value === "" ? 0 : Math.max(0, +i.value); clearTimeout(P.t); P.t = setTimeout(render, 400); });
    const l = el("label"); l.append(document.createTextNode(y + " "), i, document.createTextNode(" %")); pc.append(l); }
  fila1.append(pc); par.append(fila1);
  // Tabla de % resultante por año del último movimiento
  const prev = el("div","inv-prov-prev"); prev.append(el("span",null,"% de provisión según el año del último movimiento (solo cuentan los años posteriores, sin ningún movimiento): "));
  for (const y of [...ys].reverse()) prev.append(el("span","inv-prov-b", `último mov. ${y}: ${pctAcum(y, ys)} %`));
  prev.append(el("span","inv-prov-b", `ningún movimiento desde ${ANIO_INI}: ${pctAcum(null, ys)} %`), el("span","inv-prov-b", `${novN}: no se provisiona`));
  par.append(prev);
  // Movimientos cargados y provisión guardada
  const anosCarg = new Map((P.cargas || []).map(c => [c.anio, c]));
  const faltan = ys.filter(y => !anosCarg.has(y));
  par.append(el("p","hint", (P.cargas || []).length ? "Movimientos cargados: " + [...anosCarg.values()].map(c => `${c.anio}${c.hasta ? " (hasta " + fec(c.hasta) + ")" : ""}`).join(" · ") : "Aún no hay movimientos cargados: sube «Inventario_movimientos_….xlsx» en «Actualizar datos»."));
  const g = (P.guardadas || []).find(x => x.mes === mes);
  if (g) par.append(el("p","hint", `Provisión de ${mlarga(mes).toLowerCase()} guardada el ${new Date(g.guardado_en).toLocaleDateString("es-ES")}: ${num(+g.provision)} € · movimientos: ${g.tipos.join(", ")} · % por año: ${Object.entries(g.pct).map(([y, p]) => y + " " + p + " %").join(", ")}${g.nota ? " · " + g.nota : ""}.`));
  if (puedeEd()){
    const fg = el("div","inv-estedit"); const nt = el("input"); nt.placeholder = "Nota (opcional)"; nt.value = P.nota; nt.addEventListener("input", () => { P.nota = nt.value; });
    const filtros = S.alm.length || S.q || Object.values(S.f).some(a => a.length);
    const b = el("button","btn small", `Guardar provisión de ${mlarga(mes).toLowerCase()}`); b.type = "button"; b.disabled = !!filtros || !P.tipos.length;
    if (filtros) b.title = "Quita los filtros para guardar la provisión completa";
    b.addEventListener("click", async () => {
      b.disabled = true;
      const lineas = filasP.map(f => ({ itemid:f.r.itemid, configid:f.r.configid || "", nombre:f.r.nombre, grupo:f.r.grupo, familia:f.r.familia, estado:f.r.estado, uds:+f.u.toFixed(4), valor:+f.v.toFixed(2), pct_calc:f.pctCalc, manual:f.manual, ultima_fecha:f.ultF || "", ultimo_tipo:f.ultT, anios_sin:f.sin, pct:f.pct, provision:+f.prov.toFixed(2) }));
      const pct = {}; for (const y of ys) pct[y] = +P.pct[y] || 0;
      const { data, error } = await fz().rpc("inv_provision_guardar", { p_mes:mes, p_tipos:P.tipos, p_pct:pct, p_nota:P.nota, p_lineas:lineas });
      b.disabled = false;
      if (error){ console.error(error); toast("No se ha podido guardar la provisión"); return; }
      toast(`Provisión guardada: ${num(+data)} €`); P.guardadas = null; P.paramMes = null; render();
    });
    fg.append(nt, b); if (filtros) fg.append(el("span","hint","Quita los filtros para guardarla.")); par.append(fg);
  }
  box.append(par);

  // KPI
  const k = el("div","kpis");
  k.append(kpi(`Valor ${mlarga(mes).toLowerCase()}`, num(tv) + " €"), kpi("Provisión por depreciación", num(tp) + " €", tv ? pctf(tp / tv) + " del valor" : null, "down"));
  const vn = filasP.filter(f => f.excl).reduce((s, f) => s + f.v, 0); if (vn) k.append(kpi(`${novN} (no se provisiona)`, num(vn) + " €"));
  const man = filasP.filter(f => f.manual); if (man.length) k.append(kpi("Referencias con % manual", num(man.length), `provisión ${num(man.reduce((s, f) => s + f.prov, 0))} €`));
  box.append(k);

  // Resumen por año del último movimiento
  const sinTxt = y => { const a = ys.filter(x => x > y); return a.length ? `sin movimiento en ${a.length > 1 ? a[0] + "-" + a[a.length - 1] : a[0]}` : "con movimiento en el año del cierre"; };
  const grp = new Map(); const lab = f => f.excl ? `${novN} (excluido)` : f.yU == null ? `Ningún movimiento desde ${ANIO_INI} (${ANIO_INI}-${yC})` : `Último movimiento en ${f.yU} → ${sinTxt(f.yU)}`;
  for (const f of filasP){ const a = grp.get(lab(f)) || { n:0, v:0, p:0, pct:f.pct }; a.n++; a.v += f.v; a.p += f.prov; grp.set(lab(f), a); }
  const ordL = l => { const m = l.match(/^Último movimiento en (\d{4})/); return m ? -(+m[1]) : l.startsWith("Ningún") ? 1 : 2; };
  const t1 = el("table","tbl cie-tbl cie-estrecha"); const h1 = el("tr"); for (const c of ["Último movimiento","Referencias","Valor €","% provisión","Provisión €"]) h1.append(el("th", c === "Último movimiento" ? null : "n", c)); t1.createTHead().append(h1);
  const b1 = el("tbody"); t1.append(b1);
  if (P.bucket && !grp.has(P.bucket)) P.bucket = null;
  for (const [l, a] of [...grp].sort((x, y) => ordL(x[0]) - ordL(y[0]))){ const tr = el("tr", "inv-prov-bk" + (P.bucket === l ? " on" : "")); tr.title = P.bucket === l ? "Quitar el filtro" : "Ver estas referencias en el detalle";
    tr.addEventListener("click", () => { P.bucket = P.bucket === l ? null : l; S.ab = new Map(); S.def = P.bucket ? 9 : 1; render(); setTimeout(() => document.querySelector(".inv-prov-dethd")?.scrollIntoView({ behavior:"smooth", block:"start" }), 50); }); tr.append(el("td",null,l), el("td","n",num(a.n)), el("td","n",num(a.v)), el("td","n",pctf(a.v ? a.p / a.v : 0)), el("td","n",num(a.p))); b1.append(tr); }
  const trt = el("tr","cie-calc"); trt.append(el("td",null,"Total"), el("td","n",num(filasP.length)), el("td","n",num(tv)), el("td","n", tv ? pctf(tp / tv) : ""), el("td","n",num(tp))); b1.append(trt);
  const w1 = el("div","tblwrap cie-wrap"); w1.append(t1); box.append(el("h3","cie-h3","Resumen por año del último movimiento"), el("p","hint","Pulsa una línea para ver sus referencias en el detalle; vuelve a pulsarla para quitar el filtro."), w1);

  // Detalle: grupo › familia › referencia (opción de ver solo las que llevan provisión)
  const raiz = { hijos:new Map(), v:0, p:0 };
  const verDet = filasP.filter(f => (!P.solo || f.prov > 0.005) && (!P.bucket || lab(f) === P.bucket));
  for (const f of verDet){ const r = f.r; raiz.v += f.v; raiz.p += f.prov;
    if (!raiz.hijos.has(r.grupo)) raiz.hijos.set(r.grupo, { lab:r.grupo, niv:0, hijos:new Map(), v:0, p:0 }); const gn = raiz.hijos.get(r.grupo); gn.v += f.v; gn.p += f.prov;
    if (!gn.hijos.has(r.familia)) gn.hijos.set(r.familia, { lab:r.familia, niv:1, hijos:new Map(), v:0, p:0 }); const fn = gn.hijos.get(r.familia); fn.v += f.v; fn.p += f.prov;
    fn.hijos.set(r.k, { lab:r.k, niv:2, f, hijos:new Map(), v:f.v, p:f.prov }); }
  const { col, dir } = P.orden;
  const clave = n => col === "uds" ? (n.f ? n.f.u : 0) : col === "valor" ? n.v : col === "prov" ? n.p : col === "pct" ? (n.v ? n.p / n.v : 0) : col === "ult" ? (n.f ? (n.f.ultF || "0000") : "") : col === "sin" ? (n.f ? n.f.sin : 0) : n.lab;
  const ordH = n => [...n.hijos.values()].sort((a, b) => { if (col === "lab" && a.niv === 0) return ordGrupo(a.lab) - ordGrupo(b.lab); const x = clave(a), y = clave(b); return dir * (typeof x === "string" ? String(x).localeCompare(String(y), "es") : x - y); });
  const t = el("table","tbl fija cie-tbl cie-estrecha inv-tbl"); const hr = el("tr");
  const th = (txt, c, cls) => { const e = el("th", cls || null); const b = el("button","inv-ord", txt + (col === c ? (dir > 0 ? " ▲" : " ▼") : "")); b.type = "button";
    b.addEventListener("click", () => { P.orden = col === c ? { col:c, dir:-dir } : { col:c, dir: c === "lab" ? 1 : -1 }; render(); }); e.append(b); hr.append(e); };
  th("Grupo › Familia › Referencia", "lab"); hr.append(el("th",null,"Descripción"), el("th",null,"Estado")); th("Unidades", "uds", "n cie-sep"); th("Valor €", "valor", "n"); th("Último movimiento", "ult"); hr.append(el("th",null,"Tipo"), el("th",null,"Años con movimiento")); th("Años sin mov.", "sin", "n"); th("% provisión", "pct", "n"); th("Provisión €", "prov", "n");
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const baja = (n, k0) => { for (const c of ordH(n)){ const kk = "P›" + k0 + "›" + c.lab, tiene = c.hijos.size > 0, ab = tiene && abierto(kk, c.niv);
    const tr = el("tr", c.f ? "cie-lin" : c.niv === 0 ? "wk" : "cie-n2"); const td = el("td"); td.style.paddingLeft = (8 + 16 * c.niv + (tiene ? 0 : 24)) + "px";
    if (tiene){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.addEventListener("click", () => { S.ab.set(kk, !ab); render(); }); td.append(b, document.createTextNode(c.lab)); }
    else { const a = el("button","inv-ref", c.lab); a.type = "button"; a.title = "Ver la valoración y los movimientos"; a.addEventListener("click", () => detalle(c.f.r)); td.append(a); }
    tr.append(td, el("td","inv-nom", c.f ? c.f.r.nombre || "" : "")); const te = el("td","inv-est"); if (c.f) te.append(puedeEd() ? selEstado(c.f.r) : chipEstado(c.f.r.estado)); tr.append(te);
    tr.append(el("td","n cie-sep", c.f ? num(c.f.u, Math.abs(c.f.u % 1) > 1e-9 ? 2 : 0) : ""), el("td","n", num(c.v)), el("td",null, c.f ? (c.f.ultF ? fec(c.f.ultF) : `ninguno desde ${ANIO_INI}`) : ""), el("td",null, c.f ? c.f.ultT : ""), el("td","inv-anios", c.f ? (c.f.anios.length ? c.f.anios.map(y => String(y)).join(" · ") : "ninguno") : ""),
      el("td","n", c.f ? (c.f.excl ? "—" : String(c.f.sin)) : ""), c.f ? celdaPct(c.f, novN) : celdaPctGrupo(c), el("td","n", num(c.p)));
    tb.append(tr); if (ab) baja(c, kk); } };
  baja(raiz, "");
  const tt = el("tr","cie-calc"); tt.append(el("td",null,"Total"), el("td"), el("td"), el("td","cie-sep"), el("td","n",num(raiz.v)), el("td"), el("td"), el("td"), el("td"), el("td","n", raiz.v ? pctf(raiz.p / raiz.v) : ""), el("td","n",num(raiz.p))); tb.append(tt);
  const w = el("div","tblwrap cie-wrap"); w.append(t);
  const hd = el("div","inv-prov-dethd"); hd.append(el("h3","cie-h3","Detalle por referencia"));
  const sw = seg([["todas","Todas"],["prov","Solo con provisión"]], P.solo ? "prov" : "todas", v => { P.solo = v === "prov"; render(); }); hd.append(sw);
  hd.append(el("span","hint", `${verDet.length.toLocaleString("es-ES")} referencia${verDet.length === 1 ? "" : "s"}${P.solo ? " con provisión" : ""}`));
  if (P.bucket){ const ch = el("button","btn small inv-prov-chip", P.bucket + "  ✕"); ch.type = "button"; ch.title = "Quitar el filtro"; ch.addEventListener("click", () => { P.bucket = null; S.ab = new Map(); S.def = 1; render(); }); hd.append(ch); }
  box.append(hd, w);
}

// % de provisión de una referencia: editable (ajuste manual que sustituye al calculado) si hay permiso de edición
function celdaPct(f, novN){
  const td = el("td","n inv-pctcell");
  if (f.excl){ td.textContent = novN; return td; }
  if (!puedeEd()){ td.textContent = pctf(f.pct / 100); if (f.manual){ td.classList.add("inv-man"); td.title = `% manual (calculado: ${f.pctCalc} %)`; } return td; }
  td.append(el("span","inv-sr", pctf(f.pct / 100)));
  const i = el("input"); i.type = "number"; i.min = "0"; i.max = "100"; i.step = "any"; i.value = String(+f.pct.toFixed(2)); i.title = f.manual ? `% manual. Calculado: ${f.pctCalc} %. Borra el valor para volver al calculado.` : "Escribe otro % para fijarlo a mano en esta referencia";
  if (f.manual) i.classList.add("inv-man");
  const guarda = async () => {
    const t = i.value.trim(), k = { itemid:f.r.itemid, configid:f.r.configid || "" };
    if (t === "" || (!f.manual && +t === f.pctCalc)){ if (f.manual){ const { error } = await fz().from("inv_provision_ajustes").delete().eq("itemid", k.itemid).eq("configid", k.configid); if (error){ toast("No se ha podido quitar el ajuste"); return; } P.ajustes.delete(ckey(k.itemid, k.configid)); toast("Vuelve al % calculado"); render(); } else i.value = String(f.pct); return; }
    const v = Math.min(100, Math.max(0, +t.replace(",", "."))); if (!isFinite(v)){ i.value = String(f.pct); return; }
    if (f.manual && v === +f.pct) return;
    const { data, error } = await fz().from("inv_provision_ajustes").upsert({ ...k, pct:v }).select().single();
    if (error){ console.error(error); toast("No se ha podido guardar el % (¿migración 66?)"); return; }
    P.ajustes.set(ckey(k.itemid, k.configid), data); toast(`${f.r.k}: ${v} % fijado a mano`); render();
  };
  i.addEventListener("change", guarda); i.addEventListener("keydown", e => { if (e.key === "Enter") i.blur(); });
  td.append(i);
  if (f.manual){ const b = el("button","inv-reset","↺"); b.type = "button"; b.title = `Volver al calculado (${f.pctCalc} %)`; b.addEventListener("click", () => { i.value = ""; guarda(); }); td.append(b); }
  return td;
}
// % de un grupo o familia: al escribirlo se fija a mano en todas sus referencias visibles (sin las de «Novedad»)
const hojas = n => n.f ? [n.f] : [...n.hijos.values()].flatMap(hojas);
async function ajustarEnBloque(fs, pct){
  for (let i = 0; i < fs.length; i += 1000){
    const lote = fs.slice(i, i + 1000);
    if (pct == null){
      for (const f of lote){ const { error } = await fz().from("inv_provision_ajustes").delete().eq("itemid", f.r.itemid).eq("configid", f.r.configid || ""); if (error) throw error; P.ajustes.delete(ckey(f.r.itemid, f.r.configid || "")); }
    } else {
      const { data, error } = await fz().from("inv_provision_ajustes").upsert(lote.map(f => ({ itemid:f.r.itemid, configid:f.r.configid || "", pct }))).select(); if (error) throw error;
      for (const a of data || []) P.ajustes.set(ckey(a.itemid, a.configid || ""), a);
    }
  }
}
function celdaPctGrupo(c){
  const td = el("td","n inv-pctcell"), txt = c.v ? pctf(c.p / c.v) : "";
  if (!puedeEd()){ td.textContent = txt; return td; }
  const fs = hojas(c).filter(f => !f.excl), nMan = fs.filter(f => f.manual).length;
  td.append(el("span","inv-sr", txt));
  const i = el("input"); i.type = "number"; i.min = "0"; i.max = "100"; i.step = "any"; i.placeholder = txt.replace(" %", "");
  i.title = `Escribe un % para fijarlo a mano en las ${fs.length} referencias de «${c.lab}» que se ven ahora (sin las de Novedad)`;
  i.addEventListener("keydown", e => { if (e.key === "Enter") i.blur(); });
  i.addEventListener("change", async () => {
    const t = i.value.trim(); if (t === "") return;
    const v = Math.min(100, Math.max(0, +t.replace(",", "."))); if (!isFinite(v) || !fs.length){ i.value = ""; return; }
    if (!confirm(`¿Fijar un ${v} % de provisión en las ${fs.length} referencias de «${c.lab}» que se ven ahora?${nMan ? `\n${nMan} ya tenían un % manual y se sustituye.` : ""}\n\nSe aplica en todos los cierres hasta que lo quites (↺).`)){ i.value = ""; return; }
    try{ await ajustarEnBloque(fs, v); toast(`${c.lab}: ${v} % en ${fs.length} referencias`); }
    catch(e){ console.error(e); toast("No se ha podido guardar el % (¿migración 66?)"); }
    render();
  });
  td.append(i);
  if (nMan){ const b = el("button","inv-reset","↺"); b.type = "button"; b.title = `Quitar el % manual de las ${nMan} referencias de «${c.lab}» que lo tienen y volver al calculado`;
    b.addEventListener("click", async () => {
      if (!confirm(`¿Quitar el % manual de ${nMan} referencias de «${c.lab}» y volver al calculado?`)) return;
      try{ await ajustarEnBloque(fs.filter(f => f.manual), null); toast(`${c.lab}: vuelve al % calculado`); } catch(e){ console.error(e); toast("No se ha podido quitar el ajuste"); }
      render(); });
    td.append(b); }
  return td;
}
// Estado comercial editable en la tabla (con permiso de edición)
function selEstado(r){
  const s = el("select","inv-estsel"); for (const e of S.estados) s.append(new Option(e.nombre, e.codigo));
  const cod = (S.estados.find(e => e.nombre === r.estado) || {}).codigo || "normal"; s.value = cod; s.style.setProperty("--c", colorEstado(r.estado));
  s.addEventListener("change", async () => {
    const { error } = await fm().from("articulo_estado").upsert({ itemid:r.itemid, configid:r.configid || "", estado:s.value, origen:"Manual", revisar:null });
    if (error){ console.error(error); toast("No se ha podido cambiar el estado"); s.value = cod; return; }
    toast(`${r.k}: ${S.estMap.get(s.value) || s.value}`); await cargarEstados(); render();
  });
  return s;
}

// Movimientos de un artículo por año y tipo (ficha de la referencia)
async function movimientosFicha(box, r){
  try{
    const { data, error } = await fz().from("inv_movimientos").select("mes,grupo,movimientos,qty_entrada,qty_salida,ultima_fecha").eq("itemid", r.itemid).eq("configid", r.configid || "").order("mes");
    if (error) throw error; if (!data.length){ box.append(el("p","hint","Sin movimientos registrados desde " + ANIO_INI + ".")); return; }
    const ys = [...new Set(data.map(x => +x.mes.slice(0,4)))].sort(), tipos = TIPOS_MOV.filter(t => data.some(x => x.grupo === t));
    const t = el("table","tbl cie-tbl cie-estrecha inv-dt"); const hr = el("tr"); hr.append(el("th",null,"Año")); for (const tp of tipos) hr.append(el("th","n",tp)); hr.append(el("th",null,"Último movimiento")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    for (const y of ys){ const dy = data.filter(x => +x.mes.slice(0,4) === y); const tr = el("tr"); tr.append(el("td",null,String(y)));
      for (const tp of tipos){ const d = dy.filter(x => x.grupo === tp); const n = d.reduce((s, x) => s + x.movimientos, 0); tr.append(el("td","n", n ? num(n) : "")); }
      const u = dy.reduce((m, x) => x.ultima_fecha > m.f ? { f:x.ultima_fecha, g:x.grupo } : m, { f:"", g:"" }); tr.append(el("td",null, u.f ? `${fec(u.f)} · ${u.g}` : "")); tb.append(tr); }
    box.append(el("h3","cie-h3","Movimientos por año (nº de movimientos por tipo)"), t);
  } catch(e){ console.warn(e); }
}

// Carga de movimientos: cada año que trae el fichero se sustituye entero
async function cargarMovimientos(M, fichero, set){
  const porAnio = new Map();
  for (const x of M){ const mes = dia(x.mes); if (!mes) continue; const y = +mes.slice(0,4);
    if (!porAnio.has(y)) porAnio.set(y, []);
    porAnio.get(y).push({ mes, itemid:txt(x.itemid), configid:txt(x.configid) || "", grupo:txt(x.grupo), movimientos:nm(x.movimientos) || 0, qty_entrada:nm(x.qty_entrada) || 0, qty_salida:nm(x.qty_salida) || 0, ultima_fecha:dia(x.ultima_fecha), _f:txt(x.fichero) }); }
  const res = [];
  for (const [y, rows] of [...porAnio].sort((a, b) => a[0] - b[0])){
    const b = await fz().rpc("inv_mov_borrar", { p_anio:y }); if (b.error) throw b.error;
    const fich = rows.find(r => r._f)?._f || fichero; for (const r of rows) delete r._f;
    for (let i = 0; i < rows.length; i += 2000){ set(`Movimientos ${y}: guardando ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 2000, rows.length).toLocaleString("es-ES")} de ${rows.length.toLocaleString("es-ES")}…`);
      const r = await fz().from("inv_movimientos").insert(rows.slice(i, i + 2000)); if (r.error) throw r.error; }
    const hasta = rows.reduce((m, r) => r.ultima_fecha > m ? r.ultima_fecha : m, "");
    const u = await fz().from("inv_mov_cargas").upsert({ anio:y, fichero:fich, hasta, filas:rows.length, cargado_en:new Date().toISOString() }); if (u.error) throw u.error;
    res.push(y);
  }
  return res.length ? ` Movimientos: ${res.join(", ")}.` : "";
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
  d.append(el("p","hint","Elige el Excel «Inventario_valorado_carga_….xlsx» (hojas «Cierres», «Lineas», «Capas» y «Movimientos»): se sustituyen los meses y los años de movimientos que traiga; el resto no se toca. Los movimientos de años cerrados se cargan una vez con «Inventario_movimientos_….xlsx»."));
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx";
  const msg = S.msg || (S.msg = el("p","hint upmsg"));
  inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], msg, inp)); });
  d.append(inp, msg); box.append(d);
}
const txt = v => v == null ? null : String(v).trim();
const dia = v => { if (v == null || v === "") return null; if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`; const s = String(v).trim(); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0,10) : null; };
const nm = v => v == null || v === "" ? null : +v;
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; pasoEspera(t); }, hechas = [];
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type:"array", dense:true, cellDates:true, cellFormula:false, cellHTML:false, cellText:false, cellStyles:false });
    const hoja = n => { const h = wb.SheetNames.find(x => x.trim().toLowerCase() === n); if (!h) throw new Error(`El fichero no tiene la hoja «${n}».`); return XLSX.utils.sheet_to_json(wb.Sheets[h], { raw:true, defval:null }); };
    const tiene = n => wb.SheetNames.some(x => x.trim().toLowerCase() === n);
    let txtMov = "";
    if (tiene("movimientos")) txtMov = await cargarMovimientos(hoja("movimientos"), file.name, set);
    if (!tiene("cierres")){ set("Hecho." + txtMov); toast("Movimientos actualizados"); P.cache = new Map(); P.cargas = null; inp.disabled = false; inp.value = ""; render(); return; }
    const C = hoja("cierres"), L = hoja("lineas"), K = hoja("capas");
    for (const c of C){
      const mes = dia(c.mes); if (!mes) continue;
      const carga = Date.now(), h = { mes, carga, activa:false }; hechas.push(h);
      const lin = L.filter(x => dia(x.mes) === mes).map(x => ({ carga, mes, itemid:txt(x.itemid), configid:txt(x.configid) || "", searchkey:txt(x.searchkey), nombre:txt(x.nombre), grupo:txt(x.grupo), familia:txt(x.familia), almacen:txt(x.almacen),
        uds:nm(x.uds) || 0, coste_unit:nm(x.coste_unit), valor:nm(x.valor) || 0, criterio:txt(x.criterio), tipo:txt(x.tipo), origen:txt(x.origen), fecha_origen:dia(x.fecha_origen) }));
      const cap = K.filter(x => dia(x.mes) === mes).map(x => ({ carga, mes, searchkey:txt(x.searchkey), orden:nm(x.orden), origen:txt(x.origen), fecha:dia(x.fecha), documento:txt(x.documento), proveedor:txt(x.proveedor), uds:nm(x.uds), precio:nm(x.precio), importe:nm(x.importe) }));
      for (let i = 0; i < lin.length; i += 2000){ set(`${mlarga(mes)}: guardando líneas ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 2000, lin.length).toLocaleString("es-ES")} de ${lin.length.toLocaleString("es-ES")}…`);
        const r = await fz().from("inv_lineas").insert(lin.slice(i, i + 2000)); if (r.error) throw r.error; }
      for (let i = 0; i < cap.length; i += 2000){ const r = await fz().from("inv_capas").insert(cap.slice(i, i + 2000)); if (r.error) throw r.error; }
      const r = await fz().from("inv_cierres").upsert({ mes, carga, version:txt(c.version) || "Nueva", fichero:txt(c.fichero) || file.name, nota:txt(c.nota), filas:lin.length,
        uds:lin.reduce((s, x) => s + x.uds, 0), valor:lin.reduce((s, x) => s + x.valor, 0), cargado_en:new Date().toISOString() }); if (r.error) throw r.error;
      h.activa = true; const l = await fz().rpc("inv_limpiar", { p_mes:mes }); if (l.error) console.warn(l.error);
    }
    // Estado comercial: sincroniza con la «@» de AX (último mes del fichero en que aparece cada artículo + configuración)
    let txtEst = "";
    try{
      const ult = new Map(); for (const x of L){ const m = dia(x.mes), k = ckey(txt(x.itemid), txt(x.configid) || ""); const u = ult.get(k); if (!u || m >= u.m) ult.set(k, { m, itemid:txt(x.itemid), configid:txt(x.configid) || "", arroba:/^\s*@/.test(txt(x.nombre) || "") }); }
      const p = [...ult.values()].filter(v => v.itemid).map(({ itemid, configid, arroba }) => ({ itemid, configid, arroba }));
      const r = await fm().rpc("articulo_estado_ax", { p }); if (r.error) throw r.error;
      const d = r.data || {}; txtEst = ` Estados: ${d.altas || 0} altas, ${d.a_extinguir || 0} pasan a A extinguir, ${d.revisar || 0} para revisar.`;
    } catch(e){ console.warn("Estados no sincronizados (¿migración 63?)", e); txtEst = " (Estados comerciales sin sincronizar: falta la migración 63.)"; }
    set(`Hecho: ${hechas.map(h => mlarga(h.mes)).join(", ")}.${txtEst}${txtMov}`); P.cache = new Map(); P.cargas = null; toast("Inventario actualizado");
    S.cierres = null; S.lineas = null; render();
  } catch(e){
    console.error(e); set("No se ha podido cargar: " + (e.message || "error"));
    for (const h of hechas){ if (!h.activa){ await fz().from("inv_lineas").delete().eq("mes", h.mes).eq("carga", h.carga); await fz().from("inv_capas").delete().eq("mes", h.mes).eq("carga", h.carga); } }
  }
  inp.disabled = false; inp.value = "";
}
