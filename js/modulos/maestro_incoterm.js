// APP B10 · Comercial › Maestro datos › Incoterm
// AX trae el Incoterm vacío o equivocado en parte de las facturas y las emitidas no se pueden modificar. Aquí se fijan las
// reglas que lo corrigen solo en la app (gana la primera que se cumple), las excepciones por cliente (mandan sobre las
// reglas) y la lista de errores de las facturas nuevas, para ir arreglando las fichas en AX.
// Los cambios se ven antes de guardar: la base de datos calcula el borrador sin escribir nada.
// Datos: comercial.incoterm_reglas, incoterm_excepciones, incoterm_config e incoterm_*() — migración 110.
import { sb, render, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const copia = x => JSON.parse(JSON.stringify(x));
const I = { G:null, B:null, res:null, prev:null, calc:false, seq:0, anio:null, loading:false, error:null, guardando:false,
  desde:null, err:null, errDe:null, errMsg:null, todos:false, nombres:new Map(), q:"", hall:null };

const num = (v, d = 0) => { const [e, f] = Math.abs(v).toFixed(d).split("."); return (v < 0 && +Math.abs(v).toFixed(d) ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (f ? "," + f : ""); };
const eur = v => num(+v || 0) + " €";
const dif = v => (v > 0 ? "+" : "") + eur(v);
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /incoterm_|does not exist|schema cache/i.test(errTxt(e));
const INC = ["EXW","DAP","CPT","DDP"];
const RES = { EXW:"EXW", DAP:"DAP", CPT:"CPT", DDP:"DDP", HABITUAL:"El habitual del cliente", OTROS:"Otros ingresos", AVISO:"Dejar el de AX y avisar" };
const nomInc = k => k === "" ? "Sin dato" : k === "OTROS" ? "Otros ingresos" : k;
const btn = (t, f, c = "btn small") => { const b = el("button", c, t); b.type = "button"; b.addEventListener("click", f); return b; };
const sucio = () => JSON.stringify(I.B) !== JSON.stringify(I.G);
const conOrden = R => R.map((r, i) => ({ ...r, orden:i + 1 }));

// Condición de una regla, en palabras
const lista = a => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " o " + a[a.length - 1];
function condicion(r){
  const c = [];
  if (r.incoterms) c.push("Incoterm " + lista(r.incoterms.map(x => x || "vacío")));
  if (r.modos) c.push("modo " + lista(r.modos.map(x => x === "" ? "vacío" : x === "*" ? "cualquiera informado" : x)));
  if (r.grupos) c.push("grupo " + lista(r.grupos));
  if (r.uens) c.push("UEN " + lista(r.uens));
  if (r.recoge) c.push("el cliente recoge en otros envíos (S/M)");
  return c.length ? c.join(" · ") : "Todas las facturas";
}
// Nombre de la regla que se aplicó (las claves son las del orden guardado)
const nomRegla = k => k === 0 ? "Se queda el de AX" : k === -1 ? "Excepción del cliente" : k === -2 ? "Sin dato: hay que preguntarlo" : (I.G.reglas[k - 1] || {}).nombre || "";

// ---------------- Datos ----------------
async function cargar(){
  I.loading = true; I.error = null;
  try{
    const [r, x, c, s] = await Promise.all([
      cm().from("incoterm_reglas").select("id,orden,nombre,activa,incoterms,modos,grupos,uens,recoge,resultado,nota").order("orden").order("id"),
      cm().from("incoterm_excepciones").select("cliente_cod,incoterm,nota").order("cliente_cod"),
      cm().from("incoterm_config").select("errores_desde").eq("id", 1),
      cm().rpc("incoterm_resumen", {})]);
    for (const q of [r, x, c, s]) if (q.error) throw q.error;
    I.G = { reglas:r.data.map(({ orden, ...o }) => o), excep:x.data, desde:(c.data[0] || {}).errores_desde || "2027-01-01" };
    I.B = copia(I.G); I.desde = I.G.desde; I.res = s.data; I.prev = null; I.err = null; I.errDe = null;
    const A = (I.res.anios || []).map(a => a.anio); if (!A.includes(I.anio)) I.anio = A[A.length - 1] || null;
  } catch(e){ console.error(e); I.error = e; }
  I.loading = false; render();
  if (!I.error && I.anio) detalle(-1, I.anio, false).then(d => { for (const f of d || []) I.nombres.set(f.cliente_cod, f.cliente); render(); });
}
// Filas de una función, por páginas (la API corta en 1.000)
async function paginas(fn, args, orden){
  const out = [];
  for (let i = 0;; i += 1000){
    let q = cm().rpc(fn, args); for (const o of orden) q = q.order(o);
    const r = await q.range(i, i + 999); if (r.error) throw r.error;
    out.push(...(r.data || [])); if ((r.data || []).length < 1000) return out;
  }
}
const borrador = () => ({ p_reglas:conOrden(I.B.reglas), p_excep:I.B.excep });
let tmo;
function cambio(){ I.seq++; clearTimeout(tmo); if (!sucio()){ I.prev = null; I.calc = false; render(); return; } I.calc = true; render(); tmo = setTimeout(previa, 300); }
async function previa(){
  const n = I.seq, r = await cm().rpc("incoterm_resumen", borrador());
  if (n !== I.seq) return; I.calc = false;
  if (r.error){ I.prev = null; toast("No se ha podido calcular el efecto: " + errTxt(r.error)); } else I.prev = r.data;
  render();
}
async function detalle(regla, anio, enBorrador){
  try{ return await paginas("incoterm_detalle", { p_regla:regla, p_anio:anio, ...(enBorrador ? borrador() : {}) }, ["cliente_cod","inc","modo","grupo","final"]); }
  catch(e){ console.error(e); return null; }
}
async function guardar(){
  if (I.guardando) return; I.guardando = true; render();
  const r = await cm().rpc("incoterm_guardar", { p_reglas:conOrden(I.B.reglas), p_excep:I.B.excep, p_desde:I.B.desde });
  I.guardando = false;
  if (r.error){ toast("No se ha podido guardar: " + errTxt(r.error)); render(); return; }
  toast("Reglas guardadas"); I.G = null; I.seq++; render();
}
async function cargarErrores(){
  const d = I.desde; I.errDe = d; I.errMsg = null;
  try{ const x = await paginas("incoterm_errores", { p_desde:d }, ["cliente_cod"]); if (I.errDe !== d) return; I.err = x.sort((a, b) => b.importe - a.importe); }
  catch(e){ console.error(e); if (I.errDe !== d) return; I.err = []; I.errMsg = errTxt(e); }
  render();
}

// ---------------- Pantalla ----------------
export function tabIncoterm(box){
  if (I.error){ box.append(el("p","err-msg", faltaMig(I.error) ? "Falta ejecutar en Supabase la migración 110 (110_reglas_incoterm.sql)." : "No se han podido leer las reglas: " + errTxt(I.error)), btn("Volver a leer", () => { I.error = null; render(); })); return; }
  if (!I.G){ if (!I.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  const E = ed(), A = I.res.anios || [], a = A.find(x => x.anio === I.anio);

  const top = el("div","ctrl mz-top");
  if (A.length){ const s = el("div","seg"); s.title = "Año de los importes";
    for (const x of A){ const b = btn(String(x.anio), () => { I.anio = x.anio; render(); }, ""); b.setAttribute("aria-pressed", String(x.anio === I.anio)); s.append(b); } top.append(s); }
  if (E && sucio()){ const acc = el("div","acc");
    const g = btn(I.guardando ? "Guardando…" : "Guardar cambios", guardar, "btn small primary"); g.disabled = I.guardando || I.calc;
    acc.append(el("span","mz-n", I.calc ? "Calculando el efecto… " : "Cambios sin guardar "), btn("Deshacer", () => { I.B = copia(I.G); cambio(); }), g); top.append(acc); }
  box.append(top);
  box.append(el("p","mz-metodo","El Incoterm de AX viene vacío o equivocado en parte de las facturas, y las ya emitidas no se pueden modificar. Estas reglas lo corrigen solo en la app: el dato de AX no cambia. Importes netos, con todos los descuentos."));

  const falta = A.filter(x => x.sin > 0);
  if (falta.length){ const c = el("div","card mz-aviso"), p = el("p",null,`No tienen cargado el Incoterm: ${falta.map(x => `${x.anio} (${num(x.sin)} líneas)`).join(", ")}. Vuelve a subir el Excel de facturas de cada año en `); p.style.margin = "0";
    const l = el("a",null,"Rappels de clientes"); l.href = "#rappels"; p.append(l, document.createTextNode(", con «Actualizar facturas con Excel».")); c.append(p); box.append(c); }

  if (a && a.con > 0) resumen(box);
  reglas(box, E); excepciones(box, E); errores(box, E);
}

const valor = (R, k, clave, campo = "v") => { const f = R && (R[k] || []).find(x => x.anio === I.anio && x.k === clave); return f ? +f[campo] : 0; };
function tabla(cab){ const t = el("table","tbl mz-tbl"), h = el("tr"); for (const [x, c] of cab) h.append(el("th", c, x)); t.createTHead().append(h); const b = el("tbody"); t.append(b); return [t, b]; }
const envuelve = (c, t) => { const w = el("div","tblwrap mz-wrap"); w.append(t); c.append(w); };

function resumen(box){
  const c = el("div","card"); box.append(c); c.append(el("h3",null,`Facturación ${I.anio} por Incoterm`));
  const P = I.prev, ks = new Set(); for (const R of [I.res, P]) if (R) for (const q of ["ax","final"]) for (const f of R[q]) if (f.anio === I.anio) ks.add(f.k);
  const ord = ["EXW","DAP","CPT","DDP"], fin = ["OTROS",""];
  const K = [...ord.filter(k => ks.has(k)), ...[...ks].filter(k => !ord.includes(k) && !fin.includes(k)).sort(), ...fin.filter(k => ks.has(k))];
  const [t, b] = tabla([["Incoterm","l"],["En AX","n"],["Con las reglas","n"],["Cambio","n"], ...(P ? [["Con tus cambios","n"],["Efecto","n"]] : [])]);
  const s = [0,0,0];
  const celdas = (tr, x, y, z) => { tr.append(el("td","n", eur(x)), el("td","n", eur(y)), el("td","n", Math.round(y - x) ? dif(y - x) : "")); if (P) tr.append(el("td","n", eur(z)), el("td","n", Math.round(z - y) ? dif(z - y) : "")); };
  for (const k of K){ const x = valor(I.res,"ax",k), y = valor(I.res,"final",k), z = valor(P,"final",k); s[0] += x; s[1] += y; s[2] += z;
    const tr = el("tr"); tr.append(el("td","l", nomInc(k))); celdas(tr, x, y, z); b.append(tr); }
  const tr = el("tr","mz-tot"); tr.append(el("td","l","Total")); celdas(tr, ...s); b.append(tr); envuelve(c, t);
}

function reglas(box, E){
  const c = el("div","card"); box.append(c);
  c.append(el("h3",null,"Reglas de conversión"), el("p","hint","Se miran de arriba abajo y gana la primera que se cumple. Una regla anulada no se aplica. Pulsa un importe para ver los clientes."));
  const P = I.prev, R = P || I.res, pend = sucio() && !P;
  const [t, b] = tabla([["",""],["Aplicar","c"],["Regla","l"],["Pasa a","l"],[`Mueve en ${I.anio || "el año"}`,"n"],["Facturas","n"], ...(P ? [["Antes","n"]] : []), ...(E ? [["",""]] : [])]);
  const importe = (k) => { const td = el("td","n"), v = valor(R,"reglas",k), n = valor(R,"reglas",k,"f");
    if (pend) td.textContent = "…"; else if (n) td.append(btn(eur(v), () => dlgDetalle(k, !!P), "mz-lnk")); else td.textContent = "–"; return [td, el("td","n", pend ? "…" : n ? num(n) : "–")]; };
  I.B.reglas.forEach((r, i) => {
    const tr = el("tr", r.activa ? "" : "mz-off"), mv = el("td","mz-mv");
    mv.append(el("span","mz-cod", String(i + 1)));
    if (E) for (const [s, d, l] of [["↑",-1,"Subir"],["↓",1,"Bajar"]]){ const q = btn(s, () => { const L = I.B.reglas; [L[i], L[i + d]] = [L[i + d], L[i]]; cambio(); }, "btn small mz-del"); q.title = l; q.setAttribute("aria-label", `${l} «${r.nombre}»`); q.disabled = !I.B.reglas[i + d]; mv.append(q); }
    const ta = el("td","c"), cb = el("input"); cb.type = "checkbox"; cb.checked = r.activa; cb.disabled = !E; cb.setAttribute("aria-label", `Aplicar «${r.nombre}»`); cb.addEventListener("change", () => { r.activa = cb.checked; cambio(); }); ta.append(cb);
    const tn = el("td","l mz-regla"); tn.append(el("b",null,r.nombre), el("div","mz-n",condicion(r))); if (r.nota) tn.append(el("div","mz-nota",r.nota));
    tr.append(mv, ta, tn, el("td","l",RES[r.resultado]), ...importe(i + 1));
    if (P){ const j = I.G.reglas.findIndex(x => x.id === r.id); tr.append(el("td","n", r.id && j >= 0 ? eur(valor(I.res,"reglas",j + 1)) : "nueva")); }
    if (E){ const q = el("td","mz-acc"); q.append(btn("Editar", () => dlgRegla(i)), document.createTextNode(" "), btn("Borrar", () => { if (confirm(`¿Borrar la regla «${r.nombre}»? Si solo quieres que no se aplique, desmarca «Aplicar».`)){ I.B.reglas.splice(i, 1); cambio(); } }, "btn small mz-del")); tr.append(q); }
    b.append(tr);
  });
  for (const [k, n] of [[-1,"Excepciones por cliente (van antes que las reglas)"],[0,"Se queda el Incoterm de AX"],[-2,"Sin dato: ninguna regla lo resuelve"]]){
    const tr = el("tr","mz-pie"); tr.append(el("td"), el("td"), el("td","l",n), el("td"), ...importe(k)); if (P) tr.append(el("td","n", eur(valor(I.res,"reglas",k)))); if (E) tr.append(el("td")); b.append(tr); }
  envuelve(c, t);
  if (E){ const d = el("div","ctrl"); d.style.marginTop = "10px"; d.append(btn("＋ Añadir regla", () => dlgRegla(-1))); c.append(d); }
}

function excepciones(box, E){
  const c = el("div","card"); box.append(c);
  c.append(el("h3",null,`Excepciones por cliente (${I.B.excep.length})`), el("p","hint","Todas las facturas del cliente llevan este Incoterm, aunque una regla diga otra cosa."));
  if (I.B.excep.length){
    const [t, b] = tabla([["Cuenta","l"],["Cliente","l"],["Incoterm","l"],["Nota","l"], ...(E ? [["",""]] : [])]);
    I.B.excep.forEach((x, i) => {
      const tr = el("tr"), ti = el("td","l"), tn = el("td","l");
      if (E){ const s = el("select"); for (const k of INC) s.append(new Option(k, k)); s.value = x.incoterm; s.setAttribute("aria-label","Incoterm de " + x.cliente_cod); s.addEventListener("change", () => { x.incoterm = s.value; cambio(); }); ti.append(s);
        const n = el("input","mz-ip"); n.value = x.nota || ""; n.style.minWidth = "320px"; n.setAttribute("aria-label","Nota de " + x.cliente_cod); n.addEventListener("change", () => { x.nota = n.value.trim() || null; cambio(); }); tn.append(n); }
      else { ti.textContent = x.incoterm; tn.textContent = x.nota || ""; }
      tr.append(el("td","l mz-cod",x.cliente_cod), el("td","l",I.nombres.get(x.cliente_cod) || ""), ti, tn);
      if (E){ const q = el("td"); q.append(btn("Quitar", () => { I.B.excep.splice(i, 1); cambio(); }, "btn small mz-del")); tr.append(q); }
      b.append(tr);
    });
    envuelve(c, t);
  }
  if (!E) return;
  const d = el("div","ctrl"); d.style.marginTop = "10px"; const q = el("input","mz-q"); q.type = "search"; q.placeholder = "Añadir: nombre o código del cliente"; q.value = I.q; q.dataset.k = "inc-q";
  let tm; q.addEventListener("input", () => { I.q = q.value; clearTimeout(tm); tm = setTimeout(async () => { const v = I.q.trim(); if (v.length < 3){ I.hall = null; render(); return; }
    const r = await cm().rpc("clientes_cuentas", { q:v }); if (I.q.trim() !== v) return; if (r.error){ toast("No se ha podido buscar: " + errTxt(r.error)); return; } I.hall = r.data || []; render(); }, 350); });
  d.append(q); c.append(d);
  if (I.hall){ const l = el("div","mz-hall"); if (!I.hall.length) l.append(el("p","dem-sub","Ningún cliente con ese nombre o código."));
    for (const h of I.hall.slice(0, 15)){ const ya = I.B.excep.some(x => x.cliente_cod === h.cliente_id);
      const b = btn(`${h.cliente_id} · ${h.nombre || ""}${ya ? " (ya está)" : ""}`, () => { I.nombres.set(h.cliente_id, h.nombre || ""); I.B.excep.push({ cliente_cod:h.cliente_id, incoterm:"EXW", nota:null }); I.q = ""; I.hall = null; toast("Añadido con EXW: elige su Incoterm"); cambio(); }); b.disabled = ya; l.append(b); }
    if (I.hall.length > 15) l.append(el("p","dem-sub",`Hay ${I.hall.length}: escribe más para afinar.`)); c.append(l); }
}

function errores(box, E){
  const c = el("div","card"); box.append(c);
  if (I.errDe !== I.desde){ I.err = null; cargarErrores(); }
  const L = I.err || [], pen = L.filter(x => !x.corregido), ver = I.todos ? L : pen;
  c.append(el("h3",null,`Errores en facturas nuevas${I.err ? ` (${pen.length} clientes)` : ""}`),
    el("p","hint","Clientes cuyas facturas salen de AX con el Incoterm equivocado, según las reglas guardadas. Un cliente se quita de la lista cuando su última factura ya sale bien. «Pedido» quiere decir que la ficha parece correcta y el error viene de ese pedido."));
  const d = el("div","ctrl"); const l1 = el("label","mz-desde"), f = el("input"); f.type = "date"; f.value = I.desde; f.addEventListener("change", () => { if (!/^20\d\d-/.test(f.value)) return; I.desde = f.value; if (E) I.B.desde = f.value; cambio(); }); l1.append(document.createTextNode("Facturas desde "), f); d.append(l1);
  const l2 = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = I.todos; cb.addEventListener("change", () => { I.todos = cb.checked; render(); }); l2.append(cb, document.createTextNode(` Ver también los ya corregidos (${L.length - pen.length})`)); d.append(l2);
  const ex = btn("Exportar a Excel", exportar); ex.disabled = !L.length; d.append(ex); c.append(d);
  if (I.errMsg){ c.append(el("p","err-msg","No se ha podido leer la lista: " + I.errMsg)); return; }
  if (!I.err){ c.append(el("p","dem-sub","Buscando errores…")); return; }
  const A = I.res.anios || [], ult = A.map(x => x.hasta).sort().pop();
  if (!ver.length){ c.append(el("p","dem-sub", !ult || ult < I.desde ? `Todavía no hay facturas cargadas desde el ${fec(I.desde)}. La lista saldrá sola al subirlas.` : "Ningún error pendiente.")); return; }
  const [t, b] = tabla([["Cuenta","l"],["Cliente","l"],["Agente","l"],["Ficha","l"],["Última factura","l"],["Correcto","l"],["Motivo","l"],["Corregir en","l"],["Facturas","n"],["Importe","n"],["Última","n"]]);
  for (const x of ver.slice(0, 200)){ const tr = el("tr", x.corregido ? "mz-off" : "");
    tr.append(el("td","l mz-cod",x.cliente_cod), el("td","l",x.cliente || ""), el("td","l",x.agente || ""), el("td","l", x.ficha == null ? "no está" : x.ficha || "vacío"), el("td","l",`${x.inc || "vacío"} · ${x.modo || "sin modo"}`),
      el("td","l",correcto(x)), el("td","l",nomRegla(x.regla)), el("td","l", x.corregido ? "Ya corregido" : x.donde === "pedido" ? "Pedido" : "Ficha"), el("td","n",num(x.facturas)), el("td","n",eur(x.importe)), el("td","n",fec(x.ultima))); b.append(tr); }
  envuelve(c, t); if (ver.length > 200) c.append(el("p","dem-sub",`Se ven los 200 de más importe de ${ver.length}. El Excel los trae todos.`));
}
const correcto = x => x.final === "" || x.final === x.inc ? "Preguntar" : x.final;

async function exportar(){
  try{
    const F = await paginas("incoterm_errores_facturas", { p_desde:I.desde }, ["cliente_cod","factura","inc","modo","final"]);
    const cor = new Set(I.err.filter(x => x.corregido).map(x => x.cliente_cod)), d = k => k ? new Date(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10)) : "";
    const a = [["Cuenta","Cliente","Grupo","Agente","Incoterm ficha","Incoterm última factura","Modo","Incoterm correcto","Motivo","Corregir en","Situación","Facturas","Importe (€)","Primera","Última"],
      ...I.err.map(x => [x.cliente_cod, x.cliente, x.grupo, x.agente, x.ficha == null ? "no está" : x.ficha || "vacío", x.inc || "vacío", x.modo || "sin modo", correcto(x), nomRegla(x.regla), x.donde === "pedido" ? "Pedido" : "Ficha", x.corregido ? "Ya corregido" : "Pendiente", +x.facturas, +x.importe, d(x.primera), d(x.ultima)])];
    const b = [["Factura","Fecha","Cuenta","Cliente","Incoterm AX","Modo","Incoterm correcto","Motivo","Situación del cliente","Importe (€)"],
      ...F.map(x => [x.factura, d(x.fecha), x.cliente_cod, x.cliente, x.inc || "vacío", x.modo || "sin modo", correcto(x), nomRegla(x.regla), cor.has(x.cliente_cod) ? "Ya corregido" : "Pendiente", +x.importe])];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet(a, [10,40,14,28,14,20,14,16,34,12,13,10,14,12,12]), "Clientes"); XLSX.utils.book_append_sheet(wb, sheet(b, [14,12,10,40,12,14,16,34,18,14]), "Facturas");
    await saveXlsx(wb, `Errores_Incoterm_${stamp()}.xlsx`);
  } catch(e){ console.error(e); toast("No se ha podido exportar: " + errTxt(e)); }
}

// ---------------- Ventanas ----------------
function ventana(id, tit, sub){ let g = document.getElementById(id); if (g) g.remove(); g = el("dialog","crm-dlg mz-dlg mz-dlgp mz-dlgi"); g.id = id; g.append(el("h2",null,tit)); if (sub) g.append(el("p","sub",sub)); document.body.append(g); g.addEventListener("close", () => g.remove()); return g; }

async function dlgDetalle(k, enB){
  const r = k > 0 ? (enB ? I.B : I.G).reglas[k - 1] : null, g = ventana("dlgIncDet", r ? r.nombre : nomRegla(k), `Clientes en ${I.anio}${enB ? ", con tus cambios sin guardar" : ""}.`), z = el("p","dem-sub","Cargando…"); g.append(z);
  const bts = el("div","fc-bts mz-bts"); bts.append(btn("Cerrar", () => g.close())); g.append(bts); g.showModal();
  const D = await detalle(k, I.anio, enB); if (!g.isConnected) return;
  if (!D){ z.textContent = "No se han podido leer los clientes."; return; }
  D.sort((a, b) => b.importe - a.importe); z.textContent = `${num(D.length)} filas${D.length > 300 ? "; se ven las 300 de más importe" : ""}.`;
  const [t, b] = tabla([["Cuenta","l"],["Cliente","l"],["En AX","l"],["Modo","l"],["Pasa a","l"],["Facturas","n"],["Importe","n"]]);
  for (const x of D.slice(0, 300)){ const tr = el("tr"); tr.append(el("td","l mz-cod",x.cliente_cod), el("td","l",x.cliente || ""), el("td","l",x.inc || "vacío"), el("td","l",x.modo || "sin modo"), el("td","l",nomInc(x.final)), el("td","n",num(x.facturas)), el("td","n",eur(x.importe))); b.append(tr); }
  const w = el("div","tblwrap mz-wrap"); w.append(t); bts.before(w);
}

function dlgRegla(i){
  const r = i >= 0 ? copia(I.B.reglas[i]) : { nombre:"", activa:true, incoterms:[""], modos:null, grupos:null, uens:null, recoge:false, resultado:"DAP", nota:null };
  const g = ventana("dlgIncRegla", i >= 0 ? "Editar regla" : "Añadir regla", "Tienen que cumplirse todas las condiciones que rellenes. Lo que dejes en blanco no se mira. Varios valores, separados por comas.");
  const f = el("div","mz-form"); g.append(f);
  const campo = (lab, n, ay) => { const l = el("label"); l.append(el("span",null,lab), n); if (ay) l.append(el("small",null,ay)); f.append(l); return n; };
  const txt = v => { const x = el("input"); x.value = v || ""; return x; };
  const nom = campo("Nombre", txt(r.nombre));
  const si = el("fieldset","mz-chks"); si.append(el("legend",null,"Incoterm de AX (sin marcar ninguno, cualquiera)")); const ci = [];
  for (const k of ["", ...INC, ...(r.incoterms || []).filter(x => x && !INC.includes(x))]){ const l = el("label","chk"), c = el("input"); c.type = "checkbox"; c.checked = (r.incoterms || []).includes(k); l.append(c, document.createTextNode(" " + (k || "Vacío"))); si.append(l); ci.push([k, c]); } f.append(si);
  const aTxt = a => a ? a.map(x => x === "" ? "vacío" : x === "*" ? "cualquiera" : x).join(", ") : "";
  const deTxt = (s, may) => { const a = [...new Set(s.split(",").map(x => x.trim()).filter(Boolean).map(x => /^vac[ií]o$/i.test(x) ? "" : /^cualquiera$/i.test(x) && may ? "*" : may ? x.toUpperCase() : x))]; return a.length ? a : null; };
  const mo = campo("Modo de entrega", txt(aTxt(r.modos)), "Por ejemplo: S/M, TRB, ONTIME. «vacío» = AX no trae modo; «cualquiera» = trae alguno.");
  const gr = campo("Grupo de clientes", txt(aTxt(r.grupos)), "Código de AX: LM, BCM, IBERGROUP…");
  const ue = campo("UEN", txt(aTxt(r.uens)), "Como viene en el Excel: Otros Ingresos, U.E.N. - Baño…");
  const lr = el("label","chk"), re = el("input"); re.type = "checkbox"; re.checked = r.recoge; lr.append(re, document.createTextNode(" Solo clientes que recogen en otros envíos (S/M)")); f.append(lr);
  const rs = el("select"); for (const [k, t] of Object.entries(RES)) rs.append(new Option(t, k)); rs.value = r.resultado; campo("Pasa a", rs);
  const no = campo("Nota", txt(r.nota));
  const bts = el("div","fc-bts mz-bts"); bts.append(btn("Cancelar", () => g.close()), btn("Aceptar", () => {
    const inc = ci.filter(x => x[1].checked).map(x => x[0]), n = { ...r, nombre:nom.value.trim(), incoterms:inc.length ? inc : null, modos:deTxt(mo.value, true), grupos:deTxt(gr.value, false), uens:deTxt(ue.value, false), recoge:re.checked, resultado:rs.value, nota:no.value.trim() || null };
    if (n.grupos) n.grupos = n.grupos.map(x => x.toUpperCase());
    if (!n.nombre){ toast("Pon un nombre a la regla"); nom.focus(); return; }
    if (!n.incoterms && !n.modos && !n.grupos && !n.uens && !n.recoge && !confirm("La regla no tiene ninguna condición: se aplicará a todas las facturas que lleguen a ella. ¿Seguir?")) return;
    if (i >= 0) I.B.reglas[i] = n; else I.B.reglas.push(n); g.close(); cambio();
  }, "btn small primary")); g.append(bts); g.showModal();
}
