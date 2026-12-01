// APP B10 · Finanzas › Presupuestos
// Presupuestos con nombre agrupados por año. Cada año tiene una «Base»; los demás se crean copiando la base (u otro
// presupuesto) y cambiando partidas. Formato analítico: Ventas · Gastos variables · Fijos.
// En esta versión: FIJOS = Coste de estructura (RRHH M.O.E + M.O.I) y Gastos de explotación (cuentas 62x).
// Datos en el esquema «finanzas» de Supabase (migración 34). El detalle por persona exige además el permiso «rrhh».
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista } from "../util.js";

const P = { lista:null, loading:false, det:new Map(), cargando:new Set(), tab:"resumen", abiertas:new Set(), cmp:null, cmpCuentas:false, sel:new Set() };
const fz = () => sb.schema("finanzas");
const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const GRUPOS = { "621":"Arrendamientos y cánones", "622":"Reparaciones y conservación", "623":"Servicios de profesionales independientes",
  "624":"Transportes", "625":"Primas de seguros", "626":"Servicios bancarios y similares", "627":"Publicidad, propaganda y relaciones públicas",
  "628":"Suministros", "629":"Otros servicios" };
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
  const ss = l.ss_fija ? (+l.ss_ref || 0) : bruto * (+l.tipo_ss_pct || 0) / 100;
  return { inc, bruto, ss, mes: bruto + ss, anual: (bruto + ss) * (+l.meses || 0) };
}
export function calcGasto(g, p, dets){
  const D = dets || [];
  const base = g.usar_detalle ? sum(D, d => d.importe_anual) : (+g.base_anual || 0);
  const pct = g.pct ?? p.ipc_pct ?? 0, calculado = base * (1 + pct / 100);
  return { base, pct, calculado, importe: g.importe_manual ?? calculado, detalle: sum(D, d => d.importe_anual), sinImporte: D.filter(d => d.importe_anual == null).length };
}
const numRow = (r, ks) => { for (const k of ks) if (r[k] != null) r[k] = +r[k]; return r; };

// ---------- Carga ----------
async function cargarLista(){
  P.loading = true;
  try{
    const [p, g, t] = await Promise.all([
      fz().from("presupuestos").select("*").order("anio", { ascending:false }).order("es_base", { ascending:false }).order("nombre"),
      fz().from("v_pto_gastos").select("presupuesto_id,grupo,cuenta,importe"),
      fz().from("v_pto_personas_totales").select("*"),
    ]);
    for (const r of [p, g, t]) if (r.error) throw r.error;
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
    if (veoPersonas()){ const r = await fz().from("pto_personas").select("*").eq("presupuesto_id", id).order("clasificacion").order("departamento").order("orden").order("nombre"); if (r.error) throw r.error; personas = r.data.map(x => numRow(x, ["bruto_ref","ss_ref","tipo_ss_pct","incremento_pct","bruto_manual","meses"])); }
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
    P.det.set(id, { p, gastos:g.data.map(x => numRow(x, ["base_anual","pct","importe_manual"])), detalle:det, personas, totales, base });
  } catch(e){ console.error(e); toast("No se ha podido cargar el presupuesto."); P.det.set(id, { error:true }); }
  finally { P.cargando.delete(id); render(); }
}
const recargarDet = id => { P.det.delete(id); P.lista = null; cargarDet(id); };

async function guardar(tabla, id, patch, D){
  const { error } = await fz().from(tabla).update(patch).eq("id", id);
  if (error){ console.error(error); toast("No se ha podido guardar: " + (error.message || "")); if (D) recargarDet(D.p.id); return false; }
  P.lista = null; return true;
}

// ---------- Entrada ----------
export function renderPresupuestos(app, ruta){
  const m = /^presupuesto-(\d+)$/.exec(ruta), c = /^presupuestos-comparar\/([\d,]+)$/.exec(ruta);
  if (m) return detalle(app, +m[1]);
  if (c) return comparar(app, c[1].split(",").map(Number));
  return lista(app);
}

// ---------- Lista por años ----------
function lista(app){
  document.title = "Presupuestos";
  cabecera(app, "Presupuestos", "Presupuestos con nombre por año. Cada año tiene una base; los demás se crean a partir de ella o de otro presupuesto, cambiando partidas.", { txt:"Finanzas" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  if (!P.lista){ if (!P.loading) cargarLista(); box.append(el("div","card empty","Cargando presupuestos…")); return; }
  const ctl = el("div","ctrl"); const acc = el("div","acc");
  if (P.sel.size >= 2){ const cb = el("button","btn","Comparar seleccionados (" + P.sel.size + ")"); cb.addEventListener("click", () => { location.hash = "presupuestos-comparar/" + [...P.sel].join(","); }); acc.append(cb); }
  if (puedeEd()){ const nb = el("button","btn primary","Nuevo presupuesto"); nb.addEventListener("click", () => dlgNuevo()); acc.append(nb); }
  ctl.append(acc); box.append(ctl);
  if (!P.lista.length){ box.append(el("div","card empty", puedeEd() ? "Todavía no hay presupuestos. Crea la base del año con «Nuevo presupuesto» (marcando «Es la base del año») o ejecuta el script 34b con la base de la hoja 62." : "Todavía no hay presupuestos.")); return; }
  const anios = [...new Set(P.lista.map(x => x.anio))].sort((a,b) => b - a);
  for (const a of anios){
    const L = P.lista.filter(x => x.anio === a);
    box.append(el("h2","pto-anio", String(a)));
    const w = el("div","tblwrap"), t = el("table","tbl pto-lista"); w.append(t); box.append(w);
    const hr = el("tr"); for (const [h, n] of [["",0],["Presupuesto",0],["",0],["% IPC gastos",1],["% incremento salarial",1],["Coste de estructura",1],["Gastos de explotación",1],["Total fijos",1],["Dif. con la base",1],["Modificado",0],["",0]]) hr.append(el("th", n ? "n" : null, h));
    t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    const base = L.find(x => x.es_base), totB = base ? totalFijos(base.id) : null;
    for (const x of L){
      const tr = el("tr", x.es_base ? "pto-base" : null);
      const ck = el("input"); ck.type = "checkbox"; ck.checked = P.sel.has(x.id); ck.title = "Seleccionar para comparar"; ck.setAttribute("aria-label","Seleccionar " + x.nombre + " para comparar");
      ck.addEventListener("change", () => { if (ck.checked) P.sel.add(x.id); else P.sel.delete(x.id); render(); });
      const tdc = el("td"); tdc.append(ck);
      const lk = el("a",null,x.nombre); lk.href = "#presupuesto-" + x.id; const tdn = el("td"); tdn.append(lk); if (x.descripcion) tdn.append(el("small","pto-desc", x.descripcion));
      const tags = el("td"); if (x.es_base) tags.append(el("span","tag neutral","Base")); if (x.oficial) tags.append(el("span","tag ok","Oficial"));
      const rr = P.totP.get(x.id) || { "M.O.E":0, "M.O.I":0 }, ce = rr["M.O.E"] + rr["M.O.I"], ge = P.totG.get(x.id) || 0, tot = ce + ge;
      const md = new Date(x.actualizado_en).toLocaleDateString("es-ES", { day:"2-digit", month:"2-digit", year:"numeric" });
      tr.append(tdc, tdn, tags, el("td","n",pctf(x.ipc_pct)), el("td","n",pctf(x.incremento_pct)), el("td","n",eur(ce)), el("td","n",eur(ge)), el("td","n pto-b",eur(tot)),
        el("td","n", totB != null && !x.es_base ? (tot - totB > 0 ? "+" : "") + eur(tot - totB) : ""), el("td",null,md));
      const ac = el("td","pto-acc");
      if (puedeEd()){
        const dup = el("button","btn small","Duplicar"); dup.addEventListener("click", () => dlgNuevo(x)); ac.append(dup);
        const of = el("button","btn small", x.oficial ? "Quitar oficial" : "Marcar oficial"); of.title = "El oficial es el presupuesto aprobado del año (solo puede haber uno)";
        of.addEventListener("click", async () => { const r = await fz().rpc("marcar_oficial", { p_id:x.id, p_oficial:!x.oficial }); if (r.error){ console.error(r.error); return toast("No se ha podido cambiar"); } P.lista = null; render(); }); ac.append(of);
        const del = el("button","btn small danger","Eliminar"); del.addEventListener("click", () => eliminar(x)); ac.append(del);
      }
      tr.append(ac); tb.append(tr);
    }
  }
  box.append(el("p","hint","Coste de estructura = coste empresa anual de M.O.E y M.O.I. Gastos de explotación = cuentas 62x. Marca dos o más presupuestos para compararlos partida a partida. Ventas y gastos variables (consumos, M.O.D, comisiones, transporte y promociones) se añadirán más adelante."));
}
const totalFijos = id => { const r = P.totP.get(id) || { "M.O.E":0, "M.O.I":0 }; return r["M.O.E"] + r["M.O.I"] + (P.totG.get(id) || 0); };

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
function detalle(app, id){
  const D = P.det.get(id);
  if (!D){ cargarDet(id); cabecera(app, "Presupuesto", null, { txt:"Finanzas › Presupuestos" }, "presupuestos"); app.append(el("div","pad card empty","Cargando presupuesto…")); return; }
  if (D.noExiste || D.error){ cabecera(app, "Presupuesto", null, { txt:"Finanzas › Presupuestos" }, "presupuestos"); const c = el("div","pad card empty", D.noExiste ? "Este presupuesto no existe (puede que se haya eliminado)." : "No se ha podido cargar."); const a = el("a",null," Volver a la lista"); a.href = "#presupuestos"; c.append(a); app.append(c); P.det.delete(id); return; }
  const p = D.p; document.title = `Presupuesto ${p.anio}: ${p.nombre}`;
  cabecera(app, p.nombre.includes(String(p.anio)) ? p.nombre : `${p.nombre} · ${p.anio}`, p.descripcion || (p.es_base ? "Base del año: punto de partida de los demás presupuestos." : null), { txt:"Finanzas › Presupuestos" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);

  // Barra: volver, etiquetas, parámetros y acciones
  const ctl = el("div","ctrl");
  const vl = el("a","btn small","‹ Todos los presupuestos"); vl.href = "#presupuestos"; ctl.append(vl);
  const tg = el("div","pto-tags"); if (p.es_base) tg.append(el("span","tag neutral","Base del año")); if (p.oficial) tg.append(el("span","tag ok","Oficial")); if (D.base) tg.append(el("span","hint","Se compara con «" + D.base.nombre + "»")); ctl.append(tg);
  const par = (lab, k, hint) => { const d = el("div","fld"); const i = el("input","pin pin-s"); i.value = pctf(p[k]).replace(" %",""); i.title = hint; i.disabled = !puedeEd(); i.dataset.k = "pto-" + k;
    i.addEventListener("change", async () => { const v = parseNum(i.value); if (v == null || isNaN(v)){ toast("Escribe un porcentaje"); i.value = pctf(p[k]).replace(" %",""); return; } if (await guardar("presupuestos", p.id, { [k]:v }, D)){ p[k] = v; render(); } });
    d.append(el("span",null,lab), i); return d; };
  ctl.append(par("% IPC gastos", "ipc_pct", "Se aplica a todas las cuentas de gastos que no tengan su propio %"), par("% incremento salarial", "incremento_pct", "Se aplica al bruto de todas las personas que no tengan su propio %"));
  const acc = el("div","acc");
  if (puedeEd()){ const rn = el("button","btn","Nombre y descripción"); rn.addEventListener("click", () => dlgRenombrar(D)); acc.append(rn); }
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, `Presupuesto ${p.anio} ${p.nombre}`)); acc.append(ex);
  ctl.append(acc); box.append(ctl);

  const tabs = el("nav","tabs");
  for (const [k, t] of [["resumen","Resumen analítico"],["estructura","Coste de estructura"],["gastos","Gastos de explotación"]]){
    const a = el("a",null,t); a.href = "#presupuesto-" + id; if (P.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); P.tab = k; render(); }); tabs.append(a);
  }
  box.append(tabs);
  if (P.tab === "estructura") tabEstructura(box, D);
  else if (P.tab === "gastos") tabGastos(box, D);
  else tabResumen(box, D);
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

function tabResumen(box, D){
  const T = totales(D), B = D.base;
  const bEst = B ? B.rrhh["M.O.E"] + B.rrhh["M.O.I"] : null, bGas = B ? sum(Object.values(B.grupos), x => x) : null;
  const w = el("div","tblwrap"), t = el("table","tbl pto-res"); w.append(t);
  const hr = el("tr"); const H = ["Cuenta analítica","Mensual","Anual"]; if (B) H.push("Base", "Diferencia", "%");
  H.forEach((h, i) => hr.append(el("th", i ? "n" : null, h))); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const fila = (lab, anual, o = {}) => {
    const tr = el("tr", o.cls || null); const td = el("td"); td.style.paddingLeft = (10 + 18 * (o.niv || 0)) + "px"; td.append(o.link ? Object.assign(el("a",null,lab), { href:"#", onclick:e => { e.preventDefault(); P.tab = o.link; render(); } }) : document.createTextNode(lab)); if (o.nota) td.append(el("small","pto-desc", o.nota));
    tr.append(td);
    if (o.pend){ const x = el("td","pto-pend","Pendiente de construir"); x.colSpan = B ? 5 : 2; tr.append(x); tb.append(tr); return; }
    tr.append(el("td","n",eur(anual / 12)), el("td","n",eur(anual)));
    if (B){ const b = o.base; tr.append(el("td","n", b == null ? "" : eur(b)), el("td","n" + (b != null && anual - b > 0.5 ? " pto-mas" : b != null && anual - b < -0.5 ? " pto-menos" : ""), b == null ? "" : eur(anual - b)), el("td","n", b == null ? "" : varf(anual, b))); }
    tb.append(tr);
  };
  fila("Ventas", 0, { cls:"wk", pend:true });
  fila("Gastos variables", 0, { cls:"wk", pend:true });
  fila("Consumos", 0, { niv:1, pend:true }); fila("M.O.D · mano de obra directa", 0, { niv:1, pend:true }); fila("Otros: comisiones, transporte y promociones de venta", 0, { niv:1, pend:true });
  fila("Fijos", T.est + T.gas, { cls:"wk", base: B ? bEst + bGas : null });
  fila("Coste de estructura", T.est, { niv:1, cls:"pto-sub", base:bEst, link:"estructura" });
  for (const c of CLASIF) fila(CLASIF_TXT[c], T.rr[c], { niv:2, base: B ? B.rrhh[c] : null, nota: T.np[c] ? `${T.np[c]} ${T.np[c] === 1 ? "persona" : "personas"}` : null });
  fila("Gastos de explotación", T.gas, { niv:1, cls:"pto-sub", base:bGas, link:"gastos" });
  const grs = [...new Set([...Object.keys(T.gr), ...(B ? Object.keys(B.grupos) : [])])].sort();
  for (const g of grs) fila(`${g} · ${GRUPOS[g] || ""}`, T.gr[g] || 0, { niv:2, base: B ? (B.grupos[g] || 0) : null });
  box.append(w);
  const n = [];
  if (!D.personas) n.push("No tienes el permiso de Personas: ves el coste de estructura solo en totales.");
  n.push("Mensual = anual / 12. Coste de estructura = coste empresa (bruto con la prorrata de la paga de verano + Seguridad Social de empresa) × meses de cada persona.");
  box.append(el("p","hint", n.join(" ")));
}

// ---------- Coste de estructura (RRHH) ----------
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
    const ab = el("button","btn","Añadir línea"); ab.title = "Persona sin nómina en la app, vacante o nueva incorporación"; ab.addEventListener("click", () => dlgPersona(D, null)); ctl.append(ab);
  }
  box.append(ctl);
  if (!D.personas.length){ box.append(el("div","card empty", edPersonas() ? "Sin personas. Pulsa «Cargar personas de las nóminas» o «Añadir línea»." : "Sin personas.")); return; }
  const w = el("div","tblwrap"), t = el("table","tbl pto-pers"); w.append(t);
  const hr = el("tr"); for (const [h, n] of [["Persona",0],["Nómina ref.",0],["Bruto ref./mes",1],["% incr.",1],["Bruto pto./mes",1],["SS empresa/mes",1],["Coste empresa/mes",1],["Meses",1],["Coste anual",1]]) hr.append(el("th", n ? "n" : null, h));
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  let totA = 0, totM = 0;
  for (const c of CLASIF){
    const X = D.personas.filter(l => l.clasificacion === c); if (!X.length) continue;
    const cX = X.map(l => calcPersona(l, p)), aC = sum(cX, x => x.anual);
    const trc = el("tr","wk"); const tdc = el("td",null,CLASIF_TXT[c]); tdc.colSpan = 6; trc.append(tdc, el("td","n",eur(sum(cX, x => x.mes))), el("td"), el("td","n",eur(aC))); tb.append(trc);
    const deps = [...new Set(X.map(l => l.departamento || "Sin departamento"))];
    for (const d of deps){
      const Y = X.filter(l => (l.departamento || "Sin departamento") === d), cY = Y.map(l => calcPersona(l, p));
      const trd = el("tr","pto-sub"); const tdd = el("td",null,d); tdd.colSpan = 6; tdd.style.paddingLeft = "22px"; trd.append(tdd, el("td","n",eur(sum(cY, x => x.mes))), el("td"), el("td","n",eur(sum(cY, x => x.anual)))); tb.append(trd);
      Y.forEach((l, i) => {
        const k = cY[i], tr = el("tr","pto-fila"); tr.title = "Pulsa para ver el cálculo y modificar el bruto";
        const tn = el("td"); tn.style.paddingLeft = "38px"; tn.append(document.createTextNode(l.nombre)); if (!l.codigo) tn.append(el("span","tag neutral pto-mini","sin nómina")); if (l.comentario) tn.append(el("small","pto-desc", l.comentario));
        const avisos = []; if (l.ss_fija) avisos.push("SS en el tope"); if (l.bruto_manual != null) avisos.push("bruto a mano"); if (l.meses < 12) avisos.push(eur(l.meses, 2) + " meses");
        if (avisos.length) tn.append(el("small","pto-aviso", avisos.join(" · ")));
        tr.append(tn, el("td",null, mesLab(l.ref_periodo)), el("td","n",eur(l.bruto_ref, 2)), el("td","n" + (l.incremento_pct != null ? " pto-propio" : ""), l.bruto_manual != null ? "—" : pctf(k.inc)),
          el("td","n" + (l.bruto_manual != null ? " pto-propio" : ""),eur(k.bruto, 2)), el("td","n",eur(k.ss, 2)), el("td","n",eur(k.mes, 2)), el("td","n",eur(l.meses, 2)), el("td","n pto-b",eur(k.anual)));
        tr.addEventListener("click", () => dlgPersona(D, l)); tb.append(tr);
      });
    }
    totA += aC; totM += sum(cX, x => x.mes);
  }
  const tf = el("tr","wk"); const tdt = el("td",null,"Total coste de estructura"); tdt.colSpan = 6; tf.append(tdt, el("td","n",eur(totM)), el("td"), el("td","n",eur(totA))); tb.append(tf);
  box.append(w);
  box.append(el("p","hint",`Bruto ref. = bruto de la nómina de referencia + prorrata de la paga de verano (la de Navidad ya va prorrateada en la nómina). Bruto pto. = bruto ref. × (1 + % incremento); en azul, valores propios de la línea. SS empresa = bruto pto. × tipo de SS de la nómina de referencia; si la persona cotiza por el tope, se mantiene la SS de la nómina (la base máxima de ${p.anio} aún no se ha aplicado). Coste anual = (bruto + SS) × meses.`));
}

async function dlgCargarNominas(D){
  const p = D.p, rr = sb.schema("rrhh");
  const { dlg, f } = dialogo("dlgPtoNom", "Cargar personas de las nóminas", "Personas de nómina de M.O.E y M.O.I. Para cada una se toma su última nómina sin incidencias (sin IT, indemnización ni finiquito): bruto + prorrata de la paga de verano y Seguridad Social de empresa.");
  dlg.style.maxWidth = "760px"; const cont = el("div"); cont.append(el("p","hint","Cargando nóminas…")); f.append(cont); dlg.showModal();
  let pers, nom, dep;
  try{
    const a = await rr.from("personas").select("codigo,nombre,tipo_vinculo,clasificacion,departamento,fecha_baja").eq("tipo_vinculo","Nómina").in("clasificacion", CLASIF).order("nombre"); if (a.error) throw a.error;
    pers = a.data; const cods = pers.map(x => x.codigo); nom = [];
    for (let i = 0; ; i += 1000){ const r = await rr.from("nomina_mensual").select("periodo,codigo,bruto,ss_empresa,base_cc,prorrata_extra,it_enfermedad,indemnizacion,vacaciones_finiquito").in("codigo", cods).gt("base_cc", 0).order("periodo").range(i, i + 999); if (r.error) throw r.error; nom.push(...r.data); if (r.data.length < 1000) break; }
    dep = await rr.from("departamentos").select("nombre,orden").order("orden");
  } catch(e){ console.error(e); cont.textContent = "No se han podido leer las nóminas."; return; }
  const ordenDep = new Map((dep.data || []).map((d, i) => [d.nombre, i]));
  const refDe = c => { const N = nom.filter(n => n.codigo === c).map(n => numRow(n, ["bruto","ss_empresa","base_cc","prorrata_extra","it_enfermedad","indemnizacion","vacaciones_finiquito"])); if (!N.length) return null;
    const L = N.filter(n => n.bruto > 0 && !n.it_enfermedad && !n.indemnizacion && !n.vacaciones_finiquito), ref = (L.length ? L : N)[(L.length ? L : N).length - 1];
    const bruto = ref.bruto + ref.prorrata_extra;
    return { periodo:ref.periodo, bruto, ss:ref.ss_empresa, tipo: bruto ? ref.ss_empresa / bruto * 100 : 0, tope: ref.base_cc >= TOPE_BASE - 0.5 && bruto > ref.base_cc + 1, limpio:!!L.length }; };
  const ya = new Map(D.personas.filter(l => l.codigo).map(l => [l.codigo, l]));
  cont.textContent = "";
  const w = el("div","tblwrap"); w.style.maxHeight = "50vh"; const t = el("table","tbl"); w.append(t);
  const hr = el("tr"); for (const [h, n] of [["",0],["Persona",0],["Sección · dpto.",0],["Nómina ref.",0],["Bruto/mes",1],["SS emp./mes",1],["Coste/mes",1]]) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb); const filas = [];
  for (const x of pers){
    const r = refDe(x.codigo), en = ya.has(x.codigo), baja = x.fecha_baja && x.fecha_baja < `${p.anio}-01-01`;
    const tr = el("tr"); const ck = el("input"); ck.type = "checkbox"; ck.checked = !en && !x.fecha_baja && !!r; ck.disabled = en || !r;
    const tn = el("td",null,x.nombre); if (en) tn.append(el("small","pto-desc","ya está en el presupuesto")); if (x.fecha_baja) tn.append(el("small","pto-aviso",`baja ${x.fecha_baja.split("-").reverse().join("/")}`)); if (!r) tn.append(el("small","pto-aviso","sin nóminas cargadas")); if (r && !r.limpio) tn.append(el("small","pto-aviso","todas sus nóminas tienen incidencias")); if (r && r.tope) tn.append(el("small","pto-aviso","cotiza por el tope"));
    const tdc = el("td"); tdc.append(ck);
    tr.append(tdc, tn, el("td",null,`${x.clasificacion} · ${x.departamento || "—"}`), el("td",null, r ? mesLab(r.periodo) : ""), el("td","n", r ? eur(r.bruto, 2) : ""), el("td","n", r ? eur(r.ss, 2) : ""), el("td","n", r ? eur(r.bruto + r.ss, 2) : ""));
    if (baja) tr.style.opacity = ".55";
    tb.append(tr); filas.push({ x, r, ck, en });
  }
  cont.append(w);
  const upd = el("input"); upd.type = "checkbox"; const lu = el("label","chk"); lu.append(upd, " Actualizar también la nómina de referencia de las personas que ya están (no toca el bruto a mano, el % propio, los meses ni el comentario)");
  cont.append(lu, el("p","hint","Las personas con fecha de baja salen sin marcar. Las ETT y la M.O.D no se cargan aquí."));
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

function dlgPersona(D, l){
  const p = D.p, nueva = !l, ed = edPersonas();
  const v = Object.assign({ clasificacion:"M.O.E", meses:12, bruto_ref:0, ss_ref:0, tipo_ss_pct:null, ss_fija:false }, l || {});
  const { dlg, f } = dialogo("dlgPtoPersona", nueva ? "Nueva línea de coste de estructura" : v.nombre,
    nueva ? "Para una persona sin nómina en la app, una vacante o una incorporación. Indica su bruto mensual (con las pagas prorrateadas) y el tipo de Seguridad Social de empresa." : (v.codigo ? `Código ${v.codigo}` : "Sin nómina en la app") + (v.ref_periodo ? ` · nómina de referencia ${mesLab(v.ref_periodo)}` : ""));
  dlg.style.maxWidth = "640px";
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
  const g2 = (...a) => { const d = el("div","f2"); d.append(...a); return d; };
  const lss = el("label","chk"); lss.append(ssf, " SS fija (cotiza por el tope: se mantiene la SS de empresa de referencia)");
  f.append(g2(campo("Nombre", nom), campo("Sección", cla)), g2(campo("Departamento", dep), campo("Meses en el año", mes, "12 = todo el año; p. ej. 9 si entra en abril.")),
    el("h3","pto-h3","Bruto mensual"),
    g2(campo("Bruto de referencia / mes", bref, v.codigo ? "Nómina + prorrata paga de verano (de las nóminas)." : "Con las pagas prorrateadas."), campo("% incremento", inc, "Vacío = el del presupuesto.")),
    g2(campo("Bruto presupuestado / mes (a mano)", bmes, "Si lo escribes, sustituye al calculado con el %."), campo("Bruto presupuestado / año (a mano)", banual, "= mensual × 12.")),
    el("h3","pto-h3","Seguridad Social de empresa"),
    g2(campo("Tipo SS empresa (% sobre el bruto)", tss, v.codigo ? "SS empresa / bruto de la nómina de referencia." : null), campo("SS empresa de referencia / mes", ssref)), lss,
    campo("Comentario", com), res);
  const leer = () => {
    const x = { nombre:nom.value.trim(), clasificacion:cla.value, departamento:dep.value.trim() || null, bruto_ref:parseNum(bref.value) ?? 0, incremento_pct:parseNum(inc.value),
      bruto_manual:parseNum(bmes.value), tipo_ss_pct:parseNum(tss.value), ss_fija:ssf.checked, ss_ref:parseNum(ssref.value) ?? 0, meses:parseNum(mes.value), comentario:com.value.trim() || null };
    return x;
  };
  const pinta = () => {
    const x = leer(); res.textContent = "";
    if ([x.bruto_ref, x.incremento_pct, x.bruto_manual, x.tipo_ss_pct, x.ss_ref, x.meses].some(n => Number.isNaN(n))){ res.append(el("p","err","Hay algún número mal escrito.")); return; }
    const k = calcPersona({ ...x, tipo_ss_pct:x.tipo_ss_pct ?? 0, meses:x.meses ?? 12 }, p);
    const t = el("table","tbl"); const tb = el("tbody"); t.append(tb);
    const fila = (a, b, c, bold) => { const tr = el("tr", bold ? "wk" : null); tr.append(el("td",null,a), el("td","n",b), el("td","n",c)); tb.append(tr); };
    const th = el("tr"); for (const h of ["","Mensual","Anual"]) th.append(el("th", h ? "n" : null, h)); t.createTHead().append(th);
    fila(x.bruto_manual != null ? "Bruto (a mano)" : `Bruto: ${eur(x.bruto_ref, 2)} × (1 + ${eur(k.inc, 2)} %)`, eur(k.bruto, 2), eur(k.bruto * 12));
    fila(x.ss_fija ? "SS empresa (fija, tope)" : `SS empresa: bruto × ${eur(x.tipo_ss_pct ?? 0, 2)} %`, eur(k.ss, 2), eur(k.ss * 12));
    fila("Coste empresa", eur(k.mes, 2), eur(k.mes * 12), true);
    if ((x.meses ?? 12) !== 12) fila(`Coste en el año (${eur(x.meses ?? 12, 2)} meses)`, "", eur(k.anual), true);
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
    if ([x.bruto_ref, x.incremento_pct, x.bruto_manual, x.tipo_ss_pct, x.ss_ref, x.meses].some(n => Number.isNaN(n))){ err.textContent = "Hay algún número mal escrito."; return; }
    if (x.tipo_ss_pct == null && !x.ss_fija){ err.textContent = "Indica el tipo de Seguridad Social de empresa."; return tss.focus(); }
    if (x.meses == null || x.meses < 0 || x.meses > 12){ err.textContent = "Los meses deben estar entre 0 y 12."; return mes.focus(); }
    if (!x.bruto_ref && x.bruto_manual == null){ err.textContent = "Indica el bruto de referencia o el bruto presupuestado."; return; }
    x.tipo_ss_pct = x.tipo_ss_pct ?? 0;
    if (v.codigo){ delete x.bruto_ref; delete x.ss_ref; }
    ok.disabled = true;
    const r = nueva ? await fz().from("pto_personas").insert({ ...x, presupuesto_id:p.id, orden:99999 }) : await fz().from("pto_personas").update(x).eq("id", v.id);
    if (r.error){ ok.disabled = false; console.error(r.error); err.textContent = "No se ha podido guardar: " + r.error.message; return; }
    dlg.close(); P.lista = null; recargarDet(p.id);
  });
  dlg.showModal(); (nueva ? nom : bmes).focus();
}

// ---------- Gastos de explotación (62x) ----------
function celdaNum(val, ed, onSave, o = {}){
  const td = el("td","n" + (o.cls ? " " + o.cls : ""));
  if (!ed){ td.textContent = val == null ? "" : (o.pct ? pctf(val) : eur(val, o.d ?? 0)); return td; }
  const i = el("input","pin" + (o.pct ? " pin-s" : "")); i.value = val == null ? "" : eur(val, o.pct ? 2 : 2); if (o.ph) i.placeholder = o.ph; if (o.title) i.title = o.title; if (o.key) i.dataset.k = o.key;
  i.addEventListener("click", e => e.stopPropagation());
  i.addEventListener("change", async () => { const n = parseNum(i.value); if (Number.isNaN(n)){ toast("Número mal escrito"); i.value = val == null ? "" : eur(val, 2); return; } if (n == null && !o.vacio){ toast("Este importe no puede quedar vacío"); i.value = eur(val, 2); return; } await onSave(n); });
  td.append(i); return td;
}

function tabGastos(box, D){
  const p = D.p, ed = puedeEd(), B = D.base;
  const ctl = el("div","ctrl");
  if (ed){ const ab = el("button","btn","Añadir cuenta"); ab.addEventListener("click", () => dlgCuenta(D)); ctl.append(ab); }
  const exp = el("button","btn", P.abiertas.size ? "Plegar todos los detalles" : "Desplegar los detalles");
  exp.addEventListener("click", () => { if (P.abiertas.size) P.abiertas.clear(); else for (const g of D.gastos) if ((D.detalle.get(g.id) || []).length) P.abiertas.add(g.id); render(); }); ctl.append(exp);
  box.append(ctl);
  if (!D.gastos.length){ box.append(el("div","card empty", ed ? "Sin cuentas. Añádelas con «Añadir cuenta» o copia este presupuesto de la base." : "Sin cuentas.")); return; }
  const w = el("div","tblwrap"), t = el("table","tbl pto-gas"); w.append(t);
  const H = [["Cuenta",0],["Descripción",0],["Base anual",1],["%",1],["Calculado",1],["Importe a mano",1],["Presupuesto anual",1],["Mensual",1]]; if (B) H.push(["Base del año",1],["Dif.",1]); H.push(["Proveedores",0]);
  const hr = el("tr"); for (const [h, n] of H) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb); const nc = H.length;
  const grupos = [...new Set(D.gastos.map(g => g.grupo))].sort();
  let tot = 0, totB = 0;
  for (const gr of grupos){
    const G = D.gastos.filter(g => g.grupo === gr), C = G.map(g => calcGasto(g, p, D.detalle.get(g.id))), sG = sum(C, c => c.importe), bG = B ? (B.grupos[gr] || 0) : 0;
    tot += sG; totB += bG;
    const trg = el("tr","wk"); const tdg = el("td",null,`${gr} · ${GRUPOS[gr] || ""}`); tdg.colSpan = 2;
    const tdp = el("td","n"); tdp.colSpan = 3;
    if (ed){ const bp = el("button","btn small","% a todo el grupo"); bp.title = "Pone el mismo % a todas las cuentas del grupo";
      bp.addEventListener("click", async () => { const s = prompt(`% para todas las cuentas del grupo ${gr} (vacío = el % del presupuesto, ${pctf(p.ipc_pct)}):`, ""); if (s === null) return; const n = parseNum(s); if (Number.isNaN(n)) return toast("Número mal escrito");
        const r = await fz().from("pto_gastos").update({ pct:n }).eq("presupuesto_id", p.id).eq("grupo", gr); if (r.error) return toast("No se ha podido guardar"); G.forEach(g => g.pct = n); P.lista = null; render(); });
      tdp.append(bp); }
    trg.append(tdg, el("td","n",eur(sum(C, c => c.base))), tdp);
    trg.append(el("td","n",eur(sG)), el("td","n",eur(sG / 12))); if (B) trg.append(el("td","n",eur(bG)), difTd(sG, bG)); trg.append(el("td")); tb.append(trg);
    G.forEach((g, i) => {
      const c = C[i], dets = D.detalle.get(g.id) || [], ab = P.abiertas.has(g.id);
      const tr = el("tr","pto-cta");
      const tdcta = el("td",null,g.cuenta);
      const tdd = el("td"); tdd.append(document.createTextNode(g.descripcion || "")); if (!g.descripcion) tdd.append(el("small","pto-aviso","sin descripción")); if (g.comentario) tdd.append(el("small","pto-desc", g.comentario));
      if (ed){ tdd.classList.add("pto-click"); tdd.title = "Editar la cuenta"; tdd.addEventListener("click", () => dlgCuenta(D, g)); }
      tr.append(tdcta, tdd);
      if (g.usar_detalle){ const td = el("td","n pto-propio", eur(c.base)); td.title = "Suma del detalle por proveedor"; tr.append(td); }
      else tr.append(celdaNum(g.base_anual, ed, async n => { if (await guardar("pto_gastos", g.id, { base_anual:n }, D)){ g.base_anual = n; render(); } }, { key:`b${g.id}` }));
      tr.append(celdaNum(g.pct, ed, async n => { if (await guardar("pto_gastos", g.id, { pct:n }, D)){ g.pct = n; render(); } }, { pct:true, vacio:true, ph:eur(p.ipc_pct, 2), title:"Vacío = el % del presupuesto", key:`p${g.id}`, cls: g.pct != null ? "pto-propio" : "" }));
      tr.append(el("td","n" + (g.importe_manual != null ? " pto-tachado" : ""), eur(c.calculado)));
      tr.append(celdaNum(g.importe_manual, ed, async n => { if (await guardar("pto_gastos", g.id, { importe_manual:n }, D)){ g.importe_manual = n; render(); } }, { vacio:true, ph:"—", title:"Importe anual a dedo; vacío = el calculado", key:`m${g.id}`, cls: g.importe_manual != null ? "pto-propio" : "" }));
      tr.append(el("td","n pto-b",eur(c.importe)), el("td","n",eur(c.importe / 12)));
      if (B){ const b = B.gastos.get(g.cuenta); tr.append(el("td","n", b == null ? "nueva" : eur(b)), difTd(c.importe, b ?? 0)); }
      const tdv = el("td","pto-prov"); const tb2 = el("button","btn small" + (ab ? " on" : ""), dets.length ? `${dets.length} ${ab ? "▴" : "▾"}` : (ed ? "＋" : "")); tb2.title = dets.length ? dets.map(d => d.proveedor).filter(Boolean).join(", ") : "Añadir detalle por proveedor";
      if (dets.length || ed) tdv.append(tb2);
      tb2.addEventListener("click", () => { if (ab) P.abiertas.delete(g.id); else P.abiertas.add(g.id); render(); });
      if (dets.length && !g.usar_detalle && Math.abs(c.detalle - c.base) > 0.5 && !c.sinImporte) tdv.append(el("small","pto-aviso",`detalle ${eur(c.detalle)}`));
      if (c.sinImporte) tdv.append(el("small","pto-aviso",`${c.sinImporte} sin importe`));
      tr.append(tdv); tb.append(tr);
      if (ab) filasDetalle(tb, D, g, dets, c, nc);
    });
  }
  const tf = el("tr","wk"); const tdt = el("td",null,"Total gastos de explotación"); tdt.colSpan = 6; tf.append(tdt, el("td","n",eur(tot)), el("td","n",eur(tot / 12))); if (B) tf.append(el("td","n",eur(totB)), difTd(tot, totB)); tf.append(el("td")); tb.append(tf);
  box.append(w);
  box.append(el("p","hint",`Presupuesto anual = importe a mano si lo hay; si no, base × (1 + %). El % vacío toma el del presupuesto (${pctf(p.ipc_pct)}). En azul, valores propios de la cuenta. Pulsa la descripción para editar la cuenta (descripción, comentario, «base = suma del detalle» o eliminarla). En «Proveedores» se despliega el detalle por proveedor y concepto.`));
}
const difTd = (a, b) => { const d = a - b; return el("td","n" + (d > 0.5 ? " pto-mas" : d < -0.5 ? " pto-menos" : ""), Math.abs(d) < 0.5 ? "" : (d > 0 ? "+" : "") + eur(d)); };

function filasDetalle(tb, D, g, dets, c, nc){
  const ed = puedeEd();
  const cab = el("tr","pto-det pto-dcab"); const tdx = el("td"); tdx.colSpan = nc; const box = el("div","pto-dbox");
  const t = el("table","pto-dtbl"); const hr = el("tr"); for (const [h, n] of [["Proveedor",0],["Concepto",0],["Importe anual",1],["Mensual",1],["Nota",0],["",0]]) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
  const b = el("tbody"); t.append(b);
  const txt = (val, k, d) => { const td = el("td"); if (!ed){ td.textContent = val || ""; return td; } const i = el("input","pin-t"); i.value = val || ""; i.dataset.k = `d${d.id}${k}`;
    i.addEventListener("change", async () => { const v = i.value.trim() || null; if (await guardar("pto_gastos_detalle", d.id, { [k]:v }, D)){ d[k] = v; render(); } }); td.append(i); return td; };
  for (const d of dets){
    const tr = el("tr");
    tr.append(txt(d.proveedor, "proveedor", d), txt(d.concepto, "concepto", d));
    tr.append(celdaNum(d.importe_anual, ed, async n => { if (await guardar("pto_gastos_detalle", d.id, { importe_anual:n }, D)){ d.importe_anual = n; render(); } }, { vacio:true, ph:"sin importe", key:`da${d.id}` }));
    tr.append(celdaNum(d.importe_anual == null ? null : d.importe_anual / 12, ed, async n => { const a = n == null ? null : round2(n * 12); if (await guardar("pto_gastos_detalle", d.id, { importe_anual:a }, D)){ d.importe_anual = a; render(); } }, { vacio:true, ph:"", key:`dm${d.id}` }));
    tr.append(txt(d.nota, "nota", d));
    const tdb = el("td"); if (ed){ const x = el("button","btn small danger","Quitar"); x.addEventListener("click", async () => { if (!confirm(`¿Quitar «${d.proveedor || d.concepto || "esta línea"}» del detalle?`)) return; const r = await fz().from("pto_gastos_detalle").delete().eq("id", d.id); if (r.error) return toast("No se ha podido quitar"); D.detalle.set(g.id, dets.filter(z => z !== d)); P.lista = null; render(); }); tdb.append(x); } tr.append(tdb);
    b.append(tr);
  }
  const tf = el("tr","wk"); tf.append(el("td",null,"Suma del detalle"), el("td"), el("td","n",eur(c.detalle, 2)), el("td","n",eur(c.detalle / 12, 2)), el("td",null, g.usar_detalle ? "es la base de la cuenta" : `la base de la cuenta es ${eur(c.base)} (no usa el detalle)`), el("td")); b.append(tf);
  box.append(t);
  if (ed){
    const bar = el("div","pto-dbar");
    const add = el("button","btn small","＋ Añadir proveedor"); add.addEventListener("click", async () => { const r = await fz().from("pto_gastos_detalle").insert({ gasto_id:g.id, orden:(dets.length + 1) * 10 }).select("*").single(); if (r.error) return toast("No se ha podido añadir"); dets.push(r.data); D.detalle.set(g.id, dets); P.lista = null; render(); setTimeout(() => { const n = document.querySelector(`[data-k="d${r.data.id}proveedor"]`); if (n) n.focus(); }, 60); });
    const lu = el("label","chk"); const cu = el("input"); cu.type = "checkbox"; cu.checked = g.usar_detalle; cu.addEventListener("change", async () => { if (await guardar("pto_gastos", g.id, { usar_detalle:cu.checked }, D)){ g.usar_detalle = cu.checked; render(); } });
    lu.append(cu, " Base de la cuenta = suma del detalle");
    bar.append(add, lu); box.append(bar);
  }
  tdx.append(box); cab.append(tdx); tb.append(cab);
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
async function cargarCmp(ids){
  P.cmp = { ids, loading:true };
  try{
    const [p, g, t] = await Promise.all([
      fz().from("presupuestos").select("*").in("id", ids),
      fz().from("v_pto_gastos").select("presupuesto_id,grupo,cuenta,descripcion,importe").in("presupuesto_id", ids),
      fz().from("v_pto_personas_totales").select("*").in("presupuesto_id", ids),
    ]);
    for (const r of [p, g, t]) if (r.error) throw r.error;
    P.cmp = { ids, pres: ids.map(i => p.data.find(x => x.id === i)).filter(Boolean), gastos:g.data, tot:t.data };
  } catch(e){ console.error(e); toast("No se ha podido cargar la comparación"); P.cmp = { ids, pres:[], gastos:[], tot:[] }; }
  render();
}
function comparar(app, ids){
  document.title = "Comparar presupuestos";
  cabecera(app, "Comparar presupuestos", "Partida a partida; la diferencia es respecto al primero.", { txt:"Finanzas › Presupuestos" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  if (!P.cmp || P.cmp.ids.join() !== ids.join()){ cargarCmp(ids); box.append(el("div","card empty","Cargando…")); return; }
  if (P.cmp.loading){ box.append(el("div","card empty","Cargando…")); return; }
  const C = P.cmp, Ps = C.pres; if (Ps.length < 2){ box.append(el("div","card empty","Elige al menos dos presupuestos en la lista.")); return; }
  const ctl = el("div","ctrl"); const vl = el("a","btn small","‹ Todos los presupuestos"); vl.href = "#presupuestos"; ctl.append(vl);
  const lc = el("label","chk"); const cc = el("input"); cc.type = "checkbox"; cc.checked = P.cmpCuentas; cc.addEventListener("change", () => { P.cmpCuentas = cc.checked; render(); }); lc.append(cc, " Ver cuentas y departamentos"); ctl.append(lc);
  const acc = el("div","acc"); const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, "Comparación de presupuestos")); acc.append(ex); ctl.append(acc); box.append(ctl);
  const w = el("div","tblwrap"), t = el("table","tbl pto-cmp"); w.append(t);
  const hr = el("tr"); hr.append(el("th",null,"Partida")); Ps.forEach((x, i) => { hr.append(el("th","n",`${x.anio} · ${x.nombre}`)); if (i) hr.append(el("th","n","Dif."), el("th","n","%")); }); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  const fila = (lab, vals, o = {}) => { const tr = el("tr", o.cls || null); const td = el("td",null,lab); td.style.paddingLeft = (10 + 18 * (o.niv || 0)) + "px"; tr.append(td);
    vals.forEach((v, i) => { tr.append(el("td","n",eur(v))); if (i) tr.append(difTd(v, vals[0]), el("td","n",varf(v, vals[0]))); }); tb.append(tr); };
  const est = Ps.map(x => sum(C.tot.filter(r => r.presupuesto_id === x.id), r => r.coste_anual)), gas = Ps.map(x => sum(C.gastos.filter(r => r.presupuesto_id === x.id), r => r.importe));
  fila("Fijos", est.map((v, i) => v + gas[i]), { cls:"wk" });
  fila("Coste de estructura", est, { niv:1, cls:"pto-sub" });
  for (const c of CLASIF){
    fila(CLASIF_TXT[c], Ps.map(x => sum(C.tot.filter(r => r.presupuesto_id === x.id && r.clasificacion === c), r => r.coste_anual)), { niv:2 });
    if (P.cmpCuentas) for (const d of [...new Set(C.tot.filter(r => r.clasificacion === c).map(r => r.departamento))].sort())
      fila(d, Ps.map(x => sum(C.tot.filter(r => r.presupuesto_id === x.id && r.clasificacion === c && r.departamento === d), r => r.coste_anual)), { niv:3 });
  }
  fila("Gastos de explotación", gas, { niv:1, cls:"pto-sub" });
  for (const g of [...new Set(C.gastos.map(r => r.grupo))].sort()){
    fila(`${g} · ${GRUPOS[g] || ""}`, Ps.map(x => sum(C.gastos.filter(r => r.presupuesto_id === x.id && r.grupo === g), r => r.importe)), { niv:2 });
    if (P.cmpCuentas) for (const cta of [...new Set(C.gastos.filter(r => r.grupo === g).map(r => r.cuenta))].sort()){
      const ds = C.gastos.find(r => r.cuenta === cta && r.descripcion); fila(`${cta} ${ds ? ds.descripcion : ""}`, Ps.map(x => sum(C.gastos.filter(r => r.presupuesto_id === x.id && r.cuenta === cta), r => r.importe)), { niv:3 });
    }
  }
  box.append(w, el("p","hint","Importes anuales. Ventas y gastos variables se añadirán cuando estén construidos."));
}
