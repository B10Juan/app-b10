// APP B10 · Comercial › Maestro datos › Clientes agrupados
// Un cliente que cambia de CIF tiene dos cuentas en AX (p. ej. Suministros Cárdenas). Aquí se juntan sus cuentas para que
// el Análisis de la demanda las trate como un solo cliente: no sale como nuevo y perdido a la vez y sus compras van en una
// línea. La cuenta principal (nombre, agente y delegado del grupo) es la más reciente: la de última compra más tardía.
// Solo afecta a la demanda: la Cartera, el CRM, los cobros y los rappels siguen viendo cada cuenta.
// Datos: comercial.clientes_grupos, clientes_cuentas(), clientes_candidatos(), clientes_agrupar(), clientes_desagrupar()
// — migración 91.
import { sb, render, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const C = { grupos:null, cand:null, loading:false, error:null, q:"", res:null, buscando:false, sel:new Set(), guardando:false };

const eur = v => v == null || !isFinite(v) ? "" : (v < 0 ? "-" : "") + String(Math.abs(Math.round(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ".") + " €";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /clientes_cuentas|clientes_candidatos|clientes_grupos|does not exist|schema cache/i.test(errTxt(e));

async function cargar(){
  C.loading = true; C.error = null;
  const [g, c] = await Promise.all([cm().rpc("clientes_cuentas", { q:null }), cm().rpc("clientes_candidatos", {})]);
  const e = g.error || c.error;
  if (e){ console.error(e); C.error = e; }
  else { C.grupos = (g.data || []).filter(x => x.grupo != null); C.cand = c.data || []; }
  C.loading = false; render();
}
const recargar = () => { C.grupos = null; C.cand = null; C.res = null; C.sel.clear(); render(); };

async function buscar(q){
  C.q = q; if (q.trim().length < 3){ C.res = null; render(); return; }
  C.buscando = true; render();
  const r = await cm().rpc("clientes_cuentas", { q:q.trim() });
  C.buscando = false;
  if (r.error){ toast("No se ha podido buscar: " + errTxt(r.error)); return; }
  if (C.q === q) { C.res = r.data || []; render(); }
}

async function agrupar(cuentas){
  if (C.guardando) return; C.guardando = true; render();
  const r = await cm().rpc("clientes_agrupar", { cuentas });
  C.guardando = false;
  if (r.error){ toast("No se ha podido agrupar: " + errTxt(r.error)); render(); return; }
  toast(`Agrupadas ${cuentas.length} cuentas. La demanda ya las analiza como un solo cliente.`); recargar();
}
async function quitar(cuenta){
  if (C.guardando) return; C.guardando = true; render();
  const r = await cm().rpc("clientes_desagrupar", { cuenta });
  C.guardando = false;
  if (r.error){ toast("No se ha podido quitar: " + errTxt(r.error)); render(); return; }
  toast(`La cuenta ${cuenta} vuelve a analizarse por separado.`); recargar();
}

export function tabClientes(box){
  if (C.error){ box.append(el("p","err-msg", faltaMig(C.error) ? "Falta ejecutar en Supabase la migración 91 (91_demanda_clientes_agrupados.sql)." : "No se han podido leer los clientes: " + errTxt(C.error))); return; }
  if (!C.grupos){ if (!C.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }

  const top = el("div","ctrl mz-top"), acc = el("div","acc");
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.addEventListener("click", exportar); acc.append(ex);
  top.append(acc); box.append(top);
  box.append(el("p","mz-metodo", "Cuando un cliente cambia de CIF y tiene dos cuentas en AX, agrúpalas aquí: el Análisis de la demanda las suma como un solo cliente " +
    "(no sale como nuevo y perdido a la vez y sus compras van en una línea). La cuenta principal, la que da nombre, agente y delegado APP, es la más reciente " +
    "(la de última compra más tardía). Solo afecta a la demanda: la Cartera, el CRM, los cobros y los rappels siguen viendo cada cuenta. " +
    (C.guardando ? "Guardando…" : "")));

  // 1) Posibles cambios de cuenta
  const c1 = el("div","card"); box.append(c1);
  c1.append(el("h3",null,`Posibles cambios de cuenta (${C.cand.length})`),
    el("p","hint","Cuentas con el mismo nombre (sin la forma jurídica) en las que una deja de comprar y la otra empieza como mucho dos años después. Son sugerencias: revisa cada una antes de agrupar."));
  if (!C.cand.length) c1.append(el("p","dem-sub","No hay sugerencias."));
  else {
    const t = el("table","tbl mz-tbl"), h = el("tr");
    for (const [x, c] of [["Cuenta antigua","l"],["Compras","n"],["Hasta","n"],["Cuenta nueva","l"],["Compras","n"],["Desde","n"],["",""]]) h.append(el("th", c, x));
    t.createTHead().append(h); const b = el("tbody"); t.append(b);
    for (const r of C.cand){
      const tr = el("tr");
      tr.append(el("td","l", `${r.vieja_nombre || ""} (${r.vieja})`), el("td","n", eur(+r.vieja_importe)), el("td","n", fec(r.vieja_ultima)),
                el("td","l", `${r.nueva_nombre || ""} (${r.nueva})`), el("td","n", eur(+r.nueva_importe)), el("td","n", fec(r.nueva_primera)));
      const td = el("td");
      if (ed()){ const bt = el("button","btn small","Agrupar"); bt.type = "button"; bt.disabled = C.guardando; bt.addEventListener("click", () => agrupar([r.vieja, r.nueva])); td.append(bt); }
      tr.append(td); b.append(tr);
    }
    const w = el("div","tblwrap mz-wrap"); w.append(t); c1.append(w);
  }

  // 2) Agrupar a mano: buscar cuentas y marcarlas
  if (ed()){
    const c2 = el("div","card"); box.append(c2);
    c2.append(el("h3",null,"Agrupar cuentas a mano"), el("p","hint","Busca por nombre o código (mínimo 3 letras), marca las cuentas del mismo cliente y pulsa «Agrupar». Si una ya está en un grupo, se añaden a ese grupo."));
    const row = el("div","ctrl"), q = el("input"); q.type = "search"; q.placeholder = "Nombre o código del cliente"; q.value = C.q; q.dataset.k = "mc-q"; q.className = "mz-q";
    let tmo; q.addEventListener("input", () => { clearTimeout(tmo); const v = q.value; tmo = setTimeout(() => buscar(v), 350); });
    const bt = el("button","btn small primary", `Agrupar (${C.sel.size})`); bt.type = "button"; bt.disabled = C.sel.size < 2 || C.guardando;
    bt.addEventListener("click", () => agrupar([...C.sel]));
    const lim = el("button","btn small","Desmarcar"); lim.type = "button"; lim.disabled = !C.sel.size; lim.addEventListener("click", () => { C.sel.clear(); render(); });
    row.append(q, bt, lim); c2.append(row);
    if (C.buscando) c2.append(el("p","dem-sub","Buscando…"));
    else if (C.res){
      if (!C.res.length) c2.append(el("p","dem-sub","Ninguna cuenta con ese nombre o código."));
      const t = el("table","tbl mz-tbl"), h = el("tr");
      for (const [x, c] of [["","l"],["Cuenta","l"],["Nombre","l"],["Primera compra","n"],["Última compra","n"],["Pedidos (total)","n"],["Grupo","l"]]) h.append(el("th", c, x));
      t.createTHead().append(h); const b = el("tbody"); t.append(b);
      for (const r of C.res){
        const tr = el("tr"), td0 = el("td"), cb = el("input"); cb.type = "checkbox"; cb.checked = C.sel.has(r.cliente_id);
        cb.addEventListener("change", () => { cb.checked ? C.sel.add(r.cliente_id) : C.sel.delete(r.cliente_id); render(); }); td0.append(cb);
        tr.append(td0, el("td","l mz-cod", r.cliente_id), el("td","l", r.nombre || ""), el("td","n", fec(r.primera)), el("td","n", fec(r.ultima)), el("td","n", eur(+r.importe)),
          el("td","l", r.grupo == null ? "" : r.principal === r.cliente_id ? "Principal de su grupo" : `Agrupada con ${r.principal}`));
        b.append(tr);
      }
      const w = el("div","tblwrap mz-wrap"); w.append(t); c2.append(w);
    }
  }

  // 3) Grupos existentes
  const G = new Map(); for (const r of C.grupos){ if (!G.has(r.grupo)) G.set(r.grupo, []); G.get(r.grupo).push(r); }
  const c3 = el("div","card"); box.append(c3);
  c3.append(el("h3",null,`Clientes agrupados (${G.size})`));
  if (!G.size){ c3.append(el("p","dem-sub","Todavía no hay cuentas agrupadas.")); return; }
  const t = el("table","tbl mz-tbl"), h = el("tr");
  for (const [x, c] of [["Cliente / cuenta","l"],["Primera compra","n"],["Última compra","n"],["Pedidos (total)","n"],["",""]]) h.append(el("th", c, x));
  t.createTHead().append(h); const b = el("tbody"); t.append(b);
  const orden = [...G.values()].sort((x, y) => y.reduce((s, r) => s + (+r.importe || 0), 0) - x.reduce((s, r) => s + (+r.importe || 0), 0));
  for (const xs of orden){
    const pr = xs.find(r => r.cliente_id === r.principal) || xs[0], tot = xs.reduce((s, r) => s + (+r.importe || 0), 0);
    const trg = el("tr","mz-gcab"), td = el("td","l"); td.append(el("b",null, pr.nombre || pr.cliente_id), el("span","mz-n", ` · ${xs.length} cuentas · principal ${pr.cliente_id}`));
    trg.append(td, el("td","n", fec(xs.map(r => r.primera).filter(Boolean).sort()[0])), el("td","n", fec(xs.map(r => r.ultima).filter(Boolean).sort().pop())), el("td","n", eur(tot)), el("td"));
    b.append(trg);
    for (const r of xs.sort((u, v) => String(v.ultima || "").localeCompare(String(u.ultima || "")))){
      const tr = el("tr"), tdn = el("td","l"); tdn.style.paddingLeft = "28px"; tdn.append(document.createTextNode(`${r.cliente_id} · ${r.nombre || ""}`));
      if (r.cliente_id === r.principal) tdn.append(el("span","mz-n"," (principal)"));
      const tdb = el("td");
      if (ed()){ const q = el("button","btn small","Quitar"); q.type = "button"; q.title = "Volver a analizar esta cuenta por separado"; q.disabled = C.guardando; q.addEventListener("click", () => quitar(r.cliente_id)); tdb.append(q); }
      tr.append(tdn, el("td","n", fec(r.primera)), el("td","n", fec(r.ultima)), el("td","n", eur(+r.importe)), tdb); b.append(tr);
    }
  }
  const w = el("div","tblwrap mz-wrap"); w.append(t); c3.append(w);
}

async function exportar(){
  const cab = ["Grupo","Cuenta","Nombre","Principal","Primera compra","Última compra","Pedidos (total, €)"];
  const filas = (C.grupos || []).map(r => [r.grupo, r.cliente_id, r.nombre || "", r.principal === r.cliente_id ? "Sí" : "", fec(r.primera), fec(r.ultima), Math.round(+r.importe || 0)]);
  const ws = sheet([cab, ...filas], [8, 12, 40, 10, 14, 14, 18]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Clientes agrupados");
  await saveXlsx(wb, `Clientes_agrupados_${stamp()}.xlsx`);
}
