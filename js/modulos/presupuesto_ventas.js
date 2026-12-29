// APP B10 · Comercial › Presupuesto de ventas
// Objetivos de demanda (pedidos) del año a partir de la demanda del anterior: delegado › grupo o agente › clientes relevantes.
//  · Los grupos «Por grupo» (Maestro datos › Estructura comercial) tienen una sola cifra y sus tiendas no salen en los agentes.
//  · Cada agente tiene un objetivo. Dentro, los clientes relevantes (los que pesan al menos el umbral) tienen el suyo, y
//    «Resto de clientes» recibe la diferencia. «Clientes nuevos» va aparte.
//  · Se escribe el % o el importe: manda lo último y calcula lo otro. Sin escribir = sin fijar: cuenta como el año anterior
//    (o, en un cliente, con el mismo % que su agente).
// Datos: comercial.pv_presupuestos, pv_lineas, pv_agentes, pv_comentarios, pv_datos(), pv_meses() — migración 97.
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp, estiloFila } from "../util.js";
import { ventanaMeses } from "./demanda.js";

const MOD = "presupuesto_ventas", NOG = "NOGRUPO", UMB = [5, 10, 15, 20, 30], NOREP = 101;
const cm = () => sb.schema("comercial");
const V = { lista:null, id:null, d:null, m:null, loading:false, error:null, vista:"delegado", q:"", sinFijar:false, tog:new Map(), masa:"", cod:new Map(), codPed:new Set(), nomCod:null };
const puede = () => nivel(MOD) === "editar";
const ed = () => puede() && V.d && V.d.pres.estado === "borrador";

const mil = v => String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const eur = v => v == null || !isFinite(v) ? "" : (Math.round(v) < 0 ? "-" : "") + mil(v) + " €";
const dif = v => v == null || !isFinite(v) || Math.abs(v) < .5 ? "" : (v > 0 ? "+" : "-") + mil(v) + " €";
const dec = (v, n = 1) => v.toLocaleString("es-ES", { maximumFractionDigits:n });
const pct = v => v == null || !isFinite(v) ? "" : Math.abs(v) < .0005 ? "0 %" : (v > 0.0004 ? "+" : "") + dec(v * 100) + " %";
const vari = (a, b) => b > 0 ? a / b - 1 : null;
const cls = v => v == null || Math.abs(v) < .0005 ? "" : v > 0 ? " up" : " down";
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const limpio = s => String(s || "").trim().replace(/\s+/g, " ");
const suma = (xs, k) => xs.reduce((s, x) => s + (x[k] || 0), 0);
const plural = (n, a, b) => `${n.toLocaleString("es-ES")} ${n === 1 ? a : b}`;
const fecha = s => { const d = new Date(s); return d.toLocaleDateString("es-ES", { day:"2-digit", month:"2-digit", year:"numeric" }) + " " + d.toLocaleTimeString("es-ES", { hour:"2-digit", minute:"2-digit" }); };
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /pv_|estructura_comercial|does not exist|schema cache/i.test(errTxt(e));
const boton = (t, fn, cl = "btn small") => { const b = el("button", cl, t); b.type = "button"; b.addEventListener("click", fn); return b; };
// Número escrito a la española: 1.250.000 · 5,5 · -3 % · 120000 €
function numero(t){
  let s = String(t).replace(/[\s€%]/g, "").replace(/−/g, "-"); if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^[+-]?\d*\.?\d+$/.test(s) ? +s : NaN;
}

// ================= Datos =================
async function cargarLista(){
  V.loading = true; V.error = null;
  const r = await cm().from("pv_presupuestos").select("id,anio,nombre,estado,creado_en").order("anio", { ascending:false }).order("creado_en", { ascending:true });
  V.loading = false;
  if (r.error){ console.error(r.error); V.error = r.error; }
  else { V.lista = r.data || []; if (!V.lista.some(x => x.id === V.id)){ V.id = V.lista.length ? (V.lista.find(x => x.estado === "aprobado" && x.anio === V.lista[0].anio) || V.lista[0]).id : null; V.d = null; } }
  render();
}
async function cargar(){
  V.cod.clear(); V.codPed.clear(); V.nomCod = null;
  const id = V.id; V.loading = true; V.error = null;
  const r = await cm().rpc("pv_datos", { p_id:id });
  V.loading = false; if (id !== V.id) return render();
  if (r.error){ console.error(r.error); V.error = r.error; } else { V.d = r.data; calcular(); }
  render();
}
const kl = (n, c) => n + "|" + c;

// Todo lo que se ve sale de aquí: se rehace entero a cada cambio
function calcular(){
  const D = V.d, B = D.base, P = D.pres;
  const lin = new Map(D.lineas.map(l => [kl(l.nivel, l.clave), { ...l, valor:+l.valor }])), aj = new Map(D.agentes.map(a => [a.agente, a]));
  const com = new Map(); for (const c of D.comentarios){ const k = kl(c.nivel, c.clave); if (!com.has(k)) com.set(k, []); com.get(k).push(c); }
  const cfg = new Map((B.grupos || []).map(g => [g.grupo, g])), AG = new Map((B.agentes || []).map(a => [a.agente, a]));
  const M = { lin, aj, com, AG, anio:P.anio, b:P.anio - 1, a:P.anio - 2, hasta:B.hasta, avisos:{ sinModo:new Set(), sinDel:0, baja:0 } };
  const ent = new Map();
  const cl = (B.clientes || []).map(c => ({ c:c.c, nom:c.nom || c.c, g:c.g || NOG, ag:c.ag || "", v:+c.v || 0, w:+c.w || 0, man:!!c.man, pais:(B.paises || {})[c.c] || "(sin país)" }));
  for (const c of cl){
    const g = c.g === NOG ? null : cfg.get(c.g), porG = g && g.modo === "grupo", rg = g && g.modo === "resto", pe = c.g !== NOG && !(g && g.modo); if (c.g !== NOG && !(g && g.modo)) M.avisos.sinModo.add(c.g);
    const k = pe ? kl("pend", c.g) : rg ? kl("resto_grupos", g.delegado || "-") : porG ? kl("grupo", c.g) : kl("agente", c.ag);
    if (!ent.has(k)){ const a = AG.get(c.ag); ent.set(k, pe ? { k, nivel:"pend", clave:c.g, nom:c.g, del:g && g.delegado || "", xs:[] } : rg ? { k, nivel:"resto_grupos", clave:g.delegado || "-", nom:"Resto de grupos", del:g.delegado || "", xs:[] } : porG ? { k, nivel:"grupo", clave:c.g, nom:c.g, del:g.delegado || "", xs:[] } : { k, nivel:"agente", clave:c.ag, nom:a ? a.nombre : c.ag || "(sin agente)", del:a && a.delegado || "", baja:!!(a && a.baja), xs:[] }); }
    ent.get(k).xs.push(c);
  }
  // agentes añadidos en el maestro que todavía no tienen clientes
  for (const a of AG.values()) if (a.alta && !a.baja && !ent.has(kl("agente", a.agente))) ent.set(kl("agente", a.agente), { k:kl("agente", a.agente), nivel:"agente", clave:a.agente, nom:a.nombre, del:a.delegado || "", xs:[] });
  const pone = (l, base, d) => l ? (l.tipo === "p" ? base * (1 + l.valor / 100) : l.valor) : base * (1 + d);
  for (const e of ent.values()){
    e.xs.sort((x, y) => y.v - x.v || y.w - x.w); e.v = suma(e.xs, "v"); e.w = suma(e.xs, "w");
    e.l = lin.get(e.k) || null; e.imp = pone(e.l, e.v, 0); e.rep = [];
    if (e.nivel === "agente"){
      const j = aj.get(e.clave) || {}, inc = new Set(j.incluir || []), exc = new Set(j.excluir || []); e.aj = j;
      e.umbral = +(j.umbral ?? P.umbral); e.propio = j.umbral != null;
      const crece = e.v > 0 ? e.imp / e.v - 1 : 0;
      e.rel = e.xs.filter(c => !exc.has(c.c) && (inc.has(c.c) || relevante(c, e.v, e.umbral))).map(c => { const l = lin.get(kl("cliente", c.c)) || null; return { ...c, l, imp:pone(l, c.v, crece), mano:inc.has(c.c) }; });
      const sr = new Set(e.rel.map(c => c.c)), nl = lin.get(kl("nuevos", e.clave)) || null; e.nuevos = { l:nl, imp:nl ? nl.valor : 0 };
      const rx = e.xs.filter(c => !sr.has(c.c)); e.resto = { xs:rx, v:suma(rx, "v"), w:suma(rx, "w"), imp:e.imp - suma(e.rel, "imp") - e.nuevos.imp };
      // avisos del resto
      const R = e.resto, rc = vari(R.imp, R.v);
      e.aviso = Math.abs(R.imp) < .5 || Math.abs(R.imp - R.v * (1 + crece)) < 1 ? null : R.imp < 0 ? { mal:true, t:`Los clientes y los nuevos superan en ${eur(-R.imp)} el objetivo de ${e.nom}: sube el objetivo o baja algún cliente.` }
        : R.v <= 0 ? { mal:true, t:`Quedan ${eur(R.imp)} del objetivo sin asignar: no hay más clientes con demanda en ${M.b}.` }
        : rc - crece > .15 ? { t:`El resto de clientes tendría que crecer un ${dec(rc * 100)} %, y el agente crece un ${dec(crece * 100)} %.` }
        : rc - crece < -.15 ? { t:`El resto de clientes caería un ${dec(-rc * 100)} %. Comprueba si es lo que esperas.`, baja:rc < 0 } : null;
      if (e.aviso && e.aviso.baja === false) e.aviso = { t:`El resto de clientes crecería solo un ${dec(rc * 100)} %, y el agente crece un ${dec(crece * 100)} %.` };
      for (const c of e.rel) e.rep.push({ c, imp:c.imp }); if (e.nuevos.imp) e.rep.push({ esp:"(clientes nuevos)", imp:e.nuevos.imp });
      reparte(e.rep, R.xs, R.imp);
    } else reparte(e.rep, e.xs, e.imp);
    if (e.nivel === "resto_grupos"){ const m = new Map(); for (const c of e.xs){ if (!m.has(c.g)) m.set(c.g, []); m.get(c.g).push(c); } e.grs = [...m].map(([g, xs]) => ({ g, xs, v:suma(xs, "v"), w:suma(xs, "w") })).sort((a, b) => b.v - a.v || b.w - a.w); }
    if (!e.del && e.nivel !== "pend"){ M.avisos.sinDel++; } if (e.baja) M.avisos.baja++;
  }
  M.ent = [...ent.values()].filter(e => Math.abs(e.v) >= .5 || Math.abs(e.w) >= .5 || e.l || !e.xs.length || com.has(kl(nvNota(e), e.clave))).sort((x, y) => y.v - x.v || y.w - x.w);
  M.t = { v:suma(M.ent, "v"), w:suma(M.ent, "w"), imp:suma(M.ent, "imp") }; M.sf = M.ent.filter(e => !e.l && e.v > 0 && e.nivel !== "pend"); M.pend = M.ent.filter(e => e.nivel === "pend");
  V.m = M;
}
// Las notas de un grupo pendiente de decidir se guardan como las del grupo: siguen ahí cuando se define
const nvNota = e => e.nivel === "pend" ? "grupo" : e.nivel;
const relevante = (c, tot, u) => tot > 0 && c.v > 0 && c.v / tot * 100 >= u;
// Reparte un importe entre clientes según su demanda (solo para las vistas por mercado y por grupo)
function reparte(rep, xs, imp){ const p = xs.reduce((s, c) => s + Math.max(0, c.v), 0); for (const c of xs) rep.push({ c, imp: p ? imp * Math.max(0, c.v) / p : 0 }); if (!p && Math.abs(imp) >= .5) rep.push({ esp:"(sin repartir)", imp }); }

// ================= Guardar =================
async function guardar(nivel_, clave, tipo, valor){
  const D = V.d, id = D.pres.id, antes = D.lineas, sin = antes.filter(l => !(l.nivel === nivel_ && l.clave === clave));
  D.lineas = tipo ? [...sin, { nivel:nivel_, clave, tipo, valor }] : sin; calcular(); render();
  const r = tipo ? await cm().from("pv_lineas").upsert({ presupuesto_id:id, nivel:nivel_, clave, tipo, valor, actualizado:new Date().toISOString() }, { onConflict:"presupuesto_id,nivel,clave" })
                 : await cm().from("pv_lineas").delete().eq("presupuesto_id", id).eq("nivel", nivel_).eq("clave", clave);
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); cargar(); }
}
async function guardarAjuste(e, cambio){
  const D = V.d, j = { agente:e.clave, umbral:e.aj.umbral ?? null, incluir:e.aj.incluir || [], excluir:e.aj.excluir || [], ...cambio };
  D.agentes = [...D.agentes.filter(a => a.agente !== e.clave), j]; calcular(); render();
  const r = await cm().from("pv_agentes").upsert({ presupuesto_id:D.pres.id, ...j }, { onConflict:"presupuesto_id,agente" });
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); cargar(); }
}
async function guardarUmbral(u){
  V.d.pres.umbral = u; calcular(); render();
  const r = await cm().from("pv_presupuestos").update({ umbral:u }).eq("id", V.d.pres.id);
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); cargar(); }
}
async function fijarTodos(){
  const v = numero(V.masa); if (v == null || isNaN(v) || v < -100){ toast("Escribe el % que quieres poner, por ejemplo 5"); return; }
  const L = V.m.sf; if (!confirm(`Se pone un ${dec(v, 2)} % a los ${L.length} grupos y agentes sin fijar. Los que ya tienen cifra no cambian. ¿Continuar?`)) return;
  const id = V.d.pres.id, r = await cm().from("pv_lineas").upsert(L.map(e => ({ presupuesto_id:id, nivel:e.nivel, clave:e.clave, tipo:"p", valor:v })), { onConflict:"presupuesto_id,nivel,clave" });
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); return; }
  V.masa = ""; toast(`Puesto un ${dec(v, 2)} % a ${L.length} líneas`); cargar();
}

// ================= Pantalla =================
export function renderPresupuestoVentas(app){
  document.title = "Comercial: presupuesto de ventas";
  cabecera(app, "Presupuesto de ventas", "Objetivos de demanda por delegado, grupo o agente y cliente, a partir de la demanda del año anterior.", { txt:"Comercial" }, MOD);
  const box = el("div","pad mz pv"); box.style.paddingBottom = "32px"; app.append(box);
  if (V.error){ box.append(el("p","err-msg", faltaMig(V.error) ? "Falta ejecutar en Supabase las migraciones 96 y 97 (96_maestro_estructura_comercial.sql y 97_presupuesto_ventas.sql), en ese orden." : "No se ha podido leer el presupuesto: " + errTxt(V.error)), boton("Volver a cargar", () => { V.error = null; V.lista = null; V.d = null; render(); })); return; }
  if (!V.lista){ if (!V.loading) cargarLista(); box.append(el("div","card empty","Cargando…")); return; }
  if (!V.lista.length){ const c = el("div","card empty"); c.append(el("p",null,"Todavía no hay ningún presupuesto de ventas.")); if (puede()) c.append(boton("＋ Crear el primero", () => dlgNombre("nuevo"), "btn small primary")); box.append(c); return; }
  barraPresupuesto(box);
  if (!V.d){ if (!V.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  const M = V.m; kpis(box); avisos(box);

  const top = el("div","ctrl mz-top"), sv = el("div","seg");
  for (const [x, t] of [["delegado","Por delegado"],["mercado","Por mercado"],["grupo","Por grupo"]]){ const b = boton(t, () => { V.vista = x; render(); }, ""); b.setAttribute("aria-pressed", String(V.vista === x)); sv.append(b); }
  top.append(sv);
  if (V.vista === "delegado"){
    const q = el("input"); q.type = "search"; q.placeholder = "Grupo, agente o cliente"; q.value = V.q; q.dataset.k = "pv-q"; q.className = "mz-q"; q.addEventListener("input", () => { V.q = q.value; render(); });
    const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = V.sinFijar; cb.addEventListener("change", () => { V.sinFijar = cb.checked; render(); }); lb.append(cb, document.createTextNode(" Solo sin fijar")); top.append(q, lb);
    const um = el("label","pv-umb"); um.append(document.createTextNode("Cliente relevante: desde "), campoUmbral(V.d.pres.umbral, guardarUmbral, "pv-umb"), document.createTextNode(" % de su agente")); top.append(um);
    if (ed() && M.sf.length){ const m = el("span","pv-umb"), ip = el("input","pv-in pv-pc"); ip.value = V.masa; ip.placeholder = "0"; ip.dataset.k = "pv-masa"; ip.inputMode = "decimal"; ip.setAttribute("aria-label","Porcentaje para los que están sin fijar"); ip.addEventListener("input", () => V.masa = ip.value); ip.addEventListener("keydown", e => { if (e.key === "Enter") fijarTodos(); });
      m.append(document.createTextNode("Poner "), ip, document.createTextNode(" % "), boton(`a los ${M.sf.length} sin fijar`, fijarTodos)); top.append(m); }
  }
  const acc = el("div","acc"); acc.append(boton("Exportar a Excel", exportar)); top.append(acc); box.append(top);
  if (V.vista === "delegado") arbol(box); else resumen(box, V.vista);
}

function barraPresupuesto(box){
  const c = el("div","ctrl mz-top"), s = el("select","md-sel"); s.dataset.k = "pv-sel"; s.setAttribute("aria-label","Presupuesto");
  for (const x of V.lista) s.append(new Option(`${x.anio} · ${x.nombre}${x.estado === "aprobado" ? " (aprobado)" : ""}`, x.id)); s.value = V.id;
  s.addEventListener("change", () => { V.id = +s.value; V.d = null; render(); }); c.append(s);
  const p = V.d && V.d.pres; if (p) c.append(el("span","tag " + (p.estado === "aprobado" ? "ok" : "neutral"), p.estado === "aprobado" ? `Aprobado el ${fecha(p.aprobado_en).slice(0, 10)}` : "Borrador"));
  const acc = el("div","acc");
  if (puede()){
    acc.append(boton("＋ Nuevo", () => dlgNombre("nuevo")));
    if (p){ acc.append(boton("Duplicar", () => dlgNombre("copiar")));
      if (p.estado === "borrador") acc.append(boton("Cambiar nombre", () => dlgNombre("nombre")), boton("Eliminar", eliminar), boton("Aprobar", () => aprobar(true), "btn small primary")); else acc.append(boton("Reabrir", () => aprobar(false))); }
  }
  c.append(acc); box.append(c);
}
function kpis(box){
  const M = V.m, k = el("div","kpis"), kpi = (t, v, s, cl, sc) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta" + (sc || ""), s)); return d; };
  const h = M.hasta ? `${M.hasta.slice(8,10)}/${M.hasta.slice(5,7)}` : "", vp = vari(M.t.imp, M.t.v), va = vari(M.t.v, M.t.w), fij = M.t.v ? 1 - (suma(M.sf, "v") + suma(M.pend, "v")) / M.t.v : 1;
  k.append(kpi(`Demanda ${M.a}`, eur(M.t.w), "Año completo"), kpi(`Demanda ${M.b}`, eur(M.t.v), `${pct(va)} sobre ${M.a}${h && h !== "31/12" ? ` · pedidos hasta el ${h}` : ""}`, "", cls(va)),
    kpi(`Presupuesto ${M.anio}`, eur(M.t.imp), `${pct(vp) || "0 %"} · ${dif(M.t.imp - M.t.v) || "0 €"} sobre ${M.b}`, "", cls(vp)),
    kpi("Sin fijar", String(M.sf.length), M.sf.length ? `Cuentan como en ${M.b} · fijado el ${dec(fij * 100, 0)} % de la demanda` : M.pend.length ? `Todo fijado, salvo ${plural(M.pend.length, "grupo pendiente", "grupos pendientes")} de decidir` : "Todos los grupos y agentes tienen cifra", M.sf.length ? "warn" : ""));
  box.append(k);
}
function avisos(box){
  const A = V.m.avisos, t = [], mal = V.m.ent.filter(e => e.aviso && e.aviso.mal);
  if (A.sinModo.size) t.push(`${plural(A.sinModo.size, "grupo pendiente de decidir", "grupos pendientes de decidir")}: ${A.sinModo.size === 1 ? "va" : "van"} aparte y ${A.sinModo.size === 1 ? "cuenta" : "cuentan"} como en ${V.m.b}`);
  if (A.sinDel) t.push(`${plural(A.sinDel, "grupo o agente", "grupos y agentes")} sin delegado`); if (A.baja) t.push(`${plural(A.baja, "agente de baja", "agentes de baja")} con clientes`);
  if (V.d.pres.estado === "aprobado") t.length = 0;
  if (t.length){ const c = el("p","pv-aviso"), a = el("a",null,"Completar en Maestro datos"); a.href = "#maestro-comercial"; c.append(document.createTextNode(t.join(" · ") + ". "), a, document.createTextNode(" "), boton("Volver a leer", cargar, "btn small")); box.append(c); }
  if (mal.length) box.append(el("p","pv-aviso pv-mal", `${mal.length === 1 ? "No cuadra con sus clientes el objetivo de" : "No cuadran con sus clientes los objetivos de"} ${mal.slice(0, 5).map(e => e.nom).join(", ")}${mal.length > 5 ? ` y ${mal.length - 5} más` : ""}. Despliega el agente para ver la diferencia.`));
}
function campoUmbral(v, fn, k){
  const ip = el("input","pv-in pv-pc"); ip.dataset.k = k; ip.inputMode = "decimal"; ip.value = v >= NOREP ? "" : dec(+v, 2); ip.placeholder = "—"; ip.disabled = !ed(); ip.setAttribute("aria-label","Peso mínimo de un cliente relevante, en %");
  ip.addEventListener("change", () => { const n = numero(ip.value); if (n == null || isNaN(n) || n <= 0 || n > 100){ toast("Escribe un % entre 0 y 100"); render(); return; } fn(n); }); return ip;
}

// ---------- Árbol: delegado › grupo o agente › clientes ----------
const COLS = M => [["Delegado, grupo, agente o cliente","l"],[`Demanda ${M.a}`,"n pv-imp"],[`Demanda ${M.b}`,"n pv-imp"],["Variación","n"],["Incremento %","n"],[`Presupuesto ${M.anio}`,"n pv-imp"],["Diferencia","n pv-imp"],["Notas","l"]];
function cabTabla(cols){ const w = el("div","tblwrap mz-wrap"), t = el("table","tbl mz-tbl pv-tbl"), h = el("tr"); for (const [x, c] of cols) h.append(el("th", c, x)); t.createTHead().append(h); const b = el("tbody"); t.append(b); w.append(t); return { w, b }; }
// Celdas de cifras. o: { nivel, clave, l, v, w, imp, ph } — con nivel, se puede escribir
function cifras(tr, o){
  const va = vari(o.v, o.w), inc = vari(o.imp, o.v), d = o.imp - o.v;
  tr.append(el("td","n", eur(o.w)), el("td","n", eur(o.v)), el("td","n" + cls(va), pct(va)));
  const tp = el("td","n"), ti = el("td","n");
  if (o.nivel && ed()){
    const campo = (tipo, val, cl) => { const ip = el("input","pv-in " + cl + (o.l ? o.l.tipo === tipo ? " pv-fijo" : "" : " pv-sin")); ip.inputMode = "decimal"; ip.autocomplete = "off"; ip.dataset.k = `pv-${tipo}-${o.nivel}-${o.clave}`; ip.value = val;
      ip.setAttribute("aria-label", `${tipo === "p" ? "Incremento en %" : "Presupuesto en euros"} de ${o.nom}`); ip.title = o.l ? o.l.tipo === tipo ? "Escrito aquí. Vacío = sin fijar" : "Calculado con lo que has escrito al lado" : o.nivel === "cliente" ? "Sin fijar: crece como su agente" : "Sin fijar";
      ip.addEventListener("focus", () => ip.select()); ip.addEventListener("keydown", e => { if (e.key === "Enter") ip.blur(); });
      ip.addEventListener("change", () => { const n = numero(ip.value); if (n == null){ guardar(o.nivel, o.clave, null); return; } if (isNaN(n) || (tipo === "p" && n < -100) || (tipo === "i" && n < 0)){ toast("No es un número válido"); render(); return; } guardar(o.nivel, o.clave, tipo, n); });
      return ip; };
    if (o.v > 0 && o.nivel !== "nuevos") tp.append(campo("p", inc == null ? "" : dec(inc * 100, 2), "pv-pc")); ti.append(campo("i", o.nivel === "nuevos" && !o.l ? "" : mil(o.imp), "pv-eu"));
  } else { tp.textContent = pct(inc); tp.className += cls(inc); ti.textContent = eur(o.imp); }
  tr.append(tp, ti, el("td","n" + (Math.abs(d) < .5 ? "" : cls(d)), dif(d)));
}
function celdaNota(tr, nv, clave, nom){
  const L = V.m.com.get(kl(nv, clave)) || [], td = el("td","l"), b = boton(L.length ? `Notas (${L.length})` : "Añadir", () => dlgNotas(nv, clave, nom), "pv-nota" + (L.length ? " pv-con" : ""));
  if (!L.length && !puede()) { tr.append(td); return; } if (L.length) b.title = L[L.length - 1].texto; td.append(b); tr.append(td);
}
const enlace = (nom, fn) => { const b = boton(nom, e => { e.stopPropagation(); fn(); }, "pv-lnk"); b.title = "Ver la evolución mensual"; return b; };
function arbol(box){
  const M = V.m, qq = norm(V.q.trim()), casa = e => !qq || norm(e.nom + " " + e.del).includes(qq) || e.xs.some(c => norm(c.nom + " " + c.c + (e.grs ? " " + c.g : "")).includes(qq));
  const L = M.ent.filter(e => casa(e) && (!V.sinFijar || (!e.l && e.nivel !== "pend"))); if (!L.length){ box.append(el("div","card empty","Nada con esos filtros.")); return; }
  const G = new Map(); for (const e of L){ if (!G.has(e.del)) G.set(e.del, []); G.get(e.del).push(e); }
  const GR = [...G].sort((x, y) => (x[0] === "") - (y[0] === "") || x[0].localeCompare(y[0], "es"));
  const bar = el("div","mc-bar"); const f = (a, b) => () => { for (const [d] of GR) V.tog.set("d|" + d, a); for (const e of L) V.tog.set(e.k, b); render(); };
  bar.append(boton("Desplegar todo", f(true, true)), boton("Ver grupos y agentes", f(true, false)), boton("Agrupar todo", f(false, false))); box.append(bar);
  const { w, b } = cabTabla(COLS(M));
  const chev = (td, k, open) => { const t = boton(open ? "▾" : "▸", e => { e.stopPropagation(); V.tog.set(k, !open); render(); }, "pto-tog"); t.setAttribute("aria-expanded", String(open)); t.setAttribute("aria-label", open ? "Agrupar" : "Desplegar"); td.append(t); };
  for (const [d, xs] of GR){
    const kd = "d|" + d, open = V.tog.has(kd) ? V.tog.get(kd) : true, tr = el("tr","mz-gcab"), td = el("td","l"), nom = d || "Sin delegado";
    chev(td, kd, open); td.append(el("b",null, nom), el("span","mz-n", ` · ${plural(xs.length, "línea", "líneas")}`)); tr.append(td); cifras(tr, { v:suma(xs, "v"), w:suma(xs, "w"), imp:suma(xs, "imp") }); celdaNota(tr, "delegado", d || "-", nom);
    tr.addEventListener("click", e => { if (!e.target.closest("button")){ V.tog.set(kd, !open); render(); } }); b.append(tr);
    if (open) for (const nv of ["grupo","agente","pend"]){
      const ys = xs.filter(e => (e.nivel === "resto_grupos" ? "grupo" : e.nivel) === nv).sort((a, b) => !!a.grs - !!b.grs); if (!ys.length) continue;
      const ts = el("tr","pv-sub"), t0 = el("td","l pv-n1", { grupo:"Grupos", agente:"Agentes", pend:"Grupos pendientes de decidir" }[nv]); ts.append(t0); cifras(ts, { v:suma(ys, "v"), w:suma(ys, "w"), imp:suma(ys, "imp") }); ts.append(el("td")); b.append(ts);
      for (const e of ys) filaEnt(b, e, chev, qq);
    }
  }
  const tt = el("tr","wk"); tt.append(el("td","l", qq || V.sinFijar ? "Total de lo que se ve" : "Total")); cifras(tt, { v:suma(L, "v"), w:suma(L, "w"), imp:suma(L, "imp") }); celdaNota(tt, "total", "-", "Total"); b.append(tt);
  box.append(w, el("p","hint", `Demanda = pedidos netos. Escribe el % o el importe: lo último que escribas manda (en negrita) y calcula lo otro; si lo borras, queda sin fijar. Un grupo o agente sin fijar cuenta como en ${M.b}; un cliente sin fijar crece como su agente. Los grupos pendientes de decidir no llevan objetivo hasta que se definen en Maestro datos. Pulsa un nombre para ver su evolución mensual.`));
}
function filaEnt(b, e, chev, qq){
  const M = V.m, ag = e.nivel === "agente" || !!e.grs, open = ag && V.tog.has(e.k) ? V.tog.get(e.k) : false, tr = el("tr", e.nivel === "pend" ? "mc-det" : e.l || !e.v ? "" : "mz-sin"), td = el("td","l pv-n2");
  if (ag) chev(td, e.k, open); else td.append(el("span","pv-hue")); td.append(enlace(e.nom, () => meses(e.nom, e.xs)));
  const nc = conDemanda(e.xs).length; if (e.grs) td.append(el("small","mz-n", ` · ${plural(e.grs.length, "grupo", "grupos")}`));
  if (nc){ const bc = boton(plural(nc, "cliente", "clientes"), () => dlgClientes(e), "pv-nota pv-mv"); bc.title = "Ver todos sus clientes, con su consumo y el código de agente que los trae"; td.append(bc); }
  if (e.baja) td.append(el("small","md-av"," · de baja")); if (e.aviso) { const s = el("small", e.aviso.mal ? "pv-rojo" : "md-av", e.aviso.mal ? " · no cuadra" : " · revisar el resto"); s.title = e.aviso.t; td.append(s); }
  tr.append(td); cifras(tr, e.nivel === "pend" ? { v:e.v, w:e.w, imp:e.imp } : e); celdaNota(tr, nvNota(e), e.clave, e.nom); b.append(tr); if (!open) return;
  if (e.grs){ for (const g of e.grs){ const t = el("tr","mc-det"), n = el("td","l pv-n3"), va = vari(g.v, g.w), k = conDemanda(g.xs).length; n.append(enlace(g.g, () => meses(g.g, g.xs)), el("small","mz-n", ` · ${plural(k, "cliente", "clientes")} · ${e.v > 0 ? dec(g.v / e.v * 100) : 0} % del resto`));
      t.append(n, el("td","n", eur(g.w)), el("td","n", eur(g.v)), el("td","n" + cls(va), pct(va)), el("td"), el("td"), el("td"), el("td")); b.append(t); }
    const th = el("tr"), tq = el("td","l pv-n3 mz-n","Para presupuestar uno aparte, cámbialo a «Por grupo» en Maestro datos › Estructura comercial."); tq.colSpan = 8; th.append(tq); b.append(th); return; }
  pedirCodigos(e.xs).then(hay => { if (hay) render(); });
  // qué clientes salen: opciones con cuántos serían y cuánto pesan
  const tc = el("tr","pv-cfg"), tdc = el("td","l"); tdc.colSpan = 8; const cx = el("div","pv-ops"); cx.append(el("span",null,"Clientes que pesan al menos:"));
  const us = [...new Set([...UMB, ...(e.umbral < NOREP ? [e.umbral] : [])])].sort((x, y) => x - y);
  for (const u of us){ const r = e.xs.filter(c => relevante(c, e.v, u)), p = e.v > 0 ? suma(r, "v") / e.v : 0, o = boton("", () => guardarAjuste(e, { umbral:u }), "pv-op"); o.append(el("b",null, dec(u, 2) + " %"), el("small",null, r.length ? `${plural(r.length, "cliente", "clientes")} · ${dec(p * 100, 0)} %` : "ninguno")); o.setAttribute("aria-pressed", String(e.umbral === u)); o.disabled = !ed(); o.title = "Clientes que saldrían y su peso en la demanda del agente"; cx.append(o); }
  const no = boton("", () => guardarAjuste(e, { umbral:NOREP }), "pv-op"); no.append(el("b",null,"No repartir"), el("small",null,"solo el agente")); no.setAttribute("aria-pressed", String(e.umbral >= NOREP)); no.disabled = !ed(); cx.append(no);
  if (ed()){ const l = el("label","pv-otro"); l.append(document.createTextNode("Otro: "), campoUmbral(e.umbral, n => guardarAjuste(e, { umbral:n }), "pv-u-" + e.clave), document.createTextNode(" %")); cx.append(l);
    if (e.propio) cx.append(boton(`Usar el general (${V.d.pres.umbral >= NOREP ? "no repartir" : dec(+V.d.pres.umbral, 2) + " %"})`, () => guardarAjuste(e, { umbral:null }))); }
  tdc.append(cx); tc.append(tdc); b.append(tc);
  for (const c of e.rel){
    const t = el("tr"), n = el("td","l pv-n3"); n.append(enlace(c.nom, () => meses(c.nom, [c])), el("small","mz-n", ` (${c.c})${c.g === NOG ? "" : " · " + c.g} · ${e.v > 0 ? dec(c.v / e.v * 100) : 0} %${codTxt(c)}`));
    if (ed()){ const x = boton("Al resto", () => guardarAjuste(e, { incluir:(e.aj.incluir || []).filter(k => k !== c.c), excluir: relevante(c, e.v, e.umbral) ? [...new Set([...(e.aj.excluir || []), c.c])] : (e.aj.excluir || []).filter(k => k !== c.c) }), "pv-nota pv-mv"); x.title = "Pasar este cliente a «Resto de clientes»"; n.append(x); }
    t.append(n); cifras(t, { ...c, nivel:"cliente", clave:c.c }); celdaNota(t, "cliente", c.c, c.nom); b.append(t);
  }
  const tn = el("tr"); tn.append(el("td","l pv-n3","Clientes nuevos")); cifras(tn, { nivel:"nuevos", clave:e.clave, nom:"clientes nuevos de " + e.nom, l:e.nuevos.l, v:0, w:0, imp:e.nuevos.imp }); tn.children[1].textContent = tn.children[2].textContent = ""; celdaNota(tn, "nuevos", e.clave, "Clientes nuevos de " + e.nom); b.append(tn);
  const kr = "r|" + e.clave, ab = !!V.tog.get(kr), R = e.resto, t = el("tr","pv-resto"), n = el("td","l pv-n3");
  if (R.xs.length) chev(n, kr, ab); n.append(R.xs.length ? enlace("Resto de clientes", () => meses(`${e.nom}: resto de clientes`, R.xs)) : document.createTextNode("Resto de clientes"), el("small","mz-n", ` · ${plural(R.xs.length, "cliente", "clientes")} · la diferencia`));
  t.append(n); cifras(t, R); celdaNota(t, "resto", e.clave, "Resto de clientes de " + e.nom); b.append(t);
  if (e.aviso){ const ta = el("tr"), tx = el("td","l pv-n3 " + (e.aviso.mal ? "pv-rojo" : "pv-ambar"), e.aviso.t); tx.colSpan = 8; ta.append(tx); b.append(ta); }
  if (ab){ const max = 40, todo = V.tog.get("t|" + e.clave), vis = (todo ? R.xs : R.xs.slice(0, max));
    for (const c of vis){ const tr2 = el("tr","mc-det"), nn = el("td","l pv-n4"); nn.append(enlace(c.nom, () => meses(c.nom, [c])), el("small","mz-n", ` (${c.c})${c.g === NOG ? "" : " · " + c.g}${codTxt(c)}`));
      if (ed()){ const x = boton("Separar", () => guardarAjuste(e, { excluir:(e.aj.excluir || []).filter(k => k !== c.c), incluir: relevante(c, e.v, e.umbral) ? e.aj.incluir || [] : [...new Set([...(e.aj.incluir || []), c.c])] }), "pv-nota pv-mv"); x.title = "Ponerle su propio objetivo"; nn.append(x); }
      const va = vari(c.v, c.w); tr2.append(nn, el("td","n", eur(c.w)), el("td","n", eur(c.v)), el("td","n" + cls(va), pct(va)), el("td"), el("td"), el("td"), el("td")); b.append(tr2); }
    if (vis.length < R.xs.length){ const tm = el("tr"), tq = el("td","l pv-n4"); tq.colSpan = 8; tq.append(boton(`Ver los ${R.xs.length - vis.length} restantes`, () => { V.tog.set("t|" + e.clave, true); render(); })); tm.append(tq); b.append(tm); } }
}

// ---------- Por mercado y por grupo: el mismo presupuesto, repartido por cliente ----------
function filasResumen(vista){
  const m = new Map(), pon = k => { if (!m.has(k)) m.set(k, { k, v:0, w:0, imp:0, xs:[] }); return m.get(k); };
  for (const e of V.m.ent) for (const r of e.rep){ const o = pon(r.esp || (vista === "mercado" ? r.c.pais : r.c.g === NOG ? "Sin grupo (NOGRUPO)" : r.c.g)); o.imp += r.imp; if (r.c){ o.v += r.c.v; o.w += r.c.w; o.xs.push(r.c); } }
  return [...m.values()].sort((a, b) => (a.k[0] === "(") - (b.k[0] === "(") || b.v - a.v || b.imp - a.imp);
}
function resumen(box, vista){
  const M = V.m, L = filasResumen(vista), { w, b } = cabTabla([[vista === "mercado" ? "Mercado" : "Grupo","l"], ...COLS(M).slice(1, 7).map(([t, c]) => [t, c]), ["% del total","n"]]);
  for (const o of L){ const tr = el("tr"), td = el("td","l"); td.append(o.xs.length ? enlace(o.k, () => meses(o.k, o.xs)) : document.createTextNode(o.k)); tr.append(td); cifras(tr, o); tr.append(el("td","n", M.t.imp ? dec(o.imp / M.t.imp * 100) + " %" : "")); b.append(tr); }
  const tt = el("tr","wk"); tt.append(el("td","l","Total")); cifras(tt, M.t); tt.append(el("td","n","100 %")); b.append(tt);
  box.append(w, el("p","hint", `Mismo presupuesto que «Por delegado». Los clientes con objetivo propio van con el suyo; lo demás se reparte según la demanda de ${M.b}. ${vista === "mercado" ? "Mercado: país de los últimos pedidos del cliente. " : ""}Los clientes nuevos van en su propia línea.`));
}

// ---------- Evolución mensual (la misma ventana que el Análisis de la demanda) ----------
async function meses(nom, xs){
  const M = V.m, v = ventanaMeses(nom); const r = await cm().rpc("pv_meses", { p_anio:M.b, p_cuentas:xs.map(c => c.c) });
  if (r.error) v.error("No se ha podido leer la evolución: " + errTxt(r.error)); else v.pinta(r.data.meses, M.b, r.data.hasta);
}

// ---------- Clientes de un agente o grupo, con el código de agente de AX que los trae ----------
const conDemanda = xs => xs.filter(c => Math.abs(c.v) >= .5 || Math.abs(c.w) >= .5);
const codTxt = c => V.cod.get(c.c) ? ` · ${V.cod.get(c.c)}` : "";
// Lee los códigos que falten (de 150 en 150, por el largo de la dirección). Devuelve si ha llegado algo nuevo
async function pedirCodigos(xs){
  const f = conDemanda(xs).map(c => c.c).filter(k => !V.codPed.has(k)); if (!f.length) return false; f.forEach(k => V.codPed.add(k));
  const tr = []; for (let i = 0; i < f.length; i += 150) tr.push(f.slice(i, i + 150));
  const R = await Promise.all(tr.map(t => cm().from("clientes_agente_g").select("cliente_id,agente_cod").in("cliente_id", t)));
  R.forEach((r, i) => { if (r.error){ console.error(r.error); tr[i].forEach(k => V.codPed.delete(k)); } else for (const x of r.data || []) if (x.agente_cod) V.cod.set(x.cliente_id, x.agente_cod); });
  const er = R.find(r => r.error); if (er) toast("No se han podido leer todos los códigos de agente: " + errTxt(er.error)); return R.some(r => r.data && r.data.length);
}
async function pedirNombres(){ if (V.nomCod) return; const r = await cm().rpc("agentes_lista", {}); if (r.error) console.error(r.error); else V.nomCod = new Map((r.data || []).map(x => [x.agente, x])); }
async function dlgClientes(e){
  const M = V.m, dlg = dialogo("dlgPvCl"), S = { q:"", vista:e.grs ? "lista" : "codigo", tog:new Map() }, cuerpo = el("div"), cab = el("div","cie-dlgh"), L0 = conDemanda(e.xs); dlg.classList.remove("mz-dlgp"); dlg.classList.add("pv-cldlg");
  cab.append(el("h2",null,`Clientes de ${e.nom}${e.grs && e.del ? ` (${e.del})` : ""}`), boton("Cerrar", () => dlg.close())); dlg.append(cab, cuerpo); cuerpo.append(el("div","card empty","Cargando…")); dlg.showModal();
  await Promise.all([pedirCodigos(L0), pedirNombres()]);
  const nomC = k => { const x = V.nomCod && V.nomCod.get(k); return x ? x.nombre || "" : ""; }, mano = k => { const x = V.nomCod && V.nomCod.get(k); return !!(x && x.grupo && limpio(x.grupo).toUpperCase() === e.clave); };
  const pinta = () => {
    const foco = document.activeElement === cuerpo.querySelector("input") && document.activeElement.selectionStart; cuerpo.textContent = "";
    const qq = norm(S.q.trim()), L = L0.filter(c => !qq || norm(`${c.nom} ${c.c} ${c.g} ${V.cod.get(c.c) || ""}`).includes(qq)).sort((a, b) => b.v - a.v || b.w - a.w), GR = new Map();
    for (const c of L){ const k = V.cod.get(c.c) || ""; if (!GR.has(k)) GR.set(k, []); GR.get(k).push(c); }
    const K = [...GR].sort((a, b) => suma(b[1], "v") - suma(a[1], "v"));
    const bar = el("div","ctrl mz-top"), sv = el("div","seg"), q = el("input","mz-q"), acc = el("div","acc");
    for (const [x, t] of [["codigo","Por código de agente"],["lista","Lista"]]){ const b = boton(t, () => { S.vista = x; pinta(); }, ""); b.setAttribute("aria-pressed", String(S.vista === x)); sv.append(b); }
    q.type = "search"; q.placeholder = "Cliente, código o grupo"; q.value = S.q; q.addEventListener("input", () => { S.q = q.value; pinta(); });
    acc.append(boton("Exportar a Excel", () => exportarClientes(e, L, nomC))); bar.append(sv, q);
    if (S.vista === "codigo"){ const f = a => () => { for (const [k] of K) S.tog.set(k, a); pinta(); }; bar.append(boton("Desplegar todo", f(true)), boton("Agrupar todo", f(false))); } bar.append(acc); cuerpo.append(bar);
    if (!L.length) cuerpo.append(el("div","card empty","Ningún cliente con esos filtros."));
    else {
      const cod = S.vista === "codigo", { w, b } = cabTabla([["Cliente","l"],["Grupo","l"], ...(cod ? [] : [["Código de agente","l"]]), [`Demanda ${M.a}`,"n pv-imp"],[`Demanda ${M.b}`,"n pv-imp"],["Variación","n"],[e.nivel === "agente" ? "% del agente" : e.grs ? "% del resto" : "% del grupo","n"]]);
      const nums = (tr, v, x) => { const va = vari(v, x); tr.append(el("td","n", eur(x)), el("td","n", eur(v)), el("td","n" + cls(va), pct(va)), el("td","n", e.v > 0 ? dec(v / e.v * 100) + " %" : "")); };
      const fila = c => { const tr = el("tr"), n = el("td","l" + (cod ? " pv-n2" : "")); n.append(document.createTextNode(c.nom), el("small","mz-n", ` (${c.c})`)); if (c.man) n.append(el("small","md-av"," · agente puesto a mano")); tr.append(n, el("td","l", c.g === NOG ? "" : c.g)); if (!cod){ const k = V.cod.get(c.c) || "", t = el("td","l mz-cod", k || "—"); t.title = nomC(k); tr.append(t); } nums(tr, c.v, c.w); b.append(tr); };
      if (cod) for (const [k, xs] of K){ const open = qq ? true : S.tog.has(k) ? S.tog.get(k) : true, tr = el("tr","mz-gcab"), td = el("td","l"), nm = nomC(k); td.colSpan = 2;
        td.append(el("span","chev", open ? "▾ " : "▸ "), el("b",null, k || "Sin código en AX"), el("span","mz-n", `${nm ? " · " + nm : ""} · ${plural(xs.length, "cliente", "clientes")}`)); if (e.nivel === "agente" && mano(k)) td.append(el("small","md-av"," · código agrupado a mano"));
        tr.append(td); nums(tr, suma(xs, "v"), suma(xs, "w")); tr.addEventListener("click", () => { S.tog.set(k, !open); pinta(); }); b.append(tr); if (open) xs.forEach(fila); }
      else L.forEach(fila);
      const tt = el("tr","wk"), t0 = el("td","l", `${qq ? "Total de lo que se ve" : "Total"} · ${plural(L.length, "cliente", "clientes")}`); t0.colSpan = cod ? 2 : 3; tt.append(t0); nums(tt, suma(L, "v"), suma(L, "w")); b.append(tt); w.classList.add("pv-clw"); cuerpo.append(w);
      cuerpo.append(el("p","hint", `Clientes con pedidos en ${M.a} o ${M.b}. Código: el que tiene hoy el cliente en AX.${e.nivel === "agente" ? " Las tiendas de los grupos que se presupuestan «Por grupo» no están aquí, sino en su grupo. Para cambiar un código o un cliente de agente: Maestro datos › Gestión de agentes." : ""}`));
    }
    if (foco !== false){ const i = cuerpo.querySelector("input"); i.focus(); i.setSelectionRange(foco, foco); }
  };
  if (dlg.open) pinta();
}
async function exportarClientes(e, L, nomC){
  const M = V.m, wb = XLSX.utils.book_new(), r2 = v => Math.round(v * 100) / 100, ws = sheet([["Código cliente","Cliente","Grupo","Código de agente","Nombre del código en AX",`Demanda ${M.a} (€)`,`Demanda ${M.b} (€)`,"Variación"], ...L.map(c => { const k = V.cod.get(c.c) || ""; return [c.c, c.nom, c.g, k, nomC(k), r2(c.w), r2(c.v), null]; }), ["Total","","","","",r2(suma(L, "w")),r2(suma(L, "v")),null]], [14,44,20,18,30,18,18,12]);
  for (let i = 2; i <= L.length + 2; i++){ const a = ws["F" + i], b = ws["G" + i], tot = i === L.length + 2; for (const c of "FG") if (ws[c + i]){ ws[c + i].z = "#,##0"; if (tot) ws[c + i].f = `SUM(${c}2:${c}${i - 1})`; } if (a && a.v > 0) ws["H" + i] = { t:"n", f:`G${i}/F${i}-1`, v:b.v / a.v - 1, z:"0.0%" }; }
  XLSX.utils.book_append_sheet(wb, ws, "Clientes"); await saveXlsx(wb, `Clientes_${e.nom.replace(/[^\wáéíóúñÁÉÍÓÚÑ -]/g, "").trim()}_${M.b}_${stamp()}.xlsx`);
}

// ---------- Diálogos ----------
function dialogo(id){ let d = document.getElementById(id); if (d) d.remove(); d = el("dialog","crm-dlg mz-dlg mz-dlgp"); d.id = id; document.body.append(d); d.addEventListener("close", () => d.remove()); return d; }
function dlgNombre(modo){
  const p = V.d && V.d.pres, dlg = dialogo("dlgPvN"), f = el("form","mz-form"), n = el("input"), a = el("input"), T = { nuevo:["Nuevo presupuesto","Crear"], copiar:["Duplicar presupuesto","Duplicar"], nombre:["Cambiar nombre","Guardar"] }[modo]; f.noValidate = true;
  const h = new Date(), l1 = el("label",null,"Año"), l2 = el("label",null,"Nombre"); a.inputMode = "numeric"; a.value = h.getMonth() >= 9 ? h.getFullYear() + 1 : h.getFullYear(); n.value = modo === "copiar" ? p.nombre + " (copia)" : modo === "nombre" ? p.nombre : ""; n.placeholder = "Por ejemplo, Objetivos 2027"; l1.append(a); l2.append(n);
  dlg.append(el("h2",null,T[0]), el("p","sub", modo === "nuevo" ? "Parte de la demanda del año anterior y de la estructura comercial del Maestro datos." : modo === "copiar" ? `Copia todas las cifras y notas de «${p.nombre}», para probar otro escenario.` : ""));
  const ok = el("button","btn small primary",T[1]), bts = el("div","fc-bts mz-bts"); ok.type = "submit"; bts.append(boton("Cancelar", () => dlg.close()), ok); if (modo === "nuevo") f.append(l1); f.append(l2, bts); dlg.append(f);
  f.addEventListener("submit", async e => { e.preventDefault(); const v = limpio(n.value), y = +a.value; if (!v){ toast("Escribe un nombre"); n.focus(); return; } if (modo === "nuevo" && !(y >= 2024 && y <= 2100)){ toast("Escribe el año"); a.focus(); return; } ok.disabled = true;
    const r = modo === "nuevo" ? await cm().from("pv_presupuestos").insert({ anio:y, nombre:v }).select("id").single() : modo === "copiar" ? await cm().rpc("pv_copiar", { p_id:p.id, p_nombre:v }) : await cm().from("pv_presupuestos").update({ nombre:v }).eq("id", p.id);
    if (r.error){ ok.disabled = false; toast(r.error.code === "23505" || /duplicate key/.test(r.error.message) ? "Ya hay un presupuesto con ese nombre en ese año" : "No se ha podido guardar: " + errTxt(r.error)); return; }
    dlg.close(); if (modo === "nuevo") V.id = r.data.id; else if (modo === "copiar") V.id = r.data; V.d = null; await cargarLista(); });
  dlg.showModal(); n.focus();
}
async function eliminar(){ const p = V.d.pres; if (!confirm(`¿Eliminar el presupuesto «${p.nombre}» de ${p.anio}, con todas sus cifras y notas? No se puede deshacer.`)) return;
  const r = await cm().from("pv_presupuestos").delete().eq("id", p.id); if (r.error){ toast("No se ha podido eliminar: " + errTxt(r.error)); return; } toast("Eliminado"); V.id = null; V.d = null; cargarLista(); }
async function aprobar(si){
  const M = V.m, p = V.d.pres, h = M.hasta || "", mal = M.ent.filter(e => e.aviso && e.aviso.mal).length;
  const t = si ? `Al aprobar «${p.nombre}» se guardan la demanda de ${M.b} y la estructura comercial de hoy, y ya no se puede cambiar (se puede reabrir).` + (h.slice(5) < "12-31" ? `\n\n· ${M.b} no está cerrado: hay pedidos hasta el ${h.slice(8,10)}/${h.slice(5,7)}.` : "") + (M.sf.length ? `\n· ${plural(M.sf.length, "línea sin fijar", "líneas sin fijar")}: contarán como en ${M.b}.` : "") + (M.pend.length ? `\n· ${plural(M.pend.length, "grupo pendiente", "grupos pendientes")} de decidir: contarán como en ${M.b}.` : "") + (mal ? `\n· ${plural(mal, "agente no cuadra", "agentes no cuadran")} con sus clientes.` : "") + "\n\n¿Aprobar?" : `Al reabrir «${p.nombre}» se vuelve a calcular con la demanda y la estructura actuales. ¿Reabrir?`;
  if (!confirm(t)) return; const r = await cm().rpc("pv_aprobar", { p_id:p.id, p_si:si }); if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); return; } toast(si ? "Presupuesto aprobado" : "Presupuesto reabierto"); V.d = null; cargarLista();
}
function dlgNotas(nv, clave, nom){
  const dlg = dialogo("dlgPvC"), pinta = () => {
    dlg.textContent = ""; dlg.append(el("h2",null,`Notas: ${nom}`)); const L = V.m.com.get(kl(nv, clave)) || [];
    if (!L.length) dlg.append(el("p","sub","Anota por qué se presupuesta esta cifra: proyectos, clientes que entran o se van, tarifas, acuerdos…"));
    for (const c of L){ const d = el("div","pv-com"), h = el("div","pv-comh"); h.append(el("span",null, `${c.autor || ""} · ${fecha(c.creado_en)}`)); if (puede()) h.append(boton("Quitar", async () => { if (!confirm("¿Quitar esta nota?")) return; const r = await cm().from("pv_comentarios").delete().eq("id", c.id); if (r.error){ toast("No se ha podido quitar: " + errTxt(r.error)); return; } V.d.comentarios = V.d.comentarios.filter(x => x.id !== c.id); calcular(); render(); pinta(); }, "pv-nota")); d.append(h, el("p",null,c.texto)); dlg.append(d); }
    const bts = el("div","fc-bts mz-bts"); bts.append(boton("Cerrar", () => dlg.close()));
    if (puede()){ const t = el("textarea"); t.rows = 3; t.placeholder = "Escribe una nota"; t.setAttribute("aria-label","Nota"); const ok = boton("Guardar nota", async () => { const v = t.value.trim(); if (!v){ t.focus(); return; } ok.disabled = true;
        const r = await cm().from("pv_comentarios").insert({ presupuesto_id:V.d.pres.id, nivel:nv, clave, texto:v }).select("id,nivel,clave,texto,autor,creado_en").single(); if (r.error){ ok.disabled = false; toast("No se ha podido guardar: " + errTxt(r.error)); return; }
        V.d.comentarios = [...V.d.comentarios, r.data]; calcular(); render(); toast("Nota guardada"); dlg.close(); }, "btn small primary"); bts.append(ok); dlg.append(t, bts); setTimeout(() => t.focus(), 0); } else dlg.append(bts); };
  pinta(); dlg.showModal();
}

const ORD = { grupo:0, resto_grupos:1, agente:2, pend:3 };
// ---------- Excel: detalle por niveles, con las variaciones en fórmula ----------
async function exportar(){
  const M = V.m, p = V.d.pres, wb = XLSX.utils.book_new(), r2 = v => Math.round(v * 100) / 100;
  const nota = (n, c) => (M.com.get(kl(n, c)) || []).map(x => x.texto).join(" | ");
  const hoja = (nombre, prim, filas) => {   // filas: [texto, w, v, imp, nota, nivel de esquema, estilo]
    const ws = sheet([[prim, `Demanda ${M.a} (€)`, `Demanda ${M.b} (€)`, "Variación", "Incremento", `Presupuesto ${M.anio} (€)`, "Aumento (€)", "Notas"], ...filas.map(f => ["  ".repeat(f[5]) + f[0], r2(f[1]), r2(f[2]), null, null, r2(f[3]), null, f[4] || ""])], [48,18,18,12,12,20,18,60]);
    filas.forEach((f, i) => { const r = i + 2, pon = (c, fx, v, z) => { ws[c + r] = { t:"n", f:fx, v, z }; };
      if (f[1] > 0) pon("D", `C${r}/B${r}-1`, f[2] / f[1] - 1, "0.0%"); if (f[2] > 0) pon("E", `F${r}/C${r}-1`, f[3] / f[2] - 1, "0.0%"); pon("G", `F${r}-C${r}`, r2(f[3] - f[2]), "#,##0"); for (const c of "BCF") if (ws[c + r]) ws[c + r].z = "#,##0"; if (f[6]) estiloFila(ws, r - 1, f[6]); });
    ws["!rows"] = [{}, ...filas.map(f => f[5] ? { level:f[5], hidden:f[5] > 1 } : {})]; ws["!outline"] = { above:true }; XLSX.utils.book_append_sheet(wb, ws, nombre); };
  const F = [], G = new Map(); for (const e of M.ent){ if (!G.has(e.del)) G.set(e.del, []); G.get(e.del).push(e); }
  for (const [d, xs] of [...G].sort((x, y) => (x[0] === "") - (y[0] === "") || x[0].localeCompare(y[0], "es"))){
    F.push([d || "Sin delegado", suma(xs, "w"), suma(xs, "v"), suma(xs, "imp"), nota("delegado", d || "-"), 0, "tot"]);
    for (const e of [...xs].sort((x, y) => ORD[x.nivel] - ORD[y.nivel])){
      F.push([e.nivel === "grupo" ? "Grupo " + e.nom : e.nivel === "pend" ? `Grupo ${e.nom} (pendiente de decidir)` : e.nom, e.w, e.v, e.imp, nota(nvNota(e), e.clave), 1]);
      if (e.grs) for (const g of e.grs) F.push(["Grupo " + g.g, g.w, g.v, e.rep.reduce((s, r) => s + (r.c && r.c.g === g.g ? r.imp : 0), 0), "", 2]);
      if (e.nivel === "agente" && (e.rel.length || e.nuevos.imp)){ for (const c of e.rel) F.push([`${c.nom} (${c.c})`, c.w, c.v, c.imp, nota("cliente", c.c), 2]); if (e.nuevos.imp) F.push(["Clientes nuevos", 0, 0, e.nuevos.imp, nota("nuevos", e.clave), 2]); F.push(["Resto de clientes", e.resto.w, e.resto.v, e.resto.imp, nota("resto", e.clave), 2]); }
    }
  }
  const T = ["Total", M.t.w, M.t.v, M.t.imp, nota("total", "-"), 0, "tot"]; F.push(T); hoja("Presupuesto", "Delegado, grupo, agente o cliente", F);
  for (const [k, t] of [["mercado","Por mercado"],["grupo","Por grupo"]]) hoja(t, k === "mercado" ? "Mercado" : "Grupo", [...filasResumen(k).map(o => [o.k, o.w, o.v, o.imp, "", 0]), T]);
  await saveXlsx(wb, `Presupuesto_ventas_${p.anio}_${p.nombre.replace(/[^\wáéíóúñÁÉÍÓÚÑ -]/g, "")}_${stamp()}.xlsx`);
}
