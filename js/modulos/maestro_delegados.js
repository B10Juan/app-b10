// APP B10 · Comercial › Maestro datos › Delegados
// Asigna a cada agente (el agente agrupado de la pestaña Agentes) el delegado que está por encima: el «Delegado APP».
// El delegado que trae AX en los pedidos no es el que se quiere usar; este es el que lleva el análisis de la demanda
// (filtro «Delegado APP»). Es una tabla de mantenimiento: se cambian agentes de delegado, se añaden y quitan delegados.
// Al cambiar un agente de delegado, el análisis lo cuenta con el nuevo para toda su historia.
// Datos: comercial.delegados, comercial.agentes_delegado y comercial.delegados_agentes() — migración 78.
import { sb, render, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const D = { lista:null, delegados:null, loading:false, error:null, vista:"delegado", q:"", sinDel:false, conVentas:true, tog:new Map() };
const SIN = "";   // clave del grupo «Sin delegado APP»

const eur = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const limpio = s => String(s || "").trim().replace(/\s+/g, " ");
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /delegados_agentes|agentes_delegado|delegados|agentes_lista|does not exist|schema cache/i.test(errTxt(e));

async function cargar(){
  D.loading = true; D.error = null;
  const [a, d] = await Promise.all([cm().rpc("delegados_agentes", {}), cm().from("delegados").select("nombre").order("nombre")]);
  const e = a.error || d.error;
  if (e){ console.error(e); D.error = e; D.lista = null; }
  else { D.lista = (a.data || []).map(x => ({ ...x, importe_12m:+x.importe_12m || 0, clientes:+x.clientes || 0, codigos:x.codigos || [] })); D.delegados = (d.data || []).map(x => x.nombre); }
  D.loading = false; render();
}
const recargar = () => { D.lista = null; render(); };

export function tabDelegados(box){
  if (D.error){ box.append(el("p","err-msg", faltaMig(D.error) ? "Falta ejecutar en Supabase la migración 78 (78_maestro_delegados_app.sql)." : "No se han podido leer los delegados: " + errTxt(D.error))); return; }
  if (!D.lista){ if (!D.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }

  // Cabecera
  const top = el("div","ctrl mz-top");
  const sv = el("div","seg"); sv.title = "Ver agrupado por delegado o la lista de agentes";
  for (const [k, t] of [["delegado","Por delegado"],["lista","Lista de agentes"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(D.vista === k)); b.addEventListener("click", () => { D.vista = k; render(); }); sv.append(b); }
  top.append(sv);
  const q = el("input"); q.type = "search"; q.placeholder = "Agente, código o delegado"; q.value = D.q; q.dataset.k = "md-q"; q.className = "mz-q";
  q.addEventListener("input", () => { D.q = q.value; render(); }); top.append(q);
  for (const [k, t] of [["conVentas","Solo con pedidos en 12 meses"],["sinDel","Solo sin delegado"]]){
    const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = D[k]; cb.addEventListener("change", () => { D[k] = cb.checked; render(); });
    lb.append(cb, document.createTextNode(" " + t)); top.append(lb);
  }
  const acc = el("div","acc");
  const bd = el("button","btn small", ed() ? "Delegados…" : "Delegados"); bd.type = "button"; bd.title = "Lista de delegados" + (ed() ? ": añadir, cambiar el nombre o quitar" : ""); bd.addEventListener("click", dlgDelegados); acc.append(bd);
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.addEventListener("click", exportar); acc.append(ex);
  top.append(acc); box.append(top);

  // KPIs
  const conV = D.lista.filter(r => r.importe_12m), tot = conV.reduce((s, r) => s + r.importe_12m, 0);
  const asig = conV.filter(r => r.delegado), impAsig = asig.reduce((s, r) => s + r.importe_12m, 0);
  const k = el("div","kpis");
  const kpi = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  k.append(kpi("Delegados", D.delegados.length.toLocaleString("es-ES"), D.delegados.join(", ")),
    kpi("Agentes con pedidos (12 meses)", conV.length.toLocaleString("es-ES"), `${asig.length} con delegado · ${conV.length - asig.length} sin delegado`, conV.length - asig.length ? "warn" : ""),
    kpi("Pedidos con delegado APP (12 meses)", eur(impAsig), tot ? `${(impAsig / tot * 100).toLocaleString("es-ES", { maximumFractionDigits:1 })} % de ${eur(tot)}` : ""));
  box.append(k);
  box.append(el("p","mz-metodo", "Cada agente (con sus códigos de AX agrupados como en la pestaña Agentes) tiene un delegado APP, que es el que usa el filtro «Delegado APP» del análisis de la demanda. " +
    "Para cambiar un agente de delegado, elige otro en su fila: el análisis lo cuenta con el nuevo para toda su historia. Los agentes nuevos aparecen en «Sin delegado APP»."));

  // Filas visibles
  const qq = norm(D.q.trim());
  const vis = D.lista.filter(r => (!D.conVentas || r.importe_12m || !r.codigos.length) && (!D.sinDel || !r.delegado) &&
    (!qq || norm(`${r.nombre} ${r.codigos.join(" ")} ${r.delegado || ""}`).includes(qq)));
  const orden = (a, b) => b.importe_12m - a.importe_12m || a.nombre.localeCompare(b.nombre, "es");
  if (D.vista === "lista"){
    if (!vis.length){ box.append(el("div","card empty","Nada con esos filtros.")); return; }
    box.append(tabla(vis.sort((a, b) => a.nombre.localeCompare(b.nombre, "es")), null)); return;
  }
  // Por delegado: un grupo por delegado (también los que aún no tienen agentes) y «Sin delegado APP»
  const g = new Map(D.delegados.map(d => [d, []])); g.set(SIN, []);
  for (const r of vis){ const d = r.delegado || SIN; if (!g.has(d)) g.set(d, []); g.get(d).push(r); }
  const grupos = [...g.entries()].filter(([d, xs]) => xs.length || (!qq && !D.sinDel && d !== SIN))
    .map(([d, xs]) => ({ d, xs:xs.sort(orden), imp:xs.reduce((s, r) => s + r.importe_12m, 0) }))
    .sort((a, b) => (a.d === SIN) - (b.d === SIN) || a.d.localeCompare(b.d, "es"));
  if (!grupos.length){ box.append(el("div","card empty","Nada con esos filtros.")); return; }
  const bar = el("div","ctrl");
  const todo = abierto => () => { for (const x of grupos) D.tog.set(x.d, abierto); render(); };
  const b1 = el("button","btn small","Desplegar todo"); b1.type = "button"; b1.addEventListener("click", todo(true));
  const b2 = el("button","btn small","Agrupar todo"); b2.type = "button"; b2.addEventListener("click", todo(false));
  bar.append(b1, b2); box.append(bar);
  box.append(tabla(null, grupos));
}

function selector(r){
  const s = el("select"); s.className = "md-sel"; s.dataset.k = "md-" + r.agente;
  s.append(new Option("— Sin delegado APP —", ""));
  for (const d of D.delegados) s.append(new Option(d, d));
  s.value = r.delegado || "";
  s.addEventListener("change", () => asignar(r, s.value));
  return s;
}

function tabla(filas, grupos){
  const w = el("div","tblwrap mz-wrap"), t = el("table","tbl mz-tbl"), h = el("tr");
  for (const [x, c] of [["Agente","l"],["Códigos AX","l"],["Delegado APP","l"],["Clientes","n"],["Pedidos 12 meses","n"],["Último pedido","n"]]) h.append(el("th", c, x));
  const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
  const fila = (r, sangria) => {
    const tr = el("tr", r.delegado ? "" : "mz-sin");
    const tdN = el("td","l"); tdN.append(el("b",null, r.nombre)); if (sangria) tdN.style.paddingLeft = "28px";
    if (!r.codigos.length) tdN.append(el("small","md-av"," · ya no existe con este nombre (revisa la pestaña Agentes)"));
    const tdD = el("td","l"); if (ed()) tdD.append(selector(r)); else tdD.textContent = r.delegado || "—";
    tr.append(tdN, el("td","l mz-ej", r.codigos.join(", ")), tdD, el("td","n", r.clientes ? r.clientes.toLocaleString("es-ES") : ""), el("td","n", r.importe_12m ? eur(r.importe_12m) : ""), el("td","n", fec(r.ultimo)));
    b.append(tr);
  };
  if (filas) filas.forEach(r => fila(r, false));
  else for (const gr of grupos){
    const open = D.tog.has(gr.d) ? D.tog.get(gr.d) : true;
    const tr = el("tr","mz-gcab"); tr.title = open ? "Agrupar" : "Desplegar"; tr.addEventListener("click", () => { D.tog.set(gr.d, !open); render(); });
    const td0 = el("td","l"); td0.colSpan = 3;
    td0.append(el("span","chev", open ? "▾" : "▸"), el("b",null, gr.d || "Sin delegado APP"), el("span","mz-n", ` · ${gr.xs.length} ${gr.xs.length === 1 ? "agente" : "agentes"}`));
    tr.append(td0, el("td","n", gr.xs.reduce((s, r) => s + r.clientes, 0).toLocaleString("es-ES")), el("td","n", eur(gr.imp)), el("td"));
    b.append(tr);
    if (open){ if (gr.xs.length) gr.xs.forEach(r => fila(r, true)); else { const tr2 = el("tr"); const td = el("td","l mz-ej","Sin agentes asignados todavía"); td.colSpan = 6; td.style.paddingLeft = "28px"; tr2.append(td); b.append(tr2); } }
  }
  t.append(b); w.append(t); return w;
}

async function asignar(r, delegado){
  const q = delegado ? await cm().from("agentes_delegado").upsert({ agente:r.agente, delegado, actualizado:new Date().toISOString() }, { onConflict:"agente" })
                     : await cm().from("agentes_delegado").delete().eq("agente", r.agente);
  if (q.error){ toast("No se ha podido guardar: " + errTxt(q.error)); render(); return; }
  if (!delegado && !r.codigos.length) D.lista = D.lista.filter(x => x !== r);
  r.delegado = delegado || null;
  toast(delegado ? `${r.nombre} → ${delegado}` : `${r.nombre} queda sin delegado APP`); render();
}

// ---------- Lista de delegados: añadir, renombrar y quitar ----------
function dlgDelegados(){
  let dlg = document.getElementById("dlgMdDel"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg mz-dlg mz-dlgp"); dlg.id = "dlgMdDel"; document.body.append(dlg);
  const pinta = () => {
    dlg.textContent = "";
    dlg.append(el("h2",null,"Delegados"), el("p","sub","Delegados a los que se pueden asignar agentes. Al cambiar el nombre de un delegado, sus agentes lo siguen. Para quitar un delegado, primero pasa sus agentes a otro."));
    const n = new Map(); for (const r of D.lista) if (r.delegado) n.set(r.delegado, (n.get(r.delegado) || 0) + 1);
    const t = el("table","tbl mz-tbl"), h = el("tr"); for (const [x, c] of [["Delegado","l"],["Agentes","n"],["",""]]) h.append(el("th", c, x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const d of D.delegados){
      const tr = el("tr"), tdN = el("td","l"), tdA = el("td");
      if (ed()){
        const ip = el("input"); ip.className = "mz-ip"; ip.value = d;
        ip.addEventListener("change", async () => {
          const v = limpio(ip.value); if (!v || v === d){ ip.value = d; return; }
          if (D.delegados.some(x => x.toLowerCase() === v.toLowerCase() && x !== d)){ toast("Ya hay un delegado con ese nombre"); ip.value = d; return; }
          const r = await cm().from("delegados").update({ nombre:v, actualizado:new Date().toISOString() }).eq("nombre", d);
          if (r.error){ toast("No se ha podido cambiar: " + errTxt(r.error)); ip.value = d; return; }
          D.delegados = D.delegados.map(x => x === d ? v : x).sort((a, c) => a.localeCompare(c, "es")); for (const x of D.lista) if (x.delegado === d) x.delegado = v;
          if (D.tog.has(d)){ D.tog.set(v, D.tog.get(d)); D.tog.delete(d); }
          toast("Guardado"); render(); pinta(); });
        tdN.append(ip);
        const x = el("button","btn small mz-del","✕"); x.type = "button"; x.title = "Quitar este delegado";
        x.addEventListener("click", async () => {
          if (n.get(d)){ toast(`${d} tiene ${n.get(d)} agentes: pásalos antes a otro delegado`); return; }
          if (!confirm(`¿Quitar el delegado ${d}?`)) return;
          const r = await cm().from("delegados").delete().eq("nombre", d);
          if (r.error){ toast("No se ha podido quitar: " + errTxt(r.error)); return; }
          D.delegados = D.delegados.filter(y => y !== d); toast("Quitado"); render(); pinta(); });
        tdA.append(x);
      } else tdN.textContent = d;
      tr.append(tdN, el("td","n", String(n.get(d) || 0)), tdA); b.append(tr);
    }
    t.append(b); const w = el("div","tblwrap mz-wrap"); w.append(t); dlg.append(w);
    if (ed()){
      const f = el("div","ctrl mz-alta"); const fd = el("div","fld"); const ip = el("input"); ip.placeholder = "Nombre y apellidos"; fd.append(el("span",null,"Nuevo delegado"), ip); f.append(fd);
      const ok = el("button","btn small primary","＋ Añadir"); ok.type = "button";
      const alta = async () => {
        const v = limpio(ip.value); if (!v){ toast("Escribe el nombre del delegado"); return; }
        if (D.delegados.some(x => x.toLowerCase() === v.toLowerCase())){ toast("Ya está en la lista"); return; }
        const r = await cm().from("delegados").insert({ nombre:v });
        if (r.error){ toast("No se ha podido añadir: " + errTxt(r.error)); return; }
        D.delegados = [...D.delegados, v].sort((a, c) => a.localeCompare(c, "es")); toast("Delegado añadido"); render(); pinta(); };
      ok.addEventListener("click", alta); ip.addEventListener("keydown", e => { if (e.key === "Enter") alta(); });
      f.append(ok); dlg.append(f);
    }
    const bts = el("div","fc-bts mz-bts"); const c = el("button","btn small","Cerrar"); c.type = "button"; c.addEventListener("click", () => dlg.close()); bts.append(c); dlg.append(bts);
  };
  pinta();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

async function exportar(){
  const cab = ["Delegado APP","Agente","Códigos AX","Clientes","Pedidos 12 meses (€)","Último pedido"];
  const filas = [...D.lista].sort((a, b) => (a.delegado || "~").localeCompare(b.delegado || "~", "es") || b.importe_12m - a.importe_12m)
    .map(r => [r.delegado || "(sin delegado APP)", r.nombre, r.codigos.join(", "), r.clientes, Math.round(r.importe_12m), fec(r.ultimo)]);
  const ws = sheet([cab, ...filas], [22, 34, 34, 10, 18, 14]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Delegados");
  await saveXlsx(wb, `Delegados_APP_${stamp()}.xlsx`);
}
export const recargarDelegados = recargar;
