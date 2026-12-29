// APP B10 · Comercial › CRM de clientes · Gestión comercial (migración 101)
// · Registrar gestión: cada contacto que merece la pena (llamada, visita, correo, WhatsApp, reunión, documentación) con su próxima acción.
// · Enviar documentación: documentos de Plantillas comerciales del cliente, en un solo correo o por WhatsApp; queda como gestión.
// · Agenda: próximas acciones por usuario (los administradores ven a todos) y recordatorios (Inicio y contador del menú).
// · Clientes potenciales: ficha básica, actividad y oportunidades.
// · Oportunidades: embudo de dos tipos (cliente activo / nuevo cliente): nuevo → contactado → visita → oferta → negociación → ganado / perdido.
// Visibilidad (RLS): cada usuario ve lo que ha creado o tiene asignado; los administradores, todo.
import { sb, render, cabecera, nivel, ctx, isAdmin, soloSusClientes } from "../app.js";
import { el, toast } from "../util.js";

const MOD = "crm";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const p2 = n => String(n).padStart(2, "0");
const kLocal = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hoyK = () => kLocal(new Date());
const sumaDias = (k, n) => { const d = new Date(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10) + n); return kLocal(d); };
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const hora = h => h ? String(h).slice(0,5) : "";
const eur = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
// Números escritos a la española: «15.000», «15.000,50» o «15000,5»
const num = t => { const s = String(t ?? "").trim().replace(/\s|€/g, ""); if (!s) return null; const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : /^-?\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s); return isFinite(n) ? n : NaN; };
const nrm = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const yo = () => ({ id:ctx.session && ctx.session.user.id, nombre:(ctx.me && ctx.me.nombre) || (ctx.session && ctx.session.user.email) || "" });
const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];

export const TIPOS_GES = { llamada:"Llamada", visita:"Visita", email:"Correo", whatsapp:"WhatsApp", reunion:"Reunión", documentacion:"Documentación enviada", otro:"Otro" };
export const FASES = [["nuevo","Nuevo"],["contactado","Contactado"],["visita","Visita o reunión"],["oferta","Oferta enviada"],["negociacion","Negociación"],["ganado","Ganado"],["perdido","Perdido"]];
const faseTxt = f => (FASES.find(x => x[0] === f) || [f, f])[1];
const ORIGENES = ["Feria","Web","Recomendación","Agente","Llamada","Visita","Otro"];
const MOTIVOS = ["Precio","Plazo de entrega","Producto","Competencia","Sin respuesta","No hay necesidad","Otro"];

// ---------------- Datos compartidos ----------------
// G.tareas: tareas pendientes visibles (para recordatorios y contador); se refresca al guardar cualquier cosa
const G = { pend:null, cargandoPend:false, usuarios:null, agenda:{ resp:"", vista:window.matchMedia && window.matchMedia("(max-width:720px)").matches ? "lista" : "mes", verHechas:false, verGes:false, cal:null }, opo:{ tipo:"", resp:"", q:"" }, pot:{ q:"", estado:"activo" }, cache:new Map(), sinTablas:false };
const errTabla = e => /crm_(gestiones|tareas|oportunidades|prospectos)|does not exist|schema cache/i.test((e && e.message) || "");
function avisoMigracion(box, e){ console.error(e); box.append(el("p","err-msg", errTabla(e) ? "Falta ejecutar la migración 101 (gestión comercial) en Supabase." : "No se han podido leer los datos: " + ((e && e.message) || e))); }
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

export async function cargarPendientes(){
  if (G.cargandoPend || !nivel(MOD)) return;
  G.cargandoPend = true;
  try{
    const me = yo().id;
    let q = cm().from("crm_tareas").select("*").eq("hecha", false).order("fecha").order("hora", { nullsFirst:false });
    const { data, error } = await q; if (error) throw error;
    // en recordatorios y contador, solo lo que tiene asignado el usuario (también para el administrador)
    G.pend = (data || []).filter(t => !t.responsable_id || t.responsable_id === me);
  } catch(e){ if (errTabla(e)) G.sinTablas = true; else console.warn(e); G.pend = G.pend || []; }
  G.cargandoPend = false; render();
}
// Para el menú y la portada: { hoy, vencidas } de las tareas asignadas al usuario
export function contadorPendientes(){
  if (!nivel(MOD)) return null;
  if (G.pend == null){ cargarPendientes(); return null; }
  const h = hoyK(); return { hoy:G.pend.filter(t => t.fecha === h).length, vencidas:G.pend.filter(t => t.fecha < h).length };
}
// Al guardar algo: se vuelven a leer la actividad de las fichas, los recordatorios y las listas de las pantallas
const cambiado = () => { G.cache.clear(); AG.tar = null; OP.lista = null; POT.lista = null; POT._dirty = true; G.pend = null; cargarPendientes(); render(); };

async function usuarios(){
  if (G.usuarios) return G.usuarios;
  const me = yo();
  if (isAdmin()){ const { data, error } = await sb.schema("core").from("usuarios").select("id,nombre,email,activo").eq("activo", true).order("nombre");
    if (!error && data && data.length){ const L = data.map(u => ({ id:u.id, nombre:u.nombre || u.email })); if (!L.some(u => u.id === me.id)) L.unshift({ id:me.id, nombre:me.nombre }); return (G.usuarios = L); } }
  return (G.usuarios = [{ id:me.id, nombre:me.nombre }]);
}

// ---------------- Formularios ----------------
function dialogo(id, titulo, sub){
  let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog","crm-dlg"); dlg.id = id; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f); f.append(el("h2",null,titulo)); if (sub) f.append(el("p","sub",sub));
  dlg.addEventListener("close", () => dlg.remove()); return { dlg, f };
}
const campo = (lab, node, hint) => { const x = el("div","f"); const l = el("label",null,lab); if (node.id) l.htmlFor = node.id; x.append(l, node); if (hint) x.append(el("span","hint",hint)); return x; };
const fila2 = (a, b) => { const x = el("div","f2"); x.append(a, b); return x; };
const inp = (v, type, id) => { const i = el("input"); if (type) i.type = type; if (id) i.id = id; i.value = v ?? ""; i.autocomplete = "off"; return i; };
const area = (v, rows = 3) => { const t = el("textarea"); t.rows = rows; t.value = v ?? ""; return t; };
const sel = (ops, v) => { const s = el("select"); for (const [k, t] of ops) s.append(new Option(t, k)); s.value = v == null ? "" : String(v); return s; };
function pie(f, dlg, onDel, txtOk = "Guardar"){
  const a = el("div","actions"); const err = el("span","err");
  if (onDel){ const d = el("button","btn danger","Eliminar"); d.type = "button"; d.style.marginRight = "auto"; d.addEventListener("click", onDel); a.append(d); }
  const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close());
  const ok = el("button","btn primary", txtOk); a.append(cn, ok); f.append(err, a); return { err, ok };
}
async function selResponsable(actual){
  const U = await usuarios(), me = yo();
  const s = sel(U.map(u => [u.id, u.nombre]), actual || me.id);
  if (actual && !U.some(u => u.id === actual)) s.prepend(new Option("(otro usuario)", actual));
  s.value = actual || me.id; s.disabled = U.length < 2; return s;
}
const nomResp = s => (s.options[s.selectedIndex] || {}).text || yo().nombre;
const idResp = s => s.value || yo().id;

// Buscador de clientes de AX (por nombre o código) para elegir un cliente fuera de su ficha
function buscadorCliente(alElegir, ini){
  const w = el("div","crmg-bcli"); const i = inp(ini ? `${ini.nombre} · ${ini.cliente_cod}` : "", "search"); i.placeholder = "Escribe el nombre o el código del cliente";
  const res = el("div","crmg-bres"); let seq = 0, t = null;
  i.addEventListener("input", () => { alElegir(null); clearTimeout(t); const q = i.value.trim(); if (q.length < 2){ res.textContent = ""; return; }
    t = setTimeout(async () => { const n = ++seq;
      const { data, error } = await cm().rpc("crm_clientes_buscar", { p_q:q, p_grupos:[], p_provs:[], p_estados:[], p_avisos:[], p_lim:12, p_off:0, p_ocultos:false });
      if (n !== seq) return; res.textContent = "";
      if (error){ res.append(el("span","hint","No se ha podido buscar.")); return; }
      const L = (data && (data.filas || data.rows || data)) || []; const arr = Array.isArray(L) ? L : [];
      if (!arr.length){ res.append(el("span","hint","Sin resultados.")); return; }
      for (const x of arr){ const b = el("button","crmg-bopt"); b.type = "button"; b.append(el("b",null,x.nombre || "(sin nombre)"), el("small",null," " + x.cliente_cod + (x.localidad ? " · " + x.localidad : "")));
        b.addEventListener("click", () => { i.value = `${x.nombre} · ${x.cliente_cod}`; res.textContent = ""; alElegir({ cliente_cod:x.cliente_cod, nombre:x.nombre }); }); res.append(b); }
    }, 250); });
  w.append(i, res); return { w, i };
}

// ---------------- Lectura por titular (cliente o potencial) ----------------
const filtroTit = (q, tit) => tit.cliente_cod ? q.eq("cliente_cod", tit.cliente_cod) : q.eq("prospecto_id", tit.prospecto_id);
async function datosTitular(tit){
  const k = tit.cliente_cod ? "C|" + tit.cliente_cod : "P|" + tit.prospecto_id;
  if (G.cache.has(k)) return G.cache.get(k);
  const [g, t, o] = await Promise.all([
    filtroTit(cm().from("crm_gestiones").select("*"), tit).order("fecha", { ascending:false }).order("id", { ascending:false }),
    filtroTit(cm().from("crm_tareas").select("*"), tit).order("fecha").order("hora", { nullsFirst:false }),
    filtroTit(cm().from("crm_oportunidades").select("*"), tit).order("creado_en", { ascending:false }),
  ]);
  for (const r of [g, t, o]) if (r.error) throw r.error;
  const D = { ges:g.data || [], tar:t.data || [], opo:o.data || [] }; G.cache.set(k, D); return D;
}

// ---------------- Barra de acciones de la ficha (cliente o potencial) ----------------
// tit: { cliente_cod, nombre, movil, telefono, email } o { prospecto_id, nombre, … }
export function accionesTitular(tit){
  const bar = el("div","crmg-acc");
  const b = (txt, cls, fn, tip, off) => { const x = el("button","btn " + (cls || ""), txt); x.type = "button"; if (tip) x.title = tip; if (off){ x.disabled = true; } else x.addEventListener("click", fn); bar.append(x); return x; };
  if (tit.cliente_cod) b("✦ Preparar visita", "crmg-ia", null, "Próximamente: resumen del cliente preparado por IA para la visita", true);
  b("Enviar documentación", "", () => dlgEnviarDoc(tit), "Elegir documentos de Plantillas comerciales y enviarlos", !ed());
  if (tit.cliente_cod) b("Nuevo presupuesto", "", null, "Próximamente, cuando estén los productos en la app", true);
  b("Nueva oportunidad", "", () => dlgOportunidad(null, tit), "Abrir una oportunidad en el embudo", !ed());
  const tel = String(tit.movil || tit.telefono || "").replace(/[^\d+]/g, "");
  if (tel){ const w = el("a","btn crmg-wa","WhatsApp"); const n = tel.startsWith("+") ? tel.slice(1) : (tel.length === 9 ? "34" + tel : tel); w.href = "https://wa.me/" + n; w.target = "_blank"; w.rel = "noopener"; w.title = "Abrir WhatsApp con " + tel; bar.append(w); }
  b("＋ Registrar gestión", "primary", () => dlgGestion(null, tit), "Apuntar una llamada, visita, correo… y la próxima acción", !ed());
  return bar;
}

// ---------------- Pestaña «Actividad» (cliente o potencial) ----------------
export async function actividadTitular(tit, box){
  box.append(el("p","hint","Cargando…"));
  let D; try{ D = await datosTitular(tit); } catch(e){ box.textContent = ""; avisoMigracion(box, e); return; }
  box.textContent = "";
  const h = hoyK(), pend = D.tar.filter(t => !t.hecha), abiertas = D.opo.filter(o => !["ganado","perdido"].includes(o.fase));
  const k = el("div","kpis crmc-fkpi");
  const kp = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  const ult = D.ges[0];
  k.append(kp("Última gestión", ult ? fec(ult.fecha) : "—", ult ? `${TIPOS_GES[ult.tipo]} · hace ${dias(ult.fecha, h)} días` : "sin gestiones"),
    kp("Acciones pendientes", String(pend.length), pend.filter(t => t.fecha < h).length ? `${pend.filter(t => t.fecha < h).length} vencidas` : pend[0] ? "próxima el " + fec(pend[0].fecha) : "ninguna", pend.some(t => t.fecha < h) ? "bad" : ""),
    kp("Oportunidades abiertas", String(abiertas.length), abiertas.length ? eur(abiertas.reduce((s, o) => s + (+o.importe || 0), 0)) : "ninguna"));
  box.append(k);
  // Próximas acciones
  box.append(el("h3",null,"Próximas acciones"));
  if (!pend.length) box.append(el("p","hint","No hay acciones pendientes."));
  else box.append(listaTareas(pend, false));
  // Oportunidades
  if (D.opo.length){
    box.append(el("h3",null,"Oportunidades"));
    const t = el("table","tbl crmc-ftbl"); const hr = el("tr"); for (const x of ["Oportunidad","Fase","Importe","Cierre previsto","Responsable"]) hr.append(el("th","l",x)); const hd = el("thead"); hd.append(hr); t.append(hd);
    const tb = el("tbody"); for (const o of D.opo){ const tr = el("tr","crmc-flin crmg-click"); tr.title = "Abrir la oportunidad"; tr.addEventListener("click", () => dlgOportunidad(o));
      const ft = el("td","l"); ft.append(el("span","tag crmg-f-" + o.fase, faseTxt(o.fase)));
      tr.append(el("td","l b", o.titulo), ft, el("td","l", eur(+o.importe)), el("td","l", fec(o.fecha_cierre_prevista)), el("td","l", o.responsable_nombre || "")); tb.append(tr); }
    t.append(tb); box.append(t);
  }
  // Historial
  box.append(el("h3",null,`Historial de gestiones (${D.ges.length})`));
  if (!D.ges.length) box.append(el("p","hint", ed() ? "Sin gestiones. Pulsa «＋ Registrar gestión» para apuntar la primera." : "Sin gestiones."));
  else box.append(timeline(D.ges, false));
}

// Lista de tareas con «Hecha» y «Registrar gestión»
function listaTareas(L, conTitular){
  const ul = el("ul","crmg-tareas"), h = hoyK();
  for (const t of L){
    const li = el("li","crmg-tar" + (t.hecha ? " hecha" : t.fecha < h ? " venc" : t.fecha === h ? " hoy" : ""));
    const f = el("span","crmg-tfec", (t.fecha === h ? "Hoy" : fec(t.fecha)) + (t.hora ? " · " + hora(t.hora) : ""));
    const tx = el("div","crmg-ttxt"); const bt = el("button","crmg-link", t.titulo); bt.type = "button"; bt.addEventListener("click", () => dlgTarea(t)); tx.append(bt);
    const sub = [conTitular && t.titular, t.responsable_nombre && "Responsable: " + t.responsable_nombre, t.fecha < h && !t.hecha && `vencida hace ${dias(t.fecha, h)} días`].filter(Boolean).join(" · ");
    if (sub) tx.append(el("small",null,sub));
    if (conTitular && (t.cliente_cod || t.prospecto_id)){ const a = el("a","crmg-ir","ficha ↗"); a.href = t.cliente_cod ? "#crm-cliente/" + encodeURIComponent(t.cliente_cod) : "#crm-potencial/" + t.prospecto_id; tx.append(" ", a); }
    li.append(f, tx);
    if (ed() && !t.hecha){ const acc = el("span","crmg-tacc");
      const g = el("button","btn small","Registrar gestión"); g.type = "button"; g.title = "Apuntar lo hablado y dar la acción por hecha"; g.addEventListener("click", () => dlgGestion(null, titularDe(t), { tarea:t }));
      const hb = el("button","btn small","Hecha"); hb.type = "button"; hb.addEventListener("click", () => marcarHecha(t));
      acc.append(g, hb); li.append(acc); }
    ul.append(li);
  }
  return ul;
}
const titularDe = x => x.cliente_cod ? { cliente_cod:x.cliente_cod, nombre:x.titular } : { prospecto_id:x.prospecto_id, nombre:x.titular };
async function marcarHecha(t, valor = true){
  const r = await cm().from("crm_tareas").update({ hecha:valor, hecha_en:valor ? hoyK() : null }).eq("id", t.id).select("id");
  if (r.error || !r.data.length){ toast("No se ha podido guardar" + (r.error ? ": " + r.error.message : "")); return; }
  toast(valor ? "Acción hecha" : "Acción pendiente de nuevo"); cambiado();
}
function timeline(L, conTitular){
  const ul = el("ul","crmg-tl");
  for (const g of L){
    const li = el("li","crmg-tl-" + g.tipo);
    const cab = el("div","crmg-tl-cab"); cab.append(el("span","tag neutral", TIPOS_GES[g.tipo] || g.tipo), el("strong",null, fec(g.fecha)));
    if (conTitular){ const a = el("a",null, g.titular || g.cliente_cod || "Potencial"); a.href = g.cliente_cod ? "#crm-cliente/" + encodeURIComponent(g.cliente_cod) : "#crm-potencial/" + g.prospecto_id; cab.append(a); }
    if (g.contacto) cab.append(el("span","crmg-mut", "con " + g.contacto));
    cab.append(el("span","crmg-mut", g.usuario_nombre || ""));
    if (ed()){ const b = el("button","btn small","Editar"); b.type = "button"; b.addEventListener("click", () => dlgGestion(g, titularDe(g))); cab.append(b); }
    li.append(cab);
    if (g.asunto) li.append(el("p","crmg-asunto", g.asunto));
    if (g.resumen) li.append(el("p","crmg-res", g.resumen));
    if (Array.isArray(g.documentos) && g.documentos.length) li.append(el("p","crmg-mut", "Documentos: " + g.documentos.map(d => d.titulo).join(", ")));
    ul.append(li);
  }
  return ul;
}

// ---------------- Registrar gestión ----------------
// tit: titular; opt.tarea: la acción pendiente de la que viene (se marca hecha al guardar); opt.documentos / opt.tipo para «Enviar documentación»
export async function dlgGestion(g, tit, opt = {}){
  const o = g || { fecha:hoyK(), tipo:opt.tipo || "llamada", asunto:opt.asunto || (opt.tarea ? opt.tarea.titulo : ""), resumen:opt.resumen || "", oportunidad_id:opt.tarea ? opt.tarea.oportunidad_id : null };
  const { dlg, f } = dialogo("dlgCrmGes", g ? "Gestión" : "Registrar gestión", (tit && tit.nombre ? tit.nombre + (tit.cliente_cod ? " · " + tit.cliente_cod : "") : "") + (opt.tarea ? " · al guardar, la acción «" + opt.tarea.titulo + "» queda hecha" : "")); dlg.classList.add("ancho");
  let titular = tit;
  if (!titular){ const bc = buscadorCliente(x => { titular = x; cargarOpo(); }); f.append(campo("Cliente", bc.w, "Para un cliente potencial, regístrala desde su ficha (Clientes potenciales).")); }
  const fe = inp(o.fecha, "date"), ti = sel(Object.entries(TIPOS_GES), o.tipo);
  const co = inp(o.contacto); co.placeholder = "Persona con la que se habló"; co.setAttribute("list","crmgCont"); const dlc = el("datalist"); dlc.id = "crmgCont"; f.append(dlc);
  if (tit && tit.cliente_cod){ cm().from("crm_contactos").select("nombre,cargo").eq("cliente_cod", tit.cliente_cod).then(({ data }) => { for (const c of data || []) dlc.append(new Option(c.nombre, c.cargo || "")); }); }
  const as = inp(o.asunto); as.placeholder = "Ej.: presentación de la tarifa 2026";
  const re = area(o.resumen, 5); re.placeholder = "Qué se habló, qué se mandó, conclusiones…";
  const op = el("select"); op.append(new Option("— Ninguna —", ""));
  const cargarOpo = async () => { op.textContent = ""; op.append(new Option("— Ninguna —", "")); if (!titular) return;
    const r = await filtroTit(cm().from("crm_oportunidades").select("id,titulo,fase"), titular); for (const x of r.data || []) op.append(new Option(`${x.titulo} (${faseTxt(x.fase)})`, String(x.id))); op.value = o.oportunidad_id ? String(o.oportunidad_id) : ""; };
  cargarOpo();
  f.append(fila2(campo("Fecha", fe), campo("Tipo", ti)), fila2(campo("Contacto", co), campo("Asunto", as)), campo("Resumen y conclusiones", re), campo("Oportunidad (opcional)", op));
  if (Array.isArray(o.documentos || opt.documentos) && (o.documentos || opt.documentos).length) f.append(el("p","hint","Documentos: " + (o.documentos || opt.documentos).map(d => d.titulo).join(", ")));
  // Próxima acción (crea una tarea en la agenda)
  let sa, sf, sh, sr;
  if (!g){
    sa = inp(""); sa.placeholder = "Ej.: llamar para cerrar el pedido"; sf = inp(sumaDias(hoyK(), 7), "date"); sh = inp("", "time"); sr = await selResponsable(null);
    const fs = el("fieldset","crmg-sig"); fs.append(el("legend",null,"Próxima acción (se apunta en la agenda)"), campo("Qué hay que hacer", sa, "Déjalo vacío si no hay que volver a contactar."), fila2(campo("Fecha", sf), campo("Hora (opcional)", sh)), campo("Responsable", sr)); f.append(fs);
  }
  const { err, ok } = pie(f, dlg, g && (async () => { if (!confirm("¿Eliminar esta gestión?")) return; const r = await cm().from("crm_gestiones").delete().eq("id", g.id); if (r.error){ err.textContent = r.error.message; return; } dlg.close(); toast("Gestión eliminada"); cambiado(); }));
  f.addEventListener("submit", async ev => { ev.preventDefault(); err.textContent = "";
    if (!titular){ err.textContent = "Elige el cliente."; return; } if (!fe.value){ err.textContent = "Pon la fecha."; return; }
    if (!as.value.trim() && !re.value.trim()){ err.textContent = "Escribe el asunto o el resumen."; return re.focus(); }
    if (sa && sa.value.trim() && !sf.value){ err.textContent = "Pon la fecha de la próxima acción."; return sf.focus(); }
    ok.disabled = true;
    const row = { fecha:fe.value, tipo:ti.value, contacto:co.value.trim() || null, asunto:as.value.trim() || null, resumen:re.value.trim() || null, oportunidad_id:op.value ? +op.value : null };
    let id = g && g.id;
    if (g){ const r = await cm().from("crm_gestiones").update(row).eq("id", g.id).select("id"); if (r.error || !r.data.length){ ok.disabled = false; err.textContent = "No se ha podido guardar" + (r.error ? ": " + r.error.message : ""); return; } }
    else {
      const r = await cm().from("crm_gestiones").insert({ ...row, cliente_cod:titular.cliente_cod || null, prospecto_id:titular.prospecto_id || null, titular:titular.nombre || null, documentos:opt.documentos || null, usuario_nombre:yo().nombre }).select("id").single();
      if (r.error){ ok.disabled = false; err.textContent = "No se ha podido guardar: " + r.error.message + (errTabla(r.error) ? " (falta la migración 101)" : ""); return; }
      id = r.data.id;
      if (sa.value.trim()){ const t = await cm().from("crm_tareas").insert({ gestion_id:id, cliente_cod:titular.cliente_cod || null, prospecto_id:titular.prospecto_id || null, oportunidad_id:row.oportunidad_id, titular:titular.nombre || null,
          titulo:sa.value.trim(), fecha:sf.value, hora:sh.value || null, responsable_id:idResp(sr), responsable_nombre:nomResp(sr) });
        if (t.error){ console.error(t.error); toast("Gestión guardada, pero no se ha podido crear la próxima acción"); } }
      if (opt.tarea) await cm().from("crm_tareas").update({ hecha:true, hecha_en:hoyK() }).eq("id", opt.tarea.id);
    }
    dlg.close(); toast(g ? "Gestión guardada" : "Gestión registrada"); cambiado(); });
  dlg.showModal(); (titular ? (opt.asunto ? re : as) : f.querySelector("input")).focus();
}

// ---------------- Tarea (próxima acción) ----------------
export async function dlgTarea(t, pre = {}){
  const o = t || { titulo:"", fecha:sumaDias(hoyK(), 1), ...pre };
  const { dlg, f } = dialogo("dlgCrmTar", t ? "Acción" : "Nueva acción", o.titular ? o.titular : null);
  const ti = inp(o.titulo), fe = inp(o.fecha, "date"), ho = inp(hora(o.hora), "time"), no = area(o.notas, 3), rs = await selResponsable(o.responsable_id);
  const he = el("input"); he.type = "checkbox"; he.checked = !!o.hecha; const lh = el("label","chk"); lh.append(he, " Hecha");
  f.append(campo("Qué hay que hacer", ti), fila2(campo("Fecha", fe), campo("Hora (opcional)", ho)), campo("Responsable", rs), campo("Notas", no)); if (t) f.append(lh);
  if (t && (t.cliente_cod || t.prospecto_id)){ const a = el("a","btn small","Abrir la ficha"); a.href = t.cliente_cod ? "#crm-cliente/" + encodeURIComponent(t.cliente_cod) : "#crm-potencial/" + t.prospecto_id; a.addEventListener("click", () => dlg.close()); f.append(a); }
  const { err, ok } = pie(f, dlg, t && ed() && (async () => { if (!confirm("¿Eliminar esta acción?")) return; const r = await cm().from("crm_tareas").delete().eq("id", t.id); if (r.error){ err.textContent = r.error.message; return; } dlg.close(); cambiado(); }));
  if (!ed()) ok.disabled = true;
  f.addEventListener("submit", async ev => { ev.preventDefault(); err.textContent = "";
    if (!ti.value.trim() || !fe.value){ err.textContent = "Pon qué hay que hacer y la fecha."; return; }
    const row = { titulo:ti.value.trim(), fecha:fe.value, hora:ho.value || null, notas:no.value.trim() || null, responsable_id:idResp(rs), responsable_nombre:nomResp(rs), ...(t ? { hecha:he.checked, hecha_en:he.checked ? (t.hecha_en || hoyK()) : null } : {}) };
    ok.disabled = true;
    const r = t ? await cm().from("crm_tareas").update(row).eq("id", t.id).select("id")
                : await cm().from("crm_tareas").insert({ ...row, cliente_cod:o.cliente_cod || null, prospecto_id:o.prospecto_id || null, oportunidad_id:o.oportunidad_id || null, titular:o.titular || null }).select("id");
    if (r.error || !r.data.length){ ok.disabled = false; err.textContent = "No se ha podido guardar" + (r.error ? ": " + r.error.message : ""); return; }
    dlg.close(); cambiado(); });
  dlg.showModal(); ti.focus();
}

// ---------------- Oportunidad ----------------
let PROS = null;
async function prospectos(){ if (PROS) return PROS; const { data, error } = await cm().from("crm_prospectos").select("id,empresa,estado").order("empresa"); if (error) throw error; return (PROS = data || []); }
export async function dlgOportunidad(o0, tit){
  const o = o0 || { fase:"nuevo", tipo:tit && tit.prospecto_id ? "nuevo" : "cliente", cliente_cod:tit && tit.cliente_cod, prospecto_id:tit && tit.prospecto_id, titular:tit && tit.nombre };
  const { dlg, f } = dialogo("dlgCrmOpo", o0 ? "Oportunidad" : "Nueva oportunidad", o0 ? (o.titular || "") : "Venta a un cliente activo o a un cliente nuevo. Aquí se canalizarán también los presupuestos."); dlg.classList.add("ancho");
  let cli = o.tipo === "cliente" && o.cliente_cod ? { cliente_cod:o.cliente_cod, nombre:o.titular } : null;
  const tipo = sel([["cliente","Cliente activo"],["nuevo","Nuevo cliente (potencial)"]], o.tipo); tipo.disabled = !!(o0 || tit);
  const bc = buscadorCliente(x => { cli = x; }, cli); if (o0 || tit) bc.i.disabled = true;
  const ps = el("select"); const cargarPs = async () => { ps.textContent = ""; ps.append(new Option("— Elige el cliente potencial —","")); try{ for (const p of await prospectos()) if (p.estado !== "descartado" || p.id === o.prospecto_id) ps.append(new Option(p.empresa, String(p.id))); } catch(e){ console.warn(e); } ps.value = o.prospecto_id ? String(o.prospecto_id) : ""; };
  await cargarPs(); if (o0 || tit) ps.disabled = true;
  const np = el("button","btn small","＋ Nuevo potencial"); np.type = "button"; np.addEventListener("click", () => dlgProspecto(null, async p => { PROS = null; await cargarPs(); ps.value = String(p.id); }));
  const wC = campo("Cliente", bc.w), wP = campo("Cliente potencial", ps); if (!(o0 || tit)) wP.append(np);
  const sinc = () => { wC.hidden = tipo.value !== "cliente"; wP.hidden = tipo.value !== "nuevo"; }; tipo.addEventListener("change", sinc); sinc();
  const ti = inp(o.titulo); ti.placeholder = "Ej.: entrada de la gama de platos Solidgreen";
  const im = inp(o.importe == null ? "" : String(o.importe).replace(".", ",")); im.inputMode = "decimal"; im.placeholder = "Venta anual estimada";
  const fa = sel(FASES, o.fase), fc = inp(o.fecha_cierre_prevista, "date"), rs = await selResponsable(o.responsable_id), no = area(o.notas, 3);
  const mo = sel([["","—"], ...MOTIVOS.map(x => [x, x])], o.motivo_perdida || ""); const wM = campo("Motivo de la pérdida", mo);
  const sincM = () => { wM.hidden = fa.value !== "perdido"; }; fa.addEventListener("change", sincM); sincM();
  f.append(fila2(campo("Tipo", tipo), el("div")), wC, wP, campo("Qué se ofrece", ti), fila2(campo("Importe estimado (€)", im), campo("Fase", fa)), fila2(campo("Cierre previsto", fc), campo("Responsable", rs)), wM, campo("Notas", no));
  let sa, sf;
  if (!o0){ sa = inp(""); sa.placeholder = "Ej.: enviar la tarifa y llamar"; sf = inp(sumaDias(hoyK(), 7), "date");
    const fs = el("fieldset","crmg-sig"); fs.append(el("legend",null,"Siguiente paso (se apunta en la agenda)"), fila2(campo("Qué hay que hacer", sa), campo("Fecha", sf))); f.append(fs); }
  if (o0){ const a = el("div","crmg-opoacc");
    if (ed()){ const g = el("button","btn small","＋ Registrar gestión"); g.type = "button"; g.addEventListener("click", () => { dlg.close(); dlgGestion(null, titularDe(o0), { asunto:o0.titulo }); }); a.append(g); }
    const ir = el("a","btn small","Abrir la ficha"); ir.href = o0.cliente_cod ? "#crm-cliente/" + encodeURIComponent(o0.cliente_cod) : "#crm-potencial/" + o0.prospecto_id; ir.addEventListener("click", () => dlg.close()); a.append(ir);
    if (o0.fase_desde) a.append(el("span","hint", `En «${faseTxt(o0.fase)}» desde el ${fec(o0.fase_desde)} (${dias(o0.fase_desde, hoyK())} días)`));
    f.append(a); }
  const { err, ok } = pie(f, dlg, o0 && ed() && (async () => { if (!confirm("¿Eliminar esta oportunidad?")) return; const r = await cm().from("crm_oportunidades").delete().eq("id", o0.id); if (r.error){ err.textContent = r.error.message; return; } dlg.close(); cambiado(); }));
  if (!ed()) ok.disabled = true;
  f.addEventListener("submit", async ev => { ev.preventDefault(); err.textContent = "";
    let titular;
    if (tipo.value === "cliente"){ if (!cli){ err.textContent = "Elige el cliente de la lista."; return; } titular = { cliente_cod:cli.cliente_cod, prospecto_id:null, titular:cli.nombre }; }
    else { if (!ps.value){ err.textContent = "Elige el cliente potencial (o créalo con «＋ Nuevo potencial»)."; return; } titular = { cliente_cod:null, prospecto_id:+ps.value, titular:ps.options[ps.selectedIndex].text }; }
    if (!ti.value.trim()){ err.textContent = "Escribe qué se ofrece."; return ti.focus(); }
    const imp = num(im.value); if (Number.isNaN(imp)){ err.textContent = "El importe no es un número."; return im.focus(); }
    if (fa.value === "perdido" && !mo.value){ err.textContent = "Indica el motivo de la pérdida."; return mo.focus(); }
    const cerr = ["ganado","perdido"].includes(fa.value);
    const row = { titulo:ti.value.trim(), importe:imp, fase:fa.value, fecha_cierre_prevista:fc.value || null, responsable_id:idResp(rs), responsable_nombre:nomResp(rs), notas:no.value.trim() || null,
      motivo_perdida:fa.value === "perdido" ? mo.value : null, cerrada_en:cerr ? (o0 && o0.cerrada_en) || hoyK() : null, ...(!o0 || o0.fase !== fa.value ? { fase_desde:hoyK() } : {}) };
    ok.disabled = true;
    let id = o0 && o0.id;
    if (o0){ const r = await cm().from("crm_oportunidades").update(row).eq("id", o0.id).select("id"); if (r.error || !r.data.length){ ok.disabled = false; err.textContent = "No se ha podido guardar" + (r.error ? ": " + r.error.message : ""); return; } }
    else { const r = await cm().from("crm_oportunidades").insert({ ...row, tipo:tipo.value, ...titular }).select("id").single();
      if (r.error){ ok.disabled = false; err.textContent = "No se ha podido guardar: " + r.error.message + (errTabla(r.error) ? " (falta la migración 101)" : ""); return; }
      id = r.data.id;
      if (sa.value.trim()) await cm().from("crm_tareas").insert({ oportunidad_id:id, cliente_cod:titular.cliente_cod, prospecto_id:titular.prospecto_id, titular:titular.titular, titulo:sa.value.trim(), fecha:sf.value || sumaDias(hoyK(), 7), responsable_id:idResp(rs), responsable_nombre:nomResp(rs) }); }
    dlg.close(); toast("Oportunidad guardada"); if (fa.value === "ganado" && (!o0 || o0.fase !== "ganado")) await alGanar({ ...(o0 || {}), ...row, ...titular, id, tipo:tipo.value }); cambiado(); });
  dlg.showModal(); (o0 ? ti : tit ? ti : tipo).focus();
}
// Al ganar una oportunidad de un cliente nuevo: el potencial pasa a «convertido» (con su código de AX, si ya lo tiene)
async function alGanar(o){
  if (o.tipo !== "nuevo" || !o.prospecto_id) return;
  const cod = prompt(`¡Oportunidad ganada! «${o.titular}» pasa a cliente. Si ya tiene código de cliente en AX, escríbelo (o déjalo vacío y ponlo más adelante en su ficha):`, "");
  if (cod === null) return;
  const r = await cm().from("crm_prospectos").update({ estado:"convertido", cliente_cod:cod.trim() || null }).eq("id", o.prospecto_id);
  if (r.error) toast("No se ha podido actualizar el cliente potencial: " + r.error.message);
}

// ---------------- Cliente potencial ----------------
export function dlgProspecto(p, alGuardar){
  const o = p || { estado:"activo", pais:"España" };
  const { dlg, f } = dialogo("dlgCrmPros", p ? "Cliente potencial" : "Nuevo cliente potencial", p ? null : "Datos básicos. Después, desde su ficha, registra las gestiones y abre oportunidades."); dlg.classList.add("ancho");
  const em = inp(o.empresa), ni = inp(o.nif), co = inp(o.contacto), ca = inp(o.cargo), te = inp(o.telefono, "tel"), ma = inp(o.email, "email"), pr = inp(o.provincia), pa = inp(o.pais);
  const orx = inp(o.origen); orx.setAttribute("list","crmgOrig"); const dlo = el("datalist"); dlo.id = "crmgOrig"; for (const x of ORIGENES) dlo.append(new Option(x)); f.append(dlo);
  const ag = inp(o.agente), po = inp(o.potencial_anual == null ? "" : String(o.potencial_anual).replace(".", ",")); po.inputMode = "decimal";
  const es = sel([["activo","Activo"],["convertido","Convertido en cliente"],["descartado","Descartado"]], o.estado), cc = inp(o.cliente_cod), no = area(o.notas, 3);
  f.append(fila2(campo("Empresa", em), campo("NIF", ni)), fila2(campo("Persona de contacto", co), campo("Cargo", ca)), fila2(campo("Teléfono", te), campo("Correo", ma)), fila2(campo("Provincia", pr), campo("País", pa)),
    fila2(campo("Origen", orx), campo("Agente o delegado", ag)), fila2(campo("Potencial de compra anual (€)", po), campo("Estado", es)), campo("Código de cliente en AX", cc, "Cuando se dé de alta como cliente."), campo("Notas", no));
  const { err, ok } = pie(f, dlg, p && ed() && (async () => { if (!confirm(`¿Eliminar «${p.empresa}»? Se eliminan también sus gestiones, acciones y oportunidades.`)) return;
    const r = await cm().from("crm_prospectos").delete().eq("id", p.id); if (r.error){ err.textContent = r.error.message; return; } dlg.close(); PROS = null; location.hash = "#crm-potenciales"; cambiado(); }));
  if (!ed()) ok.disabled = true;
  f.addEventListener("submit", async ev => { ev.preventDefault(); err.textContent = "";
    if (!em.value.trim()){ err.textContent = "Escribe el nombre de la empresa."; return em.focus(); }
    const pot = num(po.value); if (Number.isNaN(pot)){ err.textContent = "El potencial no es un número."; return po.focus(); }
    const row = { empresa:em.value.trim(), nif:ni.value.trim() || null, contacto:co.value.trim() || null, cargo:ca.value.trim() || null, telefono:te.value.trim() || null, email:ma.value.trim() || null,
      provincia:pr.value.trim() || null, pais:pa.value.trim() || null, origen:orx.value.trim() || null, agente:ag.value.trim() || null, potencial_anual:pot, estado:es.value, cliente_cod:cc.value.trim() || null, notas:no.value.trim() || null };
    ok.disabled = true;
    const r = p ? await cm().from("crm_prospectos").update(row).eq("id", p.id).select("*").single()
                : await cm().from("crm_prospectos").insert({ ...row, responsable_nombre:yo().nombre }).select("*").single();
    if (r.error){ ok.disabled = false; err.textContent = "No se ha podido guardar: " + r.error.message + (errTabla(r.error) ? " (falta la migración 101)" : ""); return; }
    dlg.close(); PROS = null; toast("Cliente potencial guardado"); if (alGuardar) alGuardar(r.data); else { POT.lista = null; if (!p) location.hash = "#crm-potencial/" + r.data.id; cambiado(); } });
  dlg.showModal(); em.focus();
}

// ---------------- Enviar documentación ----------------
// Documentos de Plantillas comerciales que aplican al titular (suyos, de su grupo y de todos los clientes) y, si se quiere, cualquier otro
export async function dlgEnviarDoc(tit){
  const { dlg, f } = dialogo("dlgCrmDocs", "Enviar documentación", (tit.nombre || "") + " · marca los documentos y elige cómo enviarlos. Queda registrado como gestión."); dlg.classList.add("ancho");
  const caja = el("div","crmg-docs"); caja.append(el("p","hint","Cargando documentos…")); f.append(caja);
  const err = el("span","err"); f.append(err);
  const a = el("div","actions");
  const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close());
  const wa = el("button","btn","WhatsApp"), mail = el("button","btn primary","Correo"); wa.type = mail.type = "button"; a.append(cn, wa, mail); f.append(a);
  dlg.showModal();
  let D = [], gr = null;
  try{
    if ("grupo" in tit) gr = tit.grupo || null;
    else if (tit.cliente_cod){ const c = await cm().from("clientes").select("grupo_tiendas").eq("cliente_cod", tit.cliente_cod).maybeSingle(); gr = c.data && c.data.grupo_tiendas; }
    const r = await cm().from("crm_documentos").select("*").order("titulo"); if (r.error) throw r.error; D = r.data || [];
  } catch(e){ caja.textContent = ""; caja.append(el("p","err-msg","No se han podido leer los documentos: " + (e.message || e))); return; }
  const hoy = hoyK(), vigente = d => !d.vigente_hasta || d.renovacion_tacita || d.vigente_hasta >= hoy;
  const aplica = d => d.ambito === "general" || (tit.cliente_cod && d.ambito === "cliente" && d.cliente_cod === tit.cliente_cod) || (gr && d.ambito === "grupo" && d.grupo === gr);
  const marc = new Set(); let todos = false;
  const pinta = () => {
    caja.textContent = "";
    const L = D.filter(d => vigente(d) && (todos || aplica(d)) && d.ambito !== "agentes");
    if (!L.length) caja.append(el("p","hint","No hay documentos vigentes para este cliente. Añádelos en Plantillas comerciales."));
    const quien = d => d.ambito === "general" ? "Todos los clientes" : d.ambito === "grupo" ? "Grupo " + d.grupo : d.ambito === "cliente" ? (d.cliente_cod === tit.cliente_cod ? "Este cliente" : (d.cliente_nombre || d.cliente_cod)) : "";
    for (const d of L){ const l = el("label","crmg-doc"); const c = el("input"); c.type = "checkbox"; c.checked = marc.has(d.id); c.addEventListener("change", () => { c.checked ? marc.add(d.id) : marc.delete(d.id); });
      l.append(c, el("b",null,d.titulo), el("small",null, ` ${d.tipo || ""} · ${quien(d)}${d.enlace ? " · enlace" : " · PDF"}`)); caja.append(l); }
    if (!soloSusClientes()){ const t = el("label","chk crmg-todos"); const ct = el("input"); ct.type = "checkbox"; ct.checked = todos; ct.addEventListener("change", () => { todos = ct.checked; pinta(); }); t.append(ct, " Ver también los documentos de otros clientes y grupos"); caja.append(t); }
  };
  pinta();
  // Destinatario: correo del cliente o de sus contactos
  const dest = inp(tit.email || "", "email"); dest.placeholder = "Correo del destinatario (opcional)"; dest.setAttribute("list","crmgMails"); const dlm = el("datalist"); dlm.id = "crmgMails"; f.insertBefore(dlm, err);
  if (tit.email) dlm.append(new Option(tit.email, "Ficha"));
  if (tit.cliente_cod) cm().from("crm_contactos").select("nombre,email").eq("cliente_cod", tit.cliente_cod).then(({ data }) => { for (const c of data || []) if (c.email) dlm.append(new Option(c.email, c.nombre)); });
  f.insertBefore(campo("Para", dest, "Solo para el correo."), err);
  const enlaces = async () => {
    const out = [];
    for (const d of D.filter(x => marc.has(x.id))){
      if (d.enlace){ out.push({ d, u:d.enlace }); continue; }
      const { data, error } = await sb.storage.from("crm-documentos").createSignedUrl(d.archivo_path, 7 * 86400);
      if (error) throw error; out.push({ d, u:data.signedUrl, caduca:true });
    }
    return out;
  };
  const registrar = async (via, L) => {
    const docs = L.map(x => ({ id:x.d.id, titulo:x.d.titulo }));
    const r = await cm().from("crm_gestiones").insert({ cliente_cod:tit.cliente_cod || null, prospecto_id:tit.prospecto_id || null, titular:tit.nombre || null, tipo:"documentacion",
      asunto:`Documentación enviada por ${via}`, resumen:docs.map(d => "· " + d.titulo).join("\n"), documentos:docs, contacto:dest.value.trim() || null, usuario_nombre:yo().nombre });
    if (r.error){ console.error(r.error); toast("Enviado, pero no se ha podido registrar la gestión" + (errTabla(r.error) ? " (falta la migración 101)" : "")); } else cambiado();
  };
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" })[c]);
  mail.addEventListener("click", async () => {
    err.textContent = ""; if (!marc.size){ err.textContent = "Marca al menos un documento."; return; }
    mail.disabled = wa.disabled = true;
    let L; try{ L = await enlaces(); } catch(e){ mail.disabled = wa.disabled = false; err.textContent = "No se ha podido preparar el enlace de un PDF."; return; }
    const cad = L.some(x => x.caduca) ? `Los enlaces a los PDF caducan en 7 días.` : "";
    const html = `<p>Hola,</p><p>Te envío la siguiente documentación:</p><ul>${L.map(x => `<li><a href="${esc(x.u)}">${esc(x.d.titulo)}</a></li>`).join("")}</ul>${cad ? `<p style="color:#666">${cad}</p>` : ""}<p>Un saludo.</p>`;
    const plano = `Hola,\n\nTe envío la siguiente documentación:\n${L.map(x => `· ${x.d.titulo}: ${x.u}`).join("\n")}\n${cad ? "\n" + cad + "\n" : ""}\nUn saludo.`;
    const asunto = L.length === 1 ? L[0].d.titulo : `Documentación B10 (${L.length} documentos)`;
    const to = encodeURIComponent(dest.value.trim());
    let copiado = false;
    try{ if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write){ await navigator.clipboard.write([new ClipboardItem({ "text/html":new Blob([html], { type:"text/html" }), "text/plain":new Blob([plano], { type:"text/plain" }) })]); copiado = true; } } catch(e){ console.warn(e); }
    await registrar("correo", L);
    dlg.close();
    if (copiado){ toast("Mensaje copiado: en el correo, pulsa Ctrl+V en el cuerpo"); location.href = `mailto:${to}?subject=${encodeURIComponent(asunto)}`; }
    else location.href = `mailto:${to}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(plano)}`;
  });
  wa.addEventListener("click", async () => {
    err.textContent = ""; if (!marc.size){ err.textContent = "Marca al menos un documento."; return; }
    const win = window.open("", "_blank"); mail.disabled = wa.disabled = true;
    let L; try{ L = await enlaces(); } catch(e){ if (win) win.close(); mail.disabled = wa.disabled = false; err.textContent = "No se ha podido preparar el enlace de un PDF."; return; }
    const txt = `Te envío la documentación:\n${L.map(x => `· ${x.d.titulo}: ${x.u}`).join("\n")}` + (L.some(x => x.caduca) ? "\n(Los enlaces a los PDF caducan en 7 días.)" : "");
    const tel = String(tit.movil || tit.telefono || "").replace(/[^\d+]/g, ""), n = tel ? (tel.startsWith("+") ? tel.slice(1) : tel.length === 9 ? "34" + tel : tel) : "";
    const url = `https://wa.me/${n}?text=${encodeURIComponent(txt)}`;
    await registrar("WhatsApp", L);
    dlg.close(); if (win) win.location.href = url; else location.href = url;
  });
}

// ================= Pantallas =================
const pantalla = (app, titulo, sub) => { cabecera(app, titulo, sub, { txt:"Comercial › CRM" }, MOD); const box = el("div","pad crmg"); box.style.paddingBottom = "32px"; app.append(box); return box; };

// ---------------- Agenda ----------------
const AG = { tar:null, ges:null, cargando:false, error:null };
async function cargarAgenda(){
  AG.cargando = true;
  try{
    const desde = sumaDias(hoyK(), -120);
    const [t, g] = await Promise.all([
      paginar(() => cm().from("crm_tareas").select("*").or(`hecha.eq.false,fecha.gte.${desde}`).order("fecha").order("hora", { nullsFirst:false })),
      paginar(() => cm().from("crm_gestiones").select("id,fecha,tipo,titular,cliente_cod,prospecto_id,asunto,usuario_id,usuario_nombre").gte("fecha", desde).order("fecha")),
    ]);
    AG.tar = t; AG.ges = g; AG.error = null;
  } catch(e){ AG.error = e; AG.tar = AG.tar || []; AG.ges = AG.ges || []; }
  AG.cargando = false; render();
}
export function renderCrmAgenda(app){
  document.title = "CRM: agenda";
  const box = pantalla(app, "Agenda comercial", "Próximas acciones de las gestiones, oportunidades y clientes potenciales, por usuario. Lo pendiente de hoy y lo vencido aparece también en Inicio y en el menú.");
  if (!AG.tar){ if (!AG.cargando) cargarAgenda(); box.append(el("div","card empty","Cargando agenda…")); return; }
  if (AG.error){ avisoMigracion(box, AG.error); return; }
  const S = G.agenda, me = yo().id;
  // Filtro por responsable: los administradores ven a todos
  const resp = new Map(); for (const t of AG.tar) if (t.responsable_id) resp.set(t.responsable_id, t.responsable_nombre || "(sin nombre)");
  if (!resp.has(me)) resp.set(me, yo().nombre);
  const ctl = el("div","ctrl crmg-ctl");
  const fr = el("div","fld"); const sr = sel([["","Todos"], ...[...resp].sort((a, b) => a[1].localeCompare(b[1], "es"))], S.resp); sr.addEventListener("change", () => { S.resp = sr.value; render(); }); fr.append(el("span",null,"Responsable"), sr);
  if (isAdmin() || resp.size > 1) ctl.append(fr);
  const vs = el("div","seg"); for (const [k, t] of [["mes","Mes"],["lista","Lista"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(S.vista === k)); b.addEventListener("click", () => { S.vista = k; render(); }); vs.append(b); }
  ctl.append(vs);
  const ch = (txt, k) => { const l = el("label","chk"); const c = el("input"); c.type = "checkbox"; c.checked = S[k]; c.addEventListener("change", () => { S[k] = c.checked; render(); }); l.append(c, " " + txt); return l; };
  ctl.append(ch("Ver hechas", "verHechas"), ch("Ver gestiones realizadas", "verGes"));
  if (ed()){ const n = el("button","btn primary crmg-der","＋ Nueva acción"); n.type = "button"; n.addEventListener("click", () => dlgTarea(null, {})); ctl.append(n); }
  const ics = el("button","btn small","Añadir a Outlook (.ics)"); ics.type = "button"; ics.title = "Descarga las acciones pendientes para importarlas en Outlook o Google Calendar"; ics.addEventListener("click", () => descargarIcs(T)); ctl.append(ics);
  box.append(ctl);
  const T = AG.tar.filter(t => (!S.resp || t.responsable_id === S.resp) && (S.verHechas || !t.hecha));
  const GS = S.verGes ? AG.ges.filter(g => !S.resp || g.usuario_id === S.resp) : [];
  const h = hoyK(), venc = T.filter(t => !t.hecha && t.fecha < h), hoyL = T.filter(t => !t.hecha && t.fecha === h);
  const k = el("div","kpis crmc-fkpi");
  const kp = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  const prox7 = T.filter(t => !t.hecha && t.fecha > h && t.fecha <= sumaDias(h, 7)).length;
  k.append(kp("Para hoy", String(hoyL.length), hoyL.length ? "" : "nada para hoy"), kp("Vencidas", String(venc.length), venc.length ? "pendientes de días anteriores" : "ninguna", venc.length ? "bad" : ""), kp("Próximos 7 días", String(prox7)));
  box.append(k);
  if (S.vista === "mes") calendario(box, T, GS);
  else {
    if (venc.length){ box.append(el("h3",null,`Vencidas (${venc.length})`)); box.append(listaTareas(venc, true)); }
    const fut = T.filter(t => t.hecha || t.fecha >= h);
    box.append(el("h3",null,`Próximas${S.verHechas ? " y hechas" : ""} (${fut.length})`));
    if (!fut.length) box.append(el("p","hint","Nada pendiente.")); else box.append(listaTareas(fut, true));
    if (GS.length){ box.append(el("h3",null,`Gestiones realizadas en los últimos 120 días (${GS.length})`)); box.append(timeline([...GS].reverse(), true)); }
  }
  if (S.vista === "mes" && venc.length){ box.append(el("h3",null,`Vencidas (${venc.length})`)); box.append(listaTareas(venc, true)); }
}
function calendario(box, T, GS){
  const S = G.agenda; if (!S.cal){ const d = new Date(); S.cal = { y:d.getFullYear(), m:d.getMonth() }; }
  const { y, m } = S.cal;
  const bar = el("div","crmg-calbar");
  const ant = el("button","btn small","‹"), sig = el("button","btn small","›"), hb = el("button","btn small","Hoy"); ant.type = sig.type = hb.type = "button";
  ant.addEventListener("click", () => { S.cal = m ? { y, m:m - 1 } : { y:y - 1, m:11 }; render(); });
  sig.addEventListener("click", () => { S.cal = m === 11 ? { y:y + 1, m:0 } : { y, m:m + 1 }; render(); });
  hb.addEventListener("click", () => { S.cal = null; render(); });
  bar.append(ant, el("strong",null, `${MESES[m][0].toUpperCase() + MESES[m].slice(1)} ${y}`), sig, hb); box.append(bar);
  const porDia = new Map(), add = (k, x) => { if (!porDia.has(k)) porDia.set(k, []); porDia.get(k).push(x); };
  const h = hoyK();
  for (const t of T) add(t.fecha, { txt:(t.hora ? hora(t.hora) + " " : "") + t.titulo + (t.titular ? " · " + t.titular : ""), cls:"crmg-ev" + (t.hecha ? " hecha" : t.fecha < h ? " venc" : ""), tip:`${t.titulo}${t.titular ? " · " + t.titular : ""}${t.responsable_nombre ? " · " + t.responsable_nombre : ""}`, ir:() => dlgTarea(t) });
  for (const g of GS) add(g.fecha, { txt:`${TIPOS_GES[g.tipo]} · ${g.titular || ""}`, cls:"crmg-ev ges", tip:`${TIPOS_GES[g.tipo]} · ${g.titular || ""}${g.asunto ? " · " + g.asunto : ""} · ${g.usuario_nombre || ""}`, ir:() => { location.hash = g.cliente_cod ? "#crm-cliente/" + encodeURIComponent(g.cliente_cod) : "#crm-potencial/" + g.prospecto_id; } });
  const g = el("div","crmg-cal"); for (const d of ["lun","mar","mié","jue","vie","sáb","dom"]) g.append(el("div","crmg-cal-dh", d));
  const prim = new Date(y, m, 1), off = (prim.getDay() + 6) % 7, nd = new Date(y, m + 1, 0).getDate();
  for (let i = 0; i < off; i++) g.append(el("div","crmg-cal-d vacio"));
  for (let d = 1; d <= nd; d++){
    const k = kLocal(new Date(y, m, d)), c = el("div","crmg-cal-d" + (k === h ? " hoy" : "")); c.append(el("span","crmg-cal-n", String(d)));
    if (ed()){ c.title = "Doble clic para añadir una acción este día"; c.addEventListener("dblclick", e => { if (e.target === c || e.target.classList.contains("crmg-cal-n")) dlgTarea(null, { fecha:k }); }); }
    for (const x of (porDia.get(k) || [])){ const b = el("button", x.cls, x.txt); b.type = "button"; b.title = x.tip; b.addEventListener("click", x.ir); c.append(b); }
    g.append(c);
  }
  box.append(g);
}
function descargarIcs(T){
  const esc = s => String(s || "").replace(/[\\;,]/g, m => "\\" + m).replace(/\n/g, "\\n");
  const L = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//B10//CRM Agenda//ES","CALSCALE:GREGORIAN"];
  const stampI = new Date().toISOString().replace(/[-:]/g, "").slice(0,15) + "Z";
  for (const t of T.filter(x => !x.hecha && x.fecha >= hoyK())){
    const d = t.fecha.replace(/-/g, "");
    const ini = t.hora ? `DTSTART:${d}T${hora(t.hora).replace(":", "")}00` : `DTSTART;VALUE=DATE:${d}`;
    const fin = t.hora ? `DTEND:${d}T${String((+hora(t.hora).slice(0,2) + 1) % 24).padStart(2, "0")}${hora(t.hora).slice(3,5)}00` : `DTEND;VALUE=DATE:${sumaDias(t.fecha, 1).replace(/-/g, "")}`;
    L.push("BEGIN:VEVENT", `UID:crm-t${t.id}@app-b10`, `DTSTAMP:${stampI}`, ini, fin, `SUMMARY:${esc(t.titulo + (t.titular ? " · " + t.titular : ""))}`, ...(t.notas ? [`DESCRIPTION:${esc(t.notas)}`] : []), "END:VEVENT");
  }
  L.push("END:VCALENDAR");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([L.join("\r\n")], { type:"text/calendar" })); a.download = `Agenda_CRM_${hoyK()}.ics`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Agenda descargada: ábrela para añadirla a Outlook");
}

// ---------------- Oportunidades (embudo) ----------------
const OP = { lista:null, cargando:false, error:null };
async function cargarOpo(){
  OP.cargando = true;
  try{ OP.lista = await paginar(() => cm().from("crm_oportunidades").select("*").order("actualizado_en", { ascending:false })); OP.error = null; }
  catch(e){ OP.error = e; OP.lista = OP.lista || []; }
  OP.cargando = false; render();
}
export function renderCrmOportunidades(app){
  document.title = "CRM: oportunidades";
  const box = pantalla(app, "Oportunidades", "Embudo de ventas a clientes activos y a clientes nuevos. Arrastra una tarjeta (o usa ‹ ›) para cambiarla de fase. Aquí se canalizarán también los presupuestos.");
  if (!OP.lista){ if (!OP.cargando) cargarOpo(); box.append(el("div","card empty","Cargando oportunidades…")); return; }
  if (OP.error){ avisoMigracion(box, OP.error); return; }
  const S = G.opo, h = hoyK(), anio = h.slice(0,4);
  const resp = new Map(); for (const o of OP.lista) if (o.responsable_id) resp.set(o.responsable_id, o.responsable_nombre || "(sin nombre)");
  const ctl = el("div","ctrl crmg-ctl");
  const ts = el("div","seg"); for (const [k, t] of [["","Todas"],["cliente","Clientes activos"],["nuevo","Nuevos clientes"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(S.tipo === k)); b.addEventListener("click", () => { S.tipo = k; render(); }); ts.append(b); }
  ctl.append(ts);
  if (resp.size > 1){ const fr = el("div","fld"); const sr = sel([["","Todos"], ...[...resp].sort((a, b) => a[1].localeCompare(b[1], "es"))], S.resp); sr.addEventListener("change", () => { S.resp = sr.value; render(); }); fr.append(el("span",null,"Responsable"), sr); ctl.append(fr); }
  const qd = el("div","fld"); const q = inp(S.q, "search"); q.placeholder = "Cliente u oportunidad"; q.dataset.k = "crmg-opq"; q.addEventListener("input", () => { S.q = q.value; render(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  if (ed()){ const n = el("button","btn primary crmg-der","＋ Nueva oportunidad"); n.type = "button"; n.addEventListener("click", () => dlgOportunidad(null, null)); ctl.append(n); }
  box.append(ctl);
  const qq = nrm(S.q);
  const L = OP.lista.filter(o => (!S.tipo || o.tipo === S.tipo) && (!S.resp || o.responsable_id === S.resp) && (!qq || nrm([o.titular, o.titulo, o.cliente_cod].join(" ")).includes(qq)));
  // Indicadores
  const ab = L.filter(o => !["ganado","perdido"].includes(o.fase)), gan = L.filter(o => o.fase === "ganado" && (o.cerrada_en || "").startsWith(anio)), per = L.filter(o => o.fase === "perdido" && (o.cerrada_en || "").startsWith(anio));
  const k = el("div","kpis crmc-fkpi");
  const kp = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  const conv = gan.length + per.length ? Math.round(gan.length / (gan.length + per.length) * 100) + " %" : "—";
  const paradas = ab.filter(o => dias(o.fase_desde || o.creado_en.slice(0,10), h) > 30).length;
  k.append(kp("Abiertas", String(ab.length), eur(ab.reduce((s, o) => s + (+o.importe || 0), 0)) || "sin importe"), kp(`Ganadas ${anio}`, String(gan.length), eur(gan.reduce((s, o) => s + (+o.importe || 0), 0))),
    kp(`Perdidas ${anio}`, String(per.length), per.length ? "motivos: " + [...new Set(per.map(o => o.motivo_perdida).filter(Boolean))].join(", ") : ""), kp("Conversión", conv, "ganadas / (ganadas + perdidas) del año"),
    kp("Paradas", String(paradas), "más de 30 días en la misma fase", paradas ? "warn" : ""));
  box.append(k);
  // Tablero
  const kb = el("div","crmg-kanban"); box.append(kb);
  FASES.forEach(([fase, txt], i) => {
    const cerr = fase === "ganado" || fase === "perdido";
    const Lf = L.filter(o => o.fase === fase && (!cerr || dias(o.cerrada_en || o.actualizado_en.slice(0,10), h) <= 90));
    const col = el("div","crmg-col crmg-f-" + fase);
    const tot = Lf.reduce((s, o) => s + (+o.importe || 0), 0);
    const cab = el("div","crmg-colcab"); cab.append(el("b",null,txt), el("small",null, ` ${Lf.length}${tot ? " · " + eur(tot) : ""}`)); col.append(cab);
    if (cerr) col.append(el("small","crmg-mut","últimos 90 días"));
    if (ed()){ col.addEventListener("dragover", e => { e.preventDefault(); col.classList.add("drop"); }); col.addEventListener("dragleave", () => col.classList.remove("drop"));
      col.addEventListener("drop", e => { e.preventDefault(); col.classList.remove("drop"); const id = +e.dataTransfer.getData("text/plain"); const o = OP.lista.find(x => x.id === id); if (o && o.fase !== fase) moverFase(o, fase); }); }
    for (const o of Lf){
      const c = el("div","crmg-opo"); if (ed()){ c.draggable = true; c.addEventListener("dragstart", e => { e.dataTransfer.setData("text/plain", String(o.id)); c.classList.add("arr"); }); c.addEventListener("dragend", () => c.classList.remove("arr")); }
      const t1 = el("div","crmg-opo-cab"); t1.append(el("span","tag " + (o.tipo === "nuevo" ? "mod" : "neutral"), o.tipo === "nuevo" ? "nuevo" : "cliente"), el("b",null, o.titular || o.cliente_cod || ""));
      const bt = el("button","crmg-link", o.titulo); bt.type = "button"; bt.addEventListener("click", () => dlgOportunidad(o));
      c.append(t1, bt);
      const dd = dias(o.fase_desde || o.creado_en.slice(0,10), h);
      const sub = [o.importe ? eur(+o.importe) : null, cerr ? (o.fase === "perdido" && o.motivo_perdida ? o.motivo_perdida : fec(o.cerrada_en)) : `${dd} días en la fase`, o.responsable_nombre].filter(Boolean).join(" · ");
      c.append(el("small", !cerr && dd > 30 ? "crmg-atr" : "crmg-mut", sub));
      if (ed() && !cerr){ const mv = el("div","crmg-mv");
        if (i > 0){ const l = el("button","btn small","‹"); l.type = "button"; l.title = "Fase anterior"; l.addEventListener("click", () => moverFase(o, FASES[i - 1][0])); mv.append(l); }
        const r = el("button","btn small","›"); r.type = "button"; r.title = "Fase siguiente"; r.addEventListener("click", () => moverFase(o, FASES[i + 1][0])); mv.append(r);
        c.append(mv); }
      col.append(c);
    }
    kb.append(col);
  });
}
async function moverFase(o, fase){
  let motivo = null;
  if (fase === "perdido"){ motivo = prompt("Motivo de la pérdida (" + MOTIVOS.join(", ") + "):", MOTIVOS[0]); if (motivo === null) return; motivo = motivo.trim() || "Otro"; }
  const cerr = fase === "ganado" || fase === "perdido";
  const r = await cm().from("crm_oportunidades").update({ fase, fase_desde:hoyK(), cerrada_en:cerr ? hoyK() : null, motivo_perdida:fase === "perdido" ? motivo : null }).eq("id", o.id).select("id");
  if (r.error || !r.data.length){ toast("No se ha podido mover" + (r.error ? ": " + r.error.message : "")); return; }
  toast(`«${o.titulo}» → ${faseTxt(fase)}`);
  if (fase === "ganado") await alGanar(o);
  cambiado();
}

// ---------------- Clientes potenciales ----------------
const POT = { lista:null, cargando:false, error:null, ficha:null };
async function cargarPot(){
  POT.cargando = true;
  try{
    const [p, o, g] = await Promise.all([
      paginar(() => cm().from("crm_prospectos").select("*").order("empresa")),
      paginar(() => cm().from("crm_oportunidades").select("prospecto_id,fase,importe").not("prospecto_id", "is", null)),
      paginar(() => cm().from("crm_gestiones").select("prospecto_id,fecha").not("prospecto_id", "is", null).order("fecha", { ascending:false })),
    ]);
    const ult = new Map(); for (const x of g) if (!ult.has(x.prospecto_id)) ult.set(x.prospecto_id, x.fecha);
    POT.lista = p.map(x => ({ ...x, _ult:ult.get(x.id) || null, _opo:o.filter(y => y.prospecto_id === x.id && !["ganado","perdido"].includes(y.fase)) })); POT.error = null;
  } catch(e){ POT.error = e; POT.lista = POT.lista || []; }
  POT.cargando = false; render();
}
export function renderCrmPotenciales(app){
  document.title = "CRM: clientes potenciales";
  const box = pantalla(app, "Clientes potenciales", "Empresas que todavía no son clientes: ficha básica, gestiones, documentación enviada y oportunidades. Al ganar una oportunidad pasan a «convertido» con su código de AX.");
  if (!POT.lista){ if (!POT.cargando) cargarPot(); box.append(el("div","card empty","Cargando…")); return; }
  if (POT.error){ avisoMigracion(box, POT.error); return; }
  const S = G.pot;
  const ctl = el("div","ctrl crmg-ctl");
  const qd = el("div","fld"); const q = inp(S.q, "search"); q.placeholder = "Empresa, contacto, provincia o agente"; q.dataset.k = "crmg-potq"; q.addEventListener("input", () => { S.q = q.value; render(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const es = el("div","seg"); for (const [k, t] of [["activo","Activos"],["convertido","Convertidos"],["descartado","Descartados"],["","Todos"]]){ const b = el("button",null,t + ` (${POT.lista.filter(x => !k || x.estado === k).length})`); b.type = "button"; b.setAttribute("aria-pressed", String(S.estado === k)); b.addEventListener("click", () => { S.estado = k; render(); }); es.append(b); }
  ctl.append(es);
  if (ed()){ const n = el("button","btn primary crmg-der","＋ Nuevo cliente potencial"); n.type = "button"; n.addEventListener("click", () => dlgProspecto(null)); ctl.append(n); }
  box.append(ctl);
  const qq = nrm(S.q), h = hoyK();
  const L = POT.lista.filter(x => (!S.estado || x.estado === S.estado) && (!qq || nrm([x.empresa, x.contacto, x.provincia, x.pais, x.agente, x.nif, x.origen].join(" ")).includes(qq)));
  if (!L.length){ box.append(el("div","card empty", POT.lista.length ? "Ninguno con estos filtros." : ed() ? "Todavía no hay clientes potenciales. Pulsa «＋ Nuevo cliente potencial»." : "Todavía no hay clientes potenciales.")); return; }
  const w = el("div","tblwrap"); const t = el("table","tbl crmc-ftbl crmg-pot"); const hr = el("tr");
  for (const [x, c] of [["Empresa","l"],["Contacto","l"],["Provincia / país","l"],["Origen","l"],["Agente","l"],["Potencial anual","n"],["Oportunidades abiertas","n"],["Última gestión","l"],["Estado","l"]]) hr.append(el("th", c, x));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody");
  for (const x of L){ const tr = el("tr","crmg-click"); tr.title = "Abrir la ficha"; tr.addEventListener("click", () => { location.hash = "#crm-potencial/" + x.id; });
    const ul = el("td","l" + (x.estado === "activo" && (!x._ult || dias(x._ult, h) > 30) ? " crmg-atr" : ""), x._ult ? fec(x._ult) : "nunca");
    const est = el("td","l"); est.append(el("span","tag " + (x.estado === "activo" ? "ok" : x.estado === "convertido" ? "neutral" : "bad"), x.estado === "convertido" ? "convertido" + (x.cliente_cod ? " · " + x.cliente_cod : "") : x.estado));
    tr.append(el("td","l b", x.empresa), el("td","l", [x.contacto, x.telefono].filter(Boolean).join(" · ")), el("td","l", [x.provincia, x.pais].filter(Boolean).join(", ")), el("td","l", x.origen || ""), el("td","l", x.agente || ""),
      el("td","n", eur(+x.potencial_anual)), el("td","n", x._opo.length ? `${x._opo.length} · ${eur(x._opo.reduce((s, o) => s + (+o.importe || 0), 0))}` : ""), ul, est); tb.append(tr); }
  t.append(tb); w.append(t); box.append(w);
  box.append(el("p","hint","En rojo, los potenciales activos sin gestiones en los últimos 30 días."));
}
export function renderCrmPotencial(app, id){
  id = +id;
  const nueva = !POT.ficha || POT.ficha.id !== id;
  if (nueva || POT._dirty){ POT._dirty = false;
    cm().from("crm_prospectos").select("*").eq("id", id).maybeSingle().then(({ data, error }) => { POT.ficha = error || !data ? { id, error:error || { message:"No existe o no tienes acceso." } } : data; render(); }); }
  if (nueva){ cabecera(app, "Cliente potencial", "", { txt:"Comercial › CRM › Clientes potenciales" }, MOD); app.append(el("div","pad","Cargando…")); return; }
  const p = POT.ficha;
  if (p.error){ cabecera(app, "Cliente potencial", "", { txt:"Comercial › CRM › Clientes potenciales" }, MOD); const d = el("div","pad"); avisoMigracion(d, p.error); app.append(d); return; }
  document.title = p.empresa + " · potencial";
  cabecera(app, p.empresa, `Cliente potencial · ${p.estado}${p.cliente_cod ? " · cliente " + p.cliente_cod : ""}${p.provincia ? " · " + p.provincia : ""}${p.agente ? " · " + p.agente : ""}`, { txt:"Comercial › CRM › Clientes potenciales" }, MOD, { subVisible:true });
  const box = el("div","pad crmc-pag crmg"); box.style.paddingBottom = "32px"; app.append(box);
  const tit = { prospecto_id:p.id, nombre:p.empresa, telefono:p.telefono, email:p.email };
  const top = el("div","crmg-pottop"); top.append(accionesTitular(tit));
  const v = el("a","btn small","← Clientes potenciales"); v.href = "#crm-potenciales"; top.append(v); box.append(top);
  const datos = el("div","card crmg-potdatos");
  const fila = (k, val, href) => { const d = el("div"); d.append(el("small",null,k)); if (href && val){ const a = el("a",null,val); a.href = href; d.append(a); } else d.append(el("span",null, val || "—")); return d; };
  datos.append(fila("Contacto", [p.contacto, p.cargo].filter(Boolean).join(" · ")), fila("Teléfono", p.telefono, p.telefono ? "tel:" + p.telefono.replace(/[^\d+]/g, "") : null), fila("Correo", p.email, p.email ? "mailto:" + p.email : null),
    fila("NIF", p.nif), fila("Provincia / país", [p.provincia, p.pais].filter(Boolean).join(", ")), fila("Origen", p.origen), fila("Agente o delegado", p.agente), fila("Potencial anual", eur(+p.potencial_anual)), fila("Alta", fec((p.creado_en || "").slice(0,10)) + (p.responsable_nombre ? " · " + p.responsable_nombre : "")));
  if (p.notas){ const n = el("div","crmg-potnotas"); n.append(el("small",null,"Notas"), el("span",null,p.notas)); datos.append(n); }
  if (ed()){ const e = el("button","btn small","Editar datos"); e.type = "button"; e.addEventListener("click", () => dlgProspecto(p, () => { POT._dirty = true; POT.lista = null; render(); })); datos.append(e); }
  box.append(datos);
  const act = el("div"); box.append(el("h2","crmg-h2","Actividad"), act); actividadTitular(tit, act);
}
