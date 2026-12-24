// APP B10 · Finanzas › Tesorería › CRM Financiero
// Relación con los bancos: panel del pool con vencimientos, ficha de cada entidad (contactos, cuentas, productos,
// préstamos de Financiación, tareas y conversaciones), seguimiento con WhatsApp / llamada / email y dictado por voz,
// calendario y oportunidades con entidades nuevas. Datos: migración 81 (esquema tesoreria, tablas bco_*). Permiso: «bancos».
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { cuadroVigente, limEfectivo } from "./financiacion.js";

const MOD = "bancos", RUTA = "crm-financiero";
const B = { datos:null, loading:false, tab:"panel", cal:null, capas:{ venc:true, tarea:true, seg:true }, segEnt:"", segCanal:"", segQ:"", abP:new Set(), verHechas:false };
const ts = () => sb.schema("tesoreria");
const puedeEd = () => nivel(MOD) === "editar";

// ---------- Formatos ----------
const eur = v => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v); if (!r) return "0"; return (r < 0 ? "-" : "") + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const pctf = (v, d = 1) => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const fecC = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(2,4)}` : "";
const kLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const hoyK = () => kLocal(new Date());
const dias = k => Math.round((Date.UTC(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10)) - Date.UTC(...hoyK().split("-").map((x, i) => i === 1 ? +x - 1 : +x))) / 86400000);
const sumaDias = (k, n) => { const d = new Date(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10) + n); return kLocal(d); };
const nrm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
function parseNum(t){
  t = String(t ?? "").replace(/[€%\s]/g, ""); if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t); return isFinite(n) ? n : NaN;
}
const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const ESTADOS = { pool:"Pool", oportunidad:"Oportunidad", descartada:"Descartada" };
const CANALES = { llamada:"Llamada", whatsapp:"WhatsApp", email:"Email", reunion:"Reunión", visita:"Visita", otro:"Otro" };
const FASES = [["contacto","Contacto"],["documentacion","Documentación enviada"],["analisis","Análisis de riesgos"],["oferta","Oferta"],["firmada","Firmada"],["descartada","Descartada"]];
const TIPOS = ["Multiproducto","Confirming","Póliza de crédito","Descuento / SEPA","Anticipo de facturas","Comex / anticipo export","Financiación importación","Financiación en divisa","Financiación de impuestos","Préstamo","Leasing","Aval","Otro"];
// Semáforo de vencimientos: rojo a menos de 30 días (o vencido), ámbar a menos de 90
const semaforo = k => { if (!k) return null; const d = dias(k); return d < 30 ? "bad" : d < 90 ? "warn" : "ok"; };

// ---------- Carga ----------
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
async function cargar(){
  B.loading = true;
  try{
    if (puedeEd()){ const r = await ts().rpc("bco_renovaciones"); if (r.error) console.warn("Renovaciones", r.error); }
    const [en, co, cu, pr, op, se, ta, aj] = await Promise.all([
      ts().from("bco_entidades").select("*").order("orden").order("nombre"),
      ts().from("bco_contactos").select("*").order("principal", { ascending:false }).order("nombre"),
      ts().from("bco_cuentas").select("*").order("id"),
      ts().from("bco_productos").select("*").order("orden").order("id"),
      ts().from("bco_oportunidades").select("*").order("id"),
      paginar(() => ts().from("bco_seguimiento").select("*").order("fecha", { ascending:false }).order("id", { ascending:false })),
      paginar(() => ts().from("bco_tareas").select("*").order("fecha").order("id")),
      ts().from("bco_ajustes").select("*"),
    ]);
    for (const r of [en, co, cu, pr, op, aj]) if (r.error) throw r.error;
    en.data.sort((a, b) => (a.orden - b.orden) || a.nombre.localeCompare(b.nombre, "es"));
    const D = { ent:en.data, con:co.data, cta:cu.data, prod:pr.data.map(p => ({ ...p, limite:p.limite == null ? null : +p.limite })), opo:op.data, seg:se, tar:ta,
      aj:Object.fromEntries(aj.data.map(x => [x.clave, x.valor])), prest:[], saldos:new Map(), cierre:null };
    // Dispuesto: saldo en Cierres de las cuentas contables de cada producto (si se tiene acceso a Cierres)
    const ctas = [...new Set(D.prod.flatMap(p => p.cuentas || []))];
    try{
      const cg = await sb.schema("finanzas").from("cierre_cargas").select("anio,hasta_mes,fichero").order("anio", { ascending:false }).limit(1);
      if (!cg.error && cg.data.length){
        const anio = cg.data[0].anio, hasta = +cg.data[0].hasta_mes || 12; D.cierre = { anio, hasta };
        if (ctas.length){ const s = await paginar(() => sb.schema("finanzas").from("v_cierre_saldos").select("mes,cuenta,importe").eq("anio", anio).in("cuenta", ctas));
          for (const r of s) if (+r.mes <= hasta) D.saldos.set(r.cuenta, (D.saldos.get(r.cuenta) || 0) - (+r.importe || 0)); }
      }
    } catch(e){ console.warn("Sin saldos de Cierres", e); }
    // Préstamos y leasing de Financiación (capital pendiente a hoy según su cuadro)
    try{
      const [fo, fc] = await Promise.all([sb.schema("finanzas").from("fin_operaciones").select("*").eq("activo", true).order("orden"),
        paginar(() => sb.schema("finanzas").from("fin_cuadros").select("operacion_id,version,fecha,capital,interes,pendiente").order("operacion_id").order("version").order("fecha"))]);
      if (!fo.error){ const h = hoyK();
        D.prest = fo.data.map(o => { const C = cuadroVigente(fc.filter(f => f.operacion_id === o.id).map(f => ({ ...f, capital:+f.capital, pendiente:f.pendiente == null ? null : +f.pendiente })));
          let pend = C.length ? (+C[0].pendiente || 0) + (+C[0].capital || 0) : null; for (const f of C){ if (f.fecha <= h) pend = +f.pendiente || 0; else break; }
          return { ...o, pendiente:pend, vence:C.length ? C[C.length - 1].fecha : null }; }); }
    } catch(e){ console.warn("Sin préstamos de Financiación", e); }
    B.datos = D;
  } catch(e){ console.error(e); toast("No se han podido cargar los datos del CRM Financiero. ¿Está ejecutada la migración 81?"); B.datos = { error:true }; }
  B.loading = false; render();
}
const recargar = () => { B.datos = null; render(); };

// ---------- Utilidades de datos ----------
const entDe = (D, id) => D.ent.find(e => e.id === id) || { nombre:"—" };
// En valor absoluto, como en Financiación: las cuentas de efectos descontados tienen saldo deudor
const dispuesto = (D, p) => (p.cuentas || []).length && D.cierre ? Math.abs(p.cuentas.reduce((s, c) => s + (D.saldos.get(c) || 0), 0)) : null;
// Dispuesto de una línea con lo de sus sublímites vigentes (multiproducto); null si ninguno tiene cuenta contable
const dispuestoTot = (D, p) => { const v = [p, ...D.prod.filter(h => h.padre_id === p.id && h.estado === "vigente")].map(q => dispuesto(D, q)).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
// Préstamos de Financiación de una entidad: su nombre o alguno de sus alias aparece en la entidad o el nombre de la operación
function prestamosDe(D, e){
  const cl = [e.nombre, ...(e.alias || [])].map(nrm).filter(x => x.length >= 3);
  return D.prest.filter(o => { const t = nrm((o.entidad || "") + " " + (o.nombre || "")); return cl.some(c => t.includes(c)); });
}
const pool = D => D.ent.filter(e => e.estado === "pool");
const prodVig = (D, entId) => D.prod.filter(p => p.entidad_id === entId && p.estado === "vigente");
const tareasPend = D => D.tar.filter(t => !t.hecha);

// ---------- Teléfono, WhatsApp, dictado ----------
// Móvil español (empieza por 6 o 7) con o sin prefijo: WhatsApp necesita el número internacional sin «+»
function numIntl(t){
  let d = String(t || "").replace(/\D/g, ""); if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 9) return /^[67]/.test(d) ? "34" + d : null;
  if (d.length === 11 && d.startsWith("34")) return /^34[67]/.test(d) ? d : null;
  return d.length >= 10 ? d : null;
}
const telHref = t => "tel:" + String(t || "").replace(/[^\d+]/g, "");
const nombrePila = n => String(n || "").trim().split(/\s+/)[0] || "";
// Abre el canal y apunta la conversación en Seguimiento; después se completa el resumen (o se descarta)
async function contactar(D, c, canal){
  const e = entDe(D, c.entidad_id);
  if (canal === "whatsapp"){ const n = numIntl(c.movil); if (!n) return toast("Este contacto no tiene un móvil válido"); window.open(`https://wa.me/${n}?text=${encodeURIComponent("Hola " + nombrePila(c.nombre) + ", ")}`, "_blank", "noopener"); }
  else if (canal === "llamada"){ const t = c.movil || c.telefono; if (!t) return toast("Este contacto no tiene teléfono"); location.href = telHref(t); }
  else if (canal === "email"){ if (!c.email) return toast("Este contacto no tiene correo"); location.href = "mailto:" + c.email; }
  if (!puedeEd()) return;
  const r = await ts().from("bco_seguimiento").insert({ entidad_id:c.entidad_id, contacto_id:c.id, canal, fecha:hoyK(), asunto:CANALES[canal] + " a " + c.nombre, usuario:ctx.me && ctx.me.nombre }).select("*").single();
  if (r.error){ console.error(r.error); toast("No se ha podido apuntar en Seguimiento"); return; }
  D.seg.unshift(r.data); render();
  setTimeout(() => dlgSeguimiento(r.data, { nuevoAuto:true, entidad:e }), 300);
}
// Dictado por voz (reconocimiento del navegador, en español): el texto se añade al campo
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function botonDictar(ta){
  if (!SR) return null;
  const b = el("button","btn small bco-mic","🎤 Dictar"); b.type = "button"; b.title = "Habla y el texto se escribe en el campo. Pulsa otra vez para parar.";
  let rec = null;
  b.addEventListener("click", () => {
    if (rec){ rec.stop(); return; }
    rec = new SR(); rec.lang = "es-ES"; rec.continuous = true; rec.interimResults = true;
    const base = ta.value ? ta.value.replace(/\s*$/, " ") : ""; let fin = "";
    rec.onresult = ev => { let tmp = ""; for (let i = ev.resultIndex; i < ev.results.length; i++){ const t = ev.results[i][0].transcript; if (ev.results[i].isFinal) fin += t.trim() + ". "; else tmp += t; }
      ta.value = (base + fin + tmp).replace(/\s+\./g, ".").replace(/\.\s*\./g, "."); };
    rec.onerror = ev => { if (ev.error === "not-allowed") toast("El navegador no deja usar el micrófono: dale permiso"); };
    rec.onend = () => { rec = null; b.classList.remove("on"); b.textContent = "🎤 Dictar"; ta.value = ta.value.trim(); };
    rec.start(); b.classList.add("on"); b.textContent = "⏹ Parar";
  });
  return b;
}

// ---------- Pantalla ----------
export function renderBancos(app, ruta){
  document.title = "CRM Financiero";
  const entId = ruta.startsWith(RUTA + "/") ? +ruta.slice(RUTA.length + 1) : null;
  cabecera(app, "CRM Financiero", "Relación con los bancos: posición del pool y vencimientos, ficha de cada entidad, seguimiento de las conversaciones, calendario y oportunidades con entidades nuevas.", { txt:"Finanzas › Tesorería" }, MOD);
  const box = el("div","pad bco"); box.style.paddingBottom = "32px"; app.append(box);
  if (!B.datos){ if (!B.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  if (B.datos.error){ box.append(el("div","card empty","No se han podido cargar los datos.")); return; }
  const D = B.datos;
  const hdr = app.querySelector("header.top"), acc = el("div","pto-hacc");
  if (puedeEd()){ const nc = el("button","btn primary","Nueva conversación"); nc.addEventListener("click", () => dlgSeguimiento(null, { entidad:entId ? entDe(D, entId) : null })); acc.append(nc);
    const nt = el("button","btn","Nueva tarea"); nt.addEventListener("click", () => dlgTarea(null, { entidad_id:entId })); acc.append(nt); }
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, "CRM Financiero")); acc.append(ex);
  if (puedeEd()){ const aj = el("button","btn","⚙ Ajustes"); aj.title = "Correo de los avisos"; aj.addEventListener("click", () => dlgAjustes(D)); acc.append(aj); }
  if (hdr) hdr.append(acc); else box.append(acc);
  if (entId){ const e = D.ent.find(x => x.id === entId); if (!e){ box.append(el("div","card empty","Esta entidad no existe.")); return; } return ficha(box, D, e); }
  const tabs = el("nav","tabs");
  const nPend = tareasPend(D).filter(t => t.fecha <= hoyK()).length;
  for (const [k, t] of [["panel","Panel"],["ent","Entidades"],["seg","Seguimiento"],["cal","Calendario" + (nPend ? ` (${nPend})` : "")],["opo","Oportunidades"]]){
    const a = el("a",null,t); a.href = "#" + RUTA; if (B.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", ev => { ev.preventDefault(); B.tab = k; render(); }); tabs.append(a); }
  box.append(tabs);
  if (B.tab === "ent") tabEntidades(box, D); else if (B.tab === "seg") tabSeguimiento(box, D); else if (B.tab === "cal") tabCalendario(box, D); else if (B.tab === "opo") tabOportunidades(box, D); else tabPanel(box, D);
}

// ---------- Panel ----------
function tabPanel(box, D){
  const P = pool(D), prods = D.prod.filter(p => p.estado === "vigente" && !p.padre_id && P.some(e => e.id === p.entidad_id) && !["Préstamo","Leasing"].includes(p.tipo));
  const lim = prods.reduce((s, p) => s + (p.limite || 0), 0);
  const conD = prods.filter(p => dispuestoTot(D, p) != null), disp = conD.reduce((s, p) => s + dispuestoTot(D, p), 0);
  const v90 = prods.filter(p => p.vencimiento && dias(p.vencimiento) <= 90), lim90 = v90.reduce((s, p) => s + (p.limite || 0), 0);
  const tp = tareasPend(D), atr = tp.filter(t => t.fecha < hoyK()).length, hoyN = tp.filter(t => t.fecha === hoyK()).length;
  const prestP = D.prest.filter(o => P.some(e => prestamosDe(D, e).includes(o))).reduce((s, o) => s + (o.pendiente || 0), 0);
  const ks = el("div","kpis");
  const kpi = (t, v, sub, cls, fn) => { const k = el("div","kpi" + (cls ? " " + cls : "") + (fn ? " kclick" : "")); k.append(el("small",null,t), el("b",null,v)); if (sub) k.append(el("span","delta",sub)); if (fn) k.addEventListener("click", fn); ks.append(k); };
  kpi("Límite de circulante del pool", eur(lim) + " €", `${P.length} entidades · ${prods.length} líneas`);
  kpi("Dispuesto (según Cierres)", conD.length ? eur(disp) + " €" : "—", conD.length ? `${pctf(disp / conD.reduce((s, p) => s + (p.limite || 0), 0) * 100)} de ${conD.length} línea${conD.length === 1 ? "" : "s"} con cuenta contable` + (D.cierre ? ` · cierre ${MESES[D.cierre.hasta - 1].slice(0,3)} ${D.cierre.anio}` : "") : "Pon las cuentas contables en cada producto");
  kpi("Vence en los próximos 90 días", eur(lim90) + " €", `${v90.length} línea${v90.length === 1 ? "" : "s"}`, v90.length ? "warn" : null);
  kpi("Préstamos y leasing pendientes", D.prest.length ? eur(prestP) + " €" : "—", "Capital pendiente a hoy según Financiación");
  kpi("Tareas para hoy o atrasadas", String(atr + hoyN), atr ? `${atr} atrasada${atr === 1 ? "" : "s"}` : "Al día", atr ? "bad" : null, () => { B.tab = "cal"; render(); });
  box.append(ks);

  // Pool por producto y entidad (como el cuadro del pool bancario)
  box.append(el("h3","bco-h","Pool bancario"));
  if (!P.length) box.append(el("div","card empty","No hay entidades en el pool."));
  else {
    const tipos = TIPOS.filter(t => prods.some(p => p.tipo === t));
    const w = el("div","tblwrap bco-ajust"), t = el("table","tbl bco-pool"); w.append(t); box.append(w);
    const hr = el("tr"); hr.append(el("th",null,"Producto")); for (const e of P){ const th = el("th","n"); const a = el("a",null,e.nombre); a.href = `#${RUTA}/${e.id}`; th.append(a); hr.append(th); } hr.append(el("th","n","Total")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb); const totE = new Map();
    for (const tp2 of tipos){
      const tr = el("tr"); tr.append(el("td",null,tp2)); let tot = 0;
      for (const e of P){ const L = prods.filter(p => p.entidad_id === e.id && p.tipo === tp2), s = L.reduce((x, p) => x + (p.limite || 0), 0); tot += s; totE.set(e.id, (totE.get(e.id) || 0) + s);
        const td = el("td","n"); if (L.length){ td.append(el("div",null,eur(s))); for (const p of L) if (p.vencimiento){ const sm = el("small","bco-vto " + semaforo(p.vencimiento), fecC(p.vencimiento)); sm.title = `Vence el ${fec(p.vencimiento)} (${dias(p.vencimiento)} días)`; td.append(sm); } } tr.append(td); }
      tr.append(el("td","n",eur(tot))); tb.append(tr);
      // Multiproducto: se despliega en sus sublíneas (con su límite calculado)
      if (tp2 === "Multiproducto"){
        const mps = prods.filter(p => p.tipo === "Multiproducto"), subs = D.prod.filter(h => h.estado === "vigente" && mps.some(m => m.id === h.padre_id));
        if (subs.length){
          const ab = B.multiAb !== false, td0 = tr.firstChild; td0.textContent = ""; td0.append(el("span","chev bco-chev", ab ? "▾" : "▸"), " Multiproducto"); td0.style.cursor = "pointer"; td0.title = ab ? "Agrupar las sublíneas" : "Ver las sublíneas";
          td0.addEventListener("click", () => { B.multiAb = !ab; render(); });
          if (ab){ const LE = limEfectivo(D.prod, q => dispuesto(D, q)), nombres = [...new Set(subs.sort((x, y) => x.orden - y.orden).map(h => h.nombre || h.tipo))];
            for (const nm of nombres){ const r2 = el("tr","bco-subp"); r2.append(el("td",null,nm)); let st = 0;
              for (const e of P){ const H = subs.filter(h => h.entidad_id === e.id && (h.nombre || h.tipo) === nm), v = H.reduce((x, h) => x + (LE.get(h.id) || 0), 0); st += v;
                const td = el("td","n"); if (H.length){ td.append(el("div",null,eur(v))); const md = H.find(h => h.limite_modo && h.limite_modo !== "fijo"); if (md) td.title = md.limite_modo === "dispuesto" ? "Límite = lo dispuesto" : "Límite = resto del multiproducto"; } r2.append(td); }
              r2.append(el("td","n",eur(st))); tb.append(r2); }
            const resto = P.map(e => { const m = mps.filter(x => x.entidad_id === e.id), sl = subs.filter(h => m.some(x => x.id === h.padre_id)); return m.length && sl.length ? m.reduce((x, y) => x + (y.limite || 0), 0) - sl.reduce((x, h) => x + (LE.get(h.id) || 0), 0) : 0; });
            if (resto.some(v => Math.abs(v) >= 1)){ const r3 = el("tr","bco-subp"); r3.append(el("td",null,"Sin repartir")); for (const v of resto) r3.append(el("td","n", Math.abs(v) >= 1 ? eur(v) : "")); r3.append(el("td","n",eur(resto.reduce((x, y) => x + y, 0)))); tb.append(r3); } }
        }
      }
    }
    const tt = el("tr","wk"); tt.append(el("td",null,"Total")); let g = 0; for (const e of P){ const s = totE.get(e.id) || 0; g += s; tt.append(el("td","n",eur(s))); } tt.append(el("td","n",eur(g))); tb.append(tt);
    const pe = el("tr"); pe.append(el("td",null,"Peso en el pool")); for (const e of P) pe.append(el("td","n", g ? pctf((totE.get(e.id) || 0) / g * 100) : "")); pe.append(el("td","n", g ? "100,0 %" : "")); tb.append(pe);
    if (D.prest.length){ const pr = el("tr","bco-sep"); pr.append(el("td",null,"Préstamos y leasing (pendiente)")); let sp = 0; for (const e of P){ const s = prestamosDe(D, e).reduce((x, o) => x + (o.pendiente || 0), 0); sp += s; pr.append(el("td","n", s ? eur(s) : "")); } pr.append(el("td","n",eur(sp))); tb.append(pr); }
  }

  // Próximos vencimientos (180 días) y tareas
  const fila = el("div","bco-dos"); box.append(fila);
  const c1 = el("div"); fila.append(c1); c1.append(el("h3","bco-h","Vencimientos de los próximos 180 días"));
  const ven = D.prod.filter(p => p.estado === "vigente" && !p.padre_id && p.vencimiento && dias(p.vencimiento) <= 180).sort((a, b) => a.vencimiento < b.vencimiento ? -1 : 1);
  if (!ven.length) c1.append(el("div","card empty","Ningún producto vence en los próximos 180 días."));
  else { const w = el("div","tblwrap bco-ajust"), t = el("table","tbl"); w.append(t); c1.append(w);
    const hr = el("tr"); for (const [h, n] of [["Entidad",0],["Producto",0],["Límite",1],["Vence",0],["Días",1]]) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    for (const p of ven){ const tr = el("tr"); const e = entDe(D, p.entidad_id), a = el("a",null,e.nombre); a.href = `#${RUTA}/${e.id}`; const td = el("td"); td.append(a);
      const tv = el("td"); tv.append(el("span","tag " + semaforo(p.vencimiento), fec(p.vencimiento)));
      tr.append(td, el("td",null, p.nombre || p.tipo), el("td","n",eur(p.limite)), tv, el("td","n",String(dias(p.vencimiento)))); tb.append(tr); } }
  const c2 = el("div"); fila.append(c2); c2.append(el("h3","bco-h","Tareas pendientes (próximos 14 días)"));
  listaTareas(c2, D, tp.filter(t => t.fecha <= sumaDias(hoyK(), 14)), true);
}

// Lista de tareas con casilla para darlas por hechas
function listaTareas(box, D, L, conEntidad){
  if (!L.length){ box.append(el("div","card empty","No hay tareas.")); return; }
  const ul = el("ul","bco-tareas");
  for (const t of L.sort((a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id)){
    const li = el("li", t.hecha ? "hecha" : t.fecha < hoyK() ? "atr" : t.fecha === hoyK() ? "hoy" : "");
    const cb = el("input"); cb.type = "checkbox"; cb.checked = t.hecha; cb.disabled = !puedeEd(); cb.title = t.hecha ? "Marcar como pendiente" : "Marcar como hecha";
    cb.addEventListener("change", async () => { const r = await ts().from("bco_tareas").update({ hecha:cb.checked, hecha_en:cb.checked ? hoyK() : null }).eq("id", t.id).select("id");
      if (r.error || !r.data.length){ toast("No se ha podido guardar"); cb.checked = !cb.checked; return; } t.hecha = cb.checked; t.hecha_en = cb.checked ? hoyK() : null; render(); });
    const tx = el("button","bco-link", t.titulo); tx.type = "button"; tx.addEventListener("click", () => dlgTarea(t));
    const meta = el("small"); meta.append(el("span","bco-fecha", fec(t.fecha)));
    if (conEntidad && t.entidad_id){ const a = el("a",null,entDe(D, t.entidad_id).nombre); a.href = `#${RUTA}/${t.entidad_id}`; meta.append(" · ", a); }
    if (t.origen === "renovacion") meta.append(" · ", el("span","tag warn","renovación"));
    li.append(cb, el("div",null), meta); li.children[1].append(tx); ul.append(li);
  }
  box.append(ul);
}

// ---------- Entidades ----------
function tabEntidades(box, D){
  if (puedeEd()){ const b = el("button","btn","Nueva entidad"); b.style.margin = "12px 0"; b.addEventListener("click", () => dlgEntidad(null)); box.append(b); }
  for (const est of ["pool","oportunidad","descartada"]){
    const L = D.ent.filter(e => e.estado === est); if (!L.length) continue;
    box.append(el("h3","bco-h", est === "pool" ? "Pool bancario" : est === "oportunidad" ? "Entidades en negociación" : "Descartadas"));
    const g = el("div","bco-cards"); box.append(g);
    for (const e of L){
      const c = el("a","card bco-ent"); c.href = `#${RUTA}/${e.id}`;
      const pr = prodVig(D, e.id).filter(p => !p.padre_id), lim = pr.filter(p => !["Préstamo","Leasing"].includes(p.tipo)).reduce((s, p) => s + (p.limite || 0), 0);
      const prox = pr.filter(p => p.vencimiento).sort((a, b) => a.vencimiento < b.vencimiento ? -1 : 1)[0];
      const cp = D.con.find(x => x.entidad_id === e.id && x.activo) || null, ult = D.seg.find(s => s.entidad_id === e.id), tar = tareasPend(D).filter(t => t.entidad_id === e.id).sort((a, b) => a.fecha < b.fecha ? -1 : 1)[0];
      const h = el("div","bco-ent-cab"); h.append(el("strong",null,e.nombre)); if (est !== "pool") h.append(el("span","tag neutral",ESTADOS[est])); c.append(h);
      if (lim) c.append(el("p",null,`Límite ${eur(lim)} € · ${pr.length} producto${pr.length === 1 ? "" : "s"}`));
      if (prox){ const p = el("p"); p.append("Próximo vencimiento: ", el("span","tag " + semaforo(prox.vencimiento), fec(prox.vencimiento))); c.append(p); }
      if (cp) c.append(el("p","bco-mut", cp.nombre + (cp.movil ? " · " + cp.movil : "")));
      c.append(el("p","bco-mut", ult ? `Última conversación: ${fec(ult.fecha)} (${CANALES[ult.canal]})` : "Sin conversaciones"));
      if (tar){ const p = el("p", tar.fecha < hoyK() ? "bco-atr" : "bco-mut", `Próxima tarea: ${fec(tar.fecha)} · ${tar.titulo}`); c.append(p); }
      g.append(c);
    }
  }
}

// ---------- Ficha de una entidad ----------
function ficha(box, D, e){
  const top = el("div","bco-ftop"); const v = el("a","back","‹ Todas las entidades"); v.href = "#" + RUTA; v.addEventListener("click", () => { B.tab = "ent"; });
  top.append(v); box.append(top);
  const h = el("div","bco-fcab"); h.append(el("h2",null,e.nombre), el("span","tag " + (e.estado === "pool" ? "ok" : e.estado === "oportunidad" ? "warn" : "neutral"), ESTADOS[e.estado]));
  if (puedeEd()){ const b = el("button","btn small","Editar datos"); b.addEventListener("click", () => dlgEntidad(e)); h.append(b); }
  box.append(h);
  const dat = [e.oficina && "Oficina: " + e.oficina, e.direccion && "Dirección: " + e.direccion, e.telefono && "Teléfono: " + e.telefono, e.swift && "SWIFT: " + e.swift].filter(Boolean);
  if (dat.length) box.append(el("p","bco-mut", dat.join(" · ")));
  if (e.notas) box.append(el("p","bco-nota", e.notas));

  // Contactos
  seccion(box, "Contactos", puedeEd() && (() => dlgContacto(null, e)), "Nuevo contacto");
  const CO = D.con.filter(c => c.entidad_id === e.id);
  if (!CO.length) box.append(el("div","card empty","Sin contactos."));
  else { const w = el("div","tblwrap bco-ajust"), t = el("table","tbl bco-con"); w.append(t); box.append(w);
    const hr = el("tr"); for (const x of ["Nombre","Rol","Móvil","Teléfono","Email","Revisado","Contactar"]) hr.append(el("th",null,x)); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    for (const c of CO){ const tr = el("tr", c.activo ? "" : "bco-inact");
      const tn = el("td"); const bn = el("button","bco-link", c.nombre + (c.principal ? " ★" : "")); bn.type = "button"; bn.disabled = !puedeEd(); bn.addEventListener("click", () => dlgContacto(c, e)); tn.append(bn);
      const tr2 = el("td"); tr2.append(c.revisado_en ? el("span","tag ok",fec(c.revisado_en)) : el("span","tag warn","pendiente"));
      const tc = el("td"), tcw = el("div","bco-acc"); tc.append(tcw);
      if (numIntl(c.movil)){ const b = el("button","btn small bco-wa","WhatsApp"); b.type = "button"; b.addEventListener("click", () => contactar(D, c, "whatsapp")); tcw.append(b); }
      if (c.movil || c.telefono){ const b = el("button","btn small","Llamar"); b.type = "button"; b.addEventListener("click", () => contactar(D, c, "llamada")); tcw.append(b); }
      if (c.email){ const b = el("button","btn small","Email"); b.type = "button"; b.addEventListener("click", () => contactar(D, c, "email")); tcw.append(b); }
      const cel = (v, l) => { const x = el("td",null,v || ""); x.dataset.l = l; if (!v) x.classList.add("vacio"); return x; }; tr2.dataset.l = "Revisado";
      tr.append(tn, cel(c.rol, "Rol"), cel(c.movil, "Móvil"), cel(c.telefono, "Teléfono"), cel(c.email, "Email"), tr2, tc); tb.append(tr); } }

  // Cuentas
  seccion(box, "Cuentas", puedeEd() && (() => dlgCuenta(null, e)), "Nueva cuenta");
  const CU = D.cta.filter(c => c.entidad_id === e.id);
  if (!CU.length) box.append(el("div","card empty","Sin cuentas."));
  else { const w = el("div","tblwrap bco-ajust"), t = el("table","tbl"); w.append(t); box.append(w);
    const hr = el("tr"); for (const x of ["IBAN","Uso","Cuenta contable","Notas"]) hr.append(el("th",null,x)); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    for (const c of CU){ const tr = el("tr", c.activa ? "" : "bco-inact"); const ti = el("td","bco-iban"); const b = el("button","bco-link", c.iban + (c.activa ? "" : " (cerrada)")); b.type = "button"; b.disabled = !puedeEd(); b.addEventListener("click", () => dlgCuenta(c, e)); ti.append(b);
      tr.append(ti, el("td",null,c.uso || ""), el("td",null,c.cuenta_contable || ""), el("td","bco-mut",c.notas || "")); tb.append(tr); } }

  // Productos (con sublímites desplegables)
  seccion(box, "Productos y vencimientos", puedeEd() && (() => dlgProducto(null, e)), "Nuevo producto");
  const PR = D.prod.filter(p => p.entidad_id === e.id), raiz = PR.filter(p => !p.padre_id || !PR.some(x => x.id === p.padre_id));
  if (!PR.length) box.append(el("div","card empty","Sin productos."));
  else {
    if (PR.some(p => p.padre_id)){ const bb = el("div","bco-agr"); const d1 = el("button","btn small","Desplegar todo"), d2 = el("button","btn small","Agrupar todo"); d1.type = d2.type = "button";
      d1.addEventListener("click", () => { for (const p of raiz) B.abP.add(p.id); render(); }); d2.addEventListener("click", () => { for (const p of raiz) B.abP.delete(p.id); render(); }); bb.append(d1, d2); box.append(bb); }
    const w = el("div","tblwrap bco-ajust"), t = el("table","tbl bco-prod"); w.append(t); box.append(w);
    const hr = el("tr"); for (const [x, n] of [["Producto",0],["Límite",1],["Dispuesto",1],["% disp.",1],["Vence",0],["Condiciones",0],["Garantías",0]]) hr.append(el("th", n ? "n" : null, x)); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    const LE = limEfectivo(PR, q => dispuesto(D, q));
    const filaP = (p, nivel2) => { const hijos = PR.filter(x => x.padre_id === p.id), ab = B.abP.has(p.id);
      const tr = el("tr", (p.estado === "cancelado" ? "bco-inact " : "") + (nivel2 ? "bco-sub" : ""));
      const tn = el("td"); if (hijos.length){ const ch = el("span","chev", ab ? "▾" : "▸"); ch.style.cursor = "pointer"; ch.addEventListener("click", () => { ab ? B.abP.delete(p.id) : B.abP.add(p.id); render(); }); tn.append(ch); }
      const bn = el("button","bco-link", (p.nombre || p.tipo) + (p.nombre && p.nombre !== p.tipo ? ` (${p.tipo})` : "") + (p.moneda && p.moneda !== "EUR" ? " · " + p.moneda : "") + (p.estado === "cancelado" ? " · cancelado" : "")); bn.type = "button"; bn.disabled = !puedeEd(); bn.addEventListener("click", () => dlgProducto(p, e)); tn.append(bn); if (p.notas) tn.append(el("small","bco-pnota",p.notas));
      const lim = p.estado === "vigente" && LE.has(p.id) ? LE.get(p.id) : p.limite;
      const di = dispuestoTot(D, p), tdD = el("td","n", di == null ? "" : eur(di)), tdP = el("td","n", di != null && lim ? pctf(di / lim * 100) : "");
      if (di != null && lim && di > lim + 0.5){ tdD.classList.add("bco-exc"); tdP.classList.add("bco-exc"); tdD.title = `Supera el límite en ${eur(di - lim)} €`; }
      const tv = el("td"); if (p.vencimiento) tv.append(el("span","tag " + (p.estado === "vigente" ? semaforo(p.vencimiento) : "neutral"), fec(p.vencimiento)));
      else { const pa = PR.find(x => x.id === p.padre_id); if (pa && pa.vencimiento){ const tg = el("span","tag " + (p.estado === "vigente" ? semaforo(pa.vencimiento) : "neutral") + " bco-her", fec(pa.vencimiento)); tg.title = "Vence con el multiproducto"; tv.append(tg); } }
      if (p.renovacion_tacita) tv.append(el("small","bco-mut"," tácita"));
      const cond = [p.referencia && p.diferencial != null ? `${p.referencia} + ${String(p.diferencial).replace(".", ",")} %` : p.referencia || (p.diferencial != null ? `${String(p.diferencial).replace(".", ",")} %` : ""), p.comision_apertura != null ? `apertura ${String(p.comision_apertura).replace(".", ",")} %` : "", p.otras_comisiones || ""].filter(Boolean).join(" · ");
      const tdL = el("td","n", eur(lim)); if (p.limite_modo === "dispuesto" || p.limite_modo === "resto"){ tdL.append(el("small","bco-modo", p.limite_modo === "dispuesto" ? " = dispuesto" : " = resto")); tdL.title = p.limite_modo === "dispuesto" ? "El límite es lo que tenga dispuesto" : "El límite es el del multiproducto menos los demás sublímites"; }
      tr.append(tn, tdL, tdD, tdP, tv, el("td","bco-mut",cond), el("td","bco-mut",p.garantias || "")); tb.append(tr);
      if (ab) for (const hj of hijos) filaP(hj, true); };
    for (const p of raiz) filaP(p, false);
    if (!D.cierre) box.append(el("p","hint","Dispuesto: no hay cierres cargados (o no tienes acceso a Cierres)."));
    else box.append(el("p","hint",`Dispuesto: saldo de las cuentas contables del producto en el cierre ${D.cierre.anio} hasta ${MESES[D.cierre.hasta - 1]}, en valor absoluto. El del multiproducto es la suma de sus sublímites. En rojo si supera el límite.`));
  }

  // Préstamos de Financiación
  const PS = prestamosDe(D, e);
  if (PS.length){ box.append(el("h3","bco-h","Préstamos y leasing (de Financiación)"));
    const w = el("div","tblwrap bco-ajust"), t = el("table","tbl"); w.append(t); box.append(w);
    const hr = el("tr"); for (const [x, n] of [["Operación",0],["Clase",0],["Pendiente a hoy",1],["Último vencimiento",0]]) hr.append(el("th", n ? "n" : null, x)); t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    for (const o of PS){ const tr = el("tr"); const a = el("a",null,o.nombre); a.href = "#financiacion"; const td = el("td"); td.append(a); tr.append(td, el("td",null,o.clase === "leasing" ? "Leasing" : "Préstamo"), el("td","n",eur(o.pendiente)), el("td",null,fec(o.vence))); tb.append(tr); }
    box.append(el("p","hint","Se asocian por el nombre de la entidad o sus alias (Editar datos)."));
  }

  // Oportunidades de esta entidad
  const OP = D.opo.filter(o => o.entidad_id === e.id);
  seccion(box, "Oportunidades", puedeEd() && (() => dlgOportunidad(null, { entidad_id:e.id })), "Nueva oportunidad");
  if (!OP.length) box.append(el("div","card empty","Sin oportunidades."));
  else { const ul = el("ul","bco-tareas"); for (const o of OP){ const li = el("li"); const b = el("button","bco-link", `${o.producto || "Oportunidad"}${o.importe ? " · " + eur(+o.importe) + " €" : ""}`); b.type = "button"; b.addEventListener("click", () => dlgOportunidad(o)); li.append(el("span","tag " + (o.fase === "firmada" ? "ok" : o.fase === "descartada" ? "neutral" : "warn"), FASES.find(f => f[0] === o.fase)[1]), b); if (o.siguiente_paso) li.append(el("small",null,o.siguiente_paso)); ul.append(li); } box.append(ul); }

  // Tareas y seguimiento
  const dos = el("div","bco-dos"); box.append(dos);
  const c1 = el("div"); dos.append(c1); seccion(c1, "Tareas", puedeEd() && (() => dlgTarea(null, { entidad_id:e.id })), "Nueva tarea");
  const TE = D.tar.filter(t => t.entidad_id === e.id), pend = TE.filter(t => !t.hecha), hechas = TE.filter(t => t.hecha);
  listaTareas(c1, D, pend, false);
  if (hechas.length){ const b = el("button","btn small", B.verHechas ? "Ocultar hechas" : `Ver hechas (${hechas.length})`); b.style.marginTop = "6px"; b.addEventListener("click", () => { B.verHechas = !B.verHechas; render(); }); c1.append(b); if (B.verHechas) listaTareas(c1, D, hechas, false); }
  const c2 = el("div"); dos.append(c2); seccion(c2, "Conversaciones", puedeEd() && (() => dlgSeguimiento(null, { entidad:e })), "Nueva conversación");
  timeline(c2, D, D.seg.filter(s => s.entidad_id === e.id), false);
}
function seccion(box, titulo, fn, txt){
  const h = el("div","bco-sec"); h.append(el("h3","bco-h",titulo));
  if (fn){ const b = el("button","btn small",txt); b.type = "button"; b.addEventListener("click", fn); h.append(b); }
  box.append(h);
}
// Conversaciones en orden cronológico inverso
function timeline(box, D, L, conEntidad){
  if (!L.length){ box.append(el("div","card empty","Sin conversaciones.")); return; }
  const ul = el("ul","bco-tl");
  for (const s of L){
    const li = el("li","bco-c-" + s.canal), c = D.con.find(x => x.id === s.contacto_id);
    const cab = el("div","bco-tl-cab"); cab.append(el("span","tag neutral",CANALES[s.canal]), el("strong",null,fec(s.fecha)));
    if (conEntidad){ const a = el("a",null,entDe(D, s.entidad_id).nombre); a.href = `#${RUTA}/${s.entidad_id}`; cab.append(a); }
    if (c) cab.append(el("span","bco-mut",c.nombre));
    if (puedeEd()){ const b = el("button","btn small","Editar"); b.type = "button"; b.addEventListener("click", () => dlgSeguimiento(s)); cab.append(b); }
    li.append(cab);
    if (s.asunto) li.append(el("p","bco-asunto",s.asunto));
    if (s.resumen) li.append(el("p",null,s.resumen)); else li.append(el("p","bco-atr","Sin resumen"));
    if (s.acuerdos){ const p = el("p"); p.append(el("b",null,"Acuerdos: "), s.acuerdos); li.append(p); }
    ul.append(li);
  }
  box.append(ul);
}

// ---------- Seguimiento ----------
function tabSeguimiento(box, D){
  const f = el("div","bco-filtros");
  const se = el("select"); se.append(new Option("Todas las entidades","")); for (const e of D.ent) se.append(new Option(e.nombre, String(e.id))); se.value = B.segEnt; se.addEventListener("change", () => { B.segEnt = se.value; render(); });
  const sc = el("select"); sc.append(new Option("Todos los canales","")); for (const [k, t] of Object.entries(CANALES)) sc.append(new Option(t, k)); sc.value = B.segCanal; sc.addEventListener("change", () => { B.segCanal = sc.value; render(); });
  const q = el("input"); q.type = "search"; q.placeholder = "Buscar en las conversaciones"; q.value = B.segQ; q.dataset.k = "bco-segq"; q.addEventListener("input", () => { B.segQ = q.value; render(); });
  f.append(se, sc, q); box.append(f);
  const qq = nrm(B.segQ);
  const L = D.seg.filter(s => (!B.segEnt || s.entidad_id === +B.segEnt) && (!B.segCanal || s.canal === B.segCanal) && (!qq || nrm([s.asunto, s.resumen, s.acuerdos, entDe(D, s.entidad_id).nombre].join(" ")).includes(qq)));
  box.append(el("p","hint",`${L.length} conversación${L.length === 1 ? "" : "es"}`));
  timeline(box, D, L, true);
}

// ---------- Calendario ----------
function eventos(D){
  const ev = [];
  if (B.capas.venc){ for (const p of D.prod) if (p.estado === "vigente" && !p.padre_id && p.vencimiento) ev.push({ k:p.vencimiento, tipo:"venc", txt:`Vence ${p.nombre || p.tipo} · ${entDe(D, p.entidad_id).nombre}`, cls:"bco-ev-venc " + semaforo(p.vencimiento), ir:() => { location.hash = `#${RUTA}/${p.entidad_id}`; } });
    for (const e of pool(D)) for (const o of prestamosDe(D, e)) if (o.vence) ev.push({ k:o.vence, tipo:"venc", txt:`Último vencimiento ${o.nombre}`, cls:"bco-ev-venc ok", ir:() => { location.hash = "#financiacion"; } }); }
  if (B.capas.tarea) for (const t of D.tar) ev.push({ k:t.fecha, tipo:"tarea", txt:t.titulo + (t.entidad_id ? " · " + entDe(D, t.entidad_id).nombre : ""), cls:"bco-ev-tarea" + (t.hecha ? " hecha" : t.fecha < hoyK() ? " atr" : ""), ir:() => dlgTarea(t) });
  if (B.capas.seg) for (const s of D.seg) ev.push({ k:s.fecha, tipo:"seg", txt:`${CANALES[s.canal]} · ${entDe(D, s.entidad_id).nombre}`, cls:"bco-ev-seg", ir:() => dlgSeguimiento(s) });
  return ev;
}
function tabCalendario(box, D){
  if (!B.cal){ const d = new Date(); B.cal = { y:d.getFullYear(), m:d.getMonth() }; }
  const { y, m } = B.cal;
  const bar = el("div","bco-calbar");
  const ant = el("button","btn small","‹"), sig = el("button","btn small","›"), hoyB = el("button","btn small","Hoy");
  ant.addEventListener("click", () => { B.cal = m ? { y, m:m - 1 } : { y:y - 1, m:11 }; render(); });
  sig.addEventListener("click", () => { B.cal = m === 11 ? { y:y + 1, m:0 } : { y, m:m + 1 }; render(); });
  hoyB.addEventListener("click", () => { B.cal = null; render(); });
  bar.append(ant, el("strong",null,`${MESES[m][0].toUpperCase() + MESES[m].slice(1)} ${y}`), sig, hoyB);
  for (const [k, t] of [["venc","Vencimientos"],["tarea","Tareas"],["seg","Conversaciones"]]){ const l = el("label","chk bco-capa bco-capa-" + k), c = el("input"); c.type = "checkbox"; c.checked = B.capas[k]; c.addEventListener("change", () => { B.capas[k] = c.checked; render(); }); l.append(c, " " + t); bar.append(l); }
  const ics = el("button","btn small","Descargar al calendario (.ics)"); ics.title = "Tareas pendientes y vencimientos futuros, para Outlook o Google Calendar"; ics.addEventListener("click", () => descargarIcs(D)); bar.append(ics);
  box.append(bar);
  const ev = eventos(D), porDia = new Map(); for (const x of ev){ if (!porDia.has(x.k)) porDia.set(x.k, []); porDia.get(x.k).push(x); }
  const g = el("div","bco-cal"); for (const d of ["lun","mar","mié","jue","vie","sáb","dom"]) g.append(el("div","bco-cal-dh",d));
  const prim = new Date(y, m, 1), off = (prim.getDay() + 6) % 7, nd = new Date(y, m + 1, 0).getDate();
  for (let i = 0; i < off; i++) g.append(el("div","bco-cal-d vacio"));
  for (let d = 1; d <= nd; d++){
    const k = kLocal(new Date(y, m, d)), c = el("div","bco-cal-d" + (k === hoyK() ? " hoy" : "")); c.append(el("span","bco-cal-n",String(d)));
    for (const x of (porDia.get(k) || [])){ const b = el("button","bco-ev " + x.cls, x.txt); b.type = "button"; b.title = x.txt; b.addEventListener("click", x.ir); c.append(b); }
    g.append(c);
  }
  box.append(g);
  const pend = tareasPend(D);
  box.append(el("h3","bco-h",`Tareas pendientes (${pend.length})`));
  listaTareas(box, D, pend, true);
}
function descargarIcs(D){
  const esc = s => String(s || "").replace(/[\\;,]/g, m => "\\" + m).replace(/\n/g, "\\n");
  const L = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//B10//CRM Financiero//ES","CALSCALE:GREGORIAN"];
  const add = (uid, k, tit, desc) => { const d = k.replace(/-/g, ""), d2 = sumaDias(k, 1).replace(/-/g, ""); L.push("BEGIN:VEVENT", `UID:${uid}@app-b10`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0,15)}Z`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${d2}`, `SUMMARY:${esc(tit)}`, ...(desc ? [`DESCRIPTION:${esc(desc)}`] : []), "END:VEVENT"); };
  for (const t of tareasPend(D)) add("bco-t" + t.id, t.fecha, t.titulo + (t.entidad_id ? " (" + entDe(D, t.entidad_id).nombre + ")" : ""), t.notas);
  for (const p of D.prod) if (p.estado === "vigente" && !p.padre_id && p.vencimiento && p.vencimiento >= hoyK()) add("bco-p" + p.id + "-" + p.vencimiento, p.vencimiento, `Vence ${p.nombre || p.tipo} · ${entDe(D, p.entidad_id).nombre}`, p.limite ? `Límite ${eur(p.limite)} €` : "");
  L.push("END:VCALENDAR");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([L.join("\r\n")], { type:"text/calendar" })); a.download = `CRM_Financiero_${hoyK()}.ics`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast("Calendario descargado: ábrelo para añadirlo a Outlook");
}

// ---------- Oportunidades ----------
function tabOportunidades(box, D){
  if (puedeEd()){ const b = el("button","btn","Nueva oportunidad"); b.style.margin = "12px 0"; b.addEventListener("click", () => dlgOportunidad(null)); box.append(b); }
  const k = el("div","bco-kanban"); box.append(k);
  FASES.forEach(([f, t], i) => {
    const L = D.opo.filter(o => o.fase === f), col = el("div","bco-col bco-f-" + f);
    const tot = L.reduce((s, o) => s + (+o.importe || 0), 0);
    col.append(el("h4",null,`${t} (${L.length})`)); if (tot) col.append(el("small","bco-mut",eur(tot) + " €"));
    for (const o of L){
      const c = el("div","card bco-opo"), e = entDe(D, o.entidad_id);
      const a = el("a",null,e.nombre); a.href = `#${RUTA}/${o.entidad_id}`; c.append(a);
      const b = el("button","bco-link", (o.producto || "Sin producto") + (o.importe ? " · " + eur(+o.importe) + " €" : "")); b.type = "button"; b.addEventListener("click", () => dlgOportunidad(o)); c.append(b);
      if (o.siguiente_paso) c.append(el("p","bco-mut",o.siguiente_paso));
      const tar = tareasPend(D).filter(t => t.oportunidad_id === o.id).sort((x, y) => x.fecha < y.fecha ? -1 : 1)[0];
      if (tar) c.append(el("p", tar.fecha < hoyK() ? "bco-atr" : "bco-mut", "Tarea: " + fec(tar.fecha)));
      if (puedeEd()){ const mv = el("div","bco-mv");
        if (i > 0){ const l = el("button","btn small","‹"); l.title = "Fase anterior"; l.addEventListener("click", () => moverFase(D, o, FASES[i - 1][0])); mv.append(l); }
        if (i < FASES.length - 1){ const r = el("button","btn small","›"); r.title = "Fase siguiente"; r.addEventListener("click", () => moverFase(D, o, FASES[i + 1][0])); mv.append(r); }
        c.append(mv); }
      col.append(c);
    }
    k.append(col);
  });
}
async function moverFase(D, o, fase){
  const cerr = fase === "firmada" || fase === "descartada";
  const r = await ts().from("bco_oportunidades").update({ fase, cerrada_en:cerr ? hoyK() : null, actualizado_en:new Date().toISOString() }).eq("id", o.id).select("id");
  if (r.error || !r.data.length){ toast("No se ha podido mover"); return; }
  const e = entDe(D, o.entidad_id);
  if (fase === "firmada" && e.estado === "oportunidad" && confirm(`Oportunidad firmada. ¿Pasar ${e.nombre} al pool? Después podrás dar de alta sus productos en su ficha.`))
    await ts().from("bco_entidades").update({ estado:"pool", actualizado_en:new Date().toISOString() }).eq("id", e.id);
  recargar();
}

// ---------- Diálogos ----------
function dialogo(id, titulo, sub){
  let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog","bco-dlg"); dlg.id = id; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f); f.append(el("h2",null,titulo)); if (sub) f.append(el("p","sub",sub));
  dlg.addEventListener("close", () => setTimeout(() => dlg.remove(), 0));
  return { dlg, f };
}
const campo = (lab, node, hint) => { const x = el("div","f"); x.append(el("label",null,lab), node); if (hint) x.append(el("span","hint",hint)); return x; };
const inp = (v, type) => { const i = el("input"); if (type) i.type = type; i.value = v == null ? "" : v; return i; };
const area = (v, rows = 3) => { const t = el("textarea"); t.rows = rows; t.value = v || ""; return t; };
const sel = (opts, v) => { const s = el("select"); for (const [k, t] of opts) s.append(new Option(t, k)); s.value = v == null ? "" : String(v); return s; };
const chk = (txt, v) => { const l = el("label","chk"), c = el("input"); c.type = "checkbox"; c.checked = !!v; l.append(c, " " + txt); return { l, c }; };
const fila2 = (...n) => { const d = el("div","bco-f2"); d.append(...n); return d; };
function pie(f, dlg, onDel, txtOk = "Guardar", txtDel = "Eliminar"){
  const err = el("span","err"); f.append(err);
  const a = el("div","actions");
  if (onDel){ const d = el("button","btn danger",txtDel); d.type = "button"; d.addEventListener("click", onDel); a.append(d); }
  const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close());
  const ok = el("button","btn primary",txtOk); a.append(cn, ok); f.append(a);
  return err;
}
async function guardar(tabla, row, id, err){
  const r = id ? await ts().from(tabla).update(row).eq("id", id).select("*") : await ts().from(tabla).insert(row).select("*");
  if (r.error || !r.data.length){ console.error(r.error); err.textContent = r.error && /duplicate|unique/.test(r.error.message) ? "Ya existe un registro igual." : "No se ha podido guardar."; return null; }
  return r.data[0];
}
async function borrar(tabla, id, err, msg){
  if (!confirm(msg)) return false;
  const r = await ts().from(tabla).delete().eq("id", id).select("id");
  if (r.error || !r.data.length){ err.textContent = "No se ha podido eliminar."; return false; }
  return true;
}
const entOpts = D => [["","— Elige —"], ...D.ent.map(e => [String(e.id), e.nombre + (e.estado !== "pool" ? ` (${ESTADOS[e.estado].toLowerCase()})` : "")])];

function dlgEntidad(e){
  const o = e || { nombre:"", estado:"oportunidad", alias:[] };
  const { dlg, f } = dialogo("dlgBcoEnt", e ? "Datos de la entidad" : "Nueva entidad", e ? null : "Para una entidad nueva con la que vas a negociar, déjala como «Oportunidad». Pasa al pool cuando firméis.");
  const nom = inp(o.nombre), est = sel(Object.entries(ESTADOS), o.estado), ofi = inp(o.oficina), dir = inp(o.direccion), tel = inp(o.telefono), sw = inp(o.swift), al = inp((o.alias || []).join(", ")), no = area(o.notas, 2);
  f.append(campo("Nombre", nom), campo("Estado", est), campo("Oficina", ofi), campo("Dirección", dir), fila2(campo("Teléfono", tel), campo("SWIFT / BIC", sw)),
    campo("Otros nombres (alias)", al, "Separados por comas. Sirven para asociar los préstamos de Financiación (p. ej. «CRV», «Novo Banco»)."), campo("Notas", no));
  const err = pie(f, dlg, e && (async () => { if (await borrar("bco_entidades", e.id, err, `¿Eliminar ${e.nombre} con sus contactos, cuentas, productos, tareas y conversaciones? No se puede deshacer.`)){ dlg.close(); location.hash = "#" + RUTA; B.tab = "ent"; recargar(); } }));
  f.addEventListener("submit", async ev => { ev.preventDefault(); if (!nom.value.trim()){ err.textContent = "Pon el nombre."; return; }
    const row = { nombre:nom.value.trim(), estado:est.value, oficina:ofi.value.trim() || null, direccion:dir.value.trim() || null, telefono:tel.value.trim() || null, swift:sw.value.trim() || null,
      alias:al.value.split(",").map(x => x.trim()).filter(Boolean), notas:no.value.trim() || null, actualizado_en:new Date().toISOString(), ...(e ? {} : { orden:(B.datos.ent.length + 1) * 10 }) };
    const r = await guardar("bco_entidades", row, e && e.id, err); if (!r) return; dlg.close(); if (!e) location.hash = `#${RUTA}/${r.id}`; recargar(); });
  dlg.showModal(); nom.focus();
}

function dlgContacto(c, e){
  const o = c || { nombre:"", activo:true, principal:!B.datos.con.some(x => x.entidad_id === e.id) };
  const { dlg, f } = dialogo("dlgBcoCon", c ? "Contacto" : "Nuevo contacto", e.nombre);
  const nom = inp(o.nombre), rol = inp(o.rol), mov = inp(o.movil, "tel"), tel = inp(o.telefono, "tel"), em = inp(o.email, "email"), no = area(o.notas, 2);
  rol.setAttribute("list", "bcoRoles"); const dl = el("datalist"); dl.id = "bcoRoles"; for (const r of ["Gestor","Director de oficina","Back office","Riesgos","Comex","Director de zona"]) dl.append(new Option(r)); f.append(dl);
  const pr = chk("Contacto principal", o.principal), ac = chk("Activo", o.activo !== false), rv = chk(o.revisado_en ? `Datos comprobados (el ${fec(o.revisado_en)}): marcar otra vez como comprobados hoy` : "Datos comprobados hoy", false);
  f.append(campo("Nombre", nom), campo("Rol", rol), fila2(campo("Móvil", mov, "Para WhatsApp"), campo("Teléfono fijo", tel)), campo("Email", em), pr.l, ac.l, rv.l, campo("Notas", no));
  const err = pie(f, dlg, c && (async () => { if (await borrar("bco_contactos", c.id, err, `¿Eliminar a ${c.nombre}?`)){ dlg.close(); recargar(); } }));
  f.addEventListener("submit", async ev => { ev.preventDefault(); if (!nom.value.trim()){ err.textContent = "Pon el nombre."; return; }
    const row = { entidad_id:e.id, nombre:nom.value.trim(), rol:rol.value.trim() || null, movil:mov.value.trim() || null, telefono:tel.value.trim() || null, email:em.value.trim() || null,
      principal:pr.c.checked, activo:ac.c.checked, notas:no.value.trim() || null, ...(rv.c.checked ? { revisado_en:hoyK() } : {}) };
    if (row.principal) await ts().from("bco_contactos").update({ principal:false }).eq("entidad_id", e.id).neq("id", c ? c.id : -1);
    if (await guardar("bco_contactos", row, c && c.id, err)){ dlg.close(); recargar(); } });
  dlg.showModal(); nom.focus();
}

function dlgCuenta(c, e){
  const o = c || { iban:"", activa:true };
  const { dlg, f } = dialogo("dlgBcoCta", c ? "Cuenta" : "Nueva cuenta", e.nombre);
  const ib = inp(o.iban), uso = inp(o.uso), cc = inp(o.cuenta_contable), ac = chk("Abierta", o.activa !== false), no = area(o.notas, 2);
  f.append(campo("IBAN", ib), campo("Uso", uso, "P. ej. cobros, pagos, nóminas, póliza"), campo("Cuenta contable", cc), ac.l, campo("Notas", no));
  const err = pie(f, dlg, c && (async () => { if (await borrar("bco_cuentas", c.id, err, `¿Eliminar la cuenta ${c.iban}?`)){ dlg.close(); recargar(); } }));
  f.addEventListener("submit", async ev => { ev.preventDefault();
    let v = ib.value.toUpperCase().replace(/\s+/g, ""); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v)){ err.textContent = "IBAN mal escrito."; return; }
    v = v.replace(/(.{4})/g, "$1 ").trim();
    if (await guardar("bco_cuentas", { entidad_id:e.id, iban:v, uso:uso.value.trim() || null, cuenta_contable:cc.value.trim() || null, activa:ac.c.checked, notas:no.value.trim() || null }, c && c.id, err)){ dlg.close(); recargar(); } });
  dlg.showModal(); ib.focus();
}

function dlgProducto(p, e){
  const D = B.datos, o = p || { tipo:"Multiproducto", moneda:"EUR", estado:"vigente", cuentas:[] };
  const { dlg, f } = dialogo("dlgBcoProd", p ? "Producto" : "Nuevo producto", e.nombre); dlg.classList.add("ancho");
  const ti = sel(TIPOS.map(t => [t, t]), o.tipo), nom = inp(o.nombre);
  const padres = D.prod.filter(x => x.entidad_id === e.id && !x.padre_id && (!p || x.id !== p.id));
  const pa = sel([["","— Ninguno (línea principal) —"], ...padres.map(x => [String(x.id), (x.nombre || x.tipo) + (x.limite ? " · " + eur(x.limite) + " €" : "")])], o.padre_id);
  const lm = sel([["fijo","Fijo: el importe escrito"],["dispuesto","Igual a lo dispuesto"],["resto","El resto del multiproducto"]], o.limite_modo || "fijo");
  const li = inp(o.limite == null ? "" : eur(o.limite)), mo = sel([["EUR","EUR"],["USD","USD"],["GBP","GBP"],["CNY","CNY"]], o.moneda || "EUR");
  const ff = inp(o.fecha_firma, "date"), vt = inp(o.vencimiento, "date"), ta = chk("Renovación tácita", o.renovacion_tacita);
  const re = inp(o.referencia), di = inp(o.diferencial == null ? "" : String(o.diferencial).replace(".", ",")), ca = inp(o.comision_apertura == null ? "" : String(o.comision_apertura).replace(".", ","));
  re.setAttribute("list","bcoRefs"); const dl = el("datalist"); dl.id = "bcoRefs"; for (const r of ["Euribor 3 meses","Euribor 6 meses","Euribor 12 meses","Fijo"]) dl.append(new Option(r)); f.append(dl);
  const oc = area(o.otras_comisiones, 2), ga = area(o.garantias, 2), ct = inp((o.cuentas || []).join(", ")), es = sel([["vigente","Vigente"],["cancelado","Cancelado"]], o.estado), no = area(o.notas, 2);
  f.append(fila2(campo("Tipo", ti), campo("Nombre (opcional)", nom)), campo("Sublímite de", pa, "Para los sublímites de un multiproducto: no suman en el pool."),
    fila2(campo("Límite", li), campo("Moneda", mo)), campo("Cómo se calcula el límite", lm, "Solo para sublímites: «igual a lo dispuesto» (p. ej. Pagarés y N58) o «el resto del multiproducto» (p. ej. Comex). Con estas dos opciones el importe escrito no se usa."), fila2(campo("Fecha de firma", ff), campo("Vencimiento", vt)), ta.l,
    fila2(campo("Referencia", re), campo("Diferencial (%)", di)), campo("Comisión de apertura (%)", ca), campo("Otras comisiones", oc), campo("Garantías", ga),
    campo("Cuentas contables", ct, "Separadas por comas. Su saldo en Cierres es lo dispuesto (p. ej. 520002104)."), campo("Estado", es), campo("Notas", no));
  const err = pie(f, dlg, p && (async () => { if (await borrar("bco_productos", p.id, err, `¿Eliminar ${p.nombre || p.tipo}${D.prod.some(x => x.padre_id === p.id) ? " y sus sublímites" : ""}?`)){ dlg.close(); recargar(); } }));
  f.addEventListener("submit", async ev => { ev.preventDefault();
    const nums = [li, di, ca].map(x => x.value.trim() === "" ? null : parseNum(x.value)); if (nums.some(Number.isNaN)){ err.textContent = "Hay un número mal escrito."; return; }
    if (lm.value !== "fijo" && !pa.value){ err.textContent = "«Igual a lo dispuesto» y «el resto» solo valen para un sublímite: elige el multiproducto en «Sublímite de»."; return; }
    const row = { entidad_id:e.id, tipo:ti.value, nombre:nom.value.trim() || null, padre_id:pa.value ? +pa.value : null, limite:nums[0], limite_modo:lm.value, moneda:mo.value, fecha_firma:ff.value || null, vencimiento:vt.value || null,
      renovacion_tacita:ta.c.checked, referencia:re.value.trim() || null, diferencial:nums[1], comision_apertura:nums[2], otras_comisiones:oc.value.trim() || null, garantias:ga.value.trim() || null,
      cuentas:ct.value.split(/[\s,;]+/).map(x => x.trim()).filter(x => /^\d+$/.test(x)), estado:es.value, notas:no.value.trim() || null, actualizado_en:new Date().toISOString() };
    if (await guardar("bco_productos", row, p && p.id, err)){ dlg.close(); recargar(); } });
  dlg.showModal(); ti.focus();
}

// Conversación: canal, contacto, resumen (con dictado) y acuerdos; la siguiente actuación crea una tarea
function dlgSeguimiento(s, opt = {}){
  const D = B.datos; if (!D) return;
  const o = s || { fecha:hoyK(), canal:"llamada", entidad_id:opt.entidad ? opt.entidad.id : null };
  const { dlg, f } = dialogo("dlgBcoSeg", opt.nuevoAuto ? "Resumen de la conversación" : s ? "Conversación" : "Nueva conversación", opt.nuevoAuto ? "Ya está apuntada en Seguimiento. Completa el resumen al terminar (puedes dictarlo), o descártala si no llegaste a hablar." : null); dlg.classList.add("ancho");
  const en = sel(entOpts(D), o.entidad_id), co = el("select");
  const opsCon = () => { const id = +en.value; co.textContent = ""; co.append(new Option("— Sin contacto —","")); for (const c of D.con.filter(x => x.entidad_id === id)) co.append(new Option(c.nombre + (c.rol ? " (" + c.rol + ")" : ""), String(c.id))); co.value = o.contacto_id ? String(o.contacto_id) : ""; };
  opsCon(); en.addEventListener("change", () => { o.contacto_id = null; opsCon(); opsOpo(); });
  const fe = inp(o.fecha, "date"), ca = sel(Object.entries(CANALES), o.canal), as = inp(o.asunto), re = area(o.resumen, 5), ac = area(o.acuerdos, 3);
  const op = el("select"); const opsOpo = () => { op.textContent = ""; op.append(new Option("— Ninguna —","")); for (const x of D.opo.filter(y => y.entidad_id === +en.value)) op.append(new Option(x.producto || "Oportunidad", String(x.id))); op.value = o.oportunidad_id ? String(o.oportunidad_id) : ""; }; opsOpo();
  const conMic = (ta, lab) => { const w = campo(lab, ta); const b = botonDictar(ta); if (b) w.querySelector("label").append(" ", b); return w; };
  const sa = inp(""), sf = inp(sumaDias(hoyK(), 7), "date");
  f.append(fila2(campo("Entidad", en), campo("Contacto", co)), fila2(campo("Fecha", fe), campo("Canal", ca)), campo("Asunto", as), conMic(re, "Resumen"), conMic(ac, "Acuerdos"), campo("Oportunidad", op));
  const sig = el("fieldset","bco-sig"); sig.append(el("legend",null,"Siguiente actuación (crea una tarea)"), fila2(campo("Qué hay que hacer", sa), campo("Cuándo", sf))); f.append(sig);
  if (!SR) f.append(el("p","hint","El dictado por voz funciona en Chrome y Edge (y en el móvil). En este navegador no está disponible."));
  const err = pie(f, dlg, s && (async () => { if (await borrar("bco_seguimiento", s.id, err, opt.nuevoAuto ? "¿Descartar esta conversación?" : "¿Eliminar esta conversación?")){ dlg.close(); recargar(); } }), "Guardar", opt.nuevoAuto ? "Descartar" : "Eliminar");
  f.addEventListener("submit", async ev => { ev.preventDefault();
    if (!en.value){ err.textContent = "Elige la entidad."; return; } if (!fe.value){ err.textContent = "Pon la fecha."; return; }
    if (sa.value.trim() && !sf.value){ err.textContent = "Pon la fecha de la siguiente actuación."; return; }
    const row = { entidad_id:+en.value, contacto_id:co.value ? +co.value : null, fecha:fe.value, canal:ca.value, asunto:as.value.trim() || null, resumen:re.value.trim() || null, acuerdos:ac.value.trim() || null,
      oportunidad_id:op.value ? +op.value : null, ...(s ? {} : { usuario:ctx.me && ctx.me.nombre }) };
    const r = await guardar("bco_seguimiento", row, s && s.id, err); if (!r) return;
    if (sa.value.trim()){ const t = await ts().from("bco_tareas").insert({ entidad_id:row.entidad_id, oportunidad_id:row.oportunidad_id, seguimiento_id:r.id, titulo:sa.value.trim(), fecha:sf.value, origen:"seguimiento" }).select("id");
      if (t.error){ console.error(t.error); toast("Conversación guardada, pero no se ha podido crear la tarea"); } }
    dlg.close(); recargar(); });
  dlg.showModal(); (opt.nuevoAuto ? re : s ? re : en.value ? as : en).focus();
}

function dlgTarea(t, pre = {}){
  const D = B.datos; if (!D) return;
  const o = t || { titulo:"", fecha:sumaDias(hoyK(), 7), entidad_id:pre.entidad_id || null, oportunidad_id:pre.oportunidad_id || null };
  const { dlg, f } = dialogo("dlgBcoTar", t ? "Tarea" : "Nueva tarea", t && t.origen === "renovacion" ? "Creada sola 90 días antes del vencimiento del producto. Al renovar, actualiza el vencimiento en la ficha del producto." : null);
  const ti = inp(o.titulo), fe = inp(o.fecha, "date"), en = sel([["","— Sin entidad —"], ...entOpts(D).slice(1)], o.entidad_id), no = area(o.notas, 3), he = chk("Hecha", o.hecha);
  f.append(campo("Qué hay que hacer", ti), fila2(campo("Fecha", fe), campo("Entidad", en)), campo("Notas", no)); if (t) f.append(he.l);
  if (t && t.seguimiento_id){ const s = D.seg.find(x => x.id === t.seguimiento_id); if (s){ const b = el("button","btn small","Ver la conversación de origen"); b.type = "button"; b.addEventListener("click", () => { dlg.close(); dlgSeguimiento(s); }); f.append(b); } }
  const err = pie(f, dlg, t && puedeEd() && (async () => { if (await borrar("bco_tareas", t.id, err, "¿Eliminar esta tarea?")){ dlg.close(); recargar(); } }));
  if (!puedeEd()) f.querySelector(".btn.primary").disabled = true;
  f.addEventListener("submit", async ev => { ev.preventDefault(); if (!ti.value.trim() || !fe.value){ err.textContent = "Pon qué hay que hacer y la fecha."; return; }
    const row = { titulo:ti.value.trim(), fecha:fe.value, entidad_id:en.value ? +en.value : null, notas:no.value.trim() || null, ...(t ? { hecha:he.c.checked, hecha_en:he.c.checked ? (t.hecha_en || hoyK()) : null } : { oportunidad_id:o.oportunidad_id, origen:"manual" }) };
    if (await guardar("bco_tareas", row, t && t.id, err)){ dlg.close(); recargar(); } });
  dlg.showModal(); ti.focus();
}

function dlgOportunidad(o0, pre = {}){
  const D = B.datos, o = o0 || { fase:"contacto", entidad_id:pre.entidad_id || null };
  const { dlg, f } = dialogo("dlgBcoOpo", o0 ? "Oportunidad" : "Nueva oportunidad", o0 ? null : "Si la entidad no está en la lista, créala antes en Entidades › Nueva entidad.");
  const en = sel(entOpts(D), o.entidad_id), pr = inp(o.producto), im = inp(o.importe == null ? "" : eur(+o.importe)), fa = sel(FASES, o.fase);
  pr.setAttribute("list","bcoTipos"); const dl = el("datalist"); dl.id = "bcoTipos"; for (const t of TIPOS) dl.append(new Option(t)); f.append(dl);
  const co = area(o.condiciones, 3), sp = inp(o.siguiente_paso), no = area(o.notas, 2), tf = inp("", "date");
  f.append(campo("Entidad", en), fila2(campo("Producto", pr), campo("Importe", im)), campo("Fase", fa), campo("Condiciones ofrecidas", co, "Tipo, comisiones, garantías… para compararlas con el pool."), campo("Siguiente paso", sp));
  f.append(campo("Fecha del siguiente paso", tf, "Si la pones, se crea una tarea con el siguiente paso."), campo("Notas", no));
  const err = pie(f, dlg, o0 && (async () => { if (await borrar("bco_oportunidades", o0.id, err, "¿Eliminar esta oportunidad?")){ dlg.close(); recargar(); } }));
  f.addEventListener("submit", async ev => { ev.preventDefault(); if (!en.value){ err.textContent = "Elige la entidad."; return; }
    const imp = im.value.trim() === "" ? null : parseNum(im.value); if (Number.isNaN(imp)){ err.textContent = "Importe mal escrito."; return; }
    const cerr = fa.value === "firmada" || fa.value === "descartada";
    const row = { entidad_id:+en.value, producto:pr.value.trim() || null, importe:imp, fase:fa.value, condiciones:co.value.trim() || null, siguiente_paso:sp.value.trim() || null, notas:no.value.trim() || null,
      cerrada_en:cerr ? (o0 && o0.cerrada_en) || hoyK() : null, actualizado_en:new Date().toISOString() };
    const r = await guardar("bco_oportunidades", row, o0 && o0.id, err); if (!r) return;
    if (tf.value) await ts().from("bco_tareas").insert({ entidad_id:row.entidad_id, oportunidad_id:r.id, titulo:row.siguiente_paso || "Seguimiento de la oportunidad", fecha:tf.value, origen:"manual" });
    dlg.close(); recargar(); });
  dlg.showModal(); (o.entidad_id ? pr : en).focus();
}

function dlgAjustes(D){
  const { dlg, f } = dialogo("dlgBcoAj", "Ajustes del CRM Financiero", "Cada mañana se envía un correo solo si hay algo pendiente: tareas de hoy o atrasadas y productos que vencen en menos de 90, 60 o 30 días.");
  const em = inp(D.aj.email_avisos || "", "email"); em.placeholder = "correo@empresa.com";
  const ac = chk("Enviar los avisos por email", D.aj.avisos_activos !== "no");
  f.append(campo("Correo de los avisos", em, "A quién llegan los avisos. Puedes cambiarlo cuando quieras."), ac.l);
  const pr = el("button","btn small","Enviar un correo de prueba"); pr.type = "button";
  pr.addEventListener("click", async () => { pr.disabled = true; const r = await sb.functions.invoke("bco-avisos", { body:{ prueba:true } }); pr.disabled = false;
    if (r.error){ console.error(r.error); let m = ""; try { m = (await r.error.context.json()).error || ""; } catch { /* sin detalle */ }
      toast(m ? "No se ha podido enviar: " + m : "No se ha podido enviar. ¿Está instalado el envío de avisos (función bco-avisos)?"); }
    else toast((r.data && (r.data.mensaje || r.data.error)) || "Correo de prueba enviado"); });
  f.append(pr);
  const err = pie(f, dlg, null);
  f.addEventListener("submit", async ev => { ev.preventDefault();
    const v = em.value.trim(); if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)){ err.textContent = "Correo mal escrito."; return; }
    const r = await ts().from("bco_ajustes").upsert([{ clave:"email_avisos", valor:v || null, actualizado_en:new Date().toISOString() }, { clave:"avisos_activos", valor:ac.c.checked ? "si" : "no", actualizado_en:new Date().toISOString() }]).select("clave");
    if (r.error){ console.error(r.error); err.textContent = "No se ha podido guardar."; return; }
    dlg.close(); recargar(); });
  dlg.showModal(); em.focus();
}
