// APP B10 · Administración › Actualización de datos
// Panel con todas las cargas de ficheros de la app: qué fichero subir (nombre y hoja), dónde está, en qué módulo
// se sube, qué otros módulos lo usan y cuándo se subió por última vez, con un semáforo de lo que toca actualizar.
// El catálogo está en js/cargas.js. Lee los registros de carga que ya guarda cada módulo
// (core.cargas y finanzas.cierre_cargas / margen_cargas / real_cargas / inv_cierres): no necesita migración.
import { sb, render, cabecera } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { CARGAS, UMBRALES, NO_SE_SUBEN } from "../cargas.js";

const S = { datos:null, cargando:false, error:null, filtro:"todas", q:"", plegadas:new Set(), abiertas:new Set() };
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
    // Inventario: una fila por mes cerrado (se trata como «último mes con datos»)
    const inv = (iv.error ? [] : iv.data || []).map(x => ({ ...x, anio:+x.mes.slice(0,4), hasta_mes:+x.mes.slice(5,7), periodo:x.mes.slice(0,7) })).sort((a, b) => b.mes.localeCompare(a.mes));
    S.datos = { cargas:c.data || [], cierre:anual(ci), margen:anual(ma), real:anual(re), inventario:inv,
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
  const H = historial(c), u = H[0] || null, hoy = new Date(), Y = hoy.getFullYear();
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
  if (u.fichero && c.patron && !c.patron.test(u.fichero)) r.avisos.push(`El último fichero subido se llama «${u.fichero}», distinto del habitual.`);
  return r;
}

function copiar(txt){
  const ok = () => toast("Nombre copiado: " + txt);
  if (navigator.clipboard) navigator.clipboard.writeText(txt).then(ok, () => toast("No se ha podido copiar"));
  else toast(txt);
}

export function renderActualizacion(app){
  document.title = "Actualización de datos: APP B10";
  cabecera(app, "Actualización de datos", "Qué fichero hay que subir en cada módulo, con qué nombre y de qué hoja, y cuándo se subió por última vez.", { txt:"Administración" });
  const box = el("div","pad act"); app.append(box);
  if (!S.datos && !S.cargando && !S.error){ cargar(); }
  if (S.cargando && !S.datos){ box.append(el("div","card empty","Leyendo los registros de carga…")); return; }
  if (S.error){ box.append(el("div","card empty","No se han podido leer los registros de carga: " + S.error)); const b = el("button","btn","Reintentar"); b.type = "button"; b.addEventListener("click", cargar); box.append(b); return; }
  if (!S.datos) return;

  const R = CARGAS.map(evaluar), cuenta = e => R.filter(r => r.estado === e).length;
  const pend = R.filter(r => ["rev","atr","sin"].includes(r.estado));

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
  ctl.append(rb, ex); box.append(ctl);

  // KPI: valores absolutos
  const k = el("div","kpis"), kp = (t, v, s, cl, f) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,String(v))); if (s) d.append(el("span","delta",s));
    if (f){ d.classList.add("kclick"); d.title = "Ver solo las que tocan actualizar"; d.addEventListener("click", () => { S.filtro = f; render(); }); } return d; };
  k.append(kp("Cargas de ficheros", R.length, `${R.filter(r => r.c.carpeta).length} en la carpeta Datos análisis`),
    kp("Al día", cuenta("ok"), null, ""),
    kp("Toca actualizar", cuenta("rev"), "revisar", cuenta("rev") ? "warn" : "", cuenta("rev") ? "pend" : null),
    kp("Atrasadas o sin datos", cuenta("atr") + cuenta("sin"), cuenta("sin") ? `${cuenta("sin")} sin ninguna carga` : null, cuenta("atr") + cuenta("sin") ? "bad" : "", cuenta("atr") + cuenta("sin") ? "pend" : null));
  box.append(k);
  if (S.datos.avisos.length) box.append(el("p","hint","No se han podido leer los registros de: " + S.datos.avisos.join(", ") + "."));

  // Tabla agrupada por área (grupos plegables)
  const qq = nrm(S.q.trim());
  const pasa = r => (S.filtro === "todas" || pend.includes(r)) &&
    (!qq || nrm([r.c.datos, r.c.fichero, r.c.hoja, r.c.sube.txt, ...r.c.usan, r.u && r.u.fichero].join(" ")).includes(qq));
  const L = R.filter(pasa);
  const tw = el("div","act-wrap"), t = el("table","tbl act-tbl");
  const th = el("thead"), hr = el("tr");
  for (const [txt, sub, cls] of [["Datos","",""],["Fichero a subir","nombre y hoja",""],["Se sube en","módulo y botón",""],["Lo usan también","",""],["Frecuencia","",""],["Última carga","fecha de los datos",""],["Estado","",""]]){
    const x = el("th",cls || null, txt); if (sub){ x.append(el("br"), el("small",null,sub)); } hr.append(x);
  }
  th.append(hr); t.append(th);
  const tb = el("tbody"); const NC = 7;
  const areas = [...new Set(CARGAS.map(c => c.area))];
  for (const a of areas){
    const filas = L.filter(r => r.c.area === a); if (!filas.length) continue;
    const abierta = !S.plegadas.has(a), malas = filas.filter(r => ["rev","atr","sin"].includes(r.estado)).length;
    const gr = el("tr","act-grp" + (abierta ? " open" : "")); const gtd = el("td"); gtd.colSpan = NC;
    gtd.append(el("span","chev", abierta ? "▾" : "▸"), el("b",null,a), el("small",null, ` ${filas.length} ${filas.length === 1 ? "carga" : "cargas"}${malas ? ` · ${malas} por actualizar` : ""}`));
    gr.title = abierta ? "Plegar" : "Desplegar"; gr.addEventListener("click", () => { if (abierta) S.plegadas.add(a); else S.plegadas.delete(a); render(); });
    gr.append(gtd); tb.append(gr);
    if (!abierta) continue;
    for (const r of filas){
      const c = r.c, ab = S.abiertas.has(c.id);
      const tr = el("tr","act-fila lv" + (ab ? " open" : "")); tr.title = ab ? "Ocultar el detalle" : "Ver el detalle y el historial de cargas";
      tr.addEventListener("click", e => { if (e.target.closest("a,button")) return; if (ab) S.abiertas.delete(c.id); else S.abiertas.add(c.id); render(); });
      const d0 = el("td","act-datos"); d0.append(el("span","chev", ab ? "▾" : "▸"), el("b",null,c.datos)); tr.append(d0);
      const d1 = el("td","act-fich"); const fn = el("code",null,c.fichero); d1.append(fn);
      const cp = el("button","act-copiar","Copiar"); cp.type = "button"; cp.title = "Copiar el nombre del fichero"; cp.addEventListener("click", () => copiar(c.fichero.replace(/ \(.*\)$/, ""))); d1.append(" ", cp);
      d1.append(el("small",null,[c.hoja && c.hoja !== "—" ? `Hoja «${c.hoja}»` : "", c.carpeta ? "" : "carpeta: no consta"].filter(Boolean).join(" · "))); tr.append(d1);
      const d2 = el("td"); const lk = el("a",null,c.sube.txt); lk.href = "#" + c.sube.ruta; d2.append(lk, el("small",null,c.sube.boton)); tr.append(d2);
      tr.append(el("td","act-usan", c.usan.length ? c.usan.join(" · ") : "—"));
      tr.append(el("td",null, c.frecuencia[0].toUpperCase() + c.frecuencia.slice(1)));
      const d5 = el("td","act-ult");
      if (r.u){
        if (c.control === "mes" && r.mes) d5.append(el("b",null,`Hasta ${MES[r.mes.mes - 1]} ${r.mes.anio}`), el("small",null,`subido el ${fec(r.u.cargado_en)}`));
        else if (c.control === "info") d5.append(el("b",null,(r.anios || []).join(", ") || "—"), el("small",null,`último el ${fec(r.u.cargado_en)}`));
        else d5.append(el("b",null,fec(r.ref)), el("small",null, r.dias === 0 ? "hoy" : `hace ${r.dias} ${r.dias === 1 ? "día" : "días"}`));
      } else d5.append(el("span","act-muted","—"));
      tr.append(d5);
      const d6 = el("td"); const [et, ec] = ESTADOS[r.estado]; d6.append(el("span","tag " + ec, et)); if (r.avisos.length) d6.append(el("span","act-av","⚠")); d6.title = [r.motivo, ...r.avisos].join(" "); tr.append(d6);
      tb.append(tr);
      if (ab) tb.append(detalle(r, NC));
    }
  }
  if (!L.length){ const tr = el("tr"), td = el("td","empty", S.filtro === "pend" ? "Todo está al día." : "No hay cargas con esta búsqueda."); td.colSpan = NC; tr.append(td); tb.append(tr); }
  t.append(tb); tw.append(t); box.append(tw);
  box.append(el("p","hint",
    "Pulsa un área para plegarla o desplegarla y una carga para ver su detalle y las últimas subidas. «Copiar» copia el nombre del fichero. " +
    `Semáforo: en las cargas semanales, ámbar a partir de ${UMBRALES.semanal[0]} días y rojo a partir de ${UMBRALES.semanal[1]}; en las mensuales por fecha, ${UMBRALES.mensual[0]} y ${UMBRALES.mensual[1]} días. ` +
    "En las que van por meses (cierres, márgenes, nóminas) cuenta el último mes con datos: está al día si tiene el mes anterior (o el de hace dos meses hasta el día 20). " +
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
  fila("Se sube en", `${c.sube.txt} › ${c.sube.boton}`);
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
