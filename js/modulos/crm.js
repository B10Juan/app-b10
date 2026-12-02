// APP B10 · Comercial › CRM de clientes
// Submódulo «Plantillas clientes»: documentos en PDF de cada cliente (condiciones pactadas, rappels, tarifas…).
// Datos en comercial.crm_documentos y ficheros en el bucket privado «crm-documentos» (migración 43).
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, ddMulti } from "../util.js";

const MOD = "crm";
const BUCKET = "crm-documentos";
const MAX_MB = 20;
export const TIPOS_DOC = ["Condiciones pactadas","Rappel","Tarifa","Contrato","Ficha de alta","Otro"];
const ESTADOS = ["Vigente","Caduca en 30 días","Caducado","Sin fecha de fin"];
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const p2 = n => String(n).padStart(2, "0");
const hoyD = new Date(), hoyKey = `${hoyD.getFullYear()}-${p2(hoyD.getMonth()+1)}-${p2(hoyD.getDate())}`;
const en30 = (() => { const x = new Date(); x.setDate(x.getDate() + 30); return `${x.getFullYear()}-${p2(x.getMonth()+1)}-${p2(x.getDate())}`; })();
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const mb = b => b == null ? "" : b < 1048576 ? Math.max(1, Math.round(b / 1024)) + " KB" : (b / 1048576).toFixed(1).replace(".", ",") + " MB";
const SIN = "(sin grupo)";

const C = { docs:null, clientes:null, loading:false, q:"", tog:new Map(), todo:null, f:{ tipo:[], estado:[], grupo:[] } };

export function estadoDoc(d){
  if (!d.vigente_hasta) return "Sin fecha de fin";
  if (d.vigente_hasta < hoyKey) return "Caducado";
  if (d.vigente_hasta <= en30) return "Caduca en 30 días";
  return "Vigente";
}
const claseEstado = e => e === "Caducado" ? "bad" : e === "Caduca en 30 días" ? "warn" : e === "Vigente" ? "ok" : "neutral";

// ---------------- Carga de datos ----------------
async function cargar(){
  C.loading = true;
  try{
    const [d, c] = await Promise.all([
      cm().from("crm_documentos").select("*").order("cliente_cod").order("creado_en", { ascending:false }),
      cm().rpc("crm_clientes"),
    ]);
    if (d.error) throw d.error;
    if (c.error){ console.error(c.error); toast("No se ha podido leer la lista de clientes de AX."); }
    C.docs = d.data || [];
    C.clientes = new Map((c.data || []).map(x => [x.cliente_cod, x]));
  } catch(e){ console.error(e); toast("No se han podido cargar los documentos."); C.docs = C.docs || []; C.clientes = C.clientes || new Map(); }
  C.loading = false; render();
}
const recargar = () => { C.docs = null; cargar(); };
const cli = cod => C.clientes.get(cod) || null;
const nombreCli = d => (cli(d.cliente_cod) || {}).nombre || d.cliente_nombre || d.cliente_cod;
const grupoCli = cod => (cli(cod) || {}).grupo || SIN;

// ---------------- Pantalla ----------------
export function renderCrmPlantillas(app){
  document.title = "CRM: plantillas clientes";
  cabecera(app, "Plantillas clientes", "Documentos en PDF de cada cliente: condiciones pactadas, rappels, tarifas, contratos…", { txt:"Comercial › CRM" }, MOD);
  const box = el("div","pad crm"); box.style.paddingBottom = "32px"; app.append(box);
  if (!C.docs){ if (!C.loading) cargar(); box.append(el("div","card empty","Cargando documentos…")); return; }
  const rr = () => render(), F = C.f;

  // KPIs (sobre todos los documentos)
  const D = C.docs, est = D.map(estadoDoc);
  const nCad = est.filter(e => e === "Caducado").length, n30 = est.filter(e => e === "Caduca en 30 días").length;
  const k = el("div","kpis"); const kp = (t, v, s, cl, filtro) => { const d = el("div","kpi"+(cl ? " "+cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s));
    if (filtro){ d.classList.add("kclick"); d.title = "Ver solo estos documentos"; d.addEventListener("click", () => { F.estado = F.estado.length === 1 && F.estado[0] === filtro ? [] : [filtro]; C.todo = true; rr(); }); } return d; };
  k.append(kp("Documentos", String(D.length), mb(D.reduce((s, x) => s + (+x.tamano || 0), 0))),
    kp("Clientes con documentos", String(new Set(D.map(x => x.cliente_cod)).size), C.clientes.size ? `de ${C.clientes.size.toLocaleString("es-ES")} clientes de AX` : ""),
    kp("Caducan en 30 días", String(n30), n30 ? "pulsa para verlos" : "ninguno", n30 ? "warn" : "", n30 ? "Caduca en 30 días" : null),
    kp("Caducados", String(nCad), nCad ? "pulsa para verlos" : "ninguno", nCad ? "bad" : "", nCad ? "Caducado" : null));
  box.append(k);

  // Controles
  const ctl = el("div","ctrl");
  if (ed()){ const up = el("button","btn primary","＋ Subir PDF"); up.type = "button"; up.addEventListener("click", () => dlgSubir(null)); ctl.append(up); }
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Cliente, código, título o fichero"; q.value = C.q; q.dataset.k = "crm-q";
  q.addEventListener("input", () => { C.q = q.value; C.todo = C.q ? true : C.todo; rr(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const opts = (vals, labs) => vals.map(v => ({ v, l:labs ? labs(v) : v }));
  const tiposUsados = [...new Set([...TIPOS_DOC, ...D.map(x => x.tipo)])];
  const grupos = [...new Set(D.map(x => grupoCli(x.cliente_cod)))].sort((a, b) => a === SIN ? 1 : b === SIN ? -1 : a.localeCompare(b, "es"));
  ctl.append(ddMulti(ctx.ui, "crm-tipo", "Tipo", opts(tiposUsados), F.tipo, v => { F.tipo = v; rr(); }, rr),
    ddMulti(ctx.ui, "crm-est", "Vigencia", opts(ESTADOS), F.estado, v => { F.estado = v; rr(); }, rr),
    ddMulti(ctx.ui, "crm-grp", "Grupo", opts(grupos), F.grupo, v => { F.grupo = v; rr(); }, rr));
  if (F.tipo.length || F.estado.length || F.grupo.length || C.q){ const cl = el("button","btn small","Quitar filtros"); cl.type = "button"; cl.addEventListener("click", () => { Object.assign(F, { tipo:[], estado:[], grupo:[] }); C.q = ""; C.todo = null; rr(); }); ctl.append(cl); }
  box.append(ctl);

  // Filtrado
  const qq = C.q.trim().toLowerCase();
  const L = D.filter(d => (!F.tipo.length || F.tipo.includes(d.tipo)) && (!F.estado.length || F.estado.includes(estadoDoc(d))) && (!F.grupo.length || F.grupo.includes(grupoCli(d.cliente_cod)))
    && (!qq || [d.cliente_cod, nombreCli(d), d.titulo, d.archivo_nombre, d.notas].join(" ").toLowerCase().includes(qq)));
  const porCli = new Map(); for (const d of L){ if (!porCli.has(d.cliente_cod)) porCli.set(d.cliente_cod, []); porCli.get(d.cliente_cod).push(d); }
  const cods = [...porCli.keys()].sort((a, b) => nombreCli(porCli.get(a)[0]).localeCompare(nombreCli(porCli.get(b)[0]), "es"));

  if (!D.length){
    const c = el("div","card empty"); c.append(el("p",null,"Todavía no hay documentos."));
    if (ed()) c.append(el("p","hint","Pulsa «＋ Subir PDF», elige el cliente y el fichero."));
    box.append(c); return;
  }
  // Plegar / desplegar todo
  const bar = el("div","crm-bar"); bar.append(el("span","hint",`${L.length} documentos de ${cods.length} clientes`));
  const ab = el("button","btn small","Desplegar todo"), pl = el("button","btn small","Plegar todo"); ab.type = pl.type = "button";
  ab.addEventListener("click", () => { C.todo = true; C.tog.clear(); rr(); }); pl.addEventListener("click", () => { C.todo = false; C.tog.clear(); rr(); });
  bar.append(ab, pl); box.append(bar);

  const w = el("div","tblwrap"); const t = el("table","tbl crm-tbl");
  const th = el("thead"), hr = el("tr");
  for (const [h, c] of [["Cliente / documento","l"],["Tipo","l"],["Vigencia","l"],["Estado","l"],["Subido","l"],["Tamaño","n"],["",""]]) hr.append(el("th", c, h));
  th.append(hr); t.append(th);
  const tb = el("tbody");
  const abierto = cod => C.tog.has(cod) ? C.tog.get(cod) : (C.todo != null ? C.todo : cods.length <= 8);
  for (const cod of cods){
    const ds = porCli.get(cod), open = abierto(cod), info = cli(cod) || {};
    const avisos = ds.map(estadoDoc);
    const tr = el("tr","crm-cli" + (open ? " open" : "")); tr.title = open ? "Plegar" : "Ver sus documentos";
    tr.addEventListener("click", () => { C.tog.set(cod, !open); rr(); });
    const td = el("td","l"); td.colSpan = 6;
    td.append(el("span","chev", open ? "▾" : "▸"), el("b",null, nombreCli(ds[0])),
      el("small",null, ` ${cod}${info.grupo ? " · " + info.grupo : ""}${info.agente ? " · " + info.agente : ""} · ${ds.length} doc.`));
    if (avisos.includes("Caducado")){ td.append(" "); td.append(el("span","tag bad","caducado")); }
    else if (avisos.includes("Caduca en 30 días")){ td.append(" "); td.append(el("span","tag warn","caduca pronto")); }
    const ta = el("td","r");
    if (ed()){ const b = el("button","btn small","＋ PDF"); b.type = "button"; b.title = "Subir otro documento de este cliente"; b.addEventListener("click", e => { e.stopPropagation(); dlgSubir(cod); }); ta.append(b); }
    tr.append(td, ta); tb.append(tr);
    if (!open) continue;
    for (const d of ds){
      const e = estadoDoc(d), r = el("tr","crm-doc");
      const t1 = el("td","l"); const lk = el("button","lnk", d.titulo); lk.type = "button"; lk.title = "Abrir el PDF"; lk.addEventListener("click", () => abrir(d)); t1.append(lk);
      if (d.notas){ t1.append(el("br")); t1.append(el("small",null,d.notas)); }
      const vig = d.vigente_desde || d.vigente_hasta ? `${d.vigente_desde ? fec(d.vigente_desde) : "…"} – ${d.vigente_hasta ? fec(d.vigente_hasta) : "sin fin"}` : "";
      const tE = el("td","l"); tE.append(el("span","tag " + claseEstado(e), e));
      const sub = el("td","l", fec(d.creado_en.slice(0,10))); if (d.subido_por_nombre){ sub.append(el("br")); sub.append(el("small",null,d.subido_por_nombre)); }
      const acc = el("td","r crm-acc");
      const ver = el("button","btn small","Ver"); ver.type = "button"; ver.addEventListener("click", () => abrir(d));
      const des = el("button","btn small","Descargar"); des.type = "button"; des.addEventListener("click", () => descargar(d));
      acc.append(ver, des);
      if (ed()){ const edb = el("button","btn small","Editar"); edb.type = "button"; edb.addEventListener("click", () => dlgEditar(d)); acc.append(edb); }
      r.append(t1, el("td","l", d.tipo), el("td","l", vig), tE, sub, el("td","n", mb(d.tamano)), acc);
      tb.append(r);
    }
  }
  if (!cods.length){ const r = el("tr"); const c = el("td","empty","No hay documentos con estos filtros."); c.colSpan = 7; r.append(c); tb.append(r); }
  t.append(tb); w.append(t); box.append(w);
  box.append(el("p","hint","Pulsa un cliente para ver o plegar sus documentos. «Caduca en 30 días» y «Caducado» se calculan con la fecha de fin de vigencia; los documentos sin fecha de fin no caducan."));
}

// ---------------- Ver y descargar (enlace temporal de 5 minutos) ----------------
async function urlFirmada(d, descarga){
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(d.archivo_path, 300, descarga ? { download: d.archivo_nombre || (d.titulo + ".pdf") } : undefined);
  if (error){ console.error(error); toast("No se ha podido abrir el documento."); return null; }
  return data.signedUrl;
}
async function abrir(d){
  const win = window.open("", "_blank");   // se abre ya, para que el navegador no la bloquee
  const u = await urlFirmada(d, false);
  if (!u){ if (win) win.close(); return; }
  if (win) win.location.href = u; else location.href = u;
}
async function descargar(d){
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

// Campos comunes: tipo, título, vigencia y notas
function camposDoc(f, d){
  const tipo = el("select"); tipo.id = "crmTipo"; for (const x of [...new Set([...TIPOS_DOC, d.tipo].filter(Boolean))]) tipo.append(new Option(x, x)); tipo.value = d.tipo || "Condiciones pactadas";
  const tit = el("input"); tit.id = "crmTit"; tit.autocomplete = "off"; tit.value = d.titulo || ""; tit.placeholder = "Ej.: Condiciones comerciales 2027";
  const desde = el("input"); desde.type = "date"; desde.id = "crmDesde"; desde.value = d.vigente_desde || "";
  const hasta = el("input"); hasta.type = "date"; hasta.id = "crmHasta"; hasta.value = d.vigente_hasta || "";
  const notas = el("textarea"); notas.id = "crmNotas"; notas.rows = 2; notas.value = d.notas || ""; notas.placeholder = "Opcional";
  const fila = el("div","f2"); fila.append(campo("Vigente desde", desde), campo("Vigente hasta", hasta, "Vacío = no caduca."));
  f.append(campo("Tipo de documento", tipo), campo("Título", tit), fila, campo("Notas", notas));
  return { tipo, tit, desde, hasta, notas };
}
function validarFechas(c, err){
  if (c.desde.value && c.hasta.value && c.hasta.value < c.desde.value){ err.textContent = "La fecha de fin no puede ser anterior a la de inicio."; c.hasta.focus(); return false; }
  return true;
}
const sinExt = n => n.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim();
const esPdf = fi => fi.type === "application/pdf" || /\.pdf$/i.test(fi.name);
const ruta = cod => `${cod.replace(/[^A-Za-z0-9_-]+/g, "_") || "sin_codigo"}/${crypto.randomUUID()}.pdf`;
async function subirFichero(path, fi){
  const { error } = await sb.storage.from(BUCKET).upload(path, fi, { contentType:"application/pdf", upsert:false });
  if (error) throw error;
}

function dlgSubir(codFijo){
  const { dlg, f } = dialogo("dlgCrmSubir", "Subir documento en PDF", codFijo ? null : "Elige el cliente de AX y uno o varios PDF (máximo " + MAX_MB + " MB cada uno).");
  // Cliente: buscador por nombre o código sobre la lista de clientes de AX
  const lista = [...C.clientes.values()].sort((a, b) => (a.nombre || "").localeCompare(b.nombre || "", "es"));
  const etiqueta = x => `${x.nombre || "(sin nombre)"} · ${x.cliente_cod}`;
  const cIn = el("input"); cIn.id = "crmCli"; cIn.autocomplete = "off"; cIn.placeholder = "Escribe el nombre o el código del cliente"; cIn.setAttribute("list", "crmCliLista");
  const dl = el("datalist"); dl.id = "crmCliLista"; for (const x of lista) dl.append(new Option(etiqueta(x)));
  const elegido = () => { const v = cIn.value.trim(); if (!v) return null; const m = / · ([^·]+)$/.exec(v); const cod = m ? m[1].trim() : v;
    return C.clientes.get(cod) || lista.find(x => (x.nombre || "").toLowerCase() === v.toLowerCase()) || null; };
  const cInfo = el("span","hint");
  const pintaInfo = () => { const x = elegido(); cInfo.textContent = x ? [x.nif && "NIF " + x.nif, x.grupo && "Grupo " + x.grupo, x.provincia, x.agente && "Agente " + x.agente].filter(Boolean).join(" · ") || "Cliente de AX" : (cIn.value.trim() ? "Elige un cliente de la lista." : ""); };
  cIn.addEventListener("input", pintaInfo);
  if (codFijo){ const x = cli(codFijo); cIn.value = x ? etiqueta(x) : codFijo; cIn.disabled = true; }
  const cw = campo("Cliente", cIn); cw.append(dl, cInfo); f.append(cw);
  if (!lista.length && !codFijo) cInfo.textContent = "No se ha podido leer la lista de clientes de AX: recarga la página.";

  const fi = el("input"); fi.type = "file"; fi.id = "crmFich"; fi.accept = "application/pdf,.pdf"; fi.multiple = true;
  f.append(campo("Ficheros PDF", fi, "Con varios ficheros, cada uno se guarda con su nombre como título y los mismos datos de abajo."));
  const c = camposDoc(f, {});
  fi.addEventListener("change", () => { const n = fi.files.length; c.tit.disabled = n > 1; if (n === 1 && !c.tit.value) c.tit.value = sinExt(fi.files[0].name); if (n > 1) c.tit.value = ""; c.tit.placeholder = n > 1 ? `${n} ficheros: se usa el nombre de cada uno` : "Ej.: Condiciones comerciales 2027"; });
  const err = el("span","err"); f.append(err);
  const ok = botones(f, dlg, "Subir");
  pintaInfo();
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    const x = codFijo ? (cli(codFijo) || { cliente_cod:codFijo, nombre:null }) : elegido();
    if (!x){ err.textContent = "Elige el cliente de la lista (por nombre o código)."; return cIn.focus(); }
    const files = [...fi.files];
    if (!files.length){ err.textContent = "Elige al menos un fichero PDF."; return fi.focus(); }
    const malos = files.filter(z => !esPdf(z)); if (malos.length){ err.textContent = `Solo se admiten PDF: ${malos.map(z => z.name).join(", ")}.`; return fi.focus(); }
    const grandes = files.filter(z => z.size > MAX_MB * 1048576); if (grandes.length){ err.textContent = `Superan ${MAX_MB} MB: ${grandes.map(z => z.name).join(", ")}.`; return fi.focus(); }
    if (files.length === 1 && !c.tit.value.trim()){ err.textContent = "Ponle un título."; return c.tit.focus(); }
    if (!validarFechas(c, err)) return;
    ok.disabled = true; let hechos = 0;
    for (const z of files){
      ok.textContent = files.length > 1 ? `Subiendo ${hechos + 1} de ${files.length}…` : "Subiendo…";
      const path = ruta(x.cliente_cod);
      try{
        await subirFichero(path, z);
        const r = await cm().from("crm_documentos").insert({ cliente_cod:x.cliente_cod, cliente_nombre:x.nombre || null, tipo:c.tipo.value,
          titulo: files.length === 1 ? c.tit.value.trim() : sinExt(z.name), vigente_desde:c.desde.value || null, vigente_hasta:c.hasta.value || null,
          notas:c.notas.value.trim() || null, archivo_path:path, archivo_nombre:z.name, tamano:z.size, subido_por_nombre:ctx.me.nombre || ctx.session.user.email });
        if (r.error){ await sb.storage.from(BUCKET).remove([path]); throw r.error; }
        hechos++;
      } catch(e2){ console.error(e2); err.textContent = `No se ha podido subir «${z.name}»: ${e2.message || e2}` + (hechos ? ` (sí se subieron ${hechos}).` : ""); ok.disabled = false; ok.textContent = "Subir"; if (hechos) recargar(); return; }
    }
    dlg.close(); toast(hechos > 1 ? `${hechos} documentos subidos` : "Documento subido"); C.tog.set(x.cliente_cod, true); recargar();
  });
  dlg.showModal(); (codFijo ? fi : cIn).focus();
}

function dlgEditar(d){
  const { dlg, f } = dialogo("dlgCrmEditar", "Editar documento", `${nombreCli(d)} · ${d.cliente_cod} · ${d.archivo_nombre || ""}`);
  const c = camposDoc(f, d);
  const fi = el("input"); fi.type = "file"; fi.id = "crmSust"; fi.accept = "application/pdf,.pdf";
  f.append(campo("Sustituir el PDF (opcional)", fi, "El fichero anterior se elimina."));
  const err = el("span","err"); f.append(err);
  const del = el("button","btn danger","Eliminar"); del.type = "button"; del.style.marginRight = "auto";
  del.addEventListener("click", async () => {
    if (!confirm(`¿Eliminar «${d.titulo}» de ${nombreCli(d)}? Se borra también el PDF. No se puede deshacer.`)) return;
    del.disabled = true;
    const s = await sb.storage.from(BUCKET).remove([d.archivo_path]);
    if (s.error){ console.error(s.error); del.disabled = false; err.textContent = "No se ha podido borrar el PDF."; return; }
    const r = await cm().from("crm_documentos").delete().eq("id", d.id);
    if (r.error){ console.error(r.error); del.disabled = false; err.textContent = "No se ha podido eliminar: " + r.error.message; return; }
    dlg.close(); toast("Documento eliminado"); recargar();
  });
  const ok = botones(f, dlg, "Guardar", del);
  f.addEventListener("submit", async ev => {
    ev.preventDefault(); err.textContent = "";
    if (!c.tit.value.trim()){ err.textContent = "Ponle un título."; return c.tit.focus(); }
    if (!validarFechas(c, err)) return;
    const z = fi.files[0];
    if (z && !esPdf(z)){ err.textContent = "Solo se admiten PDF."; return fi.focus(); }
    if (z && z.size > MAX_MB * 1048576){ err.textContent = `El fichero supera ${MAX_MB} MB.`; return fi.focus(); }
    ok.disabled = true;
    const cambios = { tipo:c.tipo.value, titulo:c.tit.value.trim(), vigente_desde:c.desde.value || null, vigente_hasta:c.hasta.value || null, notas:c.notas.value.trim() || null };
    let viejo = null;
    if (z){
      const path = ruta(d.cliente_cod);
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
