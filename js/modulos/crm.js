// APP B10 · Comercial › CRM de clientes
// Submódulo «Plantillas comerciales» (antes «Plantillas clientes»): acuerdos en PDF firmados con un grupo (central de compras)
// o con un cliente, para todos los clientes (tarifa general) y condiciones generales de agentes (todos o uno concreto).
// Cada documento es un PDF subido a la app o un enlace a SharePoint / OneDrive (siempre la última versión, para enviarlo).
// Datos en comercial.crm_documentos y ficheros en el bucket privado «crm-documentos» (migraciones 43, 44 y 95).
import { sb, render, cabecera, nivel, ctx, esAgente } from "../app.js";
import { el, toast, ddMulti } from "../util.js";

const MOD = "crm";
const BUCKET = "crm-documentos";
const MAX_MB = 20;
export const TIPOS_DOC = ["Condiciones pactadas","Condiciones generales","Rappel","Tarifa","Contrato","Ficha de alta","Otro"];
// Los agentes solo consultan y comparten las plantillas (migración 102): no suben, editan ni borran
const ed = () => nivel(MOD) === "editar" && !esAgente();
const cm = () => sb.schema("comercial");
const p2 = n => String(n).padStart(2, "0");
const hoyD = new Date(), hoyKey = `${hoyD.getFullYear()}-${p2(hoyD.getMonth()+1)}-${p2(hoyD.getDate())}`;
const en30 = (() => { const x = new Date(); x.setDate(x.getDate() + 30); return `${x.getFullYear()}-${p2(x.getMonth()+1)}-${p2(x.getDate())}`; })();
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const mb = b => b == null ? "" : b < 1048576 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1048576).toFixed(1).replace(".", ",") + " MB";
const SIN = "(sin grupo)";

const C = { docs:null, clientes:null, grupos:null, apartados:null, loading:false, q:"", tab:"todos", tog:new Map(), todo:null, f:{ tipo:[], estado:[], grupo:[] } };

// ---------------- Vigencia ----------------
const sumaDias = (k, n) => { const d = new Date(Date.UTC(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10) + n)); return d.toISOString().slice(0,10); };
const sumaAnio = k => { const y = +k.slice(0,4) + 1, md = k.slice(5); return md === "02-29" ? `${y}-02-28` : `${y}-${md}`; };
// Con renovación tácita, el fin que cuenta es el del periodo en curso (se prorroga año a año)
export function finEnCurso(d){ let f = d.vigente_hasta; if (!f) return null; if (d.renovacion_tacita) while (f < hoyKey) f = sumaAnio(f); return f; }
export function limitePreaviso(d){ const f = finEnCurso(d); return f && d.renovacion_tacita ? sumaDias(f, -(+d.preaviso_dias || 0)) : null; }
export function estadoDoc(d){
  if (d.renovacion_tacita){
    const lim = limitePreaviso(d); if (!lim) return "Renovación tácita";
    return hoyKey <= lim && lim <= en30 ? "Preaviso en 30 días" : "Renovación tácita";
  }
  if (!d.vigente_hasta) return "Sin fecha de fin";
  if (d.vigente_hasta < hoyKey) return "Caducado";
  if (d.vigente_hasta <= en30) return "Caduca en 30 días";
  return "Vigente";
}
const ESTADOS = ["Vigente","Caduca en 30 días","Caducado","Renovación tácita","Preaviso en 30 días","Sin fecha de fin"];
const claseEstado = e => e === "Caducado" ? "bad" : e === "Caduca en 30 días" || e === "Preaviso en 30 días" ? "warn" : e === "Vigente" || e === "Renovación tácita" ? "ok" : "neutral";
function txtVigencia(d){
  const a = d.vigente_desde ? fec(d.vigente_desde) : "…";
  if (d.renovacion_tacita){
    const f = finEnCurso(d), lim = limitePreaviso(d);
    if (!f) return `${a} – se renueva cada año`;
    return `${a} – ${fec(f)} · se renueva` + (lim && d.preaviso_dias ? ` (preaviso ${d.preaviso_dias} días: hasta ${fec(lim)})` : "");
  }
  return d.vigente_desde || d.vigente_hasta ? `${a} – ${d.vigente_hasta ? fec(d.vigente_hasta) : "sin fin"}` : "";
}

// ---------------- Carga de datos ----------------
async function cargar(){
  C.loading = true;
  try{
    const [d, c, a] = await Promise.all([
      cm().from("crm_documentos").select("*").order("creado_en", { ascending:false }),
      cm().rpc("crm_clientes"),
      cm().from("crm_apartados").select("*").order("orden").order("nombre"),
    ]);
    if (d.error) throw d.error;
    // Apartados configurables (migración 100); sin ella, los apartados fijos por tipo de documento
    if (a.error){ console.warn("Apartados no disponibles:", a.error.message); C.apartados = null; } else C.apartados = a.data || [];
    if (c.error){ console.error(c.error); toast("No se ha podido leer la lista de clientes de AX."); }
    C.docs = d.data || [];
    C.clientes = new Map((c.data || []).map(x => [x.cliente_cod, x]));
    // Grupos (SHOPGROUPID) con el número de clientes de cada uno
    C.grupos = new Map(); for (const x of C.clientes.values()) if (x.grupo) C.grupos.set(x.grupo, (C.grupos.get(x.grupo) || 0) + 1);
  } catch(e){ console.error(e); toast("No se han podido cargar los documentos."); C.docs = C.docs || []; C.clientes = C.clientes || new Map(); C.grupos = C.grupos || new Map(); }
  C.loading = false; render();
}
const recargar = () => { C.docs = null; cargar(); };
const cli = cod => (C.clientes && C.clientes.get(cod)) || null;
const esGrupo = d => d.ambito === "grupo";
const esAgentes = d => d.ambito === "agentes";
const esTodos = d => d.ambito === "general";
const esEnlace = d => !!d.enlace;
const TODOS = "Todos los clientes";
const AGENTES = "Agentes";
const nombreCli = d => (cli(d.cliente_cod) || {}).nombre || d.cliente_nombre || d.cliente_cod;
const grupoCli = cod => (cli(cod) || {}).grupo || SIN;
const grupoDoc = d => esTodos(d) ? TODOS : esAgentes(d) ? AGENTES : esGrupo(d) ? d.grupo : grupoCli(d.cliente_cod);
const clave = d => esTodos(d) ? "T|" : esAgentes(d) ? "A|" + (d.agente || "") : esGrupo(d) ? "G|" + d.grupo : "C|" + d.cliente_cod;
const titular = d => esTodos(d) ? TODOS : esAgentes(d) ? (d.agente ? "Agente " + d.agente : "Condiciones generales de agentes") : esGrupo(d) ? "Grupo " + d.grupo : nombreCli(d);
// Agentes de los clientes de AX (para elegir uno concreto en las condiciones de agentes)
const listaAgentes = () => [...new Set([...(C.clientes || new Map()).values()].map(x => x.agente).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));

// ---------------- Pantalla ----------------
export function renderCrmPlantillas(app){
  document.title = "CRM: plantillas comerciales";
  cabecera(app, "Plantillas comerciales", "Acuerdos, tarifas y documentos (PDF o enlace de SharePoint) de cada grupo (central de compras), cliente, de todos los clientes y de los agentes: condiciones, rappels, tarifas, contratos…", { txt:"Comercial › CRM" }, MOD);
  const box = el("div","pad crm"); box.style.paddingBottom = "32px"; app.append(box);
  if (!C.docs){ if (!C.loading) cargar(); box.append(el("div","card empty","Cargando documentos…")); return; }
  const rr = () => render(), F = C.f;

  // Apartados por tipo de documento (cada documento va a uno; «Todos» los muestra todos)
  const D = C.docs, ap = apartadoActual();
  const cuenta = k => k === "todos" ? D.length : D.filter(d => apartadoDe(d) === k).length;
  const tabs = el("div","seg crm-tabs");
  for (const a of listaApartados(true)){ const n = cuenta(a.k); const b = el("button",null, a.t + (n ? ` (${n})` : "")); b.type = "button"; b.setAttribute("aria-pressed", String(a.k === ap.k)); if (!n && a.k !== "todos") b.classList.add("crm-tab0");
    b.addEventListener("click", () => { C.tab = a.k; rr(); }); tabs.append(b); }
  const fila = el("div","crm-tabsbar"); fila.append(tabs);
  if (ed() && C.apartados){ const ga = el("button","btn small crm-apt","＋ Apartado"); ga.type = "button"; ga.title = "Crear, renombrar, ordenar o eliminar apartados"; ga.addEventListener("click", () => dlgApartados()); fila.append(ga); }
  box.append(fila);

  // Controles: buscar, a quién aplica, avisos y añadir
  const ctl = el("div","ctrl crm-ctl");
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Título, cliente, grupo, agente o código"; q.value = C.q; q.dataset.k = "crm-q";
  q.addEventListener("input", () => { C.q = q.value; rr(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const aplica = [...new Set(D.map(grupoDoc))].sort((a, b) => a === TODOS ? -1 : b === TODOS ? 1 : a === AGENTES ? -1 : b === AGENTES ? 1 : a === SIN ? 1 : b === SIN ? -1 : a.localeCompare(b, "es"));
  ctl.append(ddMulti(ctx.ui, "crm-grp", "Aplica a", aplica.map(v => ({ v, l:v })), F.grupo, v => { F.grupo = v; rr(); }, rr));
  const est = D.map(estadoDoc), n30 = est.filter(e => e === "Caduca en 30 días" || e === "Preaviso en 30 días").length;
  if (n30){ const s = el("button","tag warn crm-aviso", n30 === 1 ? "1 documento caduca o vence el preaviso en 30 días" : `${n30} documentos caducan o vence el preaviso en 30 días`); s.type = "button"; s.title = "Ver solo estos documentos";
    s.addEventListener("click", () => { F.estado = F.estado.length ? [] : ["Caduca en 30 días","Preaviso en 30 días"]; C.tab = "todos"; rr(); }); if (F.estado.length) s.classList.add("act"); ctl.append(s); }
  if (F.grupo.length || F.estado.length || C.q){ const cl = el("button","btn small","Quitar filtros"); cl.type = "button"; cl.addEventListener("click", () => { Object.assign(F, { tipo:[], estado:[], grupo:[] }); C.q = ""; rr(); }); ctl.append(cl); }
  if (ed()){ const up = el("button","btn primary crm-add","＋ Añadir documento"); up.type = "button"; up.addEventListener("click", () => dlgSubir(null, null, ap.k)); ctl.append(up); }
  box.append(ctl);

  if (!D.length){
    const c = el("div","card empty"); c.append(el("p",null,"Todavía no hay documentos."));
    if (ed()) c.append(el("p","hint","Pulsa «＋ Añadir documento», indica a quién aplica (un grupo, un cliente, todos los clientes o los agentes) y elige el PDF o pega el enlace de SharePoint."));
    box.append(c); return;
  }
  // Filtrado y orden: primero los de todos los clientes, después agentes, grupos y clientes; dentro, por título
  const qq = C.q.trim().toLowerCase();
  const ORD = { T:0, A:1, G:2, C:3 };
  const L = D.filter(d => (ap.k === "todos" || apartadoDe(d) === ap.k) && (!F.estado.length || F.estado.includes(estadoDoc(d))) && (!F.grupo.length || F.grupo.includes(grupoDoc(d)))
    && (!qq || [d.cliente_cod, d.grupo, d.agente, titular(d), grupoDoc(d), d.titulo, d.tipo, d.archivo_nombre, d.notas].join(" ").toLowerCase().includes(qq)))
    .sort((a, b) => ORD[clave(a)[0]] - ORD[clave(b)[0]] || titular(a).localeCompare(titular(b), "es") || a.titulo.localeCompare(b.titulo, "es"));
  const vig = L.filter(d => estadoDoc(d) !== "Caducado"), cad = L.filter(d => estadoDoc(d) === "Caducado");
  const seccion = (titulo, docs, clave, abiertoDef, nota) => {
    const open = C.tog.has(clave) ? C.tog.get(clave) : abiertoDef;
    const h = el("button","crm-sec" + (open ? " open" : "")); h.type = "button"; h.title = open ? "Agrupar" : "Desplegar";
    h.append(el("span","chev", open ? "▾" : "▸"), el("b",null,titulo), el("small",null, ` ${docs.length} documento${docs.length === 1 ? "" : "s"}${nota ? " · " + nota : ""}`));
    h.addEventListener("click", () => { C.tog.set(clave, !open); rr(); }); box.append(h);
    if (!open) return;
    if (!docs.length){ box.append(el("p","hint crm-vacio","Ninguno.")); return; }
    const g = el("div","crm-grid"); for (const d of docs) g.append(tarjeta(d)); box.append(g);
  };
  seccion(ap.k === "todos" ? "Vigentes" : ap.t + " vigentes", vig, "sec|vig|" + ap.k, true);
  if (cad.length) seccion("No vigentes", cad, "sec|cad|" + ap.k, true, "caducados; se guardan como histórico");
  box.append(el("p","hint", (C.apartados ? "Cada documento está en un apartado; con permiso de edición, «＋ Apartado» crea, renombra, ordena o elimina apartados y «Editar» cambia el apartado de un documento." : "Cada documento está en el apartado de su tipo (las condiciones de los agentes, en «Agentes»).") + " Arriba, los vigentes; abajo, los caducados. Los PDF y los enlaces de SharePoint se pueden ver, descargar o enviar por correo o WhatsApp (con un PDF guardado, desde el móvil o con Chrome / Edge se envía el propio fichero; con un enlace, se envía el enlace); la «i» muestra a quién aplica, la vigencia, quién lo subió y cuándo. Los documentos con renovación tácita no caducan: se avisa 30 días antes de que acabe el plazo de preaviso."));
}

// ---------------- Tarjeta de un documento ----------------
// Apartados: los de comercial.crm_apartados (configurables) o, sin la migración 100, los fijos por tipo de documento
const FIJOS = [{ k:"tarifas", t:"Tarifas" }, { k:"condiciones", t:"Condiciones comerciales" }, { k:"rappels", t:"Rappels" }, { k:"contratos", t:"Contratos" }, { k:"agentes", t:"Agentes" }, { k:"otros", t:"Otros" }];
const fijoDe = d => esAgentes(d) ? "agentes" : d.tipo === "Tarifa" ? "tarifas" : /^Condiciones/.test(d.tipo || "") ? "condiciones" : d.tipo === "Rappel" ? "rappels" : d.tipo === "Contrato" ? "contratos" : "otros";
const aptExiste = id => !!(C.apartados && C.apartados.some(a => a.id === id));
const apartadoDe = d => C.apartados ? (aptExiste(d.apartado_id) ? String(d.apartado_id) : "sin") : fijoDe(d);
function listaApartados(conTodos){
  const L = C.apartados ? C.apartados.map(a => ({ k:String(a.id), t:a.nombre })) : [...FIJOS];
  if (C.apartados && (C.docs || []).some(d => !aptExiste(d.apartado_id))) L.push({ k:"sin", t:"Sin apartado" });
  return conTodos ? [{ k:"todos", t:"Todos" }, ...L] : L;
}
const apartadoActual = () => listaApartados(true).find(a => a.k === C.tab) || { k:"todos", t:"Todos" };
// Apartado que se propone para un documento nuevo: el que se está viendo o, si no, el que corresponde a su tipo (por nombre)
function aptPropuesto(tipo, ambito, tabActual){
  if (!C.apartados || !C.apartados.length) return null;
  if (tabActual && aptExiste(+tabActual)) return +tabActual;
  const nom = (FIJOS.find(x => x.k === fijoDe({ tipo, ambito })) || {}).t;
  const a = C.apartados.find(x => x.nombre.toLowerCase() === (nom || "").toLowerCase()); return a ? a.id : null;
}
const PALETA = ["#1D3B57","#0F4F49","#4A2C73","#7A3510","#1F4A85","#5B4A12","#6B1E3A","#1E5A3A","#33424C"];
const colorDe = k => { const i = listaApartados(false).findIndex(a => a.k === k); return k === "sin" || i < 0 ? "#33424C" : PALETA[i % PALETA.length]; };
function tarjeta(d){
  const e = estadoDoc(d), k = apartadoDe(d);
  const c = el("article","crm-card" + (e === "Caducado" ? " cad" : ""));
  const cov = el("button","crm-cover"); cov.type = "button"; cov.style.setProperty("--c", colorDe(k)); cov.title = esEnlace(d) ? "Abrir el enlace" : "Ver el PDF"; cov.addEventListener("click", () => abrir(d));
  cov.append(el("span","crm-badge " + (esEnlace(d) ? "lnk" : "pdf"), esEnlace(d) ? "ENLACE" : "PDF"), el("span","crm-cov-tipo", (d.tipo || "Documento").toUpperCase()),
    el("span","crm-cov-tit", d.titulo), el("span","crm-cov-pie", titular(d)));
  const b = el("div","crm-card-body");
  const cab = el("div","crm-card-cab"); cab.append(el("b",null,d.titulo));
  const inf = el("button","crm-info","i"); inf.type = "button"; inf.title = "Información del documento"; inf.setAttribute("aria-label","Información del documento"); inf.addEventListener("click", () => dlgInfo(d)); cab.append(inf);
  const sub = el("div","crm-card-sub"); const vg = txtVigencia(d); if (vg) sub.append(el("span",null, vg));
  if (["Caducado","Caduca en 30 días","Preaviso en 30 días"].includes(e)) sub.append(el("span","tag " + claseEstado(e), e));
  const acc = el("div","crm-card-acc"); const bs = botonesDoc(d, true); bs[0].classList.add("primary"); acc.append(...bs);
  b.append(cab, sub, acc); c.append(cov, b); return c;
}
// Gestión de apartados: crear, renombrar, ordenar y eliminar (los documentos de un apartado eliminado quedan «Sin apartado»)
function dlgApartados(){
  const { dlg, f } = dialogo("dlgCrmApt", "Apartados", "Pestañas de Plantillas comerciales. Cambia el nombre, el orden con las flechas o elimina los que no uses; sus documentos quedan «Sin apartado».");
  const n = id => (C.docs || []).filter(d => d.apartado_id === id).length;
  let filas = C.apartados.map(a => ({ id:a.id, nombre:a.nombre, orig:a.nombre, ordenOrig:a.orden }));
  const borrados = [];
  const lista = el("div","crm-aptlista"); f.append(lista);
  const pinta = enfocar => {
    lista.textContent = "";
    filas.forEach((r, i) => {
      const row = el("div","crm-aptrow");
      const inp = el("input"); inp.value = r.nombre; inp.placeholder = "Nombre del apartado"; inp.maxLength = 60; inp.addEventListener("input", () => { r.nombre = inp.value; });
      const up = el("button","btn small","↑"), dn = el("button","btn small","↓"), del = el("button","btn small danger","Eliminar"); up.type = dn.type = del.type = "button";
      up.title = "Subir"; dn.title = "Bajar"; up.disabled = i === 0; dn.disabled = i === filas.length - 1;
      up.addEventListener("click", () => { [filas[i - 1], filas[i]] = [filas[i], filas[i - 1]]; pinta(); });
      dn.addEventListener("click", () => { [filas[i + 1], filas[i]] = [filas[i], filas[i + 1]]; pinta(); });
      del.addEventListener("click", () => { const k = r.id ? n(r.id) : 0;
        if (k && !confirm(`«${r.orig}» tiene ${k} documento${k === 1 ? "" : "s"}: quedarán «Sin apartado» (no se borran). ¿Eliminar el apartado?`)) return;
        if (r.id) borrados.push(r); filas.splice(i, 1); pinta(); });
      row.append(inp, el("small",null, r.id ? `${n(r.id)} doc.` : "nuevo"), up, dn, del); lista.append(row);
      if (enfocar && i === filas.length - 1) setTimeout(() => inp.focus(), 0);
    });
  };
  const add = el("button","btn small","＋ Añadir apartado"); add.type = "button"; add.addEventListener("click", () => { filas.push({ id:null, nombre:"", orig:"" }); pinta(true); });
  f.append(add);
  const err = el("span","err"); f.append(err);
  const ok = botones(f, dlg, "Guardar");
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    const noms = filas.map(r => r.nombre.trim());
    if (noms.some(x => !x)){ err.textContent = "Todos los apartados necesitan un nombre."; return; }
    const rep = noms.find((x, i) => noms.findIndex(y => y.toLowerCase() === x.toLowerCase()) !== i); if (rep){ err.textContent = `El apartado «${rep}» está repetido.`; return; }
    ok.disabled = true;
    try{
      for (const r of borrados){ const q = await cm().from("crm_apartados").delete().eq("id", r.id); if (q.error) throw q.error; }
      // Primero se quitan los nombres para que renombrar A↔B no choque con el índice único
      const cambian = filas.filter((r, i) => r.id && (r.nombre.trim() !== r.orig || r.ordenOrig !== (i + 1) * 10));
      for (const r of cambian.filter(r => r.nombre.trim() !== r.orig)){ const q = await cm().from("crm_apartados").update({ nombre:`__${r.id}__` }).eq("id", r.id); if (q.error) throw q.error; }
      for (const [i, r] of filas.entries()){
        if (r.id && cambian.includes(r)){ const q = await cm().from("crm_apartados").update({ nombre:r.nombre.trim(), orden:(i + 1) * 10 }).eq("id", r.id); if (q.error) throw q.error; }
        if (!r.id){ const q = await cm().from("crm_apartados").insert({ nombre:r.nombre.trim(), orden:(i + 1) * 10 }); if (q.error) throw q.error; }
      }
    } catch(e2){ console.error(e2); ok.disabled = false; err.textContent = "No se ha podido guardar: " + (e2.message || e2); recargar(); return; }
    dlg.close(); toast("Apartados guardados"); recargar();
  });
  pinta(!filas.length); if (!filas.length) add.click();
  dlg.showModal();
}

// Información adicional: a quién aplica, vigencia, alta, quién lo subió… (y Editar con permiso)
function dlgInfo(d){
  const { dlg, f } = dialogo("dlgCrmInfo", d.titulo, null);
  const e = estadoDoc(d), info = d.ambito === "cliente" ? (cli(d.cliente_cod) || {}) : {};
  const filas = [
    ["Aplica a", esTodos(d) ? "Todos los clientes" : esAgentes(d) ? (d.agente ? "Agente " + d.agente : "Todos los agentes") : esGrupo(d) ? `Grupo ${d.grupo}${C.grupos && C.grupos.get(d.grupo) ? " (" + C.grupos.get(d.grupo) + " clientes en AX)" : ""}` : `${nombreCli(d)} · ${d.cliente_cod}${info.grupo ? " · grupo " + info.grupo : ""}`],
    ...(C.apartados ? [["Apartado", (listaApartados(false).find(a => a.k === apartadoDe(d)) || {}).t || "Sin apartado"]] : []), ["Tipo", d.tipo], ["Estado", e], ["Vigencia", txtVigencia(d) || "Sin fechas"], ["Fecha de firma", fec(d.fecha_firma) || "—"],
    ["Renovación", d.renovacion_tacita ? `Tácita cada año${d.preaviso_dias ? ", preaviso de " + d.preaviso_dias + " días" : ""}` : "No"],
    ["Documento", esEnlace(d) ? "Enlace de SharePoint / OneDrive" : `PDF · ${d.archivo_nombre || ""} · ${mb(d.tamano)}`],
    ["Alta", `${fec((d.creado_en || "").slice(0,10))}${d.subido_por_nombre ? " · " + d.subido_por_nombre : ""}`],
    ["Última modificación", fec((d.actualizado_en || "").slice(0,10)) || "—"],
    ["Notas", d.notas || "—"],
  ];
  const t = el("table","tbl crm-infotbl"); const tb = el("tbody");
  for (const [k, v] of filas){ const tr = el("tr"); tr.append(el("th","l",k), el("td","l", v || "—")); tb.append(tr); }
  t.append(tb); f.append(t);
  const a = el("div","actions");
  if (esEnlace(d)){ const cp = el("button","btn","Copiar enlace"); cp.type = "button"; cp.addEventListener("click", () => copiarEnlace(d)); a.append(cp); }
  if (ed()){ const edb = el("button","btn","Editar"); edb.type = "button"; edb.addEventListener("click", () => { dlg.close(); dlgEditar(d); }); a.append(edb); }
  const cn = el("button","btn primary","Cerrar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); a.append(cn); f.append(a);
  dlg.showModal(); cn.focus();
}

// ---------------- Ver, descargar y enviar ----------------
// PDF subidos: se abren y descargan con un enlace temporal de 5 minutos; para enviarlos se genera un enlace de 7 días.
// Enlaces de SharePoint / OneDrive: se abren y se envían tal cual (siempre la última versión del fichero).
const DIAS_ENVIO = 7;
function botonesDoc(d, grande){
  const b = (t, fn, tip) => { const x = el("button","btn" + (grande ? "" : " small"), t); x.type = "button"; if (tip) x.title = tip; x.addEventListener("click", ev => { ev.stopPropagation(); fn(); }); return x; };
  return [b(esEnlace(d) ? "Abrir" : "Ver", () => abrir(d), esEnlace(d) ? "Abrir en SharePoint / OneDrive" : "Ver el PDF"),
    b("Descargar", () => descargar(d), esEnlace(d) ? "Se abre en SharePoint / OneDrive, desde donde se descarga" : "Descargar el PDF"),
    b("Email", () => enviar(d, "mail"), esEnlace(d) ? "Preparar un correo con el enlace" : puedeCompartirFicheros ? "Enviar el PDF (elige el correo en la ventana de compartir)" : "Preparar un correo con un enlace al PDF"),
    b("WhatsApp", () => enviar(d, "wa"), esEnlace(d) ? "Enviar el enlace por WhatsApp" : puedeCompartirFicheros ? "Enviar el PDF (elige WhatsApp en la ventana de compartir)" : "Enviar un enlace al PDF por WhatsApp")];
}
async function copiarEnlace(d){
  try{ await navigator.clipboard.writeText(d.enlace); toast("Enlace copiado"); }
  catch(e){ prompt("Copia el enlace:", d.enlace); }
}
// Con un PDF guardado, si el dispositivo lo permite (móvil, Windows con Chrome o Edge) se comparte el FICHERO:
// se abre la ventana de compartir del sistema y se elige WhatsApp, Outlook, Gmail… Si no, se envía un enlace.
const FICHEROS = new Map();
const nombrePdf = d => d.archivo_nombre || (d.titulo.replace(/[\\/:*?"<>|]+/g, " ").trim() + ".pdf");
const puedeCompartirFicheros = (() => { try{ return !!(navigator.canShare && navigator.canShare({ files:[new File(["x"], "x.pdf", { type:"application/pdf" })] })); } catch(e){ return false; } })();
async function ficheroDoc(d){
  if (FICHEROS.has(d.archivo_path)) return FICHEROS.get(d.archivo_path);
  const { data, error } = await sb.storage.from(BUCKET).download(d.archivo_path); if (error) throw error;
  const fi = new File([data], nombrePdf(d), { type:"application/pdf" }); FICHEROS.set(d.archivo_path, fi); return fi;
}
async function enviar(d, via){
  if (!esEnlace(d) && puedeCompartirFicheros){
    try{
      const fi = await ficheroDoc(d);
      await navigator.share({ files:[fi], title:d.titulo, text:d.titulo });
      return;
    } catch(e){
      if (e.name === "AbortError") return;   // cerró la ventana de compartir
      if (e.name === "NotAllowedError"){ toast("Documento preparado: pulsa otra vez " + (via === "wa" ? "«WhatsApp»" : "«Email»") + " para enviarlo"); return; }
      console.error(e);   // si falla, se envía el enlace
    }
  }
  const win = via === "wa" ? window.open("", "_blank") : null;
  let u = d.enlace;
  if (!esEnlace(d)){
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.archivo_path, DIAS_ENVIO * 86400);
    if (error){ console.error(error); if (win) win.close(); toast("No se ha podido preparar el enlace del PDF."); return; }
    u = data.signedUrl;
  }
  const vig = d.vigente_desde ? ` (vigente desde el ${fec(d.vigente_desde)})` : "";
  const cad = esEnlace(d) ? "" : `\n(El enlace caduca en ${DIAS_ENVIO} días.)`;
  if (via === "wa"){
    const txt = `${d.titulo}${vig}: ${u}${cad}`, url = `https://wa.me/?text=${encodeURIComponent(txt)}`;
    if (win) win.location.href = url; else location.href = url;
  } else dlgCorreo(d, u, vig, cad);
}
// Correo con el enlace escondido detrás del título: mailto solo admite texto, así que el mensaje (con el enlace como
// etiqueta) se copia al portapapeles y se abre el correo con el asunto; en el cuerpo se pega con Ctrl+V.
const escH = t => String(t).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" })[c]);
function dlgCorreo(d, u, vig, cad){
  const plano = `Hola,\n\nTe envío ${d.titulo}${vig}:\n${u}${cad}\n\nUn saludo.`;
  const html = `<p>Hola,</p><p>Te envío <a href="${escH(u)}">${escH(d.titulo)}</a>${escH(vig)}.</p>${cad ? `<p style="color:#666">El enlace caduca en ${DIAS_ENVIO} días.</p>` : ""}<p>Un saludo.</p>`;
  const mailto = cuerpo => `mailto:?subject=${encodeURIComponent(d.titulo)}` + (cuerpo ? `&body=${encodeURIComponent(cuerpo)}` : "");
  const { dlg, f } = dialogo("dlgCrmCorreo", "Enviar por correo", "El mensaje se copia con el enlace detrás del título. Al abrirse el correo, haz clic en el cuerpo y pulsa Ctrl+V (en Mac, Cmd+V).");
  const pre = el("div","crm-mailpre"); pre.innerHTML = html; pre.querySelectorAll("a").forEach(a => { a.target = "_blank"; a.rel = "noopener"; }); f.append(pre);
  const err = el("span","err"); f.append(err);
  const a = el("div","actions");
  const txt = el("button","btn","Enviar con la dirección completa"); txt.type = "button"; txt.title = "Abre el correo con el texto ya puesto y la dirección del enlace a la vista";
  txt.addEventListener("click", () => { dlg.close(); location.href = mailto(plano); });
  const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close());
  const ok = el("button","btn primary","Copiar y abrir correo"); ok.type = "button";
  ok.addEventListener("click", async () => {
    try{
      if (!window.ClipboardItem || !navigator.clipboard?.write) throw new Error("sin portapapeles");
      await navigator.clipboard.write([new ClipboardItem({ "text/html":new Blob([html], { type:"text/html" }), "text/plain":new Blob([plano], { type:"text/plain" }) })]);
    } catch(e){ console.warn(e); err.textContent = "Este navegador no deja copiar el mensaje con formato: usa «Enviar con la dirección completa»."; return; }
    dlg.close(); toast("Mensaje copiado: en el correo, pulsa Ctrl+V en el cuerpo"); location.href = mailto("");
  });
  a.append(txt, cn, ok); f.append(a);
  dlg.showModal(); ok.focus();
}
async function urlFirmada(d, descarga){
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.archivo_path, 300, descarga ? { download: d.archivo_nombre || (d.titulo + ".pdf") } : undefined);
  if (error){ console.error(error); toast("No se ha podido abrir el documento."); return null; }
  return data.signedUrl;
}
async function abrir(d){
  if (esEnlace(d)){ window.open(d.enlace, "_blank", "noopener"); return; }
  const win = window.open("", "_blank");   // se abre ya, para que el navegador no la bloquee
  const u = await urlFirmada(d, false);
  if (!u){ if (win) win.close(); return; }
  if (win) win.location.href = u; else location.href = u;
}
async function descargar(d){
  if (esEnlace(d)) return abrir(d);
  const u = await urlFirmada(d, true); if (!u) return;
  const a = el("a"); a.href = u; a.download = d.archivo_nombre || ""; document.body.append(a); a.click(); a.remove();
}

// ---------------- Formularios ----------------
function dialogo(id, titulo, sub){
  let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog","crm-dlg"); dlg.id = id; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f); f.append(el("h2",null,titulo)); if (sub) f.append(el("p","sub",sub));
  dlg.addEventListener("close", () => dlg.remove()); return { dlg, f };
}
const campo = (lab, node, hint) => { const x = el("div","f"); const l = el("label",null,lab); if (node.id) l.htmlFor = node.id; x.append(l, node); if (hint) x.append(el("span","hint",hint)); return x; };
function botones(f, dlg, txt, extra){ const a = el("div","actions"); if (extra) a.append(extra); const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary", txt); a.append(cn, ok); f.append(a); return ok; }

// Campos comunes: tipo, título, firma, vigencia (con renovación tácita y preaviso) y notas
function camposDoc(f, d){
  const tipo = el("select"); tipo.id = "crmTipo"; for (const x of [...new Set([...TIPOS_DOC, d.tipo].filter(Boolean))]) tipo.append(new Option(x, x)); tipo.value = d.tipo || "Condiciones pactadas";
  const tit = el("input"); tit.id = "crmTit"; tit.autocomplete = "off"; tit.value = d.titulo || ""; tit.placeholder = "Ej.: Acuerdo comercial 2026";
  const firma = el("input"); firma.type = "date"; firma.id = "crmFirma"; firma.value = d.fecha_firma || "";
  const desde = el("input"); desde.type = "date"; desde.id = "crmDesde"; desde.value = d.vigente_desde || "";
  const hasta = el("input"); hasta.type = "date"; hasta.id = "crmHasta"; hasta.value = d.vigente_hasta || "";
  const tac = el("input"); tac.type = "checkbox"; tac.id = "crmTac"; tac.checked = !!d.renovacion_tacita;
  const lt = el("label","chk"); lt.append(tac, " Se renueva tácitamente cada año");
  const pre = el("input"); pre.type = "number"; pre.min = "0"; pre.max = "365"; pre.step = "1"; pre.id = "crmPre"; pre.value = d.preaviso_dias ?? ""; pre.placeholder = "p. ej. 30";
  const preW = campo("Preaviso para no renovar (días)", pre, "Se avisa 30 días antes de que acabe el plazo.");
  const notas = el("textarea"); notas.id = "crmNotas"; notas.rows = 2; notas.value = d.notas || ""; notas.placeholder = "Opcional: resumen de condiciones, quién lo firmó…";
  // Apartado (si existen los apartados configurables): se propone según el tipo hasta que se elige a mano
  let apt = null, aptTocado = !!d.apartado_id;
  if (C.apartados){ apt = el("select"); apt.id = "crmApt"; apt.append(new Option("Sin apartado", "")); for (const a of C.apartados) apt.append(new Option(a.nombre, String(a.id)));
    const ini = aptExiste(d.apartado_id) ? d.apartado_id : aptPropuesto(d.tipo || "Condiciones pactadas", d.ambito, d._tab); apt.value = ini ? String(ini) : "";
    if (d._tab && aptExiste(+d._tab)) aptTocado = true;
    apt.addEventListener("change", () => { aptTocado = true; }); }
  let ambActual = d.ambito;
  const sincApt = ambito => { if (ambito) ambActual = ambito; if (apt && !aptTocado){ const p2 = aptPropuesto(tipo.value, ambActual, null); apt.value = p2 ? String(p2) : ""; } };
  tipo.addEventListener("change", () => sincApt());
  if (apt) f.append(campo("Apartado", apt, "Pestaña de Plantillas comerciales donde se verá el documento."));
  const f2a = el("div","f2"); f2a.append(campo("Tipo de documento", tipo), campo("Fecha de firma", firma));
  const f2b = el("div","f2"); f2b.append(campo("Vigente desde", desde), campo("Vigente hasta", hasta, "Vacío = no caduca."));
  const sinc = () => { preW.hidden = !tac.checked; };
  tac.addEventListener("change", sinc); sinc();
  f.append(f2a, campo("Título", tit), f2b, lt, preW, campo("Notas", notas));
  return { tipo, tit, firma, desde, hasta, tac, pre, notas, apt, sincApt };
}
function datosDoc(c){
  return { tipo:c.tipo.value, fecha_firma:c.firma.value || null, vigente_desde:c.desde.value || null, vigente_hasta:c.hasta.value || null,
    renovacion_tacita:c.tac.checked, preaviso_dias:c.tac.checked && c.pre.value !== "" ? Math.round(+c.pre.value) : null, notas:c.notas.value.trim() || null,
    ...(c.apt ? { apartado_id:c.apt.value ? +c.apt.value : null } : {}) };
}
function validarDoc(c, err){
  if (c.desde.value && c.hasta.value && c.hasta.value < c.desde.value){ err.textContent = "La fecha de fin no puede ser anterior a la de inicio."; c.hasta.focus(); return false; }
  if (c.tac.checked && c.pre.value !== "" && (+c.pre.value < 0 || +c.pre.value > 365)){ err.textContent = "El preaviso debe estar entre 0 y 365 días."; c.pre.focus(); return false; }
  return true;
}
const sinExt = n => n.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim();
const esPdf = fi => fi.type === "application/pdf" || /\.pdf$/i.test(fi.name);
const limpio = x => String(x).replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
const ruta = t => `${t.ambito === "general" ? "general" : t.ambito === "agentes" ? "agentes" : t.ambito === "grupo" ? "grupo_" + (limpio(t.grupo) || "sin_nombre") : (limpio(t.cliente_cod) || "sin_codigo")}/${crypto.randomUUID()}.pdf`;
async function subirFichero(path, fi){
  const { error } = await sb.storage.from(BUCKET).upload(path, fi, { contentType:"application/pdf", upsert:false });
  if (error) throw error;
}

// fijo: { ambito:"grupo", grupo }, { ambito:"cliente", cod }, { ambito:"general" } o { ambito:"agentes", agente } cuando se sube desde la fila de un grupo, cliente, todos o agentes
// alTerminar: función a la que llamar al subir (desde la ficha del cliente); si no, se recarga esta pantalla
function dlgSubir(fijo, alTerminar, tabActual){
  const { dlg, f } = dialogo("dlgCrmSubir", "Añadir documento", fijo ? null : "Indica a quién aplica y sube uno o varios PDF (máximo " + MAX_MB + " MB cada uno) o pega el enlace de SharePoint / OneDrive.");
  let ambito = fijo ? fijo.ambito : "grupo";
  // Con quién está firmado: grupo (central de compras), cliente o condiciones generales de agentes
  const seg = el("div","seg"); const bG = el("button",null,"Un grupo (central de compras)"), bC = el("button",null,"Un cliente"), bT = el("button",null,"Todos los clientes"), bA = el("button",null,"Condiciones generales agentes"); bG.type = bC.type = bT.type = bA.type = "button"; seg.append(bG, bC, bT, bA);
  const segW = campo("Aplica a", seg); if (fijo) segW.hidden = true;
  // Grupo: SHOPGROUPID de AX
  const listaG = [...(C.grupos || new Map()).entries()].sort((a, b) => a[0].localeCompare(b[0], "es"));
  const gIn = el("input"); gIn.id = "crmGrp"; gIn.autocomplete = "off"; gIn.placeholder = "Escribe el grupo (SHOPGROUPID de AX)"; gIn.setAttribute("list", "crmGrpLista");
  const dlG = el("datalist"); dlG.id = "crmGrpLista"; for (const [g, n] of listaG) dlG.append(new Option(g, `${n} clientes`));
  const gElegido = () => { const v = gIn.value.trim(); if (!v) return null; return listaG.find(([g]) => g.toLowerCase() === v.toLowerCase())?.[0] || null; };
  const gInfo = el("span","hint");
  const pintaG = () => { if (fijo && fijo.ambito === "grupo"){ gInfo.textContent = "El acuerdo aplica a todos los clientes del grupo."; return; } const g = gElegido(); gInfo.textContent = g ? `${C.grupos.get(g)} clientes de AX en este grupo: el acuerdo aplica a todos.` : (gIn.value.trim() ? "Elige un grupo de la lista." : ""); };
  gIn.addEventListener("input", pintaG);
  if (fijo && fijo.ambito === "grupo"){ gIn.value = fijo.grupo; gIn.disabled = true; }
  const gW = campo("Grupo", gIn); gW.append(dlG, gInfo);
  if (!listaG.length && !fijo) gInfo.textContent = "No se ha podido leer la lista de grupos de AX: recarga la página.";
  // Cliente: buscador por nombre o código sobre la lista de clientes de AX
  const lista = [...(C.clientes || new Map()).values()].sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
  const etiqueta = x => `${x.nombre || "(sin nombre)"} · ${x.cliente_cod}`;
  const cIn = el("input"); cIn.id = "crmCli"; cIn.autocomplete = "off"; cIn.placeholder = "Escribe el nombre o el código del cliente"; cIn.setAttribute("list", "crmCliLista");
  const dl = el("datalist"); dl.id = "crmCliLista"; for (const x of lista) dl.append(new Option(etiqueta(x)));
  const elegido = () => { const v = cIn.value.trim(); if (!v) return null; const m = / · ([^·]+)$/.exec(v); const cod = m ? m[1].trim() : v;
    return cli(cod) || lista.find(x => (x.nombre || "").toLowerCase() === v.toLowerCase()) || null; };
  const cInfo = el("span","hint");
  const pintaInfo = () => { if (fijo && fijo.ambito === "cliente"){ cInfo.textContent = ""; return; } const x = elegido(); cInfo.textContent = x ? [x.nif && "NIF " + x.nif, x.grupo && "Grupo " + x.grupo, x.provincia, x.agente && "Agente " + x.agente].filter(Boolean).join(" · ") || "Cliente de AX" : (cIn.value.trim() ? "Elige un cliente de la lista." : ""); };
  cIn.addEventListener("input", pintaInfo);
  if (fijo && fijo.ambito === "cliente"){ const x = cli(fijo.cod); cIn.value = x ? etiqueta(x) : (fijo.nombre ? fijo.nombre + " · " + fijo.cod : fijo.cod); cIn.disabled = true; }
  const cW = campo("Cliente", cIn); cW.append(dl, cInfo);
  if (!lista.length && !fijo) cInfo.textContent = "No se ha podido leer la lista de clientes de AX: recarga la página.";
  // Agentes: vacío = condiciones para todos los agentes; o un agente concreto de la lista
  const agentes = listaAgentes();
  const aIn = el("input"); aIn.id = "crmAge"; aIn.autocomplete = "off"; aIn.placeholder = "Vacío = todos los agentes"; aIn.setAttribute("list", "crmAgeLista");
  const dlA = el("datalist"); dlA.id = "crmAgeLista"; for (const a of agentes) dlA.append(new Option(a));
  const aInfo = el("span","hint");
  const aElegido = () => { const v = aIn.value.trim(); if (!v) return ""; return agentes.find(a => a.toLowerCase() === v.toLowerCase()) || null; };
  const pintaA = () => { const a = aElegido(); aInfo.textContent = a === "" ? "Aplican a todos los agentes." : a ? "Solo para este agente." : "Elige un agente de la lista o déjalo vacío."; };
  aIn.addEventListener("input", pintaA);
  if (fijo && fijo.ambito === "agentes"){ aIn.value = fijo.agente || ""; aIn.disabled = true; }
  const aW = campo("Agente (opcional)", aIn); aW.append(dlA, aInfo);
  const pintaAmb = () => { bG.setAttribute("aria-pressed", String(ambito === "grupo")); bC.setAttribute("aria-pressed", String(ambito === "cliente")); bA.setAttribute("aria-pressed", String(ambito === "agentes")); bT.setAttribute("aria-pressed", String(ambito === "general"));
    gW.hidden = ambito !== "grupo"; cW.hidden = ambito !== "cliente"; aW.hidden = ambito !== "agentes"; };
  bG.addEventListener("click", () => { ambito = "grupo"; pintaAmb(); c.sincApt(ambito); gIn.focus(); }); bC.addEventListener("click", () => { ambito = "cliente"; pintaAmb(); c.sincApt(ambito); cIn.focus(); });
  bA.addEventListener("click", () => { ambito = "agentes"; pintaAmb(); if (c.tipo.value === "Condiciones pactadas") c.tipo.value = "Condiciones generales"; c.sincApt(ambito); aIn.focus(); });
  bT.addEventListener("click", () => { ambito = "general"; pintaAmb(); c.sincApt(ambito); });
  f.append(segW, gW, cW, aW); pintaAmb(); pintaA();
  // Origen: fichero PDF o enlace de SharePoint / OneDrive
  let origen = "pdf";
  const so = el("div","seg"); const bP = el("button",null,"Subir PDF"), bL = el("button",null,"Enlace (SharePoint / OneDrive)"); bP.type = bL.type = "button"; so.append(bP, bL);
  const soW = campo("Documento", so);
  const url = el("input"); url.type = "url"; url.id = "crmUrl"; url.autocomplete = "off"; url.placeholder = "https://…sharepoint.com/…";
  const urlW = campo("Enlace", url, "Copia el enlace de compartir del fichero en SharePoint / OneDrive. Se abre siempre la última versión del fichero; para que los clientes puedan abrirlo, el enlace tiene que permitir el acceso a quien lo reciba.");

  const fi = el("input"); fi.type = "file"; fi.id = "crmFich"; fi.accept = "application/pdf,.pdf"; fi.multiple = true;
  const fiW = campo("Ficheros PDF", fi, "Con varios ficheros, cada uno se guarda con su nombre como título y los mismos datos de abajo.");
  const pintaOr = () => { bP.setAttribute("aria-pressed", String(origen === "pdf")); bL.setAttribute("aria-pressed", String(origen === "enlace")); fiW.hidden = origen !== "pdf"; urlW.hidden = origen !== "enlace"; };
  bP.addEventListener("click", () => { origen = "pdf"; pintaOr(); fi.focus(); }); bL.addEventListener("click", () => { origen = "enlace"; pintaOr(); c.tit.disabled = false; url.focus(); });
  f.append(soW, fiW, urlW); pintaOr();
  const c = camposDoc(f, { ...(fijo && fijo.ambito === "agentes" ? { tipo:"Condiciones generales" } : {}), ambito:fijo ? fijo.ambito : "grupo", _tab:tabActual && tabActual !== "todos" ? tabActual : null });
  fi.addEventListener("change", () => { const n = fi.files.length; c.tit.disabled = n > 1; if (n === 1 && !c.tit.value) c.tit.value = sinExt(fi.files[0].name); if (n > 1) c.tit.value = ""; c.tit.placeholder = n > 1 ? `${n} ficheros: se usa el nombre de cada uno` : "Ej.: Acuerdo comercial 2026"; });
  const err = el("span","err"); f.append(err);
  const ok = botones(f, dlg, "Subir");
  pintaInfo(); pintaG();
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    let tit;   // titular del acuerdo
    if (ambito === "agentes"){
      const a = fijo && fijo.ambito === "agentes" ? (fijo.agente || "") : aElegido();
      if (a == null){ err.textContent = "Elige un agente de la lista o deja el campo vacío para todos."; return aIn.focus(); }
      tit = { ambito:"agentes", agente:a || null, grupo:null, cliente_cod:null, cliente_nombre:null };
    } else if (ambito === "general"){
      tit = { ambito:"general", agente:null, grupo:null, cliente_cod:null, cliente_nombre:null };
    } else if (ambito === "grupo"){
      const g = fijo && fijo.ambito === "grupo" ? fijo.grupo : gElegido();
      if (!g){ err.textContent = "Elige el grupo de la lista."; return gIn.focus(); }
      tit = { ambito:"grupo", grupo:g, cliente_cod:null, cliente_nombre:null };
    } else {
      const x = fijo && fijo.ambito === "cliente" ? (cli(fijo.cod) || { cliente_cod:fijo.cod, nombre:fijo.nombre || null }) : elegido();
      if (!x){ err.textContent = "Elige el cliente de la lista (por nombre o código)."; return cIn.focus(); }
      tit = { ambito:"cliente", grupo:null, cliente_cod:x.cliente_cod, cliente_nombre:x.nombre || null };
    }
    if (origen === "enlace"){
      const u = url.value.trim();
      if (!/^https:\/\/\S+$/i.test(u)){ err.textContent = "Pega un enlace que empiece por https://"; return url.focus(); }
      if (!c.tit.value.trim()){ err.textContent = "Ponle un título."; return c.tit.focus(); }
      if (!validarDoc(c, err)) return;
      ok.disabled = true; ok.textContent = "Guardando…";
      const r = await cm().from("crm_documentos").insert({ ...tit, ...datosDoc(c), titulo:c.tit.value.trim(), enlace:u, archivo_path:null, archivo_nombre:null, tamano:null, subido_por_nombre:ctx.me.nombre || ctx.session.user.email });
      if (r.error){ console.error(r.error); ok.disabled = false; ok.textContent = "Subir"; err.textContent = "No se ha podido guardar: " + r.error.message + (/enlace|archivo_path/.test(r.error.message) ? " (¿falta la migración 99?)" : ""); return; }
      dlg.close(); toast("Enlace guardado"); C.tog.set(clave(tit), true); (alTerminar || recargar)(); return;
    }
    const files = [...fi.files];
    if (!files.length){ err.textContent = "Elige al menos un fichero PDF."; return fi.focus(); }
    const malos = files.filter(z => !esPdf(z)); if (malos.length){ err.textContent = `Solo se admiten PDF: ${malos.map(z => z.name).join(", ")}.`; return fi.focus(); }
    const grandes = files.filter(z => z.size > MAX_MB * 1048576); if (grandes.length){ err.textContent = `Superan ${MAX_MB} MB: ${grandes.map(z => z.name).join(", ")}.`; return fi.focus(); }
    if (files.length === 1 && !c.tit.value.trim()){ err.textContent = "Ponle un título."; return c.tit.focus(); }
    if (!validarDoc(c, err)) return;
    ok.disabled = true; let hechos = 0;
    for (const z of files){
      ok.textContent = files.length > 1 ? `Subiendo ${hechos + 1} de ${files.length}…` : "Subiendo…";
      const path = ruta(tit);
      try{
        await subirFichero(path, z);
        const r = await cm().from("crm_documentos").insert({ ...tit, ...datosDoc(c), titulo: files.length === 1 ? c.tit.value.trim() : sinExt(z.name),
          archivo_path:path, archivo_nombre:z.name, tamano:z.size, subido_por_nombre:ctx.me.nombre || ctx.session.user.email });
        if (r.error){ await sb.storage.from(BUCKET).remove([path]); throw r.error; }
        hechos++;
      } catch(e2){ console.error(e2); err.textContent = `No se ha podido subir «${z.name}»: ${e2.message || e2}` + (hechos ? ` (sí se subieron ${hechos}).` : ""); ok.disabled = false; ok.textContent = "Subir"; if (hechos) (alTerminar || recargar)(); return; }
    }
    dlg.close(); toast(hechos > 1 ? `${hechos} documentos subidos` : "Documento subido"); C.tog.set(clave(tit), true); (alTerminar || recargar)();
  });
  dlg.showModal(); (fijo ? fi : gIn).focus();
}

function dlgEditar(d){
  const { dlg, f } = dialogo("dlgCrmEditar", "Editar documento", `${titular(d)}${d.ambito === "cliente" ? " · " + d.cliente_cod : ""} · ${esEnlace(d) ? "enlace" : d.archivo_nombre || ""}`);
  const c = camposDoc(f, d);
  const fi = el("input"); fi.type = "file"; fi.id = "crmSust"; fi.accept = "application/pdf,.pdf";
  const url = el("input"); url.type = "url"; url.id = "crmUrlEd"; url.autocomplete = "off"; url.value = d.enlace || "";
  if (esEnlace(d)) f.append(campo("Enlace", url, "Enlace de compartir de SharePoint / OneDrive."), campo("Guardar el PDF en lugar del enlace (opcional)", fi, "Descarga el PDF de SharePoint y elígelo aquí: se guarda en la app y al enviarlo por correo o WhatsApp se manda el documento, no el enlace."));
  else f.append(campo("Sustituir el PDF (opcional)", fi, "El fichero anterior se elimina."));
  const err = el("span","err"); f.append(err);
  const del = el("button","btn danger","Eliminar"); del.type = "button"; del.style.marginRight = "auto";
  del.addEventListener("click", async () => {
    if (!confirm(`¿Eliminar «${d.titulo}» de ${titular(d)}?${esEnlace(d) ? " (Solo se quita de la app; el fichero de SharePoint no se toca.)" : " Se borra también el PDF."} No se puede deshacer.`)) return;
    del.disabled = true;
    const s = esEnlace(d) ? { error:null } : await sb.storage.from(BUCKET).remove([d.archivo_path]);
    if (s.error){ console.error(s.error); del.disabled = false; err.textContent = "No se ha podido borrar el PDF."; return; }
    const r = await cm().from("crm_documentos").delete().eq("id", d.id);
    if (r.error){ console.error(r.error); del.disabled = false; err.textContent = "No se ha podido eliminar: " + r.error.message; return; }
    dlg.close(); toast("Documento eliminado"); recargar();
  });
  const ok = botones(f, dlg, "Guardar", del);
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    if (!c.tit.value.trim()){ err.textContent = "Ponle un título."; return c.tit.focus(); }
    if (!validarDoc(c, err)) return;
    const z = fi.files[0];
    if (esEnlace(d) && !z && !/^https:\/\/\S+$/i.test(url.value.trim())){ err.textContent = "Pega un enlace que empiece por https://"; return url.focus(); }
    if (z && !esPdf(z)){ err.textContent = "Solo se admiten PDF."; return fi.focus(); }
    if (z && z.size > MAX_MB * 1048576){ err.textContent = `El fichero supera ${MAX_MB} MB.`; return fi.focus(); }
    ok.disabled = true;
    const cambios = { ...datosDoc(c), titulo:c.tit.value.trim() };
    if (esEnlace(d)) cambios.enlace = z ? null : url.value.trim();
    let viejo = null;
    if (z){
      const path = ruta(d);
      try{ await subirFichero(path, z); } catch(e2){ console.error(e2); ok.disabled = false; err.textContent = "No se ha podido subir el PDF nuevo: " + (e2.message || e2); return; }
      Object.assign(cambios, { archivo_path:path, archivo_nombre:z.name, tamano:z.size, subido_por_nombre:ctx.me.nombre || ctx.session.user.email });
      viejo = d.archivo_path;
    }
    const r = await cm().from("crm_documentos").update(cambios).eq("id", d.id);
    if (r.error){ console.error(r.error); if (z) await sb.storage.from(BUCKET).remove([cambios.archivo_path]); ok.disabled = false; err.textContent = "No se ha podido guardar: " + r.error.message; return; }
    if (viejo) await sb.storage.from(BUCKET).remove([viejo]);
    dlg.close(); toast("Documento guardado"); recargar();
  });
  dlg.showModal(); c.tit.focus();
}

// Para la ficha del cliente (Tabla de clientes › pestaña Acuerdos)
export { dlgSubir as subirAcuerdo, abrir as abrirAcuerdo, descargar as descargarAcuerdo, botonesDoc, txtVigencia, claseEstado };
