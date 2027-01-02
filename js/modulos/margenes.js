// APP B10 · Finanzas › Márgenes por producto
// Venta neta, coste estándar de fabricación (consumo de materiales + mano de obra directa + coste sin desglose) y margen por producto,
// a partir de la hoja «Ventas_Coste» del Excel de márgenes (una fila por línea de factura de venta con su coste ya cruzado).
// Pestañas: Análisis detalle (mes de análisis, filtros y árbol UEN › Grupo › Familia › Producto › Artículo) y
// Análisis evolución (importes y % mes a mes). Datos en el esquema «finanzas» (migración 49). Permiso: «margenes».
import { sb, ctx, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista, ddMulti } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";

const MESES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
const MESES_L = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
// Orden fijo de UEN y grupos (el resto, por venta)
const ORD_UEN = ["Ducha","Baño","Aseo","Otros ingresos"];
const ORD_GRUPO = ["Platos Solidgreen","Desagües P-HID-DES","Embalajes P-EMB-MAD","Comercializadas P-COM","Exentas BA-SAO",
  "Fabricadas BH Hidromasaje","Fabricadas BP Pintadas","Faldones FF/FL","Sin regla de coste"];
const NIVELES = [["uen","UEN"],["grupo","Grupo"],["familia","Familia"],["producto","Producto"],["articulo","Artículo"]];

const S = { cargas:null, loading:false, error:false, datos:new Map(), cargando:new Set(), anio:null, mes:null, modo:"acum", tab:"detalle",
  f:{ uen:[], grupo:[], familia:[], producto:[] }, soloFiable:true, ab:new Map(), def:{}, msg:null };
const fz = () => sb.schema("finanzas");
const puedeEd = () => nivel("margenes") === "editar";

// ---------- Formatos ----------
const eur = v => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v); if (!r) return Math.abs(v) < 0.005 ? "" : "0";
  return (r < 0 ? "-" : "") + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const pctf = (v, d = 1) => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
// % sobre una base: vacío si no hay base o si el importe es 0 (p. ej. % MOD de un producto comprado)
const div = (a, b) => b && Math.abs(a) >= 0.005 ? a / b : null;
const cob = (a, b) => b ? a / b : null;
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";

// ---------- Carga ----------
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
async function cargarCargas(){
  S.loading = true;
  try{
    const { data, error } = await fz().from("margen_cargas").select("*").order("anio", { ascending:false }); if (error) throw error;
    S.cargas = data;
    if (data.length && (!S.anio || !data.some(c => c.anio === S.anio))){ S.anio = data[0].anio; S.mes = data[0].hasta_mes || 12; }
  } catch(e){ console.error(e); toast("No se han podido leer los márgenes. ¿Está ejecutada la migración 49?"); S.cargas = []; S.error = true; }
  S.loading = false; render();
}
async function cargarAnio(a){
  if (S.cargando.has(a) || S.datos.has(a)) return; S.cargando.add(a);
  try{
    const filas = await paginar(() => fz().from("v_margen_resumen").select("mes,uen,grupo,familia,producto,articulo,descripcion,fiable,cantidad,venta,coste,coste_mat,coste_mod,coste_sd")
      .eq("anio", a).order("mes").order("uen").order("grupo").order("familia").order("producto").order("articulo").order("fiable"));
    for (const x of filas) for (const k of ["cantidad","venta","coste","coste_mat","coste_mod","coste_sd"]) x[k] = +x[k] || 0;
    S.datos.set(a, filas);
  } catch(e){ console.error(e); toast(`No se han podido cargar los márgenes de ${a}.`); S.datos.set(a, []); }
  S.cargando.delete(a); render();
}
const carga = a => (S.cargas || []).find(c => c.anio === a) || null;

// ---------- Agregación ----------
// Acumulador de importes: venta total, venta con coste fiable y costes (los costes solo existen en líneas fiables)
const nuevo = () => ({ v:0, vf:0, c:0, mat:0, mod:0, sd:0 });
function sumar(a, x){ a.v += x.venta; if (x.fiable){ a.vf += x.venta; a.c += x.coste; a.mat += x.coste_mat; a.mod += x.coste_mod; a.sd += x.coste_sd; } }
const pasaFiltro = (x, salvo) => NIVELES.slice(0, 4).every(([k]) => k === salvo || !S.f[k].length || S.f[k].includes(x[k]));
const ordUen = u => { const i = ORD_UEN.indexOf(u); return i < 0 ? 99 : i; };
const ordGrupo = g => { const i = ORD_GRUPO.indexOf(g); return i < 0 ? 99 : i; };
// Árbol UEN › Grupo › Familia › Producto › Artículo; cada nodo guarda un acumulador por clave de periodo
function arbol(filas, claveDe){
  const raiz = { hijos:new Map(), acc:new Map(), tot:nuevo() };
  for (const x of filas){
    if (!pasaFiltro(x)) continue;
    const k = claveDe(x); if (k == null) continue;
    let n = raiz; const ruta = [x.uen, x.grupo, x.familia || "(sin familia)", x.producto || "(sin producto)", x.articulo || "(sin artículo)"];
    const add = nd => { if (!nd.acc.has(k)) nd.acc.set(k, nuevo()); sumar(nd.acc.get(k), x); sumar(nd.tot, x); };
    add(n);
    ruta.forEach((p, i) => {
      if (!n.hijos.has(p)) n.hijos.set(p, { lab:p, niv:i, hijos:new Map(), acc:new Map(), tot:nuevo(), desc:null });
      n = n.hijos.get(p); add(n); if (i === 4 && x.descripcion && !n.desc) n.desc = x.descripcion;
    });
  }
  return raiz;
}
function ordenar(n){
  const h = [...n.hijos.values()];
  if (!h.length) return h;
  const niv = h[0].niv;
  return h.sort((a, b) => niv === 0 ? ordUen(a.lab) - ordUen(b.lab) : niv === 1 ? ordGrupo(a.lab) - ordGrupo(b.lab) || b.tot.v - a.tot.v : b.tot.v - a.tot.v || a.lab.localeCompare(b.lab, "es"));
}
// Filas planas (key, niv, lab, nodo) respetando lo desplegado; defNiv = niveles abiertos por defecto
const abierto = (key, niv, defNiv) => S.ab.has(key) ? S.ab.get(key) : niv < defNiv;
function filasArbol(raiz, defNiv){
  const out = [];
  const baja = (n, clave) => {
    for (const c of ordenar(n)){
      const key = clave + "›" + c.lab, tiene = c.hijos.size > 0, ab = tiene && abierto(key, c.niv, defNiv);
      out.push({ key, niv:c.niv, lab:c.lab, n:c, tiene, ab });
      if (ab) baja(c, key);
    }
  };
  baja(raiz, "");
  return out;
}
function cerrarDentro(nodo, key){ for (const c of nodo.hijos.values()){ const k = key + "›" + c.lab; if (c.hijos.size){ S.ab.set(k, false); } } }

// ---------- Tabla en árbol ----------
// cols: [{ lab, g (grupo de cabecera), fmt:"eur"|"pct", val:(acc,total)=>número, cls }]
function tablaArbol(box, titulo, raiz, cols, defNiv, opts = {}){
  if (titulo) box.append(el("h3","cie-h3", titulo));
  const w = el("div","tblwrap cie-wrap mar-wrap"), t = el("table","tbl fija cie-tbl mar-tbl"); w.append(t);
  const th = t.createTHead();
  const grupos = []; for (const c of cols){ const g = grupos[grupos.length - 1]; if (g && g.lab === (c.g || "")) g.n++; else grupos.push({ lab:c.g || "", n:1 }); }
  if (grupos.some(g => g.lab)){ const tr = el("tr","cie-gr"); tr.append(el("th")); for (const g of grupos){ const x = el("th","n mar-g", g.lab); x.colSpan = g.n; tr.append(x); } th.append(tr); }
  const hr = el("tr"); hr.append(el("th", null, opts.lab0 || "UEN › Grupo › Familia › Producto › Artículo"));
  for (const c of cols){ const x = el("th","n" + (c.cls ? " " + c.cls : ""), c.lab); if (c.title) x.title = c.title; hr.append(x); } th.append(hr);
  const tb = el("tbody"); t.append(tb);
  const total = opts.total || raiz.tot;
  for (const f of filasArbol(raiz, defNiv)){
    const tr = el("tr", f.niv === 0 ? "wk" : f.niv === 1 ? "cie-n2" : f.niv === 4 ? "cie-lin" : null), td = el("td");
    td.style.paddingLeft = (8 + 16 * f.niv + (f.tiene ? 0 : 24)) + "px";
    if (f.tiene){
      const b = el("button","pto-tog", f.ab ? "▾" : "▸"); b.type = "button"; b.title = f.ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(f.ab));
      b.addEventListener("click", () => { S.ab.set(f.key, !f.ab); if (!f.ab) cerrarDentro(f.n, f.key); render(); });
      td.append(b);
    }
    td.append(document.createTextNode(f.lab));
    if (f.niv === 4 && f.n.desc) td.append(el("small","cie-nota", f.n.desc));
    tr.append(td);
    for (const c of cols){ const v = c.val(f.n, total); tr.append(el("td","n" + (c.cls ? " " + c.cls : ""), c.fmt === "pct" ? pctf(v) : eur(v))); }
    tb.append(tr);
  }
  const tr = el("tr","cie-calc"); tr.append(el("td",null, opts.labTot || "Total"));
  for (const c of cols){ const v = c.val(raiz, total); tr.append(el("td","n" + (c.cls ? " " + c.cls : ""), c.fmt === "pct" ? pctf(v) : eur(v))); }
  tb.append(tr);
  box.append(w);
}
function botonesPlegar(acc, tab, defNiv){
  const d = el("button","btn small","Desplegar todo"); d.type = "button"; d.addEventListener("click", () => { S.ab = new Map(); S.def[tab] = 99; render(); });
  const p = el("button","btn small","Agrupar todo"); p.type = "button"; p.addEventListener("click", () => { S.ab = new Map(); S.def[tab] = 1; render(); });
  acc.append(d, p); return S.def[tab] ?? defNiv;
}
const seg = (opts, val, on) => { const s = el("div","seg"); for (const [v, t, title] of opts){ const b = el("button", null, t); b.type = "button"; if (title) b.title = title; b.setAttribute("aria-pressed", String(val === v)); b.addEventListener("click", () => on(v)); s.append(b); } return s; };
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
const kpi = (t, v, s) => { const d = el("div","kpi"); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta", s)); return d; };

// ---------- Pantalla ----------
export function renderMargenes(app){
  document.title = "Márgenes por producto";
  cabecera(app, "Márgenes por producto", "Venta neta, coste estándar de fabricación (consumo de materiales y mano de obra directa) y margen por producto, a partir de las facturas de venta con su coste cruzado.", { txt:"Finanzas" }, "margenes");
  const box = el("div","pad cie mar"); box.style.paddingBottom = "32px"; app.append(box);
  if (!S.cargas){ if (!S.loading) cargarCargas(); box.append(el("div","card empty","Cargando…")); return; }
  if (!S.cargas.length){
    box.append(el("div","card empty", S.error ? "No se han podido leer los márgenes (revisa la migración 49)." : "Todavía no hay datos. Sube el Excel de márgenes (hoja «Ventas_Coste») en «Actualizar datos»."));
    cargaBox(box); return;
  }
  const Y = S.anio, cY = carga(Y), H = (cY && cY.hasta_mes) || 12;
  if (!S.mes || S.mes > H) S.mes = H;
  if (!S.datos.has(Y)){ cargarAnio(Y); box.append(el("div","card empty","Cargando los datos…")); cargaBox(box); return; }
  const filas = S.datos.get(Y);

  // Pestañas
  const tabs = el("nav","tabs");
  for (const [k, t] of [["detalle","Análisis detalle"],["evolucion","Análisis evolución"]]){
    const a = el("a",null,t); a.href = "#margenes"; if (S.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; render(); }); tabs.append(a);
  }
  box.append(tabs);

  // Controles: año, mes (solo en detalle), filtros
  const ctl = el("div","ctrl"); ctl.style.marginTop = "12px";
  const sa = el("select"); for (const c of S.cargas) sa.append(new Option(String(c.anio), c.anio)); sa.value = Y; sa.dataset.k = "mar-anio";
  sa.addEventListener("change", () => { S.anio = +sa.value; S.mes = (carga(S.anio) || {}).hasta_mes || 12; render(); });
  ctl.append(fld("Año", sa));
  if (S.tab === "detalle"){
    const sm = el("select"); for (let m = 1; m <= H; m++) sm.append(new Option(MESES_L[m - 1], m)); sm.value = S.mes; sm.dataset.k = "mar-mes";
    sm.addEventListener("change", () => { S.mes = +sm.value; render(); });
    ctl.append(fld("Mes de análisis", sm), fld("Periodo", seg([["mes","Solo el mes"],["acum",`Acumulado ene–${MESES[S.mes - 1].toLowerCase()}`]], S.modo, v => { S.modo = v; render(); })));
  }
  const acc = el("div","acc");
  const ex = el("button","btn","Exportar a Excel"); ex.type = "button";
  ex.addEventListener("click", () => exportarVista(box.querySelector(".mar-cont"), S.tab === "detalle" ? `Margenes ${Y} ${S.modo === "mes" ? MESES[S.mes - 1] : "Ene-" + MESES[S.mes - 1]}` : `Margenes evolucion ${Y}`));
  acc.append(ex); ctl.append(acc); box.append(ctl);

  // Filtros en cascada: las opciones de cada filtro dependen de los demás
  const fil = el("div","ctrl fil mar-fil");
  const rr = () => render();
  for (const [k, lab] of NIVELES.slice(0, 4)){
    const vals = new Map();
    for (const x of filas){ if (!pasaFiltro(x, k)) continue; const v = x[k]; vals.set(v, (vals.get(v) || 0) + x.venta); }
    let opts = [...vals.keys()].map(v => ({ v, l:v || "(vacío)" }));
    if (k === "uen") opts.sort((a, b) => ordUen(a.v) - ordUen(b.v)); else if (k === "grupo") opts.sort((a, b) => ordGrupo(a.v) - ordGrupo(b.v)); else opts.sort((a, b) => vals.get(b.v) - vals.get(a.v));
    S.f[k] = S.f[k].filter(v => vals.has(v));
    fil.append(ddMulti(ctx.ui, "mar-" + k, lab, opts, S.f[k], sel => { S.f[k] = sel; S.ab = new Map(); render(); }, rr));
  }
  if (NIVELES.slice(0, 4).some(([k]) => S.f[k].length)){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.addEventListener("click", () => { for (const [k] of NIVELES) S.f[k] = []; S.ab = new Map(); render(); }); fil.append(q); }
  box.append(fil);

  const cont = el("div","mar-cont"); box.append(cont);
  if (S.tab === "evolucion") tabEvolucion(cont, filas, H); else tabDetalle(cont, filas);
  if (cY) box.append(el("p","hint", `Datos del fichero «${cY.fichero || ""}» (hoja Ventas_Coste), cargado el ${fec((cY.cargado_en || "").slice(0,10))}: ${(+cY.filas || 0).toLocaleString("es-ES")} líneas de factura hasta ${MESES_L[H - 1].toLowerCase()} de ${Y}. Coste estándar de fabricación = consumo de materiales + mano de obra directa (MOD) + coste sin desglose (bañeras BH/BP: InventItemPriceSIM no separa la MOD). Los % de coste y de margen se calculan sobre la venta con coste fiable.`));
  cargaBox(box);
}

// ---------- Análisis detalle ----------
function tabDetalle(box, filas){
  const d = S.modo === "mes" ? S.mes : 1, h = S.mes;
  const raiz = arbol(filas, x => x.mes >= d && x.mes <= h ? "p" : null);
  const T = raiz.tot, haySD = T.sd > 0.5;
  const per = S.modo === "mes" ? `${MESES_L[h - 1]} ${S.anio}` : d === h ? `${MESES_L[h - 1]} ${S.anio}` : `Enero–${MESES_L[h - 1].toLowerCase()} ${S.anio}`;
  const k = el("div","kpis");
  k.append(
    kpi(`Venta neta · ${per}`, eur(T.v) + " €"),
    kpi("Venta con coste fiable", eur(T.vf) + " €", `${pctf(cob(T.vf, T.v))} de la venta`),
    kpi("Coste estándar de fabricación", eur(T.c) + " €", `${pctf(div(T.c, T.vf))} s/ venta fiable`),
    kpi("Consumo de materiales", eur(T.mat) + " €", `${pctf(div(T.mat, T.vf))} s/ venta fiable`),
    kpi("Mano de obra directa (MOD)", eur(T.mod) + " €", `${pctf(div(T.mod, T.vf))} s/ venta fiable`),
  );
  if (haySD) k.append(kpi("Coste sin desglose (BH/BP)", eur(T.sd) + " €", `${pctf(div(T.sd, T.vf))} s/ venta fiable`));
  k.append(kpi("Margen por producto", eur(T.vf - T.c) + " €", `${pctf(div(T.vf - T.c, T.vf))} s/ venta fiable`));
  box.append(k);
  const bar = el("div","mar-bar"); bar.append(el("span","hint", `Periodo: ${per}. Pulsa ▸ para bajar un nivel.`));
  const defNiv = botonesPlegar(bar, "detalle", 1); box.append(bar);
  if (!T.v && !T.vf){ box.append(el("div","card empty","No hay ventas con estos filtros en el periodo.")); return; }
  const P = n => n.acc.get("p") || nuevo();
  const cols = [
    { g:"Ventas", lab:"Venta neta", val:n => P(n).v },
    { g:"Ventas", lab:"% s/ total", fmt:"pct", val:(n, t) => div(P(n).v, t.v) },
    { g:"Ventas", lab:"Venta con coste fiable", val:n => P(n).vf },
    { g:"Ventas", lab:"% cobertura", fmt:"pct", val:n => cob(P(n).vf, P(n).v), title:"Venta con coste fiable / venta neta" },
    { g:"Coste estándar de fabricación", lab:"Materiales", val:n => P(n).mat },
    { g:"Coste estándar de fabricación", lab:"MOD", val:n => P(n).mod },
    ...(haySD ? [{ g:"Coste estándar de fabricación", lab:"Sin desglose", val:n => P(n).sd, title:"Bañeras BH/BP: el coste SIM no separa materiales y MOD" }] : []),
    { g:"Coste estándar de fabricación", lab:"Total coste", cls:"mar-tot", val:n => P(n).c },
    { g:"Margen", lab:"Margen por producto", cls:"mar-tot", val:n => P(n).vf - P(n).c },
    { g:"% s/ venta con coste fiable", lab:"% materiales", fmt:"pct", val:n => div(P(n).mat, P(n).vf) },
    { g:"% s/ venta con coste fiable", lab:"% MOD", fmt:"pct", val:n => div(P(n).mod, P(n).vf) },
    ...(haySD ? [{ g:"% s/ venta con coste fiable", lab:"% sin desglose", fmt:"pct", val:n => div(P(n).sd, P(n).vf) }] : []),
    { g:"% s/ venta con coste fiable", lab:"% coste fabricación", fmt:"pct", cls:"mar-tot", val:n => div(P(n).c, P(n).vf) },
    { g:"% s/ venta con coste fiable", lab:"% margen", fmt:"pct", cls:"mar-tot", val:n => div(P(n).vf - P(n).c, P(n).vf) },
  ];
  const tot = { v:T.v };
  tablaArbol(box, null, raiz, cols, defNiv, { total:tot, labTot:`Total ${per}` });
}

// ---------- Análisis evolución ----------
function tabEvolucion(box, filas, H){
  const raiz = arbol(filas, x => x.mes <= H ? x.mes : null);
  // Sin coste fiable no hay importes ni % que ver: esas ramas se ocultan (se pueden mostrar)
  if (S.soloFiable){ const poda = n => { for (const [k, c] of [...n.hijos]){ if (c.tot.vf < 0.5) n.hijos.delete(k); else poda(c); } }; poda(raiz); }
  const T = raiz.tot, haySD = T.sd > 0.5;
  const bar = el("div","mar-bar"); bar.append(el("span","hint", `Meses de enero a ${MESES_L[H - 1].toLowerCase()} de ${S.anio}. Los cuadros se despliegan a la vez: pulsa ▸ en cualquiera para bajar un nivel.`));
  const chk = el("label","cie-chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = S.soloFiable; cb.dataset.k = "mar-solofiable";
  cb.addEventListener("change", () => { S.soloFiable = cb.checked; render(); }); chk.append(cb, document.createTextNode("Ocultar lo que no tiene coste fiable")); bar.append(chk);
  const defNiv = botonesPlegar(bar, "evolucion", 1); box.append(bar);
  if (!T.v){ box.append(el("div","card empty","No hay ventas con estos filtros.")); return; }
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const A = (n, m) => n.acc.get(m) || nuevo();
  const TOT = n => n.tot;
  const colsDe = (fmt, f) => [
    ...meses.map(m => ({ lab:MESES[m - 1], fmt, val:n => f(A(n, m)) })),
    { lab:`Ene–${MESES[H - 1]}`, fmt, cls:"cie-acu", val:n => f(TOT(n)) },
  ];
  const cuadros = [
    ["Venta neta con coste fiable (€)", "eur", a => a.vf],
    ["Coste estándar de fabricación (€)", "eur", a => a.c],
    ["Consumo de materiales (€)", "eur", a => a.mat],
    ["Mano de obra directa – MOD (€)", "eur", a => a.mod],
    ...(haySD ? [["Coste sin desglose – bañeras BH/BP (€)", "eur", a => a.sd]] : []),
    ["Margen por producto (€)", "eur", a => a.vf - a.c],
    ["% coste estándar de fabricación s/ venta con coste fiable", "pct", a => div(a.c, a.vf)],
    ["% consumo de materiales s/ venta con coste fiable", "pct", a => div(a.mat, a.vf)],
    ["% mano de obra directa (MOD) s/ venta con coste fiable", "pct", a => div(a.mod, a.vf)],
    ...(haySD ? [["% coste sin desglose (BH/BP) s/ venta con coste fiable", "pct", a => div(a.sd, a.vf)]] : []),
    ["% margen por producto s/ venta con coste fiable", "pct", a => div(a.vf - a.c, a.vf)],
  ];
  for (const [tit, fmt, f] of cuadros) tablaArbol(box, tit, raiz, colsDe(fmt, f), defNiv, { labTot:"Total" });
}

// ---------- Actualizar datos ----------
// Columnas de la hoja «Ventas_Coste» (cabecera de la fila 1) → campos de margen_lineas
const COLS = {
  fecha:"Fecha", mes:"Mes", factura:"Factura", cliente_cod:"Cód. cliente", cliente:"Cliente", grupo_cliente:"Grupo cliente (SHOPGROUP)",
  pais:"País", pais_desc:"Desc. país", zona:"Zona", comercial:"Comercial b10", tipo:"Factura/Abono", uen:"UEN", familia:"Familia ERP",
  articulo:"Artículo", configuracion:"Configuración", descripcion:"Descripción", cantidad:"Cantidad", venta:"Venta neta (LINEAMOUNTMST)",
  dpp:"Importe DPP", regla:"Regla de coste", grupo:"Grupo análisis", coste:"Coste estándar de fabricación", estado:"Estado cruce",
  fiable:"Coste fiable", producto:"Producto", coste_mod:"Coste MOD", coste_sd:"Coste sin desglose", coste_mat:"Coste materiales",
};
const NUM = ["cantidad","venta","dpp","coste","coste_mat","coste_mod","coste_sd"];
const TXT = ["factura","cliente_cod","cliente","grupo_cliente","pais","pais_desc","zona","comercial","tipo","uen","familia","articulo","configuracion","descripcion","regla","grupo","estado","producto"];
const norm = s => String(s ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function procesarVentasCoste(aoa){
  const cab = (aoa[0] || []).map(norm), idx = {}, faltan = [];
  for (const [k, n] of Object.entries(COLS)){ const i = cab.indexOf(norm(n)); if (i < 0) faltan.push(n); else idx[k] = i; }
  if (faltan.length) throw new Error(`A la hoja le faltan columnas: ${faltan.join(", ")}. ¿Es el Excel de márgenes v7 o posterior?`);
  const lineas = [], avisos = []; let sinValor = 0;
  for (let r = 1; r < aoa.length; r++){
    const f = aoa[r]; if (!f || f.every(v => v == null || v === "")) continue;
    const x = {};
    let fe = f[idx.fecha];
    if (fe instanceof Date) fe = new Date(Date.UTC(fe.getFullYear(), fe.getMonth(), fe.getDate()));
    else if (typeof fe === "number") fe = new Date(Date.UTC(1899, 11, 30) + Math.round(fe) * 86400000);
    else if (typeof fe === "string" && /^\d{2}\/\d{2}\/\d{4}/.test(fe)) fe = new Date(Date.UTC(+fe.slice(6,10), +fe.slice(3,5) - 1, +fe.slice(0,2)));
    else fe = null;
    if (!fe || isNaN(fe)) throw new Error(`Fila ${r + 1}: la fecha no es válida.`);
    x.fecha = fe.toISOString().slice(0,10); x.anio = fe.getUTCFullYear(); x.mes = fe.getUTCMonth() + 1;
    for (const k of TXT){ const v = f[idx[k]]; x[k] = v == null || v === "" ? null : String(v).trim(); }
    for (const k of NUM){ const v = f[idx[k]]; x[k] = typeof v === "number" ? v : v == null || v === "" ? 0 : +String(v).replace(",", ".") || 0; }
    x.fiable = norm(f[idx.fiable]) === "si";
    if (f[idx.fiable] == null || f[idx.estado] == null) sinValor++;
    if (!x.uen || !x.grupo){ sinValor++; continue; }
    if (!x.fiable){ x.coste = x.coste_mat = x.coste_mod = x.coste_sd = 0; }
    lineas.push(x);
  }
  if (sinValor > lineas.length / 2) throw new Error("Las columnas calculadas (grupo, coste fiable, costes) están vacías: abre el Excel, deja que calcule y guárdalo antes de subirlo.");
  if (sinValor) avisos.push(`${sinValor} filas sin grupo o sin estado.`);
  const anios = [...new Set(lineas.map(x => x.anio))].sort();
  const porAnio = anios.map(a => { const l = lineas.filter(x => x.anio === a); return { anio:a, lineas:l, hasta:Math.max(...l.map(x => x.mes)) }; });
  return { porAnio, avisos };
}

function cargaBox(box){
  if (!puedeEd()) return;
  const d = el("details","card cargas"); d.style.marginTop = "18px"; if (!S.cargas || !S.cargas.length) d.open = true;
  d.append(el("summary",null,"Actualizar datos (Excel de márgenes, hoja «Ventas_Coste»)"));
  d.append(el("p","hint","Elige el Excel de márgenes (B10_Margenes_Comerciales_…xlsx, v7 o posterior). Se lee la hoja «Ventas_Coste» y se sustituyen todas las líneas del año (o años) que contenga. El Excel tiene que estar calculado y guardado: la app lee los valores, no las fórmulas."));
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm";
  const msg = S.msg || (S.msg = el("p","hint upmsg"));
  inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], msg, inp)); });
  d.append(inp, msg);
  if (S.cargas && S.cargas.length){ const ul = el("ul"); ul.style.cssText = "font-size:13px;color:var(--ink-2)"; for (const c of S.cargas) ul.append(el("li",null,`${c.anio}: ${c.fichero || ""}, ${(+c.filas || 0).toLocaleString("es-ES")} líneas hasta ${MESES_L[(c.hasta_mes || 12) - 1].toLowerCase()}, cargado el ${fec((c.cargado_en || "").slice(0,10))}${(c.avisos || []).length ? " · " + c.avisos.join(" ") : ""}`)); d.append(ul); }
  box.append(d);
}
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; pasoEspera(t); };
  const hechas = [];
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const buf = await file.arrayBuffer();
    const nombres = XLSX.read(buf, { type:"array", bookSheets:true }).SheetNames;
    const hoja = nombres.find(n => n.trim().toLowerCase() === "ventas_coste");
    if (!hoja) throw new Error("El fichero no tiene la hoja «Ventas_Coste».");
    set("Leyendo la hoja «Ventas_Coste»…"); await new Promise(r => setTimeout(r, 30));
    const wb = XLSX.read(buf, { type:"array", sheets:[hoja], dense:true, cellDates:true, cellFormula:false, cellHTML:false, cellText:false, cellStyles:false });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[hoja], { header:1, raw:true, defval:null });
    const R = procesarVentasCoste(aoa);
    for (const P of R.porAnio){
      const carga = Date.now(), L = P.lineas, h = { anio:P.anio, carga, activa:false }; hechas.push(h);
      for (let i = 0; i < L.length; i += 2000){
        set(`Guardando ${P.anio}: líneas ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 2000, L.length).toLocaleString("es-ES")} de ${L.length.toLocaleString("es-ES")}…`);
        const r = await fz().from("margen_lineas").insert(L.slice(i, i + 2000).map(x => ({ ...x, carga }))); if (r.error) throw r.error;
      }
      const r = await fz().from("margen_cargas").upsert({ anio:P.anio, carga, fichero:file.name, hasta_mes:P.hasta, filas:L.length, avisos:R.avisos, cargado_en:new Date().toISOString() }); if (r.error) throw r.error;
      h.activa = true;
      set(`Borrando la carga anterior de ${P.anio}…`);
      const c = await fz().rpc("margen_limpiar", { p_anio:P.anio }); if (c.error) console.warn(c.error);
    }
    const res = R.porAnio.map(P => `${P.anio}: ${P.lineas.length.toLocaleString("es-ES")} líneas hasta ${MESES_L[P.hasta - 1].toLowerCase()}`).join(" · ");
    set(`Hecho. ${res}. ${R.avisos.join(" ")}`); toast("Márgenes actualizados");
    S.datos.clear(); S.cargas = null; if (R.porAnio.length){ const u = R.porAnio[R.porAnio.length - 1]; S.anio = u.anio; S.mes = u.hasta; } render();
  } catch(e){
    console.error(e); set("No se ha podido cargar: " + (e.message || "error"));
    // Deshace la carga a medias del año que falló (las líneas de la carga vigente no se tocan)
    for (const h of hechas){ if (!h.activa) await fz().from("margen_lineas").delete().eq("anio", h.anio).eq("carga", h.carga); }
  }
  inp.disabled = false; inp.value = "";
}
