// APP B10 · Comercial › Maestro datos › Estructura comercial
// De qué delegado cuelga cada grupo, agente y cliente. Es la base del presupuesto de ventas:
//  · Grupos: si el grupo entra en el presupuesto como grupo o por sus agentes, y su delegado. NOGRUPO va siempre por agentes.
//  · Agentes: delegado de cada agente («Delegado APP» del análisis de la demanda), bajas y agentes nuevos que no están en AX.
//  · Clientes: agente de cada cliente. Los que no tienen, o tienen uno de baja, se pasan a un agente activo o a un delegado.
// Se marcan filas y se asignan con el panel de la derecha.
// Datos: comercial.estructura_comercial(anio), grupos_comerciales, agentes_estado, clientes_agente_manual (migración 96),
// delegados y agentes_delegado (migración 78).
import { sb, render, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const NOG = "NOGRUPO", SINAG = "SIN AGENTE", SIN = "", MAX = 60;
// Año de la demanda que se enseña: el que sirve de base al presupuesto (de octubre a diciembre, el año en curso; si no, el anterior)
const anioBase = () => { const h = new Date(); return h.getMonth() >= 9 ? h.getFullYear() : h.getFullYear() - 1; };
const E = { peq:"10.000", d:null, loading:false, error:null, guardando:false, sub:"grupos", q:"", sel:new Set(), tog:new Map(), todo:new Set(), qa:"",
            fg:"todos", fa:"todos", fc:"todos", conDem:true };

const nf = v => String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const eur = v => v == null || !isFinite(v) ? "" : (Math.round(v) < 0 ? "-" : "") + nf(v) + " €";
const pct = (a, b) => b ? (a / b * 100).toLocaleString("es-ES", { maximumFractionDigits:1 }) + " %" : "";
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const limpio = s => String(s || "").trim().replace(/\s+/g, " ");
const clave = s => limpio(s).toUpperCase();
const suma = (xs, k) => xs.reduce((s, x) => s + x[k], 0);
const plural = (n, a, b) => `${n.toLocaleString("es-ES")} ${n === 1 ? a : b}`;
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /estructura_comercial|grupos_comerciales|agentes_estado|clientes_agente_manual|clientes_asignar_agente|does not exist|schema cache/i.test(errTxt(e));
const boton = (t, fn, cl = "btn small") => { const b = el("button", cl, t); b.type = "button"; b.addEventListener("click", fn); return b; };

async function cargar(){
  E.loading = true; E.error = null;
  const r = await cm().rpc("estructura_comercial", { p_anio:anioBase() });
  if (r.error){ console.error(r.error); E.error = r.error; E.d = null; }
  else preparar(r.data);
  E.loading = false; render();
}
const recargar = async () => { const r = await cm().rpc("estructura_comercial", { p_anio:anioBase() }); if (r.error) toast("No se han podido releer los datos: " + errTxt(r.error)); else preparar(r.data); };

// Al cambiar agentes o clientes desde Gestión de agentes, se vuelve a leer
export const olvidarEstructura = () => { E.d = null; E.sel.clear(); };
// Junta clientes, agentes y grupos
function preparar(x){
  const D = { anio:x.anio, delegados:x.delegados || [] };
  D.ag = new Map((x.agentes || []).map(a => [a.agente, { ...a, k:a.agente, codigos:a.codigos || [], xs:[], v:0, w:0 }]));
  D.cfg = new Map((x.grupos || []).map(g => [g.grupo, g]));
  D.gr = new Map();
  D.cl = (x.clientes || []).map(c => ({ ...c, k:c.c, v:+c.v || 0, w:+c.w || 0, ag:c.ag || SIN, g:c.g || NOG }));
  for (const c of D.cl){
    if (!D.gr.has(c.g)) D.gr.set(c.g, { k:c.g, xs:[], v:0, w:0, modo:null, delegado:null, ...(D.cfg.get(c.g) || {}) });
    const g = D.gr.get(c.g); g.xs.push(c); g.v += c.v; g.w += c.w;
    const a = D.ag.get(c.ag); if (a){ a.xs.push(c); a.v += c.v; a.w += c.w; }
  }
  for (const g of D.gr.values()){
    const m = new Map(); for (const c of g.xs){ if (!m.has(c.ag)) m.set(c.ag, { ag:c.ag, v:0, w:0, n:0 }); const o = m.get(c.ag); o.v += c.v; o.w += c.w; o.n++; }
    g.ags = [...m.values()].sort((a, b) => b.v - a.v || b.w - a.w);
    if (g.k === NOG) g.modo = "agentes";
  }
  E.d = D;
}
const nomAg = k => { const a = E.d.ag.get(k); return a ? a.nombre : k || "(sin agente)"; };
const delAg = k => { const a = E.d.ag.get(k); return a && a.delegado || null; };
// Por grupo, en «Resto de grupos» o pendiente de decidir: sus tiendas no van en los agentes
const porGrupo = c => { const g = E.d.gr.get(c.g); return !!g && g.modo !== "agentes"; };
const sinDefinir = c => { const g = E.d.gr.get(c.g); return !!g && !g.modo; };
const MODO = { grupo:"Por grupo", agentes:"Por agentes", resto:"Resto de grupos" };
// Cliente pendiente: va en el presupuesto de los agentes y no tiene agente, o el que tiene está de baja
const motivo = c => { if (porGrupo(c)) return null; if (!c.ag || c.ag === SINAG) return "Sin agente"; const a = E.d.ag.get(c.ag); return a && a.baja ? "Agente de baja" : null; };
// Agente que hace falta: lleva clientes que se presupuestan por agentes
const usaAgente = a => a.k !== SINAG && !a.baja && a.xs.some(c => !porGrupo(c) && (c.v || c.w));

// ================= Pantalla =================
export function tabEstructura(box){
  if (E.error){ box.append(el("p","err-msg", faltaMig(E.error) ? "Falta ejecutar en Supabase la migración 96 (96_maestro_estructura_comercial.sql)." : "No se ha podido leer la estructura comercial: " + errTxt(E.error))); return; }
  if (!E.d){ if (!E.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  const D = E.d, G = [...D.gr.values()], A = [...D.ag.values()];
  const gSinModo = G.filter(g => !g.modo), gSinDel = G.filter(g => g.k !== NOG && !g.delegado);
  const aSinDel = A.filter(a => usaAgente(a) && !a.delegado), cPend = D.cl.filter(motivo);

  // Qué falta por completar
  const k = el("div","kpis");
  const kpi = (t, n, s, go) => { const d = el("div","kpi mc-kpi" + (n ? " warn" : "")); d.append(el("small",null,t), el("b",null,n.toLocaleString("es-ES")), el("span","delta",s));
    if (go){ d.tabIndex = 0; d.setAttribute("role","button"); d.title = "Ver cuáles son"; const f = () => { E.sel.clear(); E.q = ""; go(); render(); }; d.addEventListener("click", f); d.addEventListener("keydown", e => { if (e.key === "Enter") f(); }); } return d; };
  k.append(
    kpi("Grupos sin definir", gSinModo.length, gSinModo.length ? `${eur(suma(gSinModo, "v"))} de demanda ${D.anio}` : "Todos definidos", () => { E.sub = "grupos"; E.fg = "sinmodo"; }),
    kpi("Grupos sin delegado", gSinDel.length, gSinDel.length ? `${eur(suma(gSinDel, "v"))} de demanda ${D.anio}` : "Todos tienen delegado", () => { E.sub = "grupos"; E.fg = "sindel"; }),
    kpi("Agentes sin delegado", aSinDel.length, aSinDel.length ? `${eur(suma(aSinDel.flatMap(a => a.xs.filter(c => !porGrupo(c))), "v"))} de demanda ${D.anio}` : "Todos tienen delegado", () => { E.sub = "agentes"; E.fa = "sindel"; }),
    kpi("Clientes sin agente activo", cPend.length, cPend.length ? `${eur(suma(cPend, "v"))} de demanda ${D.anio}` : "Todos tienen agente activo", () => { E.sub = "clientes"; E.fc = "pend"; }));
  box.append(k);

  // Cabecera
  const top = el("div","ctrl mz-top"), sv = el("div","seg");
  for (const [x, t] of [["grupos","Grupos"],["agentes","Agentes"],["clientes","Clientes"]]){ const b = boton(t, () => { if (E.sub === x) return; E.sub = x; E.sel.clear(); E.q = ""; render(); }, ""); b.setAttribute("aria-pressed", String(E.sub === x)); sv.append(b); }
  top.append(sv);
  const q = el("input"); q.type = "search"; q.placeholder = { grupos:"Grupo o delegado", agentes:"Agente, código o delegado", clientes:"Cliente, código, grupo o agente" }[E.sub]; q.value = E.q; q.dataset.k = "mc-eq"; q.className = "mz-q";
  q.addEventListener("input", () => { E.q = q.value; E.sel.clear(); render(); }); top.append(q);
  const FIL = { grupos:["fg", [["todos","Todos los grupos"],["sinmodo","Sin definir"],["sindel","Sin delegado"],["grupo","Se presupuestan por grupo"],["agentes","Se presupuestan por agentes"],["resto","En «Resto de grupos»"]]],
                agentes:["fa", [["todos","Todos los agentes"],["sindel","Sin delegado"],["baja","De baja"],["alta","Añadidos en la app"]]],
                clientes:["fc", [["todos","Todos los clientes"],["pend","Sin agente activo"],["agentes","En el presupuesto de los agentes"],["grupo","En el presupuesto de su grupo"],["man","Agente cambiado aquí"]]] }[E.sub];
  const fs = el("select","md-sel"); fs.dataset.k = "mc-fil"; fs.title = "Filtrar"; for (const [v, t] of FIL[1]) fs.append(new Option(t, v)); fs.value = E[FIL[0]];
  fs.addEventListener("change", () => { E[FIL[0]] = fs.value; E.sel.clear(); render(); }); top.append(fs);
  if (E.sub === "agentes"){ const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = E.conDem; cb.addEventListener("change", () => { E.conDem = cb.checked; E.sel.clear(); render(); }); lb.append(cb, document.createTextNode(` Solo con pedidos en ${D.anio - 1} o ${D.anio}`)); top.append(lb); }
  if (ed() && E.sub === "grupos"){
    const m = el("span","mc-peq"), ip = el("input"); ip.value = E.peq; ip.inputMode = "numeric"; ip.dataset.k = "mc-peq"; ip.setAttribute("aria-label","Demanda máxima en euros"); ip.addEventListener("input", () => { E.peq = ip.value; }); 
    const marca = () => { const v = +String(E.peq).replace(/[^\d]/g, ""); if (!v){ toast("Escribe un importe en euros"); return; } const L = G.filter(g => g.k !== NOG && g.v < v); E.fg = "todos"; E.q = ""; E.sel = new Set(L.map(g => g.k)); render();
      toast(L.length ? `${plural(L.length, "grupo marcado", "grupos marcados")}, ${eur(suma(L, "v"))} en ${D.anio}. Elige «Resto de grupos» a la derecha` : "Ningún grupo por debajo de ese importe"); };
    ip.addEventListener("keydown", e => { if (e.key === "Enter") marca(); }); m.append(boton("Marcar los de menos de", marca), ip, document.createTextNode(" €")); top.append(m); }
  const acc = el("div","acc");
  if (ed() && E.sub === "grupos" && gSinModo.length) acc.append(boton(`Proponer los ${gSinModo.length} sin definir`, proponer));
  if (ed() && E.sub === "agentes") acc.append(boton("＋ Añadir agente", dlgAgente));
  acc.append(boton(ed() ? "Delegados…" : "Delegados", dlgDelegados), boton("Exportar a Excel", exportar)); top.append(acc); box.append(top);

  box.append(el("p","mz-metodo", {
    grupos:"Cada grupo entra en el presupuesto como grupo (una cifra para todo el grupo), por sus agentes (cada agente presupuesta sus tiendas) o en «Resto de grupos» (los de poco volumen, juntos en una línea por delegado). Despliega un grupo para ver qué agentes lo llevan. " +
      "NOGRUPO son los clientes sin grupo: van siempre en el presupuesto de los agentes.",
    agentes:"Cada agente cuelga de un delegado. Es el mismo «Delegado APP» que usa el Análisis de la demanda, para toda su historia. Al dar de baja un agente, sus clientes quedan pendientes de pasar a otro.",
    clientes:"Agente de cada cliente: el que trae AX o el que pongas aquí, que manda y no se pierde al actualizar el Excel. Si lo lleva directamente un delegado, elige al delegado como agente. " +
      "El cambio vale también para el Análisis de la demanda, con toda la historia del cliente."
  }[E.sub]));

  const lay = el("div","mc-lay"), izq = el("div","mc-izq"); lay.append(izq); box.append(lay);
  ({ grupos:vGrupos, agentes:vAgentes, clientes:vClientes })[E.sub](izq);
  if (ed()) lay.append(panel());
}

// ---------- Piezas comunes ----------
const pasa = (...t) => { const q = norm(E.q.trim()); return !q || norm(t.join(" ")).includes(q); };
function casilla(ids){
  const td = el("td","mc-ck"); if (!ed()) return td;
  const cb = el("input"); cb.type = "checkbox"; const n = ids.filter(i => E.sel.has(i)).length;
  cb.checked = ids.length > 0 && n === ids.length; cb.indeterminate = n > 0 && n < ids.length; cb.disabled = !ids.length;
  cb.setAttribute("aria-label","Marcar"); cb.addEventListener("click", e => e.stopPropagation());
  cb.addEventListener("change", () => { for (const i of ids) cb.checked ? E.sel.add(i) : E.sel.delete(i); render(); });
  td.append(cb); return td;
}
function tabla(cols, ids){
  const w = el("div","tblwrap mz-wrap"), t = el("table","tbl mz-tbl mc-tbl"), h = el("tr"), c0 = casilla(ids), th0 = el("th","mc-ck"); th0.append(...c0.childNodes); h.append(th0);
  for (const [x, c] of cols) h.append(el("th", c, x));
  t.createTHead().append(h); const b = el("tbody"); t.append(b); w.append(t); return { w, b };
}
const imp = v => el("td","n mc-imp", v ? eur(v) : "");
const barra = (box, claves) => { const bar = el("div","mc-bar"); const f = a => () => { for (const c of claves) E.tog.set(c, a); render(); }; bar.append(boton("Desplegar todo", f(true)), boton("Agrupar todo", f(false))); box.append(bar); };
const vacio = box => box.append(el("div","card empty","Nada con esos filtros."));
function selDelegado(valor, alCambiar, k){
  const s = el("select","md-sel"); s.dataset.k = k; s.append(new Option("Sin delegado","")); for (const d of E.d.delegados) s.append(new Option(d, d));
  s.value = valor || ""; s.addEventListener("change", () => alCambiar(s.value || null)); return s;
}

// ---------- Grupos ----------
function vGrupos(box){
  const D = E.d, L = [...D.gr.values()].filter(g => pasa(g.k, g.delegado) && (E.fg === "todos" || (E.fg === "sinmodo" ? !g.modo : E.fg === "sindel" ? g.k !== NOG && !g.delegado : g.modo === E.fg)))
    .sort((a, b) => (a.k === NOG) - (b.k === NOG) || b.v - a.v || a.k.localeCompare(b.k, "es"));
  if (!L.length){ vacio(box); return; }
  barra(box, L.map(g => "g|" + g.k));
  const { w, b } = tabla([["Grupo","l"],["Presupuesto","l"],["Delegado","l"],["Clientes","n"],["Agentes","n"],[`Demanda ${D.anio - 1}`,"n mc-imp"],[`Demanda ${D.anio}`,"n mc-imp"],["%","n"]], L.filter(g => g.k !== NOG).map(g => g.k));
  const tot = suma(D.cl, "v");
  for (const g of L){
    const open = !!E.tog.get("g|" + g.k), nog = g.k === NOG;
    const tr = el("tr", nog ? "mz-gcab" : !g.modo || !g.delegado ? "mz-sin" : "");
    const tdN = el("td","l mc-nom"); tdN.title = open ? "Agrupar" : "Ver sus agentes"; tdN.append(el("span","chev", open ? "▾ " : "▸ "), el("b",null, nog ? "Sin grupo (NOGRUPO)" : g.k)); tdN.addEventListener("click", () => { E.tog.set("g|" + g.k, !open); render(); });
    const tdM = el("td","l"), tdD = el("td","l");
    if (nog){ tdM.textContent = "Por agentes"; tdD.textContent = "El de cada agente"; }
    else if (ed()){
      const s = el("select","md-sel mc-modo" + (g.modo ? "" : " mc-falta")); s.dataset.k = "mc-m-" + g.k; if (!g.modo) s.append(new Option("Sin definir","")); s.append(new Option("Por grupo","grupo"), new Option("Por agentes","agentes"), new Option("Resto de grupos","resto")); s.value = g.modo || "";
      s.addEventListener("change", () => guardarGrupos([g.k], { modo:s.value })); tdM.append(s);
      const sd = selDelegado(g.delegado, v => guardarGrupos([g.k], { delegado:v }), "mc-d-" + g.k); if (!g.delegado) sd.classList.add("mc-falta"); tdD.append(sd);
    } else { tdM.textContent = MODO[g.modo] || "Sin definir"; tdD.textContent = g.delegado || "—"; }
    tr.append(nog ? el("td","mc-ck") : casilla([g.k]), tdN, tdM, tdD, el("td","n", g.xs.length.toLocaleString("es-ES")), el("td","n", String(g.ags.length)), imp(g.w), imp(g.v), el("td","n", pct(g.v, tot))); b.append(tr);
    if (open) for (const a of g.ags){
      const t2 = el("tr","mc-det"), n = el("td","l mc-sang", nomAg(a.ag)), dl = delAg(a.ag); if (D.ag.get(a.ag)?.baja) n.append(el("small","md-av"," · de baja"));
      t2.append(el("td"), n, el("td"), el("td","l", dl || "Sin delegado"), el("td","n", a.n.toLocaleString("es-ES")), el("td"), imp(a.w), imp(a.v), el("td","n", pct(a.v, g.v))); b.append(t2);
    }
  }
  const tf = el("tr","wk"); tf.append(el("td"), el("td","l","Total"), el("td"), el("td"), el("td","n", suma(L.map(g => ({ n:g.xs.length })), "n").toLocaleString("es-ES")), el("td"), imp(suma(L, "w")), imp(suma(L, "v")), el("td","n", pct(suma(L, "v"), tot))); b.append(tf);
  box.append(w);
}
async function guardarGrupos(ks, cambio){
  const filas = ks.map(k => { const g = E.d.gr.get(k); return { grupo:k, modo:g.modo || null, delegado:g.delegado || null, ...(typeof cambio === "function" ? cambio(g) : cambio), actualizado:new Date().toISOString() }; });
  const r = await cm().from("grupos_comerciales").upsert(filas, { onConflict:"grupo" });
  if (r.error){ toast(/modo_check/.test(errTxt(r.error)) ? "Falta ejecutar en Supabase la migración 105 (105_resto_de_grupos.sql)" : "No se ha podido guardar: " + errTxt(r.error)); render(); return false; }
  for (const f of filas){ const g = E.d.gr.get(f.grupo); g.modo = f.modo; g.delegado = f.delegado; }
  toast(ks.length === 1 ? "Guardado" : `Guardados ${ks.length} grupos`); render(); return true;
}
// Propuesta: «Resto de grupos» si vende menos de 10.000 €; por grupo si lo lleva un solo agente o uno tiene el 95 % o más; si no,
// por agentes. Delegado: el del agente principal.
const POCO = 10000;
const propuesta = g => { const p = g.ags[0], pos = g.ags.reduce((s, a) => s + Math.max(0, a.v || a.w), 0); return { modo: g.v < POCO ? "resto" : g.ags.length === 1 || (pos && Math.max(0, p.v || p.w) / pos >= .95) ? "grupo" : "agentes", delegado: g.delegado || delAg(p.ag) || null }; };
function proponer(){
  const L = [...E.d.gr.values()].filter(g => !g.modo), P = L.map(propuesta), n = m => P.filter(p => p.modo === m).length, sd = P.filter(p => !p.delegado).length;
  if (!confirm(`Se rellenan los ${L.length} grupos sin definir:\n\n· ${n("resto")} en «Resto de grupos»: menos de ${eur(POCO)} en ${E.d.anio}.\n· ${n("grupo")} por grupo: los lleva un solo agente, o uno tiene el 95 % o más de la demanda.\n· ${n("agentes")} por agentes: están repartidos.\n\nEl delegado que ya tienen no cambia; si no tienen, el de su agente principal. ${sd ? `${sd} quedarán sin delegado porque su agente no tiene.` : ""}\n\nDespués puedes cambiar lo que quieras. ¿Continuar?`)) return;
  guardarGrupos(L.map(g => g.k), propuesta);
}

// ---------- Agentes ----------
function vAgentes(box){
  const D = E.d, L = [...D.ag.values()].filter(a => pasa(a.nombre, a.codigos.join(" "), a.delegado) &&
    (E.fa === "sindel" ? usaAgente(a) && !a.delegado : E.fa === "baja" ? a.baja : E.fa === "alta" ? a.alta : !E.conDem || a.xs.length || a.alta)).sort((a, b) => b.v - a.v || a.nombre.localeCompare(b.nombre, "es"));
  if (!L.length){ vacio(box); return; }
  const g = new Map(D.delegados.map(d => [d, []])); g.set(SIN, []); for (const a of L) g.get(a.delegado || SIN).push(a);
  const GR = [...g].filter(([, xs]) => xs.length); barra(box, GR.map(([d]) => "a|" + d));
  const { w, b } = tabla([["Agente","l"],["Códigos AX","l"],["Delegado","l"],["Estado","l"],["Clientes","n"],[`Demanda ${D.anio - 1}`,"n mc-imp"],[`Demanda ${D.anio}`,"n mc-imp"]], L.map(a => a.k));
  for (const [d, xs] of GR){
    const ky = "a|" + d, open = E.tog.has(ky) ? E.tog.get(ky) : true;
    const tr = el("tr","mz-gcab"), td = el("td","l"); td.colSpan = 4; td.append(el("span","chev", open ? "▾" : "▸"), el("b",null, d || "Sin delegado"), el("span","mz-n", ` · ${plural(xs.length, "agente", "agentes")}`));
    tr.title = open ? "Agrupar" : "Desplegar"; tr.addEventListener("click", () => { E.tog.set(ky, !open); render(); });
    tr.append(casilla(xs.map(a => a.k)), td, el("td","n", suma(xs.map(a => ({ n:a.xs.length })), "n").toLocaleString("es-ES")), imp(suma(xs, "w")), imp(suma(xs, "v"))); b.append(tr);
    if (open) for (const a of xs){
      const t2 = el("tr", !a.delegado && usaAgente(a) ? "mz-sin" : a.baja ? "mc-baja" : ""), n = el("td","l mc-sang"); n.append(el("b",null, a.nombre)); if (a.alta && !a.codigos.length) n.append(el("small","md-av"," · todavía no está en AX"));
      const cod = el("td","l mz-ej mc-cods", a.codigos.join(", ")); cod.title = a.codigos.join(", ");
      const tdD = el("td","l"), tdE = el("td","l");
      if (ed()){
        tdD.append(selDelegado(a.delegado, v => asignarDelegado([a.k], v), "mc-ad-" + a.k));
        const s = el("select","md-sel mc-modo"); s.dataset.k = "mc-e-" + a.k; s.append(new Option("Activo","0"), new Option("De baja","1")); s.value = a.baja ? "1" : "0"; s.addEventListener("change", () => estadoAgente(a, s.value === "1")); tdE.append(s);
        if (a.alta && !a.codigos.length && !a.xs.length){ const x = boton("✕", () => quitarAgente(a), "btn small mz-del"); x.title = "Quitar este agente"; tdE.append(document.createTextNode(" "), x); }
      } else { tdD.textContent = a.delegado || "—"; tdE.textContent = a.baja ? "De baja" : "Activo"; }
      t2.append(casilla([a.k]), n, cod, tdD, tdE, el("td","n", a.xs.length ? a.xs.length.toLocaleString("es-ES") : ""), imp(a.w), imp(a.v)); b.append(t2);
    }
  }
  box.append(w);
}
async function asignarDelegado(ks, delegado){
  const r = delegado ? await cm().from("agentes_delegado").upsert(ks.map(k => ({ agente:k, delegado, actualizado:new Date().toISOString() })), { onConflict:"agente" })
                     : await cm().from("agentes_delegado").delete().in("agente", ks);
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); render(); return false; }
  for (const k of ks) E.d.ag.get(k).delegado = delegado;
  const q = ks.length === 1 ? nomAg(ks[0]) : `${ks.length} agentes`; toast(delegado ? `${q} → ${delegado}` : `${q}: sin delegado`); render(); return true;
}
async function estadoAgente(a, baja){
  const n = a.xs.filter(c => !porGrupo(c)).length;
  if (baja && n && !confirm(`${a.nombre} tiene ${plural(n, "cliente", "clientes")} en el presupuesto de los agentes. Quedarán pendientes de pasar a un agente activo. ¿Darlo de baja?`)){ render(); return; }
  const r = await cm().from("agentes_estado").upsert({ agente:a.k, nombre:a.nombre, baja, alta_app:!!a.alta, actualizado:new Date().toISOString() }, { onConflict:"agente" });
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); render(); return; }
  a.baja = baja; toast(baja ? `${a.nombre}, de baja` : `${a.nombre}, activo`); render();
}
async function quitarAgente(a){
  if (!confirm(`¿Quitar el agente ${a.nombre}?`)) return;
  const r1 = await cm().from("agentes_delegado").delete().eq("agente", a.k), r2 = r1.error ? r1 : await cm().from("agentes_estado").delete().eq("agente", a.k);
  if (r2.error){ toast("No se ha podido quitar: " + errTxt(r2.error)); return; }
  E.d.ag.delete(a.k); E.sel.delete(a.k); toast("Quitado"); render();
}

// ---------- Clientes ----------
function vClientes(box){
  const D = E.d, L = D.cl.filter(c => pasa(c.nom, c.c, c.g, nomAg(c.ag), delAg(c.ag)) &&
    (E.fc === "todos" || (E.fc === "pend" ? motivo(c) : E.fc === "man" ? c.man : E.fc === "grupo" ? porGrupo(c) && !sinDefinir(c) : !porGrupo(c)))).sort((a, b) => b.v - a.v || b.w - a.w);
  if (!L.length){ if (E.fc === "pend" && !E.q) box.append(el("div","card empty","Todos los clientes tienen agente activo.")); else vacio(box); return; }
  const g = new Map(); for (const c of L){ if (!g.has(c.ag)) g.set(c.ag, []); g.get(c.ag).push(c); }
  const GR = [...g].map(([a, xs]) => ({ a, xs, v:suma(xs, "v"), w:suma(xs, "w"), p:xs.some(motivo) })).sort((x, y) => y.p - x.p || y.v - x.v);
  barra(box, GR.map(x => "c|" + x.a));
  const { w, b } = tabla([["Cliente","l"],["Grupo","l"],["Presupuesto","l"],["Agente en AX","l"],[`Demanda ${D.anio - 1}`,"n mc-imp"],[`Demanda ${D.anio}`,"n mc-imp"]], L.map(c => c.k));
  for (const o of GR){
    const ky = "c|" + o.a, open = E.tog.has(ky) ? E.tog.get(ky) : !!E.q.trim() || GR.length === 1, A = D.ag.get(o.a);
    const tr = el("tr","mz-gcab"), td = el("td","l"); td.colSpan = 4;
    td.append(el("span","chev", open ? "▾" : "▸"), el("b",null, o.a ? nomAg(o.a) : "Sin agente"), el("span","mz-n", ` · ${plural(o.xs.length, "cliente", "clientes")}${o.a ? " · " + (delAg(o.a) || "sin delegado") : ""}`));
    if (A && A.baja) td.append(el("span","md-av"," · de baja"));
    tr.title = open ? "Agrupar" : "Desplegar"; tr.addEventListener("click", () => { E.tog.set(ky, !open); render(); });
    tr.append(casilla(o.xs.map(c => c.k)), td, imp(o.w), imp(o.v)); b.append(tr);
    if (!open) continue;
    const vis = E.todo.has(ky) ? o.xs : o.xs.slice(0, MAX);
    for (const c of vis){
      const t2 = el("tr", motivo(c) ? "mz-sin" : ""), n = el("td","l mc-sang"); n.append(document.createTextNode(c.nom || c.c), el("small","mz-n", ` (${c.c})`));
      const ax = el("td","l mz-ej", c.ax || "—"); if (c.man) ax.append(el("small","md-av"," · cambiado aquí"));
      const gr = D.gr.get(c.g); t2.append(casilla([c.k]), n, el("td","l", c.g === NOG ? "" : c.g), el("td","l", motivo(c) || (gr.modo === "grupo" ? "Su grupo" : gr.modo === "resto" ? "Resto de grupos" : gr.modo ? "Agente" : "Grupo sin definir")), ax, imp(c.w), imp(c.v)); b.append(t2);
    }
    if (vis.length < o.xs.length){ const t3 = el("tr"), td3 = el("td","l mc-sang"); td3.colSpan = 7; td3.append(boton(`Ver los ${o.xs.length - vis.length} clientes restantes`, () => { E.todo.add(ky); render(); })); t3.append(td3); b.append(t3); }
  }
  box.append(w);
}
async function asignarAgente(ks, nombre){
  E.guardando = true; render();
  const r = await cm().rpc("clientes_asignar_agente", { p_cuentas:ks, p_agente:nombre });
  if (r.error){ E.guardando = false; toast("No se ha podido guardar: " + errTxt(r.error)); render(); return; }
  await recargar(); E.guardando = false; E.sel.clear();
  const q = plural(ks.length, "cliente", "clientes"); toast(nombre ? `${q} → ${nombre}` : `${q}: vuelve el agente de AX`); render();
}

// ---------- Panel de la derecha: a quién se asigna lo marcado ----------
function panel(){
  const D = E.d, n = E.sel.size, cli = E.sub === "clientes", p = el("aside","card mc-pan"), ks = [...E.sel];
  const que = { grupos:["grupo","grupos"], agentes:["agente","agentes"], clientes:["cliente","clientes"] }[E.sub];
  p.append(el("h3",null, cli ? "Asignar agente" : "Asignar delegado"));
  const est = el("p","hint", E.guardando ? "Guardando…" : n ? `${plural(n, que[0], que[1])} ${n === 1 ? "marcado" : "marcados"}. Elige ${cli ? "el agente" : "el delegado"}:` : `Marca ${que[1]} en la tabla y elige aquí ${cli ? "su agente" : "su delegado"}.`);
  est.setAttribute("aria-live","polite"); p.append(est);
  const lista = el("div","mc-lis");
  const op = (t, sub, fn) => { const b = boton("", fn, "mc-op"); b.append(el("b",null,t), el("small",null,sub)); b.disabled = !n || E.guardando; return b; };
  if (!cli){
    for (const d of D.delegados){
      const gs = [...D.gr.values()].filter(g => g.delegado === d).length, as = [...D.ag.values()].filter(a => a.delegado === d && !a.baja).length;
      lista.append(op(d, `${plural(gs, "grupo", "grupos")} · ${plural(as, "agente", "agentes")}`, async () => { const ok = E.sub === "grupos" ? await guardarGrupos(ks, { delegado:d }) : await asignarDelegado(ks, d); if (ok){ E.sel.clear(); render(); } }));
    }
    p.append(lista);
    if (E.sub === "grupos"){ p.append(el("h3",null,"Cómo se presupuesta"));
      const l2 = el("div","mc-lis"); for (const [m, t, s] of [["grupo","Por grupo","Una cifra para todo el grupo"],["agentes","Por agentes","Cada agente presupuesta sus tiendas"],["resto","Resto de grupos","Poco volumen: van juntos en una línea"]]) l2.append(op(t, s, async () => { if (await guardarGrupos(ks, { modo:m })){ E.sel.clear(); render(); } })); p.append(l2); }
    return p;
  }
  const q = el("input","mz-q"); q.type = "search"; q.placeholder = "Buscar agente"; q.value = E.qa; q.dataset.k = "mc-qa"; q.addEventListener("input", () => { E.qa = q.value; render(); }); p.append(q);
  // Los delegados salen siempre, aunque todavía no lleven clientes, y los agentes activos debajo del suyo
  const act = [...D.ag.values()].filter(a => !a.baja && a.k !== SINAG && (a.xs.length || a.alta) && !D.delegados.some(d => clave(d) === a.k));
  const qq = norm(E.qa.trim());
  for (const d of [...D.delegados, SIN]){
    const xs = act.filter(a => (a.delegado || SIN) === d && (!qq || norm(a.nombre).includes(qq))).sort((a, b) => a.nombre.localeCompare(b.nombre, "es")), yo = D.ag.get(clave(d));
    const conD = d && !(yo && yo.baja) && (!qq || norm(d).includes(qq)); if (!xs.length && !conD) continue;
    lista.append(el("div","mc-sep", d || "Sin delegado"));
    if (conD) lista.append(op(d, `Lo lleva el delegado · ${plural(yo ? yo.xs.length : 0, "cliente", "clientes")}`, () => asignarAgente(ks, d)));
    for (const a of xs) lista.append(op(a.nombre, plural(a.xs.length, "cliente", "clientes"), () => asignarAgente(ks, a.nombre)));
  }
  p.append(lista);
  const man = ks.filter(k => D.cl.find(c => c.k === k)?.man); if (man.length) p.append(boton(`Volver al agente de AX (${man.length})`, () => asignarAgente(man, null)));
  return p;
}

// ---------- Diálogos ----------
function dialogo(id){ let d = document.getElementById(id); if (d) d.remove(); d = el("dialog","crm-dlg mz-dlg mz-dlgp"); d.id = id; document.body.append(d); d.addEventListener("close", () => d.remove()); return d; }
function dlgAgente(){
  const dlg = dialogo("dlgMcAg"), f = el("form","mz-form"), ip = el("input"), s = el("select"), l1 = el("label",null,"Nombre y apellidos"), l2 = el("label",null,"Delegado"); f.noValidate = true;
  s.append(new Option("Elige un delegado","")); for (const d of E.d.delegados) s.append(new Option(d, d)); l1.append(ip); l2.append(s);
  dlg.append(el("h2",null,"Añadir agente"), el("p","sub","Para agentes que todavía no están en AX. Cuando aparezca en AX con el mismo nombre, será el mismo agente."));
  const bts = el("div","fc-bts mz-bts"), ok = el("button","btn small primary","Añadir"); ok.type = "submit"; bts.append(boton("Cancelar", () => dlg.close()), ok); f.append(l1, l2, bts); dlg.append(f);
  f.addEventListener("submit", async e => { e.preventDefault(); const v = limpio(ip.value), k = clave(v);
    if (!v){ toast("Escribe el nombre del agente"); ip.focus(); return; } if (!s.value){ toast("Elige su delegado"); s.focus(); return; }
    if (E.d.ag.has(k)){ toast("Ya hay un agente con ese nombre"); return; }
    ok.disabled = true;
    const r1 = await cm().from("agentes_estado").insert({ agente:k, nombre:v, alta_app:true }), r = r1.error ? r1 : await cm().from("agentes_delegado").upsert({ agente:k, delegado:s.value }, { onConflict:"agente" });
    if (r.error){ ok.disabled = false; toast("No se ha podido añadir: " + errTxt(r.error)); return; }
    await recargar(); toast(`${v} añadido`); dlg.close(); render(); });
  dlg.showModal();
}
function dlgDelegados(){
  const dlg = dialogo("dlgMdDel"), D = E.d;
  const pinta = () => {
    dlg.textContent = "";
    dlg.append(el("h2",null,"Delegados"), el("p","sub","Al cambiar el nombre de un delegado, sus grupos y agentes lo siguen. Para quitarlo, primero pasa sus grupos y agentes a otro."));
    const t = el("table","tbl mz-tbl"), h = el("tr"); for (const [x, c] of [["Delegado","l"],["Grupos","n"],["Agentes","n"],["",""]]) h.append(el("th", c, x)); t.createTHead().append(h); const b = el("tbody"); t.append(b);
    for (const d of D.delegados){
      const gs = [...D.cfg.values()].filter(g => !D.gr.has(g.grupo) && g.delegado === d).length + [...D.gr.values()].filter(g => g.delegado === d).length, as = [...D.ag.values()].filter(a => a.delegado === d).length;
      const tr = el("tr"), tdN = el("td","l"), tdA = el("td");
      if (ed()){
        const ip = el("input","mz-ip"); ip.value = d;
        ip.addEventListener("change", async () => { const v = limpio(ip.value); if (!v || v === d){ ip.value = d; return; }
          if (D.delegados.some(x => clave(x) === clave(v) && x !== d)){ toast("Ya hay un delegado con ese nombre"); ip.value = d; return; }
          const r = await cm().from("delegados").update({ nombre:v, actualizado:new Date().toISOString() }).eq("nombre", d);
          if (r.error){ toast("No se ha podido cambiar: " + errTxt(r.error)); ip.value = d; return; }
          await recargar(); toast("Guardado"); render(); dlg.close(); dlgDelegados(); });
        tdN.append(ip);
        const x = boton("✕", async () => { if (gs || as){ toast(`${d} tiene ${plural(gs, "grupo", "grupos")} y ${plural(as, "agente", "agentes")}: pásalos antes a otro delegado`); return; }
          if (!confirm(`¿Quitar el delegado ${d}?`)) return; const r = await cm().from("delegados").delete().eq("nombre", d);
          if (r.error){ toast("No se ha podido quitar: " + errTxt(r.error)); return; } D.delegados = D.delegados.filter(y => y !== d); toast("Quitado"); render(); pinta(); }, "btn small mz-del"); x.title = "Quitar este delegado"; tdA.append(x);
      } else tdN.textContent = d;
      tr.append(tdN, el("td","n", String(gs)), el("td","n", String(as)), tdA); b.append(tr);
    }
    const w = el("div","tblwrap mz-wrap"); w.append(t); dlg.append(w);
    if (ed()){
      const f = el("div","ctrl mz-alta"), fd = el("div","fld"), ip = el("input"); ip.placeholder = "Nombre y apellidos"; fd.append(el("span",null,"Nuevo delegado"), ip);
      const alta = async () => { const v = limpio(ip.value); if (!v){ toast("Escribe el nombre del delegado"); return; } if (D.delegados.some(x => clave(x) === clave(v))){ toast("Ya está en la lista"); return; }
        const r = await cm().from("delegados").insert({ nombre:v }); if (r.error){ toast("No se ha podido añadir: " + errTxt(r.error)); return; }
        D.delegados = [...D.delegados, v].sort((a, c) => a.localeCompare(c, "es")); toast("Delegado añadido"); render(); pinta(); };
      ip.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); alta(); } }); f.append(fd, boton("＋ Añadir", alta, "btn small primary")); dlg.append(f);
    }
    const bts = el("div","fc-bts mz-bts"); bts.append(boton("Cerrar", () => dlg.close())); dlg.append(bts);
  };
  pinta(); dlg.showModal();
}

// ---------- Excel: una hoja por apartado ----------
async function exportar(){
  const D = E.d, wb = XLSX.utils.book_new(), r2 = v => Math.round(v * 100) / 100, M = MODO, a0 = `Demanda ${D.anio - 1} (€)`, a1 = `Demanda ${D.anio} (€)`;
  const hoja = (n, cab, filas, an, dec) => { const ws = sheet([cab, ...filas], an); for (const c of dec) for (let r = 1; r <= filas.length; r++){ const x = ws[XLSX.utils.encode_cell({ r, c })]; if (x && x.t === "n") x.z = "#,##0"; } XLSX.utils.book_append_sheet(wb, ws, n); };
  const G = [...D.gr.values()].sort((a, b) => b.v - a.v), A = [...D.ag.values()].filter(a => a.xs.length || a.alta).sort((a, b) => (a.delegado || "~").localeCompare(b.delegado || "~", "es") || b.v - a.v), C = [...D.cl].sort((a, b) => b.v - a.v);
  hoja("Grupos", ["Grupo","Presupuesto","Delegado","Clientes","Agentes",a0,a1], G.map(g => [g.k, M[g.modo] || "", g.k === NOG ? "" : g.delegado || "", g.xs.length, g.ags.length, r2(g.w), r2(g.v)]), [26,16,22,10,10,18,18], [5,6]);
  hoja("Agentes", ["Agente","Códigos AX","Delegado","Estado","Clientes",a0,a1], A.map(a => [a.nombre, a.codigos.join(", "), a.delegado || "", a.baja ? "De baja" : "Activo", a.xs.length, r2(a.w), r2(a.v)]), [34,34,22,12,10,18,18], [5,6]);
  hoja("Clientes", ["Código","Cliente","Grupo","Presupuesto","Agente","Delegado","Agente en AX",a0,a1], C.map(c => [c.c, c.nom || "", c.g, sinDefinir(c) ? "Grupo sin definir" : porGrupo(c) ? (D.gr.get(c.g).modo === "resto" ? "Resto de grupos" : "Su grupo") : "Agente", c.ag ? nomAg(c.ag) : "", (porGrupo(c) ? D.gr.get(c.g).delegado : delAg(c.ag)) || "", c.ax || "", r2(c.w), r2(c.v)]), [12,44,20,14,32,22,32,18,18], [7,8]);
  await saveXlsx(wb, `Estructura_comercial_${stamp()}.xlsx`);
}
