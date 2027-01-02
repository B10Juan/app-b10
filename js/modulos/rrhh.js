// APP B10 · Personas: costes de personal (nómina + ETT) y formulario de introducción de datos (personas y estructura)
// Datos en el esquema «rrhh» de Supabase (migraciones 19 a 23).
// Permisos: «rrhh» para los costes; «datos» (o «rrhh») para las fichas de personas y la estructura de departamentos.
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp, exportarVista, ddMulti, DD_NINGUNO, XL_EST } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";
import { cargarCal, crearCalc, calDe, CAL_NOM, tarjetaVac } from "./vaccal.js";

const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const COL = { ord:"#7A8C99", ind:"#C2362B", ext:"#B9A27A", ett:"#0F8A86" };
const PALETA = ["#2A2927","#B9A27A","#7A8C99","#5F7F5A","#C2362B","#0F8A86","#8E6C8A","#D08C2E","#4E79A7","#9C755F","#76B7B2","#59A14F"];
const CLASIF = ["M.O.D","M.O.I","M.O.E"];
const VINCULOS = ["Nómina","ETT","Externo"];
const CONTRATOS = ["Indefinido","Temporal","Fijo discontinuo","Prácticas","Formación","Puesta a disposición (ETT)"];
const MOTIVOS = ["Despido","Baja voluntaria","Fin de contrato","Jubilación","Fin puesta a disposición","Baja (pendiente motivo)","Otros"];
const OBLIG = [["clasificacion","Sección"],["departamento","Departamento"],["tipo_contrato","Tipo de contrato"],["fecha_alta","Fecha de alta"]];

const R = { tab:"resumen", tabD:"plantilla", data:null, loading:false, anio:null, agr:"departamento", repartirEtt:false, indem:true, abiertos:new Set(),
  f:{ estado:"activos", vinculo:"", q:"", incompletas:false, soloIT:false, col:{} }, fe:{ q:"", dep:"" }, msg:null };
let charts = [];

const sch = () => sb.schema("rrhh");
const eur = v => { if (v == null || !isFinite(v)) return ""; const n = Math.round(v); if (!n) return "0"; return (n < 0 ? "-" : "") + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const pctf = v => v == null || !isFinite(v) ? "" : (v*100).toLocaleString("es-ES",{maximumFractionDigits:1}) + " %";
const varf = v => v == null || !isFinite(v) ? "" : (v > 0 ? "+" : "") + (v*100).toLocaleString("es-ES",{maximumFractionDigits:1}) + " %";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const mesLab = k => `${MES[+k.slice(5,7)-1]} ${k.slice(2,4)}`;
const hoyKey = (() => { const d = new Date(), p = n => String(n).padStart(2,"0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; })();
const finMes = k => { const d = new Date(Date.UTC(+k.slice(0,4), +k.slice(5,7), 0)); return d.toISOString().slice(0,10); };
const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
const puede = () => nivel("rrhh") === "editar" || nivel("datos") === "editar";
const puedeCostes = () => nivel("rrhh") === "editar";

async function todo(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

async function cargar(){
  R.loading = true;
  try{
    const [personas, nomina, deps, periodos, act, puestos, aus] = await Promise.all([
      todo(() => sch().from("personas").select("*").order("codigo")),
      todo(() => sch().from("nomina_mensual").select("periodo,codigo,bruto,ss_empresa,coste_empresa,indemnizacion,it_enfermedad,vacaciones_finiquito,paga_extra,coste_total,coste_ordinario,horas_presencia,base_cc,ss_trabajador,irpf,otras_deducciones,liquido,paga_extra_irpf,paga_extra_liquido,prorrata_extra,extra_finiquito").order("periodo")),
      sch().from("departamentos").select("*").order("orden").then(r => { if (r.error) throw r.error; return r.data; }),
      todo(() => sch().from("ett_periodos").select("*").order("fecha_inicio")),
      todo(() => sch().from("v_ett_activos_mes").select("*")),
      sch().from("puestos").select("*").order("orden").then(r => { if (r.error) throw r.error; return r.data; }),
      todo(() => sch().from("ausencias").select("*").order("fecha_inicio")),
    ]);
    let fact = [], perm = [], pp = [], hc = [], ch = [], cal = { cals:[], fest:[], saldos:[], cl:[], cd:[] };
    try { perm = await todo(() => sch().from("permisos").select("*").order("fecha_inicio")); } catch(e){ console.warn("Sin permisos", e); }
    try { pp = await todo(() => sch().from("persona_puestos").select("*").order("desde")); } catch(e){ console.warn("Sin reparto de puestos", e); }
    try { hc = await todo(() => sch().from("horas_compensar").select("*").order("fecha")); } catch(e){ console.warn("Sin horas a compensar", e); }
    try { ch = await todo(() => sch().from("persona_clasif_hist").select("*").order("hasta")); } catch(e){ console.warn("Sin histórico de secciones", e); }
    try { cal = await cargarCal(); } catch(e){ console.warn("Sin calendario laboral", e); }
    let param = [], paramTabla = false;
    try { const q = await sch().from("param_costes").select("*").order("anio"); if (q.error) throw q.error; param = q.data || []; paramTabla = true; } catch(e){ console.warn("Sin parámetros de coste por año (migración 59)", e); }
    try { fact = await todo(() => sch().from("v_ett_facturas").select("*").order("fecha_factura")); }
    catch(e){ console.warn("Sin facturas ETT", e); }
    const num = r => { for (const k of ["bruto","ss_empresa","coste_empresa","indemnizacion","it_enfermedad","vacaciones_finiquito","paga_extra","coste_total","coste_ordinario","horas_presencia","base_cc","ss_trabajador","irpf","otras_deducciones","liquido","paga_extra_irpf","paga_extra_liquido","prorrata_extra"]) r[k] = +r[k] || 0; return r; };
    R.data = { personas, nomina: nomina.map(num), deps, periodos, act, puestos, aus, perm, pp, hc, ch, cal, param, paramTabla, fact: fact.map(f => ({ ...f, base_imponible:+f.base_imponible || 0, importe_total:+f.importe_total || 0 })) };
    indices();
    R.data.porCodigo = new Map(personas.map(p => [p.codigo, p]));
    const anios = [...new Set(nomina.map(n => +n.periodo.slice(0,4)))].sort();
    R.data.anios = anios; if (!R.anio || !anios.includes(R.anio)) R.anio = anios[anios.length - 1] || new Date().getFullYear();
  } catch(e){ console.error(e); toast("No se han podido cargar los datos de personas."); R.data = { personas:[], nomina:[], deps:[], periodos:[], act:[], puestos:[], aus:[], perm:[], pp:[], hc:[], cal:{ cals:[], fest:[], saldos:[], cl:[], cd:[] }, fact:[], porCodigo:new Map(), anios:[] }; indices(); }
  R.loading = false; render();
}
const recargar = () => { R.data = null; render(); };
// índices por persona (ausencias, permisos, reparto de puestos, bolsa de horas) y motor del calendario laboral
function indices(){
  const D = R.data, grupo = (A, k) => { const m = new Map(); for (const x of A){ const v = typeof k === "function" ? k(x) : x[k]; if (!m.has(v)) m.set(v, []); m.get(v).push(x); } return m; };
  D.ausPor = grupo(D.aus, "persona_id"); D.permPor = grupo(D.perm || [], "persona_id"); D.ppPor = grupo(D.pp || [], "persona_id"); D.hcPor = grupo(D.hc || [], h => h.persona_id + "|" + h.fecha);
  D.puestoPor = new Map(D.puestos.map(x => [x.id, x]));
  D.K = crearCalc(D.cal, D.aus.filter(a => a.tipo === "Vacaciones"));
}

// ---------- cálculos ----------
function meses(){ const D = R.data; const s = new Set(D.nomina.filter(n => +n.periodo.slice(0,4) === R.anio).map(n => n.periodo)); return [...s].sort(); }
const pendientes = p => OBLIG.filter(([k]) => !p[k]).map(([,l]) => l).concat(p.tipo_vinculo === "ETT" && !p.empresa_ett ? ["Empresa ETT"] : []);
const activa = p => !p.fecha_baja || p.fecha_baja >= hoyKey;

// coste ETT del mes (base imponible) por empresa
function ettMes(m){ const o = {}; for (const f of R.data.fact) if (f.periodo === m) o[f.empresa_ett] = (o[f.empresa_ett] || 0) + f.base_imponible; return o; }
// reparto estimado del coste ETT de cada mes entre sus personas, por días en el mes y empresa
function repartoEtt(m){
  const fac = ettMes(m), act = R.data.act.filter(a => a.periodo === m), out = new Map();
  for (const emp of Object.keys(fac)){
    const A = act.filter(a => a.empresa_ett === emp), dias = sum(A, a => a.dias);
    if (dias) for (const a of A) out.set(a.codigo, (out.get(a.codigo) || 0) + fac[emp] * a.dias / dias);
  }
  return out;
}
function grupoDe(p){ if (!p) return "Sin asignar"; const v = R.agr === "departamento" ? p.departamento : R.agr === "clasificacion" ? p.clasificacion : R.agr === "area" ? ((R.data.deps.find(d => d.nombre === p.departamento) || {}).area) : R.agr === "grupo" ? p.grupo_profesional : p.tipo_vinculo; return v || "Sin asignar"; }

// ---------- pantalla ----------
export function renderRrhh(app){
  document.title = "Personas: costes de personal";
  for (const c of charts) try { c.destroy(); } catch(e){} charts = [];
  cabecera(app, "Costes de personal", "Coste de empresa por mes, sección y persona (nómina y ETT). Las fichas de personas y la estructura están en el Formulario de introducción de datos.", { txt:"Personas", href:"#personas" }, "rrhh");
  const box = el("div","pad rrhh"); box.style.paddingBottom = "32px"; app.append(box);
  if (!R.data){ if (!R.loading) cargar(); box.append(el("div","card empty","Cargando datos…")); return; }

  const nav = el("nav","tabs"); nav.style.marginBottom = "12px";
  if (!["resumen","puesto","cuadre","asientos","empleado","ett"].includes(R.tab)) R.tab = "resumen";
  for (const [k,t] of [["resumen","Resumen"],["puesto","Imputación por puesto"],["cuadre","Cuadre y provisión"],["asientos","Asientos contables"],["empleado","Por empleado"],["ett","ETT"]]){
    const a = el("a",null,t); a.href = "#personas-costes"; if (R.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); R.tab = k; render(); }); nav.append(a); }
  const acc = el("span"); acc.style.marginLeft = "auto"; acc.style.display = "flex"; acc.style.gap = "8px";
  if (nivel("datos") || nivel("rrhh")){ const fd = el("a","btn small","Fichas y estructura ›"); fd.href = "#datos"; fd.title = "Formulario de introducción de datos"; acc.append(fd); }
  const TAB_LAB = { resumen:"Resumen", puesto:"Imputacion por puesto", cuadre:"Cuadre y provision", asientos:"Asientos contables", empleado:"Por empleado", ett:"ETT" };
  const exv = el("button","btn small","Exportar vista a Excel"); exv.title = "Descarga las tablas que estás viendo en esta pestaña"; exv.addEventListener("click", () => exportarVista(box, "Costes " + TAB_LAB[R.tab]));
  const ex = el("button","btn small","Exportar todo"); ex.title = "Resumen, personas con retribución y coste por empleado"; ex.addEventListener("click", exportar); acc.append(exv, ex);
  if (puedeCostes()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls"; inp.hidden = true; inp.multiple = true;
    const up = el("button","btn primary small","Cargar nómina (imputación de costes)"); up.title = "Fichero mensual «Imputación de costes» (o el de paga extra)"; up.addEventListener("click", () => inp.click());
    inp.addEventListener("change", async () => { if (inp.files.length) await conEspera(() => cargarNominas([...inp.files])); inp.value = ""; });
    acc.append(up, inp);
  }
  nav.append(acc); box.append(nav);
  if (!R.msg) R.msg = el("p","hint upmsg"); box.append(R.msg);

  if (R.data.anios.length > 1){
    const c = el("div","ctrl"); const s = el("div","seg");
    for (const y of R.data.anios){ const b = el("button",null,String(y)); b.type = "button"; b.setAttribute("aria-pressed", String(y === R.anio)); b.addEventListener("click", () => { R.anio = y; render(); }); s.append(b); }
    const d = el("div","fld"); d.append(el("span",null,"Año"), s); c.append(d); box.append(c);
  }
  if (!R.data.nomina.length){ box.append(el("div","card empty","Todavía no hay nóminas cargadas. Usa «Cargar nómina» con el fichero de imputación de costes del mes.")); return; }
  if (R.tab === "resumen") tabResumen(box);
  else if (R.tab === "puesto") tabCostePuesto(box);
  else if (R.tab === "cuadre") tabCuadre(box);
  else if (R.tab === "asientos") tabAsientos(box);
  else if (R.tab === "empleado") tabEmpleado(box);
  else tabEtt(box);
}

// ---------- Formulario de introducción de datos: fichas de personas y estructura de departamentos ----------
export function renderDatos(app){
  document.title = "Formulario introducción de datos";
  const mod = nivel("datos") ? "datos" : "rrhh";
  cabecera(app, "Formulario introducción de datos", "Situación diaria de la plantilla, vacaciones, puestos y horas de cada trabajador, evolución de la plantilla y maestros de personas y puestos de trabajo.", { txt:"Personas", href:"#personas" }, nivel("datos") === "editar" || nivel("rrhh") === "editar" ? null : mod);
  const box = el("div","pad rrhh"); box.style.paddingBottom = "32px"; app.append(box);
  if (!R.data){ if (!R.loading) cargar(); box.append(el("div","card empty","Cargando datos…")); return; }
  const nav = el("nav","tabs"); nav.style.marginBottom = "12px";
  const inc = R.data.personas.filter(p => activa(p) && pendientes(p).length).length;
  nav.style.alignItems = "flex-end";
  if (!["plantilla","evolucion","trabajador","personas","estructura"].includes(R.tabD)) R.tabD = "plantilla";
  for (const [k,t] of [["plantilla","Introducción de datos"],["evolucion","Evolución de la plantilla|por departamento"],["trabajador","Evolución de la plantilla|por trabajador"],["personas", "Maestro de Personas" + (inc ? ` (${inc} incompletas)` : "")],["estructura","Maestro de Puestos de trabajo"]]){
    const a = el("a"); t.split("|").forEach((x, i) => { if (i) a.append(el("br")); a.append(x); }); a.style.lineHeight = "1.25"; a.style.whiteSpace = "nowrap"; a.href = "#datos"; if (R.tabD === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); R.tabD = k; R.hlPuesto = null; render(); }); nav.append(a); }
  const acc = el("span"); acc.style.cssText = "margin-left:auto;display:flex;gap:8px;white-space:nowrap;align-self:center";
  const exv = el("button","btn small","Exportar vista a Excel"); exv.addEventListener("click", () => exportarVista(box, { estructura:"Maestro puestos", plantilla:"Introduccion datos " + ((R.fp && R.fp.dia) || hoyKey), evolucion:"Evolucion plantilla departamento", trabajador:"Evolucion plantilla trabajador" }[R.tabD] || "Maestro personas")); acc.append(exv);
  if (puede()){ const bc = el("button","btn small","Copias de seguridad"); bc.type = "button"; bc.title = "Restaurar los datos de Personas tal como estaban en una copia anterior"; bc.addEventListener("click", dialogoCopias); acc.append(bc);
    if (!R.copiaHoy){ R.copiaHoy = true; sch().rpc("crear_copia", { p_tipo:"Automática", p_nota:"Copia del día (datos al cierre del día anterior)", p_solo_si_no_hay:true }).then(r => { if (r && r.error) console.warn("Copia diaria", r.error); }); } }
  nav.append(acc);
  box.append(nav);
  if (R.tabD === "estructura") tabEstructura(box); else if (R.tabD === "plantilla") tabPlantilla(box); else if (R.tabD === "evolucion") tabEvolucion(box); else if (R.tabD === "trabajador") tabTrabajador(box); else tabPersonas(box);
}

// ---------- Copias de seguridad de los datos de Personas (migración 32) ----------
const TAB_COPIA = { personas:"personas", puestos:"puestos", ausencias:"ausencias", permisos:"permisos", persona_puestos:"asignaciones de puesto", horas_compensar:"apuntes de horas", vac_saldos:"saldos de vacaciones" };
async function dialogoCopias(){
  let dlg = document.getElementById("dlgCopias"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgCopias"; dlg.style.cssText = "max-width:820px;width:96vw;max-height:90vh;overflow:auto"; document.body.append(dlg);
  dlg.append(el("h2",null,"Copias de seguridad de Personas"), el("p","sub","Cada día se guarda una copia automática con los datos al cierre del día anterior (se conservan 30 días). Incluye personas, puestos y departamentos, contratos ETT, ausencias, permisos, asignaciones de puesto, horas a compensar, vacaciones y calendarios. No incluye las nóminas cargadas."));
  const cont = el("div"); cont.append(el("p","hint","Cargando copias…")); dlg.append(cont);
  const acts = el("div","actions"); const nb = el("button","btn","Hacer una copia ahora"); nb.type = "button"; const cl = el("button","btn primary","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(nb, cl); dlg.append(acts);
  dlg.showModal();
  const lista = async () => {
    const r = await sch().from("copias").select("id,creado,tipo,nota,resumen").order("creado", { ascending:false }).limit(200);
    cont.textContent = "";
    if (r.error){ console.error(r.error); cont.append(el("p","hint","No se han podido leer las copias (¿está ejecutada la migración 32?).")); return; }
    if (!r.data.length){ cont.append(el("p","hint","Todavía no hay copias.")); return; }
    const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); for (const h of ["Fecha y hora","Tipo","Contenido",""]) hr.append(el("th",null,h)); t.append(el("thead")); t.tHead.append(hr); const tb = el("tbody");
    for (const c of r.data){ const tr = el("tr"); const d = new Date(c.creado), p2 = n => String(n).padStart(2,"0");
      const cuando = `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
      const res = c.resumen || {}; const txt = Object.entries(TAB_COPIA).filter(([k]) => res[k] != null).map(([k, l]) => `${res[k]} ${l}`).join(" · ");
      const tdt = el("td",null,c.tipo); if (c.nota){ tdt.append(el("br"), el("small",null,c.nota)); }
      const ac = el("td"); const b = el("button","btn small primary","Restaurar"); b.type = "button";
      b.addEventListener("click", async () => {
        if (!confirm(`¿Restaurar los datos de Personas tal como estaban el ${cuando}?\n\nSe deshacen los cambios hechos después: se recupera lo borrado y se borra lo creado después de esa copia (ausencias, permisos, vacaciones, asignaciones…). Las nóminas no se tocan.\n\nAntes se guarda una copia «Antes de restaurar» por si quieres volver atrás.`)) return;
        b.disabled = true; b.textContent = "Restaurando…";
        const q = await sch().rpc("restaurar_copia", { p_id:c.id });
        if (q.error){ console.error(q.error); b.disabled = false; b.textContent = "Restaurar"; return toast("No se ha podido restaurar: " + q.error.message); }
        const tabs = (q.data && q.data.tablas) || {}, noB = Object.values(tabs).reduce((s, x) => s + (x.no_borradas || 0), 0);
        dlg.close(); toast(`Datos restaurados a la copia del ${cuando}${noB ? ` (${noB} registros con nóminas no se han podido borrar)` : ""}`); recargar(); });
      ac.append(b); tr.append(el("td",null,cuando), tdt, el("td",null,txt), ac); tb.append(tr); }
    t.append(tb); tw.append(t); cont.append(tw);
  };
  nb.addEventListener("click", async () => { const nota = prompt("Nota para la copia (opcional):", "") ; if (nota === null) return; const q = await sch().rpc("crear_copia", { p_tipo:"Manual", p_nota:nota.trim() || null, p_solo_si_no_hay:false }); if (q.error){ console.error(q.error); return toast("No se ha podido hacer la copia"); } toast("Copia guardada"); lista(); });
  lista();
}

// ---------- Resumen ----------
// Coste devengado de una nómina: coste de empresa ordinario + prorrata de la paga extra de verano
// (la de Navidad ya va prorrateada en cada nómina; la de junio se reparte con la «prorrata pagas extras» de cada mes).
// Las indemnizaciones se incluyen o no según el selector.
const indemn = n => R.indem ? n.indemnizacion : 0;
// Finiquitos: la paga de verano que se cobra en el finiquito (concepto 501 en la nómina ordinaria) ya se ha imputado mes a mes
// con la prorrata, así que no es coste del mes (igual que la paga extra de junio).
const efin = n => +n.extra_finiquito || 0;
// Finiquito (criterio de Juan, 07/12/2026): la paga de verano cobrada en el finiquito se ha ido dotando mes a mes,
// así que se descuenta entera del coste y, como cualquier mes, se imputa la prorrata devengada en el mes.
// En el asiento la paga cobrada cancela entera la provisión (Debe 465.000.001) y la prorrata del mes se dota como siempre.
const proM = n => n.prorrata_extra;
const efinPrev = n => efin(n);
const costeDev = n => n.coste_empresa - n.indemnizacion - efinPrev(n) + indemn(n) + proM(n);
const ORDEN_CLAS = ["M.O.E","M.O.I","M.O.D","ETT"];
// sección de una persona en un mes: la de la ficha, salvo que al cambiarla se decidiera mantener los meses anteriores con la sección de antes
// (rrhh.persona_clasif_hist: «hasta tal fecha estuvo en tal sección»)
function clasEn(p, m){ if (!p) return null; if (m){ const k = String(m).slice(0,10); for (const h of (R.data.ch || [])) if (h.persona_id === p.id && h.hasta >= k) return h.clasificacion || null; } return p.clasificacion || null; }
const clasDe = (p, m) => !p ? "Sin sección" : p.tipo_vinculo === "ETT" ? "ETT" : (clasEn(p, m) || "Sin sección");
function serieMensual(){
  const M = meses(), D = R.data;
  return M.map(m => {
    const N = D.nomina.filter(n => n.periodo === m), ett = sum(Object.values(ettMes(m)), x => x);
    const ord = sum(N, n => n.coste_empresa - n.indemnizacion - efinPrev(n)), efn = sum(N, efinPrev), ind = sum(N, n => indemn(n)), ext = sum(N, proM);
    const pers = new Set(N.filter(n => n.bruto || n.coste_empresa).map(n => n.codigo)).size;
    const ettN = new Set(D.act.filter(a => a.periodo === m).map(a => a.codigo)).size;
    return { m, ord, efn, ind, ext, nom: ord + ind + ext, ett, tot: ord + ind + ext + ett, pers, ettN };
  });
}
function ctrlIndem(box){
  const c = el("div","ctrl"); const s = el("div","seg");
  for (const [k,l] of [[true,"Incluir"],[false,"No incluir"]]){ const b = el("button",null,l); b.type = "button"; b.setAttribute("aria-pressed", String(R.indem === k)); b.addEventListener("click", () => { R.indem = k; render(); }); s.append(b); }
  const d = el("div","fld"); d.append(el("span",null,"Indemnizaciones"), s); c.append(d);
  c.append(el("span","hint","La paga extra de junio se reparte mes a mes (prorrata de la nómina), igual que la de Navidad."));
  box.append(c);
}
function tablaMeses(box, titulo, filas, M, kPrev){
  if (titulo) box.append(el("h3",null,titulo));
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl"); t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,"Concepto")); for (const m of M) hr.append(el("th","n",mesLab(m)));
  if (kPrev){ const th = el("th","n prev",`Previsión ${mesLab(kPrev)}`); th.style.background = "var(--pend-soft)"; hr.append(th); } hr.append(el("th","n","Total")); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody");
  for (const f of filas){ const tr = el("tr", f.b ? "wk" : null); tr.append(el("td",null,f.lab)); for (const v of f.v) tr.append(el("td","n", f.n ? String(Math.round(v || 0)) : eur(v || 0)));
    if (kPrev){ const td = el("td","n", f.p == null ? "" : f.n ? String(Math.round(f.p)) : eur(f.p)); td.style.fontStyle = "italic"; td.style.background = "var(--pend-soft)"; tr.append(td); }
    tr.append(el("td","n", f.n ? "" : eur(sum(f.v, x => x)))); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
}
function tabResumen(box){
  ctrlIndem(box);
  const S = serieMensual(); if (!S.length){ box.append(el("div","card empty","No hay datos de este año.")); return; }
  const M = S.map(s => s.m), PV = R.anio === +(ultimoPeriodo() || "0").slice(0,4) ? prevision() : null, kp = PV ? PV.k : null;
  const filas = [ { lab:"Personas con nómina", v:S.map(s => s.pers), n:true, p:PV && PV.pers }, { lab:"Nómina ordinaria", v:S.map(s => s.ord), p:PV && PV.nom } ];
  if (R.indem) filas.push({ lab:"Indemnizaciones", v:S.map(s => s.ind), p:PV && 0 });
  if (S.some(s => s.efn)) filas.push({ lab:"Pro memoria: paga de verano cobrada en finiquitos (ya dotada mes a mes, no se suma)", v:S.map(s => s.efn), p:PV && 0 });
  filas.push({ lab:"Paga extra de verano (prorrata)", v:S.map(s => s.ext), p:PV && PV.ext }, { lab:"Total nómina", v:S.map(s => s.nom), b:true, p:PV && PV.nom + PV.ext },
    { lab:"ETT (base imponible)", v:S.map(s => s.ett), p:PV && PV.ett }, { lab:"Coste total personal", v:S.map(s => s.tot), b:true, p:PV && PV.tot });
  tablaMeses(box, null, filas, M, kp);
  if (PV){ const c = el("div","card"); c.style.margin = "-8px 0 16px"; c.append(el("b",null,`Previsión de ${mesLab(PV.k)}`));
    c.append(el("p","hint",`Nómina: coste de ${mesLab(ultimoPeriodo())} de cada persona (sin indemnizaciones), por los días que seguirá en la empresa según su fecha de baja, fin de contrato o excedencia. ETT: ${PV.tarifa ? `${Math.round(PV.tarifa)} € por día-persona (facturas de ${mesLab(PV.mtarifa)}) × ${PV.ettDias} días de contrato previstos` : "sin datos de facturas"}.`));
    if (PV.avisos.length){ const ul = el("ul"); for (const a of PV.avisos) ul.append(el("li",null,a)); c.append(el("p",null,"Contratos que terminan ese mes:"), ul); }
    box.append(c); }
  // por sección: M.O.E, M.O.I, M.O.D y ETT
  const D = R.data, G = {};
  for (const n of D.nomina) if (M.includes(n.periodo)){ const g = clasDe(D.porCodigo.get(n.codigo), n.periodo); (G[g] = G[g] || {})[n.periodo] = (G[g][n.periodo] || 0) + costeDev(n); }
  G.ETT = Object.fromEntries(M.map(m => [m, sum(Object.values(ettMes(m)), x => x)]));
  const grupos = [...ORDEN_CLAS, ...Object.keys(G).filter(g => !ORDEN_CLAS.includes(g))].filter(g => G[g]);
  const F2 = grupos.map(g => ({ lab:g, v:M.map(m => G[g][m] || 0), p: PV ? (PV.porClas[g] || 0) : null }));
  F2.push({ lab:"Coste total personal", v:M.map((m,i) => sum(F2, f => f.v[i])), b:true, p: PV ? PV.tot : null });
  tablaMeses(box, "Coste por sección", F2, M, kp);
  const P2 = grupos.map(g => ({ lab:g, n:true, v:M.map(m => g === "ETT" ? new Set(D.act.filter(a => a.periodo === m).map(a => a.codigo)).size
    : new Set(D.nomina.filter(n => n.periodo === m && (n.bruto || n.coste_empresa) && clasDe(D.porCodigo.get(n.codigo), m) === g).map(n => n.codigo)).size), p: PV ? (PV.persClas[g] || 0) : null }));
  tablaMeses(box, "Personas por sección", P2, M, kp);
  const avisos = avisosEtt(S); if (avisos.length){ const c = el("div","card"); c.append(el("h3",null,"A revisar")); const ul = el("ul"); for (const a of avisos) ul.append(el("li",null,a)); c.append(ul); box.append(c); }
  box.append(el("p","hint","Nómina ordinaria = coste de empresa del mes sin indemnizaciones. Paga extra de verano = la prorrata mensual que calcula la nómina (la paga se cobra en junio pero se devenga todo el año; su Seguridad Social ya va en la cotización de cada mes). ETT = gasto contable de la cuenta 640400001 (Cierres), por mes y sin IVA. Personas ETT según los contratos de cada ficha."));
}
function avisosEtt(S){
  const out = [], emp = [...new Set(R.data.fact.map(f => f.empresa_ett))];
  for (const e of emp){ const sin = S.filter(s => !R.data.fact.some(f => f.empresa_ett === e && f.periodo === s.m) && R.data.act.some(a => a.periodo === s.m && a.empresa_ett === e)); if (sin.length) out.push(`${e}: sin gasto de ETT en la contabilidad cargada en ${sin.map(s => mesLab(s.m)).join(", ")}, con personas en activo según contratos.`); }
  const alto = S.filter(s => s.ettD && s.ett / s.ettD > 150); if (alto.length) out.push(`Coste ETT por día-persona alto en ${alto.map(s => `${mesLab(s.m)} (${Math.round(s.ett / s.ettD)} €)`).join(", ")}: probablemente faltan personas de ETT o periodos en la ficha.`);
  const sinBaja = R.data.personas.filter(p => p.tipo_vinculo === "Nómina" && activa(p) && ultimoMes(p.codigo) && ultimoMes(p.codigo) < (S[S.length-1] || {}).m);
  if (sinBaja.length) out.push(`${sinBaja.length} personas sin nómina en ${mesLab(S[S.length-1].m)} y sin fecha de baja: ${sinBaja.map(p => p.nombre).join(", ")}.`);
  return out;
}
const ultimoMes = c => { let u = null; for (const n of R.data.nomina) if (n.codigo === c && (n.bruto || n.coste_total) && (!u || n.periodo > u)) u = n.periodo; return u; };

// ---------- Por sección: sección › departamento › puesto › persona ----------
function tabSeccion(box){
  ctrlIndem(box);
  const M = meses(), D = R.data, hojas = [];
  const by = new Map(); for (const n of D.nomina) if (M.includes(n.periodo)){ const x = by.get(n.codigo) || {}; x[n.periodo] = (x[n.periodo] || 0) + costeDev(n); by.set(n.codigo, x); }
  const ruta = p => [clasDe(p), (p && p.departamento) || "Sin departamento", (p && (p.puesto || p.categoria)) || "Sin puesto"];
  for (const [cod, x] of by){ const p = D.porCodigo.get(cod); hojas.push({ ruta:ruta(p), nombre:(p ? p.nombre : cod), cod, v:x }); }
  // ETT: coste de las facturas repartido entre sus personas por días de contrato en el mes (estimación)
  const ettPers = new Map(); let sinAsig = {};
  for (const m of M){ const rp = repartoEtt(m), fac = sum(Object.values(ettMes(m)), x => x); let asig = 0;
    for (const [cod, v] of rp){ const x = ettPers.get(cod) || {}; x[m] = (x[m] || 0) + v; ettPers.set(cod, x); asig += v; }
    if (Math.abs(fac - asig) > 0.5) sinAsig[m] = fac - asig; }
  for (const [cod, x] of ettPers){ const p = D.porCodigo.get(cod); hojas.push({ ruta:ruta(p), nombre:p.nombre, cod, v:x, est:true }); }
  if (Object.keys(sinAsig).length) hojas.push({ ruta:["ETT","Sin asignar","—"], nombre:"Facturas ETT sin personas en contrato ese mes", v:sinAsig, est:true });
  // árbol
  const raiz = { hijos:new Map(), v:{} };
  for (const h of hojas){ let nodo = raiz; const add = n => { for (const m of M) n.v[m] = (n.v[m] || 0) + (h.v[m] || 0); };
    add(nodo); h.ruta.forEach((k, i) => { if (!nodo.hijos.has(k)) nodo.hijos.set(k, { k, nivel:i, id:h.ruta.slice(0,i+1).join("›"), hijos:new Map(), v:{}, pers:[] }); nodo = nodo.hijos.get(k); add(nodo); }); nodo.pers.push(h); }
  const tot = n => sum(M, m => n.v[m]);
  const ordenar = (arr, nivel) => arr.sort((a,b) => nivel === 0 ? ((ORDEN_CLAS.indexOf(a.k) + 99) % 99) - ((ORDEN_CLAS.indexOf(b.k) + 99) % 99) : tot(b) - tot(a));
  const c = el("div","ctrl"); const ab = el("button","btn small","Desplegar todo"); ab.addEventListener("click", () => { const marca = n => { for (const h of n.hijos.values()){ R.abiertos.add(h.id); marca(h); } }; marca(raiz); render(); });
  const cb = el("button","btn small","Agrupar todo"); cb.addEventListener("click", () => { R.abiertos.clear(); render(); }); c.append(ab, cb); box.append(c);
  const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); hr.append(el("th",null,"Sección › departamento › puesto › persona")); for (const m of M) hr.append(el("th","n",mesLab(m))); for (const h of ["Total","Media mes","% s/total"]) hr.append(el("th","n",h)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"), TT = tot(raiz);
  const fila = (lab, v, nivel, opts) => { const tr = el("tr", opts.cls || null); const td = el("td"); td.style.paddingLeft = (10 + nivel * 18) + "px"; td.style.whiteSpace = "nowrap";
    if (opts.toggle){ td.append(el("span","chev", opts.open ? "▾ " : "▸ ")); tr.style.cursor = "pointer"; tr.addEventListener("click", opts.toggle); }
    if (opts.bold) td.append(el("b",null,lab)); else td.append(lab); if (opts.est) td.append(el("small",null," (estimado)")); tr.append(td);
    for (const m of M) tr.append(el("td","n",eur(v[m] || 0))); const tt = sum(M, m => v[m]); tr.append(el("td","n",eur(tt)), el("td","n",eur(tt / (M.length || 1))), el("td","n",pctf(TT ? tt / TT : null)));
    if (opts.click) { tr.style.cursor = "pointer"; tr.title = "Abrir la ficha"; tr.addEventListener("click", opts.click); } tb.append(tr); };
  const pinta = (nodo) => { for (const h of ordenar([...nodo.hijos.values()], nodo.nivel == null ? 0 : nodo.nivel + 1)){
      const open = R.abiertos.has(h.id);
      fila(h.k, h.v, h.nivel, { bold: h.nivel === 0, cls: h.nivel === 0 ? "wk" : null, open, toggle: () => { open ? R.abiertos.delete(h.id) : R.abiertos.add(h.id); render(); } });
      if (!open) continue;
      if (h.hijos.size) pinta(h);
      else for (const p of h.pers.sort((a,b) => sum(M, m => b.v[m]) - sum(M, m => a.v[m]))) fila(p.nombre, p.v, 3, { est:p.est, click: p.cod && D.porCodigo.get(p.cod) ? () => ficha(D.porCodigo.get(p.cod)) : null });
    } };
  pinta(raiz);
  fila("Coste total personal", raiz.v, 0, { bold:true, cls:"wk" });
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint","Pulsa una fila para desplegarla; en el último nivel, pulsa una persona para abrir su ficha. Coste = nómina de empresa con la paga extra de verano prorrateada" + (R.indem ? " e indemnizaciones" : ", sin indemnizaciones") + ". La ETT se reparte entre sus personas según los días de contrato de cada mes: es una estimación. «Sin departamento» / «Sin puesto» = datos pendientes en la ficha."));
}

// ---------- Por empleado ----------
const MEDIDAS_EMP = { coste:"Coste empresa", bruto:"Bruto", liquido:"Líquido" };
// ajustes de vacaciones y bolsa de horas (los mismos de «Imputación por puesto»), solo en coste de empresa
let AJE = null;
const ajusteEmp = (cod, m) => { if (!AJE || R.fe.medida !== "coste") return 0; const p = R.data.porCodigo.get(cod), d = p && AJE.get(`${p.id}|${m}`); return d ? (R.fe.ajVac ? d.c.ajVac : 0) + (R.fe.ajBolsa ? d.c.ajBolsa : 0) + (R.fe.ajDias ? d.c.ajDias : 0) : 0; };
const valEmpM = (cod, m, n) => valEmp(n) + ajusteEmp(cod, m);
const valEmp = n => R.fe.medida === "bruto" ? n.bruto - n.indemnizacion - efinPrev(n) + indemn(n) + proM(n) : R.fe.medida === "liquido" ? n.liquido + n.paga_extra_liquido : costeDev(n);
function tabEmpleado(box){
  ctrlIndem(box);
  { const c = box.lastChild, s = el("div","seg"); R.fe.medida = R.fe.medida || "coste";
    for (const [k,l] of Object.entries(MEDIDAS_EMP)){ const b = el("button",null,l); b.type = "button"; b.setAttribute("aria-pressed", String(R.fe.medida === k)); b.addEventListener("click", () => { R.fe.medida = k; render(); }); s.append(b); }
    const d = el("div","fld"); d.append(el("span",null,"Ver"), s); c.insertBefore(d, c.firstChild);
    const h = c.querySelector(".hint"); if (h) h.remove();
    if (R.fe.medida === "coste") for (const [key, lab] of [["ajVac","Ajuste vacaciones"],["ajBolsa","Ajuste bolsa de horas"],["ajDias","Ajuste días efectivos"]]){
      const s2 = el("div","seg"); for (const [k,l] of [[true,"Incluir"],[false,"No incluir"]]){ const b = el("button",null,l); b.type = "button"; b.setAttribute("aria-pressed", String(!!R.fe[key] === k)); b.addEventListener("click", () => { R.fe[key] = k; render(); }); s2.append(b); }
      const d2 = el("div","fld"); d2.title = "Solo M.O.D: el mismo ajuste que en «Imputación por puesto»"; d2.append(el("span",null,lab), s2); c.append(d2); } }
  const M = meses(), D = R.data;
  AJE = R.fe.medida === "coste" && (R.fe.ajVac || R.fe.ajBolsa || R.fe.ajDias) && M.length ? costesPuesto(M).det : null;
  const c = el("div","ctrl");
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Nombre o código"; q.value = R.fe.q; q.dataset.k = "rr-eq"; q.addEventListener("input", () => { R.fe.q = q.value; render(); }); qd.append(el("span",null,"Buscar"), q); c.append(qd);
  const dd = el("div","fld"); const s = el("select"); s.append(new Option("Todos","")); for (const g of [...new Set(D.personas.map(p => p.departamento || "Sin asignar"))].sort()) s.append(new Option(g, g)); s.value = R.fe.dep; s.addEventListener("change", () => { R.fe.dep = s.value; render(); }); dd.append(el("span",null,"Departamento"), s); c.append(dd);
  const selF = (lab, key, vals) => { const d = el("div","fld"), x = el("select"); x.append(new Option("Todos","")); for (const v of vals) x.append(new Option(v, v)); x.value = R.fe[key] || ""; if (x.value) x.classList.add("activo");
    x.addEventListener("change", () => { R.fe[key] = x.value; render(); }); d.append(el("span",null,lab), x); c.append(d); };
  const pueE = p => p.puesto || p.categoria || "Sin puesto";
  const secs = [...new Set(D.personas.map(clasDe))]; selF("Sección", "sec", [...ORDEN_CLAS.filter(g => secs.includes(g)), ...secs.filter(g => !ORDEN_CLAS.includes(g)).sort()]);
  selF("Puesto", "pue", [...new Set(D.personas.filter(p => (!R.fe.sec || clasDe(p) === R.fe.sec) && (!R.fe.dep || (p.departamento || "Sin asignar") === R.fe.dep)).map(pueE))].sort());
  box.append(c);
  const by = new Map(); for (const n of D.nomina) if (M.includes(n.periodo)){ const x = by.get(n.codigo) || {}; x[n.periodo] = n; by.set(n.codigo, x); }
  const qq = R.fe.q.trim().toLowerCase();
  const L = [...by.entries()].map(([cod, x]) => ({ cod, x, p: D.porCodigo.get(cod) || { codigo:cod, nombre:"(sin ficha)" } }))
    .filter(r => (!qq || `${r.p.nombre} ${r.cod}`.toLowerCase().includes(qq)) && (!R.fe.dep || (r.p.departamento || "Sin asignar") === R.fe.dep) && (!R.fe.sec || clasDe(D.porCodigo.get(r.cod)) === R.fe.sec) && (!R.fe.pue || pueE(r.p) === R.fe.pue))
    .map(r => ({ ...r, tot: sum(M, m => r.x[m] ? valEmpM(r.cod, m, r.x[m]) : 0), ord: sum(M, m => r.x[m] ? valEmpM(r.cod, m, r.x[m]) : 0), nm: M.filter(m => r.x[m] && (r.x[m].bruto || r.x[m].coste_total)).length }))
    .sort((a,b) => b.tot - a.tot);
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl"); t.style.width = "auto"; const hr = el("tr");
  for (const h of ["Código","Nombre","Departamento"]) hr.append(el("th",null,h)); for (const m of M) hr.append(el("th","n",mesLab(m))); for (const h of ["Total","Media mes","Meses"]) hr.append(el("th","n",h)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody");
  for (const r of L){ const tr = el("tr"); const abre = td => { td.style.cursor = "pointer"; td.title = "Abrir la ficha"; td.addEventListener("click", () => { if (R.data.porCodigo.get(r.cod)) ficha(R.data.porCodigo.get(r.cod)); }); return td; };
    tr.append(abre(el("td",null,r.cod)), abre(el("td",null,r.p.nombre)), abre(el("td",null,r.p.departamento || "—")));
    for (const m of M){ const n = r.x[m], aj = n ? ajusteEmp(r.cod, m) : 0; const td = el("td","n", n ? eur(valEmp(n) + aj) : ""); if (n){ td.style.cursor = "pointer"; td.title = "Ver el desglose de la nómina" + (R.indem && n.indemnizacion ? ` (incluye indemnización ${eur(n.indemnizacion)} €)` : "") + (aj ? ` · nómina ${eur(valEmp(n))} € ${aj < 0 ? "−" : "+"} ajustes ${eur(Math.abs(aj))} €` : ""); td.addEventListener("click", () => desglose(r.cod, m)); if (R.indem && n.indemnizacion) td.style.fontWeight = "700"; } tr.append(td); }
    tr.append(el("td","n",eur(r.tot)), el("td","n",eur(r.nm ? r.ord / r.nm : 0)), el("td","n",String(r.nm))); tb.append(tr); }
  const tr = el("tr","wk"); tr.append(el("td"), el("td",null,`Total (${L.length} personas)`), el("td")); for (const m of M) tr.append(el("td","n",eur(sum(L, r => r.x[m] ? valEmpM(r.cod, m, r.x[m]) : 0)))); tr.append(el("td","n",eur(sum(L, r => r.tot))), el("td"), el("td")); tb.append(tr);
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",(R.fe.medida === "liquido" ? "Líquido cobrado cada mes (en junio incluye la paga extra; no se le quitan las indemnizaciones)." : (R.fe.medida === "bruto" ? "Bruto" : "Coste de empresa") + " de cada mes con la paga extra de verano prorrateada" + (R.indem ? "; en negrita, los meses con indemnización." : ", sin indemnizaciones.") + (R.fe.medida === "coste" && (R.fe.ajVac || R.fe.ajBolsa || R.fe.ajDias) ? ` Incluye ${[R.fe.ajVac && "el ajuste de vacaciones", R.fe.ajBolsa && "el ajuste de bolsa de horas", R.fe.ajDias && "el ajuste por días efectivos"].filter(Boolean).join(" y ")} (solo M.O.D), igual que en «Imputación por puesto»; la ETT no aparece aquí.` : "")) + " Pulsa un importe para ver el desglose de esa nómina hasta el líquido, o el nombre para abrir la ficha."));
}

// ---------- Ficha de personas ----------
function tabPersonas(box){
  const D = R.data, F = R.f;
  const c = el("div","ctrl");
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Nombre, código, puesto"; q.value = F.q; q.dataset.k = "rr-pq"; q.addEventListener("input", () => { F.q = q.value; render(); }); qd.append(el("span",null,"Buscar"), q); c.append(qd);
  const seg = (lab, key, opts) => { const s = el("div","seg"); for (const [k,l] of opts){ const b = el("button",null,l); b.type = "button"; b.setAttribute("aria-pressed", String(F[key] === k)); b.addEventListener("click", () => { F[key] = k; render(); }); s.append(b); } const d = el("div","fld"); d.append(el("span",null,lab), s); return d; };
  c.append(seg("Situación","estado",[["activos","Activas"],["bajas","Bajas"],["todos","Todas"]]), seg("Vínculo","vinculo",[["","Todos"],["Nómina","Nómina"],["ETT","ETT"],["Externo","Externo"]]));
  const lb = el("label","chk"); const cb = el("input"); cb.type = "checkbox"; cb.checked = F.incompletas; cb.addEventListener("change", () => { F.incompletas = cb.checked; render(); }); lb.append(cb, " Solo fichas incompletas"); c.append(lb);
  if (puede()){ const a = el("div","acc"); const nb = el("button","btn primary","Nueva persona"); nb.addEventListener("click", () => ficha(null)); a.append(nb); c.append(a); }
  box.append(c);
  const qq = F.q.trim().toLowerCase();
  const L0 = D.personas.filter(p => (F.estado === "todos" || (F.estado === "activos" ? activa(p) : !activa(p))) && (!F.vinculo || p.tipo_vinculo === F.vinculo)
    && (!F.incompletas || pendientes(p).length) && (!F.soloIT || itActual(p)) && (!qq || `${p.nombre} ${p.codigo} ${p.puesto || ""} ${p.categoria || ""} ${p.departamento || ""}`.toLowerCase().includes(qq)))
    .sort((a,b) => (a.tipo_vinculo > b.tipo_vinculo ? 1 : a.tipo_vinculo < b.tipo_vinculo ? -1 : a.codigo < b.codigo ? -1 : 1));
  // KPIs
  const k = el("div","kpis"); const act = D.personas.filter(activa); const kp = (t, v, s) => { const d = el("div","kpi"); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  const enIT = act.map(p => [p, itActual(p)]).filter(x => x[1]), revV = enIT.filter(([, a]) => a.proxima_revision && a.proxima_revision < hoyKey).length;
  const kIT = kp("Bajas por IT", String(enIT.length), enIT.length ? `${enIT.filter(([, a]) => a.tipo === "IT enfermedad común").length} enfermedad común · ${enIT.filter(([, a]) => a.tipo === "IT accidente de trabajo").length} accidente${revV ? ` · ${revV} revisión vencida` : ""}` : "nadie de baja por IT hoy");
  kIT.style.cursor = "pointer"; kIT.title = F.soloIT ? "Pulsa para ver todas las personas" : "Pulsa para ver solo las personas de baja por IT";
  if (F.soloIT) kIT.style.outline = "2px solid var(--red)"; if (enIT.length) kIT.querySelector("b").style.color = "var(--red)";
  kIT.addEventListener("click", () => { F.soloIT = !F.soloIT; render(); });
  k.append(kp("Personas activas", String(act.length), `${act.filter(p => p.tipo_vinculo === "Nómina").length} en nómina · ${act.filter(p => p.tipo_vinculo === "ETT").length} de ETT`),
    kp("Fichas incompletas", String(act.filter(p => pendientes(p).length).length), "faltan datos obligatorios"),
    kp("% temporal", pctf(act.length ? act.filter(p => p.tipo_vinculo === "ETT" || p.tipo_contrato === "Temporal").length / act.length : null), "ETT + contrato temporal"), kIT);
  box.append(k);
  const venc = act.filter(p => contratoVencido(p));
  if (venc.length){ const w = el("p","hint", `Contrato de ETT vencido sin actualizar (${venc.length}): ${venc.map(p => p.nombre).join(", ")}. Abre la ficha y añade la prórroga o pon la baja definitiva.`); w.style.color = "var(--red)"; box.append(w); }
  // columnas: valor para filtrar y celda
  const td = (t, css) => { const x = el("td",null,t); if (css) x.style.cssText = css; return x; };
  const COLS = [
    { h:"Código", v:p => p.codigo, f:"txt" },
    { h:"Nombre", v:p => p.nombre, f:"txt" },
    { h:"Situación", v:p => situacion(p).t, f:"sel", c:p => { const st = situacion(p), x = el("td"); x.append(el("span","tag " + st.cls, st.t)); return x; } },
    { h:"Vínculo", v:p => p.tipo_vinculo + (p.empresa_ett ? " · " + p.empresa_ett : ""), f:"sel" },
    { h:"Sección", v:p => p.clasificacion || "", f:"sel" },
    { h:"Grupo prof.", v:p => p.grupo_profesional || "", f:"sel" },
    { h:"Departamento", v:p => p.departamento || "", f:"sel" },
    { h:"Puesto / categoría", v:p => p.puesto || p.categoria || "", f:"sel" },
    { h:"Contrato", v:p => p.tipo_contrato || "", f:"sel" },
    { h:"Próxima revisión IT", v:p => { const a = itActual(p); return a && a.proxima_revision ? fec(a.proxima_revision) : ""; }, f:"txt",
      c:p => { const a = itActual(p); if (!a) return el("td"); if (!a.proxima_revision){ const x = td("sin fecha"); x.style.color = "var(--ink-3)"; return x; } const x = td(fec(a.proxima_revision)); if (a.proxima_revision < hoyKey){ x.style.color = "var(--red)"; x.style.fontWeight = "700"; x.title = "Revisión vencida: actualiza la fecha en la ficha"; } return x; } },
    { h:"Alta en empresa", v:p => fec(p.fecha_alta), f:"txt" },
    { h:"Baja definitiva en empresa", v:p => fec(p.fecha_baja) + (p.motivo_baja ? ` (${p.motivo_baja})` : ""), f:"txt" },
    { h:"Inicio contrato ETT", v:p => { const c = p.tipo_vinculo === "ETT" ? contratoActual(p) : null; return c ? fec(c.fecha_inicio) : ""; }, f:"txt", c:p => celdasContrato(p)[0] },
    { h:"Fin contrato ETT", v:p => { const c = p.tipo_vinculo === "ETT" ? contratoActual(p) : null; return c ? (c.fecha_fin ? fec(c.fecha_fin) : "sin fin") : ""; }, f:"txt", c:p => celdasContrato(p)[1] },
    { h:"Pendiente", v:p => pendientes(p).join(", "), f:"txt", c:p => { const x = el("td"); for (const y of pendientes(p)) x.append(el("span","tag warn",y), " "); return x; } },
  ];
  const FC = F.col, activos = COLS.filter(c => FC[c.h]);
  const VACIO = "\u0000"; const pasa = (p, salvo) => activos.every(c => c === salvo || (c.f === "sel" ? c.v(p) === (FC[c.h] === VACIO ? "" : FC[c.h]) : c.v(p).toLowerCase().includes(FC[c.h].toLowerCase())));
  const L = L0.filter(p => pasa(p));
  const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); for (const c of COLS) hr.append(el("th",null,c.h));
  const fr = el("tr","filtros");
  COLS.forEach((c, i) => { const th = el("th"); let inp;
    if (c.f === "sel"){ inp = el("select"); inp.append(new Option("Todos","")); const vals = [...new Set(L0.filter(p => pasa(p, c)).map(c.v))].sort((a, b) => a.localeCompare(b, "es")).map(v => v === "" ? VACIO : v); if (FC[c.h] && !vals.includes(FC[c.h])) vals.unshift(FC[c.h]); for (const v of vals) inp.append(new Option(v === VACIO ? "(vacío)" : v, v)); inp.value = FC[c.h] || "";
      inp.addEventListener("change", () => { if (inp.value === "") delete FC[c.h]; else FC[c.h] = inp.value; render(); }); }
    else { inp = el("input"); inp.type = "search"; inp.placeholder = "Filtrar"; inp.value = FC[c.h] || ""; inp.addEventListener("input", () => { if (inp.value) FC[c.h] = inp.value; else delete FC[c.h]; render(); }); }
    inp.dataset.k = "rr-col-" + i; if (FC[c.h]) inp.classList.add("activo"); th.append(inp); fr.append(th); });
  t.append(el("thead")); t.tHead.append(hr, fr);
  const tb = el("tbody");
  for (const p of L){ const tr = el("tr", activa(p) ? null : "paid"); tr.style.cursor = "pointer"; tr.addEventListener("click", () => ficha(p));
    for (const c of COLS) tr.append(c.c ? c.c(p) : el("td",null,c.v(p)));
    tb.append(tr); }
  if (!L.length){ const tr = el("tr"); const x = el("td","empty","No hay personas con estos filtros."); x.colSpan = COLS.length; tr.append(x); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
  if (activos.length || F.soloIT){ const lim = el("p","hint"); lim.append(`${L.length} de ${L0.length} personas con los filtros de columna${F.soloIT ? " (solo bajas por IT)" : ""}. `);
    const b = el("button","btn small","Quitar filtros de columna"); b.type = "button"; b.addEventListener("click", () => { F.col = {}; F.soloIT = false; render(); }); lim.append(b); box.append(lim); }
  box.append(el("p","hint","Pulsa una persona para ver o editar su ficha. Para guardar basta con el nombre y el código (y la empresa si es de ETT); el resto se puede completar después. Las fichas a las que les falten sección, departamento, contrato o fecha de alta salen como incompletas."));
}

// Baja por IT abierta hoy (la más reciente)
function itActual(p){ return R.data.aus.filter(a => a.persona_id === p.id && a.tipo.startsWith("IT") && a.fecha_inicio <= hoyKey && (!a.fecha_fin || a.fecha_fin >= hoyKey)).sort((a,b) => a.fecha_inicio < b.fecha_inicio ? 1 : -1)[0] || null; }

// Contrato de puesta a disposición en vigor (o, si no hay, el último) y aviso de vencido
function contratoActual(p){
  const per = R.data.periodos.filter(x => x.persona_id === p.id).sort((a,b) => a.fecha_inicio < b.fecha_inicio ? -1 : 1); if (!per.length) return null;
  return per.find(x => x.fecha_inicio <= hoyKey && (!x.fecha_fin || x.fecha_fin >= hoyKey)) || per[per.length - 1];
}
const contratoVencido = p => { if (p.tipo_vinculo !== "ETT" || !activa(p)) return false; const c = contratoActual(p); return !!(c && c.fecha_fin && c.fecha_fin < hoyKey); };
function celdasContrato(p){
  if (p.tipo_vinculo !== "ETT") return [el("td"), el("td")];
  const c = contratoActual(p); if (!c){ const td = el("td",null,"sin contrato"); td.style.color = "var(--red)"; return [td, el("td")]; }
  const fin = el("td",null, c.fecha_fin ? fec(c.fecha_fin) : "sin fin");
  if (contratoVencido(p)){ fin.style.color = "var(--red)"; fin.style.fontWeight = "700"; fin.title = "Contrato vencido: actualízalo en la ficha"; }
  return [el("td",null,fec(c.fecha_inicio)), fin];
}

// Diálogo de ficha (alta, edición, baja y periodos ETT)
async function ficha(p){
  const nueva = !p, ed = puede(), D = R.data;
  let dlg = document.getElementById("dlgPersona"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgPersona"; dlg.style.maxWidth = "680px"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f);
  f.append(el("h2",null, nueva ? "Nueva persona" : p.nombre), el("p","sub", nueva ? "Puedes guardar con el nombre y el código y completar el resto después. Los campos con * hacen falta para que la ficha esté completa." : `${p.codigo} · ${p.tipo_vinculo}${p.empresa_ett ? " · " + p.empresa_ett : ""}`));
  const v = Object.assign({ tipo_vinculo:"Nómina", empleador:"B10" }, p || {});
  const I = {};
  const campo = (k, lab, tipo, opts, req) => { const d = el("div","f"); d.dataset.f = k; const l = el("label",null,lab + (req ? " *" : "")); let i;
    if (tipo === "select"){ i = el("select"); i.append(new Option("—","")); for (const o of opts) i.append(new Option(o, o)); if (k === "departamento" && ed) i.append(new Option("+ Nuevo departamento…","__nuevo")); }
    else if (tipo === "area"){ i = el("textarea"); i.rows = 2; i.style.cssText = "border:1px solid var(--line-strong);border-radius:6px;padding:7px 10px;background:var(--surface-2);font:inherit;color:inherit"; }
    else { i = el("input"); i.type = tipo || "text"; i.autocomplete = "off"; }
    i.value = v[k] || ""; i.disabled = !ed; I[k] = i; d.append(l, i, el("span","hint","")); return d; };
  const fila = (...xs) => { const g = el("div","f2"); g.append(...xs); return g; };
  f.append(fila(campo("nombre","Nombre y apellidos","text",null,true), campo("tipo_vinculo","Vínculo","select",VINCULOS,true)));
  const blkEtt = fila(campo("empresa_ett","Empresa ETT","select",[...new Set(["Noawork","Interim", ...D.personas.map(x => x.empresa_ett).filter(Boolean)])],true), campo("codigo","Código","text",null,false));
  const blkNom = fila(campo("codigo","Código de nómina","text",null,true), campo("empleador","Empleador","text",null,false));
  f.append(blkEtt, blkNom);
  let fCambio = null;
  { const d = el("div","f"); d.dataset.f = "puesto_id"; const sp = selectPuesto(v.puesto_id); sp.disabled = !ed; I.puesto_id = sp; d.append(el("label",null,"Puesto"), sp, el("span","hint", D.puestos.length ? "Al elegir el puesto se rellenan el departamento y la sección." : "Crea los puestos en el Maestro de puestos de trabajo."));
    f.append(fila(d, campo("grupo_profesional","Grupo profesional","text")));
    if (!nueva && p.puesto_id){ const dc = el("div","f"); fCambio = el("input"); fCambio.type = "date"; fCambio.value = hoyKey; dc.append(el("label",null,"El cambio de puesto vale a partir del día"), fCambio, el("span","hint","Los días anteriores siguen contando en el puesto de antes."));
      const fc = fila(dc, el("div")); fc.hidden = true; f.append(fc); sp.addEventListener("change", () => { fc.hidden = String(sp.value || "") === String(p.puesto_id || ""); }); } }
  f.append(fila(campo("clasificacion","Sección","select",CLASIF,true), campo("departamento","Departamento","select",D.deps.filter(d => d.activo !== false).map(d => d.nombre),true)));
  { const d = el("div","f"); d.dataset.f = "calendario"; const sc = el("select"); sc.append(new Option("Según su sección (M.O.D: Planta; resto: Oficinas y almacén)",""), new Option("Planta","planta"), new Option("Oficinas y almacén","oficinas")); sc.value = v.calendario || ""; sc.disabled = !ed; I.calendario = sc;
    d.append(el("label",null,"Calendario laboral"), sc, el("span","hint","Marca el cierre de empresa, los turnos y los días de vacaciones de cada cuenta.")); f.append(fila(campo("categoria","Categoría","text"), d)); }
  const syncP = () => { const pu = D.puestos.find(x => String(x.id) === I.puesto_id.value); if (pu){ I.clasificacion.value = pu.clasificacion; I.departamento.value = pu.departamento; } I.clasificacion.disabled = I.departamento.disabled = !ed || !!pu; };
  I.puesto_id.addEventListener("change", syncP); syncP();
  { const dl = el("datalist"); dl.id = "dlGrupos"; for (const g of [...new Set(D.personas.map(x => x.grupo_profesional).filter(Boolean))].sort()) dl.append(new Option(g)); f.append(dl); I.grupo_profesional.setAttribute("list","dlGrupos"); }
  f.append(fila(campo("tipo_contrato","Tipo de contrato","select",CONTRATOS,true), campo("fecha_fin_contrato","Fin de contrato (temporales)","date")));
  f.append(fila(campo("fecha_alta","Fecha de alta","date",null,true), el("div")));
  let finPrev = null;
  if (nueva){ const d = el("div","f"); d.dataset.f = "fin"; finPrev = el("input"); finPrev.type = "date"; d.append(el("label",null,"Fin previsto del contrato (ETT)"), finPrev, el("span","hint","")); blkEtt.append(d); }
  f.append(fila(campo("fecha_baja","Baja definitiva en la empresa","date"), campo("motivo_baja","Motivo de la baja definitiva","select",MOTIVOS)));
  f.append(campo("observaciones","Observaciones","area"));
  // código de nómina vs ETT
  const syncV = () => { const ett = I.tipo_vinculo.value === "ETT"; blkEtt.hidden = !ett; blkNom.hidden = ett; if (ett && nueva && !I.codigo.value){ const sc = sigCodigoEtt(); for (const x of f.querySelectorAll('[data-f="codigo"] input')) x.value = sc; } if (ett && !I.tipo_contrato.value) I.tipo_contrato.value = "Puesta a disposición (ETT)"; if (!ett && nueva && (!I.tipo_contrato.value || I.tipo_contrato.value === "Puesta a disposición (ETT)")) I.tipo_contrato.value = "Indefinido"; };
  // los dos bloques tienen un input «codigo»: dejar uno solo
  const cods = f.querySelectorAll('[data-f="codigo"] input'); I.codigo = cods[1]; cods[0].addEventListener("input", () => { I.codigo.value = cods[0].value; }); I.codigo.addEventListener("input", () => { cods[0].value = I.codigo.value; }); cods[0].value = I.codigo.value; cods[0].disabled = !ed; I.codigo.disabled = !ed; if (!nueva && ed) for (const c of cods) c.parentElement.querySelector(".hint").textContent = "Si lo corriges, se cambia también en sus nóminas.";
  I.tipo_vinculo.addEventListener("change", syncV); syncV(); if (!nueva) I.tipo_vinculo.disabled = true;
  I.departamento.addEventListener("change", async () => { if (I.departamento.value !== "__nuevo") return; const n = (prompt("Nombre del nuevo departamento o sección:") || "").trim(); if (!n){ I.departamento.value = v.departamento || ""; return; }
    const clas = I.clasificacion.value || null;
    const r = await sch().from("departamentos").insert({ nombre:n, clasificacion:clas, orden:900 }); if (r.error && r.error.code !== "23505"){ toast("No se ha podido crear el departamento"); return; }
    D.deps.push({ nombre:n, clasificacion:clas, orden:900, activo:true }); const o = new Option(n, n); I.departamento.insertBefore(o, I.departamento.lastChild); I.departamento.value = n; });

  // periodos ETT y movimientos
  if (!nueva){
    if (p.tipo_vinculo === "ETT"){
      const per = D.periodos.filter(x => x.persona_id === p.id).sort((a,b) => a.fecha_inicio < b.fecha_inicio ? -1 : 1);
      const d = el("div","card"); d.style.margin = "4px 0 12px"; d.append(el("b",null,"Contratos de puesta a disposición"));
      let sel = contratoActual(p);
      const a = el("input"); a.type = "date"; const b = el("input"); b.type = "date"; const lab = el("p","hint");
      const cargarSel = () => { a.value = sel ? sel.fecha_inicio : ""; b.value = sel && sel.fecha_fin ? sel.fecha_fin : ""; lab.textContent = sel ? `Fechas del contrato ${fec(sel.fecha_inicio)} – ${sel.fecha_fin ? fec(sel.fecha_fin) : "sin fin"}: cámbialas y pulsa «Guardar cambios», o pon las de la prórroga y pulsa «Añadir prórroga».` : "Sin contratos: pon las fechas y pulsa «Añadir contrato»."; };
      const ul = el("ul"); for (const x of per){ const li = el("li"); const venc = x === contratoActual(p) && x.fecha_fin && x.fecha_fin < hoyKey;
        const s = el("span",null,`${fec(x.fecha_inicio)} – ${x.fecha_fin ? fec(x.fecha_fin) : "sin fin"} · ${x.empresa_ett}${x.comentario ? " · " + x.comentario : ""}${venc ? " (vencido)" : x.fecha_inicio <= hoyKey && (!x.fecha_fin || x.fecha_fin >= hoyKey) ? " (en vigor)" : ""} `); if (venc) s.style.color = "var(--red)"; li.append(s);
        if (ed){ const eb = el("button","btn small","Editar"); eb.type = "button"; eb.addEventListener("click", () => { sel = x; cargarSel(); a.focus(); }); const xb = el("button","btn small","Eliminar"); xb.type = "button";
          xb.addEventListener("click", async () => { if (!confirm("¿Eliminar este contrato?")) return; const r = await sch().from("ett_periodos").delete().eq("id", x.id); if (r.error){ toast("No se ha podido eliminar"); return; } toast("Contrato eliminado"); dlg.close(); recargar(); }); li.append(eb, " ", xb); }
        ul.append(li); } d.append(ul);
      if (ed){ const g = el("div","f2");
        const quitaBaja = async () => { if (I.fecha_baja.value && b.value && b.value > I.fecha_baja.value) await sch().from("personas").update({ fecha_baja:null, motivo_baja:null }).eq("id", p.id); };
        const up = el("button","btn small primary","Guardar cambios"); up.type = "button";
        up.addEventListener("click", async () => { if (!sel) return toast("No hay contrato que modificar: usa «Añadir contrato»"); if (!a.value){ a.focus(); return; } if (b.value && b.value < a.value) return toast("El fin no puede ser anterior al inicio");
          const r = await sch().from("ett_periodos").update({ fecha_inicio:a.value, fecha_fin:b.value || null }).eq("id", sel.id); if (r.error){ toast("No se ha podido guardar el contrato"); return; } await quitaBaja(); toast("Contrato actualizado"); dlg.close(); recargar(); });
        const ad = el("button","btn small", per.length ? "Añadir prórroga (contrato nuevo)" : "Añadir contrato"); ad.type = "button";
        ad.addEventListener("click", async () => { if (!a.value){ a.focus(); return; } if (b.value && b.value < a.value) return toast("El fin no puede ser anterior al inicio");
          if (sel && a.value === sel.fecha_inicio && !confirm("Las fechas de inicio coinciden con el contrato actual. ¿Añadir de todos modos un contrato nuevo? (para cambiar el actual usa «Guardar cambios»)")) return;
          const r = await sch().from("ett_periodos").insert({ persona_id:p.id, empresa_ett:p.empresa_ett, fecha_inicio:a.value, fecha_fin:b.value || null }); if (r.error){ toast("No se ha podido guardar el contrato"); return; } await quitaBaja(); toast("Contrato añadido"); dlg.close(); recargar(); });
        const da = el("div","f"); da.append(el("label",null,"Inicio"), a); const db = el("div","f"); db.append(el("label",null,"Fin"), b); g.append(da, db);
        const bs = el("div"); bs.style.cssText = "display:flex;gap:8px;flex-wrap:wrap"; if (per.length) bs.append(up); bs.append(ad); d.append(g, lab, bs); cargarSel(); }
      f.append(d);
    }
    f.append(tarjetaAusencias(p, ed, () => dlg.close()), tarjetaPermisos(p, ed, () => dlg.close()));
    const mv = await sch().from("movimientos").select("fecha,tipo,valor_anterior,valor_nuevo").eq("persona_id", p.id).order("fecha");
    if (mv.data && mv.data.length){ const det = el("details"); det.style.margin = "0 0 10px"; det.append(el("summary",null,`Historial (${mv.data.length})`)); const ul = el("ul"); for (const m of mv.data) ul.append(el("li",null,`${fec(m.fecha)} · ${m.tipo}${m.valor_anterior ? ": " + m.valor_anterior + " →" : ""}${m.valor_nuevo ? " " + m.valor_nuevo : ""}`)); det.append(ul); f.append(det); }
    const rt = verCostes() ? retribucion(p.codigo) : null; if (rt) f.append(tarjetaRetribucion(rt));   // datos de nómina: solo con el permiso «Costes de personal»
  }
  const err = el("span","err"); f.append(err);
  const acts = el("div","actions"); if (!nueva && verCostes()){ const bk = botonCostesPersona(p); bk.style.marginRight = "auto"; acts.append(bk); }
  const cn = el("button","btn", ed ? "Cancelar" : "Cerrar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); acts.append(cn);
  if (ed){ const ok = el("button","btn primary", nueva ? "Dar de alta" : "Guardar"); acts.append(ok); }
  f.append(acts);
  f.addEventListener("submit", async e => { e.preventDefault(); if (!ed) return;
    const val = {}; for (const k of Object.keys(I)) val[k] = (I[k].value || "").trim() || null; if (val.puesto_id){ const pu = D.puestos.find(x => String(x.id) === val.puesto_id); if (pu){ val.clasificacion = pu.clasificacion; val.departamento = pu.departamento; } } if (val.departamento === "__nuevo") val.departamento = null;
    const ett = val.tipo_vinculo === "ETT"; for (const d of f.querySelectorAll(".f")) d.classList.remove("miss");
    const marcar = (ks, txt) => { for (const k of ks){ for (const d of f.querySelectorAll(`[data-f="${k}"]`)){ d.classList.add("miss"); d.querySelector(".hint").textContent = txt; } } };
    // imprescindible para guardar: nombre, vínculo, código y, en ETT, la empresa
    const minimo = ["nombre","tipo_vinculo","codigo"].concat(ett ? ["empresa_ett"] : []).filter(k => !val[k]);
    if (minimo.length){ marcar(minimo, "Necesario para guardar"); err.textContent = "Para guardar hace falta al menos el nombre y el código" + (ett ? " y la empresa ETT." : "."); return; }
    // el resto puede quedar pendiente: se guarda igual y la ficha sale como incompleta
    const pend = ["clasificacion","departamento","tipo_contrato","fecha_alta"].filter(k => !val[k]);
    if (val.fecha_baja && !val.motivo_baja) val.motivo_baja = "Baja (pendiente motivo)";
    if (val.fecha_baja && val.fecha_alta && val.fecha_baja < val.fecha_alta){ err.textContent = "La baja no puede ser anterior al alta."; return; }
    const row = { nombre:val.nombre, tipo_vinculo:val.tipo_vinculo, empleador: ett ? val.empresa_ett : (val.empleador || "B10"), empresa_ett: ett ? val.empresa_ett : null, clasificacion:val.clasificacion, departamento:val.departamento,
      grupo_profesional:val.grupo_profesional, puesto_id: val.puesto_id ? +val.puesto_id : null, categoria:val.categoria, calendario:val.calendario || null, tipo_contrato:val.tipo_contrato, fecha_fin_contrato:val.fecha_fin_contrato, fecha_alta:val.fecha_alta, fecha_baja:val.fecha_baja, motivo_baja: val.fecha_baja ? val.motivo_baja : null, observaciones:val.observaciones };
    let r;
    if (!nueva && val.codigo !== p.codigo){
      if (!confirm(`¿Cambiar el código ${p.codigo} por ${val.codigo}? Se cambia también en las nóminas cargadas de esta persona.`)) return;
      const rc = await sch().rpc("cambiar_codigo", { p_id:p.id, p_nuevo:val.codigo });
      if (rc.error){ console.error(rc.error); err.textContent = rc.error.code === "23505" ? (rc.error.message || "Ya existe una persona con ese código.") : "No se ha podido cambiar el código: " + rc.error.message; return; } }
    if (nueva){ row.codigo = val.codigo; r = await sch().from("personas").insert(row).select("id").single();
      if (!r.error && ett && val.fecha_alta) await sch().from("ett_periodos").insert({ persona_id:r.data.id, empresa_ett:val.empresa_ett, fecha_inicio:val.fecha_alta, fecha_fin:finPrev.value || null }); }
    else {
      const cambiaPuesto = fCambio && (row.puesto_id || null) !== (p.puesto_id || null);
      if (cambiaPuesto && !fCambio.value){ err.textContent = "Pon desde qué día vale el cambio de puesto."; return; }
      // cambio de sección: preguntar si se recalculan los costes de los meses anteriores. Si se recalculan, el puesto nuevo
      // vale también para toda la historia (no se guarda el puesto anterior para los días de antes).
      let recalc = false;
      if ((p.clasificacion || null) !== (row.clasificacion || null)){ const ok = await cambioSeccion(p, row.clasificacion, fCambio && fCambio.value); if (!ok) return; recalc = ok === "recalc"; }
      if (cambiaPuesto){ if (recalc){ if (!(await borrarHistPuesto(p))) return; }
        else if (!(await historicoPuesto(p, fCambio.value))) return; }
      r = await sch().from("personas").update(row).eq("id", p.id); }
    if (r.error){ console.error(r.error); err.textContent = r.error.code === "23505" ? "Ya existe una persona con ese código." : "No se ha podido guardar: " + r.error.message; return; }
    const etq = { clasificacion:"sección", departamento:"departamento", tipo_contrato:"contrato", fecha_alta:"fecha de alta" };
    toast((nueva ? "Persona dada de alta" : "Ficha guardada") + (pend.length ? ". Pendiente: " + pend.map(k => etq[k]).join(", ") : "")); dlg.close(); recargar();
  });
  dlg.showModal();
}
// Al cambiar la sección de una ficha: recalcular todos los meses con la nueva o mantener los anteriores con la de antes
function cambioSeccion(p, nueva, desde){
  const L = (Array.isArray(p) ? p : [p]).filter(x => (x.clasificacion || null) !== (nueva || null)); if (!L.length) return Promise.resolve(true);
  return new Promise(res => {
    const D = R.data, hoy = (desde || hoyKey).slice(0,7) + "-01", cods = new Set(L.map(x => x.codigo));
    const meses0 = [...new Set((D.nomina || []).filter(n => cods.has(n.codigo)).map(n => n.periodo))].sort();
    const dlg = el("dialog"); dlg.style.cssText = "max-width:560px;width:96vw"; document.body.append(dlg);
    dlg.append(el("h2",null,"Cambio de sección"), el("p",null, L.length === 1 ? `${L[0].nombre}: de ${L[0].clasificacion || "sin sección"} a ${nueva || "sin sección"}.` : `${L.length} personas pasan a ${nueva || "sin sección"}: ${L.map(x => `${x.nombre} (ahora ${x.clasificacion || "sin sección"})`).join(", ")}.`),
      el("p","hint","La sección decide en qué asiento (640/642 MOD, MOI o MOE) y en qué sección del cuadre va su coste, y si se le aplican los ajustes de la M.O.D."),
      el("p","hint","⚠ Recalcular borra el histórico de secciones y, si en este cambio también cambia su puesto principal, el de todos sus puestos principales anteriores: los meses pasados se verán con la sección y el puesto nuevos."));
    const opts = [...new Set([...meses0, hoy])].sort(); const sm = el("select"); for (const k of opts) sm.append(new Option(mesLab(k), k)); sm.value = hoy;
    const f = el("div","fld"); f.append(el("span",null,"Si no se recalculan, la nueva sección vale a partir de"), sm); dlg.append(f);
    const acts = el("div","actions");
    const fin = v => { dlg.close(); dlg.remove(); res(v); };
    const b0 = el("button","btn","Cancelar"); b0.type = "button"; b0.addEventListener("click", () => fin(false));
    const b1 = el("button","btn","No, mantener los meses anteriores"); b1.type = "button";
    b1.addEventListener("click", async () => { const d = new Date(sm.value + "T00:00:00Z"); d.setUTCDate(0); const hasta = d.toISOString().slice(0,10);
      const q = await sch().from("persona_clasif_hist").insert(L.map(x => ({ persona_id:x.id, clasificacion:x.clasificacion || null, hasta, observaciones:`Antes del cambio a ${nueva || "sin sección"}` })));
      if (q.error){ console.error(q.error); toast("No se ha podido guardar el histórico de la sección"); return; } fin(true); });
    const b2 = el("button","btn primary","Sí, recalcular los meses anteriores"); b2.type = "button";
    b2.addEventListener("click", async () => { for (const x of L){ const q = await sch().from("persona_clasif_hist").delete().eq("persona_id", x.id);
      if (q.error){ console.error(q.error); toast("No se ha podido borrar el histórico de la sección"); return; } } fin("recalc"); });
    acts.append(b0, b1, b2); dlg.append(acts); dlg.addEventListener("cancel", e => { e.preventDefault(); fin(false); }); dlg.showModal();
  });
}
// Retribución de una persona de nómina: estimación anual con el último mes «limpio» y real del año
const TOPE_BASE = 5101.2;
function retribucion(codigo){
  const N = R.data.nomina.filter(n => n.codigo === codigo && n.base_cc > 0).sort((a,b) => a.periodo < b.periodo ? -1 : 1); if (!N.length) return null;
  const limpio = N.filter(n => n.bruto > 0 && !n.it_enfermedad && !n.indemnizacion && !n.vacaciones_finiquito);
  const ref = (limpio.length ? limpio : N)[(limpio.length ? limpio : N).length - 1];
  const tipoIrpf = ref.bruto ? ref.irpf / ref.bruto : 0;
  const a = { bruto: (ref.bruto + ref.prorrata_extra) * 12, base: ref.base_cc * 12, ssEmp: ref.ss_empresa * 12, ss: ref.ss_trabajador * 12 };
  a.coste = a.bruto + a.ssEmp; a.irpf = a.bruto * tipoIrpf; a.liq = a.bruto - a.ss - a.irpf;
  const anio = ref.periodo.slice(0,4), Y = R.data.nomina.filter(n => n.codigo === codigo && n.periodo.startsWith(anio));
  const real = { bruto: sum(Y, n => n.bruto + n.paga_extra), ssEmp: sum(Y, n => n.ss_empresa), ss: sum(Y, n => n.ss_trabajador), irpf: sum(Y, n => n.irpf + n.paga_extra_irpf),
    liq: sum(Y, n => n.liquido + n.paga_extra_liquido), otras: sum(Y, n => n.otras_deducciones), coste: sum(Y, n => n.coste_total),
    desde: Y.length ? Y[0].periodo : null, hasta: Y.length ? Y[Y.length-1].periodo : null };
  return { ref, a, real, tipoIrpf, tope: ref.base_cc >= TOPE_BASE - 0.5 && (ref.bruto + ref.prorrata_extra) > ref.base_cc + 1, limpio: !!limpio.length };
}
function tarjetaRetribucion(r){
  const c = el("div","card"); c.style.margin = "4px 0 12px";
  c.append(el("b",null,"Retribución"));
  const t = el("table","tbl"); const hr = el("tr"); for (const h of ["","Mensual (12 pagas)","Anual estimado",`Real ${mesLab(r.real.desde)} – ${mesLab(r.real.hasta)}`]) hr.append(el("th", h ? "n" : null, h)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"); const fila = (lab, a, real, b) => { const tr = el("tr", b ? "wk" : null); tr.append(el("td",null,lab), el("td","n",eur(a / 12) + " €"), el("td","n",eur(a) + " €"), el("td","n",real == null ? "" : eur(real) + " €")); tb.append(tr); };
  fila("Bruto", r.a.bruto, r.real.bruto);
  fila("+ Seguridad Social empresa", r.a.ssEmp, r.real.ssEmp);
  fila("Coste empresa", r.a.coste, r.real.coste, true);
  fila("– Seguridad Social trabajador", r.a.ss, r.real.ss);
  fila(`– IRPF (${(r.tipoIrpf*100).toLocaleString("es-ES",{maximumFractionDigits:1})} %)`, r.a.irpf, r.real.irpf);
  if (r.real.otras) fila("– Otras deducciones (embargos, anticipos…)", 0, r.real.otras);
  fila("Líquido", r.a.liq, r.real.liq, true);
  t.append(tb); c.append(t);
  c.append(el("p","hint",`Estimación con la nómina de ${mesLab(r.ref.periodo)}${r.limpio ? "" : " (con incidencias: IT, finiquito o indemnización)"}: bruto anual = 12 × (bruto de la nómina, que ya lleva la paga de Navidad prorrateada + prorrata de la paga de verano); coste = bruto + Seguridad Social de empresa; IRPF al tipo efectivo de ese mes.${r.tope ? ` Su base de cotización está en el tope (${eur(r.a.base)} € al año): cotiza por menos de lo que cobra.` : ""}${r.real.ssEmp < 0 ? " La Seguridad Social de empresa real sale negativa por los meses de IT: la empresa adelanta la prestación y la descuenta de sus cotizaciones (pago delegado)." : ""} «Real» suma lo pagado en el año, incluida la paga extra.`));
  return c;
}
function sigCodigoEtt(){ const n = R.data.personas.map(p => /^ETT(\d+)$/.exec(p.codigo)).filter(Boolean).map(m => +m[1]); return "ETT" + String((n.length ? Math.max(...n) : 0) + 1).padStart(3,"0"); }

// ---------- ETT ----------
function tabEtt(box){
  const M = meses(), D = R.data, emp = [...new Set([...D.fact.map(f => f.empresa_ett), ...D.act.map(a => a.empresa_ett)])].sort();
  box.append(el("p","hint","Coste de ETT tomado de la contabilidad (cuenta 640400001 «Personal Directo E.T.T», fichero de cierre cargado en Cierres), por mes y sin IVA. Las personas y días salen de los contratos de cada ficha de ETT."));
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl"); t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,"ETT"), el("th",null,"Dato")); for (const m of M) hr.append(el("th","n",mesLab(m))); hr.append(el("th","n","Total")); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody");
  for (const e of emp){
    const c = m => sum(D.fact.filter(f => f.empresa_ett === e && f.periodo === m), f => f.base_imponible), n = m => new Set(D.act.filter(a => a.empresa_ett === e && a.periodo === m).map(a => a.codigo)).size, d = m => sum(D.act.filter(a => a.empresa_ett === e && a.periodo === m), a => a.dias);
    const filas = [["Coste (sin IVA)", m => eur(c(m)), eur(sum(M, c))], ["Personas", m => String(n(m) || ""), ""], ["Días-persona", m => String(d(m) || ""), String(sum(M, d))], ["€ por día-persona", m => d(m) && c(m) ? Math.round(c(m) / d(m)) + " €" : "", sum(M,d) ? Math.round(sum(M,c) / sum(M,d)) + " €" : ""]];
    filas.forEach(([lab, fn, tot], i) => { const tr = el("tr", i === 0 ? "wk" : null); tr.append(el("td",null,i === 0 ? e : ""), el("td",null,lab));
      for (const m of M){ const td = el("td","n",fn(m)); if (i === 0 && !c(m) && n(m)) { td.textContent = "sin factura"; td.style.color = "var(--red)"; } if (i === 3 && d(m) && c(m) / d(m) > 150) td.style.color = "var(--red)"; tr.append(td); }
      tr.append(el("td","n",tot)); tb.append(tr); });
  }
  t.append(tb); tw.append(t); box.append(tw);
  // personas ETT por departamento y mes
  const deps = [...new Set(D.act.map(a => a.departamento))].sort();
  if (deps.length){ box.append(el("h3",null,"Personas de ETT por departamento"));
    const tw2 = el("div","tblwrap"); tw2.style.width = "fit-content"; tw2.style.maxWidth = "100%"; const t2 = el("table","tbl"); t2.style.width = "auto"; const h2 = el("tr"); h2.append(el("th",null,"Departamento")); for (const m of M) h2.append(el("th","n",mesLab(m))); t2.append(el("thead")); t2.tHead.append(h2); const b2 = el("tbody");
    for (const g of deps){ const tr = el("tr"); tr.append(el("td",null,g)); for (const m of M) tr.append(el("td","n",String(new Set(D.act.filter(a => a.departamento === g && a.periodo === m).map(a => a.codigo)).size || ""))); b2.append(tr); }
    t2.append(b2); tw2.append(t2); box.append(tw2); }
  box.append(el("p","hint","Un coste por día-persona muy alto (en rojo) indica que faltan personas o contratos de ETT en las fichas para ese mes. Para dar de alta a una persona de ETT: Formulario introducción de datos › Personas › Nueva persona › Vínculo ETT."));
}

// ---------- Imputación del coste por puesto de trabajo, ajustes por trabajador y cuadre para la provisión ----------
// Coste hora de cada trabajador = coste anual estimado (retribución con la nómina de referencia del año) / horas de convenio.
// Cada mes, por trabajador de nómina:
//   coste del mes (nómina con la prorrata de la paga de verano, con o sin indemnizaciones)
//   + ajuste de vacaciones = (días generados en el mes − días disfrutados) × horas/día × coste hora   (generados: N días al mes)
//   + ajuste de bolsa de horas = (horas a favor del trabajador − a favor de la empresa − compensadas) × coste hora
//   = coste imputado, que se reparte entre los puestos por las horas efectivamente trabajadas en cada uno.
// Los ajustes solo se aplican a la M.O.D (sección de la ficha); M.O.E, M.O.I y ETT se imputan por su coste del mes (ETT: factura).
// A final de año los ajustes de cada trabajador deben quedar a cero.
const PARAM_DEF = { diasVacAnio:34, diasVacMes:2.5, horasConvenio:1744 };
// Parámetros por año (rrhh.param_costes): cada año guarda los suyos, así cambiar los de un año nuevo no recalcula los anteriores.
// Un año sin guardar usa los del último año anterior guardado y los días de vacaciones de su calendario laboral (si existe).
// Sin la migración 59 se usan los de este navegador (como antes).
const lsParam = () => { try { return JSON.parse(localStorage.getItem("b10.costes.param") || "{}"); } catch(e){ return {}; } };
function paramCostes(anio){
  anio = +anio || R.anio; const D = R.data || {}, L = D.param || [], de = f => ({ diasVacAnio:+f.dias_vac_anio, diasVacMes:+f.dias_vac_mes, horasConvenio:+f.horas_convenio });
  if (!D.paramTabla){ const x = lsParam(), y = x.porAnio && x.porAnio[anio]; return { ...PARAM_DEF, ...(y || x), porAnio:undefined, anio, origen:"navegador" }; }
  const f = L.find(x => +x.anio === anio); if (f) return { ...de(f), anio, origen:"guardado" };
  const pr = L.filter(x => +x.anio < anio).sort((a, b) => b.anio - a.anio)[0], cal = ((D.cal && D.cal.cals) || []).find(c => +c.anio === anio);
  const P = { ...(pr ? de(pr) : PARAM_DEF), anio, origen:"heredado", de: pr ? +pr.anio : null, cal:false };
  if (cal && +cal.dias_defecto > 0){ P.diasVacAnio = +cal.dias_defecto; P.cal = true; }
  return P;
}
async function guardarParam(P){
  const D = R.data, fila = { anio:P.anio, dias_vac_anio:P.diasVacAnio, dias_vac_mes:P.diasVacMes, horas_convenio:P.horasConvenio, actualizado:new Date().toISOString() };
  if (!D.paramTabla){ const x = lsParam(); x.porAnio = x.porAnio || {}; x.porAnio[P.anio] = { diasVacAnio:P.diasVacAnio, diasVacMes:P.diasVacMes, horasConvenio:P.horasConvenio }; try { localStorage.setItem("b10.costes.param", JSON.stringify(x)); } catch(e){} render(); return; }
  const q = await sch().from("param_costes").upsert(fila, { onConflict:"anio" }); if (q.error){ console.error(q.error); toast("No se han podido guardar los parámetros"); return; }
  D.param = [...(D.param || []).filter(x => +x.anio !== P.anio), fila].sort((a, b) => a.anio - b.anio); toast(`Parámetros de ${P.anio} guardados`); render();
}
// coste anual estimado de una persona con la última nómina «limpia» hasta el final del año indicado
function costeAnualRef(codigo, anio){
  const N = R.data.nomina.filter(n => n.codigo === codigo && n.base_cc > 0 && n.periodo <= `${anio}-12`).sort((a,b) => a.periodo < b.periodo ? -1 : 1); if (!N.length) return null;
  const limpio = N.filter(n => n.bruto > 0 && !n.it_enfermedad && !n.indemnizacion && !n.vacaciones_finiquito), L = limpio.length ? limpio : N, ref = L[L.length - 1];
  return { coste: (ref.bruto + ref.prorrata_extra + ref.ss_empresa) * 12, ref:ref.periodo, n:ref, limpio:!!limpio.length };
}
const COMP = ["nom","ind","pro","ett","efin","vfin","cancVac","cancDias","ajVac","ajBolsa","ajDias","diasEf","imp","hEf","base","hPerm","hLibre","hBaja","cPerm","cLibre","cBaja","vacGen","vacDis","bolsaH"];
const vacioC = () => Object.fromEntries(COMP.map(k => [k, 0]));
function costesPuesto(M){
  const D = R.data, anio = +M[0].slice(0,4), PA = paramCostes(anio), filas = new Map(), chCache = new Map(), det = new Map();
  const leaf = (pk, p, cod) => { const key = pk.k + "|" + (p ? p.id : "c" + cod); let h = filas.get(key); if (!h){ h = { pk, p: p || { id:"c" + cod, nombre:`${cod} (sin ficha)`, tipo_vinculo:"" }, v:M.map(vacioC) }; filas.set(key, h); } return h; };
  const sinFicha = { k:"sinficha", id:null, clas:null, dep:"Sin ficha", pue:"Sin puesto", ab:"—" };
  const refCache = new Map(), refDe = cod => { if (!refCache.has(cod)) refCache.set(cod, costeAnualRef(cod, anio)); return refCache.get(cod); };
  const labCache = new Map(), labAnio = (y, cc) => { const k = y + "|" + cc; if (!labCache.has(k)) labCache.set(k, diasDe(`${y}-01-01`, `${y}-12-31`).filter(d => D.K.laborable(d, cc) && !D.K.cierre(d, cc)).length); return labCache.get(k); };
  const acumVac = new Map(), acumDias = new Map();   // provisión acumulada del año por persona (para cancelarla en el finiquito)
  const chDe = cod => { if (!chCache.has(cod)){ const r = costeAnualRef(cod, anio); chCache.set(cod, r && PA.horasConvenio ? r.coste / PA.horasConvenio : 0); } return chCache.get(cod); };
  M.forEach((m, i) => {
    const dias = diasDe(m, finMes(m)), per = new Map();
    const reg = cod => { let x = per.get(cod); if (!x){ x = vacioC(); per.set(cod, x); } return x; };
    for (const n of D.nomina) if (n.periodo === m){ const x = reg(n.codigo); x.nom += n.coste_empresa - n.indemnizacion - efinPrev(n); x.ind += indemn(n); x.pro += proM(n); x.efin += efinPrev(n);
      // vacaciones liquidadas en el finiquito, con su Seguridad Social de empresa (tipo del mes: SS empresa / base de contingencias comunes)
      const vf = +n.vacaciones_finiquito || 0, tss = n.base_cc > 0 ? Math.min(0.4, n.ss_empresa / n.base_cc) : 0; x.vfin += vf; x.vfinCE = (x.vfinCE || 0) + vf * (1 + tss); x.fin = x.fin || !!(vf || efin(n) || n.indemnizacion); }
    const ettC = repartoEtt(m); for (const [cod, v] of ettC) reg(cod).ett += v;
    const fac = sum(Object.values(ettMes(m)), x => x), asig = sum([...ettC.values()], x => x);
    if (Math.abs(fac - asig) > 0.5){ const h = leaf({ k:"ettsin", id:null, clas:null, dep:"ETT", pue:"Facturas sin personas en contrato", ab:"—" }, { id:"ettsin", nombre:"Facturas ETT sin personas en contrato ese mes", tipo_vinculo:"ETT" }); h.v[i].ett += fac - asig; h.v[i].imp += fac - asig; }
    for (const [cod, x] of per){
      const p = D.porCodigo.get(cod), costeMes = x.nom + x.ind + x.pro + x.ett;
      if (!p){ const h = leaf(sinFicha, null, cod); Object.assign(h.v[i], { nom:h.v[i].nom + x.nom, ind:h.v[i].ind + x.ind, pro:h.v[i].pro + x.pro, ett:h.v[i].ett + x.ett, imp:h.v[i].imp + costeMes }); continue; }
      const esNom = p.tipo_vinculo !== "ETT" && (x.nom || x.pro), ch = esNom ? chDe(cod) : 0;
      // días del mes: reparto por puesto, horas efectivas, ausencias
      const acc = new Map(); let enPl = 0, vacDis = 0, hPerm = 0, hLibre = 0, hBaja = 0, hd8 = 8, diasEf = 0; const vacDias = [], codC = calDe(p);
      for (const d of dias){ const r = diaPersona(p, d); if (r.st.e === "fuera") continue; enPl++; if (!r.lab) continue; hd8 = r.hd || 8; if (!D.K.cierre(d, codC) && r.st.e !== "it" && r.st.e !== "otras") diasEf++;
        if (r.st.e === "vac"){ vacDis++; vacDias.push(d); }
        else if (r.st.e === "libre") hLibre += r.hd - r.hEf;
        else if (r.st.e === "perm") hPerm += Math.max(0, r.hd - (r.st.pm && r.st.pm.por_horas ? r.hd - (+r.st.pm.horas || 0) : 0));
        else if (r.st.e === "it" || r.st.e === "otras") hBaja += r.hd;
        for (const { pk, w } of r.rep){ let o = acc.get(pk.k); if (!o){ o = { pk, base:0, hEf:0 }; acc.set(pk.k, o); } o.base += r.hd * w; o.hEf += r.hEf * w; } }
      const bolsaH = (D.hc || []).filter(h => h.persona_id === p.id && h.fecha.slice(0,7) === m.slice(0,7)).reduce((t, h) => t + signoHC(h), 0);
      // días generados: quien está de alta desde el inicio del año genera sus días del año / 12 (34 / 12 = 2,83); quien entra durante el año, N al mes
      const aj = esNom && clasEn(p, m) === "M.O.D";   // los ajustes de vacaciones y bolsa solo se aplican a la M.O.D
      const todoAnio = !p.fecha_alta || p.fecha_alta <= `${anio}-01-01`;
      const vacGen = aj ? (todoAnio ? PA.diasVacAnio / 12 : PA.diasVacMes) * enPl / dias.length : 0;
      const ajVacMes = aj ? (vacGen - vacDis) * hd8 * ch : 0, ajBolsa = aj ? bolsaH * ch : 0;
      // finiquito (M.O.D): las vacaciones no disfrutadas se pagan en la nómina, así que se cancela la provisión acumulada; la diferencia queda como coste
      const fin = aj && x.fin, cancVac = fin ? -((acumVac.get(p.id) || 0) + ajVacMes) : 0, ajVac = ajVacMes + cancVac;
      acumVac.set(p.id, fin ? 0 : (acumVac.get(p.id) || 0) + ajVac);
      // días efectivos: el coste anual estimado se reparte por los días laborables del calendario (sin festivos ni cierre: 245 en 2026);
      // el ajuste es la diferencia con el coste contabilizado del mes (nómina + prorrata, sin indemnizaciones). Suma cero en el año.
      const refA = aj ? refDe(cod) : null, totLab = aj ? labAnio(anio, codC) : 0;
      // el coste contabilizado no incluye las vacaciones liquidadas en el finiquito (se compensan con la provisión de vacaciones)
      const ajDiasMes = refA && totLab ? refA.coste / totLab * diasEf - (x.nom + x.pro - (x.vfinCE || 0)) : 0;
      const cancDias = fin ? -((acumDias.get(p.id) || 0) + ajDiasMes) : 0, ajDias = ajDiasMes + cancDias;
      acumDias.set(p.id, fin ? 0 : (acumDias.get(p.id) || 0) + ajDias);
      // reparto entre puestos: por horas efectivas; si no trabajó, por jornada en plantilla; si no, al puesto principal
      const L = [...acc.values()], tEf = sum(L, o => o.hEf), tBase = sum(L, o => o.base);
      // bajas: coste real de empresa del mes (fichero de costes, sin indemnizaciones) en proporción a las horas de baja sobre la jornada del mes
      const costeReal = x.nom + x.pro + x.ett, cBaja = tBase ? costeReal * Math.min(1, hBaja / tBase) : 0;
      const c = { ...x, ajVac, ajBolsa, ajDias, cancVac, cancDias, ajVacMes, ajDiasMes, diasEf: aj ? diasEf : 0, imp: costeMes + ajVac + ajBolsa + ajDias, hPerm, hLibre, hBaja, cPerm:hPerm * ch, cLibre:hLibre * ch, cBaja, vacGen, vacDis: aj ? vacDis : 0, bolsaH: aj ? bolsaH : 0 };
      const partes = tEf > 0 ? L.map(o => [o, o.hEf / tEf]) : tBase > 0 ? L.map(o => [o, o.base / tBase]) : [[{ pk:pkPrincipal(p), base:0, hEf:0 }, 1]];
      for (const [o, f] of partes){ const v = leaf(o.pk, p).v[i]; for (const k of COMP) if (k !== "hEf" && k !== "base") v[k] += (c[k] || 0) * f; v.hEf += o.hEf; v.base += o.base; }
      det.set(`${p.id}|${m}`, { p, cod, m, x, c, ch, ref: esNom ? costeAnualRef(cod, anio) : null, aj, esNom, todoAnio, rate: todoAnio ? PA.diasVacAnio / 12 : PA.diasVacMes, enPl, nDias:dias.length, hd:hd8, vacDias,
        bolsa:(D.hc || []).filter(h => h.persona_id === p.id && h.fecha.slice(0,7) === m.slice(0,7)), criterio: tEf > 0 ? "horas efectivas" : tBase > 0 ? "jornada en plantilla (no trabajó ese mes)" : "puesto principal (sin días laborables en plantilla)",
        partes: partes.map(([o, f]) => ({ pk:o.pk, hEf:o.hEf, base:o.base, f })), PA:{ ...PA }, tBase, costeReal, totLab, refA });
    }
  });
  return Object.assign([...filas.values()], { det });
}
// Detalle del cálculo de una persona en un mes (y su parte en un puesto)
function detalleCalculo(d, pkFoco){
  let dlg = document.getElementById("dlgCalc"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgCalc"; dlg.style.cssText = "max-width:760px;width:96vw;max-height:92vh;overflow:auto"; document.body.append(dlg);
  const { p, x, c, ch } = d, e2 = v => eur2(v) + " €", h2 = v => num1(Math.round(v * 100) / 100);
  dlg.append(el("h2",null,`${p.nombre} · ${mesLab(d.m)}`), el("p","sub",`${p.codigo} · ${p.tipo_vinculo}${clasEn(p, d.m) ? " · " + clasEn(p, d.m) : ""} · cómo se calcula cada importe`));
  const t = el("table","tbl"); const tb = el("tbody"); t.append(tb); dlg.append(t);
  const tit = s => { const tr = el("tr"); const td = el("td",null,s); td.colSpan = 2; td.style.cssText = "font-weight:700;padding-top:12px;border-bottom:1px solid var(--line-strong)"; tr.append(td); tb.append(tr); };
  const fila = (lab, v, o) => { o = o || {}; const tr = el("tr", o.b ? "wk" : null); const td = el("td",null,lab); if (o.sub) td.style.paddingLeft = "22px"; if (o.nota){ td.append(el("br"), el("small",null,o.nota)); } tr.append(td, el("td","n", v)); tb.append(tr); };
  if (d.esNom && d.ref){ const n = d.ref.n; tit("1 · Coste hora");
    fila(`Nómina de referencia: ${mesLab(d.ref.ref)}${d.ref.limpio ? "" : " (con incidencias: no hay ninguna limpia)"}`, "", { nota:"La última del año sin IT, finiquito ni indemnización" });
    fila("Bruto + prorrata paga de verano + Seguridad Social empresa", e2(n.bruto + n.prorrata_extra + n.ss_empresa), { sub:true, nota:`${eur2(n.bruto)} + ${eur2(n.prorrata_extra)} + ${eur2(n.ss_empresa)}` });
    fila("Coste anual estimado (× 12)", e2(d.ref.coste), { sub:true });
    fila(`Coste hora = coste anual / ${eur(d.PA.horasConvenio)} h de convenio`, e2(ch) + "/h", { b:true }); }
  tit("2 · Coste del mes");
  if (x.nom) fila(`Coste de empresa de la nómina (sin indemnizaciones${x.efin ? " ni la paga de verano cobrada en el finiquito" : ""})`, e2(x.nom), { sub:true, nota: x.vfin ? `Incluye la liquidación de vacaciones del finiquito: ${eur2(x.vfin)} € (${eur2(x.vfinCE || x.vfin)} € con su Seguridad Social)` : null });
  if (x.efin) fila("Pro memoria: paga de verano cobrada en el finiquito (no se suma)", e2(x.efin), { sub:true, nota:"Se ha ido dotando mes a mes con la prorrata; este mes se imputa, como siempre, la prorrata devengada en el mes" });
  if (x.ind) fila("+ Indemnizaciones", e2(x.ind), { sub:true });
  if (x.pro) fila("+ Prorrata de la paga extra de verano", e2(x.pro), { sub:true });
  if (x.ett) fila("Factura ETT repartida por días de contrato (estimado)", e2(x.ett), { sub:true });
  fila("= Coste del mes", e2(x.nom + x.ind + x.pro + x.ett), { b:true });
  tit("3 · Ajuste de vacaciones");
  if (!d.aj) fila(d.esNom ? "No se aplica: los ajustes solo son para la M.O.D" : "No se aplica (ETT)", "");
  else { fila(`Días generados = ${h2(d.rate)} días/mes${d.todoAnio ? ` (${h2(d.PA.diasVacAnio)} / 12, de alta todo el año)` : " (alta durante el año)"} × ${d.enPl} / ${d.nDias} días de alta del mes`, h2(c.vacGen), { sub:true });
    fila("Días disfrutados (laborables de vacaciones, incluido el cierre)", h2(c.vacDis), { sub:true, nota: d.vacDias.length ? d.vacDias.map(k => fec(k).slice(0,5)).join(", ") : "ninguno" });
    fila(`Ajuste del mes = (${h2(c.vacGen)} − ${h2(c.vacDis)}) días × ${h2(d.hd)} h × ${eur2(ch)} €/h`, e2(c.ajVacMes), { b:!c.cancVac, sub:!!c.cancVac });
    if (c.cancVac){ fila("Finiquito: se cancela la provisión de vacaciones acumulada en el año", e2(c.cancVac), { sub:true, nota:"Las vacaciones no disfrutadas se pagan en la nómina del finiquito: así no se cuentan dos veces" }); fila("Ajuste", e2(c.ajVac), { b:true }); } }
  tit("4 · Ajuste de bolsa de horas");
  if (!d.aj) fila(d.esNom ? "No se aplica: los ajustes solo son para la M.O.D" : "No se aplica (ETT)", "");
  else { for (const h of d.bolsa) fila(`${fec(h.fecha)} · ${h.tipo}${h.observaciones ? " · " + h.observaciones : ""}`, (signoHC(h) > 0 ? "+" : "") + h2(signoHC(h)) + " h", { sub:true });
    if (!d.bolsa.length) fila("Sin apuntes de bolsa este mes", "0 h", { sub:true });
    fila(`Ajuste = ${h2(c.bolsaH)} h × ${eur2(ch)} €/h`, e2(c.ajBolsa), { b:true }); }
  tit("5 · Ajuste por días efectivos de trabajo");
  if (!d.aj) fila(d.esNom ? "No se aplica: los ajustes solo son para la M.O.D" : "No se aplica (ETT)", "");
  else if (!d.refA || !d.totLab) fila("Sin coste anual estimado o sin calendario laboral del año", "");
  else { fila(`Coste que corresponde al mes = coste anual estimado ${eur2(d.refA.coste)} / ${d.totLab} días laborables del año × ${c.diasEf} días laborables del mes`, e2(d.refA.coste / d.totLab * c.diasEf), { sub:true, nota:"Días laborables del calendario sin festivos ni cierre de empresa, mientras está de alta y sin contar los días de baja (IT u otras)" });
    fila(`− Coste contabilizado del mes (nómina + prorrata paga de verano, sin indemnizaciones${x.vfin ? " ni vacaciones del finiquito" : ""})`, e2(x.nom + x.pro - (x.vfinCE || 0)), { sub:true });
    if (c.cancDias){ fila("= Ajuste del mes", e2(c.ajDiasMes), { sub:true }); fila("Finiquito: se cancela la provisión por días efectivos acumulada en el año", e2(c.cancDias), { sub:true }); }
    fila("Ajuste", e2(c.ajDias), { b:true }); }
  tit("6 · Coste imputado");
  fila("Coste del mes + ajustes de vacaciones, bolsa y días efectivos", e2(c.imp), { b:true, nota:`${eur2(x.nom + x.ind + x.pro + x.ett)} ${c.ajVac < 0 ? "−" : "+"} ${eur2(Math.abs(c.ajVac))} ${c.ajBolsa < 0 ? "−" : "+"} ${eur2(Math.abs(c.ajBolsa))} ${c.ajDias < 0 ? "−" : "+"} ${eur2(Math.abs(c.ajDias || 0))}` });
  tit(`7 · Reparto entre puestos (por ${d.criterio})`);
  const t2 = el("table","tbl"); const hr = el("tr"); for (const h of ["Puesto","Horas efectivas","Jornada en plantilla (h)","%","Coste imputado"]) hr.append(el("th", h === "Puesto" ? null : "n", h)); t2.append(el("thead")); t2.tHead.append(hr); const tb2 = el("tbody");
  for (const q of d.partes){ const tr = el("tr"); if (pkFoco && q.pk.k === pkFoco.k) tr.style.background = "var(--pend-soft)";
    tr.append(el("td",null,`${q.pk.dep || "—"} › ${q.pk.pue || "sin puesto"}`), el("td","n",h2(q.hEf)), el("td","n",h2(q.base)), el("td","n",pctf(q.f)), el("td","n",e2(c.imp * q.f))); tb2.append(tr); }
  t2.append(tb2); dlg.append(t2);
  if (c.hPerm || c.hLibre || c.hBaja){ dlg.append(el("h4",null,"Horas no trabajadas (informativo, incluido en el coste imputado)")); const ul = el("ul");
    if (c.hPerm) ul.append(el("li",null,`Permisos retribuidos: ${h2(c.hPerm)} h × ${eur2(ch)} = ${e2(c.cPerm)}`)); if (c.hLibre) ul.append(el("li",null,`Libre disposición: ${h2(c.hLibre)} h × ${eur2(ch)} = ${e2(c.cLibre)}`)); if (c.hBaja) ul.append(el("li",null,`Bajas: coste real de empresa del mes ${eur2(d.costeReal)} × ${h2(c.hBaja)} h de baja / ${h2(d.tBase)} h de jornada del mes = ${e2(c.cBaja)} (lo que cuesta de verdad a la empresa según el fichero de costes)`)); dlg.append(ul); }
  const acts = el("div","actions"); const fb = el("button","btn","Abrir ficha"); fb.type = "button"; fb.addEventListener("click", () => { dlg.close(); const q = R.data.personas.find(z => z.id === p.id); if (q) ficha(q); });
  const cl = el("button","btn primary","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(fb, cl); dlg.append(acts);
  dlg.showModal();
}
// Lista de las personas que forman un importe agregado (al pulsar en un importe de un grupo)
function detalleGrupo(titulo, items, M){
  let dlg = document.getElementById("dlgCalcG"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgCalcG"; dlg.style.cssText = "max-width:640px;width:96vw;max-height:92vh;overflow:auto"; document.body.append(dlg);
  dlg.append(el("h2",null,titulo), el("p","sub","Pulsa una persona para ver cómo se ha calculado su importe."));
  const t = el("table","tbl"); const tb = el("tbody"); t.append(tb); let tot = 0;
  for (const it of items.filter(z => Math.abs(z.v) > 0.004).sort((a, b) => b.v - a.v)){ tot += it.v; const tr = el("tr"); tr.append(el("td",null,it.lab), el("td","n", it.fmt(it.v)));
    if (it.det){ tr.style.cursor = "pointer"; tr.addEventListener("click", () => detalleCalculo(it.det, it.pk)); }
    else if (it.asi){ tr.style.cursor = "pointer"; tr.title = "Ver cómo se ha calculado"; tr.addEventListener("click", () => detalleAsiento(titulo.split(" · ").slice(0, 2).join(" · "), it.asi.n, it.asi.tipo)); } tb.append(tr); }
  const tr = el("tr","wk"); tr.append(el("td",null,"Total"), el("td","n", items.length ? items[0].fmt(tot) : "")); tb.append(tr);
  dlg.append(t); const acts = el("div","actions"); const cl = el("button","btn primary","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(cl); dlg.append(acts);
  dlg.showModal();
}
const agC = (Hn, idx) => { const a = vacioC(); for (const h of Hn) for (const i of idx) for (const k of COMP) a[k] += h.v[i][k]; return a; };
const DATOS_IMP = [["imp","Coste imputado"],["coste","Coste de nómina y ETT (sin ajustes)"],["ajVac","Ajuste vacaciones"],["ajBolsa","Ajuste bolsa de horas"],["ajDias","Ajuste días efectivos"],["hora","Coste imputado por hora efectiva"],["hEf","Horas efectivas"],["noTrab","Coste horas no trabajadas (permisos, libre disp., bajas)"]];
function valDato(a, k){ return k === "coste" ? a.nom + a.ind + a.pro + a.ett : k === "hora" ? (a.hEf ? a.imp / a.hEf : null) : k === "noTrab" ? a.cPerm + a.cLibre + a.cBaja : a[k]; }
// parámetros del coste: en la misma caja que el selector de indemnizaciones (la última de arriba), para ocupar menos altura
function ctrlParam(box){
  const PA = paramCostes(R.anio), c0 = box.lastChild && box.lastChild.classList && box.lastChild.classList.contains("ctrl") ? box.lastChild : null, c = c0 || el("div","ctrl");
  if (c0){ const h = c0.querySelector(":scope > .hint"); if (h) h.remove(); }
  const ed = puedeCostes();
  const n = (k, st) => { const i = el("input"); i.type = "number"; i.step = st; i.min = "0"; i.value = String(PA[k]); i.style.width = "72px"; i.disabled = !ed;
    if (PA.origen === "heredado") i.style.fontStyle = "italic";
    i.addEventListener("change", () => { const v = +i.value; if (v > 0) guardarParam({ ...PA, [k]:v }); else i.value = String(PA[k]); }); return i; };
  const org = PA.origen === "guardado" ? `guardados para ${PA.anio}` : PA.origen === "heredado" ? `sin guardar para ${PA.anio}: se usan ${PA.de ? `los de ${PA.de}` : "los valores por defecto"}${PA.cal ? ` y los días de vacaciones del calendario laboral ${PA.anio}` : ""}. Al cambiar uno se guardan los tres para ${PA.anio}` : "guardados solo en este navegador (falta la migración 59)";
  const ayuda = `Parámetros de ${PA.anio} (${org}). Cada año tiene los suyos: cambiarlos solo recalcula ${PA.anio}. Vacaciones generadas: de alta desde el inicio del año, ${num1(Math.round(PA.diasVacAnio / 12 * 100) / 100)} días al mes (${num1(PA.diasVacAnio)} / 12, el ajuste cierra a cero en diciembre si se disfrutan todos); altas durante el año, ${num1(PA.diasVacMes)} días al mes. Proporcional a los días de alta del mes. Coste hora = coste anual estimado / ${eur(PA.horasConvenio)} h. La paga extra de junio se reparte mes a mes (prorrata de la nómina), igual que la de Navidad.`;
  for (const [lab, k, st] of [[`Vacaciones/año ${PA.anio}`,"diasVacAnio","0.5"],["Vacaciones/mes altas","diasVacMes","0.01"],["Horas convenio","horasConvenio","1"]]){ const f = flCtrl(lab, n(k, st)); f.title = ayuda; c.append(f); }
  if (PA.origen !== "guardado"){ const w = el("span","hint", PA.origen === "heredado" ? "⚠ sin guardar" : "⚠ solo este navegador"); w.style.color = "var(--red)"; w.style.alignSelf = "center"; w.title = ayuda; c.append(w);
    if (ed && PA.origen === "heredado"){ const b = el("button","btn small",`Guardar para ${PA.anio}`); b.type = "button"; b.title = `Guarda estos valores como parámetros de ${PA.anio}`; b.addEventListener("click", () => guardarParam(PA)); c.append(b); } }
  if (!c0) box.append(c);
}
function tabCostePuesto(box){
  ctrlIndem(box); ctrlParam(box);
  const M = meses(), F = R.fcp || (R.fcp = { dato:"imp", cerrados:null, nivel:2, vinculo:"" }); if (!DATOS_IMP.some(d => d[0] === F.dato)) F.dato = "imp";
  const c = el("div","ctrl"); const sd = el("select"); for (const [k, l] of DATOS_IMP) sd.append(new Option(l, k)); sd.value = F.dato; sd.addEventListener("change", () => { F.dato = sd.value; render(); });
  // meses a ver (el cálculo se hace siempre con el año entero: las provisiones se acumulan desde enero)
  if (M.length){ if (!M.includes(F.desde)) F.desde = M[0]; if (!M.includes(F.hasta)) F.hasta = M[M.length - 1]; if (F.desde > F.hasta) [F.desde, F.hasta] = [F.hasta, F.desde]; }
  const I = M.map((m, i) => i).filter(i => M[i] >= F.desde && M[i] <= F.hasta), filtrado = I.length !== M.length;
  const selMes = key => { const s = el("select"); s.style.width = "auto"; for (const m of M) s.append(new Option(mesLab(m), m)); s.value = F[key] || ""; s.addEventListener("change", () => { F[key] = s.value; render(); }); return s; };
  c.append(flCtrl("Desde", selMes("desde")), flCtrl("Hasta", selMes("hasta")));
  if (filtrado){ const bt = el("button","btn small","Todo el año"); bt.type = "button"; bt.style.alignSelf = "flex-end"; bt.addEventListener("click", () => { F.desde = M[0]; F.hasta = M[M.length - 1]; render(); }); c.append(bt); }
  c.append(flCtrl("Dato", sd), flCtrl("Vínculo", segCtrl(F, "vinculo", [["","Todos"],["Nómina","Nómina"],["ETT","ETT"]])));
  const H0 = costesPuesto(M), H1 = H0.filter(h => !F.vinculo || h.p.tipo_vinculo === F.vinculo);
  // trabajadores (varios a la vez; «Todos» marca o desmarca todos): en la caja de arriba, junto a los parámetros
  if (!Array.isArray(F.trab)) F.trab = [];
  // sección, departamento y puesto (mismo orden que «Desplegar hasta»), y después los trabajadores que caben en ellos
  const cb = box.lastChild && box.lastChild.classList && box.lastChild.classList.contains("ctrl") ? box.lastChild : box;
  const okPk = filtrosPuesto(cb, F, H1.map(h => h.pk), flCtrl, false, "cp", true);
  const pers = new Map(); for (const h of H1) if (okPk(h.pk) && !pers.has(String(h.p.id))) pers.set(String(h.p.id), h);
  const optT = [...pers.entries()].sort((a, b) => a[1].p.nombre.localeCompare(b[1].p.nombre, "es")).map(([v, h]) => ({ v, l:h.p.nombre + (h.p.tipo_vinculo === "ETT" ? " · ETT" : ""), sub:`${h.pk.clas || ""} ${h.pk.dep || ""} ${h.pk.pue || ""}` }));
  { const okT = new Set(optT.map(o => o.v)); if (!(F.trab.length === 1 && F.trab[0] === DD_NINGUNO)) F.trab = F.trab.filter(v => okT.has(v)); }
  const enT = h => okPk(h.pk) && (!F.trab.length || F.trab.includes(String(h.p.id)));
  { const w = ddMulti(ctx.ui, "cp-trab", "Trabajadores", optT, F.trab, n => { F.trab = n; render(); }, render); const bt = w.querySelector(".ddb"); bt.textContent = bt.textContent.replace(/^Trabajadores: /, "");
    cb.append(flCtrl("Trabajadores", w));
    if (F.trab.length || F.fs.length || F.fd.length || F.fpu.length){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.style.alignSelf = "flex-end"; q.addEventListener("click", () => { F.trab = []; F.fs = []; F.fd = []; F.fpu = []; render(); }); cb.append(q); } }
  const H = Object.assign(H1.filter(enT), { det:H0.det }), nodos = arbolHojas(H);
  if (!F.cerrados) F.cerrados = new Set(nodos.filter(n => n.nivel === 2).map(n => n.key));
  ctrlArbol(c, F, nodos); box.append(c);
  const fmt = v => v == null ? "" : F.dato === "hEf" ? (v ? fmtH(v) : "") : F.dato === "hora" ? eur2(v) : eur(v);
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl fija"); t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,"Sección › departamento › puesto › persona")); for (const i of I) hr.append(el("th","n",mesLab(M[i]))); hr.append(el("th","n", filtrado && I.length ? `Total ${mesLab(M[I[0]])}–${mesLab(M[I[I.length - 1]])}` : "Total"), el("th","n", F.dato === "hora" ? "" : "% s/total")); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"), todos = I, TT = valDato(agC(H, todos), F.dato);
  const datoLab = (DATOS_IMP.find(d => d[0] === F.dato) || ["",""])[1];
  const verImporte = (Hn, idx, lab) => { if (Hn.length === 1 && H.det.get(`${Hn[0].p.id}|${M[idx[0]]}`) && idx.length === 1) return detalleCalculo(H.det.get(`${Hn[0].p.id}|${M[idx[0]]}`), Hn[0].pk);
    const items = []; for (const h of Hn) for (const i of idx){ const v = valDato(agC([h], [i]), F.dato); if (v == null) continue; items.push({ lab: idx.length > 1 && Hn.length === 1 ? mesLab(M[i]) : `${h.p.nombre}${idx.length > 1 ? " · " + mesLab(M[i]) : ""} · ${h.pk.pue || "sin puesto"}`, v, fmt, det: H.det.get(`${h.p.id}|${M[i]}`), pk:h.pk }); }
    detalleGrupo(`${datoLab} · ${lab}`, items); };
  const fila = (n, txt, Hn) => { const tr = el("tr", !n || n.nivel === 0 ? "wk" : null); const td = el("td",null,txt); if (n){ celdaArbol(n, F, td); if (n.nivel === 1) td.style.fontWeight = "700"; if (n.nivel === 2) td.style.fontWeight = "500"; } tr.append(td);
    const cel = (v, idx, lab) => { const x = el("td","n", fmt(v)); if (v < -0.5) x.style.color = "var(--red)"; if (v != null && Math.abs(v) > 0.004 && F.dato !== "hora"){ x.style.cursor = "pointer"; x.title = "Ver cómo se ha calculado"; x.addEventListener("click", e => { e.stopPropagation(); verImporte(Hn, idx, lab); }); } return x; };
    I.forEach(i => tr.append(cel(valDato(agC(Hn, [i]), F.dato), [i], `${txt} · ${mesLab(M[i])}`)));
    const tt = valDato(agC(Hn, todos), F.dato); const tdT = cel(tt, todos, `${txt} · total`); tdT.style.fontWeight = "700"; tr.append(tdT, el("td","n", F.dato === "hora" || !TT ? "" : pctf(tt / TT)));
    if (n){ td.style.cursor = "pointer"; if (n.persona){ td.title = "Abrir la ficha"; td.addEventListener("click", () => { const p = R.data.personas.find(x => x.id === n.persona.id); if (p) ficha(p); }); } else { td.title = "Pulsa para agrupar o desplegar"; td.addEventListener("click", () => alternar(n, F)); } }
    tb.append(tr); };
  for (const n of nodos) if (visibleNodo(n, F)) fila(n, n.persona ? n.txt + (n.persona.tipo_vinculo === "ETT" ? " · ETT" : "") : n.txt, n.H);
  if (H.length) fila(null, "Total", H); else { const tr = el("tr"); const x = el("td","empty","No hay costes este año."); x.colSpan = I.length + 3; tr.append(x); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",`Coste imputado = coste del mes (nómina con la prorrata de la paga de verano${R.indem ? " e indemnizaciones" : ""}; ETT: factura repartida por días de contrato, estimado) + ajuste de vacaciones + ajuste de bolsa de horas + ajuste por días efectivos (coste anual estimado / días laborables del año × días laborables del mes − nómina del mes; solo M.O.D). Se reparte entre los puestos por las horas efectivamente trabajadas en cada uno cada día (si un mes no trabajó, por su jornada en plantilla). Pulsa un importe para ver cómo se ha calculado; pulsa el nombre para abrir la ficha o agrupar. En rojo, importes negativos (meses de vacaciones o de recuperación de horas). El cuadre con la nómina y la provisión por secciones está en «Cuadre y provisión».`));
}
// ---------- Cuadre: de la nómina al coste imputado, por secciones, y provisión acumulada ----------
// Cuadre: agrupar y desagrupar por conceptos. Un título pliega su apartado; una línea de total («= …») pliega las líneas que suma (las de encima).
function plegarConceptos(tb, box){
  if (!R.plegC) R.plegC = new Set();
  const filas = [...tb.rows], grupos = []; let tit = null, pend = [];
  for (const tr of filas){ const k = tr.dataset.k, lab = tr.cells[0].textContent.trim();
    if (k === "tit"){ tit = { id:"t:" + lab, tr, hijos:[] }; grupos.push(tit); pend = []; continue; }
    if (tit) tit.hijos.push(tr);
    if (k === "b"){ if (pend.length){ grupos.push({ id:"b:" + lab, tr, hijos:pend }); } pend = []; } else pend.push(tr); }
  const aplicar = () => { for (const tr of filas) tr.style.display = "";
    for (const g of grupos){ const c = R.plegC.has(g.id); g.chev.textContent = c ? "▸ " : "▾ "; if (c) for (const h of g.hijos) h.style.display = "none"; } };
  for (const g of grupos){ const td = g.tr.cells[0]; g.chev = el("span","chev"); td.prepend(g.chev); td.style.cursor = "pointer"; td.title = "Pulsa para agrupar o desagrupar";
    td.addEventListener("click", e => { e.stopPropagation(); R.plegC.has(g.id) ? R.plegC.delete(g.id) : R.plegC.add(g.id); aplicar(); }); }
  const cc = el("div"); cc.style.cssText = "display:flex;gap:8px;margin:0 0 8px";
  const b1 = el("button","btn small","Desagrupar todo"); b1.type = "button"; b1.addEventListener("click", () => { R.plegC.clear(); aplicar(); });
  const b2 = el("button","btn small","Solo totales"); b2.type = "button"; b2.title = "Agrupa las líneas de detalle bajo sus totales"; b2.addEventListener("click", () => { R.plegC.clear(); for (const g of grupos) if (g.id.startsWith("b:")) R.plegC.add(g.id); aplicar(); });
  const b3 = el("button","btn small","Solo apartados"); b3.type = "button"; b3.addEventListener("click", () => { R.plegC.clear(); for (const g of grupos) if (g.id.startsWith("t:")) R.plegC.add(g.id); aplicar(); });
  cc.append(b1, b2, b3); box.append(cc);
  aplicar();
}
// tabla con su propio desplazamiento: la fila de títulos queda fija al bajar
function fijarCabecera(tw){ tw.style.maxHeight = "calc(100vh - 150px)"; tw.style.overflow = "auto"; requestAnimationFrame(() => { for (const th of tw.querySelectorAll("thead th")){ th.style.position = "sticky"; th.style.top = "0"; th.style.zIndex = th.cellIndex === 0 ? "3" : "2"; } }); }
function tabCuadre(box){
  ctrlIndem(box); ctrlParam(box);
  const M = meses(), F = R.fcu || (R.fcu = { mes:null, vista:"seccion", col:"seccion" });
  if (!F.mes || !M.includes(F.mes)) F.mes = M[M.length - 1];
  const c = box.lastChild; const sm = el("select"); sm.style.width = "auto"; for (const m of M) sm.append(new Option(mesLab(m), m)); sm.value = F.mes; sm.addEventListener("change", () => { F.mes = sm.value; render(); });
  c.prepend(flCtrl("Mes", sm), flCtrl("Ver", segCtrl(F, "vista", [["seccion","Cuadre por secciones"],["trabajador","Ajustes por trabajador"]])));
  if (F.vista === "seccion") c.insertBefore(flCtrl("Columnas", segCtrl(F, "col", [["seccion","Sección"],["dep","Departamento"]])), c.children[2]);
  const H = costesPuesto(M), i0 = M.indexOf(F.mes), hasta = M.map((m, i) => i).filter(i => i <= i0);
  if (F.vista === "trabajador"){ cuadreTrabajador(box, H, M, i0, hasta); return; }
  const ords = ["M.O.E","M.O.I","M.O.D"];
  const colDe = h => F.col === "seccion" ? (ords.includes(h.pk.clas) ? h.pk.clas : h.pk.dep === "ETT" ? "ETT sin asignar" : "Sin sección") : `${ords.includes(h.pk.clas) ? h.pk.clas : "—"} › ${h.pk.dep || "Sin departamento"}`;
  const cols = [...new Set(H.map(colDe))].sort((a, b) => { const ia = ords.findIndex(o => a.startsWith(o)), ib = ords.findIndex(o => b.startsWith(o)); return ((ia + 9) % 9) - ((ib + 9) % 9) || a.localeCompare(b, "es"); });
  const Hc = cols.map(k => H.filter(h => colDe(h) === k));
  const mes = Hc.map(Hn => agC(Hn, [i0])), acu = Hc.map(Hn => agC(Hn, hasta)), mesT = agC(H, [i0]), acuT = agC(H, hasta);
  const tw = el("div","tblwrap"); fijarCabecera(tw); const t = el("table","tbl fija"); const hr = el("tr"); hr.append(el("th",null,`Cuadre de ${mesLab(F.mes)}`)); for (const k of cols) hr.append(el("th","n",k)); hr.append(el("th","n","Total")); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody");
  const linea = (lab, f, o) => { o = o || {}; const tr = el("tr", o.b ? "wk" : null); tr.dataset.k = o.b ? "b" : "sub"; const td = el("td",null,lab); if (o.sub) td.style.paddingLeft = "22px"; if (o.info) tr.style.color = "var(--ink-3)"; tr.append(td);
    const fm = v => v == null ? "" : o.h ? fmtH(v) : o.d ? num1(Math.round(v * 100) / 100) : o.e2 ? eur2(v) : eur(v);
    [...(o.acu ? acu : mes), o.acu ? acuT : mesT].forEach((a, j) => { const v = f(a); const x = el("td","n", fm(v)); if (v < -0.5 && !o.h) x.style.color = "var(--red)";
      if (v != null && Math.abs(v) > 0.004 && !o.e2){ x.style.cursor = "pointer"; x.title = "Ver de dónde sale"; x.addEventListener("click", () => {
        const Hn = j < cols.length ? Hc[j] : H, idx = o.acu ? hasta : [i0], items = [];
        for (const h of Hn) for (const i of idx){ const w = f(agC([h], [i])); if (w == null) continue; items.push({ lab:`${h.p.nombre}${idx.length > 1 ? " · " + mesLab(M[i]) : ""} · ${h.pk.pue || "sin puesto"}`, v:w, fmt:fm, det:H.det.get(`${h.p.id}|${M[i]}`), pk:h.pk }); }
        detalleGrupo(`${lab.replace(/^[+=] /, "")} · ${j < cols.length ? cols[j] : "Total"} · ${o.acu ? "acumulado a " : ""}${mesLab(F.mes)}`, items); }); }
      tr.append(x); }); tb.append(tr); };
  const titulo = s => { const tr = el("tr"); tr.dataset.k = "tit"; const td = el("td",null,s); td.colSpan = cols.length + 2; td.style.cssText = "font-weight:700;padding-top:12px;border-bottom:1px solid var(--line-strong)"; tr.append(td); tb.append(tr); };
  titulo("De la nómina al coste imputado");
  linea("Coste de empresa de las nóminas (sin indemnizaciones ni paga de verano de finiquitos)", a => a.nom, { sub:true });
  if (R.indem) linea("+ Indemnizaciones", a => a.ind, { sub:true });
  linea("+ Prorrata de la paga extra de verano", a => a.pro, { sub:true });
  linea("= Coste de las nóminas del mes", a => a.nom + a.ind + a.pro, { b:true });
  linea("+ Facturas ETT (base imponible)", a => a.ett, { sub:true });
  linea("= Coste de personal", a => a.nom + a.ind + a.pro + a.ett, { b:true });
  linea("+ Ajuste de vacaciones (generadas − disfrutadas, solo M.O.D)", a => a.ajVac, { sub:true });
  linea("+ Ajuste de bolsa de horas (horas a cuenta − recuperadas, solo M.O.D)", a => a.ajBolsa, { sub:true });
  linea("+ Ajuste por días efectivos de trabajo (solo M.O.D)", a => a.ajDias, { sub:true });
  linea("= Coste imputado", a => a.imp, { b:true });
  titulo("Provisión acumulada en el año (a final del mes) — debe quedar a cero en diciembre");
  linea("Provisión de vacaciones", a => a.ajVac, { sub:true, acu:true });
  linea("Provisión de bolsa de horas", a => a.ajBolsa, { sub:true, acu:true });
  linea("Provisión por días efectivos", a => a.ajDias, { sub:true, acu:true });
  linea("Total provisión a contabilizar", a => a.ajVac + a.ajBolsa + a.ajDias, { b:true, acu:true });
  titulo("Información del mes");
  linea("Horas efectivas", a => a.hEf, { info:true, h:true });
  linea("Coste imputado por hora efectiva", a => a.hEf ? a.imp / a.hEf : null, { info:true, e2:true });
  linea("Días de vacaciones generados", a => a.vacGen, { info:true, d:true });
  linea("Días de vacaciones disfrutados (incluye cierre)", a => a.vacDis, { info:true, d:true });
  linea("Horas de bolsa (+ a cuenta / − recuperadas)", a => a.bolsaH, { info:true, d:true });
  linea("Días laborables efectivos (M.O.D, suma de personas)", a => a.diasEf, { info:true, d:true });
  linea("Finiquitos: paga de verano cobrada (ya dotada mes a mes, no se suma)", a => a.efin, { info:true });
  linea("Finiquitos: vacaciones liquidadas (incluidas en la nómina)", a => a.vfin, { info:true });
  linea("Finiquitos: provisiones canceladas (incluidas en los ajustes, M.O.D)", a => a.cancVac + a.cancDias, { info:true });
  titulo("Coste de las horas no trabajadas (incluido en el coste imputado)");
  linea("Permisos retribuidos", a => a.cPerm, { sub:true });
  linea("Libre disposición", a => a.cLibre, { sub:true });
  linea("Bajas (IT y otras): coste real de empresa de esos días", a => a.cBaja, { sub:true });
  linea("Total horas no trabajadas", a => a.cPerm + a.cLibre + a.cBaja, { b:true });
  plegarConceptos(tb, box);
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",`Pulsa cualquier importe para ver las personas que lo forman y, en cada una, cómo se ha calculado. Cada importe va a la sección (o departamento) del puesto en el que el trabajador ha estado ese mes, en proporción a sus horas efectivas en cada puesto. Ajuste de vacaciones: (días generados en el mes − días disfrutados) × horas/día × coste hora; ajuste de bolsa: horas × coste hora. El coste de las horas no trabajadas es informativo: permisos y libre disposición, horas × coste hora; bajas, el coste real de empresa del mes (fichero de costes) en proporción a las horas de baja.`));
  asientoNomina(box, F.mes);
}
// Asiento contable de la nómina del mes, igual que en la hoja «RESUMEN DATOS» del Excel de costes:
// 640 bruto y 642 Seguridad Social empresa por clasificación (de la ficha); 465 líquido + anticipos y embargos; 476 cotizaciones del trabajador + SS empresa; 475 IRPF.
// Segundo asiento: prorrata de pagas extras por clasificación (640.x.101) contra 465.000.001.
// Líneas de los asientos propuestos de un mes: nómina (bruto, SS empresa, pendientes de pago, SS, IRPF) y prorrata de pagas extras.
// Cuentas como en el Excel de costes (640.100.001 MOD…). Devuelve { N, nomina:[…], prorrata:[…] }; cada línea { cta, lab, lado:"d"|"h", v, items }.
// Cálculo del importe de una persona en una cuenta del asiento de nómina (al pulsarla en el detalle de la cuenta)
const TXT_ASI = {
  bruto:"TOTAL BRUTO del fichero de imputación de costes", ss:"SEGURIDAD SOCIAL EMPRESA", ind:"líneas «Indemnización…»", efin:"concepto «Paga Extra Verano» de la nómina ordinaria (finiquito)",
  liq:"TOTAL LIQUIDO", irpf:"Tributación IRPF", sst:"cotizaciones a cargo del trabajador", pro:"PRORRATA PAGAS EXTRAS" };
function calcAsiento(n, tipo){
  const L = [], f = (lab, v, o) => L.push([lab, v, o || {}]), ind = +n.indemnizacion || 0, ef = efinPrev(n);
  if (tipo === "bruto"){ f("Bruto de la nómina", n.bruto, { nota:TXT_ASI.bruto });
    if (ef) f("− Paga de verano cobrada en el finiquito", -ef, { nota:"Ya se dotó mes a mes con la prorrata: va al Debe de la 465.000.001" });
    if (ind) f("− Indemnización", -ind, { nota:"Va a la 641.000.000" });
    f("= Sueldos y salarios (bruto)", n.bruto - ef - ind, { b:true }); }
  else if (tipo === "ind"){ f("Indemnización", ind, { nota:TXT_ASI.ind, b:true }); }
  else if (tipo === "efin"){ f("Paga de verano cobrada en el finiquito", ef, { nota:TXT_ASI.efin, b:true }); }
  else if (tipo === "ss"){ f("Seguridad Social a cargo de la empresa", n.ss_empresa, { nota:TXT_ASI.ss, b:true }); }
  else if (tipo === "liq"){ f("Líquido a percibir", n.liquido, { nota:TXT_ASI.liq }); f("+ Otras deducciones (anticipos, embargos…)", n.otras_deducciones, { nota:"Total deducciones − cuota del trabajador − IRPF" }); f("= Remuneraciones pendientes de pago", n.liquido + n.otras_deducciones, { b:true }); }
  else if (tipo === "segsoc"){ f("Cuota del trabajador", n.ss_trabajador, { nota:TXT_ASI.sst }); f("+ Cuota de la empresa", n.ss_empresa, { nota:TXT_ASI.ss }); f("= Seguridad Social acreedora", n.ss_trabajador + n.ss_empresa, { b:true }); }
  else if (tipo === "irpf"){ f("Retención de IRPF", n.irpf, { nota:TXT_ASI.irpf, b:true }); }
  else if (tipo === "pro"){ f("Prorrata de la paga de verano del mes", proM(n), { nota:TXT_ASI.pro, b:true }); }
  return L;
}
async function detalleAsiento(titulo, n, tipo){
  let dlg = document.getElementById("dlgCalcA"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgCalcA"; dlg.style.cssText = "max-width:720px;width:96vw;max-height:92vh;overflow:auto"; document.body.append(dlg);
  const D = R.data, p = D.porCodigo.get(n.codigo), e2 = v => eur2(v) + " €", clas = clasEn(p, n.periodo);
  dlg.append(el("h2",null,`${p ? p.nombre : n.codigo} · ${mesLab(n.periodo)}`), el("p","sub",`${titulo} · ${n.codigo}${clas ? " · " + clas : " · sin sección en la ficha"}`));
  const t = el("table","tbl"); const tb = el("tbody"); t.append(tb); dlg.append(t);
  const fila = (lab, v, o) => { o = o || {}; const tr = el("tr", o.b ? "wk" : null); const td = el("td",null,lab); if (o.nota){ td.append(el("br"), el("small",null,o.nota)); } const tv = el("td","n", v == null ? "" : e2(v)); if (v < -0.004) tv.style.color = "var(--red)"; tr.append(td, tv); tb.append(tr); };
  for (const [lab, v, o] of calcAsiento(n, tipo)) fila(lab, v, o);
  if (["bruto","ss","pro"].includes(tipo)) dlg.append(el("p","hint",`La cuenta (${clas === "M.O.D" ? "100 · MOD" : clas === "M.O.I" ? "200 · MOI" : clas === "M.O.E" ? "300 · MOE" : "sin clasificación"}) sale de la sección de la ficha en ${mesLab(n.periodo)}.`));
  // desglose por conceptos de la nómina (si el fichero del mes se subió desde la app)
  const cc = el("details"); cc.style.margin = "8px 0"; cc.append(el("summary",null,"Conceptos de la nómina del mes")); const cb = el("div"); cb.append(el("p","hint","Leyendo…")); cc.append(cb); dlg.append(cc);
  cc.addEventListener("toggle", async () => { if (!cc.open || cc.dataset.ok) return; cc.dataset.ok = "1";
    const q = await sch().from("nomina_conceptos").select("orden,cod_concepto,concepto,grupo,importe").eq("codigo", n.codigo).eq("periodo", n.periodo).eq("tipo_nomina", "ordinaria").order("orden");
    cb.textContent = "";
    if (q.error || !(q.data || []).length){ cb.append(el("p","hint","No hay desglose por conceptos de este mes: se guarda al subir el fichero de imputación de costes desde la app (vuelve a subirlo para tenerlo).")); return; }
    const t2 = el("table","tbl"); t2.style.width = "auto"; const b2 = el("tbody"); t2.append(b2); let g0 = null;
    for (const r of q.data){ if (r.grupo !== g0){ g0 = r.grupo; const tr = el("tr"); const td = el("td",null,{ devengo:"Devengos", deduccion:"Deducciones", total:"Totales", empresa:"Empresa" }[r.grupo] || r.grupo); td.colSpan = 2; td.style.cssText = "font-weight:700;padding-top:8px"; tr.append(td); b2.append(tr); }
      const tr = el("tr", r.grupo === "total" ? "wk" : null); tr.append(el("td",null,`${r.cod_concepto ? r.cod_concepto + " · " : ""}${r.concepto}`), el("td","n",eur2(+r.importe))); b2.append(tr); }
    cb.append(t2); });
  const acts = el("div","actions"); const cl = el("button","btn primary","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(cl); dlg.append(acts);
  dlg.showModal();
}
function lineasAsiento(m){
  const D = R.data, N = D.nomina.filter(n => n.periodo === m && (n.bruto || n.coste_empresa));
  const CL = [["M.O.D","100","MOD"],["M.O.I","200","MOI"],["M.O.E","300","MOE"]];
  const clas = n => { const p = D.porCodigo.get(n.codigo), c = clasEn(p, m); return CL.some(x => x[0] === c) ? c : "Sin clasificación"; };
  const nomP = n => { const p = D.porCodigo.get(n.codigo); return p ? p.nombre : n.codigo; };
  const r2 = v => Math.round(v * 100) / 100, e2 = v => eur2(v);
  const items = (L, f, tipo) => L.map(n => ({ lab:nomP(n), v:f(n), fmt:e2, asi: tipo ? { n, tipo } : null }));
  const grupo = (c, f, tipo) => { const L = N.filter(n => clas(n) === c); return { v:r2(sum(L, f)), items:items(L, f, tipo) }; };
  const F1 = [];
  // la paga de verano cobrada en un finiquito cancela entera la provisión (465.000.001): no es gasto del mes
  // las indemnizaciones van a la 641.000.000 (no a la 640)
  const brutoG = n => n.bruto - efinPrev(n) - (+n.indemnizacion || 0);
  for (const [c, k, ab] of CL){ const g = grupo(c, brutoG, "bruto"); F1.push({ cta:`640.${k}.001`, lab:`Sueldos y salarios ${ab} (bruto)`, lado:"d", ...g }); }
  { const g = grupo("Sin clasificación", brutoG, "bruto"); if (g.v) F1.push({ cta:"640", lab:"Sueldos y salarios sin clasificación en la ficha", lado:"d", ...g }); }
  { const L = N.filter(n => n.indemnizacion); F1.push({ cta:"641.000.000", lab:"Indemnizaciones", lado:"d", v:r2(sum(L, n => n.indemnizacion)), items:items(L, n => n.indemnizacion, "ind"), opcional:true }); }
  { const L = N.filter(n => efinPrev(n)); F1.push({ cta:"465.000.001", lab:"Paga de verano pagada en finiquitos: cancelación de la provisión", lado:"d", v:r2(sum(L, efinPrev)), items:items(L, efinPrev, "efin"), opcional:true }); }
  for (const [c, k, ab] of CL){ const g = grupo(c, n => n.ss_empresa, "ss"); F1.push({ cta:`642.${k}.001`, lab:`Seguridad Social a cargo de la empresa ${ab}`, lado:"d", ...g }); }
  { const g = grupo("Sin clasificación", n => n.ss_empresa, "ss"); if (g.v) F1.push({ cta:"642", lab:"Seguridad Social empresa sin clasificación en la ficha", lado:"d", ...g }); }
  F1.push({ cta:"465.000.000", lab:"Remuneraciones pendientes de pago (líquido + anticipos y embargos)", lado:"h", v:r2(sum(N, n => n.liquido + n.otras_deducciones)), items:items(N, n => n.liquido + n.otras_deducciones, "liq") });
  F1.push({ cta:"476.000.000", lab:"Organismos de la Seguridad Social acreedores (cuota trabajador + empresa)", lado:"h", v:r2(sum(N, n => n.ss_trabajador + n.ss_empresa)), items:items(N, n => n.ss_trabajador + n.ss_empresa, "segsoc") });
  F1.push({ cta:"475.000.000", lab:"Hacienda Pública acreedora por retenciones (IRPF)", lado:"h", v:r2(sum(N, n => n.irpf)), items:items(N, n => n.irpf, "irpf") });
  const F2 = [];
  for (const [c, k, ab] of CL){ const g = grupo(c, proM, "pro"); F2.push({ cta:`640.${k}.101`, lab:`Prorrata pagas extras ${ab}`, lado:"d", ...g }); }
  { const g = grupo("Sin clasificación", proM, "pro"); if (g.v) F2.push({ cta:"640", lab:"Prorrata pagas extras sin clasificación en la ficha", lado:"d", ...g }); }
  F2.push({ cta:"465.000.001", lab:"Prorrata pagas extras", lado:"h", v:r2(sum(N, proM)), items:items(N, proM, "pro") });
  return { N, nomina:F1, prorrata:F2, ind:sum(N, n => n.indemnizacion) };
}
function asientoNomina(box, m){
  const A = lineasAsiento(m); if (!A.N.length) return;
  const r2 = v => Math.round(v * 100) / 100, e2 = v => eur2(v);
  const pintar = (titulo, filas, nota) => {
    box.append(el("h3",null,titulo));
    const tw = el("div","tblwrap"); tw.style.maxWidth = "900px"; const t = el("table","tbl"); const hr = el("tr"); for (const h of ["Cuenta","Concepto","Debe","Haber"]) hr.append(el("th", h === "Debe" || h === "Haber" ? "n" : null, h)); t.append(el("thead")); t.tHead.append(hr);
    const tb = el("tbody"); let td0 = 0, th0 = 0;
    for (const f of filas){ if (f.opcional && !f.v) continue; const tr = el("tr"); tr.append(el("td",null,f.cta), el("td",null,f.lab));
      for (const lado of ["d","h"]){ const v = lado === f.lado ? f.v : null; const x = el("td","n", v == null ? "" : e2(v));
        if (v != null && f.items && Math.abs(v) > 0.004){ x.style.cursor = "pointer"; x.title = "Ver las personas"; x.addEventListener("click", () => detalleGrupo(`${f.cta} · ${f.lab} · ${mesLab(m)}`, f.items)); }
        tr.append(x); }
      if (f.lado === "d") td0 += f.v; else th0 += f.v; tb.append(tr); }
    const tr = el("tr","wk"); tr.append(el("td"), el("td",null,"Total"), el("td","n",e2(td0)), el("td","n",e2(th0))); tb.append(tr);
    const dif = r2(td0 - th0); const tr2 = el("tr"); tr2.append(el("td"), el("td",null,"Control (Debe − Haber)")); const xc = el("td","n", e2(dif)); xc.colSpan = 2; if (Math.abs(dif) > 0.004) xc.style.color = "var(--red)"; tr2.append(xc); tb.append(tr2);
    t.append(tb); tw.append(t); box.append(tw); if (nota) box.append(el("p","hint",nota)); };
  pintar(`Asiento de nómina ${mesLab(m)}`, A.nomina, `Igual que la hoja «RESUMEN DATOS» del Excel de costes. Clasificación según la ficha de cada persona. En la 640 va el bruto sin indemnizaciones (van a la 641.000.000${A.ind ? `: ${eur2(A.ind)} € este mes` : ""}), con las vacaciones de los finiquitos; la paga de verano cobrada en un finiquito va contra la provisión (Debe 465.000.001) y la prorrata del mes se dota como cualquier mes. Pulsa un importe para ver las personas.`);
  pintar(`Asiento de prorrata de pagas extras ${mesLab(m)}`, A.prorrata, null);
}

// ---------- Asientos contables propuestos: cuentas en filas, meses en columnas ----------
// Importes como en contabilidad (AX): Debe en positivo, Haber en negativo; cada asiento cuadra a cero en cada mes.
// Con permiso de Cierres se compara con lo contabilizado (finanzas.v_cierre_saldos, la carga vigente del fichero de cierre).
const ctaAX = c => c.replace(/\./g, "");
async function cargarContab(anio){
  if (R.contab && R.contab.anio === anio) return;
  R.contab = { anio, cargando:true, saldos:null, nombres:new Map(), error:null };
  try{
    const fz = sb.schema("finanzas");
    const pre = ["640","641","642","649","460","465","475","476"];
    const s = await fz.from("v_cierre_saldos").select("mes,cuenta,tipo,importe").eq("anio", anio).eq("tipo","E").or(pre.map(p => `cuenta.like.${p}*`).join(","));
    if (s.error) throw s.error;
    const c = await fz.from("cierre_cuentas").select("cuenta,nombre").eq("anio", anio).or(pre.map(p => `cuenta.like.${p}*`).join(","));
    R.contab.saldos = s.data || []; for (const x of (c.data || [])) if (x.nombre) R.contab.nombres.set(x.cuenta, x.nombre.trim());
  } catch(e){ console.warn("Sin contabilidad de Cierres", e); R.contab.error = e.message || "sin acceso"; }
  R.contab.cargando = false; render();
}
function tabAsientos(box){
  const M0 = meses(); if (!M0.length){ box.append(el("div","card empty","No hay nóminas de este año.")); return; }
  const F = R.fas || (R.fas = { ver:"prop", plg:new Set(), desde:null, hasta:null });
  if (!M0.includes(F.desde)) F.desde = M0[0]; if (!M0.includes(F.hasta)) F.hasta = M0[M0.length - 1]; if (F.desde > F.hasta) [F.desde, F.hasta] = [F.hasta, F.desde];
  const M = M0.filter(m => m >= F.desde && m <= F.hasta);
  const c = el("div","ctrl");
  const selMes = key => { const s = el("select"); s.style.width = "auto"; for (const m of M0) s.append(new Option(mesLab(m), m)); s.value = F[key]; s.addEventListener("change", () => { F[key] = s.value; render(); }); return s; };
  // año: siempre visible aquí (el selector general solo sale cuando hay más de un año cargado)
  if (R.data.anios.length <= 1){ const sa = el("select"); sa.style.width = "auto"; for (const y of (R.data.anios.length ? R.data.anios : [R.anio])) sa.append(new Option(String(y), String(y))); sa.value = String(R.anio);
    sa.addEventListener("change", () => { R.anio = +sa.value; render(); }); c.append(flCtrl("Año", sa)); }
  c.append(flCtrl("Desde", selMes("desde")), flCtrl("Hasta", selMes("hasta")));
  if (F.desde !== M0[0] || F.hasta !== M0[M0.length - 1]){ const b = el("button","btn small","Todo el año"); b.type = "button"; b.style.alignSelf = "flex-end"; b.addEventListener("click", () => { F.desde = M0[0]; F.hasta = M0[M0.length - 1]; render(); }); c.append(b); }
  c.append(flCtrl("Ver", segCtrl(F, "ver", [["prop","Propuesto"],["comp","Propuesto y contabilizado"]])));
  c.append(el("span","hint","Debe en positivo y Haber en negativo, como en la contabilidad. Pulsa un importe para ver las personas."));
  box.append(c);
  const comp = F.ver === "comp";
  if (comp){ cargarContab(R.anio); if (R.contab.cargando){ box.append(el("p","hint","Leyendo la contabilidad de Cierres…")); } else if (R.contab.error) box.append(el("p","hint",`No se puede leer la contabilidad de Cierres (${R.contab.error}): hace falta el permiso «Cierres» y tener cargado el fichero de cierre de ${R.anio}.`)); }
  const A = M.map(lineasAsiento);
  const real = (cta, i) => { if (!comp || !R.contab || !R.contab.saldos) return null; const mes = +M[i].slice(5,7); return sum(R.contab.saldos.filter(x => x.cuenta === cta && +x.mes === mes), x => +x.importe); };
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; fijarCabecera(tw); const t = el("table","tbl fija"); t.style.width = "auto"; const hr = el("tr");
  hr.append(el("th",null,"Cuenta")); for (const m of M) hr.append(el("th","n",mesLab(m))); hr.append(el("th","n", M.length === M0.length ? "Total" : `Total ${mesLab(F.desde)}–${mesLab(F.hasta)}`)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"), ncol = M.length + 2, e0 = v => Math.abs(v) < 0.005 ? "" : eur2(v);
  const titulo = s => { const tr = el("tr"); const td = el("td",null,s); td.colSpan = ncol; td.style.cssText = "font-weight:700;padding-top:12px;border-bottom:1px solid var(--line-strong)"; tr.append(td); tb.append(tr); };
  const usadas = new Set();
  for (const [k, tit] of [["nomina","Asiento de nómina"],["prorrata","Asiento de prorrata de pagas extras"]]){
    titulo(tit);
    // filas: una por cuenta (en el orden del asiento), con su importe firmado en cada mes
    const ctas = []; for (const L of A) for (const f of L[k]) if (!ctas.some(x => x.cta === f.cta && x.lado === f.lado)) ctas.push({ cta:f.cta, lab:f.lab, lado:f.lado });
    const tot = M.map(() => 0);
    for (const r of ctas){
      const vals = A.map(L => { const f = L[k].find(x => x.cta === r.cta && x.lado === r.lado); return f ? { v:(r.lado === "d" ? 1 : -1) * f.v, f } : { v:0 }; });
      if (vals.every(x => Math.abs(x.v) < 0.005)) continue;
      usadas.add(ctaAX(r.cta));
      const tr = el("tr"); const nombre = R.contab && R.contab.nombres.get(ctaAX(r.cta)); const td = el("td"); td.append(el("b",null,r.cta + " "), r.lab); if (nombre) td.append(el("small",null,` · ${nombre}`)); td.style.whiteSpace = "nowrap"; tr.append(td);
      vals.forEach((x, i) => { tot[i] += x.v; const tdv = el("td","n", e0(x.v)); if (x.v < 0) tdv.style.color = "var(--ink-2)";
        if (x.f && x.f.items && Math.abs(x.v) > 0.004){ tdv.style.cursor = "pointer"; tdv.title = "Ver las personas"; tdv.addEventListener("click", () => detalleGrupo(`${r.cta} · ${r.lab} · ${mesLab(M[i])}`, x.f.items)); }
        tr.append(tdv); });
      tr.append(el("td","n", e0(sum(vals, x => x.v)))); tb.append(tr);
      if (comp && R.contab && R.contab.saldos){
        const rv = M.map((m, i) => real(ctaAX(r.cta), i)); const trr = el("tr"); trr.style.color = "var(--ink-3)"; const t1 = el("td",null,"   contabilizado / diferencia"); t1.style.paddingLeft = "22px"; trr.append(t1);
        rv.forEach((v, i) => { const d = (v || 0) - vals[i].v; const x = el("td","n", `${e0(v || 0) || "0"}${Math.abs(d) > 0.5 ? ` (${d > 0 ? "+" : ""}${eur2(d)})` : ""}`); if (Math.abs(d) > 0.5) x.style.color = "var(--red)"; trr.append(x); });
        trr.append(el("td","n", e0(sum(rv, v => v || 0)))); tb.append(trr); }
    }
    const trc = el("tr","wk"); trc.append(el("td",null,"Control (Debe − Haber)")); for (const v of tot){ const x = el("td","n", Math.abs(v) < 0.005 ? "0,00" : eur2(v)); if (Math.abs(v) >= 0.005) x.style.color = "var(--red)"; trc.append(x); } trc.append(el("td")); tb.append(trc);
  }
  // cuentas de personal contabilizadas que no están en la propuesta (p. ej. indemnizaciones, anticipos)
  if (comp && R.contab && R.contab.saldos){
    const otras = [...new Set(R.contab.saldos.map(x => x.cuenta))].filter(c => !usadas.has(c)).sort();
    if (otras.length){ titulo("Otras cuentas de personal contabilizadas (no están en la propuesta)");
      for (const cta of otras){ const tr = el("tr"); tr.style.color = "var(--ink-3)"; const td = el("td"); td.append(el("b",null,cta + " "), R.contab.nombres.get(cta) || ""); tr.append(td);
        const rv = M.map((m, i) => real(cta, i)); for (const v of rv) tr.append(el("td","n", e0(v || 0))); tr.append(el("td","n", e0(sum(rv, v => v || 0)))); tb.append(tr); } }
  }
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint","Asientos propuestos con las nóminas cargadas: 640 bruto (sin indemnizaciones, que van a la 641.000.000) y 642 Seguridad Social de empresa por sección (de la ficha), 465.000.000 líquido + anticipos y embargos, 476.000.000 cuota del trabajador + empresa, 475.000.000 IRPF; prorrata de pagas extras 640.x.101 contra 465.000.001. En el mes de un finiquito, la paga de verano cobrada va entera contra la provisión (Debe 465.000.001) y la prorrata del mes se dota como siempre. «Propuesto y contabilizado» compara cada cuenta con los saldos del fichero de cierre (módulo Cierres), sin los puntos de la cuenta (640100001)."));
}
function cuadreTrabajador(box, H, M, i0, hasta){
  const por = new Map(); for (const h of H){ if (!h.p || String(h.p.id).startsWith("c") || h.p.id === "ettsin") continue; let x = por.get(h.p.id); if (!x){ x = { p:h.p, H:[] }; por.set(h.p.id, x); } x.H.push(h); }
  const anio = +M[0].slice(0,4), PA = paramCostes(anio);
  const L = [...por.values()].filter(x => x.p.tipo_vinculo !== "ETT" && clasEn(x.p, M[i0]) === "M.O.D").sort((a, b) => a.p.nombre.localeCompare(b.p.nombre, "es"));
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; fijarCabecera(tw); const t = el("table","tbl fija"); t.style.width = "auto"; const hr = el("tr");
  for (const h of ["Trabajador","Coste hora","Coste del mes","Ajuste vacaciones","Ajuste bolsa","Ajuste días efectivos","Coste imputado","Horas efectivas","Prov. vacaciones acumulada","Días vac. pendientes","Prov. bolsa acumulada","Horas bolsa pendientes","Prov. días efectivos acumulada"]) hr.append(el("th", h === "Trabajador" ? null : "n", h)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"), T = vacioC(), TA = vacioC();
  for (const x of L){ const a = agC(x.H, [i0]), b = agC(x.H, hasta); if (Math.abs(a.nom + a.pro + a.ind) < 0.5 && Math.abs(b.ajVac) < 0.5 && Math.abs(b.ajBolsa) < 0.5 && Math.abs(b.ajDias) < 0.5) continue; for (const k of COMP){ T[k] += a[k]; TA[k] += b[k]; }
    const r = costeAnualRef(x.p.codigo, anio), ch = r ? r.coste / PA.horasConvenio : null;
    const tr = el("tr"); const dm = H.det.get(`${x.p.id}|${M[i0]}`);
    const cel = (v, f, acu) => { const td = el("td","n", v == null ? "" : f ? f(v) : eur(v)); if (v < -0.5) td.style.color = "var(--red)";
      if (v != null && Math.abs(v) > 0.004){ td.style.cursor = "pointer"; td.title = "Ver cómo se ha calculado";
        td.addEventListener("click", () => { if (!acu && dm) return detalleCalculo(dm); const items = hasta.map(i => { const a2 = agC(x.H, [i]); return { lab:mesLab(M[i]), v: acu === "vac" ? a2.ajVac : acu === "bolsa" ? a2.ajBolsa : acu === "dias" ? a2.ajDias : acu === "dvac" ? a2.vacGen - a2.vacDis : acu === "hb" ? a2.bolsaH : 0, fmt: f || eur, det:H.det.get(`${x.p.id}|${M[i]}`) }; });
          detalleGrupo(`${x.p.nombre} · acumulado a ${mesLab(M[i0])}`, items); }); }
      return td; };
    const nd = v => num1(Math.round(v * 100) / 100);
    const tn = el("td",null,x.p.nombre); tn.style.cursor = "pointer"; tn.title = "Abrir la ficha"; tn.addEventListener("click", () => { const p = R.data.personas.find(q => q.id === x.p.id); if (p) ficha(p); });
    tr.append(tn, cel(ch, eur2), cel(a.nom + a.ind + a.pro), cel(a.ajVac), cel(a.ajBolsa), cel(a.ajDias), cel(a.imp), cel(a.hEf, fmtH), cel(b.ajVac, null, "vac"), cel(b.vacGen - b.vacDis, nd, "dvac"), cel(b.ajBolsa, null, "bolsa"), cel(b.bolsaH, nd, "hb"), cel(b.ajDias, null, "dias")); tb.append(tr); }
  const tr = el("tr","wk"); tr.append(el("td",null,`Total (${tb.childNodes.length})`), el("td"), el("td","n",eur(T.nom + T.ind + T.pro)), el("td","n",eur(T.ajVac)), el("td","n",eur(T.ajBolsa)), el("td","n",eur(T.ajDias)), el("td","n",eur(T.imp)), el("td","n",fmtH(T.hEf)), el("td","n",eur(TA.ajVac)), el("td","n",num1(Math.round((TA.vacGen - TA.vacDis) * 100) / 100)), el("td","n",eur(TA.ajBolsa)), el("td","n",num1(Math.round(TA.bolsaH * 100) / 100)), el("td","n",eur(TA.ajDias))); tb.append(tr);
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",`Personas de nómina de la M.O.D en ${mesLab(M[i0])} (los ajustes solo se aplican a la M.O.D). Pulsa un importe para ver cómo se ha calculado (en las columnas acumuladas, mes a mes); pulsa el nombre para abrir la ficha. Coste hora = coste anual estimado con su última nómina sin incidencias del año / ${eur(PA.horasConvenio)} h. Las columnas «acumulada» y «pendientes» suman de enero al mes elegido: a final de año deberían quedar a cero (o en los días y horas que pasan al año siguiente).`));
}

// ---------- Situación de la persona (activa, IT, excedencia, vacaciones, baja definitiva) ----------
const TIPOS_AUS = ["IT enfermedad común","IT accidente de trabajo","Excedencia","Vacaciones","Otra"];
const TIPOS_PERM = ["Libre disposición","Asuntos propios","Consulta médica","Matrimonio o pareja de hecho","Nacimiento o adopción","Enfermedad, hospitalización o fallecimiento de familiar","Traslado de domicilio","Deber inexcusable","Exámenes o formación","Lactancia","Representación sindical","Otro"];
// Estado de una persona un día: fuera (no está en plantilla), baja (IT, excedencia u otra ausencia), permiso (permiso o vacaciones) o trabaja
function estadoDia(p, dia){
  if (p.fecha_baja && p.fecha_baja < dia) return { e:"fuera" };
  if (!p.fecha_baja && p.motivo_baja) return { e:"fuera" };
  if (p.fecha_alta && p.fecha_alta > dia) return { e:"fuera" };
  const D = R.data, a = (D.ausPor.get(p.id) || []).find(x => x.fecha_inicio <= dia && (!x.fecha_fin || x.fecha_fin >= dia));
  if (a){ if (a.tipo === "Vacaciones") return { e:"vac", t:"Vacaciones" + (a.concepto && a.concepto !== "Libre elección" ? ` (${a.concepto.toLowerCase()})` : "") }; if (a.tipo === "Permiso") return { e:"perm", t:"Permiso" }; return { e: a.tipo.startsWith("IT") ? "it" : "otras", t:a.tipo }; }
  if (D.K.cierre(dia, calDe(p))) return { e:"vac", t:"Cierre de empresa", cierre:true };
  const pm = (D.permPor.get(p.id) || []).find(x => x.fecha_inicio <= dia && (x.fecha_fin || x.fecha_inicio) >= dia);
  if (pm) return { e: esLibre(pm.tipo) ? "libre" : "perm", t:(esLibre(pm.tipo) ? "Libre disposición" : "Permiso: " + pm.tipo) + (pm.horas ? ` (${String(+pm.horas).replace(".", ",")} h)` : ""), pm };
  return { e:"trabaja" };
}
const esLibre = t => t === "Libre disposición" || t === "Asuntos propios";
const CLAS_LAB = { "M.O.E":"M.O.E · mano de obra de estructura", "M.O.I":"M.O.I · mano de obra indirecta", "M.O.D":"M.O.D · mano de obra directa" };
function ultimoPeriodo(){ let u = null; for (const n of R.data.nomina) if (!u || n.periodo > u) u = n.periodo; return u; }
function situacion(p, dia){
  dia = dia || hoyKey;
  if (p.fecha_baja && p.fecha_baja < dia) return { t:"Baja definitiva", cls:"neutral" };
  if (!p.fecha_baja && p.motivo_baja) return { t:"Baja definitiva (falta la fecha)", cls:"neutral" };
  const a = R.data.aus.find(x => x.persona_id === p.id && x.fecha_inicio <= dia && (!x.fecha_fin || x.fecha_fin >= dia));
  if (a) return { t:a.tipo, cls: a.tipo.startsWith("IT") ? "bad" : "warn", a };
  if (R.data.K.cierre(dia, calDe(p))) return { t:"Cierre de empresa (vacaciones)", cls:"warn" };
  const pm = (R.data.perm || []).find(x => x.persona_id === p.id && x.fecha_inicio <= dia && (x.fecha_fin || x.fecha_inicio) >= dia);
  if (pm) return { t:(esLibre(pm.tipo) ? "Libre disposición" : "Permiso: " + pm.tipo) + (pm.horas ? ` (${String(+pm.horas).replace(".", ",")} h)` : ""), cls:"warn", pm };
  return { t:"Activa", cls:"ok" };
}
const diasMes = k => +finMes(k).slice(8,10);
const sigMes = k => { const y = +k.slice(0,4), m = +k.slice(5,7); return m === 12 ? `${y+1}-01-01` : `${y}-${String(m+1).padStart(2,"0")}-01`; };
// días de [ini, fin] (fin vacío = abierto) que caen en el mes k
function diasEnMes(ini, fin, k){ const a = k, b = finMes(k); const i = ini && ini > a ? ini : a, f = fin && fin < b ? fin : b; if (f < i) return 0; return Math.round((Date.parse(f) - Date.parse(i)) / 86400000) + 1; }

// ---------- Previsión del mes siguiente ----------
// Nómina: coste del último mes cargado (sin indemnizaciones) de cada persona, por la parte del mes que seguirá en la empresa
// (fecha de baja, fin de contrato temporal o excedencia). ETT: coste por día-persona del último mes con factura × días de contrato previstos.
function prevision(){
  const D = R.data, L = ultimoPeriodo(); if (!L) return null;
  const k = sigMes(L), dm = diasMes(k), fin = [], out = { k, nom:0, ext:0, pers:0, porClas:{}, persClas:{}, ett:0, ettN:0, ettDias:0, avisos:[] };
  for (const n of D.nomina.filter(x => x.periodo === L && (x.bruto || x.coste_empresa))){
    const p = D.porCodigo.get(n.codigo); if (!p) continue;
    const hasta = [p.fecha_baja, p.fecha_fin_contrato].filter(Boolean).sort()[0] || null;
    let dias = diasEnMes(p.fecha_alta, hasta, k);
    for (const a of D.aus.filter(a => a.persona_id === p.id && a.tipo === "Excedencia")) dias -= diasEnMes(a.fecha_inicio, a.fecha_fin, k);
    dias = Math.max(0, dias); const fr = dias / dm;
    if (hasta && hasta <= finMes(k) && hasta >= k) out.avisos.push(`${p.nombre}: ${p.fecha_baja === hasta ? "baja" : "fin de contrato"} el ${fec(hasta)}`);
    if (!fr) continue;
    const ord = (n.coste_empresa - n.indemnizacion) * fr, ext = n.prorrata_extra * fr, g = clasDe(p);
    out.nom += ord; out.ext += ext; out.pers++; out.porClas[g] = (out.porClas[g] || 0) + ord + ext; out.persClas[g] = (out.persClas[g] || 0) + 1;
  }
  // ETT: tarifa por día-persona del último mes con factura y personas
  const meses = [...new Set(D.fact.map(f => f.periodo))].sort().reverse(); let tarifa = null, mt = null;
  for (const m of meses){ const c = sum(D.fact.filter(f => f.periodo === m), f => f.base_imponible), d = sum(D.act.filter(a => a.periodo === m), a => a.dias); if (c && d){ tarifa = c / d; mt = m; break; } }
  const ettP = new Set();
  for (const r of D.periodos){ const d = diasEnMes(r.fecha_inicio, r.fecha_fin, k); if (d > 0){ out.ettDias += d; ettP.add(r.persona_id); }
    if (r.fecha_fin && r.fecha_fin >= k && r.fecha_fin <= finMes(k)){ const p = D.personas.find(x => x.id === r.persona_id); if (p) out.avisos.push(`${p.nombre} (ETT ${p.empresa_ett || ""}): fin de contrato el ${fec(r.fecha_fin)}`); } }
  out.ettN = ettP.size; out.ett = tarifa ? tarifa * out.ettDias : 0; out.tarifa = tarifa; out.mtarifa = mt;
  out.porClas.ETT = out.ett; out.persClas.ETT = out.ettN; out.tot = out.nom + out.ext + out.ett;
  return out;
}

// ---------- Desglose de una nómina (por conceptos) ----------
async function desglose(codigo, periodo){
  const D = R.data, p = D.porCodigo.get(codigo) || { nombre:codigo }, n = D.nomina.find(x => x.codigo === codigo && x.periodo === periodo);
  let dlg = document.getElementById("dlgNomina"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgNomina"; dlg.style.maxWidth = "620px"; dlg.style.maxHeight = "90vh"; dlg.style.overflow = "auto"; document.body.append(dlg);
  const box = el("div"); dlg.append(box);
  const cab = el("div"); cab.style.cssText = "display:flex;align-items:center;gap:8px;justify-content:space-between";
  const meses = D.nomina.filter(x => x.codigo === codigo).map(x => x.periodo).sort(), i = meses.indexOf(periodo);
  const nav = (j, t) => { const b = el("button","btn small",t); b.type = "button"; b.disabled = j < 0 || j >= meses.length; b.addEventListener("click", () => desglose(codigo, meses[j])); return b; };
  const h = el("h2",null,`${p.nombre} · nómina de ${mesLab(periodo)}`); h.style.margin = "0";
  const nv = el("span"); nv.append(nav(i-1,"‹"), nav(i+1,"›")); cab.append(h, nv); box.append(cab);
  box.append(el("p","sub",`${codigo}${p.departamento ? " · " + p.departamento : ""}${p.puesto ? " · " + p.puesto : ""}`));
  const cont = el("div"); cont.append(el("p","hint","Cargando…")); box.append(cont);
  const acts = el("div","actions"); const cl = el("button","btn","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(cl); box.append(acts);
  dlg.showModal();
  const r = await sch().from("nomina_conceptos").select("tipo_nomina,orden,cod_concepto,concepto,grupo,importe").eq("codigo", codigo).eq("periodo", periodo).order("tipo_nomina").order("orden");
  cont.textContent = "";
  const t = el("table","tbl"); const tb = el("tbody"); t.append(tb);
  const fila = (lab, v, o) => { o = o || {}; const tr = el("tr", o.b ? "wk" : null); const td = el("td",null,lab); if (o.sub) td.style.paddingLeft = "22px"; if (o.small) { tr.style.color = "var(--ink-3)"; tr.style.fontSize = "12.5px"; }
    tr.append(td, el("td","n", v == null ? "" : (o.h ? String(Math.round(v)) : eur2(v) + (o.h ? "" : " €")))); tb.append(tr); };
  const titulo = s => { const tr = el("tr"); const td = el("td",null,s); td.colSpan = 2; td.style.cssText = "font-weight:700;color:var(--ink-2);padding-top:12px;border-bottom:1px solid var(--line-strong)"; tr.append(td); tb.append(tr); };
  const C = (r.data || []).map(x => ({ ...x, importe:+x.importe }));
  if (C.length){
    for (const tipo of ["ordinaria","extra"]){
      const X = C.filter(x => x.tipo_nomina === tipo); if (!X.length) continue;
      if (tipo === "extra") titulo("PAGA EXTRA (pagada este mes)");
      const tot = lab => (X.find(x => x.concepto === lab) || {}).importe;
      titulo("Devengos"); for (const x of X.filter(x => x.grupo === "devengo")) fila(x.concepto, x.importe, { sub:true }); fila("Total bruto", tot("TOTAL BRUTO"), { b:true });
      const ded = X.filter(x => x.grupo === "deduccion"); if (ded.length){ titulo("Deducciones del trabajador"); for (const x of ded) fila(x.concepto, -x.importe, { sub:true }); fila("Total deducciones", -(tot("TOTAL DEDUCCIONES") || 0), { b:true }); }
      fila("LÍQUIDO A PERCIBIR", tot("TOTAL LIQUIDO"), { b:true });
      const emp = X.filter(x => x.grupo === "empresa");
      if (tipo === "ordinaria"){
        titulo("Coste para la empresa");
        fila("Total bruto", tot("TOTAL BRUTO"), { sub:true }); fila("+ Seguridad Social a cargo de la empresa", tot("SEGURIDAD SOCIAL EMPRESA"), { sub:true });
        fila("Coste empresa del mes", tot("COSTE EMPRESA"), { b:true });
        const pr = tot("PRORRATA PAGAS EXTRAS");
        if (n && efin(n)) fila("− Paga de verano cobrada en el finiquito (ya dotada mes a mes)", -efin(n), { sub:true });
        if (pr) fila("+ Paga extra de verano devengada este mes (prorrata)", pr, { sub:true });
        if (n) fila("Coste del mes con la paga de verano prorrateada", n.coste_empresa - efinPrev(n) + proM(n), { b:true });
        for (const x of emp.filter(x => /^BASE|^HORAS/.test(x.concepto))) fila(x.concepto.charAt(0) + x.concepto.slice(1).toLowerCase(), x.importe, { small:true, h: /^HORAS/.test(x.concepto) });
      }
    }
  } else if (n){
    cont.append(el("p","hint","Esta nómina se cargó antes de guardar el detalle por conceptos: vuelve a cargar el fichero de imputación de costes de ese mes para verlo completo. Resumen:"));
    titulo("Trabajador"); fila("Total bruto", n.bruto, { b:true }); fila("– Seguridad Social del trabajador", -n.ss_trabajador, { sub:true }); fila("– IRPF", -n.irpf, { sub:true });
    if (n.otras_deducciones) fila("– Otras deducciones", -n.otras_deducciones, { sub:true }); fila("LÍQUIDO A PERCIBIR", n.liquido, { b:true });
    titulo("Empresa"); fila("+ Seguridad Social empresa", n.ss_empresa, { sub:true }); fila("Coste empresa del mes", n.coste_empresa, { b:true });
    if (n.prorrata_extra) fila("+ Paga extra de verano devengada (prorrata)", n.prorrata_extra, { sub:true }); fila("Coste del mes con la paga de verano prorrateada", n.coste_empresa + n.prorrata_extra, { b:true });
    if (n.paga_extra){ titulo("Paga extra pagada este mes"); fila("Bruto", n.paga_extra); fila("– IRPF", -n.paga_extra_irpf, { sub:true }); fila("Líquido", n.paga_extra_liquido, { b:true }); }
  } else cont.append(el("p","hint","No hay nómina de este mes."));
  if (tb.childNodes.length) cont.append(t);
}
const eur2 = v => { if (v == null || !isFinite(v)) return ""; const [e, d] = Math.abs(v).toFixed(2).split("."); return (v < 0 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + d; };

// ---------- Estructura: sección › departamento › puesto ----------
function tabEstructura(box){
  const D = R.data, ed = puede();
  const activos = D.personas.filter(activa);
  const nPu = id => activos.filter(p => p.puesto_id === id).length;
  const clasDep = d => d.clasificacion || null;
  if (R.hlPuesto){ const pu = D.puestos.find(x => x.id === R.hlPuesto); if (pu){ const w = el("p","hint",`Puesto seleccionado: ${pu.departamento} › ${pu.nombre} (abreviatura ${pu.abreviatura || "sin definir"}).`); w.style.fontWeight = "600"; box.append(w); } }
  box.append(el("p","hint","La estructura tiene tres niveles: sección (M.O.E, M.O.I o M.O.D) › departamento › puesto. Cada departamento pertenece a una sección y cada puesto a un departamento (y toma su sección). Al asignar un puesto a una persona, su ficha toma el departamento y la sección."));
  if (ed){
    const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
    const selClas = () => { const s = el("select"); s.append(new Option("Sección…","")); for (const k of ["M.O.E","M.O.I","M.O.D"]) s.append(new Option(CLAS_LAB[k], k)); return s; };
    const c = el("div","ctrl"); c.append(el("b",null,"1 · Nuevo departamento"));
    const dc = selClas(), dn = el("input"); dn.placeholder = "Nombre del departamento";
    const db = el("button","btn","Crear departamento"); db.type = "button";
    db.addEventListener("click", async () => { if (!dc.value) return dc.focus(); const n = dn.value.trim(); if (!n){ dn.focus(); return; } const r = await sch().from("departamentos").insert({ nombre:n, clasificacion:dc.value, orden:900 }); if (r.error){ toast(r.error.code === "23505" ? "Ese departamento ya existe" : "No se ha podido crear"); return; } toast("Departamento creado"); recargar(); });
    c.append(fld("Sección", dc), fld("Nombre del departamento", dn), db); box.append(c);
    const c2 = el("div","ctrl"); c2.append(el("b",null,"2 · Nuevo puesto"));
    const pd = selectDepartamento(""), pn = el("input"); pn.placeholder = "Nombre del puesto"; const pab = el("input"); pab.placeholder = "Ej.: Mold"; pab.maxLength = 6; pab.style.width = "90px"; const pc = el("span","hint","");
    pd.addEventListener("change", () => { const d = D.deps.find(x => x.nombre === pd.value); pc.textContent = d ? (d.clasificacion ? `Sección: ${d.clasificacion}` : "Este departamento no tiene sección: ponla con «Editar» en el árbol") : ""; });
    const pb = el("button","btn primary","Crear puesto"); pb.type = "button";
    pb.addEventListener("click", async () => { if (!pd.value) return pd.focus(); if (!pn.value.trim()) return pn.focus(); const d = D.deps.find(x => x.nombre === pd.value);
      if (!d || !d.clasificacion){ toast("Pon antes la sección del departamento (botón «Editar» del departamento)"); return; }
      const r = await sch().from("puestos").insert({ nombre:pn.value.trim(), departamento:pd.value, clasificacion:d.clasificacion, abreviatura:pab.value.trim() || pn.value.trim().replace(/^pe[oó]n\s+/i, "").slice(0,4) }); if (r.error){ toast(r.error.code === "23505" ? "Ese puesto ya existe en el departamento" : "No se ha podido crear"); return; } toast("Puesto creado"); recargar(); });
    c2.append(fld("Departamento", pd), fld("Nombre del puesto", pn), fld("Abreviatura", pab), pb, pc); box.append(c2);
  }
  // árbol sección › departamento › puesto (se puede agrupar y desplegar)
  const ST = R.fes || (R.fes = { cerrados:new Set(), nivel:2 });
  const grupos0 = [...["M.O.E","M.O.I","M.O.D"].map(k => [k, CLAS_LAB[k]]), [null, "Departamentos sin sección"]];
  const nodosE = []; for (const [k] of grupos0){ const ks = "s:" + (k || ""); nodosE.push({ nivel:0, key:ks }); for (const d of D.deps.filter(d => clasDep(d) === k)) nodosE.push({ nivel:1, key:ks + "|d:" + d.nombre }); }
  const cA = el("div","ctrl"); ctrlArbol(cA, ST, nodosE, 2); box.append(cA);
  const tog = (tr, td, key, hijos) => { if (!hijos) return; td.prepend(el("span","arbol-t", ST.cerrados.has(key) ? "▸ " : "▾ ")); tr.style.cursor = "pointer"; tr.title = "Pulsa para agrupar o desplegar"; tr.addEventListener("click", () => { if (ST.cerrados.has(key)) ST.cerrados.delete(key); else ST.cerrados.add(key); ST.nivel = null; render(); }); };
  const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); for (const h of ["Sección › departamento › puesto","Abreviatura","Personas activas",""]) hr.append(el("th", h === "Personas activas" ? "n" : null, h)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody");
  const btn = (txt, fn) => { const b = el("button","btn small",txt); b.type = "button"; b.addEventListener("click", e => { e.stopPropagation(); fn(); }); return b; };
  const grupos = [...["M.O.E","M.O.I","M.O.D"].map(k => [k, CLAS_LAB[k]]), [null, "Departamentos sin sección"]];
  for (const [k, lab] of grupos){
    const deps = D.deps.filter(d => clasDep(d) === k).sort((a,b) => a.nombre.localeCompare(b.nombre, "es")); if (!deps.length && !k) continue;
    const tot = sum(deps, d => activos.filter(p => p.departamento === d.nombre).length);
    const ks = "s:" + (k || ""); const tr = el("tr","wk"); const td0 = el("td",null,lab + ` (${deps.length} dpto.)`); tog(tr, td0, ks, deps.length); tr.append(td0, el("td"), el("td","n",String(tot)), el("td")); tb.append(tr);
    if (ST.cerrados.has(ks)) continue;
    for (const d of deps){
      const Pd = D.puestos.filter(x => x.departamento === d.nombre); const nDep = activos.filter(p => p.departamento === d.nombre).length, sinPu = activos.filter(p => p.departamento === d.nombre && !p.puesto_id).length;
      const tr2 = el("tr"); const td = el("td",null,d.nombre); td.style.paddingLeft = "28px"; td.style.fontWeight = "600";
      const ac = el("td"); if (ed){ ac.append(btn("Editar", () => editarDepartamento(d)), " "); if (!Pd.length && !D.personas.some(p => p.departamento === d.nombre)) ac.append(btn("Eliminar", async () => { if (!confirm(`¿Eliminar el departamento «${d.nombre}»?`)) return; const r = await sch().from("departamentos").delete().eq("nombre", d.nombre); if (r.error){ toast("No se ha podido eliminar"); return; } recargar(); })); }
      const kd = ks + "|d:" + d.nombre; if (Pd.length) td.append(` (${Pd.length} puesto${Pd.length === 1 ? "" : "s"})`); tog(tr2, td, kd, Pd.length);
      tr2.append(td, el("td"), el("td","n",String(nDep) + (sinPu ? ` (${sinPu} sin puesto)` : "")), ac); tb.append(tr2);
      if (ST.cerrados.has(kd)) continue;
      if (!Pd.length){ const tr3 = el("tr"); const x = el("td",null,"Sin puestos: créalos arriba en «2 · Nuevo puesto»"); x.style.cssText = "padding-left:52px;color:var(--ink-3)"; tr3.append(x, el("td"), el("td"), el("td")); tb.append(tr3); }
      for (const pu of Pd.sort((a,b) => a.nombre < b.nombre ? -1 : 1)){
        const tr3 = el("tr"); const td3 = el("td",null,pu.nombre + (pu.activo ? "" : " (inactivo)") + (k && pu.clasificacion !== k ? ` · figura como ${pu.clasificacion}` : "")); td3.style.paddingLeft = "52px"; if (k && pu.clasificacion !== k) td3.style.color = "var(--red)";
        const ac3 = el("td"); if (ed){ ac3.append(btn("Editar", () => editarPuesto(pu)), " "); if (!D.personas.some(p => p.puesto_id === pu.id)) ac3.append(btn("Eliminar", async () => { if (!confirm(`¿Eliminar el puesto «${pu.nombre}»?`)) return; const r = await sch().from("puestos").delete().eq("id", pu.id); if (r.error){ toast("No se ha podido eliminar"); return; } recargar(); })); }
        const tab = el("td"); const bab = el("b",null,pu.abreviatura || "—"); tab.append(bab); if (ed){ tab.style.cursor = "pointer"; tab.title = "Cambiar la abreviatura"; tab.addEventListener("click", e => { e.stopPropagation(); editarPuesto(pu); }); }
        tr3.dataset.pu = pu.id; if (R.hlPuesto === pu.id){ tr3.style.background = "var(--pend-soft)"; }
        tr3.append(td3, tab, el("td","n",String(nPu(pu.id))), ac3); tb.append(tr3);
      }
    }
  }
  t.append(tb); tw.append(t); box.append(tw);
  // asignación rápida de puestos
  const sin = activos.filter(p => !p.puesto_id);
  box.append(el("h3",null,`Personas activas sin puesto (${sin.length})`));
  if (!D.puestos.length) box.append(el("p","hint","Crea primero los puestos para poder asignarlos."));
  const tw2 = el("div","tblwrap"); const t2 = el("table","tbl"); const h2 = el("tr"); for (const h of ["Código","Nombre","Sección actual","Departamento actual","Asignar puesto"]) h2.append(el("th",null,h)); t2.append(el("thead")); t2.tHead.append(h2);
  const b2 = el("tbody");
  for (const p of sin){ const tr = el("tr"); const s = selectPuesto(p.puesto_id); s.disabled = !ed;
    s.addEventListener("change", async () => { if (!s.value) return; const pu = D.puestos.find(x => x.id === +s.value); if (pu && (pu.clasificacion || null) !== (p.clasificacion || null) && !(await cambioSeccion(p, pu.clasificacion))){ s.value = ""; return; }
      const r = await sch().from("personas").update({ puesto_id:+s.value }).eq("id", p.id); if (r.error){ toast("No se ha podido asignar"); return; } toast(`${p.nombre}: puesto asignado`); recargar(); });
    const td = el("td"); td.append(s); tr.append(el("td",null,p.codigo), el("td",null,p.nombre), el("td",null,p.clasificacion || "—"), el("td",null,p.departamento || "—"), td); b2.append(tr); }
  t2.append(b2); tw2.append(t2); box.append(tw2);
}
function selectPuesto(val){
  const s = el("select"); s.append(new Option("—","")); const D = R.data;
  for (const k of ["M.O.E","M.O.I","M.O.D"]) for (const dep of [...new Set(D.puestos.filter(x => x.clasificacion === k).map(x => x.departamento))].sort()){
    const og = document.createElement("optgroup"); og.label = `${k} › ${dep}`;
    for (const pu of D.puestos.filter(x => x.clasificacion === k && x.departamento === dep && (x.activo || x.id === val))) og.append(new Option(pu.nombre, pu.id)); s.append(og); }
  s.value = val ? String(val) : ""; return s;
}
// ---------- Introducción de datos y evolución de la plantilla ----------
// Un día: Total personas = Bajas IT + Otras bajas + Activas; Activas = Vacaciones + Permisos + Libre disposición + Trabajando.
// Las vacaciones incluyen el cierre de empresa del calendario de la persona. Horas efectivas: jornada del calendario (8 h) los días
// laborables trabajados, menos los permisos por horas y con los ajustes de la bolsa de horas; horas disponibles: las de los activos.
// Una persona puede repartir su tiempo entre varios puestos (% por día): cuenta en cada puesto por su parte.
const MED = [["total","Total personas"],["it","Bajas IT"],["otras","Otras bajas"],["activa","Activas"],["vac","Vacaciones"],["perm","Permisos"],["libre","Libre disposición"],["trabaja","Trabajando"]];
const MED_CORTO = { total:"Total", it:"IT", otras:"Otras bajas", activa:"Activas", vac:"Vacac.", perm:"Permisos", libre:"Libre disp.", trabaja:"Trabajando" };
const vacio = () => ({ total:0, it:0, otras:0, activa:0, vac:0, perm:0, libre:0, trabaja:0, hEf:0, hDisp:0 });
const COL_H = "#0F8A86";
const fmt1 = v => Math.abs(v) < 0.05 ? "" : v.toLocaleString("es-ES", { minimumFractionDigits: Math.abs(v - Math.round(v)) < 0.05 ? 0 : 1, maximumFractionDigits:1 });
const fmtH = v => Math.abs(v) < 0.5 ? "0" : eur(v);
const pctA = (a, b) => b ? (a / b * 100).toLocaleString("es-ES", { maximumFractionDigits:1 }) + " %" : "";
const diasDe = (ini, fin) => { const o = []; for (const d = new Date(ini + "T00:00:00Z"); d.toISOString().slice(0,10) <= fin; d.setUTCDate(d.getUTCDate() + 1)) o.push(d.toISOString().slice(0,10)); return o; };
function pkPuesto(id){ const pu = R.data.puestoPor.get(id); return pu ? { k:"p" + pu.id, id:pu.id, clas:pu.clasificacion, dep:pu.departamento, pue:pu.nombre, ab:pu.abreviatura || pu.nombre.slice(0,4) } : null; }
function pkPrincipal(p){ return (p.puesto_id && pkPuesto(p.puesto_id)) || { k:`x${p.clasificacion || ""}|${p.departamento || ""}|${p.puesto || ""}`, id:null, clas:p.clasificacion || null, dep:p.departamento || null, pue:p.puesto || null, ab:"—" }; }
// reparto de puestos de un día: si varias asignaciones cubren el día, manda la más concreta (la de periodo más corto;
// a igualdad, la más reciente): un cambio de un solo día solo afecta a ese día. Lo que no se reparte queda en el puesto principal.
const spanPP = r => (r.hasta ? Date.parse(r.hasta) : 4102444800000) - Date.parse(r.desde);
function reparto(p, dia){
  let X = (R.data.ppPor.get(p.id) || []).filter(r => r.desde <= dia && (!r.hasta || r.hasta >= dia));
  const princ = pkPrincipal(p); if (!X.length) return [{ pk:princ, w:1 }];
  if (X.length > 1){ const best = X.slice().sort((a, b) => spanPP(a) - spanPP(b) || (a.desde < b.desde ? 1 : -1))[0]; X = X.filter(r => r.desde === best.desde && (r.hasta || "") === (best.hasta || "")); }
  const tot = X.reduce((t, r) => t + +r.pct, 0), m = new Map();
  const add = (pk, w) => { if (!pk || w <= 1e-9) return; const o = m.get(pk.k); if (o) o.w += w; else m.set(pk.k, { pk, w }); };
  for (const r of X) add(pkPuesto(r.puesto_id), +r.pct / Math.max(100, tot));
  if (tot < 100) add(princ, 1 - tot / 100);
  return [...m.values()];
}
function diaPersona(p, dia){
  const st = estadoDia(p, dia); if (st.e === "fuera") return { st, rep:[], hEf:0, hDisp:0, lab:false };
  const D = R.data, cod = calDe(p), lab = D.K.laborable(dia, cod), hd = D.K.horasDia(dia.slice(0,4), cod);
  let hDisp = 0, hEf = 0;
  if (lab && st.e !== "it" && st.e !== "otras"){ hDisp = hd; if (st.e === "trabaja") hEf = hd; else if (st.pm && st.pm.por_horas) hEf = Math.max(0, hd - (+st.pm.horas || 0)); }
  for (const h of (D.hcPor.get(p.id + "|" + dia) || [])) hEf += h.tipo === "A favor del trabajador" ? +h.horas : -(+h.horas);
  return { st, rep:reparto(p, dia), hEf:Math.max(0, hEf), hDisp, lab, hd };
}
// hojas: una por persona y puesto, con los valores de cada periodo (personas: media por días naturales; horas: suma)
function hojas(L, P){
  const M = new Map();
  for (const p of L) P.forEach((x, i) => { const n = x.dias.length || 1;
    for (const d of x.dias){ const r = diaPersona(p, d); if (r.st.e === "fuera") continue;
      for (const { pk, w } of r.rep){ const key = pk.k + "|" + p.id; let h = M.get(key); if (!h){ h = { pk, p, v:P.map(vacio) }; M.set(key, h); }
        const o = h.v[i], f = w / n; o.total += f; if (r.st.e === "it" || r.st.e === "otras") o[r.st.e] += f; else { o.activa += f; o[r.st.e] += f; }
        o.hEf += r.hEf * w; o.hDisp += r.hDisp * w; } } });
  return [...M.values()];
}
const sumaH = (H, i, k) => H.reduce((t, h) => t + h.v[i][k], 0);
const nPers = H => new Set(H.map(h => h.p.id)).size;
// árbol sección › departamento › puesto › trabajador a partir de las hojas
function arbolHojas(H){
  const ords = ["M.O.E","M.O.I","M.O.D"], out = [], orden = (a, b) => !a ? 1 : !b ? -1 : a.localeCompare(b, "es");
  const clases = [...ords.filter(k => H.some(h => h.pk.clas === k)), ...(H.some(h => !ords.includes(h.pk.clas)) ? [null] : [])];
  for (const k of clases){ const Hk = H.filter(h => k ? h.pk.clas === k : !ords.includes(h.pk.clas)), k0 = "s:" + (k || "");
    out.push({ nivel:0, txt: k ? CLAS_LAB[k] : "Sin sección", H:Hk, key:k0, anc:[] });
    for (const dep of [...new Set(Hk.map(h => h.pk.dep || ""))].sort(orden)){ const Hd = Hk.filter(h => (h.pk.dep || "") === dep), k1 = k0 + "|d:" + dep;
      out.push({ nivel:1, txt: dep || "Sin departamento", H:Hd, key:k1, anc:[k0] });
      for (const pu of [...new Set(Hd.map(h => h.pk.pue || ""))].sort(orden)){ const Hp = Hd.filter(h => (h.pk.pue || "") === pu), k2 = k1 + "|p:" + pu;
        out.push({ nivel:2, txt: pu || "Sin puesto", H:Hp, key:k2, anc:[k0, k1], pk:Hp[0].pk });
        for (const h of Hp.slice().sort((a, b) => a.p.nombre.localeCompare(b.p.nombre, "es"))) out.push({ nivel:3, txt:h.p.nombre, H:[h], persona:h.p, key:k2 + "|t:" + h.p.id, anc:[k0, k1, k2] }); } } }
  return out;
}
// Controles para agrupar y desplegar el árbol (estado: conjunto de grupos cerrados)
function ctrlArbol(c, st, nodos, max){
  max = max == null ? 3 : max;
  const d = el("div","fld"); const s = el("div","seg");
  for (const [n, l] of [[0,"Sección"],[1,"Departamento"],[2,"Puesto"],[3,"Trabajadores"]].slice(0, max + 1)){ const b = el("button",null,l); b.type = "button"; b.title = n === max ? "Desplegar todo" : `Agrupar hasta ${l.toLowerCase()}`;
    b.addEventListener("click", () => { st.cerrados = new Set(nodos.filter(x => x.nivel === n && n < max).map(x => x.key)); st.nivel = n; render(); }); b.setAttribute("aria-pressed", String(st.nivel === n)); s.append(b); }
  d.append(el("span",null,"Desplegar hasta"), s); c.append(d);
}
const visibleNodo = (n, st) => !n.anc.some(k => st.cerrados.has(k));
function celdaArbol(n, st, td){
  td.style.paddingLeft = (10 + n.nivel * 20) + "px";
  if (n.nivel < 3){ const t = el("span","arbol-t", st.cerrados.has(n.key) ? "▸ " : "▾ "); td.prepend(t); }
  return td;
}
function alternar(n, st){ if (st.cerrados.has(n.key)) st.cerrados.delete(n.key); else st.cerrados.add(n.key); st.nivel = null; render(); }
// periodos por meses o semanas entre dos meses (aaaa-mm); cada uno con todos sus días naturales
function periodosMS(escala, desde, hasta){
  const hoy = hoyKey, ini = desde <= hasta ? desde : hasta, fin = desde <= hasta ? hasta : desde, per = [];
  if (escala === "mes"){ for (let k = ini + "-01"; k.slice(0,7) <= fin; k = sigMes(k)) per.push({ lab:mesLab(k), ini:k, fin:finMes(k), futuro: k > hoy }); }
  else { const d = new Date(ini + "-01T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const lim = finMes(fin + "-01");
    for (; d.toISOString().slice(0,10) <= lim; d.setUTCDate(d.getUTCDate() + 7)){ const lu = d.toISOString().slice(0,10), dom = new Date(d); dom.setUTCDate(dom.getUTCDate() + 6);
      const j = new Date(d); j.setUTCDate(j.getUTCDate() + 3); const y0 = new Date(Date.UTC(j.getUTCFullYear(), 0, 1)); const sem = Math.ceil(((j - y0) / 86400000 + 1) / 7);
      per.push({ lab:`S${sem} · ${lu.slice(8,10)}/${lu.slice(5,7)}`, ini:lu, fin:dom.toISOString().slice(0,10), futuro: lu > hoy }); } }
  for (const x of per) x.dias = diasDe(x.ini, x.fin);
  return per;
}
// filtros de sección, departamento y puesto sobre una lista de claves de puesto (cada uno ofrece solo lo que cabe en el anterior)
function filtrosPuesto(c, F, pks, fl, sinSec, idp, sinQuitar){
  // sección, departamento y puesto con selección múltiple (cada uno ofrece solo lo que cabe en los anteriores)
  idp = idp || "fp"; for (const k of ["fs","fd","fpu"]) F[k] = Array.isArray(F[k]) ? F[k] : F[k] ? [F[k]] : [];
  const ORDS = ["M.O.E","M.O.I","M.O.D"], sec = pk => ORDS.includes(pk.clas) ? pk.clas : "Sin sección", dep = pk => pk.dep || "Sin departamento", pue = pk => pk.pue || "Sin puesto";
  const enSec = pk => !F.fs.length || F.fs.includes(sec(pk)), enDep = pk => !F.fd.length || F.fd.includes(dep(pk)), enPu = pk => !F.fpu.length || F.fpu.includes(pue(pk));
  const sinAlFinal = (a, b) => /^Sin /.test(a) ? 1 : /^Sin /.test(b) ? -1 : a.localeCompare(b, "es");
  const opc = (vals, ord) => [...new Set(vals)].sort(ord || sinAlFinal).map(v => ({ v, l:v }));
  const dd = (key, lab, opts) => { const ok = new Set(opts.map(o => o.v)); if (!(F[key].length === 1 && F[key][0] === DD_NINGUNO)) F[key] = F[key].filter(v => ok.has(v));
    const w = ddMulti(ctx.ui, `${idp}-${key}`, lab, opts, F[key], n => { F[key] = n; render(); }, render); const bt = w.querySelector(".ddb"); bt.textContent = bt.textContent.replace(new RegExp("^" + lab + ": "), ""); return fl(lab, w); };
  if (!sinSec) c.append(dd("fs", "Sección", opc(pks.map(sec), (a, b) => ((ORDS.indexOf(a) + 9) % 9) - ((ORDS.indexOf(b) + 9) % 9))));
  c.append(dd("fd", "Departamento", opc(pks.filter(enSec).map(dep))), dd("fpu", "Puesto", opc(pks.filter(pk => enSec(pk) && enDep(pk)).map(pue))));
  if (!sinQuitar && (F.fs.length || F.fd.length || F.fpu.length)){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.style.alignSelf = "flex-end"; q.addEventListener("click", () => { F.fs = []; F.fd = []; F.fpu = []; render(); }); c.append(q); }
  return pk => enSec(pk) && enDep(pk) && enPu(pk);
}
const flCtrl = (lab, n) => { const d = el("div","fld"); d.append(el("span",null,lab), n); return d; };
const segCtrl = (F, key, opts) => { const s = el("div","seg"); for (const [k,l] of opts){ const b = el("button",null,l); b.type = "button"; b.setAttribute("aria-pressed", String(F[key] === k)); b.addEventListener("click", () => { F[key] = k; render(); }); s.append(b); } return s; };

// Buscador de trabajadores (nombre o código): filtra la tabla; al elegir uno de la lista, alElegir(persona)
const txtTrab = p => `${p.nombre} · ${p.codigo}`;
const coincideTrab = (F, p) => { const q = (F.q || "").trim().toLowerCase(); if (!q) return true; const t = txtTrab(p).toLowerCase(); return t.includes(q) || `${p.nombre} ${p.codigo}`.toLowerCase().includes(q) || q.split(/\s+/).every(w => t.includes(w)); };
function buscadorTrab(c, F, alElegir){
  const lista = R.data.personas.slice().sort((a, b) => (activa(b) - activa(a)) || a.nombre.localeCompare(b.nombre, "es"));
  const id = "dlTrab-" + R.tabD, dl = el("datalist"); dl.id = id; for (const p of lista) dl.append(new Option(txtTrab(p), txtTrab(p)));
  const qi = el("input"); qi.type = "search"; qi.placeholder = "Nombre o código"; qi.setAttribute("list", id); qi.style.minWidth = "240px"; qi.value = F.q || ""; qi.dataset.k = "buscaTrab-" + R.tabD; if (F.q) qi.classList.add("activo");
  const exacto = () => lista.find(x => txtTrab(x).toLowerCase() === qi.value.trim().toLowerCase());
  qi.addEventListener("input", () => { F.q = qi.value; const p = exacto(); if (p && alElegir) alElegir(p); render(); });
  qi.addEventListener("keydown", e => { if (e.key !== "Enter") return; e.preventDefault(); const p = exacto() || lista.filter(x => coincideTrab(F, x))[0]; if (!p) return toast("No hay ningún trabajador con ese nombre o código"); if (alElegir){ alElegir(p); render(); } });
  const w = el("span"); w.style.cssText = "display:flex;gap:6px"; w.append(qi);
  if (F.q){ const x = el("button","btn small","Quitar"); x.type = "button"; x.addEventListener("click", () => { F.q = ""; render(); }); w.append(x); }
  c.append(flCtrl("Buscar trabajador", w), dl);
}

// ---------- 1 · Introducción de datos: situación de un día y trabajo sobre un trabajador ----------
function tabPlantilla(box){
  const D = R.data, F = R.fp || (R.fp = { vinculo:"", dia:hoyKey, cerrados:new Set(), nivel:3 });
  const c = el("div","ctrl");
  const di = el("input"); di.type = "date"; di.value = F.dia; di.addEventListener("change", () => { F.dia = di.value || hoyKey; render(); });
  const fd = el("div","fld"); const dw = el("span"); dw.style.cssText = "display:flex;gap:6px"; dw.append(di);
  if (F.dia !== hoyKey){ const hb = el("button","btn small","Hoy"); hb.type = "button"; hb.addEventListener("click", () => { F.dia = hoyKey; render(); }); dw.append(hb); }
  fd.append(el("span",null,"Día"), dw); c.append(fd);
  c.append(flCtrl("Vínculo", segCtrl(F, "vinculo", [["","Todos"],["Nómina","Nómina"],["ETT","ETT"]])));
  buscadorTrab(c, F, p => { R.selP = p.id; });
  const L = D.personas.filter(p => (!F.vinculo || p.tipo_vinculo === F.vinculo) && coincideTrab(F, p) && estadoDia(p, F.dia).e !== "fuera");
  const H = hojas(L, [{ dias:[F.dia] }]), nodos = arbolHojas(H); ctrlArbol(c, F, nodos); box.append(c);
  const sel = R.selP && D.personas.find(p => p.id === R.selP); if (sel) box.append(panelTrabajador(sel)); else if (R.selP) R.selP = null;
  // tabla del día
  const lab = { planta: D.K.laborable(F.dia, "planta"), oficinas: D.K.laborable(F.dia, "oficinas") };
  if (!lab.planta){ const w = el("p","hint", `${fec(F.dia)} no es laborable (${D.K.festM.has(F.dia) ? "festivo: " + D.K.festM.get(F.dia).descripcion : "fin de semana"}): no hay horas efectivas.`); w.style.color = "var(--red)"; box.append(w); }
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl"); t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,"Sección › departamento › puesto › trabajador"));
  for (const [k, h] of MED){ const th = el("th","n",h); if (k === "total" || k === "trabaja") th.style.fontWeight = "800"; hr.append(th); }
  const thh = el("th","n","Horas efectivas"); thh.style.color = COL_H; hr.append(thh); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody");
  const nums = (tr, Hn) => { for (const [k] of MED){ const v = sumaH(Hn, 0, k), x = el("td","n", fmt1(v) || (k === "total" || k === "trabaja" ? "0" : "")); if ((k === "it" || k === "otras") && v) x.style.color = "var(--red)"; if (k === "total" || k === "trabaja") x.style.fontWeight = "700"; tr.append(x); }
    const x = el("td","n", fmtH(sumaH(Hn, 0, "hEf"))); x.style.color = COL_H; tr.append(x); };
  for (const n of nodos){ if (!F.q && !visibleNodo(n, F)) continue;
    const tr = el("tr", n.nivel === 0 ? "wk" : null); let txt = n.txt;
    if (n.persona){ const st = estadoDia(n.persona, F.dia), w = n.H[0] ? (sumaH(n.H, 0, "total")) : 1; txt += (st.t ? ` (${st.t})` : "") + (n.persona.tipo_vinculo === "ETT" ? " · ETT" : "") + (w < 0.995 ? ` · ${Math.round(w * 100)} %` : ""); }
    else txt += ` (${nPers(n.H)})`;
    const td = celdaArbol(n, F, el("td",null,txt)); if (n.nivel === 1) tr.style.cssText = "font-weight:700;background:var(--surface-2)"; if (n.nivel === 2) tr.style.fontWeight = "600";
    if (n.persona && n.persona.id === R.selP) tr.style.background = "var(--pend-soft)";
    tr.append(td); nums(tr, n.H); tr.style.cursor = "pointer";
    if (n.persona){ tr.title = "Seleccionar para trabajar sobre este trabajador"; tr.addEventListener("click", () => { R.selP = n.persona.id; render(); window.scrollTo({ top:0, behavior:"smooth" }); }); } else { tr.title = "Pulsa para agrupar o desplegar"; tr.addEventListener("click", () => alternar(n, F)); }
    tb.append(tr); }
  if (!L.length){ const tr = el("tr"); const x = el("td","empty", F.q ? "Ningún trabajador en plantilla ese día coincide con la búsqueda." : "No hay personas."); x.colSpan = MED.length + 2; tr.append(x); tb.append(tr); }
  else { const tr = el("tr","wk"); tr.append(el("td",null,"Total")); nums(tr, H); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",`Situación el ${fec(F.dia)}. Total personas = Bajas IT + Otras bajas (excedencia u otra ausencia) + Activas; Activas = Vacaciones (incluye el cierre de empresa) + Permisos + Libre disposición + Trabajando. Horas efectivas: ${num1(D.K.horasDia(F.dia.slice(0,4), "planta"))} h por persona trabajando en día laborable, menos los permisos por horas y con los ajustes de la bolsa de horas. Si una persona reparte su tiempo entre varios puestos, cuenta en cada uno por su parte (el % sale junto al nombre). Pulsa un trabajador, o búscalo arriba, para trabajar sobre él.`));
}
const num1 = v => String(Math.round(v * 100) / 100).replace(".", ",");

// ---------- Histórico de costes de nómina de una persona (desde su ficha o su panel; solo con el permiso de costes) ----------
const verCostes = () => !!nivel("rrhh");
function botonCostesPersona(p){
  const b = el("button","btn small","Costes de nómina"); b.type = "button"; b.title = "Ver el histórico de costes de nómina por meses";
  b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); dialogoCostesPersona(p); }); return b;
}
function dialogoCostesPersona(p){
  let dlg = document.getElementById("dlgCostesP"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgCostesP"; dlg.style.maxWidth = "1100px"; dlg.style.width = "96vw"; document.body.append(dlg);
  const D = R.data, N = D.nomina.filter(n => n.codigo === p.codigo).sort((a, b) => a.periodo < b.periodo ? -1 : 1);
  const esEtt = p.tipo_vinculo === "ETT", mesesEtt = esEtt ? [...new Set(D.fact.map(f => f.periodo))].sort() : [];
  dlg.append(el("h2",null,`${p.nombre} · costes de nómina`), el("p","sub",`${p.codigo} · ${p.tipo_vinculo}${p.empresa_ett ? " " + p.empresa_ett : ""} · ${p.departamento || "sin departamento"} › ${p.puesto || "sin puesto"}${p.fecha_alta ? ` · alta ${fec(p.fecha_alta)}` : ""}${p.fecha_baja ? ` · baja ${fec(p.fecha_baja)}` : ""}`));
  const box = el("div");
  const C = esEtt
    ? [["ett","Coste ETT (estimado)"]]
    : [["horas_presencia","Horas"],["bruto","Bruto"],["ss_empresa","SS empresa"],["coste_empresa","Coste empresa"],["prorrata_extra","Prorrata paga verano"],["extra_finiquito","Paga verano en finiquito"],["indemnizacion","Indemnización"],["coste","Coste del mes"],["paga_extra","Paga extra cobrada"],["irpf","IRPF"],["liquido","Líquido"]];
  let filas = esEtt
    ? mesesEtt.map(m => ({ periodo:m, ett: repartoEtt(m).get(p.codigo) || 0 })).filter(x => Math.abs(x.ett) > 0.004)
    : N.filter(n => n.bruto || n.coste_empresa || n.paga_extra).map(n => ({ ...n, coste: costeDev(n) }));
  // columnas que no tienen ningún importe en su historial (finiquito, indemnización, paga extra…) no se enseñan
  const C2 = C.filter(([k]) => ["coste","ett","bruto","coste_empresa"].includes(k) || filas.some(x => Math.abs(+x[k] || 0) > 0.004)); C.length = 0; C.push(...C2);
  if (!filas.length){ box.append(el("p","card empty", esEtt ? "No hay coste de ETT repartido a esta persona (sale de la contabilidad y de los días de contrato de su ficha)." : "No hay nóminas cargadas de esta persona.")); }
  else {
    const anios = [...new Set(filas.map(x => x.periodo.slice(0,4)))].sort(), sumF = (L, k) => L.reduce((t, x) => t + (+x[k] || 0), 0);
    const fmt = (k, v) => k === "horas_presencia" ? (v ? num1(v) : "") : eur(v);
    const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; tw.style.maxHeight = "60vh";
    const t = el("table","tbl fija"); t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,"Mes")); for (const [, l] of C) hr.append(el("th","n",l)); t.append(el("thead")); t.tHead.append(hr);
    const tb = el("tbody"), linea = (lab, x, cls) => { const tr = el("tr", cls || null); tr.append(el("td",null,lab)); for (const [k] of C){ const td = el("td","n", fmt(k, x[k])); if (k === "coste" || k === "ett") td.style.fontWeight = "700"; if (+x[k] < -0.5) td.style.color = "var(--red)"; tr.append(td); } tb.append(tr); };
    for (const y of anios){ const L = filas.filter(x => x.periodo.startsWith(y)); for (const x of L) linea(mesLab(x.periodo), x);
      if (anios.length > 1 || L.length > 1) linea(`Total ${y}`, Object.fromEntries(C.map(([k]) => [k, sumF(L, k)])), "wk"); }
    if (anios.length > 1) linea("Total", Object.fromEntries(C.map(([k]) => [k, sumF(filas, k)])), "wk");
    t.append(tb); tw.append(t); box.append(tw);
    box.append(el("p","hint", esEtt ? "Coste de ETT: la factura de cada mes (contabilidad) repartida entre las personas de esa ETT por días de contrato; es una estimación." :
      `Coste del mes = coste empresa − paga de verano cobrada en el finiquito + prorrata de la paga de verano${R.indem ? " (con indemnizaciones)" : " (sin indemnizaciones)"}: es el coste de la nómina que se usa en Costes de personal, sin los ajustes de vacaciones, bolsa y días efectivos. «Paga extra cobrada» es la paga de junio (informativa: ya va en la prorrata de cada mes).`));
  }
  dlg.append(box);
  const acts = el("div","actions");
  const ex = el("button","btn","Exportar a Excel"); ex.type = "button"; ex.disabled = !filas.length; ex.addEventListener("click", () => exportarVista(box, `Costes_nomina_${p.codigo}_${stamp()}`));
  const cl = el("button","btn primary","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(ex, cl); dlg.append(acts);
  dlg.showModal();
}
// Panel del trabajador seleccionado: puestos y dedicación, vacaciones, horas a compensar, permisos y ausencias
function panelTrabajador(p){
  const D = R.data, ed = puede(), c = el("div","card"); c.style.margin = "0 0 14px"; c.style.borderColor = "var(--ink)";
  const h = el("div"); h.style.cssText = "display:flex;align-items:center;gap:10px;flex-wrap:wrap";
  const st = situacion(p); const nm = el("h3",null,p.nombre); nm.style.margin = "0";
  const sub = el("span","hint",`${p.codigo} · ${p.tipo_vinculo}${p.empresa_ett ? " " + p.empresa_ett : ""} · ${p.departamento || "sin departamento"} › ${p.puesto || "sin puesto"} · Calendario: ${CAL_NOM[calDe(p)]}`);
  const acc = el("span"); acc.style.cssText = "margin-left:auto;display:flex;gap:8px";
  const bf = el("button","btn small","Abrir ficha"); bf.type = "button"; bf.addEventListener("click", () => ficha(p));
  const bc = el("button","btn small","Cerrar"); bc.type = "button"; bc.addEventListener("click", () => { R.selP = null; render(); });
  if (verCostes()) acc.append(botonCostesPersona(p)); acc.append(bf, bc); h.append(nm, el("span","tag " + st.cls, st.t), sub, acc); c.append(h);
  const T = [["vac","Vacaciones"],["puestos","Puestos y % de dedicación"],["horas","Horas a compensar"],["aus","Permisos y ausencias"],["informe","Informe del trabajador"]];
  if (!T.some(x => x[0] === R.selTab)) R.selTab = "vac";
  const nav = el("div","seg"); nav.style.margin = "10px 0"; for (const [k, l] of T){ const b = el("button",null,l); b.type = "button"; b.setAttribute("aria-pressed", String(R.selTab === k)); b.addEventListener("click", () => { R.selTab = k; render(); }); nav.append(b); } c.append(nav);
  const tras = () => recargar();
  if (R.selTab === "vac"){
    const an = D.K.anios; if (!an.length){ c.append(el("p","hint","No hay calendario de vacaciones: créalo en el módulo Vacaciones.")); return c; }
    const y0 = +hoyKey.slice(0,4); if (!an.includes(R.vacAnio)) R.vacAnio = an.includes(y0 + 1) && an.includes(2027) && y0 < 2027 ? 2027 : an.includes(y0) ? y0 : an[an.length - 1];
    const sa = el("div","seg"); for (const y of an){ const b = el("button",null,String(y)); b.type = "button"; b.setAttribute("aria-pressed", String(y === R.vacAnio)); b.addEventListener("click", () => { R.vacAnio = y; render(); }); sa.append(b); }
    const fa = el("div","fld"); fa.style.marginBottom = "4px"; fa.append(el("span",null,"Año"), sa); c.append(fa, tarjetaVac(p, R.vacAnio, D.K, { ed, onSaved:tras }));
  }
  else if (R.selTab === "puestos") c.append(tarjetaPuestos(p, ed, tras));
  else if (R.selTab === "horas") c.append(tarjetaHoras(p, ed, tras));
  else if (R.selTab === "informe") c.append(informeTrabajador(p));
  else c.append(tarjetaAusencias(p, ed, () => {}, tras), tarjetaPermisos(p, ed, () => {}, tras));
  return c;
}
// Antes de cambiar el puesto principal: los días anteriores a «desde» se quedan en el puesto de antes
// (se guardan como asignación desde el alta hasta el día previo), así el cambio no reescribe el pasado.
// Al recalcular los meses anteriores, el puesto nuevo vale para toda la historia: se borran los puestos principales anteriores
async function borrarHistPuesto(p){
  const q = await sch().from("persona_puestos").delete().eq("persona_id", p.id).eq("observaciones", "Puesto principal anterior");
  if (q.error){ console.error(q.error); toast("No se ha podido borrar el histórico del puesto: no se ha cambiado el puesto"); return false; }
  return true;
}
async function historicoPuesto(p, desde){
  if (!p.puesto_id) return true;
  const ini = p.fecha_alta && p.fecha_alta < desde ? p.fecha_alta : "2000-01-01"; const d = new Date(desde + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); const fin = d.toISOString().slice(0,10);
  if (fin < ini) return true;
  const q = await sch().from("persona_puestos").insert({ persona_id:p.id, puesto_id:p.puesto_id, pct:100, desde:ini, hasta:fin, observaciones:"Puesto principal anterior" });
  if (q.error){ console.error(q.error); toast("No se ha podido guardar el histórico del puesto"); return false; }
  return true;
}
// Guarda el puesto (o el reparto entre dos puestos) de una persona en un día o periodo: sustituye lo que hubiera
// con exactamente esas mismas fechas. Filas: [{ puesto_id, pct }]
async function guardarPuestoDia(p, desde, hasta, filas, obs){
  let q = sch().from("persona_puestos").delete().eq("persona_id", p.id).eq("desde", desde);
  q = hasta ? q.eq("hasta", hasta) : q.is("hasta", null);
  const r0 = await q; if (r0.error){ console.error(r0.error); toast("No se ha podido guardar"); return false; }
  if (!filas.length) return true;
  const r = await sch().from("persona_puestos").insert(filas.map(f => ({ persona_id:p.id, puesto_id:f.puesto_id, pct:f.pct, desde, hasta, observaciones:obs || null })));
  if (r.error){ console.error(r.error); toast("No se ha podido guardar"); return false; }
  return true;
}
// Formulario: puesto de un día (o periodo), con opción de repartir entre dos puestos
function formPuestoDia(p, dia, tras, compacto){
  const fld = (lab, n) => { const x = el("div","f"); x.append(el("label",null,lab), n); return x; };
  const r0 = reparto(p, dia), prin = pkPrincipal(p);
  const d1 = el("input"); d1.type = "date"; d1.value = dia; const d2 = el("input"); d2.type = "date"; d2.value = dia;
  const s1 = selectPuesto(r0[0] && r0[0].pk.id || null), s2 = selectPuesto(r0[1] && r0[1].pk.id || null);
  const p1 = el("input"); p1.type = "number"; p1.min = "1"; p1.max = "100"; p1.step = "5"; p1.value = String(Math.round((r0[1] ? r0[0].w : 1) * 100));
  const p2 = el("span","hint"); const sync = () => { p2.textContent = s2.value ? `El resto (${Math.max(0, 100 - (+p1.value || 0))} %) en el segundo puesto.` : "Sin segundo puesto: el % que falte para 100 queda en su puesto principal."; };
  p1.addEventListener("input", sync); s2.addEventListener("change", sync); sync();
  const ob = el("input"); ob.placeholder = "Opcional";
  const g = el("div","f2"); g.append(fld("Desde", d1), fld("Hasta (la misma fecha = solo ese día)", d2), fld("Puesto", s1), fld("% de la jornada en ese puesto", p1), fld("Segundo puesto (opcional)", s2), fld("Comentario", ob));
  const box = el("div"); box.append(g, p2);
  const b = el("button","btn small primary","Guardar puesto"); b.type = "button";
  b.addEventListener("click", async () => {
    if (!d1.value) return d1.focus(); if (d2.value && d2.value < d1.value) return toast("La fecha final es anterior a la inicial"); if (!s1.value) return s1.focus();
    const v = +p1.value; if (!(v > 0 && v <= 100)) return toast("Pon un % entre 1 y 100");
    const filas = [{ puesto_id:+s1.value, pct:v }]; if (s2.value && v < 100) filas.push({ puesto_id:+s2.value, pct:100 - v });
    if (await guardarPuestoDia(p, d1.value, d2.value || d1.value, filas, ob.value.trim())){ toast(d1.value === (d2.value || d1.value) ? `Puesto del ${fec(d1.value)} guardado (solo ese día)` : "Puesto del periodo guardado"); tras(); } });
  const v0 = el("button","btn small","Volver al puesto principal"); v0.type = "button"; v0.title = `Quita la asignación de esas fechas: vuelve a ${prin.pue || "su puesto principal"}`;
  v0.addEventListener("click", async () => { if (await guardarPuestoDia(p, d1.value, d2.value || d1.value, [])){ toast("Vuelve a su puesto principal en esas fechas"); tras(); } });
  const bs = el("div"); bs.style.cssText = "display:flex;gap:8px;margin-top:6px"; bs.append(b, v0); box.append(bs);
  if (!compacto) box.append(el("p","hint","Un cambio de un día solo afecta a ese día: al día siguiente vuelve a su puesto principal. Si un día está asignado a la vez en un periodo largo y en ese día concreto, manda el del día."));
  return box;
}
// Diálogo para cambiar el puesto de un trabajador un día (desde el cuadrante)
function dialogoPuestoDia(p, dia){
  let dlg = document.getElementById("dlgPuestoDia"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgPuestoDia"; dlg.style.maxWidth = "640px"; document.body.append(dlg);
  const r = reparto(p, dia);
  dlg.append(el("h2",null,`${p.nombre} · ${fec(dia)}`), el("p","sub",`Ahora: ${r.map(x => `${x.pk.pue || "sin puesto"} ${Math.round(x.w * 100)} %`).join(" · ")} · Puesto principal: ${pkPrincipal(p).pue || "sin puesto"}`));
  dlg.append(formPuestoDia(p, dia, () => { dlg.close(); recargar(); }, false));
  const lk = el("p","hint"); for (const x of r) if (x.pk.id){ const a = el("a",null,`Abreviatura de ${x.pk.pue} (${x.pk.ab}) en el Maestro de puestos ›`); a.href = "#datos"; a.style.marginRight = "12px"; a.addEventListener("click", e => { e.preventDefault(); dlg.close(); irPuesto(x.pk.id); }); lk.append(a); } dlg.append(lk);
  const acts = el("div","actions"); const cl = el("button","btn","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(cl); dlg.append(acts);
  dlg.showModal();
}
// Puesto principal (con fecha de cambio) y puestos por día o periodo
function tarjetaPuestos(p, ed, tras){
  const D = R.data, X = (D.ppPor.get(p.id) || []).slice().sort((a, b) => a.desde < b.desde ? 1 : -1);
  const box = el("div"); const fld = (lab, n) => { const x = el("div","f"); x.append(el("label",null,lab), n); return x; };
  const dia = (R.fp && R.fp.dia) || hoyKey;
  box.append(el("p",null,`${fec(dia)}: ${reparto(p, dia).map(x => `${x.pk.pue || "sin puesto"} ${Math.round(x.w * 100)} %`).join(" · ")}`));
  if (ed){ const c1 = el("div","card"); c1.style.margin = "0 0 10px"; c1.append(el("b",null,`Puesto en un día o periodo`)); c1.append(formPuestoDia(p, dia, tras, false)); box.append(c1); }
  // lista de asignaciones
  box.append(el("h4",null,"Asignaciones por día o periodo"));
  if (X.length){ const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); for (const x of ["Desde","Hasta","Puesto","%","Comentario", ed ? "" : null].filter(x => x !== null)) hr.append(el("th", x === "%" ? "n" : null, x)); t.append(el("thead")); t.tHead.append(hr);
    const tb = el("tbody"); for (const r of X){ const pk = pkPuesto(r.puesto_id), tr = el("tr");
      tr.append(el("td",null,fec(r.desde)), el("td",null,r.hasta ? (r.hasta === r.desde ? "solo ese día" : fec(r.hasta)) : "sin fin"), el("td",null,pk ? `${pk.dep} › ${pk.pue}` : "—"), el("td","n",num1(+r.pct) + " %"), el("td",null,r.observaciones || ""));
      if (ed){ const td = el("td"); const x = el("button","btn small","Eliminar"); x.type = "button"; x.addEventListener("click", async () => { if (!confirm("¿Eliminar esta asignación?")) return; const q = await sch().from("persona_puestos").delete().eq("id", r.id); if (q.error) return toast("No se ha podido eliminar"); toast("Asignación eliminada"); tras(); }); td.append(x); tr.append(td); }
      tb.append(tr); } t.append(tb); tw.append(t); box.append(tw); }
  else box.append(el("p","hint","Sin asignaciones: todos los días está en su puesto principal."));
  // puesto principal con fecha de cambio
  const c2 = el("details"); c2.style.marginTop = "10px"; c2.append(el("summary",null,`Cambiar el puesto principal (ahora: ${pkPrincipal(p).pue || "sin puesto"})`));
  const sp = selectPuesto(p.puesto_id); sp.disabled = !ed; const df = el("input"); df.type = "date"; df.value = dia; df.disabled = !ed;
  const g = el("div","f2"); g.append(fld("Nuevo puesto principal", sp), fld("A partir del día", df)); c2.append(g);
  if (ed){ const b = el("button","btn small primary","Cambiar puesto principal"); b.type = "button";
    b.addEventListener("click", async () => { const nuevo = sp.value ? +sp.value : null; if (nuevo === (p.puesto_id || null)) return toast("Es el mismo puesto"); if (!df.value) return df.focus();
      const puN = nuevo && R.data.puestos.find(x => x.id === nuevo); let cs = true; if (puN && (puN.clasificacion || null) !== (p.clasificacion || null)){ cs = await cambioSeccion(p, puN.clasificacion, df.value); if (!cs) return; }
      if (cs === "recalc"){ if (!(await borrarHistPuesto(p))) return; }
      else if (!(await historicoPuesto(p, df.value))) return;
      const r = await sch().from("personas").update({ puesto_id:nuevo }).eq("id", p.id); if (r.error){ console.error(r.error); return toast("No se ha podido guardar"); }
      toast(cs === "recalc" ? "Puesto principal cambiado, también en los meses anteriores" : `Puesto principal cambiado desde el ${fec(df.value)}`); tras(); });
    c2.append(b, el("p","hint","Los días anteriores a esa fecha siguen contando en el puesto de antes (se guarda como asignación). Los días con un puesto asignado expresamente no cambian.")); }
  box.append(c2);
  return box;
}
// Informe del trabajador: sus cuentas del año (días y horas: trabajo, vacaciones, bolsa, permisos, bajas), mes a mes
function informeTrabajador(p){
  const D = R.data, y0 = +hoyKey.slice(0,4); if (!R.infAnio) R.infAnio = y0;
  const box = el("div"); const sa = el("div","seg"); for (const y of [y0 - 1, y0, y0 + 1]){ const b = el("button",null,String(y)); b.type = "button"; b.setAttribute("aria-pressed", String(y === R.infAnio)); b.addEventListener("click", () => { R.infAnio = y; render(); }); sa.append(b); }
  const pr = el("button","btn small","Imprimir"); pr.type = "button";
  const top = el("div"); top.style.cssText = "display:flex;gap:10px;align-items:center;margin-bottom:8px"; top.append(sa, pr); box.append(top);
  const anio = R.infAnio, doc = el("div"); box.append(doc);
  doc.append(el("h3",null,`${p.nombre} · informe ${anio}`), el("p","hint",`${p.codigo} · ${p.departamento || "sin departamento"} › ${p.puesto || "sin puesto"} · Calendario: ${CAL_NOM[calDe(p)]}${p.fecha_alta ? " · Alta " + fec(p.fecha_alta) : ""}${p.fecha_baja ? " · Baja " + fec(p.fecha_baja) : ""}`));
  // resumen de cuentas
  const k = el("div","kpis"); const kp = (t, v, s2, rojo) => { const d = el("div","kpi"); const b = el("b",null,v); if (rojo) b.style.color = "var(--red)"; d.append(el("small",null,t), b); if (s2) d.append(el("span","delta",s2)); return d; };
  if (D.K.anios.includes(anio)){ const r = D.K.resumen(p, anio); if (r.C.existe) k.append(kp("Vacaciones cuenta empresa", `${num1(r.emp.pend)} pend.`, `de ${num1(r.emp.total)} · usados ${num1(r.emp.usado)}`, r.emp.pend < 0));
    k.append(kp("Vacaciones cuenta trabajador", `${num1(r.trab.pend)} pend.`, `de ${num1(r.trab.total)} · usados ${num1(r.trab.usado)}`, r.trab.pend < 0)); }
  const HC = D.hc.filter(h => h.persona_id === p.id), saldo = HC.reduce((t, h) => t + signoHC(h), 0), anioH = HC.filter(h => h.fecha.startsWith(String(anio))).reduce((t, h) => t + signoHC(h), 0);
  k.append(kp("Bolsa de horas: saldo", (saldo > 0 ? "+" : "") + num1(saldo) + " h", `${anio}: ${(anioH > 0 ? "+" : "") + num1(anioH)} h · ${saldo > 0 ? "a favor del trabajador" : saldo < 0 ? "a favor de la empresa" : "sin saldo"}`, saldo < 0));
  doc.append(k);
  // tabla mensual
  const cols = ["Mes","Días laborables en plantilla","Días trabajados","Vacaciones (días)","Permisos (días)","Permisos (horas)","Libre disposición (días)","Bajas (días)","Horas efectivas","Bolsa del mes (h)","Bolsa acumulada (h)"];
  const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); for (const h of cols) hr.append(el("th", h === "Mes" ? null : "n", h)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"), T = { lab:0, trab:0, vac:0, permD:0, permH:0, libre:0, baja:0, hEf:0, bolsa:0 };
  let acum = HC.filter(h => h.fecha < `${anio}-01-01`).reduce((t, h) => t + signoHC(h), 0);
  for (let m = 1; m <= 12; m++){ const k0 = `${anio}-${String(m).padStart(2,"0")}-01`; const o = { lab:0, trab:0, vac:0, permD:0, permH:0, libre:0, baja:0, hEf:0, bolsa:0 };
    for (const d of diasDe(k0, finMes(k0))){ const r = diaPersona(p, d); if (r.st.e === "fuera" || !r.lab) continue; o.lab++; o.hEf += r.hEf;
      if (r.st.e === "trabaja") o.trab++; else if (r.st.e === "vac") o.vac++; else if (r.st.e === "libre") o.libre++; else if (r.st.e === "it" || r.st.e === "otras") o.baja++;
      else if (r.st.e === "perm"){ if (r.st.pm && r.st.pm.por_horas){ o.trab++; o.permH += +r.st.pm.horas || 0; } else o.permD++; } }
    o.bolsa = HC.filter(h => h.fecha.slice(0,7) === k0.slice(0,7)).reduce((t, h) => t + signoHC(h), 0); acum += o.bolsa;
    for (const x of Object.keys(T)) T[x] += o[x];
    const tr = el("tr"); const n = v => el("td","n", v ? num1(Math.round(v * 100) / 100) : ""); tr.append(el("td",null,mesLab(k0)), n(o.lab), n(o.trab), n(o.vac), n(o.permD), n(o.permH), n(o.libre), n(o.baja), n(o.hEf), n(o.bolsa), el("td","n", num1(Math.round(acum * 100) / 100))); tb.append(tr); }
  const tr = el("tr","wk"); const n = v => el("td","n", v ? num1(Math.round(v * 100) / 100) : "0"); tr.append(el("td",null,"Total"), n(T.lab), n(T.trab), n(T.vac), n(T.permD), n(T.permH), n(T.libre), n(T.baja), n(T.hEf), n(T.bolsa), el("td","n",num1(Math.round(acum * 100) / 100))); tb.append(tr);
  t.append(tb); tw.append(t); doc.append(tw);
  // detalle de permisos y bajas del año
  const dentro = (a, b) => a <= `${anio}-12-31` && (b || "9999") >= `${anio}-01-01`;
  const aus = (D.ausPor.get(p.id) || []).filter(a => a.tipo !== "Vacaciones" && dentro(a.fecha_inicio, a.fecha_fin)), pm = (D.permPor.get(p.id) || []).filter(a => dentro(a.fecha_inicio, a.fecha_fin || a.fecha_inicio));
  if (aus.length || pm.length){ doc.append(el("h4",null,"Bajas y permisos del año")); const ul = el("ul");
    for (const a of aus) ul.append(el("li",null,`${a.tipo}: ${fec(a.fecha_inicio)} – ${a.fecha_fin ? fec(a.fecha_fin) : "abierta"}${a.observaciones ? " · " + a.observaciones : ""}`));
    for (const a of pm) ul.append(el("li",null,`${esLibre(a.tipo) ? "Libre disposición" : "Permiso: " + a.tipo}: ${fec(a.fecha_inicio)}${a.por_horas ? ` · ${num1(+a.horas || 0)} h` : a.fecha_fin && a.fecha_fin !== a.fecha_inicio ? " – " + fec(a.fecha_fin) : ""}${a.observaciones ? " · " + a.observaciones : ""}`));
    doc.append(ul); }
  doc.append(el("p","hint","Días contados en días laborables de su calendario mientras está de alta. Vacaciones incluye el cierre de empresa. Los permisos por horas cuentan como día trabajado y sus horas restan de las horas efectivas. La bolsa suma las horas a favor del trabajador y resta las de a favor de la empresa y las compensadas."));
  pr.addEventListener("click", () => { const w = window.open("", "_blank"); if (!w) return toast("El navegador ha bloqueado la ventana de impresión");
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Informe ${p.nombre} ${anio}</title><style>body{font:12px system-ui,Arial,sans-serif;margin:18px;color:#222}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #ccc;padding:4px 6px}th{background:#f2f2f2;text-align:left}td.n,th.n{text-align:right}.kpis{display:flex;gap:10px;flex-wrap:wrap}.kpi{border:1px solid #ccc;border-radius:6px;padding:6px 10px}.kpi small,.kpi span{display:block;color:#666}.kpi b{font-size:16px}.hint{color:#666}tr.wk td{font-weight:700;background:#f7f7f7}</style></head><body>${doc.innerHTML}<p style="margin-top:40px">Firma del trabajador: ______________________ &nbsp;&nbsp; Firma de la empresa: ______________________</p></body></html>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300); });
  return box;
}
// Bolsa de horas: a favor del trabajador (+), a favor de la empresa (−) y compensadas (−)
const TIPOS_HC = ["A favor del trabajador","A favor de la empresa","Compensadas"];
const signoHC = h => h.tipo === "A favor del trabajador" ? +h.horas : -(+h.horas);
function tarjetaHoras(p, ed, tras){
  const D = R.data, X = D.hc.filter(h => h.persona_id === p.id).sort((a, b) => a.fecha < b.fecha ? 1 : -1);
  const box = el("div"); const fld = (lab, n) => { const x = el("div","f"); x.append(el("label",null,lab), n); return x; };
  const saldo = X.reduce((t, h) => t + signoHC(h), 0), y = hoyKey.slice(0,4), anio = X.filter(h => h.fecha.slice(0,4) === y).reduce((t, h) => t + signoHC(h), 0);
  const k = el("div","kpis"); const kp = (t, v, s, rojo) => { const d = el("div","kpi"); const b = el("b",null,v); if (rojo) b.style.color = "var(--red)"; d.append(el("small",null,t), b); if (s) d.append(el("span","delta",s)); return d; };
  k.append(kp("Saldo de horas", (saldo > 0 ? "+" : "") + num1(saldo) + " h", saldo > 0 ? "a favor del trabajador" : saldo < 0 ? "a favor de la empresa" : "sin horas pendientes", saldo < 0), kp(`Movimiento ${y}`, (anio > 0 ? "+" : "") + num1(anio) + " h", `${X.length} apunte${X.length === 1 ? "" : "s"} en total`));
  box.append(k);
  if (X.length){ const tw = el("div","tblwrap"); const t = el("table","tbl"); const hr = el("tr"); for (const x of ["Fecha","Tipo","Horas","Comentario", ed ? "" : null].filter(x => x !== null)) hr.append(el("th", x === "Horas" ? "n" : null, x)); t.append(el("thead")); t.tHead.append(hr);
    const tb = el("tbody"); for (const h of X){ const tr = el("tr"); const v = signoHC(h); const tdv = el("td","n",(v > 0 ? "+" : "") + num1(v)); tdv.style.color = v < 0 ? "var(--red)" : COL_H;
      tr.append(el("td",null,fec(h.fecha)), el("td",null,h.tipo), tdv, el("td",null,h.observaciones || ""));
      if (ed){ const td = el("td"); const x = el("button","btn small","Eliminar"); x.type = "button"; x.addEventListener("click", async () => { if (!confirm("¿Eliminar este apunte de horas?")) return; const q = await sch().from("horas_compensar").delete().eq("id", h.id); if (q.error) return toast("No se ha podido eliminar"); toast("Apunte eliminado"); tras(); }); td.append(x); tr.append(td); }
      tb.append(tr); } t.append(tb); tw.append(t); box.append(tw); }
  else box.append(el("p","hint","Sin horas apuntadas."));
  if (ed){
    const d = el("input"); d.type = "date"; d.value = hoyKey; const tp = el("select"); for (const x of TIPOS_HC) tp.append(new Option(x, x));
    const hn = el("input"); hn.type = "number"; hn.min = "0"; hn.step = "0.25"; hn.placeholder = "Ej.: 1,5"; const ob = el("input"); ob.placeholder = "Motivo o comentario";
    const g = el("div","f2"); g.append(fld("Día", d), fld("Tipo", tp), fld("Horas", hn), fld("Comentario", ob));
    const b = el("button","btn small primary","Apuntar horas"); b.type = "button";
    b.addEventListener("click", async () => { if (!d.value) return d.focus(); const v = +String(hn.value).replace(",", "."); if (!(v > 0)) return toast("Pon las horas (más de 0)");
      const q = await sch().from("horas_compensar").insert({ persona_id:p.id, fecha:d.value, tipo:tp.value, horas:v, observaciones:ob.value.trim() || null });
      if (q.error){ console.error(q.error); return toast("No se han podido guardar las horas"); } toast("Horas apuntadas"); tras(); });
    const fb = el("div"); fb.style.cssText = "border-top:1px solid var(--line);margin-top:8px;padding-top:8px"; fb.append(el("b",null,"Apuntar horas"), g, b,
      el("p","hint","A favor del trabajador: horas trabajadas de más (suman a las horas efectivas de ese día). A favor de la empresa: horas que el trabajador debe (restan). Compensadas: horas de la bolsa que el trabajador disfruta (restan ese día y bajan el saldo).")); box.append(fb);
  }
  return box;
}

// ---------- 2 · Evolución de la plantilla por departamento (personas / horas efectivas) ----------
function tabEvolucion(box){
  const D = R.data, hoy = hoyKey;
  const F = R.fv || (R.fv = { escala:"mes", desde:null, hasta:hoy.slice(0,7), medidas:["total"], horas:"si", vinculo:"", cerrados:null, nivel:2 });
  F.medidas = (Array.isArray(F.medidas) ? F.medidas : []).filter(k => MED.some(m => m[0] === k)); if (!F.medidas.length) F.medidas = ["total"]; if (F.horas !== "no") F.horas = "si";
  const MS = MED.filter(m => F.medidas.includes(m[0])), conH = F.horas === "si";
  if (!F.desde){ const d = new Date(hoy + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 11); F.desde = d.toISOString().slice(0,7); }
  const c = el("div","ctrl");
  const iD = el("input"); iD.type = "month"; iD.value = F.desde; iD.addEventListener("change", () => { if (iD.value) { F.desde = iD.value; render(); } });
  const iH = el("input"); iH.type = "month"; iH.value = F.hasta; iH.addEventListener("change", () => { if (iH.value) { F.hasta = iH.value; render(); } });
  const sm = ddMulti(ctx.ui, "evo-dato", "Dato", MED.map(([v, l]) => ({ v, l })), F.medidas, n => { const all = MED.map(m => m[0]), v = all.filter(k => n.includes(k)); F.medidas = !n.length ? all : v.length ? v : ["total"]; render(); }, render);
  { const bt = sm.querySelector(".ddb"); bt.textContent = bt.textContent.replace(/^Dato: /, ""); const q = sm.querySelector(".ddp input[type=search]"); if (q) q.remove(); }
  c.append(flCtrl("Escala", segCtrl(F, "escala", [["mes","Meses"],["semana","Semanas"]])), flCtrl("Desde", iD), flCtrl("Hasta", iH), flCtrl("Dato", sm), flCtrl("Horas efectivas", segCtrl(F, "horas", [["si","Ver"],["no","Ocultar"]])), flCtrl("Vínculo", segCtrl(F, "vinculo", [["","Todos"],["Nómina","Nómina"],["ETT","ETT"]])));
  const P = periodosMS(F.escala, F.desde, F.hasta).filter(x => !x.futuro);
  if (P.length > 160){ box.append(c, el("div","card empty","Demasiados periodos: acorta el rango de fechas.")); return; }
  buscadorTrab(c, F);
  const base = D.personas.filter(p => (!F.vinculo || p.tipo_vinculo === F.vinculo) && coincideTrab(F, p));
  const H0 = hojas(base, P);
  const okPk = filtrosPuesto(c, F, H0.map(h => h.pk), flCtrl, false, "evo");
  const H = H0.filter(h => okPk(h.pk) && h.v.some(o => o.total > 0));
  const nodos = arbolHojas(H); if (!F.cerrados) F.cerrados = new Set(nodos.filter(n => n.nivel === 2).map(n => n.key));
  ctrlArbol(c, F, nodos); box.append(c);
  if (conH){ const ley = el("p","hint"); ley.style.margin = "0 0 6px"; const sw = el("span",null,"horas efectivas"); sw.style.cssText = `color:${COL_H};font-weight:700`; ley.append("Leyenda: ", el("b",null,"personas"), " / ", sw, MS.length > 1 ? " (columna «Horas» de cada periodo)" : ""); box.append(ley); }
  const dual = conH && MS.length === 1, extraH = conH && MS.length > 1, cols = MS.length + (extraH ? 1 : 0);
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl fija"); t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,"Sección › departamento › puesto")); t.append(el("thead")); t.tHead.append(hr);
  if (cols === 1) for (const x of P) hr.append(el("th","n",x.lab));
  else { const h2 = el("tr"); h2.append(el("th")); for (const x of P){ const th = el("th",null,x.lab); th.colSpan = cols; th.style.cssText = "text-align:center;border-left:1px solid var(--line)"; hr.append(th);
      MS.forEach(([k], i) => { const s = el("th","n",MED_CORTO[k]); if (!i) s.style.borderLeft = "1px solid var(--line)"; h2.append(s); });
      if (extraH){ const s = el("th","n","Horas"); s.style.color = COL_H; h2.append(s); } } t.tHead.append(h2); }
  const tb = el("tbody");
  const celdas = (tr, Hn) => P.forEach((x, i) => { MS.forEach(([k], j) => { const td = el("td","n", fmt1(sumaH(Hn, i, k)));
      if (dual){ const hh = el("span",null," / " + fmtH(sumaH(Hn, i, "hEf"))); hh.style.color = COL_H; td.append(hh); td.style.whiteSpace = "nowrap"; }
      if (cols > 1 && !j) td.style.borderLeft = "1px solid var(--line)"; tr.append(td); });
    if (extraH){ const td = el("td","n", fmtH(sumaH(Hn, i, "hEf"))); td.style.color = COL_H; tr.append(td); } });
  const fila = (n, txt, Hn, cls) => { const tr = el("tr", cls || (!n || n.nivel === 0 ? "wk" : null)); const td = el("td",null,txt); if (n){ celdaArbol(n, F, td); if (n.nivel === 1) td.style.fontWeight = "700"; if (n.nivel === 2) td.style.fontWeight = "500"; } tr.append(td);
    celdas(tr, Hn);
    if (n){ tr.style.cursor = "pointer"; if (n.persona){ tr.title = "Trabajar sobre este trabajador (Introducción de datos)"; tr.addEventListener("click", () => { R.selP = n.persona.id; R.tabD = "plantilla"; render(); }); } else { tr.title = "Pulsa para agrupar o desplegar"; tr.addEventListener("click", () => alternar(n, F)); } }
    tb.append(tr); };
  for (const n of nodos) if (F.q || visibleNodo(n, F)) fila(n, n.persona ? n.txt + (n.persona.tipo_vinculo === "ETT" ? " · ETT" : "") : n.txt, n.H);
  if (H.length){ fila(null, "Total", H);
    if (conH){ const fx = (txt, f, col) => { const tr = el("tr","wk"); tr.append(el("td",null,txt)); P.forEach((x, i) => { const td = el("td","n", f(i)); td.colSpan = cols; if (cols > 1){ td.style.textAlign = "center"; td.style.borderLeft = "1px solid var(--line)"; } if (col) td.style.color = col; tr.append(td); }); tb.append(tr); };
      fx("Horas efectivas", i => fmtH(sumaH(H, i, "hEf")), COL_H); fx("Horas disponibles (activos)", i => fmtH(sumaH(H, i, "hDisp"))); fx("% de actividad", i => pctA(sumaH(H, i, "hEf"), sumaH(H, i, "hDisp"))); } }
  else { const tr = el("tr"); const x = el("td","empty","No hay personas en ese periodo."); x.colSpan = P.length * cols + 1; tr.append(x); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",`${MS.map(m => m[1]).join(", ")}: media de cada ${F.escala === "mes" ? "mes" : "semana"} ponderada por días naturales (quien entra el día 16 de un mes de 30 días cuenta 0,5; en el periodo en curso los días que faltan se cuentan con las fechas ya registradas).${conH ? " Horas efectivas: suma del periodo (jornada del calendario en los días laborables trabajados, menos permisos por horas, con la bolsa de horas). % de actividad = horas efectivas / horas disponibles de las personas activas (las que no están de baja), así que las vacaciones, permisos y libre disposición bajan el %." : ""} Quien reparte su tiempo entre puestos cuenta en cada uno por su parte. Pulsa un trabajador para trabajar sobre él.`));
}

// ---------- 3 · Evolución de la plantilla por trabajador (cuadrante) ----------
// selección propia de trabajadores (vista personal), guardada en el navegador
const selTrab = () => { try { return new Set(JSON.parse(localStorage.getItem("b10.trab.sel") || "[]")); } catch(e){ return new Set(); } };
const guardaSelTrab = S => { try { localStorage.setItem("b10.trab.sel", JSON.stringify([...S])); } catch(e){} };
const COD_EST = { vac:["V","#E53935","#fff"], cierre:["C","#B71C1C","#fff"], it:["IT","#FFE082","#5D4300"], otras:["B","#FFFF00","#3A3A00"], perm:["P","#FFCC80","#5A3000"], libre:["LD","#FFCC80","#5A3000"] };
function codigoDia(r){
  if (r.st.e === "fuera") return { k:"fuera" };
  if (r.st.e === "trabaja" || (r.st.e === "perm" && r.st.pm && r.st.pm.por_horas)) return r.lab ? { k:"trab", pks:r.rep, ph:r.st.e === "perm" } : { k:"nolab" };
  if (!r.lab) return { k:"nolab" };
  return { k: r.st.cierre ? "cierre" : r.st.e };
}
function irPuesto(id){
  R.tabD = "estructura"; R.hlPuesto = id; if (R.fes){ R.fes.cerrados = new Set(); R.fes.nivel = 2; } render();
  setTimeout(() => { const tr = document.querySelector(`tr[data-pu="${id}"]`); if (tr) tr.scrollIntoView({ block:"center" }); const pu = R.data.puestoPor.get(id); if (pu && puede()) editarPuesto(pu); }, 60);
}
// ---------- Informe de vacaciones del mes (para los encargados): PDF u hoja de Excel por departamento ----------
// Todos los trabajadores de los puestos elegidos (nómina y ETT), día a día del mes: V en rojo = vacaciones; al final,
// personas disponibles por día de cada puesto y del departamento. Un departamento por página (PDF) u hoja (Excel).
const COD_INF = { vac:"V", cierre:"C", it:"IT", otras:"B", perm:"P", libre:"LD" };
const DS_INF = ["D","L","M","X","J","V","S"];
function datosInformeVac(mes, sec, sel){
  const D = R.data, ini = mes + "-01", dias = diasDe(ini, finMes(ini)), deps = new Map();
  for (const p of D.personas){ const pk = pkPrincipal(p); if (sec && (pk.clas || "") !== sec) continue; if (!sel.has(pk.k)) continue;
    const cel = dias.map(d => { const r = diaPersona(p, d); if (r.st.e === "fuera") return { c:"—", fuera:true, lab:false };
      const k = r.st.cierre ? "cierre" : r.st.e, disp = r.lab && (r.st.e === "trabaja" || ((r.st.e === "perm" || r.st.e === "libre") && r.st.pm && r.st.pm.por_horas));
      return { c: r.lab && k !== "trabaja" ? COD_INF[k] || "" : "", k, lab:r.lab, disp }; });
    if (cel.every(x => x.fuera)) continue;
    const dep = pk.dep || "Sin departamento", pue = pk.pue || "Sin puesto";
    if (!deps.has(dep)) deps.set(dep, new Map()); const P = deps.get(dep); if (!P.has(pue)) P.set(pue, []);
    P.get(pue).push({ p, ab:pk.ab || "", cel, nV: cel.filter(x => x.lab && x.k === "vac").length }); }
  const orden = (a, b) => /^Sin /.test(a) ? 1 : /^Sin /.test(b) ? -1 : a.localeCompare(b, "es");
  return { mes, sec, dias, deps:[...deps.keys()].sort(orden).map(dep => { const P = deps.get(dep);
    const pues = [...P.keys()].sort(orden).map(pue => { const L = P.get(pue).sort((a, b) => a.p.nombre.localeCompare(b.p.nombre, "es"));
      return { pue, L, disp: dias.map((d, i) => L.filter(x => x.cel[i].disp).length) }; });
    return { dep, pues, disp: dias.map((d, i) => sum(pues, u => u.disp[i])), plant: dias.map((d, i) => sum(pues, u => u.L.filter(x => !x.cel[i].fuera).length)) }; }) };
}
const mesLargo = m => new Date(Date.UTC(+m.slice(0,4), +m.slice(5,7) - 1, 1)).toLocaleDateString("es-ES", { month:"long", year:"numeric", timeZone:"UTC" });
const labLab = d => !R.data.K.laborable(d, "planta");
// filas comunes a PDF y Excel: { t:"pue"|"per"|"tot", nombre, ab, cel[], fin }
function filasInforme(X, Dp){
  const out = [], varios = Dp.pues.length > 1;
  for (const u of Dp.pues){ out.push({ t:"pue", nombre:`${u.pue} (${u.L.length})` });
    for (const x of u.L) out.push({ t:"per", nombre:x.p.nombre + (x.p.tipo_vinculo === "ETT" ? " · ETT" : ""), ab:x.ab, cel:x.cel, fin:x.nV || "" });
    if (varios) out.push({ t:"tot", nombre:`Disponibles ${u.pue}`, ab:"", cel:u.disp.map((v, i) => ({ c:String(v) })), fin:"" }); }
  out.push({ t:"tot", nombre:`Total disponibles ${Dp.dep}`, ab:"", cel:Dp.disp.map(v => ({ c:String(v) })), fin:"", fuerte:true });
  out.push({ t:"tot", nombre:"Plantilla del día", ab:"", cel:Dp.plant.map(v => ({ c:String(v) })), fin:"" });
  return out;
}
let cargaPdfInf = null;
function pdfLibInf(){
  if (window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API.autoTable) return Promise.resolve();
  const una = u => new Promise((ok, ko) => { const s = document.createElement("script"); s.src = u; s.onload = ok; s.onerror = () => { s.remove(); ko(); }; document.head.append(s); });
  const dos = base => una(`${base}/jspdf@2.5.1/dist/jspdf.umd.min.js`).then(() => una(`${base}/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js`));
  if (!cargaPdfInf) cargaPdfInf = dos("https://cdn.jsdelivr.net/npm").catch(() => dos("https://unpkg.com")).catch(() => { cargaPdfInf = null; throw new Error("No se ha podido cargar la librería de PDF"); });
  return cargaPdfInf;
}
const COL_INF = { V:[229,57,53,255,255,255], C:[183,28,28,255,255,255], IT:[255,224,130,93,67,0], B:[255,255,0,58,58,0], P:[255,204,128,90,48,0], LD:[255,204,128,90,48,0] };
async function informeVacPdf(X){
  try { await pdfLibInf(); } catch(e){ return toast(e.message); }
  const doc = new window.jspdf.jsPDF({ orientation:"landscape", unit:"mm", format:"a4" }), W = 297, M = 8, nD = X.dias.length;
  const titulo = `Vacaciones ${X.sec || ""} · ${mesLargo(X.mes)}`.replace("  ", " ");
  X.deps.forEach((Dp, di) => {
    if (di) doc.addPage();
    doc.setFont("helvetica","bold"); doc.setFontSize(13); doc.setTextColor(23,55,93); doc.text(`${titulo} · ${Dp.dep}`, M, 11);
    doc.setFont("helvetica","normal"); doc.setFontSize(7.5); doc.setTextColor(90,90,90);
    doc.text(`V = vacaciones (rojo) · C = cierre de empresa · IT = baja IT · B = otra baja · P = permiso · LD = libre disposición · gris = no laborable · — = sin alta. Generado el ${fec(hoyKey)}.`, M, 16);
    const F = filasInforme(X, Dp), anchoDia = (W - 2 * M - 46 - 9 - 9) / nD;
    const head = [["Trabajador", "Pto", ...X.dias.map(d => `${DS_INF[new Date(d + "T00:00:00Z").getUTCDay()]}\n${d.slice(8,10)}`), "Días V"]];
    const body = F.map(f => f.t === "pue" ? [{ content:f.nombre, colSpan:nD + 3 }] : [f.nombre, f.ab, ...f.cel.map(c => c.c), String(f.fin)]);
    doc.autoTable({ head, body, startY:19, margin:{ left:M, right:M }, theme:"grid",
      styles:{ fontSize:6.5, cellPadding:0.7, halign:"center", valign:"middle", lineColor:[200,200,200], lineWidth:0.1, textColor:[30,30,30] },
      headStyles:{ fillColor:[23,55,93], textColor:255, fontStyle:"bold", fontSize:6.3 },
      columnStyles:{ 0:{ halign:"left", cellWidth:46 }, 1:{ cellWidth:9 }, [nD + 2]:{ cellWidth:9, fontStyle:"bold" }, ...Object.fromEntries(X.dias.map((d, i) => [i + 2, { cellWidth:anchoDia }])) },
      didParseCell: h => { const f = F[h.row.index], ci = h.column.index, dia = ci >= 2 && ci < nD + 2 ? X.dias[ci - 2] : null;
        if (h.section === "head"){ if (dia && labLab(dia)) h.cell.styles.fillColor = [90,110,140]; return; }
        if (f.t === "pue"){ h.cell.styles.fillColor = [141,179,226]; h.cell.styles.textColor = 255; h.cell.styles.fontStyle = "bold"; h.cell.styles.halign = "left"; return; }
        if (f.t === "tot"){ h.cell.styles.fillColor = [217,217,217]; h.cell.styles.fontStyle = "bold"; if (dia && labLab(dia)){ h.cell.text = [""]; } return; }
        if (!dia) return; const c = f.cel[ci - 2];
        if (COL_INF[c.c]){ const k = COL_INF[c.c]; h.cell.styles.fillColor = k.slice(0,3); h.cell.styles.textColor = k.slice(3); h.cell.styles.fontStyle = "bold"; }
        else if (!c.lab) h.cell.styles.fillColor = [235,235,235]; } });
    doc.setFontSize(7); doc.setTextColor(140,140,140); doc.text(`APP B10 · ${di + 1} / ${X.deps.length}`, W - M, 205, { align:"right" });
  });
  doc.save(`Vacaciones_${(X.sec || "todas").replace(/\./g, "")}_${X.mes}.pdf`);
}
async function informeVacXlsx(X){
  const wb = XLSX.utils.book_new(), nD = X.dias.length, E = XL_EST, rgb = a => a.slice(0,3).map(v => v.toString(16).padStart(2,"0")).join("").toUpperCase();
  const st = (fill, font, al) => ({ ...(fill ? { fill:{ patternType:"solid", fgColor:{ rgb:fill } } } : {}), font:{ name:"Calibri", sz:9, ...(font || {}) }, alignment:{ horizontal:"center", vertical:"center", wrapText:true, ...(al || {}) },
    border:{ top:{ style:"thin", color:{ rgb:"C8C8C8" } }, bottom:{ style:"thin", color:{ rgb:"C8C8C8" } }, left:{ style:"thin", color:{ rgb:"C8C8C8" } }, right:{ style:"thin", color:{ rgb:"C8C8C8" } } } });
  const usados = new Set();
  for (const Dp of X.deps){
    const F = filasInforme(X, Dp), A = [[`Vacaciones ${X.sec || ""} · ${mesLargo(X.mes)} · ${Dp.dep}`], ["V = vacaciones (rojo) · C = cierre · IT = baja IT · B = otra baja · P = permiso · LD = libre disposición · gris = no laborable · — = sin alta"],
      ["Trabajador", "Pto", ...X.dias.map(d => `${DS_INF[new Date(d + "T00:00:00Z").getUTCDay()]}\n${d.slice(8,10)}`), "Días V"]];
    for (const f of F) A.push(f.t === "pue" ? [f.nombre] : [f.nombre, f.ab, ...f.cel.map(c => f.t === "tot" ? +c.c : c.c), f.fin === "" ? "" : +f.fin]);
    const ws = XLSX.utils.aoa_to_sheet(A); ws["!estilado"] = true;
    ws["!cols"] = [{ wch:30 }, { wch:6 }, ...X.dias.map(() => ({ wch:4.3 })), { wch:7 }]; ws["!rows"] = [{ hpt:20 }, {}, { hpt:26 }];
    ws["!merges"] = [{ s:{ r:0, c:0 }, e:{ r:0, c:nD + 2 } }, { s:{ r:1, c:0 }, e:{ r:1, c:nD + 2 } }];
    const put = (r, c, s) => { const a = XLSX.utils.encode_cell({ r, c }); if (!ws[a]) ws[a] = { t:"s", v:"" }; ws[a].s = s; };
    put(0, 0, { font:{ name:"Calibri", sz:13, bold:true, color:{ rgb:"17375D" } } }); put(1, 0, { font:{ name:"Calibri", sz:8, color:{ rgb:"666666" } } });
    for (let c = 0; c < nD + 3; c++){ const dia = c >= 2 && c < nD + 2 ? X.dias[c - 2] : null; put(2, c, st(dia && labLab(dia) ? "5A6E8C" : "17375D", { bold:true, color:{ rgb:"FFFFFF" } }, c === 0 ? { horizontal:"left" } : null)); }
    F.forEach((f, i) => { const r = i + 3;
      if (f.t === "pue"){ ws["!merges"].push({ s:{ r, c:0 }, e:{ r, c:nD + 2 } }); for (let c = 0; c < nD + 3; c++) put(r, c, st("8DB3E2", { bold:true, color:{ rgb:"FFFFFF" } }, { horizontal:"left" })); return; }
      for (let c = 0; c < nD + 3; c++){ const dia = c >= 2 && c < nD + 2 ? X.dias[c - 2] : null, cel = dia ? f.cel[c - 2] : null;
        if (f.t === "tot"){ if (dia && labLab(dia)){ const a = XLSX.utils.encode_cell({ r, c }); ws[a] = { t:"s", v:"" }; } put(r, c, st("D9D9D9", { bold:true }, c === 0 ? { horizontal:"left" } : null)); continue; }
        const k = cel && COL_INF[cel.c]; put(r, c, k ? st(rgb(k), { bold:true, color:{ rgb:rgb(k.slice(3)) } }) : st(cel && !cel.lab ? "EBEBEB" : null, c === nD + 2 ? { bold:true } : null, c === 0 ? { horizontal:"left" } : null)); } });
    ws["!freeze"] = { xSplit:2, ySplit:3 }; ws["!views"] = [{ state:"frozen", xSplit:2, ySplit:3 }];
    let nom = Dp.dep.replace(/[\\/?*\[\]:]/g, " ").slice(0, 31) || "Hoja"; while (usados.has(nom)) nom = nom.slice(0, 28) + "_" + usados.size; usados.add(nom);
    XLSX.utils.book_append_sheet(wb, ws, nom);
  }
  await saveXlsx(wb, `Vacaciones_${(X.sec || "todas").replace(/\./g, "")}_${X.mes}.xlsx`);
}
function dialogoInformeVac(F){
  let dlg = document.getElementById("dlgInfVac"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgInfVac"; dlg.style.maxWidth = "620px"; dlg.style.width = "92vw"; document.body.append(dlg);
  const S = { mes:(F.escala === "dia" ? F.dDesde : hoyKey).slice(0,7), sec:"M.O.D", sel:null };
  const todos = R.data.personas.filter(p => !p.fecha_baja || p.fecha_baja >= S.mes + "-01").map(pkPrincipal);
  const dibuja = () => {
    dlg.textContent = ""; dlg.append(el("h2",null,"Informe de vacaciones"), el("p","sub","Todos los trabajadores (nómina y ETT) de los puestos elegidos, día a día del mes, con las vacaciones en rojo y las personas disponibles cada día. Un departamento por página u hoja."));
    const c = el("div","ctrl"); c.style.margin = "0 0 10px";
    const im = el("input"); im.type = "month"; im.value = S.mes; im.addEventListener("change", () => { if (im.value){ S.mes = im.value; } });
    const ss = el("select"); for (const [v, l] of [["M.O.D","M.O.D"],["M.O.I","M.O.I"],["M.O.E","M.O.E"],["","Todas"]]) ss.append(new Option(l, v)); ss.value = S.sec; ss.addEventListener("change", () => { S.sec = ss.value; S.sel = null; dibuja(); });
    c.append(flCtrl("Mes", im), flCtrl("Sección", ss)); dlg.append(c);
    const pks = new Map(); for (const pk of todos) if (!S.sec || (pk.clas || "") === S.sec) pks.set(pk.k, pk);
    const deps = new Map(); for (const pk of pks.values()){ const d = pk.dep || "Sin departamento"; if (!deps.has(d)) deps.set(d, new Map()); deps.get(d).set(pk.k, pk); }
    if (!S.sel){ const fil = [...pks.values()].filter(pk => (!F.fdM || !F.fdM.length || F.fdM.includes(pk.dep || "Sin departamento")) && (!F.fpM || !F.fpM.length || F.fpM.includes(pk.pue || "Sin puesto")));
      S.sel = new Set((fil.length ? fil : [...pks.values()]).map(pk => pk.k)); }
    const box = el("div"); box.style.cssText = "max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px 12px;margin-bottom:10px";
    const tg = el("div"); tg.style.cssText = "display:flex;gap:8px;margin-bottom:6px";
    const bt = el("button","btn small","Marcar todos"); bt.type = "button"; bt.addEventListener("click", () => { S.sel = new Set(pks.keys()); dibuja(); });
    const bn = el("button","btn small","Ninguno"); bn.type = "button"; bn.addEventListener("click", () => { S.sel = new Set(); dibuja(); }); tg.append(bt, bn); box.append(tg);
    for (const d of [...deps.keys()].sort((a, b) => a.localeCompare(b, "es"))){ const P = deps.get(d), ks = [...P.keys()], n = ks.filter(k => S.sel.has(k)).length;
      const lb = el("label"); lb.style.cssText = "display:block;font-weight:700;margin-top:6px"; const ck = el("input"); ck.type = "checkbox"; ck.checked = n === ks.length; ck.indeterminate = n > 0 && n < ks.length;
      ck.addEventListener("change", () => { for (const k of ks) ck.checked ? S.sel.add(k) : S.sel.delete(k); dibuja(); }); lb.append(ck, " " + d); box.append(lb);
      for (const [k, pk] of [...P.entries()].sort((a, b) => (a[1].pue || "").localeCompare(b[1].pue || "", "es"))){ const l2 = el("label"); l2.style.cssText = "display:inline-block;margin:2px 14px 2px 22px";
        const c2 = el("input"); c2.type = "checkbox"; c2.checked = S.sel.has(k); c2.addEventListener("change", () => { c2.checked ? S.sel.add(k) : S.sel.delete(k); dibuja(); }); l2.append(c2, ` ${pk.pue || "Sin puesto"}${pk.ab && pk.ab !== "—" ? ` (${pk.ab})` : ""}`); box.append(l2); } }
    dlg.append(box);
    const acts = el("div","actions"), gen = async fmt => { if (!S.sel.size) return toast("Elige al menos un puesto"); const X = datosInformeVac(S.mes, S.sec, S.sel);
      if (!X.deps.length) return toast("No hay trabajadores en esos puestos ese mes"); fmt === "pdf" ? await informeVacPdf(X) : await informeVacXlsx(X); };
    const bp = el("button","btn primary","Descargar PDF"); bp.type = "button"; bp.addEventListener("click", () => gen("pdf"));
    const bx = el("button","btn","Descargar Excel"); bx.type = "button"; bx.addEventListener("click", () => gen("xlsx"));
    const cl = el("button","btn","Cerrar"); cl.type = "button"; cl.addEventListener("click", () => dlg.close()); acts.append(cl, bx, bp); dlg.append(acts);
  };
  dibuja(); dlg.showModal();
}
function tabTrabajador(box){
  const D = R.data, hoy = hoyKey;
  const F = R.ft || (R.ft = { escala:"dia", dDesde:hoy.slice(0,8) + "01", dHasta:finMes(hoy.slice(0,8) + "01"), desde:null, hasta:hoy.slice(0,7), vinculo:"", q:"", horas:"si" });
  if (!F.desde){ const d = new Date(hoy + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 5); F.desde = d.toISOString().slice(0,7); }
  const conH = F.horas !== "no";
  const c = el("div","ctrl");
  c.append(flCtrl("Escala", segCtrl(F, "escala", [["dia","Días"],["semana","Semanas"],["mes","Meses"]])));
  if (F.escala === "dia"){ const a = el("input"); a.type = "date"; a.value = F.dDesde; a.addEventListener("change", () => { if (a.value){ F.dDesde = a.value; if (F.dHasta < a.value) F.dHasta = a.value; render(); } });
    const b = el("input"); b.type = "date"; b.value = F.dHasta; b.addEventListener("change", () => { if (b.value){ F.dHasta = b.value; render(); } }); c.append(flCtrl("Desde", a), flCtrl("Hasta", b)); }
  else { const a = el("input"); a.type = "month"; a.value = F.desde; a.addEventListener("change", () => { if (a.value){ F.desde = a.value; render(); } });
    const b = el("input"); b.type = "month"; b.value = F.hasta; b.addEventListener("change", () => { if (b.value){ F.hasta = b.value; render(); } }); c.append(flCtrl("Desde", a), flCtrl("Hasta", b)); }
  c.append(flCtrl("Horas", segCtrl(F, "horas", [["si","Ver"],["no","Ocultar"]])), flCtrl("Vínculo", segCtrl(F, "vinculo", [["","Todos"],["Nómina","Nómina"],["ETT","ETT"]])));
  buscadorTrab(c, F);
  // periodos
  let P;
  if (F.escala === "dia"){ const a = F.dDesde <= F.dHasta ? F.dDesde : F.dHasta, b = F.dDesde <= F.dHasta ? F.dHasta : F.dDesde; const DS = ["D","L","M","X","J","V","S"];
    P = diasDe(a, b).map(k => ({ lab:`${DS[new Date(k + "T00:00:00Z").getUTCDay()]} ${k.slice(8,10)}/${k.slice(5,7)}`, ini:k, fin:k, dias:[k] }));
    if (P.length > 93){ box.append(c, el("div","card empty","Como mucho 93 días en la escala de días: acorta el rango o usa semanas o meses.")); return; } }
  else { P = periodosMS(F.escala, F.desde, F.hasta).filter(x => !x.futuro); if (P.length > 160){ box.append(c, el("div","card empty","Demasiados periodos: acorta el rango de fechas.")); return; } }
  // filtros: sección, departamentos y puestos (varios a la vez), bajas IT y selección propia de trabajadores
  const ORDS = ["M.O.E","M.O.I","M.O.D"], secDe = pk => pk.clas || "Sin sección", depDe = pk => pk.dep || "Sin departamento", pueDe = pk => pk.pue || "Sin puesto";
  for (const k of ["fsM","fdM","fpM"]) if (!Array.isArray(F[k])) F[k] = [];
  const selT = selTrab(); F.ver = F.ver || "todos"; F.it = F.it || "ver";
  const base = D.personas.filter(p => (!F.vinculo || p.tipo_vinculo === F.vinculo) && coincideTrab(F, p));
  const pks0 = base.map(pkPrincipal), enS = pk => !F.fsM.length || F.fsM.includes(secDe(pk)), enD = pk => !F.fdM.length || F.fdM.includes(depDe(pk)), enP = pk => !F.fpM.length || F.fpM.includes(pueDe(pk));
  const opc = vals => [...new Set(vals)].sort((a, b) => a.localeCompare(b, "es")).map(v => ({ v, l:v }));
  const dd = (id, lab, opts, key) => { const w = ddMulti(ctx.ui, id, lab, opts, F[key], n => { F[key] = n; render(); }, render); const bt = w.querySelector(".ddb"); bt.textContent = bt.textContent.replace(new RegExp("^" + lab + ": "), ""); return flCtrl(lab, w); };
  c.append(dd("trab-sec", "Sección", [...new Set(pks0.map(secDe))].sort((a, b) => ((ORDS.indexOf(a) + 9) % 9) - ((ORDS.indexOf(b) + 9) % 9)).map(v => ({ v, l:v })), "fsM"),
    dd("trab-dep", "Departamento", opc(pks0.filter(enS).map(depDe)), "fdM"), dd("trab-pue", "Puesto", opc(pks0.filter(pk => enS(pk) && enD(pk)).map(pueDe)), "fpM"),
    flCtrl("Bajas IT", segCtrl(F, "it", [["ver","Ver"],["ocultar","Ocultar"]])),
    flCtrl(`Trabajadores (${selT.size} marcados)`, segCtrl(F, "ver", [["todos","Todos"],["sel","Solo los marcados"]])));
  if (F.fsM.length || F.fdM.length || F.fpM.length){ const qb = el("button","btn small","Quitar filtros"); qb.type = "button"; qb.style.alignSelf = "flex-end"; qb.addEventListener("click", () => { F.fsM = []; F.fdM = []; F.fpM = []; render(); }); c.append(qb); }
  { const bi = el("button","btn small","Informe de vacaciones"); bi.type = "button"; bi.style.alignSelf = "flex-end"; bi.title = "PDF o Excel del mes con las vacaciones de los puestos que elijas, para los encargados"; bi.addEventListener("click", () => dialogoInformeVac(F)); c.append(bi); }
  box.append(c);
  // cálculo por persona y día
  const filas = [];
  for (const p of base){ const pk = pkPrincipal(p); if (!(enS(pk) && enD(pk) && enP(pk))) continue; if (F.ver === "sel" && !selT.has(p.id)) continue;
    const R2 = P.map(x => x.dias.map(d => diaPersona(p, d)));
    if (!R2.some(dd => dd.some(r => r.st.e !== "fuera"))) continue;
    // ocultar IT: quien ha estado de baja IT todos sus días laborables del periodo
    if (F.it === "ocultar"){ const L = R2.flat().filter(r => r.lab && r.st.e !== "fuera"); if (L.length && L.every(r => r.st.e === "it")) continue; }
    filas.push({ p, pk, R2 }); }
  const ordC = k => ORDS.includes(k) ? ORDS.indexOf(k) : 9;
  filas.sort((a, b) => ordC(a.pk.clas) - ordC(b.pk.clas) || depDe(a.pk).localeCompare(depDe(b.pk), "es") || pueDe(a.pk).localeCompare(pueDe(b.pk), "es") || a.p.nombre.localeCompare(b.p.nombre, "es"));
  // leyenda
  const ley = el("div","vac-ley"); ley.style.margin = "0 0 8px";
  const chip = (txt, bg, fg) => { const s = el("span",null,txt); s.style.cssText = `display:inline-block;min-width:22px;padding:1px 5px;border-radius:4px;font-size:11px;font-weight:700;text-align:center;background:${bg};color:${fg}`; return s; };
  for (const [k, l] of [["vac","Vacaciones"],["cierre","Cierre de empresa"],["it","Baja IT"],["otras","Otra baja / excedencia"],["perm","Permiso"],["libre","Libre disposición"]]){ const [t, bg, fg] = COD_EST[k]; const s = el("span"); s.append(chip(t, bg, fg), " " + l); ley.append(s); }
  { const s = el("span"); s.append(chip(" ", "var(--surface-2)", "var(--ink-3)"), " No laborable"); ley.append(s); const s2 = el("span"); s2.append(chip("Ab", "transparent", "var(--ink)"), " Puesto (abreviatura: pulsa para editarla)"); ley.append(s2);
    if (conH){ const s3 = el("span"); const hh = el("b",null,"/ 8"); hh.style.color = COL_H; s3.append(hh, " horas efectivas"); ley.append(s3); } }
  box.append(ley);
  const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; const t = el("table","tbl fija"); t.style.fontSize = "11.5px"; t.style.width = "auto"; const hr = el("tr"); hr.append(el("th",null,`Trabajadores (${filas.length})`));
  for (const x of P){ const th = el("th",null,x.lab); th.style.cssText = "text-align:center;white-space:nowrap;padding:4px 6px"; if (F.escala === "dia" && !D.K.laborable(x.ini, "planta")) th.style.color = "var(--ink-3)"; hr.append(th); }
  if (conH){ const th = el("th","n","Horas"); th.style.color = COL_H; hr.append(th); }
  t.append(el("thead")); t.tHead.append(hr); const tb = el("tbody");
  const abSpan = pk => { const s = el("span",null,pk.ab || "—"); if (pk.id && !(F.escala === "dia" && puede())){ s.style.cssText = "cursor:pointer;text-decoration:underline dotted"; s.title = `${pk.dep} › ${pk.pue}: pulsa para ver o cambiar la abreviatura`; s.addEventListener("click", e => { e.stopPropagation(); irPuesto(pk.id); }); } return s; };
  // grupos: departamento › puesto (pulsa la cabecera para plegar o desplegar)
  if (!R.plegT) R.plegT = new Set();
  const gD = f => `${secDe(f.pk)} · ${depDe(f.pk)}`, gP = f => gD(f) + " › " + pueDe(f.pk), GR = new Map();
  for (const f of filas) for (const g of [gD(f), gP(f)]){ if (!GR.has(g)) GR.set(g, []); GR.get(g).push(f); }
  { const cc = el("div"); cc.style.cssText = "display:flex;gap:8px;margin:0 0 8px;flex-wrap:wrap";
    const ab = el("button","btn small","Desplegar todo"); ab.type = "button"; ab.addEventListener("click", () => { R.plegT.clear(); render(); });
    const cb = el("button","btn small","Agrupar departamentos"); cb.type = "button"; cb.addEventListener("click", () => { for (const f of filas) R.plegT.add(gD(f)); render(); });
    const cp = el("button","btn small","Agrupar puestos"); cp.type = "button"; cp.addEventListener("click", () => { R.plegT.clear(); for (const f of filas) R.plegT.add(gP(f)); render(); });
    const lim = el("button","btn small","Desmarcar todos"); lim.type = "button"; lim.title = "Quita la marca a todos los trabajadores"; lim.addEventListener("click", () => { guardaSelTrab(new Set()); render(); });
    cc.append(ab, cb, cp); if (selT.size) cc.append(lim); cc.append(el("span","hint","Marca la casilla de cada trabajador (o la de un grupo) y elige «Solo los marcados» para quedarte con tu vista; se guarda en este navegador.")); box.append(cc); }
  const cabGrupo = (g, G, nivelG, lab) => { const cerrado = R.plegT.has(g); const tr = el("tr", nivelG === 0 ? "wk" : null); tr.style.cursor = "pointer"; tr.title = cerrado ? "Pulsa para desplegar" : "Pulsa para agrupar";
    tr.addEventListener("click", () => { cerrado ? R.plegT.delete(g) : R.plegT.add(g); render(); });
    const td = el("td"); td.style.cssText = `font-weight:700;white-space:nowrap;padding-left:${8 + nivelG * 16}px`;
    const ck = el("input"); ck.type = "checkbox"; ck.title = "Marcar o desmarcar todo el grupo"; const nSel = G.filter(f => selT.has(f.p.id)).length; ck.checked = nSel === G.length; ck.indeterminate = nSel > 0 && nSel < G.length;
    ck.addEventListener("click", e => { e.stopPropagation(); const S = selTrab(); for (const f of G) ck.checked ? S.add(f.p.id) : S.delete(f.p.id); guardaSelTrab(S); render(); });
    ck.style.marginRight = "6px"; td.append(ck, el("span","chev", cerrado ? "▸ " : "▾ "), lab, el("small",null,` (${G.length})`)); tr.append(td);
    if (cerrado){ P.forEach((x, i) => { const h = sum(G, f2 => f2.R2[i].reduce((t, r) => t + r.hEf, 0)); const c2 = el("td", null, h > 0.004 ? (F.escala === "dia" ? num1(h) : fmtH(h)) + " h" : ""); c2.style.cssText = `text-align:center;white-space:nowrap;padding:3px 5px;color:${COL_H};font-size:10.5px`; tr.append(c2); });
      if (conH){ const c3 = el("td","n", fmtH(sum(G, f2 => f2.R2.reduce((t, dd) => t + dd.reduce((u, r) => u + r.hEf, 0), 0)))); c3.style.cssText = `color:${COL_H};font-weight:700`; tr.append(c3); } }
    else { const td2 = el("td"); td2.colSpan = P.length + (conH ? 1 : 0); tr.append(td2); }
    tb.append(tr); return cerrado; };
  let gd0 = null, gp0 = null;
  for (const f of filas){
    const a = gD(f), b = gP(f);
    if (a !== gd0){ gd0 = a; gp0 = null; cabGrupo(a, GR.get(a), 0, a); }
    if (R.plegT.has(a)) continue;
    if (b !== gp0){ gp0 = b; cabGrupo(b, GR.get(b), 1, pueDe(f.pk)); }
    if (R.plegT.has(b)) continue;
    const tr = el("tr"); const tn = el("td",null,f.p.nombre + (f.p.tipo_vinculo === "ETT" ? " · ETT" : "")); tn.style.cssText = "white-space:nowrap;cursor:pointer"; tn.title = "Trabajar sobre este trabajador (Introducción de datos)";
    tn.addEventListener("click", () => { R.selP = f.p.id; R.tabD = "plantilla"; render(); }); tr.append(tn); tn.style.paddingLeft = "40px";
    { const ck = el("input"); ck.type = "checkbox"; ck.checked = selT.has(f.p.id); ck.title = "Marcar para tu vista"; ck.style.marginRight = "6px"; ck.addEventListener("click", e => { e.stopPropagation(); const S = selTrab(); ck.checked ? S.add(f.p.id) : S.delete(f.p.id); guardaSelTrab(S); render(); }); tn.prepend(ck); }
    let totH = 0;
    f.R2.forEach((dd, i) => { const td = el("td"); td.style.cssText = "text-align:center;white-space:nowrap;padding:3px 5px";
      const hEf = dd.reduce((s, r) => s + r.hEf, 0); totH += hEf;
      // código del periodo: el más frecuente de sus días laborables
      const cnt = new Map(), cds = dd.map(codigoDia), clave = cd => cd.k === "trab" ? "trab:" + cd.pks.map(x => x.pk.k).join("+") + (cd.ph ? ":p" : "") : cd.k;
      for (const cd of cds){ const key = clave(cd); cnt.set(key, (cnt.get(key) || 0) + (cd.k === "nolab" || cd.k === "fuera" ? 0.001 : 1)); }
      const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0], rep = cds.find(cd => clave(cd) === top);
      if (rep.k === "fuera"){ td.style.background = "#E4E4E4"; }
      else if (rep.k === "nolab"){ td.style.background = "var(--surface-2)"; }
      else if (rep.k === "trab"){ rep.pks.forEach((x, j) => { if (j) td.append("+"); td.append(abSpan(x.pk)); }); if (rep.ph) td.append("·P"); }
      else { const [txt, bg, fg] = COD_EST[rep.k]; td.style.background = bg; td.style.color = fg; td.style.fontWeight = "700"; td.append(txt); }
      if (conH && hEf > 0.004){ const hh = el("span",null,` /${F.escala === "dia" ? num1(hEf) : fmtH(hEf)}`); hh.style.cssText = `color:${rep.k === "trab" || rep.k === "nolab" || rep.k === "fuera" ? COL_H : "inherit"};font-size:10.5px`; td.append(hh); }
      // detalle al pasar el ratón
      if (F.escala === "dia"){ const r = dd[0]; td.title = r.st.e === "fuera" ? "No está en plantilla" : `${r.st.t || "Trabajando"}${r.rep.length ? " · " + r.rep.map(x => `${x.pk.pue || "sin puesto"} ${Math.round(x.w * 100)} %`).join(" · ") : ""}${r.lab ? ` · ${num1(r.hEf)} h efectivas` : " · no laborable"}`;
        if (r.st.e !== "fuera" && puede()){ td.style.cursor = "pointer"; td.title += " · Pulsa para cambiar el puesto de este día"; const dia = P[i].ini; td.addEventListener("click", () => dialogoPuestoDia(f.p, dia)); } }
      else { const det = new Map(); for (const r of dd){ if (!r.lab || r.st.e === "fuera") continue; const cd = codigoDia(r); const l = cd.k === "trab" ? cd.pks.map(x => x.pk.ab).join("+") + (cd.ph ? "·P" : "") : COD_EST[cd.k] ? COD_EST[cd.k][0] : cd.k; det.set(l, (det.get(l) || 0) + 1); }
        td.title = [...det.entries()].map(([l, n]) => `${l}: ${n} día${n === 1 ? "" : "s"}`).join(" · ") + ` · ${fmtH(hEf)} h efectivas`; }
      tr.append(td); });
    if (conH){ const td = el("td","n", fmtH(totH)); td.style.color = COL_H; td.style.fontWeight = "700"; tr.append(td); }
    tb.append(tr); }
  if (!filas.length){ const tr = el("tr"); const x = el("td","empty","No hay trabajadores en ese periodo."); x.colSpan = P.length + 2; tr.append(x); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
  // resumen de horas por departamento y puesto
  if (filas.length){
    box.append(el("h3",null,"Horas efectivamente trabajadas por departamento y puesto"));
    const H = hojas(filas.map(f => f.p), P).filter(h => enS(h.pk) && enD(h.pk) && enP(h.pk)), nodos = arbolHojas(H).filter(n => n.nivel <= 2);
    const tw2 = el("div","tblwrap"); tw2.style.width = "fit-content"; tw2.style.maxWidth = "100%"; const t2 = el("table","tbl fija"); t2.style.width = "auto"; const h2 = el("tr"); h2.append(el("th",null,"Sección › departamento › puesto")); for (const x of P){ const th = el("th","n",x.lab); th.style.whiteSpace = "nowrap"; h2.append(th); } h2.append(el("th","n","Total")); t2.append(el("thead")); t2.tHead.append(h2);
    const tb2 = el("tbody");
    const fila = (txt, Hn, nivel, extra) => { const tr = el("tr", nivel === 0 || nivel == null ? "wk" : null); const td = el("td",null,txt); td.style.paddingLeft = (10 + (nivel || 0) * 20) + "px"; if (nivel === 1) td.style.fontWeight = "700"; tr.append(td);
      let tot = 0; P.forEach((x, i) => { const v = sumaH(Hn, i, "hEf"); tot += v; tr.append(el("td","n", v ? fmtH(v) : "")); }); tr.append(el("td","n", fmtH(tot))); tb2.append(tr); };
    for (const n of nodos) fila(n.nivel === 2 && n.pk && n.pk.ab && n.pk.ab !== "—" ? `${n.txt} (${n.pk.ab})` : n.txt, n.H, n.nivel);
    fila("Total horas efectivas", H, null);
    { const tr = el("tr","wk"); tr.append(el("td",null,"% de actividad")); let e = 0, dsp = 0; P.forEach((x, i) => { const a = sumaH(H, i, "hEf"), b = sumaH(H, i, "hDisp"); e += a; dsp += b; tr.append(el("td","n", pctA(a, b))); }); tr.append(el("td","n", pctA(e, dsp))); tb2.append(tr); }
    t2.append(tb2); tw2.append(t2); box.append(tw2);
  }
  box.append(el("p","hint",`Cada celda muestra el puesto (abreviatura) o la situación del trabajador${F.escala === "dia" ? "" : " más frecuente en sus días laborables del periodo (pasa el ratón para ver el detalle)"}${conH ? " y, tras la barra, las horas efectivas" : ""}. Las abreviaturas se definen en el Maestro de puestos de trabajo: pulsa una para cambiarla. Pulsa un nombre para trabajar sobre ese trabajador${F.escala === "dia" ? "; pulsa una celda para cambiar el puesto de ese día (solo afecta a ese día; desde ahí también puedes ir a la abreviatura)" : ""}.`));
}

// Desplegable de departamentos agrupados por sección
function selectDepartamento(val){
  const s = el("select"); s.append(new Option("Departamento…","")); const D = R.data;
  for (const [k, lab] of [["M.O.E",CLAS_LAB["M.O.E"]],["M.O.I",CLAS_LAB["M.O.I"]],["M.O.D",CLAS_LAB["M.O.D"]],[null,"Sin sección"]]){
    const ds = D.deps.filter(d => (d.clasificacion || null) === k).sort((a,b) => a.nombre.localeCompare(b.nombre, "es")); if (!ds.length) continue;
    const og = document.createElement("optgroup"); og.label = lab; for (const d of ds) og.append(new Option(d.nombre, d.nombre)); s.append(og); }
  s.value = val || ""; return s;
}
function editarDepartamento(dep){
  let dlg = document.getElementById("dlgDep"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgDep"; document.body.append(dlg); const f = el("form"); f.method = "dialog"; dlg.append(f);
  f.append(el("h2",null,"Departamento"));
  const n = el("input"); n.value = dep.nombre; const c = el("select"); c.append(new Option("—","")); for (const k of ["M.O.E","M.O.I","M.O.D"]) c.append(new Option(CLAS_LAB[k], k)); c.value = dep.clasificacion || "";
  const fld = (lab, node) => { const x = el("div","f"); x.append(el("label",null,lab), node); return x; };
  f.append(fld("Nombre", n), fld("Sección", c), el("p","hint","Si cambias la sección, sus puestos y las personas de esos puestos pasan a la nueva sección."));
  const acts = el("div","actions"); const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary","Guardar"); acts.append(cn, ok); f.append(acts);
  f.addEventListener("submit", async e => { e.preventDefault(); const nn = n.value.trim(); if (!nn) return n.focus();
    if ((c.value || null) !== (dep.clasificacion || null)){ const ids = new Set(R.data.puestos.filter(x => x.departamento === dep.nombre).map(x => x.id)), afect = R.data.personas.filter(p => ids.has(p.puesto_id));
      if (afect.length && !(await cambioSeccion(afect, c.value || null))) return; }
    const r = await sch().from("departamentos").update({ nombre:nn, clasificacion:c.value || null }).eq("nombre", dep.nombre);
    if (r.error){ toast(r.error.code === "23505" ? "Ya existe un departamento con ese nombre" : "No se ha podido guardar"); return; } dlg.close(); toast("Departamento guardado"); recargar(); });
  dlg.showModal();
}
// Al cambiar el nombre o el departamento de un puesto que tienen personas: cambiarlo para todas o crear un puesto nuevo (el de ahora no se toca)
function elegirCambioPuesto(pu, nuevo, act, nBajas){
  return new Promise(res => {
    const dlg = el("dialog"); dlg.style.cssText = "max-width:600px;width:96vw"; document.body.append(dlg);
    const fin = v => { dlg.close(); dlg.remove(); res(v); };
    dlg.append(el("h2",null,"Este puesto tiene personas"),
      el("p",null,`«${pu.departamento} › ${pu.nombre}» (${pu.clasificacion || "sin sección"}) lo tienen ${act.length} persona${act.length === 1 ? "" : "s"} en activo${nBajas ? ` y ${nBajas} de baja` : ""}${act.length ? ": " + act.map(p => p.nombre).join(", ") : ""}.`),
      el("p",null,`Lo vas a cambiar a «${nuevo.departamento} › ${nuevo.nombre}» (${nuevo.clasificacion || "sin sección"}).`),
      el("p","hint","Si lo que quieres es pasar a una o varias personas a otro puesto, crea un puesto nuevo y asígnaselo en su ficha: así las demás no cambian."));
    const acts = el("div","actions");
    const b0 = el("button","btn","Cancelar"); b0.type = "button"; b0.addEventListener("click", () => fin(null));
    const b1 = el("button","btn", `Cambiarlo para todas (${act.length + nBajas})`); b1.type = "button"; b1.addEventListener("click", () => fin("todas"));
    const b2 = el("button","btn primary","Crear un puesto nuevo"); b2.type = "button"; b2.addEventListener("click", () => fin("nuevo"));
    acts.append(b0, b1, b2); dlg.append(acts); dlg.addEventListener("cancel", e => { e.preventDefault(); fin(null); }); dlg.showModal();
  });
}
function editarPuesto(pu){
  let dlg = document.getElementById("dlgPuesto"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgPuesto"; document.body.append(dlg); const f = el("form"); f.method = "dialog"; dlg.append(f);
  f.append(el("h2",null,"Puesto"));
  const n = el("input"); n.value = pu.nombre; const d = selectDepartamento(pu.departamento); const ab = el("input"); ab.value = pu.abreviatura || ""; ab.maxLength = 6; ab.placeholder = "Ej.: Mold";
  const a = el("input"); a.type = "checkbox"; a.checked = pu.activo;
  const fld = (lab, node) => { const x = el("div","f"); x.append(el("label",null,lab), node); return x; };
  const la = el("label","chk"); la.append(a, " Activo (se puede asignar)");
  f.append(fld("Nombre", n), fld("Abreviatura (cuadrante de la evolución por trabajador)", ab), fld("Departamento", d), la, el("p","hint","El puesto toma la sección de su departamento. Si cambias el nombre o el departamento y el puesto tiene personas, la APP te preguntará si lo cambias para todas o creas un puesto nuevo."));
  const acts = el("div","actions"); const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary","Guardar"); acts.append(cn, ok); f.append(acts);
  f.addEventListener("submit", async e => { e.preventDefault(); const dd = R.data.deps.find(x => x.nombre === d.value);
    const nuevo = { nombre:n.value.trim(), departamento:d.value, clasificacion:(dd && dd.clasificacion) || pu.clasificacion, activo:a.checked, abreviatura:ab.value.trim() || null };
    if (!nuevo.nombre) return n.focus();
    // proteger el puesto: si cambia lo que es (nombre o departamento) y lo tienen personas, preguntar
    const cambiaQue = nuevo.nombre !== pu.nombre || nuevo.departamento !== pu.departamento;
    const conEl = R.data.personas.filter(p => p.puesto_id === pu.id), act = conEl.filter(activa);
    if (cambiaQue && conEl.length){
      const op = await elegirCambioPuesto(pu, nuevo, act, conEl.length - act.length); if (!op) return;
      if (op === "nuevo"){ const r = await sch().from("puestos").insert({ ...nuevo, abreviatura: nuevo.abreviatura && nuevo.abreviatura !== pu.abreviatura ? nuevo.abreviatura : nuevo.nombre.replace(/^pe[oó]n\s+/i, "").slice(0,4), orden:900 });
        if (r.error){ toast(r.error.code === "23505" ? "Ya existe un puesto con ese nombre en ese departamento" : "No se ha podido crear el puesto"); return; }
        dlg.close(); toast(`Puesto «${nuevo.departamento} › ${nuevo.nombre}» creado. Asígnalo en la ficha de cada persona (Puesto y día desde el que vale).`); recargar(); return; }
      if ((nuevo.clasificacion || null) !== (pu.clasificacion || null) && !(await cambioSeccion(conEl, nuevo.clasificacion))) return; }
    const r = await sch().from("puestos").update(nuevo).eq("id", pu.id);
    if (r.error){ toast("No se ha podido guardar"); return; } dlg.close(); toast("Puesto guardado"); recargar(); });
  dlg.showModal();
}

// ---------- Ausencias en la ficha ----------
function tarjetaAusencias(p, ed, cerrarFicha, despues){
  const D = R.data, A = D.aus.filter(a => a.persona_id === p.id).sort((a,b) => a.fecha_inicio < b.fecha_inicio ? 1 : -1);
  const c = el("div","card"); c.style.margin = "4px 0 12px";
  const s = situacion(p); const h = el("div"); h.append(el("b",null,"Situación y ausencias "), el("span","tag " + s.cls, s.t)); c.append(h);
  const fld = (lab, node) => { const x = el("div","f"); x.append(el("label",null,lab), node); return x; };
  const dIn = v => { const x = el("input"); x.type = "date"; x.value = v || ""; return x; };
  const menos1 = k => { const d = new Date(k + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0,10); };
  const mas1 = k => { const d = new Date(k + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0,10); };
  const guardar = async (q, ok) => { const r = await q; if (r.error){ console.error(r.error); toast("No se ha podido guardar"); return; } toast(ok); cerrarFicha(); if (despues) despues(); else await recargarFicha(p); };
  // formulario (alta o edición de una ausencia)
  let edit = null; const t = el("select"); for (const x of TIPOS_AUS) t.append(new Option(x, x)); const i = dIn(hoyKey), f = dIn(""), o = el("input"); o.placeholder = "Observaciones"; const rv = dIn("");
  const frv = fld("Próxima revisión (IT)", rv); const syncT = () => { frv.style.display = t.value.startsWith("IT") ? "" : "none"; }; t.addEventListener("change", syncT);
  const tit = el("b",null,"Nueva ausencia"), bAdd = el("button","btn small primary","Añadir ausencia"), bCan = el("button","btn small","Cancelar edición"); bAdd.type = "button"; bCan.type = "button"; bCan.hidden = true;
  const cargarForm = a => { edit = a || null; if (a && ![...t.options].some(o => o.value === a.tipo)) t.append(new Option(a.tipo, a.tipo)); t.value = a ? a.tipo : TIPOS_AUS[0]; i.value = a ? a.fecha_inicio : hoyKey; f.value = a && a.fecha_fin ? a.fecha_fin : ""; o.value = a ? a.observaciones || "" : ""; rv.value = a && a.proxima_revision ? a.proxima_revision : "";
    tit.textContent = a ? `Editar: ${a.tipo} desde ${fec(a.fecha_inicio)}` : "Nueva ausencia"; bAdd.textContent = a ? "Guardar cambios" : "Añadir ausencia"; bCan.hidden = !a; syncT(); };
  // lista
  if (A.length){ const ul = el("ul"); for (const a of A){ const li = el("li"); li.style.margin = "4px 0";
      const abierta = !a.fecha_fin || a.fecha_fin >= hoyKey;
      li.append(`${a.tipo}: ${fec(a.fecha_inicio)} – ${a.fecha_fin ? fec(a.fecha_fin) : "abierta"}${a.fecha_fin ? ` (vuelve el ${fec(mas1(a.fecha_fin))})` : ""}${a.observaciones ? " · " + a.observaciones : ""} `);
      if (a.tipo.startsWith("IT")){ const rvs = el("span"); rvs.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin:0 6px";
        const lab = el("span",null,"Próxima revisión:"); const vencida = a.proxima_revision && a.proxima_revision < hoyKey && abierta;
        if (ed && abierta){ const d = dIn(a.proxima_revision); d.style.width = "auto"; if (vencida) d.style.color = "var(--red)";
          d.addEventListener("change", async () => { const r = await sch().from("ausencias").update({ proxima_revision:d.value || null }).eq("id", a.id); if (r.error) return toast("No se ha podido guardar la revisión"); a.proxima_revision = d.value || null; toast("Próxima revisión guardada"); render(); });
          rvs.append(lab, d); }
        else rvs.append(lab, el("b",null, a.proxima_revision ? fec(a.proxima_revision) : "sin fecha"));
        if (vencida){ const w = el("span",null,"vencida"); w.style.color = "var(--red)"; rvs.append(w); }
        li.append(rvs); }
      if (ed){
        if (abierta){ const fin = el("span"); fin.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin:4px 6px 0 0";
          const d = dIn(hoyKey); d.style.width = "auto"; const b = el("button","btn small primary","Finalizar"); b.type = "button"; b.title = "Cierra la ausencia: la persona vuelve a estar Activa desde esa fecha";
          b.addEventListener("click", () => { if (!d.value) return d.focus(); if (d.value <= a.fecha_inicio) return toast("La reincorporación tiene que ser posterior al inicio de la ausencia");
            guardar(sch().from("ausencias").update({ fecha_fin:menos1(d.value) }).eq("id", a.id), d.value <= hoyKey ? "Ausencia finalizada: la persona pasa a Activa" : "Fecha de reincorporación guardada"); });
          fin.append(el("span",null,"Se reincorpora el"), d, b); li.append(el("br"), fin); }
        const eb = el("button","btn small","Editar"); eb.type = "button"; eb.addEventListener("click", () => { cargarForm(a); i.focus(); });
        const x = el("button","btn small","Eliminar"); x.type = "button"; x.addEventListener("click", () => { if (!confirm("¿Eliminar esta ausencia?")) return; guardar(sch().from("ausencias").delete().eq("id", a.id), "Ausencia eliminada"); });
        li.append(" ", eb, " ", x); }
      ul.append(li); } c.append(ul); }
  else c.append(el("p","hint","Sin ausencias registradas."));
  if (ed){ const g = el("div","f2"); g.append(fld("Tipo", t), fld("Observaciones", o), fld("Desde", i), fld("Último día de ausencia (vacío = sigue abierta)", f), frv);
    bAdd.addEventListener("click", () => { if (!i.value) return i.focus(); if (f.value && f.value < i.value) return toast("La fecha final es anterior a la inicial");
      const row = { tipo:t.value, fecha_inicio:i.value, fecha_fin:f.value || null, observaciones:o.value.trim() || null, proxima_revision: t.value.startsWith("IT") && rv.value ? rv.value : null };
      if (edit) guardar(sch().from("ausencias").update(row).eq("id", edit.id), "Ausencia actualizada");
      else guardar(sch().from("ausencias").insert({ persona_id:p.id, ...row }), "Ausencia registrada"); });
    bCan.addEventListener("click", () => cargarForm(null));
    const bs = el("div"); bs.style.cssText = "display:flex;gap:8px"; bs.append(bAdd, bCan);
    const fb = el("div"); fb.style.cssText = "border-top:1px solid var(--line);margin-top:8px;padding-top:8px"; fb.append(tit, g, bs, el("p","hint","Para terminar una baja o ausencia usa «Finalizar» con la fecha en que se reincorpora: desde ese día la persona sale como Activa. La baja definitiva en la empresa se indica con la fecha y el motivo de baja de la ficha."));
    c.append(fb); cargarForm(null); }
  return c;
}
// ---------- Permisos (por días completos o por horas) ----------
function tarjetaPermisos(p, ed, cerrarFicha, despues){
  const D = R.data, A = (D.perm || []).filter(x => x.persona_id === p.id).sort((a,b) => a.fecha_inicio < b.fecha_inicio ? 1 : -1);
  const c = el("div","card"); c.style.margin = "4px 0 12px"; c.append(el("b",null,"Permisos"));
  const fld = (lab, node) => { const x = el("div","f"); x.append(el("label",null,lab), node); return x; };
  const nf = v => String(Math.round(v * 100) / 100).replace(".", ",");
  const diasN = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
  const guardar = async (q, ok) => { const r = await q; if (r.error){ console.error(r.error); toast("No se ha podido guardar el permiso"); return; } toast(ok); cerrarFicha(); if (despues) despues(); else await recargarFicha(p); };
  if (A.length){ const ul = el("ul"); for (const a of A){ const li = el("li");
      const cuando = a.por_horas ? `${fec(a.fecha_inicio)}${a.hora_inicio ? ` de ${a.hora_inicio.slice(0,5)} a ${(a.hora_fin || "").slice(0,5)}` : ""} · ${nf(+a.horas || 0)} h` : `${fec(a.fecha_inicio)}${a.fecha_fin && a.fecha_fin !== a.fecha_inicio ? " – " + fec(a.fecha_fin) : ""} · ${diasN(a.fecha_inicio, a.fecha_fin || a.fecha_inicio)} día${diasN(a.fecha_inicio, a.fecha_fin || a.fecha_inicio) === 1 ? "" : "s"}`;
      li.append(`${a.tipo}: ${cuando}${a.observaciones ? " · " + a.observaciones : ""} `);
      if (ed){ const x = el("button","btn small","Eliminar"); x.type = "button"; x.addEventListener("click", () => { if (!confirm("¿Eliminar este permiso?")) return; guardar(sch().from("permisos").delete().eq("id", a.id), "Permiso eliminado"); }); li.append(x); }
      ul.append(li); } c.append(ul); }
  else c.append(el("p","hint","Sin permisos registrados."));
  if (ed){
    const t = el("select"); for (const x of TIPOS_PERM) t.append(new Option(x, x));
    const modo = el("select"); modo.append(new Option("Días completos","dias"), new Option("Por horas","horas"));
    const d1 = el("input"); d1.type = "date"; d1.value = hoyKey; const d2 = el("input"); d2.type = "date";
    const h1 = el("input"); h1.type = "time"; const h2 = el("input"); h2.type = "time"; const hn = el("input"); hn.type = "number"; hn.step = "0.25"; hn.min = "0"; hn.placeholder = "Se calcula con las horas";
    const o = el("input"); o.placeholder = "Observaciones";
    const fD2 = fld("Hasta (vacío = un solo día)", d2), fH1 = fld("Desde la hora", h1), fH2 = fld("Hasta la hora", h2), fHn = fld("Horas", hn), lD1 = fld("Desde", d1);
    const calcH = () => { if (h1.value && h2.value && h2.value > h1.value){ const [a1, b1] = h1.value.split(":").map(Number), [a2, b2] = h2.value.split(":").map(Number); hn.value = String(Math.round(((a2 * 60 + b2) - (a1 * 60 + b1)) / 15) * 15 / 60); } };
    h1.addEventListener("change", calcH); h2.addEventListener("change", calcH);
    const sync = () => { const hrs = modo.value === "horas"; fD2.style.display = hrs ? "none" : ""; for (const x of [fH1, fH2, fHn]) x.style.display = hrs ? "" : "none"; lD1.querySelector("label").textContent = hrs ? "Día" : "Desde"; };
    modo.addEventListener("change", sync);
    const g = el("div","f2"); g.append(fld("Tipo de permiso", t), fld("Se cuenta por", modo), lD1, fD2, fH1, fH2, fHn, fld("Observaciones", o)); sync();
    const b = el("button","btn small primary","Añadir permiso"); b.type = "button";
    b.addEventListener("click", () => { if (!d1.value) return d1.focus(); const hrs = modo.value === "horas";
      if (!hrs && d2.value && d2.value < d1.value) return toast("La fecha final es anterior a la inicial");
      if (hrs && !(+hn.value > 0)) return toast("Pon las horas del permiso (o la hora de inicio y fin)");
      const row = { persona_id:p.id, tipo:t.value, fecha_inicio:d1.value, fecha_fin: hrs ? d1.value : (d2.value || d1.value), por_horas:hrs, hora_inicio: hrs && h1.value ? h1.value : null, hora_fin: hrs && h2.value ? h2.value : null, horas: hrs ? +hn.value : null, observaciones:o.value.trim() || null };
      guardar(sch().from("permisos").insert(row), "Permiso registrado"); });
    const fb = el("div"); fb.style.cssText = "border-top:1px solid var(--line);margin-top:8px;padding-top:8px"; fb.append(el("b",null,"Nuevo permiso"), g, b, el("p","hint","El permiso por días cubre días completos; el permiso por horas, parte de una jornada. En Introducción de datos la persona cuenta como activa con permiso ese día (libre disposición, si el tipo es «Libre disposición» o «Asuntos propios»)."));
    c.append(fb); }
  return c;
}
async function recargarFicha(p){ R.data = null; await cargar(); const q = R.data.personas.find(x => x.id === p.id); if (q) ficha(q); }

// ---------- Carga del fichero «Imputación de costes» ----------
const txt = v => v == null ? "" : String(v).trim();
// Lee un fichero «Imputación de costes»: resumen por persona y todas las líneas (conceptos)
// Sección de cada código si el libro trae una hoja tipo «Maestro Personas» (columna Código y otra con M.O.D / M.O.I / M.O.E)
function seccionesFichero(wb){
  const out = new Map(), RX = /^M\.?O\.?[DIE]$/i, norm = v => { const t = txt(v).toUpperCase().replace(/\./g, ""); return t === "MOD" ? "M.O.D" : t === "MOI" ? "M.O.I" : t === "MOE" ? "M.O.E" : null; };
  const SN = wb.SheetNames.slice(1).sort((x, y) => (/maestro|personas/i.test(y) ? 1 : 0) - (/maestro|personas/i.test(x) ? 1 : 0));
  for (const sn of SN){
    const A = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header:1, defval:null, raw:false }).slice(0, 400), hi = A.findIndex(r => r && r.some(c => /^c[oó]digo$/i.test(txt(c)))); if (hi < 0) continue;
    const ci = A[hi].findIndex(c => /^c[oó]digo$/i.test(txt(c))), F = A.slice(hi + 1).filter(r => r && txt(r[ci]));
    const si = (A[hi] || []).map((_, j) => j).find(j => j !== ci && F.filter(r => RX.test(txt(r[j]))).length >= Math.max(3, F.length * 0.5)); if (si == null) continue;
    for (const r of F){ const c = txt(r[ci]).padStart(6, "0"), v = norm(r[si]); if (/^\d+$/.test(c) && v) out.set(c, v); }
    if (out.size) return { hoja:sn, m:out };
  }
  return null;
}
// diferencias de sección entre el fichero y la app (la que vale ese mes) para las personas del fichero
function difSecciones(x){
  const out = [];
  for (const [i, cod] of x.ids.entries()){ const p = R.data.porCodigo.get(cod); if (!p || p.tipo_vinculo === "ETT") continue;
    const app = clasEn(p, x.periodo), fich = x.secc ? x.secc.m.get(cod) : null;
    if (!app) out.push({ cod, nombre:p.nombre || x.nom[i], app:"sin sección", fich: fich || "—" });
    else if (fich && fich !== app) out.push({ cod, nombre:p.nombre, app, fich }); }
  return out;
}
async function leerImputacion(file){
  const wb = XLSX.read(await file.arrayBuffer(), { type:"array" }); const ws = wb.Sheets[wb.SheetNames[0]];
  const A = XLSX.utils.sheet_to_json(ws, { header:1, defval:null, raw:true });
  const titulo = txt((A.find(r => r && txt(r[0])) || [])[0]);
  const hi = A.findIndex(r => r && r.some(c => txt(c) === "Total")); if (hi < 0) throw new Error(`${file.name}: no encuentro la fila de códigos (con la columna «Total»).`);
  const H = A[hi], ti = H.findIndex(c => txt(c) === "Total"); const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(txt(H[0]) || A.slice(0, hi + 1).map(r => (r || []).map(txt).join(" ")).join(" "));
  if (!m) throw new Error(`${file.name}: no encuentro el periodo («Del dd/mm/aaaa…»).`);
  const periodo = `${m[3]}-${m[2]}-01`, extra = /paga extra/i.test(titulo);
  const ids = H.slice(4, ti).map(c => txt(c).padStart(6, "0"));
  const nom = ids.map((_, i) => [A[hi+1], A[hi+2], A[hi+3]].map(r => txt((r || [])[4 + i])).filter(Boolean).join(" "));
  const acc = ids.map(() => ({ bruto:0, ss_empresa:0, coste_empresa:0, indemnizacion:0, it_enfermedad:0, vacaciones_finiquito:0, horas_presencia:0, base_cc:0, ss_trabajador:0, irpf:0, liquido:0, deducciones:0, prorrata_extra:0, extra_finiquito:0 }));
  const conceptos = []; let fase = "devengo", orden = 0;
  for (const r of A.slice(hi + 4)){ if (!r) continue; const lab = txt(r[2]) || txt(r[1]); if (!lab || lab === "CONCEPTO") continue;
    const k = lab === "TOTAL BRUTO" ? "bruto" : lab === "SEGURIDAD SOCIAL EMPRESA" ? "ss_empresa" : lab === "COSTE EMPRESA" ? "coste_empresa" : /^Indemnizaci/i.test(lab) ? "indemnizacion"
      : lab === "HORAS PRESENCIA" ? "horas_presencia" : /^(Enfermedad|Prest\.Enfermedad|Complemento I\.T|Complemento Enfermedad)/i.test(lab) ? "it_enfermedad" : /^Parte Proporcional Vacaciones/i.test(lab) ? "vacaciones_finiquito" : lab === "BASE CONTINGENCIAS COMUNES" ? "base_cc" : /^Cotización/i.test(lab) ? "ss_trabajador"
      : /^Tributación IRPF/i.test(lab) ? "irpf" : lab === "TOTAL LIQUIDO" ? "liquido" : lab === "TOTAL DEDUCCIONES" ? "deducciones" : lab === "PRORRATA PAGAS EXTRAS" ? "prorrata_extra" : (!extra && /^Paga Extra Vera/i.test(lab)) ? "extra_finiquito" : null;
    const grupo = /^TOTAL (BRUTO|DEDUCCIONES|LIQUIDO)$/.test(lab) ? "total" : fase; orden++;
    ids.forEach((cod, i) => { const v = +r[4 + i]; if (!isFinite(v) || !v) return; if (k) acc[i][k] += v;
      conceptos.push({ periodo, codigo:cod, tipo_nomina: extra ? "extra" : "ordinaria", orden, cod_concepto: txt(r[2]) ? txt(r[1]) : null, concepto:lab, grupo, importe: Math.round(v * 100) / 100 }); });
    if (lab === "TOTAL BRUTO") fase = "deduccion"; if (lab === "TOTAL LIQUIDO") fase = "empresa";
  }
  return { file, periodo, extra, ids, nom, acc, conceptos, secc: seccionesFichero(wb), total: acc.reduce((s, a) => s + a.coste_empresa, 0) };
}
async function cargarNominas(files){
  const set = t => { R.msg.textContent = t; pasoEspera(t); };
  if (!files.length) return;
  try{
    set(`Leyendo ${files.length} fichero(s)…`);
    const F = []; for (const f of files) F.push(await leerImputacion(f));
    F.sort((a,b) => a.periodo < b.periodo ? -1 : a.periodo > b.periodo ? 1 : a.extra - b.extra);
    const dup = F.filter((x, i) => F.findIndex(y => y.periodo === x.periodo && y.extra === x.extra) !== i);
    if (dup.length){ set(`Hay dos ficheros del mismo tipo para ${mesLab(dup[0].periodo)} (${dup.map(x => x.file.name).join(", ")}). Si uno es el de «totales» (nómina + paga extra), quítalo: sube la nómina ordinaria y la paga extra por separado.`); return; }
    const nuevos = new Map(); for (const x of F) x.ids.forEach((c, i) => { if (!R.data.porCodigo.has(c) && !nuevos.has(c)) nuevos.set(c, { c, n:x.nom[i], periodo:x.periodo }); });
    // si el mes ya estaba cargado, se dice claramente y se compara con lo que había (se sustituye entero)
    const previo = x => { const N = R.data.nomina.filter(n => n.periodo === x.periodo && (x.extra ? n.paga_extra : (n.bruto || n.coste_empresa)));
      return N.length ? { n:N.length, total: sum(N, n => x.extra ? n.paga_extra : n.coste_empresa) } : null; };
    const lista = F.map(x => { const pv = previo(x); return `• ${mesLab(x.periodo)} ${x.extra ? "PAGA EXTRA" : "nómina ordinaria"}: ${x.ids.length} personas, ${eur(x.total)} € (${x.file.name})`
      + (pv ? `\n   YA ESTABA CARGADO (${pv.n} personas, ${eur(pv.total)} €): se sustituye por el nuevo fichero (diferencia ${x.total - pv.total >= 0 ? "+" : ""}${eur(x.total - pv.total)} €).` : ""); }).join("\n");
    const DS = F.filter(x => !x.extra).map(x => ({ x, d:difSecciones(x) })).filter(o => o.d.length);
    const txtDS = DS.map(o => `\n\nSECCIÓN DISTINTA en ${mesLab(o.x.periodo)}${o.x.secc ? ` (hoja «${o.x.secc.hoja}»)` : ""}: ${o.d.length} personas\n` + o.d.slice(0, 12).map(d => `   ${d.cod} ${d.nombre}: app ${d.app} · fichero ${d.fich}`).join("\n") + (o.d.length > 12 ? "\n   …" : "")).join("")
      + (DS.length ? "\nSe carga igual; después corrige la sección en la ficha (Introducción de datos) indicando desde qué mes." : "");
    if (!confirm(`Se van a cargar ${F.length} fichero(s). Si un mes ya estaba cargado, se sustituye.\n\n${lista}${txtDS}\n\nNo subas el fichero de «totales» de junio: la nómina ordinaria y la paga extra van por separado.` + (nuevos.size ? `\n\n${nuevos.size} personas nuevas se darán de alta con la ficha incompleta: ${[...nuevos.values()].map(x => x.n).join(", ")}.` : "") + "\n\n¿Continuar?")){ set(""); return; }
    if (nuevos.size){ const r = await sch().from("personas").insert([...nuevos.values()].map(x => ({ codigo:x.c, nombre: x.n.toLowerCase().replace(/(^|\s)\S/g, s => s.toUpperCase()), tipo_vinculo:"Nómina", empleador:"B10", tipo_contrato:"Indefinido", observaciones:`Alta automática al cargar la nómina de ${mesLab(x.periodo)}` }))); if (r.error) throw r.error; }
    const round = x => Math.round(x * 100) / 100;
    for (const x of F){
      set(`Guardando ${mesLab(x.periodo)} ${x.extra ? "(paga extra)" : ""}…`);
      const c = await sb.schema("core").from("cargas").insert({ tipo:"rrhh_nomina", fichero:x.file.name, periodo:x.periodo.slice(0,7) + (x.extra ? " extra" : ""), filas:x.ids.length, importe_total:round(x.total), notas:"Carga desde la app" }).select("id").single();
      if (c.error) throw c.error;
      const rows = x.ids.map((cod, i) => x.extra ? { periodo:x.periodo, codigo:cod, paga_extra:round(x.acc[i].coste_empresa), paga_extra_irpf:round(x.acc[i].irpf), paga_extra_liquido:round(x.acc[i].liquido) }
        : (({ deducciones, ...a }) => Object.assign({ periodo:x.periodo, codigo:cod, carga_id:c.data.id, otras_deducciones:round(deducciones - a.ss_trabajador - a.irpf) }, Object.fromEntries(Object.entries(a).map(([k,v]) => [k, round(v)]))))(x.acc[i]));
      if (!x.extra){ const del = await sch().from("nomina_mensual").update({ coste_empresa:0, bruto:0, ss_empresa:0, indemnizacion:0, it_enfermedad:0, vacaciones_finiquito:0, horas_presencia:0, base_cc:0, ss_trabajador:0, irpf:0, otras_deducciones:0, liquido:0, prorrata_extra:0, extra_finiquito:0 }).eq("periodo", x.periodo).not("codigo","in",`(${x.ids.map(v => `"${v}"`).join(",")})`); if (del.error) throw del.error; }
      const up = await sch().from("nomina_mensual").upsert(rows, { onConflict:"periodo,codigo" }); if (up.error) throw up.error;
      const dc = await sch().from("nomina_conceptos").delete().eq("periodo", x.periodo).eq("tipo_nomina", x.extra ? "extra" : "ordinaria"); if (dc.error) throw dc.error;
      for (let i = 0; i < x.conceptos.length; i += 1000){ const r = await sch().from("nomina_conceptos").insert(x.conceptos.slice(i, i + 1000)); if (r.error) throw r.error; }
    }
    set(`Hecho: ${F.length} fichero(s) cargados${nuevos.size ? `, ${nuevos.size} altas nuevas: completa su ficha` : ""}.` + (DS.length ? ` Sección distinta entre el fichero y la app: ${DS.flatMap(o => o.d).map(d => `${d.nombre} (app ${d.app}, fichero ${d.fich})`).join("; ")}. Corrígela en la ficha de cada persona.` : ""));
    toast("Nóminas cargadas"); if (nuevos.size){ R.tabD = "personas"; R.f.incompletas = true; toast(`${nuevos.size} personas nuevas: completa sus fichas en el Formulario de introducción de datos`); } recargar();
  } catch(e){ console.error(e); set("No se ha podido cargar: " + (e.message || "error")); }
}

// ---------- Exportar ----------
function exportar(){
  const wb = XLSX.utils.book_new(), M = meses(), S = serieMensual();
  const A = [["Mes","Personas nómina","Nómina ordinaria", ...(R.indem ? ["Indemnizaciones"] : []),"Paga extra verano (prorrata)","Total nómina","ETT sin IVA","Coste total","Personas ETT"]];
  for (const s of S) A.push([mesLab(s.m), s.pers, Math.round(s.ord), ...(R.indem ? [Math.round(s.ind)] : []), Math.round(s.ext), Math.round(s.nom), Math.round(s.ett), Math.round(s.tot), s.ettN]);
  XLSX.utils.book_append_sheet(wb, sheet(A, [10,10,14,14,12,14,12,14,8,10]), "Resumen");
  const B = [["Código","Nombre","Vínculo","Empresa ETT","Sección","Grupo profesional","Departamento","Puesto","Categoría","Contrato","Alta","Baja","Motivo baja","Pendiente","Mes de referencia","Bruto anual","Coste empresa anual","SS trabajador anual","IRPF anual","Líquido anual","Líquido mensual"]];
  for (const p of R.data.personas) B.push([p.codigo, p.nombre, p.tipo_vinculo, p.empresa_ett || "", p.clasificacion || "", p.grupo_profesional || "", p.departamento || "", p.puesto || "", p.categoria || "", p.tipo_contrato || "", p.fecha_alta || "", p.fecha_baja || "", p.motivo_baja || "", pendientes(p).join(", "), ...(r => r ? [mesLab(r.ref.periodo), Math.round(r.a.bruto), Math.round(r.a.coste), Math.round(r.a.ss), Math.round(r.a.irpf), Math.round(r.a.liq), Math.round(r.a.liq / 12)] : [])(retribucion(p.codigo))]);
  XLSX.utils.book_append_sheet(wb, sheet(B, [9,32,9,12,10,14,20,18,14,22,11,11,20,30,10,14,14,14,12,14,12]), "Personas");
  const C = [["Código","Nombre","Sección","Departamento", ...M.map(mesLab), "Total"]];
  const by = new Map(); for (const n of R.data.nomina) if (M.includes(n.periodo)){ const x = by.get(n.codigo) || {}; x[n.periodo] = costeDev(n); by.set(n.codigo, x); }
  for (const [cod, x] of by){ const p = R.data.porCodigo.get(cod) || {}; C.push([cod, p.nombre || "", p.clasificacion || "", p.departamento || "", ...M.map(m => Math.round((x[m] || 0) * 100) / 100), Math.round(sum(M, m => x[m]) * 100) / 100]); }
  XLSX.utils.book_append_sheet(wb, sheet(C, [9,32,10,20, ...M.map(() => 11), 12]), "Coste por empleado");
  saveXlsx(wb, `Costes_personal_${stamp()}.xlsx`);
}
