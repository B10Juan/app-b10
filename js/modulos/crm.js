// APP B10 · Comercial › CRM de clientes
// Submódulo «Plantillas comerciales» (antes «Plantillas clientes»): acuerdos en PDF firmados con un grupo (central de compras)
// o con un cliente, para todos los clientes (tarifa general) y condiciones generales de agentes (todos o uno concreto).
// Cada documento es un PDF subido a la app o un enlace a SharePoint / OneDrive (siempre la última versión, para enviarlo).
// Datos en comercial.crm_documentos y ficheros en el bucket privado «crm-documentos» (migraciones 43, 44 y 95).
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, ddMulti } from "../util.js";

const MOD = "crm";
const BUCKET = "crm-documentos";
const MAX_MB = 20;
export const TIPOS_DOC = ["Condiciones pactadas","Condiciones generales","Rappel","Tarifa","Contrato","Ficha de alta","Otro"];
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const p2 = n => String(n).padStart(2, "0");
const hoyD = new Date(), hoyKey = `${hoyD.getFullYear()}-${p2(hoyD.getMonth()+1)}-${p2(hoyD.getDate())}`;
const en30 = (() => { const x = new Date(); x.setDate(x.getDate() + 30); return `${x.getFullYear()}-${p2(x.getMonth()+1)}-${p2(x.getDate())}`; })();
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const mb = b => b == null ? "" : b < 1048576 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1048576).toFixed(1).replace(".", ",") + " MB";
const SIN = "(sin grupo)";

const C = { docs:null, clientes:null, grupos:null, loading:false, q:"", tog:new Map(), todo:null, f:{ tipo:[], estado:[], grupo:[] } };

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
    const [d, c] = await Promise.all([
      cm().from("crm_documentos").select("*").order("creado_en", { ascending:false }),
      cm().rpc("crm_clientes"),
    ]);
    if (d.error) throw d.error;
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

  // KPIs (sobre todos los documentos)
  const D = C.docs, est = D.map(estadoDoc);
  const nCad = est.filter(e => e === "Caducado").length, n30 = est.filter(e => e === "Caduca en 30 días" || e === "Preaviso en 30 días").length;
  const nG = new Set(D.filter(esGrupo).map(clave)).size, nC = new Set(D.filter(d => d.ambito === "cliente").map(clave)).size, nA = D.filter(esAgentes).length, nT = D.filter(esTodos).length;
  const k = el("div","kpis"); const kp = (t, v, s, cl, filtro) => { const d = el("div","kpi"+(cl ? " "+cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s));
    if (filtro){ d.classList.add("kclick"); d.title = "Ver solo estos documentos"; d.addEventListener("click", () => { const igual = F.estado.length === filtro.length && filtro.every(x => F.estado.includes(x)); F.estado = igual ? [] : [...filtro]; C.todo = true; rr(); }); } return d; };
  k.append(kp("Documentos", String(D.length), mb(D.reduce((s, x) => s + (+x.tamano || 0), 0)) + ((n) => n ? ` · ${n} enlaces` : "")(D.filter(esEnlace).length)),
    kp("Grupos y clientes con acuerdos", String(nG + nC), `${nG} grupos · ${nC} clientes` + (nT ? ` · ${nT} para todos` : "") + (nA ? ` · ${nA} de agentes` : "")),
    kp("Avisos en 30 días", String(n30), n30 ? "caducan o vence el preaviso · pulsa para verlos" : "ninguno", n30 ? "warn" : "", n30 ? ["Caduca en 30 días","Preaviso en 30 días"] : null),
    kp("Caducados", String(nCad), nCad ? "pulsa para verlos" : "ninguno", nCad ? "bad" : "", nCad ? ["Caducado"] : null));
  box.append(k);

  // Controles
  const ctl = el("div","ctrl");
  if (ed()){ const up = el("button","btn primary","＋ Añadir documento"); up.type = "button"; up.addEventListener("click", () => dlgSubir(null)); ctl.append(up); }
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Grupo, cliente, agente, código, título o fichero"; q.value = C.q; q.dataset.k = "crm-q";
  q.addEventListener("input", () => { C.q = q.value; C.todo = C.q ? true : C.todo; rr(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const opts = vals => vals.map(v => ({ v, l:v }));
  const tiposUsados = [...new Set([...TIPOS_DOC, ...D.map(x => x.tipo)])];
  const grupos = [...new Set(D.map(grupoDoc))].sort((a, b) => a === TODOS ? -1 : b === TODOS ? 1 : a === AGENTES ? -1 : b === AGENTES ? 1 : a === SIN ? 1 : b === SIN ? -1 : a.localeCompare(b, "es"));
  ctl.append(ddMulti(ctx.ui, "crm-tipo", "Tipo", opts(tiposUsados), F.tipo, v => { F.tipo = v; rr(); }, rr),
    ddMulti(ctx.ui, "crm-est", "Vigencia", opts(ESTADOS), F.estado, v => { F.estado = v; rr(); }, rr),
    ddMulti(ctx.ui, "crm-grp", "Grupo", opts(grupos), F.grupo, v => { F.grupo = v; rr(); }, rr));
  if (F.tipo.length || F.estado.length || F.grupo.length || C.q){ const cl = el("button","btn small","Quitar filtros"); cl.type = "button"; cl.addEventListener("click", () => { Object.assign(F, { tipo:[], estado:[], grupo:[] }); C.q = ""; C.todo = null; rr(); }); ctl.append(cl); }
  box.append(ctl);

  // Filtrado (el filtro Grupo incluye los acuerdos del grupo y los de sus clientes)
  const qq = C.q.trim().toLowerCase();
  const L = D.filter(d => (!F.tipo.length || F.tipo.includes(d.tipo)) && (!F.estado.length || F.estado.includes(estadoDoc(d))) && (!F.grupo.length || F.grupo.includes(grupoDoc(d)))
    && (!qq || [d.cliente_cod, d.grupo, d.agente, esTodos(d) ? "todos general" : esAgentes(d) ? "agentes " + titular(d) : esGrupo(d) ? "" : nombreCli(d), grupoDoc(d), d.titulo, d.archivo_nombre, d.notas].join(" ").toLowerCase().includes(qq)));
  const porT = new Map(); for (const d of L){ const kk = clave(d); if (!porT.has(kk)) porT.set(kk, []); porT.get(kk).push(d); }
  // primero las condiciones de agentes (las generales antes), después los grupos y por último los clientes, cada uno por orden alfabético
  const ORD = { T:0, A:1, G:2, C:3 };
  const claves = [...porT.keys()].sort((a, b) => ORD[a[0]] - ORD[b[0]] || (a === "A|" ? -1 : b === "A|" ? 1 : 0) || titular(porT.get(a)[0]).localeCompare(titular(porT.get(b)[0]), "es"));
  const gruposConDoc = new Set(D.filter(esGrupo).map(d => d.grupo));

  if (!D.length){
    const c = el("div","card empty"); c.append(el("p",null,"Todavía no hay documentos."));
    if (ed()) c.append(el("p","hint","Pulsa «＋ Añadir documento», indica a quién aplica (un grupo, un cliente, todos los clientes o los agentes) y elige el PDF o pega el enlace de SharePoint."));
    box.append(c); return;
  }
  // Plegar / desplegar todo
  const bar = el("div","crm-bar"); bar.append(el("span","hint",`${L.length} documentos de ${claves.length} grupos, clientes y agentes`));
  const ab = el("button","btn small","Desplegar todo"), pl = el("button","btn small","Agrupar todo"); ab.type = pl.type = "button";
  ab.addEventListener("click", () => { C.todo = true; C.tog.clear(); rr(); }); pl.addEventListener("click", () => { C.todo = false; C.tog.clear(); rr(); });
  bar.append(ab, pl); box.append(bar);

  const w = el("div","tblwrap"); const t = el("table","tbl crm-tbl");
  const th = el("thead"), hr = el("tr");
  for (const [h, c] of [["Grupo, cliente o agentes / documento","l"],["Tipo","l"],["Vigencia","l"],["Estado","l"],["Subido","l"],["Tamaño","n"],["",""]]) hr.append(el("th", c, h));
  th.append(hr); t.append(th);
  const tb = el("tbody");
  const abierto = kk => C.tog.has(kk) ? C.tog.get(kk) : (C.todo != null ? C.todo : claves.length <= 8);
  for (const kk of claves){
    const ds = porT.get(kk), d0 = ds[0], open = abierto(kk), g = esGrupo(d0), ag = esAgentes(d0), tt = esTodos(d0), info = g || ag || tt ? {} : (cli(d0.cliente_cod) || {});
    const avisos = ds.map(estadoDoc);
    const tr = el("tr","crm-cli" + (g || ag || tt ? " crm-grp" : "") + (open ? " open" : "")); tr.title = open ? "Agrupar" : "Ver sus documentos";
    tr.addEventListener("click", () => { C.tog.set(kk, !open); rr(); });
    const td = el("td","l"); td.colSpan = 6;
    td.append(el("span","chev", open ? "▾" : "▸"));
    if (tt){ td.append(el("span","tag mod","general"), " ", el("b",null, TODOS), el("small",null, ` · tarifas y condiciones que aplican a todos · ${ds.length} doc.`)); }
    else if (ag){ td.append(el("span","tag mod","agentes"), " ", el("b",null, titular(d0)), el("small",null, ` · ${d0.agente ? "solo este agente" : "aplican a todos los agentes"} · ${ds.length} doc.`)); }
    else if (g){ td.append(el("span","tag mod","grupo"), " ", el("b",null, d0.grupo), el("small",null, ` · ${((n) => n ? n + (n === 1 ? " cliente" : " clientes") + " en AX" : "sin clientes en AX")(C.grupos.get(d0.grupo))} · ${ds.length} doc.`)); }
    else { td.append(el("b",null, nombreCli(d0)), el("small",null, ` ${d0.cliente_cod}${info.grupo ? " · grupo " + info.grupo : ""}${info.agente ? " · " + info.agente : ""} · ${ds.length} doc.`));
      if (info.grupo && gruposConDoc.has(info.grupo)){ const s = el("span","tag neutral","＋ acuerdo del grupo"); s.title = `El grupo ${info.grupo} tiene acuerdos firmados que también aplican a este cliente`; td.append(" ", s); } }
    if (avisos.includes("Caducado")){ td.append(" "); td.append(el("span","tag bad","caducado")); }
    else if (avisos.includes("Caduca en 30 días") || avisos.includes("Preaviso en 30 días")){ td.append(" "); td.append(el("span","tag warn", avisos.includes("Preaviso en 30 días") ? "preaviso próximo" : "caduca pronto")); }
    const ta = el("td","r");
    if (ed()){ const b = el("button","btn small","＋ Documento"); b.type = "button"; b.title = tt ? "Añadir otro documento para todos los clientes" : ag ? "Subir otro documento de estas condiciones" : g ? "Subir otro documento de este grupo" : "Subir otro documento de este cliente";
      b.addEventListener("click", e => { e.stopPropagation(); dlgSubir(tt ? { ambito:"general" } : ag ? { ambito:"agentes", agente:d0.agente || "" } : g ? { ambito:"grupo", grupo:d0.grupo } : { ambito:"cliente", cod:d0.cliente_cod }); }); ta.append(b); }
    tr.append(td, ta); tb.append(tr);
    if (!open) continue;
    for (const d of ds){
      const e = estadoDoc(d), r = el("tr","crm-doc");
      const t1 = el("td","l"); const lk = el("button","lnk", d.titulo); lk.type = "button"; lk.title = esEnlace(d) ? "Abrir el enlace" : "Abrir el PDF"; lk.addEventListener("click", () => abrir(d)); t1.append(lk);
      if (esEnlace(d)) t1.append(" ", el("span","tag neutral","enlace"));
      const extra = [d.fecha_firma && "firmado el " + fec(d.fecha_firma), d.notas].filter(Boolean).join(" · ");
      if (extra){ t1.append(el("br")); t1.append(el("small",null,extra)); }
      const tE = el("td","l"); tE.append(el("span","tag " + claseEstado(e), e));
      const sub = el("td","l", fec(d.creado_en.slice(0,10))); if (d.subido_por_nombre){ sub.append(el("br")); sub.append(el("small",null,d.subido_por_nombre)); }
      const acc = el("td","r crm-acc");
      acc.append(...botonesDoc(d));
      if (ed()){ const edb = el("button","btn small","Editar"); edb.type = "button"; edb.addEventListener("click", () => dlgEditar(d)); acc.append(edb); }
      r.append(t1, el("td","l", d.tipo), el("td","l crm-vig", txtVigencia(d)), tE, sub, el("td","n", esEnlace(d) ? "enlace" : mb(d.tamano)), acc);
      tb.append(r);
    }
  }
  if (!claves.length){ const r = el("tr"); const c = el("td","empty","No hay documentos con estos filtros."); c.colSpan = 7; r.append(c); tb.append(r); }
  t.append(tb); w.append(t); box.append(w);
  box.append(el("p","hint","Arriba, los documentos que aplican a todos los clientes (como la tarifa general) y las condiciones generales de los agentes (para todos o para un agente concreto). Después, los acuerdos firmados con un grupo (central de compras, SHOPGROUPID de AX), que aplican a todos sus clientes, y por último los firmados con un cliente concreto. Pulsa una fila para ver o agrupar sus documentos. Con renovación tácita el acuerdo no caduca: se avisa 30 días antes de que acabe el plazo de preaviso para no renovarlo o renegociarlo."));
}

// ---------------- Ver, descargar y enviar ----------------
// PDF subidos: enlace temporal de 5 minutos. Enlaces de SharePoint / OneDrive: se abren tal cual y se pueden copiar o enviar por correo.
function botonesDoc(d){
  const b = (t, fn, tip) => { const x = el("button","btn small",t); x.type = "button"; if (tip) x.title = tip; x.addEventListener("click", ev => { ev.stopPropagation(); fn(); }); return x; };
  if (!esEnlace(d)) return [b("Ver", () => abrir(d)), b("Descargar", () => descargar(d))];
  return [b("Abrir", () => abrir(d), "Abrir en SharePoint / OneDrive"), b("Copiar enlace", () => copiarEnlace(d), "Copiar el enlace para pegarlo en un correo o mensaje"), b("Enviar", () => enviarEnlace(d), "Preparar un correo con el enlace")];
}
async function copiarEnlace(d){
  try{ await navigator.clipboard.writeText(d.enlace); toast("Enlace copiado"); }
  catch(e){ prompt("Copia el enlace:", d.enlace); }
}
function enviarEnlace(d){
  const cuerpo = `Hola,\n\nTe envío ${d.titulo}${d.vigente_desde ? " (vigente desde el " + fec(d.vigente_desde) + ")" : ""}:\n${d.enlace}\n\nUn saludo.`;
  location.href = `mailto:?subject=${encodeURIComponent(d.titulo)}&body=${encodeURIComponent(cuerpo)}`;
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
  const f2a = el("div","f2"); f2a.append(campo("Tipo de documento", tipo), campo("Fecha de firma", firma));
  const f2b = el("div","f2"); f2b.append(campo("Vigente desde", desde), campo("Vigente hasta", hasta, "Vacío = no caduca."));
  const sinc = () => { preW.hidden = !tac.checked; };
  tac.addEventListener("change", sinc); sinc();
  f.append(f2a, campo("Título", tit), f2b, lt, preW, campo("Notas", notas));
  return { tipo, tit, firma, desde, hasta, tac, pre, notas };
}
function datosDoc(c){
  return { tipo:c.tipo.value, fecha_firma:c.firma.value || null, vigente_desde:c.desde.value || null, vigente_hasta:c.hasta.value || null,
    renovacion_tacita:c.tac.checked, preaviso_dias:c.tac.checked && c.pre.value !== "" ? Math.round(+c.pre.value) : null, notas:c.notas.value.trim() || null };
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
function dlgSubir(fijo, alTerminar){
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
  bG.addEventListener("click", () => { ambito = "grupo"; pintaAmb(); gIn.focus(); }); bC.addEventListener("click", () => { ambito = "cliente"; pintaAmb(); cIn.focus(); });
  bA.addEventListener("click", () => { ambito = "agentes"; pintaAmb(); if (c.tipo.value === "Condiciones pactadas") c.tipo.value = "Condiciones generales"; aIn.focus(); });
  bT.addEventListener("click", () => { ambito = "general"; pintaAmb(); });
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
  const c = camposDoc(f, fijo && fijo.ambito === "agentes" ? { tipo:"Condiciones generales" } : {});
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
  if (esEnlace(d)) f.append(campo("Enlace", url, "Enlace de compartir de SharePoint / OneDrive."));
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
    if (esEnlace(d) && !/^https:\/\/\S+$/i.test(url.value.trim())){ err.textContent = "Pega un enlace que empiece por https://"; return url.focus(); }
    const z = esEnlace(d) ? null : fi.files[0];
    if (z && !esPdf(z)){ err.textContent = "Solo se admiten PDF."; return fi.focus(); }
    if (z && z.size > MAX_MB * 1048576){ err.textContent = `El fichero supera ${MAX_MB} MB.`; return fi.focus(); }
    ok.disabled = true;
    const cambios = { ...datosDoc(c), titulo:c.tit.value.trim() };
    if (esEnlace(d)) cambios.enlace = url.value.trim();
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
