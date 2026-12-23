// APP B10 · Comercial › Maestro datos › Códigos de agente
// Un mismo agente tiene varios códigos en AX (SALESGROUP) para distinguir la comisión de cada pedido. En el análisis de la
// demanda (filtro Agente, ranking por agentes, estado de clientes, nuevos/recuperados y cartera) se agrupan en uno:
//  · por defecto, los códigos con el mismo nombre en AX (NAME_SalesGroup, sin distinguir mayúsculas ni espacios);
//  · aquí se puede indicar con qué agente se agrupa cada código («Agrupar con»), cuando el nombre no coincide.
// Datos: comercial.agentes_grupos (lo que se edita aquí) y comercial.agentes_lista() — migración 72.
import { sb, render, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const A = { lista:null, loading:false, error:null, vista:"agente", q:"", varios:false, tog:new Map() };

const eur = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const limpio = s => String(s || "").trim().replace(/\s+/g, " ");
const clave = s => limpio(s).toUpperCase();
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /agentes_lista|agentes_grupos|does not exist|schema cache/i.test(errTxt(e));

async function cargar(){
  A.loading = true; A.error = null;
  const r = await cm().rpc("agentes_lista", {});
  if (r.error){ console.error(r.error); A.error = r.error; A.lista = null; }
  else A.lista = (r.data || []).map(x => ({ ...x, importe_12m:+x.importe_12m || 0, clientes:+x.clientes || 0 }));
  A.loading = false; render();
}

// Agentes agrupados (con sus códigos), ordenados por pedidos de los últimos 12 meses
function grupos(){
  const g = new Map();
  for (const r of A.lista){ const k = clave(r.agrupado); if (!g.has(k)) g.set(k, { k, nom:limpio(r.agrupado), xs:[], imp:0, cli:0 }); const o = g.get(k); o.xs.push(r); o.imp += r.importe_12m; o.cli += r.clientes; }
  return [...g.values()].map(o => { const xs = o.xs.sort((a, b) => b.importe_12m - a.importe_12m || a.agente.localeCompare(b.agente, "es", { numeric:true }));
      return { ...o, xs, nom:limpio((xs.find(x => x.grupo) || xs[0]).agrupado) }; })   // nombre: el puesto a mano o el del código que más vende
    .sort((a, b) => b.imp - a.imp || a.nom.localeCompare(b.nom, "es"));
}

export function tabAgentes(box){
  if (A.error){ box.append(el("p","err-msg", faltaMig(A.error) ? "Falta ejecutar en Supabase la migración 72 (72_maestro_agentes_agrupados.sql)." : "No se han podido leer los agentes: " + errTxt(A.error))); return; }
  if (!A.lista){ if (!A.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }

  const top = el("div","ctrl mz-top");
  const sv = el("div","seg"); sv.title = "Ver por agente agrupado o la lista de códigos";
  for (const [k, t] of [["agente","Por agente"],["lista","Lista de códigos"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(A.vista === k)); b.addEventListener("click", () => { A.vista = k; render(); }); sv.append(b); }
  top.append(sv);
  const q = el("input"); q.type = "search"; q.placeholder = "Código o nombre del agente"; q.value = A.q; q.dataset.k = "ma-q"; q.className = "mz-q";
  q.addEventListener("input", () => { A.q = q.value; render(); }); top.append(q);
  const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = A.varios; cb.addEventListener("change", () => { A.varios = cb.checked; render(); });
  lb.append(cb, document.createTextNode(" Solo agentes con varios códigos")); top.append(lb);
  const acc = el("div","acc");
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.addEventListener("click", exportar); acc.append(ex);
  top.append(acc); box.append(top);

  const G = grupos(), nVarios = G.filter(g => g.xs.length > 1).length;
  box.append(el("p","mz-metodo", `${A.lista.length} códigos de agente de AX, que en el análisis de la demanda son ${G.length} agentes (${nVarios} con varios códigos). ` +
    "Por defecto se agrupan los códigos con el mismo nombre en AX; si un código debe ir con otro agente aunque se llame distinto, escribe o elige ese agente en «Agrupar con». " +
    "Vacío = se agrupa por su nombre. Pedidos de los últimos 12 meses de los clientes que tienen hoy asignado cada código."));

  const qq = norm(A.q.trim()), pasa = r => !qq || norm(`${r.agente} ${r.nombre || ""} ${r.agrupado}`).includes(qq);
  const vis = G.filter(g => (!A.varios || g.xs.length > 1) && (pasa({ agente:"", nombre:"", agrupado:g.nom }) || g.xs.some(pasa)));
  if (!vis.length){ box.append(el("div","card empty","Nada con esos filtros.")); return; }
  // lista de agentes para «Agrupar con»
  const dl = el("datalist"); dl.id = "ma-agentes"; for (const g of G) dl.append(Object.assign(document.createElement("option"), { value:g.nom })); box.append(dl);

  if (A.vista === "agente"){
    const bar = el("div","ctrl");
    const todo = abierto => () => { for (const g of vis) A.tog.set(g.k, abierto); render(); };
    const b1 = el("button","btn small","Desplegar todo"); b1.type = "button"; b1.addEventListener("click", todo(true));
    const b2 = el("button","btn small","Agrupar todo"); b2.type = "button"; b2.addEventListener("click", todo(false));
    bar.append(b1, b2); box.append(bar);
  }
  box.append(tabla(vis));
}

function tabla(vis){
  const w = el("div","tblwrap mz-wrap"), t = el("table","tbl mz-tbl"), h = el("tr");
  const cols = A.vista === "agente" ? [["Agente / código","l"],["Nombre en AX","l"],["Agrupar con","l"],["Clientes","n"],["Pedidos 12 meses","n"],["Último pedido","n"]]
    : [["Código","l"],["Nombre en AX","l"],["Agrupar con","l"],["Se analiza como","l"],["Clientes","n"],["Pedidos 12 meses","n"],["Último pedido","n"]];
  for (const [x, c] of cols) h.append(el("th", c, x));
  const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
  const fila = (r, sangria) => {
    const tr = el("tr", r.grupo ? "ma-man" : "");
    const tdC = el("td","l mz-cod", r.agente); if (sangria) tdC.style.paddingLeft = "28px";
    const tdG = el("td","l");
    if (ed()){
      const ip = el("input"); ip.className = "mz-ip"; ip.value = r.grupo || ""; ip.placeholder = r.nombre ? `(por nombre: ${r.nombre})` : "—"; ip.setAttribute("list","ma-agentes"); ip.dataset.k = "ma-" + r.agente;
      ip.title = "Agente con el que se agrupa este código en los análisis. Vacío: por su nombre en AX.";
      ip.addEventListener("change", () => guardar(r, ip.value)); tdG.append(ip);
    } else tdG.textContent = r.grupo || "—";
    tr.append(tdC, el("td","l", r.nombre || "(no está en ClienteConPais)"), tdG);
    if (A.vista === "lista") tr.append(el("td","l", limpio(r.agrupado)));
    tr.append(el("td","n", r.clientes ? r.clientes.toLocaleString("es-ES") : ""), el("td","n", r.importe_12m ? eur(r.importe_12m) : ""), el("td","n", fec(r.ultimo)));
    b.append(tr);
  };
  if (A.vista === "lista"){
    vis.flatMap(g => g.xs).sort((a, b) => a.agente.localeCompare(b.agente, "es", { numeric:true })).forEach(r => fila(r, false));
  } else for (const g of vis){
    const open = A.tog.has(g.k) ? A.tog.get(g.k) : false;
    const tr = el("tr","mz-gcab"); tr.title = open ? "Agrupar" : "Ver sus códigos"; tr.addEventListener("click", () => { A.tog.set(g.k, !open); render(); });
    const td0 = el("td","l"); td0.colSpan = 3;
    td0.append(el("span","chev", open ? "▾" : "▸"), el("b",null, g.nom), el("span","mz-n", ` · ${g.xs.length} ${g.xs.length === 1 ? "código" : "códigos"}: ${g.xs.map(x => x.agente).join(", ")}`));
    tr.append(td0, el("td","n", g.cli.toLocaleString("es-ES")), el("td","n", eur(g.imp)), el("td","n", fec(g.xs.map(x => x.ultimo).filter(Boolean).sort().pop())));
    b.append(tr); if (open) g.xs.forEach(r => fila(r, true));
  }
  t.append(b); w.append(t); return w;
}

async function guardar(r, valor){
  let v = limpio(valor);
  // con el mismo nombre que en AX no hace falta guardarlo: ya se agrupa por su nombre
  if (v && r.nombre && clave(v) === clave(r.nombre)) v = "";
  // si se escribe un agente que ya existe con otras mayúsculas, se usa tal cual está
  const ya = grupos().find(g => g.k === clave(v)); if (v && ya) v = ya.nom;
  const q = v ? await cm().from("agentes_grupos").upsert({ agente:r.agente, grupo:v, actualizado:new Date().toISOString() }, { onConflict:"agente" })
              : await cm().from("agentes_grupos").delete().eq("agente", r.agente);
  if (q.error){ toast("No se ha podido guardar: " + errTxt(q.error)); return; }
  r.grupo = v || null; r.agrupado = v || r.nombre || r.agente;
  toast(v ? `${r.agente} se analiza ahora como ${v}` : `${r.agente} se agrupa por su nombre (${r.nombre || r.agente})`);
  render();
}

async function exportar(){
  const cab = ["Código agente","Nombre en AX","Agrupar con","Se analiza como","Clientes","Pedidos 12 meses (€)","Último pedido"];
  const filas = grupos().flatMap(g => g.xs.map(r => [r.agente, r.nombre || "", r.grupo || "", g.nom, r.clientes, Math.round(r.importe_12m), fec(r.ultimo)]));
  const ws = sheet([cab, ...filas], [14, 30, 26, 30, 10, 18, 14]);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Agentes");
  await saveXlsx(wb, `Agentes_agrupados_${stamp()}.xlsx`);
}
