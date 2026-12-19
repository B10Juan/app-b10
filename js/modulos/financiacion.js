// APP B10 · Finanzas › Tesorería › Financiación
// Préstamos y leasing con sus cuadros de amortización (por versiones: cada cuadro nuevo manda desde su primera fecha) y
// líneas de circulante (pólizas, descuento, confirming…) con su coste. Se cuadra con la deuda de Cierres (clasificación
// deuda1/deuda2/banco de finanzas.cierre_cuentas). Es la base de los financieros del balance previsional (presupuesto y
// proyecciones). Datos: migración 80. Permiso: «cierres».
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, exportarVista, ddMulti } from "../util.js";

const F = { datos:null, loading:false, tab:"pool", abierta:null, verCuadro:new Set(), pEnt:[], pLin:[], pVer:"limite", pAb:null, pSel:null, cAb:null };
const fz = () => sb.schema("finanzas");
const puedeEd = () => nivel("cierres") === "editar";
const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const eur = (v, d = 0) => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v * 10 ** d) / 10 ** d; if (!r) return "0";
  const [e, f] = Math.abs(r).toFixed(d).split("."); return (r < 0 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (f ? "," + f : ""); };
const pctf = (v, d = 2) => v == null || !isFinite(v) ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const finMes = (a, m) => `${a}-${String(m).padStart(2,"0")}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2,"0")}`;
function parseNum(t){
  t = String(t ?? "").replace(/[€%\s]/g, ""); if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t); return isFinite(n) ? n : NaN;
}
async function paginar(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }

// ---------- Cálculo de un cuadro ----------
// Cuadro vigente: la última versión manda desde su primera fecha; antes de esa fecha, las versiones anteriores
export function cuadroVigente(filas){
  const vs = [...new Set(filas.map(f => f.version))].sort((a, b) => b - a), out = []; let corte = "9999-12-31";
  for (const v of vs){ const X = filas.filter(f => f.version === v && f.fecha < corte).sort((a, b) => a.fecha < b.fecha ? -1 : 1); out.unshift(...X);
    const min = filas.filter(f => f.version === v).reduce((m, f) => f.fecha < m ? f.fecha : m, "9999-12-31"); if (min < corte) corte = min; }
  out.sort((a, b) => a.fecha < b.fecha ? -1 : 1);
  // Capital pendiente: el del cuadro o, si no viene, la suma del capital que queda por pagar
  let resto = out.reduce((s, f) => s + (+f.capital || 0), 0);
  for (const f of out){ resto -= +f.capital || 0; if (f.pendiente == null) f.pendiente = Math.max(0, resto); }
  return out;
}
// Tipo mensual: el escrito (anual / 12) o el que se deduce del cuadro (en el sistema francés el capital crece al ritmo del tipo)
export function tipoMensual(op, filas){
  if (op.tipo_interes != null) return { i:op.tipo_interes / 1200, origen:"escrito" };
  const r = []; for (let k = 0; k + 1 < filas.length; k++){ const a = +filas[k].capital, b = +filas[k + 1].capital; if (a > 0 && b > 0) r.push(b / a - 1); }
  if (!r.length) return { i:0, origen:"sin datos" };
  r.sort((a, b) => a - b); const med = r[Math.floor(r.length / 2)];
  return { i:Math.max(0, med), origen:"deducido del cuadro" };
}
// Filas con interés (el del cuadro o el estimado sobre el capital pendiente antes de la cuota) y cuota
export function cuadroConIntereses(op, filas){
  const C = cuadroVigente(filas.map(f => ({ ...f }))), t = tipoMensual(op, C);
  for (const f of C){ const antes = (+f.pendiente || 0) + (+f.capital || 0); f.interesEst = f.interes != null; f.int = f.interes != null ? +f.interes : antes * t.i; f.cuota = (+f.capital || 0) + f.int; }
  return { filas:C, tipo:t };
}
// Capital pendiente a una fecha (la fila más reciente hasta esa fecha; antes de la primera, pendiente + capital de la primera)
const pendienteA = (C, k) => { let p = C.length ? (+C[0].pendiente || 0) + (+C[0].capital || 0) : 0; for (const f of C){ if (f.fecha <= k) p = +f.pendiente || 0; else break; } return p; };
const sumaAnio = (C, a, campo) => C.filter(f => +f.fecha.slice(0, 4) === a).reduce((s, f) => s + (+f[campo] || 0), 0);

// ---------- Carga ----------
async function cargar(){
  F.loading = true;
  try{
    const [ops, cu, ti, ci, cg] = await Promise.all([
      fz().from("fin_operaciones").select("*").order("orden").order("id"),
      paginar(() => fz().from("fin_cuadros").select("*").order("operacion_id").order("version").order("fecha")),
      fz().from("fin_circulante_tipos").select("*"),
      fz().from("fin_circulante").select("*"),
      fz().from("cierre_cargas").select("anio,hasta_mes,fichero,cargado_en").order("anio", { ascending:false }).limit(1),
    ]);
    for (const r of [ops, ti, ci, cg]) if (r.error) throw r.error;
    const meta = cg.data[0] || null, anio = meta ? meta.anio : null, hasta = meta ? +meta.hasta_mes || 12 : null;
    let cuentas = [], saldos = new Map(), gastos = new Map();
    if (anio){
      const cc = await paginar(() => fz().from("cierre_cuentas").select("cuenta,nombre,deuda1,deuda2,banco,n4").eq("anio", anio).order("cuenta"));
      cuentas = cc.filter(c => (c.deuda1 && c.deuda1.trim()) || /arrendamiento financiero/i.test(c.n4 || ""));
      const lista = cuentas.map(c => c.cuenta);
      // Saldo acumulado a cada fin de mes (los movimientos del año incluyen la apertura); deuda en positivo
      for (let k = 0; k < lista.length; k += 80){
        const s = await paginar(() => fz().from("v_cierre_saldos").select("mes,cuenta,importe").eq("anio", anio).in("cuenta", lista.slice(k, k + 80)));
        for (const r of s){ if (!saldos.has(r.cuenta)) saldos.set(r.cuenta, Array(13).fill(0)); saldos.get(r.cuenta)[+r.mes] += +r.importe || 0; }
      }
      for (const a of saldos.values()) for (let m = 1; m <= 12; m++) a[m] += a[m - 1];
      const g = await paginar(() => fz().from("v_cierre_saldos").select("mes,cuenta,importe").eq("anio", anio).like("cuenta", "66%"));
      for (const r of g){ if (+r.mes > hasta) continue; gastos.set(r.cuenta, (gastos.get(r.cuenta) || 0) + (+r.importe || 0)); }
    }
    // Líneas del pool: CRM Financiero (tesoreria.bco_*), fuente única de entidades, límites y vencimientos
    let bEnt = [], bProd = [], bErr = false;
    try { const [be, bp] = await Promise.all([sb.schema("tesoreria").from("bco_entidades").select("*").order("orden"), sb.schema("tesoreria").from("bco_productos").select("*").order("orden").order("id")]);
      if (be.error || bp.error) throw be.error || bp.error; bEnt = be.data; bProd = bp.data.map(x => ({ ...x, limite:x.limite == null ? null : +x.limite })); } catch(e){ console.warn("Sin CRM Financiero", e); bErr = true; }
    F.datos = { bEnt, bProd, bErr, ops:ops.data, cuadros:cu.map(f => ({ ...f, capital:+f.capital, interes:f.interes == null ? null : +f.interes, pendiente:f.pendiente == null ? null : +f.pendiente })),
      tipos:ti.data, lim:new Map(ci.data.map(x => [x.cuenta, x])), meta, anio, hasta, cuentas, saldos, gastos };
  } catch(e){ console.error(e); toast("No se han podido cargar los datos de financiación. ¿Está ejecutada la migración 80?"); F.datos = { error:true }; }
  F.loading = false; render();
}
const deuda = (D, cuenta, m) => { const a = D.saldos.get(cuenta); return a ? -a[m] : 0; };   // pasivo: saldo acreedor en positivo

// ---------- Pantalla ----------
export function renderFinanciacion(app, ruta){
  if (ruta !== F.ultRuta){ F.ultRuta = ruta; F.datos = null; }
  document.title = "Financiación";
  cabecera(app, "Financiación", "Préstamos y leasing con sus cuadros de amortización y líneas de circulante, cuadrados con la deuda de los cierres. Es la base de los gastos financieros del presupuesto y las proyecciones.", { txt:"Finanzas › Tesorería" }, "cierres");
  const box = el("div","pad fin"); box.style.paddingBottom = "32px"; app.append(box);
  if (!F.datos){ if (!F.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  if (F.datos.error){ box.append(el("div","card empty","No se han podido cargar los datos.")); return; }
  const D = F.datos;
  const hdr = app.querySelector("header.top"), acc = el("div","pto-hacc");
  if (puedeEd()){ const sb2 = el("button","btn primary","Subir cuadros (Excel)"); sb2.addEventListener("click", () => elegirExcel(null)); acc.append(sb2);
    const nb = el("button","btn","Nueva operación"); nb.addEventListener("click", () => dlgOperacion(null)); acc.append(nb); }
  const ex = el("button","btn","Exportar a Excel"); ex.addEventListener("click", () => exportarVista(box, "Financiación")); acc.append(ex);
  if (hdr) hdr.append(acc); else box.append(acc);
  const tabs = el("nav","tabs");
  for (const [k, t] of [["pool","Pool"],["prest","Préstamos y leasing"],["cal","Cuadro Amortización Préstamos"],["circ","Circulante"]]){ const a = el("a",null,t); a.href = "#financiacion"; if (F.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); F.tab = k; render(); }); tabs.append(a); }
  box.append(tabs);
  if (D.anio) box.append(el("p","hint fin-ref", `Saldos contables: cierre ${D.anio} hasta ${MES[D.hasta - 1]}${D.meta && D.meta.fichero ? " (" + D.meta.fichero + ")" : ""}.`));
  if (F.tab === "cal") tabCalendario(box, D); else if (F.tab === "circ") tabCirculante(box, D); else if (F.tab === "prest") tabPrestamos(box, D); else tabPool(box, D);
}

// ---------- Pool bancario (como el cuadro del pool en Excel) ----------
// Por entidad: préstamos (capital pendiente por año según los cuadros de Financiación) y líneas de circulante por tipo
// (límite o dispuesto, del CRM Financiero: tesoreria.bco_productos; los multiproductos se reparten por sus sublímites).
const LINEAS = [["dto","Dto pg y Sepa"],["comex","Comex"],["conf_usd","Confirming $"],["pagos","Pagos Nacionales"],["imp","Impuestos"],["poliza","Póliza"],["multi","Multiproducto sin repartir"],["otros","Otros"]];
const lineaDe = tipo => ({ "Descuento / SEPA":"dto", "Anticipo de facturas":"dto", "Comex / anticipo export":"comex", "Financiación importación":"comex", "Financiación en divisa":"conf_usd",
  "Confirming":"pagos", "Financiación de impuestos":"imp", "Póliza de crédito":"poliza", "Multiproducto":"multi" })[tipo] || "otros";
const nrmP = x => String(x ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const hoyKP = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
const diasA = k => Math.round((Date.parse(k + "T00:00:00Z") - Date.parse(hoyKP() + "T00:00:00Z")) / 86400000);
const semP = k => { if (!k) return ""; const d = diasA(k); return d < 30 ? "bad" : d < 90 ? "warn" : "ok"; };

function datosPool(D){
  const corte = D.anio ? finMes(D.anio, D.hasta) : hoyKP(), a0 = +corte.slice(0, 4) + (D.anio && D.hasta === 12 ? 1 : 0), anios = [a0, a0 + 1, a0 + 2, a0 + 3, a0 + 4];
  const grupos = new Map(), grupo = (clave, nombre, orden, ent) => { if (!grupos.has(clave)) grupos.set(clave, { clave, nombre, orden, ent, prest:[], prod:[] }); return grupos.get(clave); };
  const ents = D.bEnt.filter(e => e.estado === "pool" || D.bProd.some(p => p.entidad_id === e.id && p.estado === "vigente"));
  for (const e of ents) grupo("e" + e.id, e.nombre, e.orden || 0, e);
  // Préstamos: a su entidad del CRM por nombre o alias; si no casa, por el nombre de la entidad de la operación
  for (const op of D.ops.filter(o => o.activo && o.en_balance)){
    const t = nrmP((op.entidad || "") + " " + (op.nombre || ""));
    const e = ents.find(x => [x.nombre, ...(x.alias || [])].map(nrmP).filter(c => c.length >= 3).some(c => t.includes(c)));
    const g = e ? grupos.get("e" + e.id) : grupo("o" + nrmP(op.entidad || op.nombre), op.entidad || op.nombre, 9999, null);
    const R = cuadroConIntereses(op, D.cuadros.filter(f => f.operacion_id === op.id)), C = R.filas;
    const fut = C.filter(f => f.fecha > corte), porAnio = anios.map((a, i) => fut.filter(f => i === 4 ? +f.fecha.slice(0, 4) >= a : +f.fecha.slice(0, 4) === a).reduce((s, f) => s + (+f.capital || 0), 0));
    g.prest.push({ op, R, porAnio, total:porAnio.reduce((s, x) => s + x, 0) });
  }
  // Circulante: sublímites en su línea; el resto del multiproducto, en «sin repartir»
  for (const p of D.bProd.filter(x => x.estado === "vigente" && !["Préstamo","Leasing"].includes(x.tipo))){
    const g = grupos.get("e" + p.entidad_id); if (!g) continue;
    const hijos = D.bProd.filter(x => x.padre_id === p.id && x.estado === "vigente");
    if (p.padre_id && D.bProd.some(x => x.id === p.padre_id && x.estado === "vigente")) continue;   // los sublímites van con su padre
    const disp = q => (q.cuentas || []).length ? q.cuentas.reduce((s, c) => s + deuda(D, c, D.hasta || 12), 0) : null;
    if (hijos.length){ for (const hj of hijos) g.prod.push({ p:hj, padre:p, lin:lineaDe(hj.tipo), lim:hj.limite || 0, disp:disp(hj), vto:hj.vencimiento || p.vencimiento });
      const resto = (p.limite || 0) - hijos.reduce((s, hj) => s + (hj.limite || 0), 0);
      if (Math.abs(resto) >= 1) g.prod.push({ p, lin:"multi", lim:resto, disp:null, vto:p.vencimiento, resto:true }); }
    else g.prod.push({ p, lin:lineaDe(p.tipo), lim:p.limite || 0, disp:disp(p), vto:p.vencimiento });
  }
  return { anios, corte, grupos:[...grupos.values()].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, "es")) };
}

function tabPool(box, D){
  if (D.bErr) box.append(el("p","hint fin-aviso2","No se han podido leer las líneas del CRM Financiero (¿permiso «CRM Financiero»?). Solo se muestran los préstamos."));
  const P = datosPool(D), verDisp = F.pVer === "disp";
  const ok = (arr, v) => !arr.length || (arr.length === 1 && arr[0] === "\u0000ninguno" ? false : arr.includes(v));
  const G = P.grupos.filter(g => ok(F.pEnt, g.clave) && (g.prest.length || g.prod.length));
  const verPrest = ok(F.pLin, "prest"), lins = LINEAS.filter(([k]) => ok(F.pLin, k) && P.grupos.some(g => g.prod.some(x => x.lin === k)));
  // Filtros
  const fb = el("div","fin-pfil");
  fb.append(ddMulti(ctx.ui, "fin-pEnt", "Entidades", P.grupos.filter(g => g.prest.length || g.prod.length).map(g => ({ v:g.clave, l:g.nombre })), F.pEnt, v => { F.pEnt = v; render(); }, render));
  fb.append(ddMulti(ctx.ui, "fin-pLin", "Líneas", [{ v:"prest", l:"Préstamos" }, ...LINEAS.filter(([k]) => P.grupos.some(g => g.prod.some(x => x.lin === k))).map(([v, l]) => ({ v, l }))], F.pLin, v => { F.pLin = v; render(); }, render));
  const sv = el("select","fin-psel"); for (const [v, t] of [["limite","Circulante: límite"],["disp","Circulante: dispuesto (Cierres)"]]) sv.append(new Option(t, v)); sv.value = F.pVer; sv.addEventListener("change", () => { F.pVer = sv.value; render(); }); fb.append(sv);
  const d1 = el("button","btn small","Desplegar todo"), d2 = el("button","btn small","Agrupar todo"); d1.type = d2.type = "button";
  d1.addEventListener("click", () => { F.pAb = null; render(); }); d2.addEventListener("click", () => { F.pAb = new Set(); render(); }); fb.append(d1, d2);
  box.append(fb);
  if (!G.length){ box.append(el("div","card empty","No hay nada que mostrar con estos filtros.")); return; }
  const valP = x => verDisp ? x.disp : x.lim;
  const totPrest = G.reduce((s, g) => s + g.prest.reduce((a, x) => a + x.total, 0), 0);
  const totLin = k => G.reduce((s, g) => s + g.prod.filter(x => x.lin === k).reduce((a, x) => a + (valP(x) || 0), 0), 0);
  const circG = g => g.prod.filter(x => lins.some(([k]) => k === x.lin)).reduce((a, x) => a + (valP(x) || 0), 0);
  const totCirc = G.reduce((s, g) => s + circG(g), 0), prestG = g => g.prest.reduce((a, x) => a + x.total, 0);
  const totEnd = (verPrest ? totPrest : 0) + totCirc;
  const w = el("div","tblwrap fin-pwrap"), t = el("table","tbl fin-pool"); w.append(t); box.append(w);
  const h1 = el("tr"), h2 = el("tr"), th0 = el("th",null,"Entidad"); th0.rowSpan = 2; h1.append(th0);
  if (verPrest){ const th = el("th","fin-pblk", `Préstamos: capital pendiente por año (desde ${fec(P.corte)})`); th.colSpan = 7; h1.append(th);
    P.anios.forEach((a, i) => h2.append(el("th","n" + (i ? "" : " fin-sep"), i === 4 ? `${a} y sig.` : String(a)))); h2.append(el("th","n","Total"), el("th","n","%")); }
  if (lins.length){ const th = el("th","fin-pblk", verDisp ? "Líneas de circulante: dispuesto" : "Líneas de circulante: límite"); th.colSpan = lins.length + 2; h1.append(th);
    lins.forEach(([, l], i) => h2.append(el("th","n" + (i ? "" : " fin-sep"), l))); h2.append(el("th","n","Total"), el("th","n","%")); }
  const th9 = el("th","fin-pblk","Total endeudamiento"); th9.colSpan = 2; h1.append(th9); h2.append(el("th","n fin-sep","Importe"), el("th","n","%"));
  t.createTHead().append(h1, h2); const tb = el("tbody"); t.append(tb);
  const pc = (v, tot) => tot ? pctf(v / tot * 100, 0) : "";
  const celdaP = (tr, x) => { lins.forEach(([k], i) => { const L = x ? x.filter(y => y.lin === k) : [], v = L.reduce((s, y) => s + (valP(y) || 0), 0);
      const td = el("td","n" + (i ? "" : " fin-sep")); if (L.length) td.textContent = verDisp && L.every(y => y.disp == null) ? "—" : eur(v); tr.append(td); }); };
  for (const g of G){
    const ab = !F.pAb || F.pAb.has(g.clave), pr = prestG(g), ci = circG(g);
    const tr = el("tr","fin-pent wk"), tn = el("td"), ch = el("span","chev", ab ? "▾" : "▸"); tn.append(ch, " " + g.nombre); tn.title = ab ? "Agrupar" : "Desplegar";
    tn.addEventListener("click", () => { if (!F.pAb) F.pAb = new Set(G.map(x => x.clave)); ab ? F.pAb.delete(g.clave) : F.pAb.add(g.clave); render(); }); tr.append(tn);
    if (verPrest){ const hay = g.prest.length; P.anios.forEach((_, i) => tr.append(el("td","n" + (i ? "" : " fin-sep"), hay ? eur(g.prest.reduce((s, x) => s + x.porAnio[i], 0)) : ""))); tr.append(el("td","n",hay ? eur(pr) : ""), el("td","n",hay ? pc(pr, totPrest) : "")); }
    if (lins.length){ const hay = g.prod.some(y => lins.some(([k]) => k === y.lin)); celdaP(tr, g.prod); tr.append(el("td","n",hay ? eur(ci) : ""), el("td","n",hay ? pc(ci, totCirc) : "")); }
    const te = (verPrest ? pr : 0) + ci; tr.append(el("td","n fin-sep",eur(te)), el("td","n",pc(te, totEnd))); tb.append(tr);
    if (!ab) continue;
    // Detalle: préstamos y líneas de la entidad (al pinchar, la información de la línea)
    if (verPrest) for (const x of g.prest){ const sel = F.pSel === "op" + x.op.id;
      const r = el("tr","fin-pdet" + (sel ? " fin-psel-on" : "")), td = el("td"); td.append(el("span","fin-plink", x.op.nombre), el("small","fin-psub", x.op.clase === "leasing" ? "leasing" : "préstamo")); td.title = [x.op.clase === "leasing" ? "Leasing" : "Préstamo", x.op.contrato].filter(Boolean).join(" · ") + ". Pincha para ver el cuadro de amortización"; r.append(td);
      P.anios.forEach((_, i) => r.append(el("td","n" + (i ? "" : " fin-sep"), eur(x.porAnio[i])))); r.append(el("td","n",eur(x.total)), el("td"));
      if (lins.length){ lins.forEach((_, i) => r.append(el("td", i ? null : "fin-sep"))); r.append(el("td"), el("td")); }
      r.append(el("td","fin-sep"), el("td")); r.title = "Ver el cuadro de amortización"; r.addEventListener("click", () => { F.pSel = sel ? null : "op" + x.op.id; render(); }); tb.append(r);
      if (sel){ const r2 = el("tr","fin-det"), t2 = el("td"); t2.colSpan = 99; t2.append(detalleCuadro(x.op, x.R)); r2.append(t2); tb.append(r2); } }
    if (lins.length) for (const x of g.prod.filter(y => lins.some(([k]) => k === y.lin))){ const id = "p" + x.p.id + (x.resto ? "r" : ""), sel = F.pSel === id;
      const r = el("tr","fin-pdet" + (sel ? " fin-psel-on" : "")), td = el("td");
      td.append(el("span","fin-plink", (x.p.nombre || x.p.tipo) + (x.resto ? " (sin repartir)" : "")), el("small","fin-psub", [x.padre ? "sublímite" : null, x.vto ? "vence " + fec(x.vto) : null].filter(Boolean).join(" · ")));
      if (x.vto){ const sm = el("span","fin-pvto " + semP(x.vto), "●"); sm.title = `Vence el ${fec(x.vto)} (${diasA(x.vto)} días)`; td.append(sm); } td.title = "Pincha para ver la información de la línea"; r.append(td);
      if (verPrest){ P.anios.forEach((_, i) => r.append(el("td", i ? null : "fin-sep"))); r.append(el("td"), el("td")); }
      lins.forEach(([k], i) => { const c = el("td","n" + (i ? "" : " fin-sep")); if (k === x.lin){ const v = valP(x); c.textContent = v == null ? "—" : eur(v); if (verDisp && v != null && x.lim && v > x.lim){ c.classList.add("fin-dif"); c.title = "Supera el límite"; } } r.append(c); });
      r.append(el("td"), el("td"), el("td","fin-sep"), el("td")); r.title = "Ver la información de la línea"; r.addEventListener("click", () => { F.pSel = sel ? null : id; render(); }); tb.append(r);
      if (sel){ const r2 = el("tr","fin-det"), t2 = el("td"); t2.colSpan = 99; t2.append(fichaLinea(D, g, x)); r2.append(t2); tb.append(r2); } }
  }
  const ft = el("tr","wk fin-ptot"); ft.append(el("td",null,"Total deudas"));
  if (verPrest){ P.anios.forEach((_, i) => ft.append(el("td","n" + (i ? "" : " fin-sep"), eur(G.reduce((s, g) => s + g.prest.reduce((a, x) => a + x.porAnio[i], 0), 0))))); ft.append(el("td","n",eur(totPrest)), el("td","n", totPrest ? "100 %" : "")); }
  if (lins.length){ lins.forEach(([k], i) => ft.append(el("td","n" + (i ? "" : " fin-sep"), eur(totLin(k))))); ft.append(el("td","n",eur(totCirc)), el("td","n", totCirc ? "100 %" : "")); }
  ft.append(el("td","n fin-sep",eur(totEnd)), el("td","n", totEnd ? "100 %" : "")); tb.append(ft);
  if (verPrest && lins.length){ const pr = el("tr","fin-ppeso"); pr.append(el("td",null,"Peso en el endeudamiento")); P.anios.forEach((_, i) => pr.append(el("td", i ? null : "fin-sep")));
    pr.append(el("td","n", pc(totPrest, totEnd)), el("td")); lins.forEach((_, i) => pr.append(el("td", i ? null : "fin-sep"))); pr.append(el("td","n", pc(totCirc, totEnd)), el("td"), el("td","fin-sep"), el("td")); tb.append(pr); }
  box.append(el("p","hint",`Préstamos: capital que queda por pagar según los cuadros de amortización, por año de vencimiento (desde el último mes cerrado). Circulante: líneas del CRM Financiero (los multiproductos se reparten en sus sublímites; lo que no está repartido sale en «Multiproducto sin repartir»)${verDisp ? "; dispuesto = saldo en Cierres de las cuentas contables de cada línea («—» si la línea no tiene cuentas)" : ""}. Pincha en una entidad para agrupar o desplegar, y en una línea para ver su información.`));
}
function fichaLinea(D, g, x){
  const p = x.p, box = el("div","fin-pficha"), d = el("dl");
  const add = (k, v, cls) => { if (v == null || v === "") return; d.append(el("dt",null,k)); const dd = el("dd", cls || null); if (v instanceof Node) dd.append(v); else dd.textContent = v; d.append(dd); };
  add("Entidad", g.nombre); add("Producto", (p.nombre || p.tipo) + (p.nombre ? ` (${p.tipo})` : "") + (x.resto ? " · parte sin repartir" : ""));
  if (x.padre) add("Sublímite de", `${x.padre.nombre || x.padre.tipo} · límite ${eur(x.padre.limite)} €`);
  add("Límite", eur(x.lim) + " " + (p.moneda && p.moneda !== "EUR" ? p.moneda : "€"));
  if (x.disp != null){ add("Dispuesto (Cierres)", `${eur(x.disp)} €${x.lim ? " · " + pctf(x.disp / x.lim * 100, 1) : ""}`, x.lim && x.disp > x.lim ? "fin-dif" : null); add("Disponible", eur(x.lim - x.disp) + " €"); }
  if (x.vto){ const s = el("span","tag " + semP(x.vto), fec(x.vto)); const w = el("span"); w.append(s, ` · ${diasA(x.vto)} días${p.renovacion_tacita ? " · renovación tácita" : ""}`); add("Vencimiento", w); }
  if (p.fecha_firma) add("Firma", fec(p.fecha_firma));
  const cond = [p.referencia, p.diferencial != null ? "+ " + String(p.diferencial).replace(".", ",") + " %" : null].filter(Boolean).join(" "); add("Tipo", cond);
  if (p.comision_apertura != null) add("Comisión de apertura", String(p.comision_apertura).replace(".", ",") + " %");
  add("Otras comisiones", p.otras_comisiones); add("Garantías", p.garantias); add("Cuentas contables", (p.cuentas || []).join(", ")); add("Notas", p.notas);
  box.append(d);
  if (g.ent){ const a = el("a","btn small","Abrir la ficha en el CRM Financiero"); a.href = "#crm-financiero/" + g.ent.id; box.append(a); }
  return box;
}

// ---------- Préstamos y leasing ----------
function tabPrestamos(box, D){
  const k = D.anio ? finMes(D.anio, D.hasta) : null, sig = D.anio ? D.anio + 1 : new Date().getFullYear() + 1;
  const w = el("div","tblwrap"), t = el("table","tbl fin-tbl"); w.append(t); box.append(w);
  const hr = el("tr");
  for (const [h, n, ti] of [["Operación",0],["Cuentas",0],["Tipo anual",1,"El escrito en la operación o el que se deduce del cuadro"],[`Pendiente s/ cuadro ${k ? fec(k) : ""}`,1],["Saldo contable",1,"Saldo de sus cuentas en el cierre"],["Diferencia",1,"Cuadro − contabilidad"],[`Capital ${sig}`,1],[`Intereses ${sig}`,1],["Vence",0],["Cuadro",0]]){ const th = el("th", n ? "n" : null, h); if (ti) th.title = ti; hr.append(th); }
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const tot = { pend:0, cont:0, cap:0, int:0 }; let intEst = 0;
  for (const op of D.ops){
    const R = cuadroConIntereses(op, D.cuadros.filter(f => f.operacion_id === op.id)), C = R.filas;
    const pend = k ? pendienteA(C, k) : null, cont = op.cuentas.reduce((s, c) => s + deuda(D, c, D.hasta || 12), 0);
    const cap = sumaAnio(C, sig, "capital"), int = sumaAnio(C, sig, "int");
    if (D.anio) intEst += C.filter(f => +f.fecha.slice(0,4) === D.anio && +f.fecha.slice(5,7) <= D.hasta).reduce((s, f) => s + f.int, 0) * (op.en_balance ? 1 : 0);
    const dif = op.en_balance && op.cuentas.length ? pend - cont : null;
    const ab = F.abierta === op.id, tr = el("tr", "fin-op" + (op.activo ? "" : " fin-inact") + (ab ? " fin-ab" : ""));
    const td = el("td"), b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Cerrar el cuadro" : "Ver el cuadro"; b.addEventListener("click", () => { F.abierta = ab ? null : op.id; render(); });
    const nm = el("button","fin-nom", op.nombre); nm.type = "button"; nm.title = ab ? "Cerrar el cuadro de amortización" : "Ver el cuadro de amortización"; nm.addEventListener("click", () => { F.abierta = ab ? null : op.id; render(); });
    td.append(b, nm);
    if (puedeEd()){ const ed = el("button","fin-ed","✎"); ed.type = "button"; ed.title = "Datos de la operación"; ed.addEventListener("click", () => dlgOperacion(op)); td.append(ed); }
    td.append( el("small","pto-desc", [op.clase === "leasing" ? "Leasing" : "Préstamo", op.entidad, op.contrato].filter(Boolean).join(" · ")));
    if (!op.en_balance) td.append(el("small","fin-aviso","No está como deuda en contabilidad"));
    const ver = [...new Set(D.cuadros.filter(f => f.operacion_id === op.id).map(f => f.version))].sort((a, b) => b - a)[0];
    const ult = D.cuadros.filter(f => f.operacion_id === op.id && f.version === ver)[0];
    tr.append(td, el("td","fin-ctas", op.cuentas.join(", ") || "—"), el("td","n", pctf(R.tipo.i * 1200) + (R.tipo.origen === "escrito" ? "" : " *")),
      el("td","n", C.length ? eur(pend) : "sin cuadro"), el("td","n", op.cuentas.length ? eur(cont) : ""),
      el("td","n" + (dif != null && Math.abs(dif) >= 100 ? " fin-dif" : ""), dif == null ? "" : Math.abs(dif) < 1 ? "0" : eur(dif)),
      el("td","n", eur(cap)), el("td","n", eur(int)), el("td",null, C.length ? fec(C[C.length - 1].fecha) : ""),
      (() => { const td = el("td","fin-src", ult ? `v${ver} · ${fec((ult.cargado_en || "").slice(0, 10))}` : "—"); if (ult) td.title = ult.fuente || ""; return td; })());
    tb.append(tr);
    if (op.en_balance){ tot.pend += pend || 0; tot.cont += cont; tot.cap += cap; tot.int += int; }
    if (ab){ const tr2 = el("tr","fin-det"), td2 = el("td"); td2.colSpan = 10; td2.append(detalleCuadro(op, R)); tr2.append(td2); tb.append(tr2); }
  }
  const ft = el("tr","wk"); ft.append(el("td",null,"Total en balance"), el("td"), el("td"), el("td","n",eur(tot.pend)), el("td","n",eur(tot.cont)), el("td","n" + (Math.abs(tot.pend - tot.cont) >= 100 ? " fin-dif" : ""), eur(tot.pend - tot.cont)), el("td","n",eur(tot.cap)), el("td","n",eur(tot.int)), el("td"), el("td")); tb.append(ft);
  box.append(el("p","hint","* Tipo deducido del cuadro: en el sistema francés el capital de cada cuota crece al ritmo del tipo mensual. Si el préstamo es variable o el cuadro trae intereses, escribe el tipo en la operación o sube el cuadro con su columna de intereses. Diferencia en rojo: el cuadro no cuadra con la contabilidad (más de 100 €): hay que pedir el cuadro actualizado al banco."));
  // Intereses reales frente a los de los cuadros (contraste)
  if (D.anio){ const real = D.gastos.get("662300002") || 0;
    box.append(el("p","hint", `Intereses de préstamos en contabilidad (662300002) ene–${MES[D.hasta - 1]} ${D.anio}: ${eur(real)} €; según los cuadros (operaciones en balance): ${eur(intEst)} €.${real && Math.abs(real - intEst) / real > 0.1 ? " La diferencia indica tipos más altos que los deducidos (préstamos variables) u operaciones sin cuadro." : ""}`)); }
  // Deuda contable que no está en ninguna operación
  const usadas = new Set(D.ops.flatMap(o => o.cuentas));
  const sin = D.cuentas.filter(c => (c.deuda1 === "Prestamos" || /arrendamiento financiero/i.test(c.n4 || "")) && !usadas.has(c.cuenta) && Math.abs(deuda(D, c.cuenta, D.hasta)) >= 1);
  if (sin.length){ const c2 = el("div","card fin-sin"); c2.append(el("h3","pto-h3","Deuda en contabilidad sin cuadro de amortización"));
    const t2 = el("table","tbl"), h2 = el("tr"); for (const h of ["Cuenta","Nombre","Clasificación","Saldo",""]) h2.append(el("th", h === "Saldo" ? "n" : null, h)); t2.createTHead().append(h2); const b2 = el("tbody"); t2.append(b2);
    for (const c of sin){ const r = el("tr"); r.append(el("td",null,c.cuenta), el("td",null,c.nombre), el("td",null,[c.deuda1, c.deuda2, c.banco, c.n4].filter(Boolean).join(" · ")), el("td","n",eur(deuda(D, c.cuenta, D.hasta))));
      const ta = el("td"); if (puedeEd()){ const bt = el("button","btn small","Crear operación"); bt.addEventListener("click", () => dlgOperacion(null, { nombre:c.nombre, cuentas:[c.cuenta], clase:/arrendamiento/i.test(c.n4 || "") ? "leasing" : "prestamo", entidad:c.banco || null })); ta.append(bt); } r.append(ta); b2.append(r); }
    const w2 = el("div","tblwrap"); w2.append(t2); c2.append(w2, el("p","hint","Sin cuadro no se pueden prever sus cuotas ni sus intereses. Crea la operación y sube su cuadro; si una cuenta es la parte a corto o a largo de otra operación, añádela a las cuentas de esa operación."));
    box.append(c2); }
}
function detalleCuadro(op, R){
  const box = el("div","fin-cuadro"), C = R.filas, bar = el("div","pto-dbar");
  bar.append(el("strong",null,`Cuadro vigente · ${C.length} cuotas · tipo ${pctf(R.tipo.i * 1200)} (${R.tipo.origen})`));
  if (puedeEd()){ const up = el("button","btn small","Subir cuadro nuevo"); up.addEventListener("click", () => elegirExcel(op)); bar.append(up); }
  if (op.notas) bar.append(el("span","hint", op.notas));
  box.append(bar);
  if (!C.length){ box.append(el("p","hint","Esta operación no tiene cuadro. Súbelo con «Subir cuadro nuevo».")); return box; }
  const t = el("table","tbl fin-ctbl"), hr = el("tr"); for (const [h, n] of [["Vencimiento",0],["Cuota",1],["Capital",1],["Intereses",1],["Capital pendiente",1],["Versión",0]]) hr.append(el("th", n ? "n" : null, h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb); let anio = null, acc = null;
  const cierra = () => { if (!acc) return; const r = el("tr","wk"); r.append(el("td",null,`Total ${anio}`), el("td","n",eur(acc.cu, 2)), el("td","n",eur(acc.ca, 2)), el("td","n",eur(acc.in, 2)), el("td"), el("td")); tb.append(r); };
  for (const f of C){ const a = +f.fecha.slice(0, 4); if (a !== anio){ cierra(); anio = a; acc = { cu:0, ca:0, in:0 }; }
    acc.cu += f.cuota; acc.ca += +f.capital || 0; acc.in += f.int;
    const r = el("tr"); r.append(el("td",null,fec(f.fecha)), el("td","n",eur(f.cuota, 2)), el("td","n",eur(+f.capital, 2)), el("td","n" + (f.interesEst ? "" : " fin-est"), eur(f.int, 2)), el("td","n",eur(+f.pendiente, 2)), el("td",null,"v" + f.version)); tb.append(r); }
  cierra();
  const w = el("div","tblwrap fin-cwrap"); w.append(t); box.append(w, el("p","hint","Intereses en cursiva: estimados con el tipo (el cuadro no los trae)."));
  return box;
}

// ---------- Calendario de vencimientos por año ----------
function tabCalendario(box, D){
  const R = D.ops.filter(o => o.activo).map(op => ({ op, R:cuadroConIntereses(op, D.cuadros.filter(f => f.operacion_id === op.id)) }));
  const anios = [...new Set(R.flatMap(x => x.R.filas.map(f => +f.fecha.slice(0, 4))))].filter(a => !D.anio || a >= D.anio).sort((a, b) => a - b);
  if (!anios.length){ box.append(el("div","card empty","No hay cuadros cargados.")); return; }
  const w = el("div","tblwrap"), t = el("table","tbl fin-tbl"); w.append(t); box.append(w);
  const h1 = el("tr"), h2 = el("tr"); const th0 = el("th",null,"Operación"); th0.rowSpan = 2; h1.append(th0);
  for (const a of anios){ const th = el("th","fin-anio", String(a) + (D.anio === a ? ` (desde ${MES[D.hasta]})` : "")); th.colSpan = 2; h1.append(th); h2.append(el("th","n fin-sep","Capital"), el("th","n","Intereses")); }
  t.createTHead().append(h1, h2); const tb = el("tbody"); t.append(tb);
  const tot = anios.map(() => [0, 0]);
  for (const { op, R:X } of R){
    const tr = el("tr"); const td = el("td", null, op.nombre); if (!op.en_balance) td.append(el("small","fin-aviso","no está en balance")); tr.append(td);
    anios.forEach((a, j) => { const F2 = X.filas.filter(f => +f.fecha.slice(0, 4) === a && (D.anio !== a || +f.fecha.slice(5, 7) > D.hasta));
      const ca = F2.reduce((s, f) => s + (+f.capital || 0), 0), it = F2.reduce((s, f) => s + f.int, 0); if (op.en_balance){ tot[j][0] += ca; tot[j][1] += it; }
      tr.append(el("td","n fin-sep", eur(ca)), el("td","n", eur(it))); });
    tb.append(tr);
  }
  const ft = el("tr","wk"); ft.append(el("td",null,"Total en balance")); tot.forEach(([c, i]) => ft.append(el("td","n fin-sep",eur(c)), el("td","n",eur(i)))); tb.append(ft);
  box.append(el("p","hint",`Cuotas pendientes por año según los cuadros vigentes${D.anio ? ` (el año ${D.anio}, solo lo que vence después de ${MES[D.hasta - 1]}, último mes cerrado)` : ""}. Es lo que usará el balance previsional para la deuda y los intereses de los préstamos.`));
}

// ---------- Circulante ----------
function tabCirculante(box, D){
  const lin = D.cuentas.filter(c => c.deuda1 === "Circulante"), tipos = [...new Set(lin.map(c => c.deuda2 || "(sin tipo)"))];
  if (!lin.length){ box.append(el("div","card empty","No hay cuentas de circulante clasificadas en el cierre.")); return; }
  const h = D.hasta || 12, med = c => { let s = 0; for (let m = 1; m <= h; m++) s += deuda(D, c, m); return s / h; };
  const bb = el("div","fin-agr"), d1 = el("button","btn small","Desplegar todo"), d2 = el("button","btn small","Agrupar todo"); d1.type = d2.type = "button";
  d1.addEventListener("click", () => { F.cAb = null; render(); }); d2.addEventListener("click", () => { F.cAb = new Set(); render(); }); bb.append(d1, d2); box.append(bb);
  const w = el("div","tblwrap"), t = el("table","tbl fin-tbl"); w.append(t); box.append(w);
  const hr = el("tr"); for (const [x, n, ti] of [["Tipo / línea",0],[`Saldo ${MES[h - 1]}`,1],[`Saldo medio ene–${MES[h - 1]}`,1],["Límite",1],["% dispuesto",1],[`Gasto financiero ene–${MES[h - 1]}`,1,"Cuentas de gasto asignadas al tipo"],["Coste sugerido",1,"Gasto anualizado / saldo medio"],["Coste aplicado",1,"El que usará la previsión (vacío = sugerido)"]]){ const th = el("th", n ? "n" : null, x); if (ti) th.title = ti; hr.append(th); }
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  for (const tp of tipos){
    const L = lin.filter(c => (c.deuda2 || "(sin tipo)") === tp), T = D.tipos.find(x => x.tipo === tp) || { tipo:tp, coste_pct:null, cuentas_gasto:[] };
    const sal = L.reduce((s, c) => s + deuda(D, c.cuenta, h), 0), sm = L.reduce((s, c) => s + med(c.cuenta), 0);
    const gas = (T.cuentas_gasto || []).reduce((s, c) => s + (D.gastos.get(c) || 0), 0), sug = sm > 0 && gas ? gas / h * 12 / sm * 100 : null;
    const limT = L.reduce((s, c) => s + (+((D.lim.get(c.cuenta) || {}).limite) || 0), 0);
    const abT = !F.cAb || F.cAb.has(tp);
    const tr = el("tr","wk fin-grp"), tdn = el("td"), chv = el("span","chev", abT ? "▾" : "▸"); tdn.append(chv, " " + tp); tdn.style.cursor = "pointer"; tdn.title = abT ? "Agrupar" : "Desplegar";
    tdn.addEventListener("click", () => { if (!F.cAb) F.cAb = new Set(tipos); abT ? F.cAb.delete(tp) : F.cAb.add(tp); render(); });
    tr.append(tdn, el("td","n",eur(sal)), el("td","n",eur(sm)), el("td","n",limT ? eur(limT) : ""), el("td","n", limT ? pctf(sal / limT * 100, 1) : ""),
      el("td","n", gas ? eur(gas) : ""), el("td","n", sug == null ? "" : pctf(sug)));
    const tdc = el("td","n");
    if (puedeEd()){ const i = el("input","pin pin-s"); i.style.width = "70px"; i.value = T.coste_pct == null ? "" : eur(+T.coste_pct, 2); i.placeholder = sug == null ? "%" : eur(sug, 2); i.dataset.k = "cc" + tp;
      i.addEventListener("change", async () => { const n = parseNum(i.value); if (Number.isNaN(n)) return toast("Porcentaje mal escrito");
        const r = await fz().from("fin_circulante_tipos").upsert({ tipo:tp, coste_pct:n, cuentas_gasto:T.cuentas_gasto || [], actualizado_en:new Date().toISOString() }, { onConflict:"tipo" }).select("tipo");
        if (r.error || !r.data.length){ console.error(r.error); return toast("No se ha podido guardar"); } F.datos = null; render(); }); tdc.append(i); }
    else tdc.textContent = T.coste_pct == null ? "" : pctf(+T.coste_pct);
    tr.append(tdc); tb.append(tr);
    if (abT) for (const c of L){ const l = D.lim.get(c.cuenta) || {}, s = deuda(D, c.cuenta, h);
      const r = el("tr"); const td = el("td"); td.style.paddingLeft = "28px"; td.append(document.createTextNode(`${c.banco || ""} · ${c.cuenta} ${c.nombre}`)); r.append(td, el("td","n",eur(s)), el("td","n",eur(med(c.cuenta))));
      const tl = el("td","n");
      if (puedeEd()){ const i = el("input","pin"); i.style.width = "100px"; i.value = l.limite == null ? "" : eur(+l.limite); i.dataset.k = "lim" + c.cuenta;
        i.addEventListener("change", async () => { const n = parseNum(i.value); if (Number.isNaN(n)) return toast("Importe mal escrito");
          const q = await fz().from("fin_circulante").upsert({ cuenta:c.cuenta, limite:n, actualizado_en:new Date().toISOString() }, { onConflict:"cuenta" }).select("cuenta");
          if (q.error || !q.data.length){ console.error(q.error); return toast("No se ha podido guardar"); } F.datos = null; render(); }); tl.append(i); }
      else tl.textContent = l.limite == null ? "" : eur(+l.limite);
      r.append(tl, el("td","n", l.limite ? pctf(s / l.limite * 100, 1) : ""), el("td"), el("td"), el("td")); tb.append(r); }
  }
  box.append(el("p","hint",`Líneas de circulante de la clasificación de deuda de los cierres (Circulante), con su saldo dispuesto (en positivo; en negativo si la cuenta tiene saldo deudor). Coste sugerido = gasto financiero del tipo (sus cuentas 66x), anualizado, entre el saldo medio del año. El coste aplicado es el que usará la previsión sobre el saldo del mes anterior; vacío = el sugerido. El límite sirve para ver el margen disponible.`));
}

// ---------- Operación: alta y edición ----------
function dialogo(id, titulo, sub){
  let dlg = document.getElementById(id); if (dlg) dlg.remove(); dlg = el("dialog"); dlg.id = id; dlg.style.maxWidth = "620px"; document.body.append(dlg);
  const f = el("form"); f.method = "dialog"; f.noValidate = true; dlg.append(f); f.append(el("h2",null,titulo)); if (sub) f.append(el("p","sub",sub)); return { dlg, f };
}
const campo = (lab, node, hint) => { const x = el("div","f"); x.append(el("label",null,lab), node); if (hint) x.append(el("span","hint",hint)); return x; };
function dlgOperacion(op, pre){
  const o = op || { nombre:"", entidad:"", contrato:"", clase:"prestamo", cuentas:[], tipo_interes:null, en_balance:true, activo:true, notas:"", ...(pre || {}) };
  const { dlg, f } = dialogo("dlgFinOp", op ? "Datos de la operación" : "Nueva operación");
  const nom = el("input"); nom.value = o.nombre || ""; const ent = el("input"); ent.value = o.entidad || ""; const con = el("input"); con.value = o.contrato || "";
  const cla = el("select"); for (const [v, t] of [["prestamo","Préstamo"],["leasing","Leasing"]]){ const x = el("option",null,t); x.value = v; cla.append(x); } cla.value = o.clase;
  const cts = el("input"); cts.value = (o.cuentas || []).join(", "); const tip = el("input"); tip.value = o.tipo_interes == null ? "" : eur(+o.tipo_interes, 3);
  const eb = el("input"); eb.type = "checkbox"; eb.checked = o.en_balance !== false; const ac = el("input"); ac.type = "checkbox"; ac.checked = o.activo !== false;
  const no = el("textarea"); no.rows = 2; no.value = o.notas || "";
  const ebl = el("label","chk"); ebl.append(eb, " Está como deuda en contabilidad"); const acl = el("label","chk"); acl.append(ac, " Activa");
  f.append(campo("Nombre", nom), campo("Entidad", ent), campo("Contrato", con), campo("Clase", cla),
    campo("Cuentas contables", cts, "Las de largo y corto plazo (p. ej. 170002202, 520002202), separadas por comas: su saldo se compara con el cuadro."),
    campo("Tipo de interés anual (%)", tip, "Vacío = el que se deduce del cuadro. Escríbelo si el préstamo es variable o el cuadro no es de sistema francés."),
    ebl, acl, campo("Notas", no));
  const err = el("span","err"); f.append(err);
  const a = el("div","actions");
  if (op){ const del = el("button","btn danger","Eliminar"); del.type = "button"; del.addEventListener("click", async () => {
      if (!confirm(`¿Eliminar «${op.nombre}» y todos sus cuadros? No se puede deshacer.`)) return;
      const r = await fz().from("fin_operaciones").delete().eq("id", op.id).select("id"); if (r.error || !r.data.length){ err.textContent = "No se ha podido eliminar."; return; }
      dlg.close(); F.datos = null; render(); }); a.append(del); }
  const cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary","Guardar"); a.append(cn, ok); f.append(a);
  f.addEventListener("submit", async ev => { ev.preventDefault();
    const n = nom.value.trim(); if (!n){ err.textContent = "Pon un nombre."; return; }
    const t = tip.value.trim() === "" ? null : parseNum(tip.value); if (Number.isNaN(t)){ err.textContent = "Tipo de interés mal escrito."; return; }
    const row = { nombre:n, entidad:ent.value.trim() || null, contrato:con.value.trim() || null, clase:cla.value, cuentas:cts.value.split(/[\s,;]+/).map(x => x.trim()).filter(x => /^\d+$/.test(x)),
      tipo_interes:t, en_balance:eb.checked, activo:ac.checked, notas:no.value.trim() || null, actualizado_en:new Date().toISOString() };
    const r = op ? await fz().from("fin_operaciones").update(row).eq("id", op.id).select("id") : await fz().from("fin_operaciones").insert({ ...row, orden:(F.datos.ops.length + 1) * 10 }).select("id");
    if (r.error || !r.data.length){ console.error(r.error); err.textContent = "No se ha podido guardar (¿permiso de edición en Cierres?)."; return; }
    dlg.close(); F.datos = null; render(); });
  dlg.showModal(); nom.focus();
}

// ---------- Subir cuadros desde Excel ----------
// Lee dos formatos: bloques de columnas «Vencimiento · Amort. capital · Capital pendiente» (con el nombre de la operación
// encima, como el cuadro del pool bancario) o una tabla sencilla con «Fecha · Capital · [Intereses] · [Pendiente]».
function elegirExcel(op){
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls,.xlsm";
  inp.addEventListener("change", async () => { const file = inp.files[0]; if (!file) return;
    try { const wb = XLSX.read(await file.arrayBuffer(), { type:"array", cellDates:true }); const B = leerBloques(wb);
      if (!B.length) return toast("No encuentro ningún cuadro: hace falta una columna de fechas (Vencimiento o Fecha) y otra de capital");
      dlgCarga(B, op, file.name); } catch(e){ console.error(e); toast("No se ha podido leer el Excel"); } });
  inp.click();
}
const nrm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const aFecha = v => { if (v instanceof Date && !isNaN(v)) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), 12)).toISOString().slice(0, 10);
  if (typeof v === "number" && v > 30000 && v < 80000){ const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000); return d.toISOString().slice(0, 10); }
  const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(String(v || "").trim()); if (m){ const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return `${y}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`; }
  return null; };
const aNum = v => typeof v === "number" ? v : (() => { const n = parseNum(v); return Number.isNaN(n) ? null : n; })();
function leerBloques(wb){
  const out = [];
  for (const nombreHoja of wb.SheetNames){
    const ws = wb.Sheets[nombreHoja]; if (!ws["!ref"]) continue;
    const A = XLSX.utils.sheet_to_json(ws, { header:1, raw:true, defval:null });
    for (let r = 0; r < A.length; r++) for (let c = 0; c < (A[r] || []).length; c++){
      const h = nrm(A[r][c]); if (!/^(vencimiento|fecha)/.test(h)) continue;
      // Columnas del bloque a la derecha hasta una vacía
      let cCap = null, cInt = null, cPen = null;
      for (let k = c + 1; k < c + 6; k++){ const x = nrm((A[r] || [])[k]); if (!x) break;
        if (/pendiente|vivo|saldo/.test(x)) cPen = k; else if (/interes/.test(x)) cInt = k; else if (/capital|amortiz/.test(x) && cCap == null) cCap = k; }
      if (cCap == null) continue;
      const filas = [];
      for (let i = r + 1; i < A.length; i++){ const f = aFecha((A[i] || [])[c]); if (!f) { if (filas.length) break; else continue; }
        const cap = aNum(A[i][cCap]); if (cap == null) continue; filas.push({ fecha:f, capital:cap, interes:cInt == null ? null : aNum(A[i][cInt]), pendiente:cPen == null ? null : aNum(A[i][cPen]) }); }
      if (filas.length < 2) continue;
      // Nombre: los textos de encima del bloque (hasta 3 filas)
      const encima = []; for (let i = r - 1; i >= Math.max(0, r - 3); i--){ const t = (A[i] || [])[c]; if (t && typeof t === "string") encima.unshift(t.trim()); }
      out.push({ hoja:nombreHoja, nombre:encima[0] || nombreHoja, texto:encima.join(" · "), filas });
    }
  }
  return out;
}
// Sugerencia de operación: por cuenta o contrato que aparezca en el texto, o por nombre parecido
function emparejar(b, ops){
  const t = nrm(b.texto + " " + b.nombre), dig = t.match(/\d{6,}/g) || [];
  let mejor = null, pt = 0;
  for (const o of ops){ let p = 0;
    for (const c of o.cuentas) if (dig.includes(c)) p += 5;
    if (o.contrato && t.includes(nrm(o.contrato).split(/[\s/]/)[0])) p += 4;
    const pal = nrm(o.nombre).split(/\W+/).filter(w => w.length > 2); p += pal.filter(w => t.includes(w)).length;
    if (p > pt){ pt = p; mejor = o; } }
  return pt >= 2 ? mejor : null;
}
function dlgCarga(B, opFija, fichero){
  const D = F.datos, { dlg, f } = dialogo("dlgFinCarga", "Subir cuadros de amortización", `${fichero}: ${B.length} cuadro${B.length === 1 ? "" : "s"} encontrado${B.length === 1 ? "" : "s"}. Cada uno se carga como versión nueva de su operación: manda desde su primera fecha y lo anterior se conserva.`);
  const sels = [];
  const t = el("table","tbl"), hr = el("tr"); for (const h of ["Cuadro en el Excel","Cuotas","Desde – hasta","Capital","Cargar en"]) hr.append(el("th", h === "Capital" || h === "Cuotas" ? "n" : null, h)); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const b of B){
    const s = el("select"); const o0 = el("option",null,"No cargar"); o0.value = ""; s.append(o0); const on = el("option",null,"＋ Operación nueva"); on.value = "nueva"; s.append(on);
    for (const o of D.ops){ const x = el("option",null,o.nombre); x.value = o.id; s.append(x); }
    const sug = opFija || emparejar(b, D.ops); s.value = sug ? String(sug.id) : (opFija ? String(opFija.id) : "nueva");
    if (opFija && B.length > 1 && sug !== opFija) s.value = "";
    sels.push(s);
    const tr = el("tr"); const td = el("td"); td.append(document.createTextNode(b.nombre)); if (b.texto !== b.nombre) td.append(el("small","pto-desc", b.texto));
    tr.append(td, el("td","n",String(b.filas.length)), el("td",null,`${fec(b.filas[0].fecha)} – ${fec(b.filas[b.filas.length - 1].fecha)}`), el("td","n",eur(b.filas.reduce((x, y) => x + y.capital, 0))));
    const tc = el("td"); tc.append(s); tr.append(tc); tb.append(tr);
  }
  const w = el("div","tblwrap"); w.append(t); f.append(w);
  const err = el("span","err"); f.append(err);
  const a = el("div","actions"), cn = el("button","btn","Cancelar"); cn.type = "button"; cn.addEventListener("click", () => dlg.close()); const ok = el("button","btn primary","Cargar"); a.append(cn, ok); f.append(a);
  f.addEventListener("submit", async ev => { ev.preventDefault(); ok.disabled = true; let n = 0;
    try{
      for (let i = 0; i < B.length; i++){ const v = sels[i].value; if (!v) continue; const b = B[i]; let id = +v;
        if (v === "nueva"){ const r = await fz().from("fin_operaciones").insert({ nombre:b.nombre.slice(0, 120), notas:b.texto !== b.nombre ? b.texto : null, orden:(D.ops.length + 1 + i) * 10 }).select("id").single(); if (r.error) throw r.error; id = r.data.id; }
        const vmax = Math.max(0, ...D.cuadros.filter(x => x.operacion_id === id).map(x => x.version));
        const rows = b.filas.map(x => ({ operacion_id:id, version:vmax + 1, fecha:x.fecha, capital:x.capital, interes:x.interes, pendiente:x.pendiente, fuente:`${fichero} · ${b.hoja}`.slice(0, 200) }));
        const r = await fz().from("fin_cuadros").upsert(rows, { onConflict:"operacion_id,version,fecha" }).select("id"); if (r.error) throw r.error; n++;
      }
    } catch(e){ console.error(e); err.textContent = "No se ha podido cargar: " + (e.message || "¿permiso de edición en Cierres?"); ok.disabled = false; return; }
    dlg.close(); toast(`${n} cuadro${n === 1 ? "" : "s"} cargado${n === 1 ? "" : "s"}`); F.datos = null; render(); });
  dlg.showModal();
}
