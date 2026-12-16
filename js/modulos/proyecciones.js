// APP B10 · Finanzas › Presupuestos › Proyecciones
// Proyección a varios años a partir de un presupuesto (año base). Pestañas:
//  · Hipótesis: por partida y año, % de incremento (o % sobre ventas en los costes variables) o importe anual; cada año
//    se abre en su distribución mensual. Manda siempre lo último que se cambia: si se tocan los meses, el anual pasa a ser
//    su suma; si después se cambia el anual, se reparte con el mismo peso que tenía cada mes.
//  · Evolución anual: la cuenta de resultados analítica por años (solo lectura) con % s/ ventas y variaciones.
// Datos: finanzas.proyecciones y finanzas.proy_lineas (migración 76). La base sale del Resumen analítico del presupuesto.
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { PYG_GRUPOS, PYG_CALC, calcColumna } from "./cierres_calc.js";
import { pygDePresupuesto, listaPresupuestos } from "./presupuestos.js";

const Q = { lista:null, loading:false, det:new Map(), cargando:new Set(), tab:"hip", mes:null, ab:new Map(), def:0, anios:null, metr:new Set(["imp","pct","vp","ve"]) };
const fz = () => sb.schema("finanzas");
const MESC = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const VAR = new Set(["C","D","E"]);              // costes variables: hipótesis en % sobre las ventas del año
const ING = new Set(["A","B","H"]);              // ingresos (en positivo); K se escribe con su signo; el resto son gastos
const puedeEd = () => nivel("presupuestos") === "editar";
const eur = (v, d = 0) => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v * 10 ** d) / 10 ** d; if (!r) return "0";
  const [e, f] = Math.abs(r).toFixed(d).split("."); return (r < 0 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (f ? "," + f : ""); };
const pctf = (v, d = 1) => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
function parseNum(t){
  t = String(t ?? "").replace(/[€%\s]/g, ""); if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t); return isFinite(n) ? n : NaN;
}
const sum12 = a => a.reduce((s, x) => s + (x || 0), 0);
const dialogo = (id, titulo, sub) => { let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog"); dlg.id = id; dlg.style.maxWidth = "560px"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f); f.append(el("h2",null,titulo)); if (sub) f.append(el("p","sub",sub)); return { dlg, f }; };
const campo = (lab, node, hint) => { const x = el("div","f"); x.append(el("label",null,lab), node); if (hint) x.append(el("span","hint",hint)); return x; };
function botones(f, dlg, txt){ const a = el("div","actions"); const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary", txt || "Guardar"); a.append(cn, ok); f.append(a); return ok; }

// ---------- Entrada ----------
export function renderProyecciones(app, ruta){
  const m = /^proyeccion-(\d+)$/.exec(ruta);
  if (ruta !== Q.ultRuta){ Q.ultRuta = ruta; if (m){ Q.det.delete(+m[1]); Q.mes = null; } else Q.lista = null; }
  if (m) return detalle(app, +m[1]);
  return lista(app);
}

// ---------- Lista ----------
async function cargarLista(){
  Q.loading = true;
  try{
    const [r, p] = await Promise.all([fz().from("proyecciones").select("*").order("actualizado_en", { ascending:false }), listaPresupuestos()]);
    if (r.error) throw r.error;
    Q.lista = r.data; Q.ptos = p;
  } catch(e){ console.error(e); toast("No se han podido cargar las proyecciones. ¿Está ejecutada la migración 76?"); Q.lista = []; Q.ptos = Q.ptos || []; }
  Q.loading = false; render();
}
function lista(app){
  document.title = "Proyecciones";
  cabecera(app, "Proyecciones", "Proyección de la cuenta de resultados analítica a varios años, partiendo de un presupuesto.", { txt:"Finanzas › Presupuestos" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  if (!Q.lista){ if (!Q.loading) cargarLista(); box.append(el("div","card empty","Cargando proyecciones…")); return; }
  const ctl = el("div","ctrl"), acc = el("div","acc");
  if (puedeEd()){ const nb = el("button","btn primary","Nueva proyección"); nb.addEventListener("click", () => dlgProy()); acc.append(nb); }
  ctl.append(acc); box.append(ctl);
  if (!Q.lista.length){ box.append(el("div","card empty", puedeEd() ? "Todavía no hay proyecciones. Crea una con «Nueva proyección» eligiendo el presupuesto de partida." : "Todavía no hay proyecciones.")); return; }
  const w = el("div","tblwrap"), t = el("table","tbl pto-lista"); w.append(t); box.append(w);
  const hr = el("tr"); for (const h of ["Proyección","Presupuesto base","Años proyectados","Modificada",""]) hr.append(el("th",null,h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const x of Q.lista){
    const pb = Q.ptos.find(p => p.id === x.presupuesto_id), tr = el("tr");
    const lk = el("a",null,x.nombre); lk.href = "#proyeccion-" + x.id; const tdn = el("td"); tdn.append(lk); if (x.descripcion) tdn.append(el("small","pto-desc", x.descripcion));
    const ac = el("td","pto-acc");
    if (puedeEd()){ const del = el("button","btn small danger","Eliminar"); del.addEventListener("click", () => eliminar(x)); ac.append(del); }
    tr.append(tdn, el("td",null, pb ? `${pb.nombre} · ${pb.anio}` : "—"), el("td",null, pb ? `${pb.anio + 1} – ${pb.anio + x.anios} (${x.anios})` : String(x.anios)),
      el("td",null, new Date(x.actualizado_en).toLocaleDateString("es-ES", { day:"2-digit", month:"2-digit", year:"numeric" })), ac);
    tb.append(tr);
  }
}
async function eliminar(x){
  if (!confirm(`¿Eliminar la proyección «${x.nombre}» con todas sus hipótesis?\n\nEl presupuesto base no se toca. No se puede deshacer.`)) return;
  const { error } = await fz().from("proyecciones").delete().eq("id", x.id);
  if (error){ console.error(error); return toast("No se ha podido eliminar"); }
  Q.det.delete(x.id); Q.lista = null; toast("Proyección eliminada"); render();
}
async function dlgProy(X){
  let ptos = Q.ptos; if (!ptos){ try { ptos = Q.ptos = await listaPresupuestos(); } catch(e){ console.error(e); return toast("No se han podido leer los presupuestos"); } }
  if (!X && !ptos.length) return toast("Primero hay que crear algún presupuesto");
  const { dlg, f } = dialogo("dlgProy", X ? "Datos de la proyección" : "Nueva proyección", X ? null : "Parte de un presupuesto (año base) y proyecta los años siguientes.");
  const nom = el("input"); nom.value = X ? X.pr.nombre : ""; const des = el("input"); des.value = X ? X.pr.descripcion || "" : "";
  const sel = el("select"); for (const p of ptos){ const o = el("option",null, `${p.anio} · ${p.nombre}${p.es_base ? " (base)" : ""}${p.oficial ? " · oficial" : ""}`); o.value = p.id; sel.append(o); }
  if (X){ sel.value = X.pr.presupuesto_id; sel.disabled = true; }
  const an = el("input"); an.type = "number"; an.min = 1; an.max = 10; an.value = X ? X.pr.anios : 3;
  f.append(campo("Nombre", nom), campo("Descripción", des), campo("Presupuesto base", sel, X ? "El presupuesto base no se cambia: las hipótesis van ligadas a sus partidas." : "Su cuenta de resultados analítica es el año de partida."),
    campo("Años a proyectar", an, "De 1 a 10 años siguientes al del presupuesto base." + (X ? " Si se reducen, las hipótesis de los años que sobran se borran." : "")));
  const err = el("span","err"); f.append(err); botones(f, dlg, X ? "Guardar" : "Crear");
  f.addEventListener("submit", async ev => { ev.preventDefault();
    const n = nom.value.trim(), a = +an.value; if (!n){ err.textContent = "Pon un nombre."; return; } if (!(a >= 1 && a <= 10) || a % 1){ err.textContent = "Años: de 1 a 10."; return; }
    if (X){
      let r = await fz().from("proyecciones").update({ nombre:n, descripcion:des.value.trim() || null, anios:a }).eq("id", X.pr.id).select("id");
      if (r.error || !r.data.length){ console.error(r.error); err.textContent = "No se ha podido guardar (¿permiso de edición?)."; return; }
      if (a < X.pr.anios){ r = await fz().from("proy_lineas").delete().eq("proyeccion_id", X.pr.id).gt("anio", X.base.p.anio + a); if (r.error) console.error(r.error); }
      dlg.close(); Q.det.delete(X.pr.id); Q.lista = null; render(); return;
    }
    const { data, error } = await fz().from("proyecciones").insert({ nombre:n, descripcion:des.value.trim() || null, presupuesto_id:+sel.value, anios:a }).select("id").single();
    if (error){ console.error(error); err.textContent = "No se ha podido crear (¿está ejecutada la migración 76 y tienes permiso de edición?)."; return; }
    dlg.close(); Q.lista = null; location.hash = "proyeccion-" + data.id; });
  dlg.showModal(); nom.focus();
}

// ---------- Datos de una proyección ----------
async function cargarDet(id){
  if (Q.cargando.has(id)) return; Q.cargando.add(id);
  try{
    const { data:pr, error } = await fz().from("proyecciones").select("*").eq("id", id).maybeSingle(); if (error) throw error;
    if (!pr){ Q.det.set(id, { noExiste:true }); return; }
    const base = await pygDePresupuesto(pr.presupuesto_id); if (!base){ Q.det.set(id, { sinBase:true, pr }); return; }
    const l = await fz().from("proy_lineas").select("*").eq("proyeccion_id", id); if (l.error) throw l.error;
    const lineas = new Map(l.data.map(x => [x.anio + "|" + x.clave, { modo:x.modo, valor:x.valor == null ? null : +x.valor, dist:Array.isArray(x.dist) ? x.dist.map(Number) : null }]));
    Q.det.set(id, { pr, base, lineas, arbol:arbol(base.G) });
  } catch(e){ console.error(e); toast("No se ha podido cargar la proyección."); Q.det.set(id, { error:true }); }
  finally { Q.cargando.delete(id); render(); }
}

// Árbol de partidas a partir del Resumen analítico del presupuesto. Hojas = donde se escriben las hipótesis.
// Personal de estructura se queda en M.O.E / M.O.I (sin el detalle por persona). Si un grupo no cuadra con la suma de sus
// hijos (p. ej. una unidad de negocio con ventas propias y subunidades), la diferencia va a una hoja «resto».
function arbol(G){
  const nodos = [], porKey = new Map();
  const add = n => { nodos.push(n); porKey.set(n.key, n); return n; };
  const baja = (src, padre, L, niv) => {
    const vistos = new Map();
    for (const h of src.hijos){
      let lab = h.lab || "(sin nombre)"; const c = (vistos.get(lab) || 0) + 1; vistos.set(lab, c); if (c > 1) lab += " (" + c + ")";
      const corta = L === "F" && niv === 1, n = add({ key:padre.key + "›" + lab, lab, L, niv, nota:h.nota, padre, hijos:[] }); padre.hijos.push(n);
      if (h.hijos && h.hijos.length && !corta){
        baja(h, n, L, niv + 1);
        const dif = h.meses.map((v, i) => (v || 0) - h.hijos.reduce((s, x) => s + (x.meses[i] || 0), 0));
        if (Math.abs(sum12(dif)) > 0.5){ const r = add({ key:n.key + "›(resto)", lab:"Resto de " + lab, L, niv:niv + 1, padre:n, hijos:[], base:dif }); n.hijos.push(r); }
      } else n.base = h.meses.map(v => v || 0);
    }
  };
  for (const g of PYG_GRUPOS){
    const L = g[0], r = add({ key:L, lab:g, L, niv:0, hijos:[], raiz:true });
    if (G[L]) baja(G[L], r, L, 1);
  }
  return { nodos, porKey, hojas:nodos.filter(n => n.base) };
}
const hojasDe = n => n.base ? [n] : n.hijos.flatMap(hojasDe);

// Cálculo de todos los años: V.get(key)[i] = { anual, meses[12] } (signo de la cuenta de resultados: ingresos +, gastos −)
function calcular(X){
  const b = X.base.p.anio, N = X.pr.anios, A = X.arbol, V = new Map(), dists = new Map();
  for (const n of A.nodos) V.set(n.key, Array.from({ length:N + 1 }, () => ({ anual:0, meses:Array(12).fill(0) })));
  const ventas = [];
  const fijaHoja = (h, i, meses) => { const v = V.get(h.key)[i]; v.meses = meses; v.anual = sum12(meses); };
  for (const h of A.hojas){ fijaHoja(h, 0, h.base.slice()); const s = sum12(h.base); dists.set(h.key, s ? h.base.map(x => x / s) : Array(12).fill(1 / 12)); }
  const totL = (L, i) => A.hojas.filter(h => h.L === L).reduce((s, h) => s + V.get(h.key)[i].anual, 0);
  ventas[0] = totL("A", 0);
  for (let i = 1; i <= N; i++){
    const y = b + i, orden = [...A.hojas.filter(h => !VAR.has(h.L)), ...A.hojas.filter(h => VAR.has(h.L))];
    for (const h of orden){
      if (VAR.has(h.L) && ventas[i] == null) ventas[i] = totL("A", i);
      const l = X.lineas.get(y + "|" + h.key), prev = V.get(h.key)[i - 1].anual;
      let anual;
      if (l && l.modo === "abs") anual = h.L === "K" ? l.valor : ING.has(h.L) ? Math.abs(l.valor) : -Math.abs(l.valor);
      else if (VAR.has(h.L)){ const pct = l ? l.valor : (ventas[i - 1] ? -prev / ventas[i - 1] * 100 : 0); anual = -ventas[i] * (pct || 0) / 100; }
      else anual = prev * (1 + ((l && l.valor) || 0) / 100);
      const d = l && l.dist ? l.dist : dists.get(h.key); dists.set(h.key, d);
      fijaHoja(h, i, d.map(x => anual * x));
    }
    if (ventas[i] == null) ventas[i] = totL("A", i);
  }
  // Grupos = suma de sus hojas (de abajo arriba)
  for (const n of [...A.nodos].reverse()) if (!n.base && n.hijos.length) for (let i = 0; i <= N; i++){ const v = V.get(n.key)[i]; for (const h of n.hijos){ const w = V.get(h.key)[i]; v.anual += w.anual; w.meses.forEach((x, m) => v.meses[m] += x); } }
  const cols = Array.from({ length:N + 1 }, (_, i) => calcColumna(g => V.get(g[0])[i].anual));
  const colsM = Array.from({ length:N + 1 }, (_, i) => Array.from({ length:12 }, (_, m) => calcColumna(g => V.get(g[0])[i].meses[m])));
  return { V, cols, colsM, ventas:cols.map(c => c.A), anios:Array.from({ length:N + 1 }, (_, i) => b + i) };
}

// ---------- Guardar hipótesis ----------
async function guardarLineas(X, filas, borrar){
  const id = X.pr.id;
  if (borrar && borrar.length){
    for (const [anio, claves] of agrupar(borrar)) for (let k = 0; k < claves.length; k += 15){ const r = await fz().from("proy_lineas").delete().eq("proyeccion_id", id).eq("anio", anio).in("clave", claves.slice(k, k + 15)); if (r.error){ console.error(r.error); toast("No se ha podido guardar: " + r.error.message); Q.det.delete(id); render(); return; } }
    for (const [a, k] of borrar) X.lineas.delete(a + "|" + k);
  }
  if (filas && filas.length){
    const rows = filas.map(f => ({ proyeccion_id:id, anio:f.anio, clave:f.clave, modo:f.modo, valor:f.valor, dist:f.dist || null, actualizado_en:new Date().toISOString() }));
    const r = await fz().from("proy_lineas").upsert(rows, { onConflict:"proyeccion_id,anio,clave" }).select("id");
    if (r.error || !r.data || r.data.length !== rows.length){ console.error(r.error); toast("No se ha podido guardar: " + ((r.error && r.error.message) || "sin permiso de edición en Presupuestos. Vuelve a cargar la página.")); Q.det.delete(id); render(); return; }
    for (const f of filas) X.lineas.set(f.anio + "|" + f.clave, { modo:f.modo, valor:f.valor, dist:f.dist || null });
  }
  Q.lista = null; render();
}
const agrupar = pares => { const m = new Map(); for (const [a, k] of pares){ if (!m.has(a)) m.set(a, []); m.get(a).push(k); } return m; };
const lin = (X, y, h) => X.lineas.get(y + "|" + h.key);
// % escrito en una partida (o en un grupo: se reparte a sus hojas)
function ponPct(X, C, n, i, v){
  const y = X.base.p.anio + i, H = hojasDe(n);
  // Vacío: se quita la hipótesis en % (en un grupo, solo la de las partidas que no tienen importe escrito)
  if (v == null) return guardarLineas(X, null, H.filter(h => { const l = lin(X, y, h); return l && (n.base || l.modo !== "abs"); }).map(h => [y, h.key]));
  if (!VAR.has(n.L)) return guardarLineas(X, H.map(h => ({ anio:y, clave:h.key, modo:"pct", valor:v, dist:(lin(X, y, h) || {}).dist })));
  // Costes variables: el % del grupo se reparte manteniendo el peso de cada partida
  const S = C.ventas[i], gp = S ? -C.V.get(n.key)[i].anual / S * 100 : 0;
  return guardarLineas(X, H.map(h => { const hp = S ? -C.V.get(h.key)[i].anual / S * 100 : 0; return { anio:y, clave:h.key, modo:"pctv", valor: n.base ? v : gp ? hp * v / gp : v / H.length, dist:(lin(X, y, h) || {}).dist }; }));
}
// Importe anual escrito (en un grupo se reparte en proporción a lo que tenía cada partida ese año)
function ponAbs(X, C, n, i, v){
  const y = X.base.p.anio + i, H = hojasDe(n);
  if (v == null) return guardarLineas(X, null, H.map(h => [y, h.key]));
  const tot = C.V.get(n.key)[i].anual;
  return guardarLineas(X, H.map(h => { const cur = C.V.get(h.key)[i].anual, sh = n.base ? 1 : tot ? cur / tot : 1 / H.length;
    return { anio:y, clave:h.key, modo:"abs", valor: n.L === "K" ? (n.base ? v : v * sh) : Math.abs(v) * Math.abs(sh), dist:(lin(X, y, h) || {}).dist }; }));
}
// Importe de un mes: el anual pasa a ser la suma de los meses y el reparto, el de esos meses
function ponMes(X, C, h, i, m, v){
  const y = X.base.p.anio + i, mm = C.V.get(h.key)[i].meses.slice();
  mm[m] = v == null ? 0 : h.L === "K" ? v : ING.has(h.L) ? Math.abs(v) : -Math.abs(v);
  const s = sum12(mm);
  return guardarLineas(X, [{ anio:y, clave:h.key, modo:"abs", valor: h.L === "K" ? s : Math.abs(s), dist: s ? mm.map(x => x / s) : null }]);
}

// ---------- Detalle ----------
function detalle(app, id){
  const X = Q.det.get(id);
  if (!X){ cargarDet(id); cabecera(app, "Proyección", null, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos"); app.append(el("div","pad card empty","Cargando proyección…")); return; }
  if (X.noExiste || X.error || X.sinBase){ cabecera(app, "Proyección", null, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos");
    const c = el("div","pad card empty", X.noExiste ? "Esta proyección no existe (puede que se haya eliminado)." : X.sinBase ? "El presupuesto base de esta proyección ya no existe." : "No se ha podido cargar."); const a = el("a",null," Volver a la lista"); a.href = "#proyecciones"; c.append(a); app.append(c); Q.det.delete(id); return; }
  const pr = X.pr, b = X.base.p, C = calcular(X); document.title = "Proyección: " + pr.nombre;
  cabecera(app, pr.nombre, `${pr.descripcion ? pr.descripcion + " · " : ""}Base: presupuesto «${b.nombre}» ${b.anio} · proyección ${b.anio + 1} – ${b.anio + pr.anios}`, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  const hdr = app.querySelector("header.top"), acc = el("div","pto-hacc");
  if (puedeEd()){ const rn = el("button","btn","Nombre y años"); rn.addEventListener("click", () => dlgProy(X)); acc.append(rn); }
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, "Proyección " + pr.nombre)); acc.append(ex);
  const vb = el("a","btn","Ver presupuesto base"); vb.href = "#presupuesto-" + b.id; acc.append(vb);
  const vl = el("a","btn","‹ Todas las proyecciones"); vl.href = "#proyecciones"; acc.append(vl);
  if (hdr) hdr.append(acc); else box.append(acc);
  const tabs = el("nav","tabs");
  for (const [k, t] of [["hip","Hipótesis"],["evo","Evolución anual"]]){ const a = el("a",null,t); a.href = "#proyeccion-" + id; if (Q.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); Q.tab = k; Q.mes = null; render(); }); tabs.append(a); }
  box.append(tabs);
  const ctl = el("div","ctrl"), ac2 = el("div","acc");
  const d1 = el("button","btn small","Desplegar todo"); d1.type = "button"; d1.addEventListener("click", () => { Q.ab = new Map(); Q.def = 99; render(); });
  const d2 = el("button","btn small","Agrupar todo"); d2.type = "button"; d2.addEventListener("click", () => { Q.ab = new Map(); Q.def = 0; render(); });
  ac2.append(d1, d2);
  if (Q.tab === "evo") ctl.append(filtroCols(C)); else if (Q.mes != null) ctl.append(selMes(C));
  ctl.append(ac2); box.append(ctl);
  if (Q.tab === "evo") tabEvolucion(box, X, C);
  else if (Q.mes != null && Q.mes > b.anio && Q.mes <= b.anio + pr.anios) tabMeses(box, X, C, Q.mes - b.anio);
  else { Q.mes = null; tabHipotesis(box, X, C); }
}

// Filas visibles (árbol plegable + filas calculadas de la cuenta analítica)
function filas(X){
  const out = [], vis = (n, padreAb) => { if (!padreAb) return; out.push({ n }); const ab = estaAb(n); for (const h of n.hijos) vis(h, ab); };
  for (const g of PYG_GRUPOS){ const L = g[0];
    PYG_CALC.filter(c => c.antes === L).forEach(c => out.push({ c }));
    vis(X.arbol.porKey.get(L), true);
    PYG_CALC.filter(c => c.tras === L).forEach(c => out.push({ c })); }
  return out;
}
const estaAb = n => n.hijos.length ? (Q.ab.has(n.key) ? Q.ab.get(n.key) : n.niv < Q.def) : false;
function celdaLab(n, nota){
  const td = el("td"); td.style.paddingLeft = (8 + 16 * n.niv + (n.hijos.length ? 0 : 24)) + "px";
  if (n.hijos.length){ const ab = estaAb(n), b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab));
    b.addEventListener("click", () => { Q.ab.set(n.key, !ab); render(); }); td.append(b); }
  td.append(document.createTextNode(n.lab)); if (nota) td.append(el("small","cie-nota", nota)); return td;
}
const clsFila = n => n.raiz ? "wk" : n.niv === 1 ? "cie-n2" : n.niv >= 3 ? "cie-lin" : null;
function filaCalc(c, vals, extra){
  const tr = el("tr", c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,c.lab));
  for (const v of vals) for (const [cls, txt] of extra(v)) tr.append(el("td","n" + (cls ? " " + cls : ""), txt));
  return tr;
}
const fmtCalc = (c, v) => c.pct ? (v == null ? "" : pctf(v * 100)) : eur(v);

// Input numérico; «hereda» = valor calculado que se muestra en gris cuando no hay hipótesis escrita
function inp(val, her, onSave, o = {}){
  const td = el("td","n pry-in" + (o.cls ? " " + o.cls : ""));
  const txt = val == null ? "" : eur(val, o.d ?? 0);
  if (!puedeEd() || o.ro){ td.textContent = txt; if (her) td.classList.add("pry-her"); return td; }
  const i = el("input","pin" + (o.pct ? " pin-s" : "") + (her ? " pin-her" : "")); i.value = txt; if (o.key) i.dataset.k = o.key; if (o.title) i.title = o.title;
  i.addEventListener("focus", () => i.select()); i.addEventListener("input", () => i.classList.remove("pin-her"));
  i.addEventListener("change", async () => { if (i.value.trim() === txt) return; const n = parseNum(i.value); if (Number.isNaN(n)){ toast("Número mal escrito"); i.value = txt; return; } await onSave(n); });
  td.append(i); return td;
}

// ---------- Pestaña Hipótesis ----------
function tabHipotesis(box, X, C){
  const b = X.base.p.anio, N = X.pr.anios;
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl"); w.append(t); box.append(w);
  const h1 = el("tr"), h2 = el("tr");
  const th0 = el("th",null,"Cuenta de resultados analítica"); th0.rowSpan = 2; h1.append(th0);
  const thb = el("th","n cie-acu", `${b} (base)`); thb.rowSpan = 2; h1.append(thb);
  for (let i = 1; i <= N; i++){ const th = el("th","pry-anio"); th.colSpan = 2; const bt = el("button","btn small", `${b + i} · meses ›`); bt.type = "button"; bt.title = "Abrir la distribución mensual de " + (b + i);
    bt.addEventListener("click", () => { Q.mes = b + i; render(); }); th.append(bt); h1.append(th);
    const a = el("th","n pry-sep","Δ % / % s/v"); a.title = "Incremento sobre el año anterior; en costes variables, % sobre las ventas del año"; h2.append(a, el("th","n","Importe")); }
  t.createTHead().append(h1, h2);
  const tb = el("tbody"); t.append(tb);
  for (const f of filas(X)){
    if (f.c){ tb.append(filaCalc(f.c, C.cols.map((c, i) => ({ v:c[f.c.id], i })), ({ v, i }) => i === 0 ? [["cie-acu", fmtCalc(f.c, v)]] : [["pry-sep", ""], [null, fmtCalc(f.c, v)]])); continue; }
    const n = f.n, vals = C.V.get(n.key), sinDatos = n.raiz && !n.hijos.length;
    const tr = el("tr", clsFila(n)); tr.append(celdaLab(n, sinDatos ? "sin datos en el presupuesto base" : null));
    tr.append(el("td","n cie-acu", eur(vals[0].anual)));
    for (let i = 1; i <= N; i++){
      const y = b + i, cur = vals[i].anual, prev = vals[i - 1].anual;
      const pct = VAR.has(n.L) ? (C.ventas[i] ? -cur / C.ventas[i] * 100 : null) : prev ? (cur - prev) / prev * 100 : null;   // gastos: + = el gasto sube
      const H = hojasDe(n), ls = H.map(h => lin(X, y, h)), escrita = n.base ? !!ls[0] : ls.length && ls.every(Boolean);
      const modoAbs = escrita && ls.every(l => l.modo === "abs");
      if (sinDatos){ tr.append(el("td","n pry-sep",""), el("td","n","")); continue; }
      tr.append(inp(pct, !escrita || modoAbs, v => ponPct(X, C, n, i, v), { pct:true, d:2, cls:"pry-sep", key:`p${i}|${n.key}`, title: VAR.has(n.L) ? "% sobre las ventas de " + y + " (vacío = el del año anterior)" : "% de incremento sobre " + (y - 1) + " (vacío = 0 %)" }));
      tr.append(inp(cur, !modoAbs, v => ponAbs(X, C, n, i, v), { key:`a${i}|${n.key}`, title: "Importe anual de " + y + (n.base ? "" : " (se reparte entre las partidas en proporción a su importe)") + ". Vacío = volver a la hipótesis en %" }));
    }
    tb.append(tr);
  }
  box.append(el("p","hint",`Escribe en cada año el % o el importe: manda lo último que se escribe (el otro se calcula). Δ % = incremento sobre el año anterior (ventas, personal de estructura, gastos de explotación, amortizaciones…; si no se escribe nada, 0 %). En consumos, M.O.D y costes de ventas el % es sobre las ventas del año (si no se escribe nada, se mantiene el del año anterior). Los gastos se pueden escribir en positivo: se restan solos. Lo escrito en un grupo se aplica a todas sus partidas. En gris, lo calculado; en negro, lo escrito. Con «${b + 1} · meses ›» se abre la distribución mensual de cada año.`));
}

// ---------- Distribución mensual de un año ----------
function selMes(C){
  const f = el("div","fld"), sg = el("div","seg");
  const vb = el("button",null,"‹ Hipótesis"); vb.type = "button"; vb.addEventListener("click", () => { Q.mes = null; render(); }); sg.append(vb);
  for (const y of C.anios.slice(1)){ const bt = el("button",null,String(y)); bt.type = "button"; bt.setAttribute("aria-pressed", String(Q.mes === y)); bt.addEventListener("click", () => { Q.mes = y; render(); }); sg.append(bt); }
  f.append(el("span",null,"Distribución mensual"), sg); return f;
}
function tabMeses(box, X, C, i){
  const y = X.base.p.anio + i, w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl"); w.append(t); box.append(w);
  const hr = el("tr"); hr.append(el("th",null,"Cuenta de resultados analítica " + y)); for (let m = 0; m < 12; m++) hr.append(el("th","n", `${MESC[m]} ${String(y).slice(2)}`)); hr.append(el("th","n cie-acu","Total " + y), el("th","n","% s/ cifra")); t.createTHead().append(hr);
  const tb = el("tbody"), A = C.ventas[i]; t.append(tb);
  for (const f of filas(X)){
    if (f.c){ const tr = el("tr", f.c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,f.c.lab)); for (let m = 0; m < 12; m++) tr.append(el("td","n", fmtCalc(f.c, C.colsM[i][m][f.c.id]))); tr.append(el("td","n cie-acu", fmtCalc(f.c, C.cols[i][f.c.id])), el("td","n", f.c.pct || !A ? "" : pctf(C.cols[i][f.c.id] / A * 100))); tb.append(tr); continue; }
    const n = f.n, v = C.V.get(n.key)[i], sinDatos = n.raiz && !n.hijos.length, l = n.base ? lin(X, y, n) : null;
    const tr = el("tr", clsFila(n)); tr.append(celdaLab(n, sinDatos ? "sin datos en el presupuesto base" : null));
    for (let m = 0; m < 12; m++) tr.append(n.base ? inp(v.meses[m], !(l && l.dist), x => ponMes(X, C, n, i, m, x), { key:`m${m}|${n.key}`, title:"Importe de " + MESC[m] + " " + y + ": el total del año pasa a ser la suma de los meses" }) : el("td","n", sinDatos ? "" : eur(v.meses[m])));
    tr.append(el("td","n cie-acu", sinDatos ? "" : eur(v.anual)), el("td","n", sinDatos || !A ? "" : pctf(v.anual / A * 100)));
    tb.append(tr);
  }
  box.append(el("p","hint",`Reparto mensual de ${y}. Por defecto cada partida se reparte como en el año anterior (el primer año, como en el presupuesto base). Si cambias un mes, el importe anual de esa partida pasa a ser la suma de sus meses; si después cambias el anual en Hipótesis, se reparte con el mismo peso que tiene ahora cada mes. En gris, el reparto heredado; en negro, el escrito.`));
}

// ---------- Pestaña Evolución anual (solo lectura) ----------
const pp = d => { const r = Math.round(d * 10) / 10; return (r > 0 ? "+" : "") + (r || 0).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " p.p."; };
const METR = [["imp","Importe"],["pct","% s/ ventas"],["vp","Var. % s/ año anterior"],["ve","Var. € s/ año anterior"]];
function filtroCols(C){
  if (!Q.anios) Q.anios = new Set(C.anios); for (const a of C.anios) if (Q.aniosVistos && !Q.aniosVistos.has(a)) Q.anios.add(a); Q.aniosVistos = new Set(C.anios);
  const d = el("details","pry-filtro"), s = el("summary","btn small", `Columnas (${[...Q.anios].filter(a => C.anios.includes(a)).length} años · ${Q.metr.size} datos) ▾`); d.append(s); d.open = !!Q.filtroAb;
  d.addEventListener("toggle", () => { Q.filtroAb = d.open; });
  const caja = el("div","pry-fcaja");
  const grupo = (tit, items, set) => { const g = el("fieldset"); g.append(el("legend",null,tit)); for (const [k, t] of items){ const lb = el("label"), ck = el("input"); ck.type = "checkbox"; ck.checked = set.has(k);
      ck.addEventListener("change", () => { if (ck.checked) set.add(k); else if (set.size > 1) set.delete(k); else { ck.checked = true; toast("Deja al menos una marcada"); return; } render(); }); lb.append(ck, document.createTextNode(" " + t)); g.append(lb); } return g; };
  caja.append(grupo("Años", C.anios.map((a, i) => [a, i ? String(a) : a + " (base)"]), Q.anios), grupo("Datos", METR, Q.metr)); d.append(caja); return d;
}
function tabEvolucion(box, X, C){
  const idx = C.anios.map((a, i) => i).filter(i => Q.anios.has(C.anios[i])), M = METR.filter(([k]) => Q.metr.has(k));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl"); w.append(t); box.append(w);
  const h1 = el("tr"), h2 = el("tr"); const th0 = el("th",null,"Cuenta de resultados analítica"); th0.rowSpan = 2; h1.append(th0);
  for (const i of idx){ const th = el("th","pry-anio", C.anios[i] + (i ? "" : " (base)")); th.colSpan = M.length; h1.append(th); M.forEach(([k, tt], j) => h2.append(el("th","n" + (j === 0 ? " pry-sep" : ""), k === "vp" ? "Var. %" : k === "ve" ? "Var. €" : tt))); }
  t.createTHead().append(h1, h2); const tb = el("tbody"); t.append(tb);
  const celdas = (cur, prev, i, A) => M.map(([k], j) => { const c = j === 0 ? "pry-sep" : null;
    if (k === "imp") return [c ? c + " cie-acu" : "cie-acu", eur(cur)];
    if (k === "pct") return [c, A && cur != null ? pctf(cur / A * 100) : ""];
    if (!i || cur == null || prev == null) return [c, ""];
    if (k === "vp") return [(c || "") + (cur - prev > 0.5 ? " pto-up" : cur - prev < -0.5 ? " pto-down" : ""), prev ? pctf((cur - prev) / prev * 100) : ""];
    return [c, Math.abs(cur - prev) < 0.5 ? "0" : (cur > prev ? "+" : "") + eur(cur - prev)]; });
  for (const f of filas(X)){
    if (f.c){ const tr = el("tr", f.c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,f.c.lab));
      for (const i of idx){ const cur = C.cols[i][f.c.id], prev = i ? C.cols[i - 1][f.c.id] : null;
        if (f.c.pct) M.forEach(([k], j) => tr.append(el("td","n" + (j === 0 ? " pry-sep" : ""), k === "imp" ? fmtCalc(f.c, cur) : k === "vp" && i && cur != null && prev != null ? pp((cur - prev) * 100) : "")));
        else for (const [cls, tx] of celdas(cur, prev, i, C.ventas[i])) tr.append(el("td","n" + (cls ? " " + cls : ""), tx)); }
      tb.append(tr); continue; }
    const n = f.n, vals = C.V.get(n.key), sinDatos = n.raiz && !n.hijos.length;
    const tr = el("tr", clsFila(n)); tr.append(celdaLab(n, sinDatos ? "sin datos en el presupuesto base" : null));
    for (const i of idx) for (const [cls, tx] of sinDatos ? M.map((_, j) => [j === 0 ? "pry-sep" : null, ""]) : celdas(vals[i].anual, i ? vals[i - 1].anual : null, i, C.ventas[i])) tr.append(el("td","n" + (cls ? " " + cls : ""), tx));
    tb.append(tr);
  }
  box.append(el("p","hint","Solo lectura: las cifras se cambian en Hipótesis. % s/ ventas = peso de cada partida sobre la cifra de negocio del año. Var. % = cuánto crece la partida sobre el año anterior (en un gasto, +5 % = el gasto sube un 5 %); Var. € = diferencia en la cuenta de resultados (los gastos van en negativo). En verde lo que mejora el resultado y en rojo lo que lo empeora. En las filas de %, la variación va en puntos porcentuales. Con «Columnas» eliges qué años y qué datos ver."));
}
