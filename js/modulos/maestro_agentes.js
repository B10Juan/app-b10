// APP B10 · Comercial › Maestro datos › Gestión de agentes
// Un mismo agente tiene varios códigos en AX (SALESGROUP) para distinguir la comisión de cada pedido. En toda la app se agrupan en uno:
//  · por defecto, los códigos con el mismo nombre en AX (NAME_SalesGroup, sin distinguir mayúsculas ni espacios);
//  · aquí se pasan códigos o agentes enteros a otro agente, a una agrupación nueva o a «Sin agente» (agentes antiguos), y se ven
//    y reasignan sus clientes uno a uno.
// Se marcan filas y se elige el destino en el panel de la derecha, igual que en Estructura comercial.
// Datos: comercial.agentes_grupos y agentes_lista() (migración 72); agentes_mover() y agentes_clientes() (migración 104);
// agentes_estado y clientes_asignar_agente() (migración 96).
import { sb, render, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";
import { olvidarEstructura } from "./maestro_estructura.js";

const MOD = "maestro_comercial", SINAG = "Sin agente", MAX = 150;
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const A = { lista:null, est:new Map(), del:new Map(), dels:[], loading:false, error:null, vista:"agente", q:"", fil:"todos", tog:new Map(), sel:new Set(), qa:"", guardando:false };

const eur = v => v == null || !isFinite(v) ? "" : (Math.round(v) < 0 ? "-" : "") + String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const limpio = s => String(s || "").trim().replace(/\s+/g, " ");
const clave = s => limpio(s).toUpperCase();
const plural = (n, a, b) => `${n.toLocaleString("es-ES")} ${n === 1 ? a : b}`;
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const falta = (e, re) => re.test(errTxt(e)) && /could not find|does not exist|schema cache/i.test(errTxt(e));
const errMov = e => falta(e, /agentes_mover|agentes_clientes/) ? "Falta ejecutar en Supabase la migración 104 (104_maestro_gestion_agentes.sql)" : "No se ha podido guardar: " + errTxt(e);
const boton = (t, fn, cl = "btn small") => { const b = el("button", cl, t); b.type = "button"; b.addEventListener("click", fn); return b; };

async function leer(){
  const [r, e, d, n] = await Promise.all([cm().rpc("agentes_lista", {}), cm().from("agentes_estado").select("agente,nombre,baja,alta_app"), cm().from("agentes_delegado").select("agente,delegado"), cm().from("delegados").select("nombre")]);
  if (r.error){ console.error(r.error); A.error = r.error; A.lista = null; return; }
  A.lista = (r.data || []).map(x => ({ ...x, importe_12m:+x.importe_12m || 0, clientes:+x.clientes || 0 }));
  A.est = new Map((e.data || []).map(x => [x.agente, x])); A.del = new Map((d.data || []).map(x => [x.agente, x.delegado])); A.dels = (n.data || []).map(x => x.nombre);
}
async function cargar(){ A.loading = true; A.error = null; await leer(); A.loading = false; render(); }

// Agentes agrupados (con sus códigos), ordenados por pedidos de los últimos 12 meses
function grupos(){
  const g = new Map();
  for (const r of A.lista){ const k = clave(r.agrupado); if (!g.has(k)) g.set(k, { k, xs:[], imp:0, cli:0 }); const o = g.get(k); o.xs.push(r); o.imp += r.importe_12m; o.cli += r.clientes; }
  return [...g.values()].map(o => { const xs = o.xs.sort((a, b) => b.importe_12m - a.importe_12m || a.agente.localeCompare(b.agente, "es", { numeric:true })), e = A.est.get(o.k);
      return { ...o, xs, baja:!!(e && e.baja), del:A.del.get(o.k) || null, ult:xs.map(x => x.ultimo).filter(Boolean).sort().pop() || null,
        nom:limpio((xs.find(x => x.grupo) || xs[0]).agrupado) }; })   // nombre: el puesto a mano o el del código que más vende
    .sort((a, b) => b.imp - a.imp || a.nom.localeCompare(b.nom, "es"));
}
// Antiguo: ninguno de sus clientes ha hecho pedidos en los últimos 12 meses, o está dado de baja
const antiguo = g => g.k !== clave(SINAG) && (g.baja || !g.ult);
const FIL = [["todos","Todos los agentes"],["antiguos","Antiguos: sin pedidos en 12 meses o de baja"],["varios","Con varios códigos"],["mano","Agrupados a mano"]];

export function tabAgentes(box){
  if (A.error){ box.append(el("p","err-msg", falta(A.error, /agentes_lista|agentes_grupos/) ? "Falta ejecutar en Supabase la migración 72 (72_maestro_agentes_agrupados.sql)." : "No se han podido leer los agentes: " + errTxt(A.error))); return; }
  if (!A.lista){ if (!A.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  const G = grupos(), ant = G.filter(antiguo), sa = G.find(g => g.k === clave(SINAG));

  const top = el("div","ctrl mz-top"), sv = el("div","seg");
  for (const [k, t] of [["agente","Por agente"],["lista","Lista de códigos"]]){ const b = boton(t, () => { A.vista = k; render(); }, ""); b.setAttribute("aria-pressed", String(A.vista === k)); sv.append(b); }
  const q = el("input","mz-q"); q.type = "search"; q.placeholder = "Código o nombre del agente"; q.value = A.q; q.dataset.k = "ma-q"; q.addEventListener("input", () => { A.q = q.value; A.sel.clear(); render(); });
  const fs = el("select","md-sel"); fs.dataset.k = "ma-fil"; fs.title = "Filtrar"; for (const [v, t] of FIL) fs.append(new Option(v === "antiguos" ? `${t} (${ant.length})` : t, v)); fs.value = A.fil; fs.addEventListener("change", () => { A.fil = fs.value; A.sel.clear(); render(); });
  const acc = el("div","acc"); acc.append(boton("Exportar a Excel", exportar)); top.append(sv, q, fs, acc); box.append(top);

  box.append(el("p","mz-metodo", `${A.lista.length} códigos de AX, que en la app son ${G.length} agentes. Los códigos con el mismo nombre en AX van juntos; aquí puedes pasar códigos o agentes enteros a otro agente, a una agrupación nueva o a «${SINAG}». ` +
    `${sa ? `«${SINAG}» tiene ahora ${plural(sa.cli, "cliente", "clientes")}. ` : ""}El cambio vale para toda la app y para toda la historia de sus clientes; AX no cambia. Pedidos de los últimos 12 meses.`));

  const qq = norm(A.q.trim()), pasa = r => !qq || norm(`${r.agente} ${r.nombre || ""}`).includes(qq);
  const vis = G.filter(g => (A.fil === "todos" || (A.fil === "antiguos" ? antiguo(g) : A.fil === "varios" ? g.xs.length > 1 : g.xs.some(x => x.grupo))) && (!qq || norm(g.nom).includes(qq) || g.xs.some(pasa)));
  const lay = el("div","mc-lay"), izq = el("div","mc-izq"); lay.append(izq); box.append(lay);
  if (!vis.length) izq.append(el("div","card empty","Nada con esos filtros."));
  else {
    if (A.vista === "agente"){ const bar = el("div","mc-bar"), f = a => () => { for (const g of vis) A.tog.set(g.k, a); render(); }; bar.append(boton("Desplegar todo", f(true)), boton("Agrupar todo", f(false))); izq.append(bar); }
    izq.append(tabla(vis));
  }
  if (ed()) lay.append(panel(G));
}

function casilla(cods){
  const td = el("td","mc-ck"); if (!ed()) return td;
  const cb = el("input"), n = cods.filter(c => A.sel.has(c)).length; cb.type = "checkbox"; cb.checked = cods.length > 0 && n === cods.length; cb.indeterminate = n > 0 && n < cods.length; cb.setAttribute("aria-label","Marcar");
  cb.addEventListener("click", e => e.stopPropagation()); cb.addEventListener("change", () => { for (const c of cods) cb.checked ? A.sel.add(c) : A.sel.delete(c); render(); }); td.append(cb); return td;
}
function tdClientes(n, titulo, cods, ags){
  const td = el("td","n"); if (!n && !ags.length) return td;
  const b = boton(n ? n.toLocaleString("es-ES") : "ver", e => { e.stopPropagation(); dlgClientes(titulo, cods, ags); }, "ma-cli"); b.title = "Ver sus clientes"; td.append(b); return td;
}
function tabla(vis){
  const w = el("div","tblwrap mz-wrap"), t = el("table","tbl mz-tbl mc-tbl ma-tbl"), h = el("tr"), lista = A.vista === "lista";
  const th0 = el("th","mc-ck"); th0.append(...casilla(vis.flatMap(g => g.xs.map(x => x.agente))).childNodes); h.append(th0);
  for (const [x, c] of [[lista ? "Código" : "Agente / código","l"],["Nombre en AX","l"],[lista ? "Agente en la app" : "Delegado","l"],["Clientes","n"],["Pedidos 12 meses","n mc-imp"],["Último pedido","n"]]) h.append(el("th", c, x));
  t.createTHead().append(h); const b = el("tbody"); t.append(b); w.append(t);
  const fila = (r, g) => {
    const tr = el("tr", r.grupo ? "ma-man" : ""), tdN = el("td","l", r.nombre || "Sin clientes en AX"), td3 = el("td","l", lista ? g.nom : "");
    if (r.grupo && (lista || clave(r.nombre) !== g.k)) td3.append(el("small","md-av", (lista ? " · " : "") + "agrupado a mano"));
    tr.append(casilla([r.agente]), el("td","l mz-cod" + (lista ? "" : " mc-sang"), r.agente), tdN, td3, tdClientes(r.clientes, `${r.agente} · ${r.nombre || g.nom}`, [r.agente], []), el("td","n mc-imp", r.importe_12m ? eur(r.importe_12m) : ""), el("td","n", fec(r.ultimo))); b.append(tr);
  };
  if (lista){ vis.flatMap(g => g.xs.map(r => [r, g])).sort((x, y) => x[0].agente.localeCompare(y[0].agente, "es", { numeric:true })).forEach(([r, g]) => fila(r, g)); return w; }
  for (const g of vis){
    const open = !!A.tog.get(g.k), tr = el("tr","mz-gcab"), td = el("td","l"), sin = g.k === clave(SINAG); td.colSpan = 2; tr.title = open ? "Agrupar" : "Ver sus códigos"; tr.addEventListener("click", () => { A.tog.set(g.k, !open); render(); });
    td.append(el("span","chev", open ? "▾" : "▸"), el("b",null, g.nom), el("span","mz-n", ` · ${g.xs.length === 1 ? g.xs[0].agente : plural(g.xs.length, "código", "códigos")}`)); if (g.baja) td.append(el("span","md-av"," · de baja"));
    tr.append(casilla(g.xs.map(x => x.agente)), td, el("td","l", sin ? "" : g.del || "Sin delegado"), tdClientes(g.cli, g.nom, g.xs.map(x => x.agente), [g.k]), el("td","n mc-imp", g.imp ? eur(g.imp) : ""), el("td","n", fec(g.ult))); b.append(tr);
    if (open) g.xs.forEach(r => fila(r, g));
  }
  return w;
}

// Agentes a los que se puede pasar algo: los activos, los añadidos en la app y los delegados
function destinos(G, fuera = new Set()){
  const m = new Map(); for (const g of G) if (!g.baja && g.k !== clave(SINAG)) m.set(g.k, { k:g.k, nom:g.nom, imp:g.imp, sub:g.ult ? `${plural(g.cli, "cliente", "clientes")} · último pedido ${fec(g.ult)}` : "Sin pedidos en 12 meses" });
  for (const e of A.est.values()) if (!e.baja && e.alta_app && !m.has(e.agente)) m.set(e.agente, { k:e.agente, nom:e.nombre, imp:1e12, sub:"Todavía no está en AX" });
  for (const d of A.dels) if (!m.has(clave(d)) && !(A.est.get(clave(d)) || {}).baja) m.set(clave(d), { k:clave(d), nom:d, imp:0, sub:"Delegado" });
  return [...m.values()].filter(x => !fuera.has(x.k)).sort((a, b) => b.imp - a.imp || a.nom.localeCompare(b.nom, "es"));
}

function panel(G){
  const p = el("aside","card mc-pan"), cods = [...A.sel], n = cods.length, ags = G.filter(g => g.xs.some(x => A.sel.has(x.agente))), ent = ags.filter(g => g.xs.every(x => A.sel.has(x.agente)));
  p.append(el("h3",null,"Pasar a otro agente"));
  const est = el("p","hint", A.guardando ? "Guardando…" : n ? `${plural(n, "código marcado", "códigos marcados")}, de ${ags.length === 1 ? ags[0].nom : plural(ags.length, "agente", "agentes")}. Elige a quién pasan:` : "Marca agentes o códigos en la tabla y elige aquí a quién pasan."); est.setAttribute("aria-live","polite"); p.append(est);
  const op = (t, sub, fn, cl = "") => { const b = boton("", fn, "mc-op" + cl); b.append(el("b",null,t), el("small",null,sub)); b.disabled = !n || A.guardando; return b; };
  const l1 = el("div","mc-lis"); l1.append(op(SINAG, "Agentes antiguos: sus clientes quedan por reasignar", () => mover(cods, SINAG)), op("＋ Agrupación nueva…", ent.length === 1 && ags.length === 1 ? "O cambiar el nombre a este agente" : "Juntarlos con un nombre nuevo", () => dlgNueva(cods, ags)));
  if (cods.some(c => (A.lista.find(r => r.agente === c) || {}).grupo)) l1.append(op("Volver a su nombre de AX", "Quita la agrupación hecha a mano", () => mover(cods, null))); p.append(l1);
  p.append(el("h3",null,"Agentes activos"));
  const q = el("input","mz-q"); q.type = "search"; q.placeholder = "Buscar agente"; q.value = A.qa; q.dataset.k = "ma-qa"; q.addEventListener("input", () => { A.qa = q.value; render(); }); p.append(q);
  const qq = norm(A.qa.trim()), L = destinos(G, new Set(ags.length === 1 ? [ags[0].k] : [])).filter(x => qq ? norm(x.nom).includes(qq) : x.sub[0] !== "S"), l2 = el("div","mc-lis");
  for (const x of L) l2.append(op(x.nom, x.sub, () => mover(cods, x.nom))); if (!L.length) l2.append(el("p","hint","Ningún agente con ese nombre.")); p.append(l2); return p;
}

async function mover(cods, destino, confirmado = false){
  if (!confirmado && cods.length > 1 && !confirm(destino ? `¿Pasar ${plural(cods.length, "código", "códigos")} a «${destino}»?` : `¿Devolver ${plural(cods.length, "código", "códigos")} a su nombre de AX?`)) return false;
  A.guardando = true; render();
  const r = await cm().rpc("agentes_mover", { p_codigos:cods, p_agente:destino, p_confirmado:confirmado });
  if (r.error){ A.guardando = false; toast(errMov(r.error)); render(); return false; }
  if (r.data && r.data.avisos){ A.guardando = false; render(); return confirm(r.data.avisos.join("\n\n") + "\n\n¿Continuar?") ? mover(cods, destino, true) : false; }
  await leer(); olvidarEstructura(); A.guardando = false; A.sel.clear();
  toast(destino ? `${plural(cods.length, "código", "códigos")} → ${r.data.agente || destino}` : "Vuelven a su nombre de AX"); render(); return true;
}

function dialogo(id, cl = ""){ let d = document.getElementById(id); if (d) d.remove(); d = el("dialog","crm-dlg mz-dlg " + cl); d.id = id; document.body.append(d); d.addEventListener("close", () => d.remove()); return d; }
function dlgNueva(cods, ags){
  const dlg = dialogo("dlgMaN","mz-dlgp"), f = el("form","mz-form"), ip = el("input"), lb = el("label",null,"Nombre del agente"), ok = el("button","btn small primary","Guardar"), bts = el("div","fc-bts mz-bts"); f.noValidate = true; ok.type = "submit"; lb.append(ip);
  const uno = ags.length === 1 && ags[0].xs.every(x => cods.includes(x.agente));
  dlg.append(el("h2",null,"Agrupación nueva"), el("p","sub", `Se juntan ${plural(cods.length, "código", "códigos")} de ${ags.slice(0, 4).map(g => g.nom).join(", ")}${ags.length > 4 ? ` y ${ags.length - 4} más` : ""}.` + (uno ? " Como es el agente entero, su delegado, su estado y sus objetivos en borrador pasan al nombre nuevo." : " Después, asígnale su delegado en Estructura comercial si no lo tiene.")));
  bts.append(boton("Cancelar", () => dlg.close()), ok); f.append(lb, bts); dlg.append(f);
  f.addEventListener("submit", async e => { e.preventDefault(); const v = limpio(ip.value); if (!v){ toast("Escribe el nombre del agente"); ip.focus(); return; }
    if (grupos().some(g => g.k === clave(v)) && !confirm(`Ya existe el agente «${v}». ¿Pasar los códigos a ese agente?`)) return; dlg.close(); mover(cods, v, false); });
  dlg.showModal(); ip.focus();
}

// ---------- Clientes de un agente o de un código ----------
async function dlgClientes(titulo, cods, ags){
  const dlg = dialogo("dlgMaC","ma-dlg"), S = { d:null, sel:new Set(), q:"", con:true, todo:false, cambio:false }, cuerpo = el("div");
  const cab = el("div","cie-dlgh"); cab.append(el("h2",null,`Clientes de ${titulo}`), boton("Cerrar", () => dlg.close())); dlg.append(cab, cuerpo); cuerpo.append(el("div","card empty","Cargando…")); dlg.showModal();
  dlg.addEventListener("close", async () => { if (S.cambio){ await leer(); render(); } });
  const traer = async () => { const r = await cm().rpc("agentes_clientes", { p_codigos:cods, p_agentes:ags }); if (r.error){ cuerpo.textContent = ""; cuerpo.append(el("p","err-msg", falta(r.error, /agentes_clientes/) ? errMov(r.error) + "." : "No se han podido leer los clientes: " + errTxt(r.error))); return false; }
    S.d = r.data || []; if (!S.d.some(c => c.ult)) S.con = false; return true; };
  // su agente en la app: si es otro que el de esta ventana es porque se cambió a mano
  const kv = ags[0] || clave((A.lista.find(r => r.agente === cods[0]) || {}).agrupado), otro = c => clave(c.ag) !== kv;
  const G = grupos(), D = destinos(G, new Set([kv]));
  const asignar = async nom => {
    const ks = [...S.sel], r = await cm().rpc("clientes_asignar_agente", { p_cuentas:ks, p_agente:nom }); if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); return; }
    S.cambio = true; S.sel.clear(); olvidarEstructura(); toast(nom ? `${plural(ks.length, "cliente", "clientes")} → ${nom}` : `${plural(ks.length, "cliente", "clientes")}: vuelve el agente de AX`); if (await traer()) pinta(); };
  const pinta = () => {
    const act = document.activeElement && document.activeElement.dataset.k, pos = act && document.activeElement.selectionStart; cuerpo.textContent = "";
    const qq = norm(S.q.trim()), L = S.d.filter(c => (!S.con || c.ult) && (!qq || norm(`${c.nom} ${c.c} ${c.g} ${c.ag}`).includes(qq))), nc = S.d.filter(c => c.ult).length;
    const bar = el("div","ctrl mz-top"), q = el("input","mz-q"); q.type = "search"; q.placeholder = "Cliente, código o grupo"; q.value = S.q; q.dataset.k = "mac-q"; q.addEventListener("input", () => { S.q = q.value; S.sel.clear(); pinta(); });
    const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = S.con; cb.addEventListener("change", () => { S.con = cb.checked; S.sel.clear(); pinta(); }); lb.append(cb, document.createTextNode(` Solo con pedidos desde 2023 (${nc.toLocaleString("es-ES")} de ${S.d.length.toLocaleString("es-ES")})`)); bar.append(q, lb);
    const acc = el("div","acc"); acc.append(boton("Exportar a Excel", () => exportarClientes(titulo, L))); bar.append(acc); cuerpo.append(bar);
    if (ed()){
      const m = el("div","ma-asig"), s = el("select","md-sel"), n = S.sel.size; s.dataset.k = "mac-s"; s.append(new Option("Elige agente…","")); s.append(new Option(SINAG, SINAG)); for (const x of D.filter(x => x.sub[0] !== "S").sort((a, b) => a.nom.localeCompare(b.nom, "es"))) s.append(new Option(x.nom, x.nom));
      const ok = boton("Pasar", () => { if (!s.value){ toast("Elige el agente"); s.focus(); return; } ok.disabled = true; asignar(s.value); }, "btn small primary"); ok.disabled = !n; s.disabled = !n;
      m.append(el("span",null, n ? `Pasar ${plural(n, "cliente marcado", "clientes marcados")} a ` : "Marca clientes para pasarlos a otro agente "), s, ok); const man = [...S.sel].some(k => S.d.find(c => c.c === k).man); if (man) m.append(boton("Volver al agente de AX", () => asignar(null))); cuerpo.append(m);
    }
    if (!L.length){ cuerpo.append(el("div","card empty","Ningún cliente con esos filtros.")); return; }
    const w = el("div","tblwrap mz-wrap ma-cwrap"), t = el("table","tbl mz-tbl mc-tbl"), h = el("tr");
    const ck = ids => { const td = el("td","mc-ck"); if (!ed()) return td; const x = el("input"), k = ids.filter(i => S.sel.has(i)).length; x.type = "checkbox"; x.checked = k === ids.length; x.indeterminate = k > 0 && k < ids.length; x.setAttribute("aria-label","Marcar"); x.addEventListener("change", () => { for (const i of ids) x.checked ? S.sel.add(i) : S.sel.delete(i); pinta(); }); td.append(x); return td; };
    const th0 = el("th","mc-ck"); th0.append(...ck(L.map(c => c.c)).childNodes); h.append(th0); for (const [x, c] of [["Cliente","l"],["Grupo","l"],["Código de agente","l"],["Agente en la app","l"],["Pedidos 12 meses","n mc-imp"],["Último pedido","n"]]) h.append(el("th", c, x));
    t.createTHead().append(h); const b = el("tbody"); t.append(b); w.append(t);
    for (const c of S.todo ? L : L.slice(0, MAX)){ const tr = el("tr", otro(c) ? "mc-baja" : ""), n = el("td","l"), a = el("td","l", c.ag || ""); n.append(document.createTextNode(c.nom || "(sin nombre)"), el("small","mz-n", ` (${c.c})`)); if (c.man) a.append(el("small","md-av"," · cambiado a mano"));
      tr.append(ck([c.c]), n, el("td","l", c.g === "NOGRUPO" ? "" : c.g || ""), el("td","l mz-cod", c.cod || ""), a, el("td","n mc-imp", c.imp ? eur(+c.imp) : ""), el("td","n", c.ult ? fec(c.ult) : "")); b.append(tr); }
    cuerpo.append(w); if (!S.todo && L.length > MAX) cuerpo.append(boton(`Ver los ${(L.length - MAX).toLocaleString("es-ES")} restantes`, () => { S.todo = true; pinta(); }));
    if (act){ const e = cuerpo.querySelector(`[data-k="${act}"]`); if (e){ e.focus(); if (pos != null && e.setSelectionRange) e.setSelectionRange(pos, pos); } }
  };
  if (await traer()) pinta();
}
async function exportarClientes(titulo, L){
  const ws = sheet([["Código","Cliente","Grupo","Código de agente","Agente en la app","Pedidos 12 meses (€)","Último pedido"], ...L.map(c => [c.c, c.nom || "", c.g || "", c.cod || "", c.ag || "", Math.round(+c.imp || 0), fec(c.ult)])], [12, 44, 20, 18, 30, 20, 14]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Clientes"); await saveXlsx(wb, `Clientes_${titulo.replace(/[^\wáéíóúñÁÉÍÓÚÑ -]/g, "").trim()}_${stamp()}.xlsx`);
}
async function exportar(){
  const filas = grupos().flatMap(g => g.xs.map(r => [r.agente, r.nombre || "", g.nom, r.grupo ? "Sí" : "", g.baja ? "De baja" : "Activo", g.del || "", r.clientes, Math.round(r.importe_12m), fec(r.ultimo)]));
  const ws = sheet([["Código agente","Nombre en AX","Agente en la app","Agrupado a mano","Estado","Delegado","Clientes","Pedidos 12 meses (€)","Último pedido"], ...filas], [14, 30, 30, 18, 12, 22, 10, 20, 14]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Agentes"); await saveXlsx(wb, `Agentes_${stamp()}.xlsx`);
}
