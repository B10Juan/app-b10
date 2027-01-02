// APP B10 · Administración › Actualización de datos
// Único sitio desde el que se suben ficheros (zona de arriba: js/subidas.js).
// Panel con todas las cargas de ficheros de la app: qué fichero subir (nombre y hoja), dónde está, en qué módulo
// se sube, qué otros módulos lo usan y cuándo se subió por última vez, con un semáforo de lo que toca actualizar.
// El catálogo está en js/cargas.js. Lee los registros de carga que ya guarda cada módulo
// (core.cargas y finanzas.cierre_cargas / margen_cargas / real_cargas): no necesita migración.
import { sb, render, cabecera, isAdmin } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { CARGAS, UMBRALES, NO_SE_SUBEN } from "../cargas.js";
import { cargarCal } from "./vaccal.js";
import { zonaSubida, elegir, tipoDeCarga } from "../subidas.js";
import { puedeSubir, falloAuto, FOCO } from "../datos_a.js";

const S = { an:{ anio:null, datos:null, cargando:false, abierta:null }, datos:null, cargando:false, error:null, filtro:"todas", q:"", plegadas:new Set(), abiertas:new Set() };
const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const ESTADOS = { ok:["Al día","ok"], rev:["Revisar","warn"], atr:["Atrasada","bad"], sin:["Sin datos","bad"], info:["Informativo","neutral"] };
const DIA = 86400000;
const p2 = n => String(n).padStart(2, "0");
const fec = s => { if (!s) return ""; const d = new Date(s); return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
const fecHora = s => { if (!s) return ""; const d = new Date(s); return `${fec(s)} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const num = v => (+v || 0).toLocaleString("es-ES");
const dias = s => { if (!s) return null; const a = new Date(s), h = new Date(); return Math.floor((Date.UTC(h.getFullYear(), h.getMonth(), h.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DIA); };
const nrm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

async function cargar(){
  S.cargando = true; S.error = null; render();
  try {
    const fz = () => sb.schema("finanzas"), tipos = CARGAS.filter(c => c.fuente.t === "cargas").map(c => c.fuente.tipo);
    const [c, ci, ma, re, us, iv] = await Promise.all([
      sb.schema("core").from("cargas").select("id,tipo,fichero,periodo,filas,fecha_datos,cargado_en,cargado_por").eq("estado","ok").in("tipo", tipos).order("cargado_en", { ascending:false }).limit(3000),
      fz().from("cierre_cargas").select("anio,fichero,hasta_mes,filas,cargado_en,cargado_por"),
      fz().from("margen_cargas").select("anio,fichero,hasta_mes,filas,cargado_en,cargado_por"),
      fz().from("real_cargas").select("anio,fichero,hasta_mes,filas,cargado_en"),
      sb.schema("core").from("usuarios").select("id,nombre,email"),
      fz().from("inv_cierres").select("mes,fichero,filas,cargado_en,cargado_por"),
    ]);
    if (c.error) throw c.error;
    const anual = r => (r.error ? [] : r.data || []).map(x => ({ ...x, periodo:String(x.anio) })).sort((a, b) => b.anio - a.anio);
    S.datos = { cargas:c.data || [], cierre:anual(ci), margen:anual(ma), real:anual(re),
      inventario:(iv.error ? [] : iv.data || []).map(x => ({ ...x, anio:+x.mes.slice(0,4), hasta_mes:+x.mes.slice(5,7), periodo:x.mes.slice(0,4) })).sort((a, b) => a.mes < b.mes ? 1 : -1),
      usuarios:new Map((us.data || []).map(u => [u.id, u.nombre || u.email])),
      avisos:[ci.error && "cierres", ma.error && "márgenes", re.error && "real de presupuestos", iv.error && "inventario"].filter(Boolean) };
  } catch (e){ S.error = e.message || String(e); }
  S.cargando = false; render();
}

// Historial de una carga (más reciente primero) y su estado
function historial(c){
  const D = S.datos;
  if (c.fuente.t === "cargas") return D.cargas.filter(x => x.tipo === c.fuente.tipo);
  return D[c.fuente.t] || [];
}
// Último mes con datos: { anio, mes } (null si no se sabe)
function ultimoMes(c, H){
  if (c.fuente.t !== "cargas"){ const x = H[0]; return x && x.hasta_mes ? { anio:x.anio, mes:x.hasta_mes } : null; }
  let best = null;
  for (const x of H){ const m = /^(\d{4})-(\d{2})/.exec(x.periodo || ""); if (m){ const v = { anio:+m[1], mes:+m[2] }; if (!best || v.anio * 12 + v.mes > best.anio * 12 + best.mes) best = v; } }
  return best;
}
function evaluar(c){
  // En los ficheros por año manda el del año más reciente (volver a subir uno antiguo no lo cambia)
  const H = historial(c), u = (c.porAnio ? [...H].sort((a, b) => String(b.periodo || "").localeCompare(String(a.periodo || "")))[0] : H[0]) || null, hoy = new Date(), Y = hoy.getFullYear();
  const r = { c, H, u, estado:"sin", motivo:"Nunca se ha subido desde la app.", ref:null, dias:null, mes:null, avisos:[] };
  if (!u) return r;
  // Por año: la carga que manda es la del año más reciente
  const anios = [...new Set(H.flatMap(x => String(x.periodo || "").match(/\d{4}/g) || []).map(Number))].sort((a, b) => b - a);
  r.anios = anios;
  if (c.control === "info"){ r.estado = "info"; r.motivo = anios.length ? `Años cargados: ${anios.join(", ")}.` : "Cargado."; return r; }
  if (c.control === "mes"){
    const m = ultimoMes(c, H); r.mes = m;
    if (!m){ r.estado = "rev"; r.motivo = "No consta hasta qué mes llegan los datos."; }
    else {
      const lag = (Y * 12 + hoy.getMonth() + 1) - (m.anio * 12 + m.mes);
      if (lag <= 1){ r.estado = "ok"; r.motivo = "Tiene el mes anterior."; }
      else if (lag === 2 && hoy.getDate() <= 20){ r.estado = "ok"; r.motivo = `Falta ${MES[(m.mes) % 12]}, pero aún no ha pasado el día 20.`; }
      else if (lag <= 2){ r.estado = "rev"; r.motivo = `Falta el mes de ${MES[m.mes % 12]}.`; }
      else { r.estado = "atr"; r.motivo = `Faltan ${lag - 1} meses.`; }
    }
    r.ref = u.cargado_en; r.dias = dias(u.cargado_en);
  } else {
    r.ref = u.fecha_datos || u.cargado_en; r.dias = dias(r.ref);
    const [a, b] = UMBRALES[c.frecuencia] || UMBRALES.mensual;
    if (r.dias < a){ r.estado = "ok"; r.motivo = `Datos de hace ${r.dias} ${r.dias === 1 ? "día" : "días"} (${c.frecuencia}).`; }
    else if (r.dias < b){ r.estado = "rev"; r.motivo = `Datos de hace ${r.dias} días: toca actualizar (${c.frecuencia}).`; }
    else { r.estado = "atr"; r.motivo = `Datos de hace ${r.dias} días.`; }
  }
  if (c.porAnio && anios.length && anios[0] < Y && !(c.control === "mes" && r.mes && r.mes.anio === Y - 1 && r.mes.mes === 12)){
    r.avisos.push(`No hay fichero de ${Y}: el último es de ${anios[0]}.`); if (r.estado === "ok") r.estado = "rev";
  }
  const fa = falloAuto(c, H[0].cargado_en, hoy);
  if (fa){ r.estado = "atr"; r.motivo = `La carga automática del ${fec(fa)} (${c.auto.hora}) no ha entrado. Revisa el registro en Claude outputs\\Logs o súbelo a mano.`; }
  if (u.fichero && c.patron && !c.patron.test(u.fichero)) r.avisos.push(`El último fichero subido se llama «${u.fichero}», distinto del habitual.`);
  return r;
}

function copiar(txt){
  const ok = () => toast("Nombre copiado: " + txt);
  if (navigator.clipboard) navigator.clipboard.writeText(txt).then(ok, () => toast("No se ha podido copiar"));
  else toast(txt);
}

// ---------- Preparar el año nuevo ----------
// Lista de lo que hay que dejar preparado en cada módulo antes de empezar un año. Comprueba los datos en Supabase
// (calendario, festivos, cierre, parámetros de coste, vacaciones pendientes, presupuesto y nóminas); lo que no se
// puede comprobar se marca a mano (se guarda en este navegador).
const anioObjetivo = () => { const h = new Date(); return h.getMonth() >= 9 ? h.getFullYear() + 1 : h.getFullYear(); };
const lsAn = Y => { try { return JSON.parse(localStorage.getItem("b10.anionuevo." + Y) || "{}"); } catch(e){ return {}; } };
async function cargarAnio(Y){
  const A = S.an; A.cargando = true; A.anio = Y; render();
  const rr = () => sb.schema("rrhh"), lee = async f => { try { const r = await f(); return r.error ? { error:r.error.message } : { data:r.data || [] }; } catch(e){ return { error:e.message || String(e) }; } };
  let cal = null; try { cal = await cargarCal(); } catch(e){ cal = null; }
  const [par, pto, nom, pte] = await Promise.all([
    lee(() => rr().from("param_costes").select("*").in("anio", [Y - 1, Y])),
    lee(() => sb.schema("finanzas").from("presupuestos").select("id,nombre,es_base,oficial").eq("anio", Y)),
    lee(() => rr().from("nomina_mensual").select("periodo").gte("periodo", `${Y}-01-01`).lte("periodo", `${Y}-12-31`).limit(1)),
    lee(() => rr().from("personas").select("id,nombre").eq("departamento", "Pendiente de asignar").is("fecha_baja", null)),
  ]);
  A.datos = { Y, cal, par, pto, nom, pte }; A.cargando = false; render();
}
function checkAnio(Y){
  const D = S.an.datos, M = lsAn(Y), C = D.cal, it = [];
  const add = (id, area, que, estado, det, ruta, manual) => it.push({ id, area, que, estado, det, ruta, manual });
  if (!C) add("cal","Personas","Calendario laboral","sin","No se ha podido leer (hace falta el permiso «Vacaciones» o «Costes de personal»).","vacaciones");
  else {
    const vc = C.cals.find(c => +c.anio === Y), cl = C.cl.filter(c => +c.anio === Y), fe = C.fest.filter(f => +f.anio === Y), cie = C.cd.filter(d => d.tipo === "Cierre" && String(d.fecha).startsWith(Y + "-"));
    add("cal","Personas",`Calendario laboral ${Y}`, vc && cl.length ? "ok" : vc ? "rev" : "atr",
      vc ? `Creado: ${num(vc.dias_defecto)} días de vacaciones; calendarios: ${cl.map(c => c.codigo).join(", ") || "ninguno"}.` : `Sin crear. En Vacaciones › Calendario laboral, «Nuevo año» copia el de ${Y - 1}.`, "vacaciones");
    const tipos = t => fe.filter(f => f.tipo === t).length, loc = tipos("Local");
    add("fest","Personas",`Festivos ${Y}`, fe.length ? "ok" : "atr",
      fe.length ? `${fe.length} festivos en el calendario laboral.` : "Sin festivos en el calendario laboral.", "vacaciones");
    add("cierre","Personas",`Cierre de empresa y turnos ${Y}`, cie.length ? "ok" : "rev",
      cie.length ? `${cie.length} días de cierre marcados.` : "No hay días de cierre marcados (si la empresa cierra en agosto, márcalos en el calendario).", "vacaciones");
    const sa = C.saldos.filter(x => +x.anio === Y), conAnt = sa.filter(x => +x.dias_anteriores > 0).length;
    add("vac","Personas",`Vacaciones pendientes de ${Y - 1}`, sa.length ? "ok" : "rev",
      sa.length ? `${sa.length} personas con saldo en ${Y}; ${conAnt} con días de años anteriores.` : `Sin traspasar. Al cerrar ${Y - 1}: «Traspasar pendientes de ${Y - 1}» en el calendario ${Y}.`, "vacaciones");
  }
  const P = D.par, vc2 = C && C.cals.find(c => +c.anio === Y);
  if (P.error) add("par","Personas",`Parámetros de coste ${Y}`,"rev", /does not exist|schema cache|param_costes/.test(P.error) ? "Falta la migración 59 (parámetros por año)." : "No se han podido leer: " + P.error, "personas-costes");
  else { const f = P.data.find(x => +x.anio === Y), pr = P.data.find(x => +x.anio === Y - 1);
    const de = f ? "" : pr ? ` (de ${Y - 1})` : " (por defecto)", dv = f ? +f.dias_vac_anio : vc2 ? +vc2.dias_defecto : pr ? +pr.dias_vac_anio : 34,
      dm = f ? +f.dias_vac_mes : pr ? +pr.dias_vac_mes : 2.5, hc = f ? +f.horas_convenio : pr ? +pr.horas_convenio : 1744;
    add("par","Personas",`Parámetros de coste ${Y}`, f || vc2 ? "ok" : "rev",
      `${num(dv)} días de vacaciones/año${f ? "" : vc2 ? " (del calendario)" : de}, ${num(dm)}/mes en altas y ${num(hc)} h de convenio${de}. ` +
      (f ? "Guardados." : vc2 ? "Se toman solos; solo hay que tocarlos si cambian las horas de convenio." : "Crea el calendario laboral del año para que se tomen los días de vacaciones."), "personas-costes"); }
  const Q = D.pte;
  if (Q.error) add("pte","Personas","Personas «Pendiente de asignar» en la M.O.D","rev","No se ha podido leer.","datos");
  else add("pte","Personas","Personas «Pendiente de asignar» en la M.O.D", Q.data.length ? "rev" : "ok",
    Q.data.length ? `${Q.data.length} personas sin puesto: ${Q.data.slice(0, 6).map(x => x.nombre).join(", ")}${Q.data.length > 6 ? "…" : ""}. Asígnales su puesto para repartir bien el coste.` : "Todas tienen puesto.", "datos");
  const T = D.pto;
  if (T.error) add("pto","Finanzas",`Presupuesto ${Y}`,"rev","No se ha podido leer (hace falta el permiso «Presupuestos»).","presupuestos");
  else { const o = T.data.find(x => x.oficial), b = T.data.find(x => x.es_base);
    add("pto","Finanzas",`Presupuesto ${Y}`, o ? "ok" : T.data.length ? "rev" : "atr", T.data.length ? `${T.data.length} presupuestos${b ? `; base «${b.nombre}»` : ""}${o ? `; oficial «${o.nombre}»` : "; ninguno marcado como oficial"}.` : "Sin crear.", "presupuestos"); }
  const n = D.nom;
  add("nomene","Personas",`Primera nómina de ${Y}`, n.error ? "rev" : n.data.length ? "ok" : "info", n.error ? "No se ha podido leer." : n.data.length ? "Cargada." : `El año ${Y} aparece solo al cargar la nómina de enero.`, "personas-costes");
  add("fich","Ficheros",`Ficheros de ${Y} (cierres, márgenes, real de presupuestos…)`, "info", "No hay que prepararlos: el año aparece al subir su primer fichero; el semáforo de abajo avisa si falta el de " + Y + ".", null);
  return it;
}
function tarjetaAnio(box){
  const A = S.an, Y = A.anio || anioObjetivo();
  if (!A.datos && !A.cargando || (A.datos && A.datos.Y !== Y && !A.cargando)){ cargarAnio(Y); }
  const d = el("details","card act-anio"); d.open = A.abierta == null ? new Date().getMonth() >= 9 || new Date().getMonth() === 0 : A.abierta;
  d.addEventListener("toggle", () => { A.abierta = d.open; });
  const it = A.datos && A.datos.Y === Y ? checkAnio(Y) : null, mal = it ? it.filter(x => x.estado === "rev" || x.estado === "atr" || x.estado === "sin").length : null;
  const sm = el("summary"); sm.append(el("b",null,`Preparar el año nuevo ${Y}`), el("small",null, it ? (mal ? ` · ${mal} por revisar` : " · todo preparado") : " · comprobando…")); d.append(sm);
  const c = el("div","ctrl"), seg = el("div","seg"), h = new Date().getFullYear();
  for (const y of [h, h + 1]){ const b = el("button",null,String(y)); b.type = "button"; b.setAttribute("aria-pressed", String(y === Y)); b.addEventListener("click", () => { A.anio = y; A.datos = null; cargarAnio(y); }); seg.append(b); }
  const fs = el("div","fld"); fs.append(el("span",null,"Año"), seg); c.append(fs);
  const rb = el("button","btn small","Volver a comprobar"); rb.type = "button"; rb.addEventListener("click", () => cargarAnio(Y)); c.append(rb); d.append(c);
  if (!it){ d.append(el("p","hint","Comprobando los datos del año…")); box.append(d); return; }
  const t = el("table","tbl"); t.style.width = "auto"; const hr = el("tr"); for (const x of ["","Área","Qué","Situación","Dónde"]) hr.append(el("th",null,x)); t.append(el("thead")); t.tHead.append(hr);
  const tb = el("tbody"), M = lsAn(Y);
  for (const x of it){
    const tr = el("tr"), [et, ec] = ESTADOS[x.estado], t0 = el("td"); t0.style.whiteSpace = "nowrap";
    if (x.manual){ const cb = el("input"); cb.type = "checkbox"; cb.checked = !!M[x.id]; cb.title = "Marcar como hecho (se guarda en este navegador)";
      cb.addEventListener("change", () => { const m = lsAn(Y); m[x.id] = cb.checked; try { localStorage.setItem("b10.anionuevo." + Y, JSON.stringify(m)); } catch(e){} render(); }); t0.append(cb); }
    t0.append(" ", el("span","tag " + ec, x.manual && x.estado === "rev" ? "Pendiente" : x.manual ? "Hecho" : et)); tr.append(t0);
    const tq = el("td"); tq.append(el("b",null,x.que)); tr.append(el("td",null,x.area), tq, el("td",null,x.det));
    const t4 = el("td"); t4.style.whiteSpace = "nowrap"; if (x.ruta){ const a = el("a",null,{ vacaciones:"Vacaciones", "personas-costes":"Costes de personal", datos:"Introducción de datos", presupuestos:"Presupuestos" }[x.ruta] || x.ruta); a.href = "#" + x.ruta; t4.append(a); } tr.append(t4);
    tb.append(tr);
  }
  t.append(tb); const tw = el("div","tblwrap"); tw.style.width = "fit-content"; tw.style.maxWidth = "100%"; tw.append(t); d.append(tw);
  d.append(el("p","hint",`Se comprueba solo con los datos de la app. A partir de octubre se propone el año siguiente. Las secciones (M.O.D / M.O.I / M.O.E) se comparan al cargar cada fichero de costes.`));
  box.append(d);
}

export function renderActualizacion(app){
  document.title = "Actualización de datos: APP B10";
  cabecera(app, "Actualización de datos", "El único sitio para subir ficheros a la app: qué fichero es cada uno, cuáles se cargan solos y cuándo se actualizaron por última vez.", { txt:"Administración" });
  const box = el("div","pad act"); app.append(box);
  if (!S.datos && !S.cargando && !S.error){ cargar(); }
  if (S.cargando && !S.datos){ box.append(el("div","card empty","Leyendo los registros de carga…")); return; }
  if (S.error){ box.append(el("div","card empty","No se han podido leer los registros de carga: " + S.error)); const b = el("button","btn","Reintentar"); b.type = "button"; b.addEventListener("click", cargar); box.append(b); return; }
  if (!S.datos) return;

  if (FOCO.id){ const c = CARGAS.find(x => x.id === FOCO.id), id = FOCO.id; FOCO.id = null; S.verCargas = true; S.filtro = "todas"; S.q = ""; S.plegadas.delete(c.area); S.abiertas.add(id); setTimeout(() => { const f = document.querySelector(`[data-carga="${id}"]`); if (f) f.scrollIntoView({ block:"center" }); }, 60); }
  zonaSubida(box, cargar);
  const V = CARGAS.filter(c => isAdmin() || puedeSubir(c));   // cada uno ve los ficheros que puede subir
  const R = V.map(evaluar), cuenta = e => R.filter(r => r.estado === e).length;
  const pend = R.filter(r => ["rev","atr","sin"].includes(r.estado));

  if (isAdmin()) tarjetaAnio(box);
  // Las cargas van en su propio recuadro (como «Preparar el año nuevo»), con sus filtros e indicadores dentro
  const dc = el("details","card act-cargas"); dc.open = S.verCargas !== false || !!S.q;
  dc.addEventListener("toggle", () => { S.verCargas = dc.open; });
  const sc = el("summary"); sc.append(el("b",null,"Cargas de ficheros"), el("small",null, pend.length ? ` · ${pend.length} por actualizar` : " · todo al día")); dc.append(sc);
  // Barra: filtro, búsqueda, recargar y exportar
  const ctl = el("div","ctrl");
  const fs = el("div","fld"), seg = el("div","seg");
  for (const [v, t] of [["todas","Todas"],["pend","Solo lo que toca actualizar"]]){
    const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(S.filtro === v)); b.addEventListener("click", () => { S.filtro = v; render(); }); seg.append(b);
  }
  fs.append(el("span",null,"Ver"), seg); ctl.append(fs);
  const qd = el("div","fld"), q = el("input"); q.type = "search"; q.placeholder = "Fichero, hoja o módulo"; q.value = S.q; q.dataset.k = "act-q";
  q.addEventListener("input", () => { S.q = q.value; render(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const rb = el("button","btn small", S.cargando ? "Actualizando…" : "Volver a leer"); rb.type = "button"; rb.disabled = S.cargando; rb.addEventListener("click", cargar);
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.addEventListener("click", () => exportarVista(box, "Actualizacion_de_datos_APP_B10"));
  ctl.append(rb, ex); dc.append(ctl);

  // KPI: valores absolutos
  const k = el("div","kpis"), kp = (t, v, s, cl, f) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,String(v))); if (s) d.append(el("span","delta",s));
    if (f){ d.classList.add("kclick"); d.title = "Ver solo las que tocan actualizar"; d.addEventListener("click", () => { S.filtro = f; render(); }); } return d; };
  k.append(kp("Cargas de ficheros", R.length, `${R.filter(r => r.c.auto).length} se cargan solas`),
    kp("Al día", cuenta("ok"), null, ""),
    kp("Toca actualizar", cuenta("rev"), "revisar", cuenta("rev") ? "warn" : "", cuenta("rev") ? "pend" : null),
    kp("Atrasadas o sin datos", cuenta("atr") + cuenta("sin"), cuenta("sin") ? `${cuenta("sin")} sin ninguna carga` : null, cuenta("atr") + cuenta("sin") ? "bad" : "", cuenta("atr") + cuenta("sin") ? "pend" : null));
  dc.append(k); box.append(dc);
  if (S.datos.avisos.length) dc.append(el("p","hint","No se han podido leer los registros de: " + S.datos.avisos.join(", ") + "."));

  // Tabla agrupada por área (grupos plegables)
  const qq = nrm(S.q.trim());
  const pasa = r => (S.filtro === "todas" || pend.includes(r)) &&
    (!qq || nrm([r.c.datos, r.c.fichero, r.c.hoja, r.c.sube.txt, ...r.c.usan, r.u && r.u.fichero].join(" ")).includes(qq));
  const L = R.filter(pasa);
  const tw = el("div","act-wrap"), t = el("table","tbl act-tbl");
  const th = el("thead"), hr = el("tr");
  for (const [txt, sub, cls] of [["Datos","",""],["Fichero","nombre y hoja",""],["Módulo","",""],["Lo usan también","",""],["Cómo se actualiza","",""],["Última carga","fecha de los datos",""],["Estado","",""],["","",""]]){
    const x = el("th",cls || null, txt); if (sub){ x.append(el("br"), el("small",null,sub)); } hr.append(x);
  }
  th.append(hr); t.append(th);
  const tb = el("tbody"); const NC = 8;
  const areas = [...new Set(V.map(c => c.area))];
  for (const a of areas){
    const filas = L.filter(r => r.c.area === a); if (!filas.length) continue;
    const abierta = !S.plegadas.has(a), malas = filas.filter(r => ["rev","atr","sin"].includes(r.estado)).length;
    const gr = el("tr","act-grp" + (abierta ? " open" : "")); const gtd = el("td"); gtd.colSpan = NC;
    gtd.append(el("span","chev", abierta ? "▾" : "▸"), el("b",null,a), el("small",null, ` ${filas.length} ${filas.length === 1 ? "carga" : "cargas"}${malas ? ` · ${malas} por actualizar` : ""}`));
    gr.title = abierta ? "Agrupar" : "Desplegar"; gr.addEventListener("click", () => { if (abierta) S.plegadas.add(a); else S.plegadas.delete(a); render(); });
    gr.append(gtd); tb.append(gr);
    if (!abierta) continue;
    for (const r of filas){
      const c = r.c, ab = S.abiertas.has(c.id);
      const tr = el("tr","act-fila lv" + (ab ? " open" : "")); tr.dataset.carga = c.id; tr.title = ab ? "Ocultar el detalle" : "Ver el detalle y el historial de cargas";
      tr.addEventListener("click", e => { if (e.target.closest("a,button")) return; if (ab) S.abiertas.delete(c.id); else S.abiertas.add(c.id); render(); });
      const d0 = el("td","act-datos"); d0.append(el("span","chev", ab ? "▾" : "▸"), el("b",null,c.datos)); tr.append(d0);
      const d1 = el("td","act-fich"); const fn = el("code",null,c.fichero); d1.append(fn);
      const cp = el("button","act-copiar","Copiar"); cp.type = "button"; cp.title = "Copiar el nombre del fichero"; cp.addEventListener("click", () => copiar(c.fichero.replace(/ \(.*\)$/, ""))); d1.append(" ", cp);
      d1.append(el("small",null,[c.hoja && c.hoja !== "—" ? `Hoja «${c.hoja}»` : "", c.carpeta ? "" : "carpeta: no consta"].filter(Boolean).join(" · "))); tr.append(d1);
      const d2 = el("td"); const lk = el("a",null,c.sube.txt); lk.href = "#" + c.sube.ruta; d2.append(lk); tr.append(d2);
      tr.append(el("td","act-usan", c.usan.length ? c.usan.join(" · ") : "—"));
      const d4 = el("td"); d4.append(el("b",null, c.auto ? "Automática" : "A mano"), el("small",null, c.auto ? c.auto.txt : c.frecuencia)); tr.append(d4);
      const d5 = el("td","act-ult");
      if (r.u){
        if (c.control === "mes" && r.mes) d5.append(el("b",null,`Hasta ${MES[r.mes.mes - 1]} ${r.mes.anio}`), el("small",null,`subido el ${fec(r.u.cargado_en)}`));
        else if (c.control === "info") d5.append(el("b",null,(r.anios || []).join(", ") || "—"), el("small",null,`último el ${fec(r.u.cargado_en)}`));
        else d5.append(el("b",null,fec(r.ref)), el("small",null, r.dias === 0 ? "hoy" : `hace ${r.dias} ${r.dias === 1 ? "día" : "días"}`));
      } else d5.append(el("span","act-muted","—"));
      tr.append(d5);
      const d6 = el("td"); const [et, ec] = ESTADOS[r.estado]; d6.append(el("span","tag " + ec, et)); if (r.avisos.length) d6.append(el("span","act-av","⚠")); d6.title = [r.motivo, ...r.avisos].join(" "); tr.append(d6);
      const d7 = el("td"), tp = tipoDeCarga(c.id); if (tp && puedeSubir(c)){ const b = el("button","btn small","Subir"); b.type = "button"; b.title = "Elegir el fichero: " + c.fichero; b.addEventListener("click", () => elegir(tp.id)); d7.append(b); } tr.append(d7);
      tb.append(tr);
      if (ab) tb.append(detalle(r, NC));
    }
  }
  if (!L.length){ const tr = el("tr"), td = el("td","empty", S.filtro === "pend" ? "Todo está al día." : "No hay cargas con esta búsqueda."); td.colSpan = NC; tr.append(td); tb.append(tr); }
  t.append(tb); tw.append(t); dc.append(tw);
  dc.append(el("p","hint",
    "Pulsa un área para agruparla o desplegarla y una carga para ver su detalle y las últimas subidas. «Copiar» copia el nombre del fichero. " +
    `Semáforo: en las cargas semanales, ámbar a partir de ${UMBRALES.semanal[0]} días y rojo a partir de ${UMBRALES.semanal[1]}; en las mensuales por fecha, ${UMBRALES.mensual[0]} y ${UMBRALES.mensual[1]} días. ` +
    "Las automáticas salen atrasadas si la última no ha entrado. En las que van por meses (cierres, márgenes, nóminas) cuenta el último mes con datos: está al día si tiene el mes anterior (o el de hace dos meses hasta el día 20). " +
    "La fecha de los datos es la de modificación del fichero cuando la app la guarda; si no, la de la subida."));

  // Ficheros que no se suben
  const nd = el("details","card act-otros"); nd.append(el("summary",null,"Ficheros de la carpeta que no se suben a la app"));
  const ul = el("ul"); for (const f of NO_SE_SUBEN){ const li = el("li"); li.append(el("code",null,f.fichero), document.createTextNode(" · " + f.nota)); ul.append(li); }
  nd.append(ul); box.append(nd);
}

function detalle(r, NC){
  const c = r.c, tr = el("tr","act-det"), td = el("td"); td.colSpan = NC;
  const g = el("div","act-det-g");
  const col1 = el("div");
  col1.append(el("p",null,r.motivo));
  for (const a of r.avisos) col1.append(el("p","act-aviso","⚠ " + a));
  if (c.nota) col1.append(el("p","act-nota",c.nota));
  const dl = el("dl","act-dl");
  const fila = (k, v) => { dl.append(el("dt",null,k), el("dd",null,v)); };
  fila("Carpeta", c.carpeta || "No consta");
  fila("Fichero", c.fichero); if (c.hoja && c.hoja !== "—") fila("Hoja", c.hoja);
  fila("Módulo", c.sube.txt); fila("Actualización", c.auto ? `Automática: ${c.auto.txt}` : `A mano, ${c.frecuencia}`);
  if (c.usan.length) fila("Lo usan también", c.usan.join(" · "));
  col1.append(dl);
  const col2 = el("div"); col2.append(el("p","act-etq","Últimas cargas"));
  const H = r.H.slice(0, c.porAnio ? 10 : 6);
  if (!H.length) col2.append(el("p","act-muted","Ninguna."));
  else {
    const t = el("table","tbl act-hist"), h = el("tr");
    for (const x of ["Subido el","Por","Fichero","Periodo","Filas"]) h.append(el("th", x === "Filas" ? "n" : null, x));
    const th = el("thead"); th.append(h); t.append(th); const tb = el("tbody");
    for (const x of H){
      const tr2 = el("tr");
      tr2.append(el("td",null,fecHora(x.cargado_en)), el("td",null, S.datos.usuarios.get(x.cargado_por) || "—"));
      const tf = el("td",null,x.fichero || "—"); if (x.fichero && c.patron && !c.patron.test(x.fichero)) tf.classList.add("act-raro"); tr2.append(tf);
      tr2.append(el("td",null,(x.periodo || "") + (x.hasta_mes ? ` (hasta ${MES[x.hasta_mes - 1]})` : "")), el("td","n", x.filas != null ? num(x.filas) : ""));
      tb.append(tr2);
    }
    t.append(tb); col2.append(t);
  }
  g.append(col1, col2); td.append(g); tr.append(td);
  return tr;
}
