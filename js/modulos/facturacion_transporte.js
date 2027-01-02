// APP B10 · Comercial › Análisis facturación › Costes de transporte
// Ventas según quién paga el transporte (Incoterm corregido con las reglas de Maestro datos › Incoterm) y coste de transporte
// de la contabilidad, para saber si una variación en la PyG viene del tipo de venta o de lo que cuesta enviar. Estructura de Juan (02/01/2027). Datos: fact_transporte y fact_coste_transporte — migración 112.
import { render } from "../app.js";
import { el, exportarVista, guardarLibro } from "../util.js";
import { rpc } from "./demanda.js";

const MES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"], MESL = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const BLOQ = [["sin","Ventas sin transporte","Otros ingresos: servicios y chatarra"],["exw","Ventas sin coste de transporte","EXW: lo paga el cliente"],["con","Ventas con coste de transporte","CPT y DAP: lo paga B10"],["nd","Sin Incoterm","Ninguna regla lo resuelve"],["nc","Incoterm sin cargar","Hay que volver a subir las facturas"]];
const V = { vista:"comp", anio:null, per:"mes", ab:new Set(), exp:null, frente:"ant" };

const ent = v => { const n = Math.round(v); return (n < 0 ? "-" : "") + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const pct = (v, d = 1) => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
const pp = v => v == null || !isFinite(v) ? "" : (v > 0 ? "+" : "") + (v * 100).toLocaleString("es-ES", { minimumFractionDigits:2, maximumFractionDigits:2 }) + " pp";
const sg = v => (v > 0 ? "+" : "") + ent(v);
const suma = a => a.reduce((s, x) => s + x, 0), doce = () => Array(12).fill(0);
const boton = (t, f, c = "btn small") => { const b = el("button", c, t); b.type = "button"; b.addEventListener("click", f); return b; };
const seg = (ops, val, f) => { const d = el("div","seg"); for (const [k, t] of ops){ const b = boton(t, () => { f(k); render(); }, ""); b.setAttribute("aria-pressed", String(k === val)); d.append(b); } return d; };
const fld = (lab, n) => { const d = el("div","fld"); d.append(el("span",null,lab), n); return d; };

// Árbol año → bloque → grupo → cliente, con los 12 meses
function arbol(D){
  const T = new Map();
  for (const f of D.filas){
    const A = T.get(f.a) || { v:doce(), b:{} }; T.set(f.a, A);
    const B = A.b[f.b] ||= { v:doce(), g:new Map() }; let G = B.g.get(f.g); if (!G) B.g.set(f.g, G = { v:doce(), c:new Map() });
    let C = G.c.get(f.c); if (!C) G.c.set(f.c, C = doce());
    for (const [m, x] of Object.entries(f.m)){ const i = +m - 1, n = +x; A.v[i] += n; B.v[i] += n; G.v[i] += n; C[i] += n; }
  }
  return T;
}
// Coste por año. c = en la PyG (con las periodificaciones) · d = real, por el mes al que corresponde (sin los ajustes de Excel).
// Los meses con facturación y sin cierre contable se estiman con el % real de los últimos 12 meses cerrados: LM y BCM sobre sus
// ventas y el resto sobre todas las ventas con coste de transporte. Así el mes se ve al cerrar la facturación, sin esperar al cierre.
const TIPO = q => q === "624100001" || q === "624100004" ? "LM" : q === "624100002" || q === "624100005" ? "BCM" : "AG";
const PROV = new Set(["624100004","624100005"]);   // periodificación de LM y de BCM
const COSTE_DESDE = 2026;   // primer año cuyo coste se enseña (Juan, 02/01/2027). El cierre de 2025 cargado sí trae ajustes mensuales: para incluirlo, poner 2025
const ajuste = (f, R) => f.x || PROV.has(f.cuenta) && (R.get(f.anio) || {}).vale;
const ETQ = { LM:"Leroy Merlin", BCM:"BCM", AG:"Agencias y mensajería" };
function costes(K, T, TE, anios, ult){   // T: ventas de la tabla · TE: las mismas sin cortar el año anterior, para los %
  if (!K) return null;
  const R = new Map(), de = y => { let x = R.get(y); if (!x) R.set(y, x = { c:doce(), d:doce(), cc:new Map(), dc:new Map(), cerrado:+(K.cierres[y] || 0), t:{} }); return x; };
  for (const y of new Set([...Object.keys(K.cierres).map(Number), ...anios])){ const x = de(y); for (const k in ETQ) x.t[k] = { con:doce(), aju:doce(), real:doce(), pyg:doce() }; }
  const pon = (M, k, i, v) => { let a = M.get(k); if (!a) M.set(k, a = doce()); a[i] += v; };
  // Solo valen los años desde COSTE_DESDE con provisión mensual de LM y BCM. Un año todavía sin ningún cierre vale: sale estimado.
  for (const [y, x] of R) x.vale = y >= COSTE_DESDE && (!x.cerrado || new Set(K.filas.filter(f => f.anio === y && PROV.has(f.cuenta) && f.mes <= x.cerrado).map(f => f.mes)).size * 2 >= x.cerrado);
  for (const f of K.filas){ const v = +f.v, n = f.nombre === f.cuenta ? f.cuenta : `${f.nombre.trim()} (${f.cuenta})`, k = TIPO(f.cuenta); let o = de(f.anio), i = f.mes - 1;
    if (f.mes <= o.cerrado){ o.c[i] += v; pon(o.cc, n, i, v); o.t[k].pyg[i] += v; o.t[k][ajuste(f, R) ? "aju" : "con"][i] += v; }
    // un cargo que llega en un mes abierto cuenta ya en el mes cerrado al que corresponde
    if (!ajuste(f, R) && R.has(f.da) && f.dm <= de(f.da).cerrado){ o = de(f.da); i = f.dm - 1; o.d[i] += v; pon(o.dc, n, i, v); o.t[k].real[i] += v; } }
  // En los dos últimos meses cerrados pueden faltar cargos de LM y BCM: si el real no llega a lo provisionado, vale lo provisionado
  const yc = Math.max(...[...R].filter(([, x]) => x.cerrado).map(([y]) => y)), uc = yc * 12 + (R.get(yc) || { cerrado:0 }).cerrado - 1;
  for (const a of [uc - 1, uc]){ const y = Math.floor(a / 12), i = a % 12, x = R.get(y); if (!x || a < 0) continue;
    for (const k of ["LM","BCM"]){ const f = x.t[k].pyg[i] - x.t[k].real[i]; if (f > 0){ x.d[i] += f; pon(x.dc, `${ETQ[k]}: provisionado, falta la factura`, i, f); x.t[k].falta = [...(x.t[k].falta || []), i]; } } }
  const con = (M, y, k, i) => { const b = ((M.get(y) || { b:{} }).b.con); if (!b) return 0; return k === "AG" ? b.v[i] : (b.g.get(k) || { v:doce() }).v[i]; };
  const pc = {}, ms = []; for (let a = uc; a >= 0 && ms.length < 12; a--){ const y = Math.floor(a / 12), i = a % 12, x = R.get(y); if (!x || !x.cerrado || !x.vale || !TE.has(y)) break; if (i < x.cerrado && con(TE, y, "AG", i) > 0) ms.push([y, i]); }
  for (const k in ETQ){ const v = suma(ms.map(([y, i]) => con(TE, y, k, i))), c = suma(ms.map(([y, i]) => k === "AG" ? R.get(y).t[k].real[i] : Math.max(R.get(y).t[k].real[i], (R.get(y).t[k].falta || []).includes(i) ? R.get(y).t[k].pyg[i] : -Infinity))); pc[k] = v > 0 ? c / v : null; }
  if (ms.length) for (const y of anios){ const x = de(y); x.est = []; for (let i = x.cerrado; i < ult(y); i++){ x.est.push(i);
    for (const k in ETQ){ const v = (pc[k] || 0) * con(TE, y, k, i); if (!v) continue; x.c[i] += v; x.d[i] += v; pon(x.cc, `${ETQ[k]}: estimado`, i, v); pon(x.dc, `${ETQ[k]}: estimado`, i, v); } } }
  R.pc = pc; R.n = ms.length; R.desde = ms[ms.length - 1]; R.hasta = ms[0]; return R;
}

export function tabTransporte(cont, o){
  const { INFO, cached, params, hastaDe, errTxt } = o, A = INFO.anios; if (!A.includes(V.anio)) V.anio = A[A.length - 1];
  const comp = V.vista === "comp", Y = V.anio, Yp = Y - 1, p = params(), filtro = Object.keys(p).length > 0;
  if (comp && V.per === "anio") V.per = "mes";
  const anios = V.per === "anio" ? A : [Yp, Y].filter(y => comp || A.includes(y)), corte = comp ? hastaDe(Y) || null : null;
  const top = el("div","dem-top"), tit = el("div","dem-tit"), fl = el("div","dem-fil");
  tit.append(el("h2",null,"Ventas por tipo de transporte"), el("p",null, V.per === "anio" ? "Años cargados" : comp ? `${Y} frente a ${Yp}${corte ? ", hasta el mismo día" : ""}` : `Año ${Y}`));
  const sa = el("select"); for (const a of [...A].reverse()) sa.append(new Option(String(a), a)); sa.value = Y; sa.disabled = V.per === "anio"; sa.dataset.k = "ftr-anio"; sa.addEventListener("change", () => { V.anio = +sa.value; V.exp = null; render(); });
  fl.append(fld("Vista", seg([["comp","Comparar años"],["uno","Un año"]], V.vista, k => { V.vista = k; })), fld("Año", sa), fld("Columnas", seg([["mes","Meses"],["tri","Trimestres"], ...(comp ? [] : [["anio","Años"]])], V.per, k => { V.per = k; })), ...o.filtros());
  top.append(tit, fl); cont.before(top);

  const e = cached("tra|" + JSON.stringify([p, anios, corte]), () => rpc("fact_transporte", { p, anios, hasta:corte })), ek = cached("trak", () => rpc("fact_coste_transporte", {}));
  const ec = corte ? cached("tra|" + JSON.stringify([p, anios, null]), () => rpc("fact_transporte", { p, anios, hasta:null })) : e;
  if (e.error || ek.error || ec.error){ const t = errTxt(e.error || ek.error || ec.error).replace("migración 106", "migración 112"); cont.append(el("p","err-msg","No se ha podido calcular: " + t)); return; }
  if (e.loading || ek.loading || ec.loading){ cont.append(el("div","card empty","Calculando…")); return; }
  const T = arbol(e.data), TE = corte ? arbol(ec.data) : T, Um = y => y === +INFO.hasta.slice(0,4) ? +INFO.hasta.slice(5,7) : 12,
    K = filtro ? null : costes(ek.data, T, TE, anios, Um), vacio = { v:doce(), b:{} }, de = y => T.get(y) || vacio;
  const nc = (comp || V.per === "anio" ? anios : [Y]).filter(y => de(y).b.nc); if (nc.length){ const c = el("div","card"), a = el("a",null,"Actualización de datos"); a.href = "#actualizacion"; c.append(document.createTextNode(`Las facturas de ${nc.join(" y ")} no tienen cargado el Incoterm y salen sin clasificar. Vuelve a subir su Excel en `), a, document.createTextNode(".")); cont.append(c); }
  if (comp && !A.includes(Yp)) cont.append(el("p","hint",`No hay facturas cargadas de ${Yp}: la comparación sale vacía.`));

  // Año en curso: el coste del año anterior se corta en el mismo mes; si el mes va a medias, en proporción a sus ventas con coste
  if (corte && K && K.get(Yp)){ const x = K.get(Yp), h = Um(Y), q = M => ((M.get(Yp) || { b:{} }).b.con || { v:doce() }).v[h - 1], f = q(TE) ? q(T) / q(TE) : 1, rec = a => a.map((v, i) => i >= h ? 0 : i === h - 1 ? v * f : v);
    x.c = rec(x.c); x.d = rec(x.d); for (const M of [x.cc, x.dc]) for (const [n, a] of M) M.set(n, rec(a)); x.est = (x.est || []).filter(i => i < h); x.corta = h; }
  // ---------- Tabla ----------
  const U = INFO.hasta, parcial = corte && +U.slice(8,10) < new Date(Date.UTC(Y, Um(Y), 0)).getUTCDate();
  const nCol = V.per === "mes" ? 12 : V.per === "tri" ? 4 : A.length, MM = i => V.per === "mes" ? [i] : [i * 3, i * 3 + 1, i * 3 + 2];
  const H = comp || V.per !== "anio" ? Um(Y) : 12, hay = i => V.per === "anio" || MM(i)[0] < H;
  // Dos cuadros con las mismas columnas (Juan, 02/01/2027): qué se vende y, debajo, lo que cuesta el transporte sobre esas ventas
  const conTot = V.per !== "anio", anchos = V.per !== "mes" ? [330, 92, 74, 96] : comp ? [250, 66, 64, 76] : [222, 53, 48, 66];
  const cuadros = el("div"), perTxt = comp ? `${Yp} – ${Y}` : V.per === "anio" ? "por años" : String(Y); let card, tb; cont.append(cuadros);
  const cuadro = (tit, sub, cab, btn) => {
    const hd = el("div","dem-ch"), ht = el("div"), w = el("div","tblwrap ftr-w"), t = el("table","tbl ftr"), hr = el("tr"), cg = el("colgroup"); card = el("div","card dem-card"); tb = el("tbody");
    const ancho = x => { const c = el("col"); c.style.width = x + "px"; cg.append(c); return x; }; let tot = ancho(anchos[0]);
    ht.append(el("h3",null,tit), el("p","dem-sub",sub)); hd.append(ht); if (btn) hd.append(btn); card.append(hd, w); cuadros.append(card); hr.append(el("th",null,cab));
    for (let i = 0; i < nCol; i++){ tot += ancho(anchos[1]) + ancho(anchos[2]); hr.append(el("th","n", V.per === "mes" ? MES[i] + (parcial && i === H - 1 ? "*" : "") : V.per === "tri" ? `${i + 1}T` : String(A[i])), el("th","n ftr-p","%")); }
    if (conTot){ tot += ancho(anchos[3]) + ancho(anchos[2]); hr.append(el("th","n ftr-t","Total"), el("th","n ftr-p ftr-t","%")); }
    t.style.width = tot + "px"; if (V.per === "mes" && !comp) t.classList.add("ftr-j"); t.append(cg); t.createTHead().append(hr); t.append(tb); w.append(t);
  };
  cuadro(`Tipología de la facturación ${perTxt}`, "% sobre el total de ventas del periodo. Pulsa ▸ para ver grupos y clientes.", "Ventas", boton("Exportar a Excel", () => {
    const wb = XLSX.utils.book_new(), usados = new Set(); [...cuadros.querySelectorAll(".ftr-w")].forEach((x, i) => exportarVista(x, "", { wb, usados, prefijo:i ? "Costes de transporte" : "Tipología facturación" }));
    guardarLibro(wb, `Ventas y costes de transporte ${V.per === "anio" ? "años" : comp ? `${Yp}-${Y}` : Y}`); }));
  // serie de 12 meses → columnas (y total). En la vista por años cada columna es un año: f(año)
  const cols = a => { const c = []; for (let i = 0; i < nCol; i++) c.push(hay(i) ? suma(MM(i).map(m => a[m])) : null); c.push(suma(a)); return c; };
  const S = f => V.per === "anio" ? [...A.map(y => suma(f(y))), null] : null;   // por años
  const fila = (lab, x, base, c = {}) => {
    const tr = el("tr", c.cls || ""), td = el("td", "ftr-n"); td.style.paddingLeft = 10 + (c.niv || 0) * 18 + (c.key ? 0 : 24) + "px";
    if (c.key){ const ab = V.ab.has(c.key), b = boton(ab ? "▾" : "▸", () => { ab ? V.ab.delete(c.key) : V.ab.add(c.key); render(); }, "pto-tog"); b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab)); td.append(b); }
    td.append(document.createTextNode(lab)); td.title = lab; if (c.sub) td.append(el("small","noexp", " " + c.sub)); tr.append(td);
    for (let i = 0; i < nCol + (conTot ? 1 : 0); i++){ const v = x ? x[i] : null, q = i === nCol ? " ftr-t" : "";
      const es = c.est && c.est(i) ? " ftr-e" : ""; tr.append(el("td","n" + q + es, v == null || c.soloPct ? "" : Math.abs(v) < 0.5 ? "–" : c.dif ? sg(v) : ent(v)), el("td","n ftr-p" + q + es, v == null || !base ? "" : c.dif ? pp(base[i]) : base[i] ? v === base[i] ? "100 %" : pct(v / base[i], c.dec || 1) : "")); }
    tb.append(tr); return V.ab.has(c.key);
  };
  const resta = (a, b) => a.map((v, i) => v == null || b[i] == null ? null : v - b[i]), cuota = (a, b) => a.map((v, i) => v == null || !b[i] ? null : v / b[i]);
  const diff = (x1, b1, x0, b0) => fila("Diferencia", resta(x1, x0), resta(cuota(x1, b1), cuota(x0, b0)), { cls:"ftr-d", niv:1, dif:true });
  const titulo = (t1, s1) => { const tr = el("tr","ftr-b"), td = el("td","ftr-n",t1); if (s1) td.append(el("small","noexp"," " + s1)); tr.append(td); for (let i = 0; i < (nCol + (conTot ? 1 : 0)) * 2; i++) tr.append(el("td")); tb.append(tr); };
  const nomG = g => !g ? "(sin grupo)" : g === "NOGRUPO" ? "Sin grupo (NOGRUPO)" : g, nomC = c => (e.data.nombres[c] || c || "(sin cliente)") + (c ? ` (${c})` : "");
  // Grupos y clientes de un bloque; ys = años que se suman por columnas
  const col = f => V.per === "anio" ? S(f) : cols(f(null));
  const desglose = (k, y, b, base, niv) => {
    const src = z => (de(z ?? y).b[b] || { g:new Map() }).g, ys = V.per === "anio" ? A : [y], gs = new Map();
    for (const z of ys) for (const [g, G] of src(z)) gs.set(g, (gs.get(g) || 0) + suma(G.v));
    for (const g of [...gs.keys()].sort((a, b2) => gs.get(b2) - gs.get(a))){ const kg = k + "|" + g;
      if (!fila(nomG(g), col(z => (src(z).get(g) || { v:doce() }).v), base, { key:kg, niv })) continue;
      const cs = new Map(); for (const z of ys) for (const [c, v] of (src(z).get(g) || { c:new Map() }).c) cs.set(c, (cs.get(c) || 0) + suma(v));
      for (const c of [...cs.keys()].sort((a, b2) => cs.get(b2) - cs.get(a))) fila(nomC(c), col(z => ((src(z).get(g) || { c:new Map() }).c.get(c)) || doce()), base, { niv:niv + 1, cls:"ftr-c" });
    }
  };
  const vis = BLOQ.filter(([b]) => (comp || V.per === "anio" ? anios : [Y]).some(y => de(y).b[b]) || ["sin","exw","con"].includes(b)), bv = (y, b) => (de(y).b[b] || { v:doce() }).v;
  if (comp){
    const tot = { [Y]:cols(de(Y).v), [Yp]:cols(de(Yp).v) };
    titulo("Total ventas"); for (const y of [Yp, Y]) fila(String(y), tot[y], tot[y], { cls:"ftr-a" }); diff(tot[Y], tot[Yp].map(() => null), tot[Yp], tot[Yp].map(() => null));
    for (const [b, n, s] of vis){ titulo(n, s);
      for (const y of [Yp, Y]) if (fila(String(y), cols(bv(y, b)), tot[y], { key:`c|${b}|${y}`, cls:"ftr-a" })) desglose(`c|${b}|${y}`, y, b, tot[y], 1);
      diff(cols(bv(Y, b)), tot[Y], cols(bv(Yp, b)), tot[Yp]); }
    notaParcial(); if (K) costeComp();
  } else {
    const tot = col(z => de(z ?? Y).v);
    fila("Total ventas", tot, tot, { cls:"ftr-b ftr-tv" });
    for (const [b, n, s] of vis) if (fila(n, col(z => bv(z ?? Y, b)), tot, { key:"u|" + b, cls:"ftr-b", sub:s })) desglose("u|" + b, Y, b, tot, 1);
    if (K) costeUno();
  }
  if (comp && K) explicacion(cuadros, y => TE.get(y) || vacio, K, Y, Yp);
  // ---------- Coste de transporte ----------
  function notaParcial(){ if (parcial) card.append(el("p","dem-sub","* Mes en curso: el año anterior, hasta el mismo día.")); }
  function cuadroCoste(){ cuadro(`Costes de transporte sobre ventas ${perTxt}`, "% sobre las ventas con coste de transporte (CPT y DAP). La última línea, sobre el total de ventas, como en la PyG.", "Coste de transporte"); }
  // Hasta donde hay facturación: los meses sin cierre van estimados (en cursiva)
  function estCol(y){ const e = (K.get(y) || {}).est || []; return i => V.per === "anio" ? ((K.get(A[i]) || {}).est || []).length > 0 : i < nCol && MM(i).some(m => e.includes(m)); }
  function vale(y){ const x = K.get(y); return x && x.vale && (x.cerrado || (x.est || []).length); }
  function colsK(y, a){ const c = cols(a), x = K.get(y), h = vale(y) ? Math.min(x.corta || 12, Math.max(x.cerrado, (x.est || []).length ? Um(y) : 0)) : 0; for (let i = 0; i < nCol; i++) if (MM(i)[0] >= h) c[i] = null; if (!h) c[nCol] = null; return c; }
  function costeComp(){
    const ys = [Yp, Y].filter(vale), dos = ys.length === 2; if (!ys.length){ sinCoste([Y]); return; }
    cuadroCoste(); titulo("Ventas con coste de transporte","Base del %"); { const q = Object.fromEntries(ys.map(y => [y, colsK(y, bv(y, "con"))])); for (const y of ys) fila(String(y), q[y], null, { cls:"ftr-a" }); if (dos) fila("Diferencia", resta(q[Y], q[Yp]), null, { cls:"ftr-d", niv:1, dif:true }); }
    for (const [k, kc, n, s] of [["c","cc","Coste de transporte en la PyG","Con las provisiones del cierre"]]){ titulo(n, s); const r = {};
      for (const y of ys){ const c = K.get(y) || { c:doce(), d:doce(), cc:new Map(), dc:new Map() }, x = colsK(y, c[k]), b = colsK(y, bv(y, "con")); r[y] = [x, b];
        if (fila(String(y), x, b, { key:`k|${k}|${y}`, cls:"ftr-a", dec:2, est:estCol(y) })) for (const [q, a] of [...c[kc]].sort((m, z) => suma(z[1]) - suma(m[1]))) fila(q, colsK(y, a), b, { niv:1, cls:"ftr-c", dec:2, est:estCol(y) }); }
      if (dos) diff(...r[Y], ...r[Yp]); }
    titulo("Coste en la PyG sobre el total de ventas","Comparable con el % de la PyG"); const r = {};
    for (const y of ys){ r[y] = [colsK(y, (K.get(y) || { c:doce() }).c), colsK(y, de(y).v)]; fila(String(y), ...r[y], { cls:"ftr-a", soloPct:true, dec:2, est:estCol(y) }); }
    if (dos){ const d = resta(cuota(...r[Y]), cuota(...r[Yp])); fila("Diferencia", d, d, { cls:"ftr-d", niv:1, dif:true, soloPct:true }); }
    notaCoste(ys); sinCoste([Yp, Y].filter(y => !vale(y)));
  }
  function sinCoste(ys){ const L = ys.filter(y => K.get(y) && !K.get(y).vale); if (L.length) card.append(el("p","dem-sub",`El coste de transporte de ${L.join(" y ")} no se muestra: la comparación del coste empieza con 2026.`)); }
  function costeUno(){
    if (V.per !== "anio" && !vale(Y)){ sinCoste([Y]); return; }
    const f = (k, y) => (K.get(y) || { c:doce(), d:doce() })[k], cK = g => V.per === "anio" ? [...A.map(y => vale(y) ? suma(g(y)) : null), null] : colsK(Y, g(Y)), est = estCol(Y);
    const con = cK(y => bv(y, "con")), tv = cK(y => de(y).v);
    cuadroCoste(); fila("Ventas con coste de transporte", con, null, { cls:"ftr-b ftr-tv", sub:"Base del %" });
    for (const [k, kc, n, s] of [["c","cc","Coste de transporte en la PyG","Con provisiones"]]) if (fila(n, cK(y => f(k, y)), con, { key:"uk|" + k, cls:"ftr-b ftr-k", dec:2, sub:s, est })){
      const q = new Set((V.per === "anio" ? A : [Y]).flatMap(y => [...(K.get(y) || { [kc]:new Map() })[kc].keys()])); for (const x of q) fila(x, cK(y => ((K.get(y) || { [kc]:new Map() })[kc].get(x)) || doce()), con, { niv:1, cls:"ftr-c", dec:2, est }); }
    fila("Coste en la PyG sobre el total de ventas", cK(y => f("c", y)), tv, { cls:"ftr-b", soloPct:true, dec:2, est });
    notaCoste(V.per === "anio" ? A.filter(vale) : [Y]); if (V.per === "anio") sinCoste(A);
  }
  function notaCoste(ys){
    const t = ys.map(y => { const h = (K.get(y) || {}).cerrado; return h ? `Contabilidad de ${y} cerrada hasta ${MESL[h - 1]}.` : `Sin cierre cargado de ${y}.`; }), e = ys.flatMap(y => ((K.get(y) || {}).est || []).map(i => `${MESL[i]} ${y}`));
    if (e.length) t.push(`En cursiva, estimado hasta que se cierre la contabilidad (${e.join(", ")}): el % de coste de ${K.n === 1 ? "el último mes cerrado" : `los últimos ${K.n} meses cerrados`}, ${[["LM","LM"],["BCM","BCM"]].filter(([k]) => K.pc[k] != null).map(([k, n]) => `${pct(K.pc[k])} de la venta a ${n}`).join(", ")} y ${pct(K.pc.AG)} de todas las ventas con coste para agencias y mensajería.`);
    card.append(el("p","dem-sub",t.join(" ")));
  }
  if (filtro) card.append(el("p","hint","Con filtros no se muestra el coste de transporte: la contabilidad no lo reparte por cliente."));
  else if (!K) card.append(el("p","hint","El coste de transporte solo se muestra a quien tiene permiso para ver los cierres."));
  if (K && V.per !== "anio"){ provision(cont, de, K, Y); fueraDeMes(cont, ek.data, Y); }
  cont.append(el("p","hint","Ventas: importe neto, con todos los descuentos y los abonos restados. Incoterm corregido con las reglas de Maestro datos › Incoterm. Coste: cuentas 624 de Cierres internos (transportes de ventas, LM, BCM y mensajería), incluidas sus periodificaciones y sin los transportes de compras (624000002)."));
}

// ---------- Por qué cambia el % de la PyG ----------
// % s/ ventas = (ventas con coste / ventas) × (coste en la PyG / ventas con coste)
function explicacion(cont, de, K, Y, Yp){
  const k1 = K.get(Y), k0 = K.get(Yp); if (!k1 || !k1.cerrado || !k1.vale) return; const ant = !!(k0 && k0.cerrado && k0.vale);
  const h = k1.cerrado; if (V.exp == null || V.exp > h) V.exp = 0;   // 0 = acumulado
  // Sin un año anterior comparable, solo se puede comparar con el mes anterior (desde febrero)
  if (!ant){ if (h < 2) return; if (!V.exp || V.exp < 2) V.exp = h; V.frente = "mes"; }
  if (V.exp === 0 && V.frente === "mes") V.frente = "ant";
  const mm = V.exp ? [V.exp - 1] : Array.from({ length:h }, (_, i) => i);
  const M = V.frente === "mes" ? (V.exp === 1 ? [Yp, [11]] : [Y, [V.exp - 2]]) : [Yp, mm];
  const card = el("div","card dem-card"), hd = el("div","dem-ch"), ht = el("div"), s = el("select"); cont.append(card);
  if (ant) s.append(new Option(h === 1 ? "Enero" : `Acumulado enero–${MESL[h - 1]}`, 0)); for (let i = ant ? 1 : 2; i <= h; i++) s.append(new Option(MESL[i - 1][0].toUpperCase() + MESL[i - 1].slice(1), i)); s.value = V.exp; s.dataset.k = "ftr-exp"; s.setAttribute("aria-label","Periodo"); s.addEventListener("change", () => { V.exp = +s.value; render(); });
  ht.append(el("h3",null,"Por qué cambia el transporte en la PyG")); hd.append(ht, s); if (V.exp && ant) hd.append(seg([["ant","Año anterior"],["mes","Mes anterior"]], V.frente, k => { V.frente = k; })); card.append(hd);
  const nom = (y, ms) => ms.length > 1 ? `ene–${MES[ms[ms.length - 1]].toLowerCase()} ${y}` : `${MESL[ms[0]]} ${y}`;
  const q = (y, ms) => { const k = K.get(y), a = de(y), t = x => suma(ms.map(i => x[i])); if (!k || !k.vale || ms.some(i => i >= k.cerrado)) return null; const v = t(a.v), c = t((a.b.con || { v:doce() }).v); return v && c ? { v, c, k:t(k.c), d:t(k.d) } : null; };
  const a = q(Y, mm), b = q(...M); if (!a || !b){ card.append(el("p","dem-sub",`Falta el cierre o las facturas de ${!a ? nom(Y, mm) : nom(...M)} para compararlo.`)); return; }
  const mez = (a.c / a.v - b.c / b.v) * (b.k / b.c), tar = a.c / a.v * (a.k / a.c - b.k / b.c), tot = a.k / a.v - b.k / b.v;
  ht.append(el("p","dem-sub",`${nom(Y, mm)} frente a ${nom(...M)}. Transporte en la PyG sobre el total de ventas: ${pct(a.k / a.v, 2)} frente a ${pct(b.k / b.v, 2)} (${pp(tot)}, unos ${sg(tot * a.v)} €).`));
  const L = [["Tipo de venta", mez, `Las ventas con coste de transporte son el ${pct(a.c / a.v)} del total (antes ${pct(b.c / b.v)})`],
    ["Lo que cuesta enviar", tar, `Cada 100 € de venta con transporte cuestan ${(a.k / a.c * 100).toLocaleString("es-ES",{ maximumFractionDigits:2 })} € (antes ${(b.k / b.c * 100).toLocaleString("es-ES",{ maximumFractionDigits:2 })} €)`]];
  const mx = L.reduce((x, y) => Math.abs(y[1]) > Math.abs(x[1]) ? y : x), t = el("table","tbl ftr-x"), r = el("tr"), tb = el("tbody"); for (const [x, c] of [["Causa",""],["Efecto","n"],["En euros","n"],["Detalle",""]]) r.append(el("th",c,x)); t.createTHead().append(r); t.append(tb);
  for (const x of L){ const tr = el("tr"); tr.append(el("td",null), el("td","n",pp(x[1])), el("td","n",sg(x[1] * a.v) + " €"), el("td",null,x[2])); tr.cells[0].append(x === mx && Math.abs(tot) > 0.0005 ? el("b",null,x[0]) : document.createTextNode(x[0])); tb.append(tr); }
  const tr = el("tr","ftr-tx"); tr.append(el("td",null,"Total"), el("td","n",pp(tot)), el("td","n",sg(tot * a.v) + " €"), el("td",null, Math.abs(tot) > 0.0005 ? `Pesa más: ${mx[0].toLowerCase()}` : "Sin variación relevante")); tb.append(tr);
  const w = el("div","tblwrap"); w.append(t); card.append(w, el("p","dem-sub","Coste de la PyG, con sus provisiones. Si una factura se contabiliza en otro mes sin provisionarla, sale en «Lo que cuesta enviar»."));
}

// ---------- Provisión de LM y BCM frente al coste real ----------
function provision(cont, de, K, Y){
  const k = K.get(Y); if (!k || !k.cerrado || !k.vale) return; const key = "prov", ab = V.ab.has(key), ms = Array.from({ length:k.cerrado }, (_, i) => i), L = ["LM","BCM"].map(g => { const t = k.t[g], b = (de(Y).b.con || { g:new Map() }).g.get(g);
    const f = ms.map(i => ({ i, v:b ? b.v[i] : 0, con:t.con[i], aju:t.aju[i], pyg:t.pyg[i], real:t.real[i], falta:(t.falta || []).includes(i) })), ok = f.filter(x => !x.falta); return { g, f, v:suma(ok.map(x => x.v)), pyg:suma(ok.map(x => x.pyg)), real:suma(ok.map(x => x.real)) }; });
  const card = el("div","card dem-card"), hd = el("div","dem-ch"), ht = el("div"); cont.append(card);
  ht.append(el("h3",null,`Provisión de LM y BCM frente al coste real en ${Y}`), el("p","dem-sub", L.map(x => `${ETQ[x.g]}: la PyG recoge ${ent(x.pyg)} € (${pct(x.v ? x.pyg / x.v : null)} de su venta) y el coste real es ${ent(x.real)} € (${pct(x.v ? x.real / x.v : null)})`).join(". ") + "."));
  hd.append(ht, boton(ab ? "Ocultar" : "Ver por meses", () => { ab ? V.ab.delete(key) : V.ab.add(key); render(); })); card.append(hd); if (!ab) return;
  const t = el("table","tbl ftr-x"), r = el("tr"), tb = el("tbody"); for (const [x, c] of [["Mes",""],["Venta","n"],["Facturas contabilizadas","n"],["Provisión","n"],["En la PyG","n"],["%","n"],["Coste real","n"],["%","n"],["PyG − real","n"]]) r.append(el("th",c,x)); t.createTHead().append(r); t.append(tb);
  for (const x of L){ const tr = el("tr","ftr-tx"), td = el("td",null,ETQ[x.g]); td.colSpan = 9; tr.append(td); tb.append(tr);
    for (const f of x.f){ const d = f.pyg - f.real, tr = el("tr"); tr.append(el("td",null,MESL[f.i]), el("td","n",ent(f.v)), el("td","n",ent(f.con)), el("td","n",ent(f.aju)), el("td","n",ent(f.pyg)), el("td","n",f.v ? pct(f.pyg / f.v) : ""), el("td","n",f.falta ? "falta factura" : ent(f.real)), el("td","n",f.falta || !f.v ? "" : pct(f.real / f.v)), el("td","n" + (!f.falta && f.v && Math.abs(d / f.v) > 0.02 ? " down" : ""),f.falta ? "" : sg(d))); tb.append(tr); } }
  const w = el("div","tblwrap"); w.append(t); card.append(w, el("p","dem-sub","En rojo, diferencias de más de 2 puntos sobre la venta del mes. El coste real de cada mes depende del mes que lleva el texto de la factura: si está mal puesto, sale de más en un mes y de menos en otro."));
}

// ---------- Cargos que el texto asigna a otro mes ----------
function fueraDeMes(cont, K, Y){
  const L = K.filas.filter(f => !f.x && f.anio === Y && (f.da !== f.anio || f.dm !== f.mes)).map(f => ({ ...f, r:(f.anio - f.da) * 12 + f.mes - f.dm })).sort((a, b) => a.mes - b.mes || b.r - a.r || (a.cuenta < b.cuenta ? -1 : 1));
  const card = el("div","card dem-card"), key = "fuera", ab = V.ab.has(key), hd = el("div","dem-ch"), ht = el("div"); cont.append(card);
  ht.append(el("h3",null,`Facturas contabilizadas en un mes distinto en ${Y}`), el("p","dem-sub", L.length ? `${ent(suma(L.map(x => +x.v)))} € en ${ent(suma(L.map(x => x.n)))} apuntes; ${ent(suma(L.filter(x => x.r > 1).map(x => +x.v)))} € con dos meses de retraso o más.` : "Ninguna.")); hd.append(ht);
  if (L.length) hd.append(boton(ab ? "Ocultar" : "Ver la lista", () => { ab ? V.ab.delete(key) : V.ab.add(key); render(); })); card.append(hd); if (!ab || !L.length) return;
  const t = el("table","tbl ftr-x"), r = el("tr"), tb = el("tbody"); for (const [x, c] of [["Contabilizado en",""],["Corresponde a",""],["Meses de retraso","n"],["Cuenta",""],["Apuntes","n"],["Importe (€)","n"]]) r.append(el("th",c,x)); t.createTHead().append(r); t.append(tb);
  for (const x of L){ const tr = el("tr"); tr.append(el("td",null,`${MESL[x.mes - 1]} ${x.anio}`), el("td",null,`${MESL[x.dm - 1]} ${x.da}`), el("td","n",String(x.r)), el("td",null,`${x.nombre} (${x.cuenta})`), el("td","n",ent(x.n)), el("td","n",ent(x.v))); tb.append(tr); }
  const w = el("div","tblwrap"); w.append(t); card.append(w);
}
