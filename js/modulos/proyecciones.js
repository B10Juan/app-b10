// APP B10 · Finanzas › Presupuestos › Proyecciones
// Proyección a varios años a partir de un presupuesto (año base). Pestañas:
//  · Hipótesis: por partida y año, % de incremento (o % sobre ventas en los costes variables) o importe anual; cada año
//    se abre en su distribución mensual. Manda siempre lo último que se cambia: si se tocan los meses, el anual pasa a ser
//    su suma; si después se cambia el anual, se reparte con el mismo peso que tenía cada mes.
//  · Evolución anual: la cuenta de resultados analítica por años (solo lectura) con % s/ ventas y variaciones.
//  · Balance y tesorería (Fase 3): balance, tesorería, EOAF y ratios de cada año (pto_balance.js · motorProyeccion). El año
//    base es el presupuesto tal cual; cada año siguiente parte del 31/12 del anterior. Sus hipótesis se guardan en
//    finanzas.proy_balance (migración 94), una fila por año. Financieros (J) e impuesto (L) salen de aquí y pasan a la PyG.
// Datos: finanzas.proyecciones y finanzas.proy_lineas (migración 76). La base sale del Resumen analítico del presupuesto.
import { sb, render, cabecera, infoCabecera, nivel } from "../app.js";
import { el, toast, exportarVista, guardarLibro, menuOpciones } from "../util.js";
import { PYG_GRUPOS, PYG_CALC, calcColumna } from "./cierres_calc.js";
import { pygDePresupuesto, listaPresupuestos } from "./presupuestos.js";
import { motorProyeccion, tabBalanceProy, resumenBalProy, pintarProyInforme } from "./pto_balance.js";

const Q = { lista:null, loading:false, sel:new Set(), anioG:new Map(), cmp:null, det:new Map(), cargando:new Set(), tab:"pyg", vpyg:"hip", mes:null, ab:new Map(), def:0, anios:null, metr:new Set(["imp","pct","vp","ve"]) };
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
  const m = /^proyeccion-(\d+)$/.exec(ruta), c = /^proyecciones-comparar\/([\d,]+)$/.exec(ruta);
  if (ruta !== Q.ultRuta){ Q.ultRuta = ruta; if (m){ Q.det.delete(+m[1]); Q.mes = null; } else Q.lista = null; }
  if (m) return detalle(app, +m[1]);
  if (c) return comparar(app, c[1].split(",").map(Number));
  return lista(app);
}

// ---------- Datos ----------
// Lee todas las filas de una consulta (Supabase devuelve como mucho 1.000 por petición)
async function todas(q){
  const out = [];
  for (let d = 0; ; d += 1000){ const r = await q().range(d, d + 999); if (r.error) throw r.error; out.push(...r.data); if (r.data.length < 1000) return out; }
}
const normLinea = x => ({ modo:x.modo, valor:x.valor == null ? null : +x.valor, dist:Array.isArray(x.dist) ? x.dist.map(Number) : null });
const montaX = (pr, base, filas, bal) => ({ pr, base, lineas:new Map(filas.map(x => [x.anio + "|" + x.clave, normLinea(x)])), arbol:arbol(base.G),
  balHip:new Map((bal || []).map(x => [+x.anio, x.hip || {}])) });
// Hipótesis de balance por año (migración 94); si la tabla no existe aún, sin ellas
async function leerBal(q){ try { const r = await q(); if (r.error) throw r.error; return r.data || []; } catch(e){ console.warn("Sin proy_balance (¿migración 94?)", e); return []; } }

// ---------- Lista de escenarios (agrupados por año base, como Presupuestos) ----------
async function cargarLista(){
  Q.loading = true;
  try{
    const [r, p] = await Promise.all([fz().from("proyecciones").select("*").order("es_base", { ascending:false }).order("nombre"), listaPresupuestos()]);
    if (r.error) throw r.error;
    Q.ptos = p;
    const lin = r.data.length ? await todas(() => fz().from("proy_lineas").select("proyeccion_id,anio,clave,modo,valor,dist").order("id")) : [];
    const bal = r.data.length ? await leerBal(() => fz().from("proy_balance").select("proyeccion_id,anio,hip")) : [];
    const bases = new Map();
    for (const pid of [...new Set(r.data.map(x => x.presupuesto_id))]){ try { bases.set(pid, await pygDePresupuesto(pid)); } catch(e){ console.error(e); bases.set(pid, null); } }
    Q.res = new Map();
    for (const x of r.data){ const b = bases.get(x.presupuesto_id); if (!b) continue;
      const X = montaX(x, b, lin.filter(l => l.proyeccion_id === x.id), bal.filter(l => l.proyeccion_id === x.id)); Q.res.set(x.id, { X, C:calcular(X) }); }
    Q.lista = r.data;
  } catch(e){ console.error(e); toast("No se han podido cargar las proyecciones. ¿Están ejecutadas las migraciones 76 y 77?"); Q.lista = []; Q.ptos = Q.ptos || []; Q.res = new Map(); }
  Q.loading = false; render();
}
const anioBase = x => { const r = Q.res && Q.res.get(x.id); if (r) return r.X.base.p.anio; const p = (Q.ptos || []).find(p => p.id === x.presupuesto_id); return p ? p.anio : null; };
// Cifras de un escenario en un año (mismos conceptos que la lista de Presupuestos)
function resumen(C, y){
  const i = C.anios.indexOf(y); if (i < 0) return null; const v = C.cols[i];
  const n = x => -x || 0;   // gastos en positivo (y sin «-0»)
  return { ventas:v.A, consumo:n(v.C), mod:n(v.D), cvar:n(v.E), mg:v.MCo, est:n(v.F), gas:n(v.G), ebitda:v.EBITDA };
}
function lista(app){
  document.title = "Proyecciones";
  cabecera(app, "Proyecciones", null, { txt:"Finanzas › Presupuestos" }, "presupuestos");
  Q.infoBox = infoTitulo(app, "Escenarios de la cuenta de resultados analítica a varios años, cada uno a partir de un presupuesto. Uno es el escenario base del año; los demás se comparan con él. El oficial es el escenario aprobado (uno por año base).");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  if (!Q.lista){ if (!Q.loading) cargarLista(); box.append(el("div","card empty","Cargando proyecciones…")); return; }
  // Botones (comparar y nueva) a la altura del primer grupo, sin la franja blanca de arriba
  for (const id of [...Q.sel]) if (!Q.lista.some(x => x.id === id)) Q.sel.delete(id);
  const acc = el("div","acc pry-acc");
  if (Q.sel.size >= 2){ const cb = el("button","btn","Comparar seleccionados (" + Q.sel.size + ")"); cb.addEventListener("click", () => { location.hash = "proyecciones-comparar/" + [...Q.sel].join(","); }); acc.append(cb); }
  if (puedeEd()){ const nb = el("button","btn primary","Nueva proyección"); nb.addEventListener("click", () => dlgProy()); acc.append(nb); }
  if (!Q.lista.length){ const c0 = el("div","pry-gcab"); c0.append(el("span"), acc); box.append(c0); box.append(el("div","card empty", puedeEd() ? "Todavía no hay proyecciones. Crea una con «Nueva proyección» eligiendo el presupuesto de partida." : "Todavía no hay proyecciones.")); return; }
  if (!Q.abL) Q.abL = new Set();
  const suma = Rs => { const o = {}; for (const k of ["ventas","consumo","mod","cvar","mg","est","gas","ebitda"]) o[k] = Rs.reduce((s2, r) => s2 + (r[k] || 0), 0); return o; };
  const grupos = [...new Set(Q.lista.map(anioBase))].sort((a, b) => (b || 0) - (a || 0));
  grupos.forEach((a, gi) => {
    const L = Q.lista.filter(x => anioBase(x) === a);
    const cab = el("div","pry-gcab"); cab.append(el("h2","pto-anio", a ? `Base ${a}` : "Sin presupuesto base")); if (gi === 0) cab.append(acc);
    box.append(cab);
    const w = el("div","tblwrap"), t = el("table","tbl pto-lista"); w.append(t); box.append(w);
    const hr = el("tr"); for (const [h, n, title] of [["",0],["Proyección",0],["Presupuesto base · años",0],["Ventas",1,"Cifra de negocio: acumulado de todos los años (desplegando, cada año)"],["Consumos",1],["M.O.D",1,"Mano de obra directa, con ETT"],["Costes variables",1,"Comisiones, transportes de ventas y promociones"],["Mg. contribución",1,"Ventas − consumos − M.O.D − costes variables"],["M.O.E",1,"Personal de estructura: M.O.E y M.O.I"],["Gastos de explotación",1,"Otros gastos de la explotación (62x)"],["EBITDA",1,"Mg. contribución − M.O.E − gastos de explotación"],["Dif. EBITDA con la base",1,"Con el escenario base del grupo, en los mismos años"],["",0]]){ const th = el("th", n ? "n" : null, h); if (title) th.title = title; hr.append(th); }
    t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
    const base = L.find(x => x.es_base), rBase = base && Q.res.get(base.id);
    const imps = (R, rB, esBase) => { const imp = (v, cls, pct) => { const td = el("td","n" + (cls ? " " + cls : ""), eur(v)); if (pct && R.ventas) td.append(el("small","pto-pctl", pctf(Math.round(v / R.ventas * 1000) / 10))); return td; };
      const dif = rB && !esBase ? R.ebitda - rB.ebitda : null;
      return [imp(R.ventas), imp(R.consumo, null, true), imp(R.mod, null, true), imp(R.cvar, null, true), imp(R.mg, "pto-b", true), imp(R.est), imp(R.gas), imp(R.ebitda, "pto-b" + (R.ebitda < 0 ? " pto-neg" : ""), true),
        el("td","n" + (dif == null || Math.abs(dif) < 0.5 ? "" : dif > 0 ? " pto-up" : " pto-down"), dif == null ? "" : Math.abs(dif) < 0.5 ? "0" : (dif > 0 ? "+" : "") + eur(dif))]; };
    for (const x of L){
      const r = Q.res.get(x.id), anios = r ? r.C.anios : [], ab = Q.abL.has(x.id);
      const Rs = anios.map(y => resumen(r.C, y)), R = r ? suma(Rs) : null;
      // Acumulado de la base en los mismos años (si la base no llega a alguno, no se compara)
      const rBs = rBase ? anios.map(y => resumen(rBase.C, y)) : [], rB = rBase && rBs.every(Boolean) ? suma(rBs) : null;
      const tr = el("tr", x.es_base ? "pto-base" : null);
      const ck = el("input"); ck.type = "checkbox"; ck.checked = Q.sel.has(x.id); ck.title = "Seleccionar para comparar"; ck.setAttribute("aria-label","Seleccionar " + x.nombre + " para comparar");
      ck.addEventListener("change", () => { if (ck.checked) Q.sel.add(x.id); else Q.sel.delete(x.id); render(); });
      const tdc = el("td"); tdc.append(ck);
      const tdn = el("td");
      if (r){ const tg = el("button","pto-tog", ab ? "▾" : "▸"); tg.type = "button"; tg.title = ab ? "Agrupar" : "Desplegar: evolución por años"; tg.setAttribute("aria-expanded", String(ab));
        tg.addEventListener("click", () => { if (ab) Q.abL.delete(x.id); else Q.abL.add(x.id); render(); }); tdn.append(tg); }
      const lk = el("a",null,x.nombre); lk.href = "#proyeccion-" + x.id; tdn.append(lk);
      if (x.es_base) tdn.append(" ", el("span","tag neutral pry-tag","Base")); if (x.oficial) tdn.append(" ", el("span","tag ok pry-tag","Oficial"));   // etiquetas junto al nombre (sin columna propia)
      if (x.descripcion) tdn.append(el("small","pto-desc", x.descripcion));
      const pb = Q.ptos.find(p => p.id === x.presupuesto_id), tdb = el("td",null, pb ? pb.nombre : "—");
      if (r) tdb.append(el("small","pto-desc", `${anios[0]} – ${anios[anios.length - 1]} · acumulado`));
      tr.append(tdc, tdn, tdb);
      if (!R) tr.append(...Array.from({ length:9 }, (_, k) => el("td","n hint", k === 0 ? "sin presupuesto base" : "")));
      else tr.append(...imps(R, rB, x.es_base));
      const ac = el("td","pto-acc");
      if (puedeEd()) ac.append(menuOpciones([
        { txt:"Duplicar", fn:() => duplicar(x), title:"Otro escenario con las mismas hipótesis" },
        x.es_base ? null : { txt:"Marcar como base", fn:() => marcar(x, "es_base", true), title:"Escenario base del grupo: con él se comparan los demás" },
        { txt: x.oficial ? "Quitar oficial" : "Marcar oficial", fn:() => marcar(x, "oficial", !x.oficial), title:"El oficial es el escenario aprobado (solo puede haber uno por año base)" },
        { txt:"Eliminar", fn:() => eliminar(x), peligro:true },
      ]));
      ac.append(el("small","pto-desc", "mod. " + new Date(x.actualizado_en).toLocaleDateString("es-ES", { day:"2-digit", month:"2-digit", year:"numeric" })));   // fecha bajo Opciones (sin columna propia)
      tr.append(ac); tb.append(tr);
      // Desplegado: un renglón por año (el primero es el presupuesto base)
      if (r && ab) anios.forEach((y, k) => { const Ry = Rs[k], rBy = rBase ? resumen(rBase.C, y) : null, sub = el("tr","pry-sub");
        sub.append(el("td"), el("td","pry-sub-lab", k ? String(y) : `${y} (presupuesto base)`), el("td"), ...imps(Ry, rBy, x.es_base), el("td")); tb.append(sub); });
    }
  });
  nota(box, "Importes en euros: en cada proyección, el acumulado de todos sus años (del presupuesto base al último año proyectado); con ▸ se despliega la evolución año a año. Ventas = cifra de negocio. Costes variables = comisiones, transportes de ventas y promociones. Mg. contribución = ventas − consumos − M.O.D − costes variables. M.O.E = personal de estructura (M.O.E y M.O.I). Gastos de explotación = otros gastos de la explotación. EBITDA = Mg. contribución − M.O.E − gastos de explotación. Debajo, el % sobre las ventas. Dif. EBITDA con la base: con el escenario base del grupo en los mismos años; positiva (verde) = mejor. Marca dos o más escenarios para compararlos.");
}
async function marcar(x, campo, v){
  // Solo un escenario base y un oficial por año base: al marcar uno se desmarcan los demás del grupo
  const otros = v ? Q.lista.filter(o => o.id !== x.id && o[campo] && anioBase(o) === anioBase(x)).map(o => o.id) : [];
  if (otros.length){ const r = await fz().from("proyecciones").update({ [campo]:false }).in("id", otros); if (r.error){ console.error(r.error); return toast("No se ha podido cambiar. ¿Está ejecutada la migración 77?"); } }
  const r = await fz().from("proyecciones").update({ [campo]:v }).eq("id", x.id).select("id");
  if (r.error || !r.data.length){ console.error(r.error); return toast("No se ha podido cambiar. ¿Está ejecutada la migración 77 y tienes permiso de edición?"); }
  Q.lista = null; render();
}
async function eliminar(x){
  if (!confirm(`¿Eliminar la proyección «${x.nombre}» con todas sus hipótesis?\n\nEl presupuesto base no se toca. No se puede deshacer.`)) return;
  const { error } = await fz().from("proyecciones").delete().eq("id", x.id);
  if (error){ console.error(error); return toast("No se ha podido eliminar"); }
  Q.sel.delete(x.id); Q.det.delete(x.id); Q.lista = null; toast("Proyección eliminada"); render();
}
// Duplicar: nueva proyección con el mismo presupuesto base, años e hipótesis
function duplicar(x){
  const { dlg, f } = dialogo("dlgProyDup", "Duplicar proyección", `Copia «${x.nombre}» con todas sus hipótesis, para hacer otro escenario.`);
  const nom = el("input"); nom.value = x.nombre + " (copia)"; const des = el("input"); des.value = x.descripcion || "";
  f.append(campo("Nombre", nom), campo("Descripción", des)); const err = el("span","err"); f.append(err); botones(f, dlg, "Duplicar");
  f.addEventListener("submit", async ev => { ev.preventDefault(); const n = nom.value.trim(); if (!n){ err.textContent = "Pon un nombre."; return; }
    try{
      const { data, error } = await fz().from("proyecciones").insert({ nombre:n, descripcion:des.value.trim() || null, presupuesto_id:x.presupuesto_id, anios:x.anios }).select("id").single(); if (error) throw error;
      const L = await todas(() => fz().from("proy_lineas").select("anio,clave,modo,valor,dist").eq("proyeccion_id", x.id).order("id"));
      for (let k = 0; k < L.length; k += 500){ const r = await fz().from("proy_lineas").insert(L.slice(k, k + 500).map(l => ({ ...l, proyeccion_id:data.id }))); if (r.error) throw r.error; }
      const B = await leerBal(() => fz().from("proy_balance").select("anio,hip").eq("proyeccion_id", x.id));
      if (B.length){ const r = await fz().from("proy_balance").insert(B.map(b => ({ ...b, proyeccion_id:data.id }))); if (r.error) throw r.error; }
      dlg.close(); Q.lista = null; toast("Proyección duplicada"); render();
    } catch(e){ console.error(e); err.textContent = "No se ha podido duplicar (¿permiso de edición?)."; }
  });
  dlg.showModal(); nom.select();
}
async function dlgProy(X){
  let ptos; try { ptos = Q.ptos = await listaPresupuestos(); } catch(e){ console.error(e); return toast("No se han podido leer los presupuestos"); }   // siempre al día
  if (!X && !ptos.length) return toast("Primero hay que crear algún presupuesto");
  const { dlg, f } = dialogo("dlgProy", X ? "Datos de la proyección" : "Nueva proyección", X ? null : "Parte de un presupuesto (año base) y proyecta los años siguientes.");
  const nom = el("input"); nom.value = X ? X.pr.nombre : ""; const des = el("input"); des.value = X ? X.pr.descripcion || "" : "";
  const sel = el("select"); for (const p of ptos){ const o = el("option",null, `${p.anio} · ${p.nombre}${p.es_base ? " (base)" : ""}${p.oficial ? " · oficial" : ""}`); o.value = p.id; sel.append(o); }
  if (X) sel.value = X.pr.presupuesto_id;
  const an = el("input"); an.type = "number"; an.min = 1; an.max = 10; an.value = X ? X.pr.anios : 3;
  f.append(campo("Nombre", nom), campo("Descripción", des), campo("Presupuesto base", sel, X ? "Si lo cambias, se recalcula todo con las mismas hipótesis: los % se aplican a las cifras del nuevo presupuesto y los importes escritos se mantienen. Si el nuevo es de otro año, las hipótesis se mueven con él (las del 1.er año proyectado siguen en el 1.er año)." : "Su cuenta de resultados analítica es el año de partida."),
    campo("Años a proyectar", an, "De 1 a 10 años siguientes al del presupuesto base." + (X ? " Si se reducen, las hipótesis de los años que sobran se borran." : "")));
  const err = el("span","err"); f.append(err); botones(f, dlg, X ? "Guardar" : "Crear");
  f.addEventListener("submit", async ev => { ev.preventDefault();
    const n = nom.value.trim(), a = +an.value, pid = +sel.value; if (!n){ err.textContent = "Pon un nombre."; return; } if (!(a >= 1 && a <= 10) || a % 1){ err.textContent = "Años: de 1 a 10."; return; }
    if (X){
      const pNuevo = ptos.find(p => p.id === pid), delta = pNuevo ? pNuevo.anio - X.base.p.anio : 0;
      if (pid !== X.pr.presupuesto_id && !confirm(`¿Cambiar el presupuesto base a «${pNuevo.nombre}» (${pNuevo.anio})?\n\nSe recalcula toda la proyección con las hipótesis que tiene.` + (delta ? `\nLas hipótesis se mueven ${Math.abs(delta)} año(s) ${delta > 0 ? "adelante" : "atrás"}.` : ""))) return;
      try{
        // Si el año base cambia, las hipótesis se mueven con él (en orden, para no chocar con la clave única proyección-año-partida)
        if (pid !== X.pr.presupuesto_id && delta){
          const anios = [...new Set([...X.lineas.keys()].map(k => +k.split("|")[0]))].sort((p, q) => delta > 0 ? q - p : p - q);
          for (const y of anios){ const r = await fz().from("proy_lineas").update({ anio:y + delta }).eq("proyeccion_id", X.pr.id).eq("anio", y); if (r.error) throw r.error; }
          const ab = [...X.balHip.keys()].sort((p, q) => delta > 0 ? q - p : p - q);
          for (const y of ab){ const r = await fz().from("proy_balance").update({ anio:y + delta }).eq("proyeccion_id", X.pr.id).eq("anio", y); if (r.error) throw r.error; }
        }
        let r = await fz().from("proyecciones").update({ nombre:n, descripcion:des.value.trim() || null, anios:a, presupuesto_id:pid }).eq("id", X.pr.id).select("id");
        if (r.error || !r.data.length) throw r.error || new Error("sin permiso");
        const bNueva = (pNuevo ? pNuevo.anio : X.base.p.anio);
        r = await fz().from("proy_lineas").delete().eq("proyeccion_id", X.pr.id).gt("anio", bNueva + a); if (r.error) console.error(r.error);
        r = await fz().from("proy_balance").delete().eq("proyeccion_id", X.pr.id).gt("anio", bNueva + a); if (r.error) console.error(r.error);
      } catch(e){ console.error(e); err.textContent = "No se ha podido guardar (¿permiso de edición?)."; Q.det.delete(X.pr.id); return; }
      dlg.close(); Q.det.delete(X.pr.id); Q.lista = null; render(); return;
    }
    const pNuevo = ptos.find(p => p.id === pid), haySin = !(Q.lista || []).some(o => anioBase(o) === (pNuevo && pNuevo.anio));
    let r = await fz().from("proyecciones").insert({ nombre:n, descripcion:des.value.trim() || null, presupuesto_id:pid, anios:a, ...(haySin ? { es_base:true } : {}) }).select("id").single();
    if (r.error && haySin){ console.warn(r.error); r = await fz().from("proyecciones").insert({ nombre:n, descripcion:des.value.trim() || null, presupuesto_id:pid, anios:a }).select("id").single(); }   // sin la migración 77
    if (r.error){ console.error(r.error); err.textContent = "No se ha podido crear (¿está ejecutada la migración 76 y tienes permiso de edición?)."; return; }
    dlg.close(); Q.lista = null; location.hash = "proyeccion-" + r.data.id; });
  dlg.showModal(); nom.focus();
}

// ---------- Datos de una proyección ----------
async function cargarDet(id){
  if (Q.cargando.has(id)) return; Q.cargando.add(id);
  try{
    const { data:pr, error } = await fz().from("proyecciones").select("*").eq("id", id).maybeSingle(); if (error) throw error;
    if (!pr){ Q.det.set(id, { noExiste:true }); return; }
    const base = await pygDePresupuesto(pr.presupuesto_id); if (!base){ Q.det.set(id, { sinBase:true, pr }); return; }
    const l = await todas(() => fz().from("proy_lineas").select("*").eq("proyeccion_id", id).order("id"));
    const bl = await leerBal(() => fz().from("proy_balance").select("anio,hip").eq("proyeccion_id", id));
    Q.det.set(id, montaX(pr, base, l, bl));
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
      // En G y K la clave va por el código (621, 621000001…): así las hipótesis siguen valiendo si cambia el nombre de la cuenta o el presupuesto base
      const seg = (L === "G" || L === "K") && / · /.test(lab) ? lab.split(" · ")[0] : lab;
      const corta = L === "F" && niv === 1, n = add({ key:padre.key + "›" + seg, lab, L, niv, nota:h.nota, padre, hijos:[] }); padre.hijos.push(n);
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

// ---------- Balance y tesorería (Fase 3) ----------
const BALK = "bal›";   // clave de las hipótesis de balance en proy_lineas
const pygAnio = (C, i) => { const o = {}; for (const L of ["A","B","C","D","E","F","G","H","I","K"]) o[L] = C.V.get(L)[i].meses.slice(); return o; };
// Motor de balance de toda la proyección (memorizado mientras no cambien sus datos)
function cadenaBal(X, C){
  const b = X.base.p.anio, N = X.pr.anios, pygs = C.anios.map((_, i) => pygAnio(C, i));
  const hipEsc = i => X.balHip.get(b + i) || {};
  const anios = []; for (let i = 1; i <= N; i++) anios.push({ Y:b + i, pyg:pygs[i], hip:hipEsc(i) });
  const base = { pyg:pygs[0], hip:(X.base.bal && X.base.bal.hip) || {} }, key = JSON.stringify([b, base, anios]);
  if (!Q.balMemo) Q.balMemo = new Map();
  const mm = Q.balMemo.get(X.pr.id); if (mm && mm.key === key) return mm.r;
  const P = motorProyeccion(b, base, anios), r = { P, pygs, hipEsc, hipBase:base.hip };
  if (P.Ms) Q.balMemo.set(X.pr.id, { key, r });
  return r;
}
// Lleva a la cuenta de resultados los financieros (J) y el impuesto (L) calculados en el balance
function conJL(C, P){
  if (!P || !P.Ms || C.jl) return C;
  P.Ms.forEach((M, i) => { if (i >= C.cols.length) return;
    for (const [L, f] of [["J", m => m.J], ["L", m => m.L]]){ const meses = Array(12).fill(0); for (const m of M.meses) meses[m.i] = f(m) || 0; const v = C.V.get(L)[i]; v.meses = meses; v.anual = sum12(meses); } });
  C.cols = C.cols.map((_, i) => calcColumna(g => C.V.get(g[0])[i].anual));
  C.colsM = C.cols.map((_, i) => Array.from({ length:12 }, (_, m) => calcColumna(g => C.V.get(g[0])[i].meses[m])));
  C.jl = true; return C;
}
const esJL = (C, n) => !!C.jl && n.raiz && (n.L === "J" || n.L === "L");
const sinDat = (C, n) => n.raiz && !n.hijos.length && !esJL(C, n);
const notaFila = (C, n) => esJL(C, n) ? "calculado en Balance y tesorería" : sinDat(C, n) ? "sin datos en el presupuesto base" : null;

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
// Hipótesis de balance de un año: se mezclan con las que ya tiene (null = quitar esa clave)
async function guardarBal(X, y, patch){
  const h = { ...(X.balHip.get(y) || {}) }; for (const [k, v] of Object.entries(patch)){ if (v == null) delete h[k]; else h[k] = v; }
  const r = await fz().from("proy_balance").upsert({ proyeccion_id:X.pr.id, anio:y, hip:h, actualizado_en:new Date().toISOString() }, { onConflict:"proyeccion_id,anio" }).select("anio");
  if (r.error || !r.data || !r.data.length){ console.error(r.error); toast("No se ha podido guardar: " + ((r.error && r.error.message) || "sin permiso de edición en Presupuestos") + (r.error && /proy_balance/.test(r.error.message || "") ? " (¿migración 94?)" : "")); return; }
  X.balHip.set(y, h); Q.lista = null; render();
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

// «i» de información junto al título (como en Cierres): sustituye al subtítulo y recoge las explicaciones de la pantalla
function infoTitulo(app, sub){ return infoCabecera(app, sub); }   // la «i» es común a la app (app.js)
// Explicaciones de la pantalla: en la «i» del título si la hay; si no, debajo de la tabla
const nota = (box, txt) => (Q.infoBox && Q.infoBox.isConnected ? Q.infoBox : box).append(el("p", Q.infoBox && Q.infoBox.isConnected ? null : "hint", txt));
// La tabla tiene su propio scroll: se conserva al volver a pintar (desplegar un grupo, escribir una cifra…)
function guardaScroll(w, clave){
  const s = Q.scr && Q.scr.k === clave ? Q.scr : null;
  w.addEventListener("scroll", () => { Q.scr = { k:clave, t:w.scrollTop, l:w.scrollLeft }; }, { passive:true });
  if (s) requestAnimationFrame(() => { w.scrollTop = s.t; w.scrollLeft = s.l; });
}

// Hipótesis que no encuentran su partida en el presupuesto base: lista para revisarlas y borrarlas una a una
const claveLeg = c => c.split("›").join(" › ");
function huerfanas(X){
  const b = X.base.p.anio, N = X.pr.anios;
  return [...X.lineas.entries()].map(([k, l]) => ({ y:+k.split("|")[0], c:k.slice(k.indexOf("|") + 1), l }))
    .filter(h => h.y > b && h.y <= b + N && !h.c.startsWith(BALK) && !X.arbol.porKey.has(h.c))
    .sort((p, q) => p.c.localeCompare(q.c) || p.y - q.y);
}
function dlgHuerfanas(X){
  const { dlg, f } = dialogo("dlgProyHuer", "Hipótesis sin partida", `No encuentran su partida en el presupuesto base «${X.base.p.nombre}» ${X.base.p.anio} y no se están aplicando. Suele pasar al cambiar el presupuesto base o cuando una cuenta ha cambiado de grupo o de nombre. Si la misma cuenta está en otra partida, «Pasar a esa partida» la vuelve a aplicar; borra las que sobren. Las que dejes siguen sin aplicarse.`);
  dlg.style.maxWidth = "min(980px, 96vw)";
  const box = el("div"); f.append(box);
  const qué = l => l.modo === "abs" ? `Importe anual ${eur(l.valor)} €${l.dist ? " (con reparto mensual propio)" : ""}` : l.modo === "pctv" ? `${pctf(l.valor, 2)} s/ ventas` : `${l.valor > 0 ? "+" : ""}${pctf(l.valor, 2)} s/ año anterior`;
  // Partida del presupuesto con el mismo último tramo (p. ej. la misma cuenta en otro grupo): solo como pista
  const pista = c => { const seg = c.split("›").pop(), cand = X.arbol.nodos.filter(n => n.key.split("›").pop() === seg); return cand.length === 1 ? cand[0] : null; };
  const pinta = () => {
    box.textContent = ""; const H = huerfanas(X);
    if (!H.length){ box.append(el("p","hint","No queda ninguna.")); return; }
    const w = el("div","tblwrap"), t = el("table","tbl"); w.append(t); box.append(w);
    const hr = el("tr"); for (const [x, n] of [["Partida",0],["Año",1],["Hipótesis",0],["",0]]) hr.append(el("th", n ? "n" : null, x)); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    for (const h of H){
      const tr = el("tr"), tp = el("td",null, claveLeg(h.c)), ps = pista(h.c);
      if (ps){ const sm = el("small","pto-desc", "En el presupuesto está como: " + claveLeg(ps.key)); sm.style.display = "block"; tp.append(sm); }
      const ta = el("td","pto-acc");
      // Pasar la hipótesis a la partida equivalente (si es una partida final y no tiene ya hipótesis ese año)
      if (puedeEd() && ps && ps.base && !X.lineas.has(h.y + "|" + ps.key)){ const mv = el("button","btn small","Pasar a esa partida"); mv.type = "button";
        mv.addEventListener("click", async () => { mv.disabled = true; await guardarLineas(X, [{ anio:h.y, clave:ps.key, modo:h.l.modo, valor:h.l.valor, dist:h.l.dist }], [[h.y, h.c]]); pinta(); }); ta.append(mv, " "); }
      if (puedeEd()){ const bb = el("button","btn small danger","Borrar"); bb.type = "button"; bb.addEventListener("click", async () => { bb.disabled = true; await guardarLineas(X, null, [[h.y, h.c]]); pinta(); }); ta.append(bb); }
      tr.append(tp, el("td","n", String(h.y)), el("td",null, qué(h.l)), ta); tb.append(tr);
    }
  };
  pinta();
  const a = el("div","actions");
  if (puedeEd()){ const todas = el("button","btn danger","Borrar todas"); todas.type = "button";
    todas.addEventListener("click", async () => { const H = huerfanas(X); if (!H.length || !confirm(`¿Borrar las ${H.length} hipótesis sin partida? No se puede deshacer.`)) return; await guardarLineas(X, null, H.map(h => [h.y, h.c])); pinta(); }); a.append(todas); }
  const ok = el("button","btn primary","Cerrar"); a.append(ok); f.append(a);
  dlg.showModal();
}

// ---------- Detalle ----------
function detalle(app, id){
  const X = Q.det.get(id);
  if (!X){ cargarDet(id); cabecera(app, "Proyección", null, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos"); app.append(el("div","pad card empty","Cargando proyección…")); return; }
  if (X.noExiste || X.error || X.sinBase){ cabecera(app, "Proyección", null, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos");
    const c = el("div","pad card empty", X.noExiste ? "Esta proyección no existe (puede que se haya eliminado)." : X.sinBase ? "El presupuesto base de esta proyección ya no existe." : "No se ha podido cargar."); const a = el("a",null," Volver a la lista"); a.href = "#proyecciones"; c.append(a); app.append(c); Q.det.delete(id); return; }
  const pr = X.pr, b = X.base.p, C = calcular(X), BX = cadenaBal(X, C); conJL(C, BX.P); document.title = "Proyección: " + pr.nombre;
  cabecera(app, pr.nombre, null, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos");
  Q.infoBox = infoTitulo(app, `${pr.descripcion ? pr.descripcion + " · " : ""}Base: presupuesto «${b.nombre}» ${b.anio} · proyección ${b.anio + 1} – ${b.anio + pr.anios}`);
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  const hdr = app.querySelector("header.top"), acc = el("div","pto-hacc");
  if (puedeEd()){ const rn = el("button","btn","Nombre, base y años"); rn.title = "Cambiar el nombre, el presupuesto base (se recalcula todo) o los años"; rn.addEventListener("click", () => dlgProy(X)); acc.append(rn); }
  const ex = el("button","btn","Exportar informe"); ex.title = "Excel o PowerPoint: eliges los años, el contenido y si va también el desglose mensual"; ex.addEventListener("click", () => dlgInforme(X, C, BX)); acc.append(ex);
  const vb = el("a","btn","Ver presupuesto base"); vb.href = "#presupuesto-" + b.id; acc.append(vb);
  const vl = el("a","btn","‹ Todas las proyecciones"); vl.href = "#proyecciones"; acc.append(vl);
  if (hdr) hdr.append(acc); else box.append(acc);
  if (Q.tab !== "bal") Q.tab = "pyg";
  const tabs = el("nav","tabs");
  for (const [k, t] of [["pyg","Cuenta de resultados"],["bal","Balance y tesorería"]]){ const a = el("a",null,t); a.href = "#proyeccion-" + id; if (Q.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); Q.tab = k; render(); }); tabs.append(a); }
  box.append(tabs);
  // Hipótesis que no encuentran su partida (p. ej. tras cambiar el presupuesto base): no cuentan; se avisa y se pueden revisar
  const huer = huerfanas(X);
  if (huer.length){ const av = el("div","card pry-aviso"); av.append(el("span",null,`${huer.length} hipótesis no encuentran su partida en el presupuesto base «${b.nombre}» (por ejemplo, una cuenta que ese presupuesto no tiene) y no se están aplicando.`));
    const vb2 = el("button","btn small","Ver cuáles"); vb2.type = "button"; vb2.style.whiteSpace = "nowrap"; vb2.addEventListener("click", () => dlgHuerfanas(X)); av.append(vb2);
    box.append(av); }
  if (Q.tab === "bal"){
    tabBalanceProy(box, { P:BX.P, anios:C.anios, pygs:BX.pygs, hipEsc:BX.hipEsc, hipBase:BX.hipBase, puedeEd:puedeEd(), base:{ id:b.id, nombre:b.nombre },
      guardarHip:(i, patch) => guardarBal(X, b.anio + i, patch), cambiarBase: puedeEd() ? () => dlgProy(X) : null, nota:t => nota(box, t) });
    return; }
  // Cuenta de resultados: Hipótesis o Evolución anual (todos los años o un año mes a mes)
  if (Q.mes != null && !(Q.mes >= b.anio && Q.mes <= b.anio + pr.anios)) Q.mes = null;
  const ctl = el("div","ctrl"), ac2 = el("div","acc");
  const seg = (lab, items, act, fn) => { const f = el("div","fld"), sg = el("div","seg"); for (const [v, t, tit] of items){ const bt = el("button",null,t); bt.type = "button"; if (tit) bt.title = tit; bt.setAttribute("aria-pressed", String(act === v)); bt.addEventListener("click", () => fn(v)); sg.append(bt); } f.append(el("span",null,lab), sg); return f; };
  ctl.append(seg("Vista", [["hip","Hipótesis"],["evo","Evolución anual"]], Q.vpyg || "hip", v => { Q.vpyg = v; render(); }));
  if (Q.vpyg === "evo"){
    ctl.append(seg("Años", [[null,"Todos los años","Comparativo por años"], ...C.anios.map((y, i) => [y, i ? String(y) : `${y} (base)`, "Mes a mes de " + y])], Q.mes, v => { Q.mes = v; render(); }));
    if (Q.mes == null) ctl.append(filtroCols(C));
  }
  const d1 = el("button","btn small","Desplegar todo"); d1.type = "button"; d1.addEventListener("click", () => { Q.ab = new Map(); Q.def = 99; render(); });
  const d2 = el("button","btn small","Agrupar todo"); d2.type = "button"; d2.addEventListener("click", () => { Q.ab = new Map(); Q.def = 0; render(); });
  ac2.append(d1, d2); ctl.append(ac2); box.append(ctl);
  if (Q.vpyg !== "evo") tabHipotesis(box, X, C);
  else if (Q.mes != null) tabMeses(box, X, C, Q.mes - b.anio);
  else tabEvolucion(box, X, C);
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
  td.append(document.createTextNode(n.lab)); if (nota){ const sm = el("small","cie-nota", { "sin datos en el presupuesto base":"sin datos", "calculado en Balance y tesorería":"calculado" }[nota] || nota); sm.title = nota; td.append(sm); } return td;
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
  const suf = () => { if (o.suf){ const sp = el("span","pry-suf", o.suf); if (o.sufT) sp.title = o.sufT; td.append(sp); } };
  if (!puedeEd() || o.ro || Q.ro){ td.textContent = txt; if (her) td.classList.add("pry-her"); suf(); return td; }
  const i = el("input","pin" + (o.pct ? " pin-s" : "") + (her ? " pin-her" : "")); i.value = txt; if (o.key) i.dataset.k = o.key; if (o.title) i.title = o.title;
  i.addEventListener("focus", () => i.select()); i.addEventListener("input", () => i.classList.remove("pin-her"));
  i.addEventListener("change", async () => { if (i.value.trim() === txt) return; const n = parseNum(i.value); if (Number.isNaN(n)){ toast("Número mal escrito"); i.value = txt; return; } await onSave(n); });
  td.append(i); suf(); return td;
}

// ---------- Pestaña Hipótesis ----------
function tabHipotesis(box, X, C){
  const b = X.base.p.anio, N = X.pr.anios;
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl pry-hip"); w.append(t); box.append(w); guardaScroll(w, "hip|" + X.pr.id);
  // Todas las columnas de los años con el mismo ancho, sin barra horizontal
  const cg = el("colgroup"), pa = 64 / N; cg.append(Object.assign(el("col"), { style:"width:26%" }), Object.assign(el("col"), { style:"width:10%" }));
  for (let i = 1; i <= N; i++) cg.append(Object.assign(el("col"), { style:`width:${pa * 0.42}%` }), Object.assign(el("col"), { style:`width:${pa * 0.58}%` }));
  t.append(cg);
  const h1 = el("tr"), h2 = el("tr");
  const th0 = el("th",null,"Cuenta de resultados analítica"); th0.rowSpan = 2; h1.append(th0);
  const thb = el("th","n cie-acu", `${b} (base)`); thb.rowSpan = 2; h1.append(thb);
  for (let i = 1; i <= N; i++){ const th = el("th","pry-anio"); th.colSpan = 2; const bt = el("button","btn small", `${b + i} · meses ›`); bt.type = "button"; bt.title = "Abrir la distribución mensual de " + (b + i);
    bt.addEventListener("click", () => { Q.vpyg = "evo"; Q.mes = b + i; render(); }); th.append(bt); h1.append(th);
    const a = el("th","n pry-sep","%"); a.title = "Δ = incremento sobre el año anterior; s/v = % sobre las ventas del año (costes variables)"; h2.append(a, el("th","n","Importe")); }
  t.createTHead().append(h1, h2);
  const tb = el("tbody"); t.append(tb);
  for (const f of filas(X)){
    // % s/ cifra de consumos, personal directo y coste de ventas: en los años proyectados es el mismo % que se escribe arriba (no se repite)
    if (f.c){ const dup = ["pC","pD","pE"].includes(f.c.id); tb.append(filaCalc(f.c, C.cols.map((c, i) => ({ v:c[f.c.id], i })), ({ v, i }) => i === 0 ? [["cie-acu", fmtCalc(f.c, v)]] : [["pry-sep", ""], [null, dup ? "" : fmtCalc(f.c, v)]])); continue; }
    const n = f.n, vals = C.V.get(n.key), sinDatos = sinDat(C, n), jl = esJL(C, n);
    const tr = el("tr", clsFila(n)); tr.append(celdaLab(n, notaFila(C, n)));
    tr.append(el("td","n cie-acu", eur(vals[0].anual)));
    for (let i = 1; i <= N; i++){
      const y = b + i, cur = vals[i].anual, prev = vals[i - 1].anual;
      const pct = VAR.has(n.L) ? (C.ventas[i] ? -cur / C.ventas[i] * 100 : null) : prev ? (cur - prev) / prev * 100 : null;   // gastos: + = el gasto sube
      const H = hojasDe(n), ls = H.map(h => lin(X, y, h)), escrita = n.base ? !!ls[0] : ls.length && ls.every(Boolean);
      const modoAbs = escrita && ls.every(l => l.modo === "abs");
      if (sinDatos){ tr.append(el("td","n pry-sep",""), el("td","n","")); continue; }
      if (jl){ const td = el("td","n pry-her", eur(cur)); td.title = "Calculado en la pestaña Balance y tesorería"; tr.append(el("td","n pry-sep",""), td); continue; }
      tr.append(inp(pct, !escrita || modoAbs, v => ponPct(X, C, n, i, v), { pct:true, d:2, cls:"pry-sep", key:`p${i}|${n.key}`, suf: VAR.has(n.L) ? "s/v" : "Δ", sufT: VAR.has(n.L) ? "% sobre las ventas del año" : "% de incremento sobre el año anterior", title: VAR.has(n.L) ? "% sobre las ventas de " + y + " (vacío = el del año anterior)" : "% de incremento sobre " + (y - 1) + " (vacío = 0 %)" }));
      tr.append(inp(cur, !modoAbs, v => ponAbs(X, C, n, i, v), { key:`a${i}|${n.key}`, title: "Importe anual de " + y + (n.base ? "" : " (se reparte entre las partidas en proporción a su importe)") + ". Vacío = volver a la hipótesis en %" }));
    }
    tb.append(tr);
  }
  nota(box, `Escribe en cada año el % o el importe: manda lo último que se escribe (el otro se calcula). Junto a cada % se indica qué es: Δ = incremento sobre el año anterior (ventas, personal de estructura, gastos de explotación, amortizaciones…; si no se escribe nada, 0 %). s/v = % sobre las ventas del año, en consumos, M.O.D y costes de ventas (si no se escribe nada, se mantiene el del año anterior). Los gastos se pueden escribir en positivo: se restan solos. Lo escrito en un grupo se aplica a todas sus partidas. En gris, lo calculado; en negro, lo escrito. Con «${b + 1} · meses ›» se abre la distribución mensual de cada año.`);
}

// ---------- Distribución mensual de un año ----------
function tabMeses(box, X, C, i){
  const y = X.base.p.anio + i, w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl"); w.append(t); box.append(w); guardaScroll(w, "mes|" + X.pr.id + "|" + y);
  const hr = el("tr"); hr.append(el("th",null,"Cuenta de resultados analítica " + y)); for (let m = 0; m < 12; m++) hr.append(el("th","n", `${MESC[m]} ${String(y).slice(2)}`)); hr.append(el("th","n cie-acu","Total " + y), el("th","n","% s/ cifra")); t.createTHead().append(hr);
  const tb = el("tbody"), A = C.ventas[i]; t.append(tb);
  for (const f of filas(X)){
    if (f.c){ const tr = el("tr", f.c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,f.c.lab)); for (let m = 0; m < 12; m++) tr.append(el("td","n", fmtCalc(f.c, C.colsM[i][m][f.c.id]))); tr.append(el("td","n cie-acu", fmtCalc(f.c, C.cols[i][f.c.id])), el("td","n", f.c.pct || !A ? "" : pctf(C.cols[i][f.c.id] / A * 100))); tb.append(tr); continue; }
    const n = f.n, v = C.V.get(n.key)[i], sinDatos = sinDat(C, n), l = n.base ? lin(X, y, n) : null;
    const tr = el("tr", clsFila(n)); tr.append(celdaLab(n, notaFila(C, n)));
    for (let m = 0; m < 12; m++) tr.append(n.base && i > 0 ? inp(v.meses[m], !(l && l.dist), x => ponMes(X, C, n, i, m, x), { key:`m${m}|${n.key}`, title:"Importe de " + MESC[m] + " " + y + ": el total del año pasa a ser la suma de los meses" }) : el("td","n", sinDatos ? "" : eur(v.meses[m])));
    tr.append(el("td","n cie-acu", sinDatos ? "" : eur(v.anual)), el("td","n", sinDatos || !A ? "" : pctf(v.anual / A * 100)));
    tb.append(tr);
  }
  nota(box, `Reparto mensual de ${y}. Por defecto cada partida se reparte como en el año anterior (el primer año, como en el presupuesto base). Si cambias un mes, el importe anual de esa partida pasa a ser la suma de sus meses; si después cambias el anual en Hipótesis, se reparte con el mismo peso que tiene ahora cada mes. En gris, el reparto heredado; en negro, el escrito.`);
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
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl"); w.append(t); box.append(w); guardaScroll(w, "evo|" + X.pr.id);
  const h1 = el("tr"), h2 = el("tr"); const th0 = el("th",null,"Cuenta de resultados analítica"); th0.rowSpan = 2; h1.append(th0);
  // El primer año no tiene año anterior: sin columnas de variación
  const Mi = i => i ? M : M.filter(([k]) => k !== "vp" && k !== "ve");
  for (const i of idx){ const th = el("th","pry-anio", C.anios[i] + (i ? "" : " (base)")); th.colSpan = Mi(i).length; if (!th.colSpan) continue; h1.append(th); Mi(i).forEach(([k, tt], j) => h2.append(el("th","n" + (j === 0 ? " pry-sep" : ""), k === "vp" ? "Var. %" : k === "ve" ? "Var. €" : tt))); }
  t.createTHead().append(h1, h2); const tb = el("tbody"); t.append(tb);
  const celdas = (cur, prev, i, A) => Mi(i).map(([k], j) => { const c = j === 0 ? "pry-sep" : null;
    if (k === "imp") return [c ? c + " cie-acu" : "cie-acu", eur(cur)];
    if (k === "pct") return [c, A && cur != null ? pctf(cur / A * 100) : ""];
    if (!i || cur == null || prev == null) return [c, ""];
    if (k === "vp") return [(c || "") + (cur - prev > 0.5 ? " pto-up" : cur - prev < -0.5 ? " pto-down" : ""), prev ? pctf((cur - prev) / prev * 100 + 0) : ""];
    return [c, Math.abs(cur - prev) < 0.5 ? "0" : (cur > prev ? "+" : "") + eur(cur - prev)]; });
  for (const f of filas(X)){
    if (f.c && f.c.pct) continue;   // los % ya están en la columna «% s/ ventas»
    if (f.c){ const tr = el("tr", f.c.pct ? "cie-pct" : "cie-calc"); tr.append(el("td",null,f.c.lab));
      for (const i of idx){ const cur = C.cols[i][f.c.id], prev = i ? C.cols[i - 1][f.c.id] : null;
        if (f.c.pct) Mi(i).forEach(([k], j) => tr.append(el("td","n" + (j === 0 ? " pry-sep" : ""), k === "imp" ? fmtCalc(f.c, cur) : k === "vp" && i && cur != null && prev != null ? pp((cur - prev) * 100) : "")));
        else for (const [cls, tx] of celdas(cur, prev, i, C.ventas[i])) tr.append(el("td","n" + (cls ? " " + cls : ""), tx)); }
      tb.append(tr); continue; }
    const n = f.n, vals = C.V.get(n.key), sinDatos = sinDat(C, n);
    const tr = el("tr", clsFila(n)); tr.append(celdaLab(n, notaFila(C, n)));
    for (const i of idx) for (const [cls, tx] of sinDatos ? Mi(i).map((_, j) => [j === 0 ? "pry-sep" : null, ""]) : celdas(vals[i].anual, i ? vals[i - 1].anual : null, i, C.ventas[i])) tr.append(el("td","n" + (cls ? " " + cls : ""), tx));
    tb.append(tr);
  }
  nota(box, "Solo lectura: las cifras se cambian en Hipótesis. % s/ ventas = peso de cada partida sobre la cifra de negocio del año. Var. % = cuánto crece la partida sobre el año anterior (en un gasto, +5 % = el gasto sube un 5 %); Var. € = diferencia en la cuenta de resultados (los gastos van en negativo). En verde lo que mejora el resultado y en rojo lo que lo empeora. En las filas de %, la variación va en puntos porcentuales. Con «Columnas» eliges qué años y qué datos ver.");
}

// ---------- Exportar informe (Excel o PowerPoint) ----------
// Primero el comparativo por años de cada apartado elegido y, si se pide, el desglose mensual de cada año.
const SECC = [["pyg","Cuenta de resultados"],["bal","Balance"],["eoaf","EOAF"],["deu","Evolución de la deuda"],["tes","Flujos de tesorería"],["rat","Ratios"]];
const SECC_C = { pyg:"PyG", bal:"Balance", eoaf:"EOAF", deu:"Deuda", tes:"Tesorería", rat:"Ratios" };
function dlgInforme(X, C, BX){
  const { dlg, f } = dialogo("dlgProyInf", "Exportar informe", "Elige los años, qué apartados y el formato. Primero va el comparativo por años de cada apartado y, si lo pides, después el desglose mensual de cada año.");
  dlg.style.maxWidth = "660px";
  const caja = (tit, items, marcados) => { const fs = el("fieldset","pry-inf"); fs.append(el("legend",null,tit)); const cks = [];
    for (const [v, t] of items){ const lb = el("label"), ck = el("input"); ck.type = "checkbox"; ck.value = v; ck.checked = marcados(v); cks.push(ck); lb.append(ck, document.createTextNode(" " + t)); fs.append(lb); }
    f.append(fs); return cks; };
  const radio = (tit, nombre, items) => { const fs = el("fieldset","pry-inf"); fs.append(el("legend",null,tit));
    items.forEach(([v, t], k) => { const lb = el("label"), r = el("input"); r.type = "radio"; r.name = nombre; r.value = v; r.checked = !k; lb.append(r, document.createTextNode(" " + t)); fs.append(lb); }); f.append(fs); };
  const ckA = caja("Años", C.anios.map((y, i) => [y, i ? String(y) : `${y} (base)`]), () => true);
  const balOk = !!(BX.P && BX.P.Ms);
  const ckS = caja("Contenido", SECC, v => v === "pyg" || balOk);
  if (!balOk) ckS.forEach(ck => { if (ck.value !== "pyg"){ ck.disabled = true; ck.checked = false; ck.parentNode.title = "El balance aún se está cargando o no hay cierre de partida"; } });
  radio("Detalle", "pryInfDet", [["anual","Solo el comparativo por años"],["mensual","Comparativo por años y desglose mensual de cada año"]]);
  radio("Formato", "pryInfFmt", [["xlsx","Excel (todo el detalle, una hoja por tabla)"],["pptx","PowerPoint (resumido, una diapositiva por tabla)"]]);
  const err = el("span","err"); f.append(err); const ok = botones(f, dlg, "Exportar");
  f.addEventListener("submit", async ev => { ev.preventDefault();
    const anios = ckA.filter(c => c.checked).map(c => +c.value), secs = ckS.filter(c => c.checked).map(c => c.value);
    const det = f.querySelector("input[name=pryInfDet]:checked").value, fmt = f.querySelector("input[name=pryInfFmt]:checked").value;
    if (!anios.length || !secs.length){ err.textContent = "Elige al menos un año y un apartado."; return; }
    ok.disabled = true; ok.textContent = "Generando…"; err.textContent = "";
    try { await generarInforme(X, C, BX, anios, secs, det === "mensual", fmt); dlg.close(); toast("Informe descargado"); }
    catch(e){ console.error(e); err.textContent = "No se ha podido generar: " + (e.message || e); ok.disabled = false; ok.textContent = "Exportar"; }
  });
  dlg.showModal();
}
// Piezas del informe: { titulo, corto, pinta(box, def) }
function piezasInforme(X, C, BX, anios, secs, mensual, ppt){
  const b = X.base.p.anio, rango = anios.length > 1 ? `${anios[0]}-${anios[anios.length - 1]}` : String(anios[0]), P = [];
  const pyg = (box, def, anio) => { const g = { anios:Q.anios, metr:Q.metr, def:Q.def, ab:Q.ab, info:Q.infoBox, ro:Q.ro };
    Q.def = def; Q.ab = new Map(); Q.infoBox = null; Q.ro = true;
    try { if (anio == null){ Q.anios = new Set(anios); Q.metr = new Set(ppt ? ["imp","pct"] : ["imp","pct","vp","ve"]); tabEvolucion(box, X, C); } else tabMeses(box, X, C, anio - b); }
    finally { Object.assign(Q, { anios:g.anios, metr:g.metr, def:g.def, ab:g.ab, infoBox:g.info, ro:g.ro }); } };
  const bal = (sec, box, def, anio) => pintarProyInforme(box, BX.P, BX.pygs, sec, anio == null ? { anios, def } : { anio, def });
  for (const sec of secs){ const t = SECC.find(x => x[0] === sec)[1];
    P.push({ titulo:`${t} · comparativo ${rango}`, corto:`${SECC_C[sec]} ${rango}`, pinta:(box, def) => sec === "pyg" ? pyg(box, def, null) : bal(sec, box, def, null) }); }
  if (mensual) for (const y of anios) for (const sec of secs){ const t = SECC.find(x => x[0] === sec)[1];
    P.push({ titulo:`${t} · ${y} mes a mes${y === b ? " (presupuesto base)" : ""}`, corto:`${SECC_C[sec]} ${y}`, anio:y, pinta:(box, def) => sec === "pyg" ? pyg(box, def, y) : bal(sec, box, def, y) }); }
  return P;
}
async function generarInforme(X, C, BX, anios, secs, mensual, fmt){
  const ppt = fmt === "pptx", piezas = piezasInforme(X, C, BX, anios, secs, mensual, ppt);
  // Se pinta fuera de la pantalla (las tablas tienen que estar visibles para leerlas)
  const host = el("div","pto pry-inf-host"); host.style.cssText = "position:absolute;left:-40000px;top:0;width:1900px"; document.body.append(host);
  try {
    if (!ppt){
      const wb = XLSX.utils.book_new(), usados = new Set();
      for (const p of piezas){ const box = el("div"); host.append(box); p.pinta(box, 99); exportarVista(box, p.corto, { wb, usados, prefijo:p.corto }); }
      guardarLibro(wb, `Proyección ${X.pr.nombre}`);
    } else {
      const datos = [];
      for (const p of piezas){ const box = el("div"); host.append(box); p.pinta(box, 1); for (const t of box.querySelectorAll("table")) datos.push({ p, T:tablaDom(t) }); }
      await pptInforme(X, anios, secs, mensual, datos);
    }
  } finally { host.remove(); }
}
// Lee una tabla pintada: cabecera (con colspan/rowspan) y filas visibles con su nivel y estilo
function tablaDom(t){
  const txt = c => { const x = c.cloneNode(true); x.querySelectorAll("button.pto-tog,input,svg,.noexp,small.cie-nota").forEach(e => e.remove()); return x.textContent.replace(/\s+/g, " ").trim(); };
  const head = [...(t.tHead ? t.tHead.rows : [])].map(tr => [...tr.cells].map(c => ({ text:txt(c), cs:c.colSpan || 1, rs:c.rowSpan || 1 })));
  const rows = [];
  for (const tb of t.tBodies) for (const tr of tb.rows){ const c = [...tr.cells]; if (!c.length) continue;
    const pl = parseInt(c[0].style.paddingLeft) || 8, niv = Math.max(0, Math.round((pl - 8 - (c[0].querySelector("button.pto-tog") ? 0 : 24)) / 16));
    rows.push({ c:c.map(txt), niv, t: tr.classList.contains("wk") ? "wk" : tr.classList.contains("cie-calc") ? "calc" : tr.classList.contains("cie-pct") ? "pct" : "n" }); }
  const ncol = head.length ? head[0].reduce((a, h) => a + h.cs, 0) : (rows[0] ? rows[0].c.length : 0);
  return { head, rows, ncol };
}
let cargaPptx = null;
function pptxLib(){
  if (window.PptxGenJS) return Promise.resolve();
  const URLS = ["https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js", "https://unpkg.com/pptxgenjs@3.12.0/dist/pptxgen.bundle.js"];
  const una = u => new Promise((ok, ko) => { const sc = document.createElement("script"); sc.src = u; sc.onload = ok; sc.onerror = () => { sc.remove(); ko(); }; document.head.append(sc); });
  if (!cargaPptx) cargaPptx = una(URLS[0]).catch(() => una(URLS[1])).catch(() => { cargaPptx = null; throw new Error("No se ha podido cargar la librería de PowerPoint"); });
  return cargaPptx;
}
async function pptInforme(X, anios, secs, mensual, datos){
  await pptxLib();
  const px = new window.PptxGenJS(); px.layout = "LAYOUT_WIDE"; px.title = `Proyección ${X.pr.nombre}`; px.company = "B10";
  const NAVY = "0B3A5B", TEAL = "1F7593", GOLD = "B8862B", GRIS = "5F6B73", F = "Calibri";
  const rango = anios.length > 1 ? `${anios[0]} – ${anios[anios.length - 1]}` : String(anios[0]);
  // Portada
  const s0 = px.addSlide(); s0.background = { color:NAVY };
  s0.addShape(px.ShapeType.rect, { x:0, y:0, w:0.18, h:7.5, fill:{ color:GOLD }, line:{ color:GOLD } });
  s0.addText("PROYECCIONES FINANCIERAS", { x:0.9, y:2.0, w:11, h:0.4, fontFace:F, fontSize:14, bold:true, color:GOLD, charSpacing:3 });
  s0.addText(X.pr.nombre, { x:0.9, y:2.45, w:11.5, h:1.1, fontFace:F, fontSize:44, bold:true, color:"FFFFFF" });
  s0.addText(`${rango} · presupuesto base «${X.base.p.nombre}» ${X.base.p.anio}`, { x:0.9, y:3.55, w:11.5, h:0.6, fontFace:F, fontSize:20, color:"D6E2EA" });
  s0.addShape(px.ShapeType.line, { x:0.9, y:4.4, w:3.2, h:0, line:{ color:GOLD, width:1.5 } });
  s0.addText(secs.map((sc, k) => ({ text:SECC.find(x => x[0] === sc)[1], options:{ bullet:true, breakLine:k < secs.length - 1 } })), { x:0.9, y:4.6, w:8, h:1.4, fontFace:F, fontSize:14, color:"D6E2EA" });
  s0.addText(`B10 · ${mensual ? "Comparativo por años y desglose mensual" : "Comparativo por años"} · Emitido el ${new Date().toLocaleDateString("es-ES")}`, { x:0.9, y:6.6, w:11.5, h:0.35, fontFace:F, fontSize:12, color:"9FB3C2" });
  let anioSep = null;
  for (const { p, T } of datos){
    if (p.anio != null && p.anio !== anioSep){ anioSep = p.anio;   // separador del desglose mensual de cada año
      const sp = px.addSlide(); sp.background = { color:NAVY }; sp.addText(`Desglose mensual ${p.anio}`, { x:0.9, y:3.0, w:11.5, h:1.0, fontFace:F, fontSize:36, bold:true, color:"FFFFFF" }); }
    const n = T.ncol, pequeno = n > 9, fs = n > 13 ? 7 : pequeno ? 8 : 10, w0 = n > 13 ? 2.6 : 3.4, wr = n > 1 ? (12.3 - w0) / (n - 1) : 12.3 - w0;
    const borde = [{ type:"none" }, { type:"none" }, { type:"solid", pt:0.5, color:"D9DEE2" }, { type:"none" }];   // solo la línea de abajo (pesa menos)
    const cab = T.head.map(r => r.map((h, i) => ({ text:h.text, options:{ colspan:h.cs > 1 ? h.cs : undefined, rowspan:h.rs > 1 ? h.rs : undefined, fontFace:F, fontSize:fs, bold:true, color:"FFFFFF", fill:{ color:NAVY }, align:i ? "right" : "left", valign:"middle", margin:[1, 4, 1, 4], border:{ type:"solid", pt:0.5, color:"FFFFFF" } } })));
    const filas = T.rows.map(r => r.c.map((v, i) => { const o = { fontFace:F, fontSize:fs, align:i ? "right" : "left", valign:"middle", margin:[1, 4, 1, 4], border:borde, color:"1E1D1B", fill:{ color:"FFFFFF" } };
      if (r.t === "wk") Object.assign(o, { bold:true, fill:{ color:"E3EDF3" }, color:NAVY }); else if (r.t === "calc") Object.assign(o, { bold:true, fill:{ color:"F2F4F6" } }); else if (r.t === "pct") Object.assign(o, { italic:true, color:GRIS });
      return { text: i ? v : "   ".repeat(r.niv) + v, options:o }; }));
    // Paginar: como mucho 20 filas por diapositiva (repitiendo la cabecera)
    const porPag = 20, pags = Math.max(1, Math.ceil(filas.length / porPag));
    for (let k = 0; k < pags; k++){
      const sl = px.addSlide();
      sl.addText("PROYECCIONES FINANCIERAS · " + X.pr.nombre.toUpperCase(), { x:0.5, y:0.3, w:12, h:0.3, fontFace:F, fontSize:10, bold:true, color:GOLD, charSpacing:2 });
      sl.addText(p.titulo + (pags > 1 ? ` (${k + 1}/${pags})` : ""), { x:0.5, y:0.62, w:12.3, h:0.6, fontFace:F, fontSize:24, bold:true, color:NAVY });
      const trozo = filas.slice(k * porPag, (k + 1) * porPag);
      sl.addTable([...cab, ...trozo], { x:0.5, y:1.4, w:12.3, colW:[w0, ...Array(Math.max(0, n - 1)).fill(wr)], rowH:0.24 });
    }
  }
  await px.writeFile({ compression:true, fileName:`Proyeccion_${X.pr.nombre.replace(/[^\w\-]+/g, "_")}.pptx` });
}

// ---------- Comparar escenarios (por grupos de la cuenta analítica, en un año) ----------
function comparar(app, ids){
  document.title = "Comparar proyecciones";
  cabecera(app, "Comparar proyecciones", null, { txt:"Finanzas › Presupuestos › Proyecciones" }, "presupuestos");
  Q.infoBox = infoTitulo(app, "Cuenta de resultados analítica de cada escenario en el año elegido. La diferencia es con el primero.");
  const box = el("div","pad pto"); box.style.paddingBottom = "32px"; app.append(box);
  const hdr = app.querySelector("header.top"), vl = el("a","btn","‹ Todas las proyecciones"); vl.href = "#proyecciones"; if (hdr){ const acc = el("div","pto-hacc"); acc.append(vl); hdr.append(acc); } else box.append(vl);
  if (!Q.lista){ if (!Q.loading) cargarLista(); box.append(el("div","card empty","Cargando proyecciones…")); return; }
  const E = ids.map(id => ({ x:Q.lista.find(x => x.id === id), r:Q.res.get(id) })).filter(e => e.x && e.r);
  if (E.length < 2){ box.append(el("div","card empty","Hacen falta al menos dos proyecciones que existan y tengan su presupuesto base.")); return; }
  for (const e of E){ e.b = cadenaBal(e.r.X, e.r.C); conJL(e.r.C, e.b.P); }   // financieros e impuesto y balance de cada escenario
  const anios = [...new Set(E.flatMap(e => e.r.C.anios.slice(1)))].sort((a, b) => a - b);
  if (!anios.includes(Q.cmpAnio)) Q.cmpAnio = anios.find(y => E.every(e => e.r.C.anios.includes(y))) ?? anios[0];
  const y = Q.cmpAnio, ctl = el("div","ctrl"), sg = el("div","seg");
  for (const z of anios){ const b = el("button",null,String(z)); b.type = "button"; b.setAttribute("aria-pressed", String(z === y)); b.addEventListener("click", () => { Q.cmpAnio = z; render(); }); sg.append(b); }
  const f = el("div","fld"); f.append(el("span",null,"Año"), sg); ctl.append(f);
  const ex = el("button","btn small","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, "Comparar proyecciones " + y)); const acc = el("div","acc"); acc.append(ex); ctl.append(acc); box.append(ctl);
  const col = E.map(e => { const i = e.r.C.anios.indexOf(y); return i < 0 ? null : e.r.C.cols[i]; });
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-pyg pry-tbl"); w.append(t); box.append(w);
  const h1 = el("tr"), h2 = el("tr"), th0 = el("th",null,"Cuenta de resultados analítica " + y); th0.rowSpan = 2; h1.append(th0);
  E.forEach((e, k) => { const th = el("th","pry-anio"); th.colSpan = k ? 3 : 2; const a = el("a",null,e.x.nombre); a.href = "#proyeccion-" + e.x.id; th.append(a); h1.append(th);
    h2.append(el("th","n pry-sep","Importe"), el("th","n","% s/ ventas")); if (k) h2.append(el("th","n","Dif. con " + E[0].x.nombre)); });
  t.createTHead().append(h1, h2); const tb = el("tbody"); t.append(tb);
  const fila = (lab, cls, val, pct) => { const tr = el("tr", cls); tr.append(el("td",null,lab));
    col.forEach((c, k) => { const v = c ? val(c) : null, A = c ? c.A : 0;
      tr.append(el("td","n pry-sep", c ? (pct ? (v == null ? "" : pctf(v * 100)) : eur(v)) : "—"), el("td","n", !c || pct || !A ? "" : pctf(v / A * 100)));
      if (k){ const b0 = col[0] ? val(col[0]) : null, d = v != null && b0 != null ? v - b0 : null;
        tr.append(el("td","n" + (d == null || Math.abs(d) < (pct ? 0.0005 : 0.5) ? "" : d > 0 ? " pto-up" : " pto-down"), d == null ? "" : pct ? pp(d * 100) : (Math.abs(d) < 0.5 ? "0" : (d > 0 ? "+" : "") + eur(d)))); } });
    tb.append(tr); };
  for (const g of PYG_GRUPOS){ const L = g[0];
    PYG_CALC.filter(c => c.antes === L).forEach(c => fila(c.lab, c.pct ? "cie-pct" : "cie-calc", v => v[c.id], c.pct));
    fila(g, "wk", v => v[L]);
    PYG_CALC.filter(c => c.tras === L).forEach(c => fila(c.lab, c.pct ? "cie-pct" : "cie-calc", v => v[c.id], c.pct)); }
  // Balance y tesorería a 31/12 del año elegido
  const RB = E.map(e => { const i = e.r.C.anios.indexOf(y); return e.b.P.Ms && i >= 0 ? resumenBalProy(e.b.P, i) : null; });
  const cargando = E.some(e => e.b.P.cargando);
  const cab = el("tr","wk"), tdc = el("td",null, `Balance y tesorería a 31/12/${y}`); cab.append(tdc); E.forEach((_, k) => { cab.append(el("td","pry-sep"), el("td")); if (k) cab.append(el("td")); }); tb.append(cab);
  if (cargando) tdc.append(el("small","cie-nota","cargando…"));
  const filaB = (lab, fn, fmt, mejorMenos) => { const tr = el("tr"); tr.append(el("td",null,lab));
    RB.forEach((r, k) => { const v = r ? fn(r) : null, tx = x => x == null || !isFinite(x) ? "" : fmt === "x" ? x.toLocaleString("es-ES", { minimumFractionDigits:2, maximumFractionDigits:2 }) : eur(x);
      tr.append(el("td","n pry-sep", r ? tx(v) : "—"), el("td","n",""));
      if (k){ const b0 = RB[0] ? fn(RB[0]) : null, d = v != null && b0 != null && isFinite(v) && isFinite(b0) ? v - b0 : null, ok = d != null && (mejorMenos ? d < 0 : d > 0);
        tr.append(el("td","n" + (d == null || Math.abs(d) < (fmt === "x" ? 0.005 : 0.5) ? "" : ok ? " pto-up" : " pto-down"), d == null ? "" : fmt === "x" ? (d > 0 ? "+" : "") + d.toLocaleString("es-ES", { minimumFractionDigits:2, maximumFractionDigits:2 }) : (Math.abs(d) < 0.5 ? "0" : (d > 0 ? "+" : "") + eur(d)))); } });
    tb.append(tr); };
  filaB("Tesorería", r => r.caja); filaB("Circulante dispuesto", r => r.circ, null, true); filaB("Máximo dispuesto de circulante en el año", r => r.maxCirc, null, true);
  filaB("Fondo de maniobra", r => r.fm); filaB("Deuda financiera neta", r => r.dfn, null, true); filaB("DFN / EBITDA", r => r.dfnEbitda, "x", true); filaB("Patrimonio neto", r => r.pn);
  nota(box, "— = ese escenario no llega a ese año. Dif.: en verde lo que mejora el resultado frente al primer escenario. Para ver el detalle por cuenta, entra en cada proyección. Los gastos financieros (J) y el impuesto (L) y el bloque de balance y tesorería salen de la pestaña «Balance y tesorería» de cada escenario (en la deuda, el circulante y DFN/EBITDA, menos es mejor).");
}
