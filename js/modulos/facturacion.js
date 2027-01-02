// APP B10 · Comercial: análisis facturación (líneas de factura de venta de AX, 2025 en adelante)
// Comparativo N / N-1 con el mismo diseño que el Análisis de la demanda, pero con lo facturado.
// Importe = LINEAMOUNTsinDPP del Excel b10_lineas_de_factura_anual: neto con todos los descuentos, incluido el pronto pago (como Rappels y la ficha del cliente).
// Datos: ax.facturas_venta_lineas, los que se suben desde Rappels de clientes. Los cálculos se hacen en la base de datos
// (migración 106); aquí solo se pintan. Agente y Delegado APP: los mismos que en la demanda (los de hoy de cada cliente).
import { ctx, render } from "../app.js";
import { el, toast, exportarVista } from "../util.js";
import { datosA } from "../datos_a.js";
import { graficoComparativo, tablaCierres, rpc } from "./demanda.js";
import { tabTransporte } from "./facturacion_transporte.js";

const MESES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
const FILTROS = [["agente","Agente"],["tipo_cliente","Grupo de cliente"],["pais","País"],["delegado_app","Delegado APP"],["uen","UEN"],
  ["familia","Familia"],["producto","Producto"],["cliente","Cliente"],["provincia","Provincia cliente"]];
const ETIQ_F = Object.fromEntries(FILTROS);
const NINGUNO = "__ninguno__";   // en un desplegable: todo desmarcado
// Grupos del ranking: clave en el resultado de fact_inicio → filtro equivalente
const GRUPOS = [["agente","Agentes","agente","Agente"],["delegado_app","Delegados APP","delegado_app","Delegado APP"],["grupo","Grupos de cliente","tipo_cliente","Grupo de cliente"],
  ["cliente","Clientes","cliente","Cliente"],["uen","UEN","uen","UEN"],["familia","Familias de producto","familia","Familia"],["pais","Países","pais","País"]];
const ESTADOS = [["riesgo","En riesgo","en riesgo","Más de 6 meses sin factura"],["inactivo","Inactivo","inactivos","Más de 12 meses sin factura"],["perdido","Perdido","perdidos","Más de 2 años sin factura"]];
const ETQ = { activo:["Activo","ok"], riesgo:["En riesgo","riesgo"], inactivo:["Inactivo","inactivo"], perdido:["Perdido","perdido"], nuevo:["Nuevo","nuevo"], recuperado:["Recuperado","nuevo"] };
// Clientes nuevos, recuperados y que dejan de facturar: ocultos y sin calcular (Juan, 01/01/2027: ya se ven en el Análisis de la demanda).
// Para activarlos basta con poner true: vuelven las pestañas, su etiqueta en Inicio, la columna «Tipo» y el cálculo en la base de datos.
const CLIENTES_NR = false;
// Tarjetas «En riesgo» e «Inactivo» y columna «Estado» del ranking de clientes: ocultas y sin calcular (mismo motivo). true = activar.
const ESTADO_CLIENTES = false;
const TABS = [["inicio","Análisis de facturación"],["transporte","Costes de transporte"], ...(CLIENTES_NR ? [["nuevos","Clientes nuevos"],["recuperados","Recuperados"],["sin","Dejan de facturar"]] : [])];

const S = { tab:"inicio", per:"acum", desde:"", hasta:"", f:Object.fromEntries(FILTROS.map(([k]) => [k, []])), med:"imp", grp:"agente", abiertas:new Set(), estado:null, verTodo:new Set(), ord:{} };
const C = new Map();   // caché de consultas
const NOMBRES = new Map();
let INFO = null, infoLoading = false;

// ---------- Formatos ----------
const eur = v => { if (v == null || !isFinite(v)) return ""; const n = Math.round(v); return (n < 0 ? "-" : "") + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const eurT = v => (eur(v) || "0") + " €";
const nf = v => eur(v) || "0";
// Unidades: solo con el filtro de producto puesto (sumar unidades de artículos distintos no tiene sentido)
const prodSel = () => S.f.producto.length > 0 && S.f.producto[0] !== NINGUNO;
const UDS = () => S.med === "uds" && prodSel();
const vT = v => UDS() ? nf(v) + " uds" : eurT(v);
const pctf = v => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";
const varf = (a, b) => b ? (a - b) / Math.abs(b) : null;
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const clsV = v => v == null ? "" : v > 0.0005 ? "up" : v < -0.0005 ? "down" : "";
const mas = (v, t) => (v > 0 ? "+" : "") + t;
const varTxt = v => v == null ? "—" : (v > 0.01 ? "↗ " : v < -0.01 ? "↘ " : "— ") + mas(v, pctf(v));
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ") + (e.code ? ` (código ${e.code})` : "") + (/function|schema cache/i.test(e.message || "") ? ". ¿Está ejecutada la migración 106 en Supabase?" : "");
const kpi = (t, v, sub, cl, vcls) => { const d = el("div","kpi dem-kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b", vcls || null, v)); if (sub) d.append(sub); return d; };
const delta = (v, txt) => { const s = el("span","delta"); if (v != null) s.append(el("span", clsV(v), varTxt(v))); if (txt) s.append(document.createTextNode((v != null ? "  " : "") + txt)); return s; };
const nota = txt => el("span","delta", txt);
const boton = (txt, fn, cls = "btn small") => { const b = el("button", cls, txt); b.type = "button"; b.addEventListener("click", fn); return b; };

// ---------- Fechas (aaaa-mm-dd) ----------
const pad = n => String(n).padStart(2, "0");
const diasMes = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const kd = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const menos1 = k => { const y = +k.slice(0,4) - 1, m = +k.slice(5,7); return `${y}-${pad(m)}-${pad(Math.min(+k.slice(8,10), diasMes(y, m)))}`; };
const masDia = k => kd(+k.slice(0,4), +k.slice(5,7), +k.slice(8,10) + 1);

// ---------- Datos ----------
function cached(key, fn){
  if (C.has(key)) return C.get(key);
  const e = { loading:true, data:null, error:null }; C.set(key, e);
  fn().then(d => { e.data = d; }).catch(err => { console.error(err); e.error = err; }).then(() => { e.loading = false; render(); });
  return e;
}
async function cargarInfo(){
  infoLoading = true;
  try { const i = await rpc("fact_info", {}); INFO = { anios:i.map(x => x.anio), desde:i.length ? i[0].desde : null, hasta:i.length ? i[i.length - 1].hasta : null }; }
  catch(e){ console.error(e); toast("No se han podido leer las facturas."); INFO = { anios:[], error:errTxt(e) }; }
  infoLoading = false; render();
}
const params = () => { const p = {}; for (const [k] of FILTROS) if (S.f[k].length) p[k] = S.f[k]; return p; };
const SIN = { agente:"(sin agente)", tipo_cliente:"(sin grupo)", grupo:"(sin grupo)", familia:"(sin familia)", uen:"(sin UEN)", pais:"(sin país)", delegado_app:"(sin delegado APP)" };
const etiqueta = (k, v, nombre) => v === "" || v == null ? SIN[k] || "(sin dato)" : nombre || v;
const optKey = dim => { const p = params(); delete p[dim]; return "opt|" + dim + "|" + JSON.stringify(p); };
function opcionesDim(dim){
  const p = params(); delete p[dim];
  const e = cached(optKey(dim), () => rpc("fact_opciones", { dim, p }));
  if (!e.data) return e.loading ? [{ v:"__", l:"Cargando…", sub:"" }] : [];
  for (const x of e.data) if (x.nombre) NOMBRES.set(dim + "|" + x.clave, x.nombre);
  return e.data.map(x => ({ v:x.clave, l:etiqueta(dim, x.clave, x.nombre), sub:(dim === "cliente" ? x.clave + " · " : "") + nf(+x.importe) + " €" })).sort((a, b) => a.l.localeCompare(b.l, "es", { numeric:true, sensitivity:"base" }));
}

// ---------- Periodo (relativo a la última factura cargada) ----------
function periodos(){
  const U = INFO.hasta, Uy = +U.slice(0,4), Um = +U.slice(5,7), o = [["acum",`Mismo periodo año anterior (01/01–${U.slice(8,10)}/${U.slice(5,7)})`]];
  if (Um > 1) o.push(["cerr",`Meses cerrados (ene–${MESES[mesCerrado() - 1].toLowerCase()} ${Uy})`]);
  o.push(["mes",`Último mes con facturas (${MESES[Um - 1].toLowerCase()} ${Uy})`],["trim","Último trimestre"],["12m","Últimos 12 meses"]);
  for (const a of INFO.anios.filter(a => a < Uy).reverse()) o.push(["a" + a, `Año ${a} completo`]);
  o.push(["pers","Personalizado…"]); return o;
}
// Último mes completo: si hay facturas hasta fin de mes, ese mismo
function mesCerrado(){ const U = INFO.hasta, y = +U.slice(0,4), m = +U.slice(5,7); return +U.slice(8,10) === diasMes(y, m) ? m : m - 1; }
function periodo(){
  const U = INFO.hasta, Uy = +U.slice(0,4), Um = +U.slice(5,7); let d1 = kd(Uy, 1, 1), h1 = U;
  if (S.per === "cerr") h1 = kd(Uy, mesCerrado() + 1, 0);
  else if (S.per === "mes") d1 = kd(Uy, Um, 1);
  else if (S.per === "trim") d1 = kd(Uy, 3 * Math.ceil(Um / 3) - 2, 1);
  else if (S.per === "12m") d1 = masDia(menos1(U));
  else if (/^a\d{4}$/.test(S.per)){ const a = +S.per.slice(1); d1 = kd(a, 1, 1); h1 = kd(a, 12, 31); }
  else if (S.per === "pers"){ d1 = S.desde || d1; h1 = S.hasta || U; }
  if (h1 > U) h1 = U;
  return { d1, h1, d0:menos1(d1), h0:menos1(h1), ok:d1 <= h1, largo:(Date.parse(h1) - Date.parse(d1)) / 864e5 > 365, Y:+h1.slice(0,4), txt:`${fec(d1)} – ${fec(h1)}`, txtP:`${fec(menos1(d1))} – ${fec(menos1(h1))}` };
}

// ================= Pantalla =================
export function renderFacturacion(app){
  document.title = "Comercial: análisis facturación";
  const box = el("div","pad cie inc dem2 fac"); box.style.paddingBottom = "32px"; app.append(box);
  if (!INFO){ if (!infoLoading) cargarInfo(); box.append(el("div","card empty","Cargando datos…")); return; }
  if (INFO.error){ box.append(el("p","err-msg","No se han podido leer las facturas: " + INFO.error)); return; }
  if (!INFO.anios.length){ box.append(el("div","card empty","Todavía no hay facturas cargadas. Se suben en Administración › Actualización de datos, con el Excel b10_lineas_de_factura_anual de un año.")); return; }
  const P = periodo(), cont = el("div","inc-cont"), nav = el("nav","tabs dem-secs");
  if (TABS.length > 1) for (const [k, t] of TABS){ const a = el("a",null,t); a.href = "#facturacion"; if (S.tab === k) a.setAttribute("aria-current","page"); a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; render(); }); nav.append(a); }
  const ex = boton("Exportar a Excel", () => exportarVista(cont, `Facturación ${TABS.find(x => x[0] === S.tab)[1]} ${P.txt.replace(/\//g, "-")}`)); ex.style.marginLeft = "auto";
  if (prodSel()){
    const md = el("div","seg dem-med"); md.style.marginLeft = "auto"; ex.style.marginLeft = "";
    for (const [k, t] of [["imp","Importe (€)"],["uds","Unidades"]]){ const b = boton(t, () => { S.med = k; render(); }, null); b.setAttribute("aria-pressed", String((S.med === "uds") === (k === "uds"))); md.append(b); }
    nav.append(md);
  }
  if (S.tab === "transporte"){
    if (prodSel()) nav.querySelector(".dem-med").remove();
    box.append(nav, cont); tabTransporte(cont, { INFO, cached, params, hastaDe, errTxt, filtros });
    return;
  }
  nav.append(ex, datosA("facturas_venta")); box.append(nav);
  cabecera(box, P); box.append(cont);
  if (!P.ok){ cont.append(el("div","card empty","La fecha «desde» es posterior a la fecha «hasta».")); return; }
  if (P.largo){ cont.append(el("div","card empty","El periodo personalizado puede ser como máximo de un año, para poder compararlo con el mismo periodo del año anterior.")); return; }

  const p = params(), e = cached("ini|" + JSON.stringify([p, P.d1, P.h1]), () => rpc("fact_inicio", { p, d1:P.d1, h1:P.h1, d0:P.d0, h0:P.h0, con_nr:CLIENTES_NR }));
  if (e.error){ cont.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error))); return; }
  if (!e.data){ cont.append(el("div","card empty","Calculando…")); return; }
  const R = e.data; for (const x of R.cli) if (x.nombre) NOMBRES.set("cliente|" + x.clave, x.nombre);
  for (const x of R.dim) if (x.d === "agente" && x.nombre) NOMBRES.set("agente|" + x.clave, x.nombre);
  // Medida elegida en cada fila
  const med = x => ({ ...x, a:+(UDS() ? x.ua : x.a), b:+(UDS() ? x.ub : x.b), ea:+x.a, eb:+x.b });
  const D = Object.fromEntries([...GRUPOS.map(g => g[0]), "producto"].map(g => [g, R.dim.filter(x => x.d === g).map(med)])); D.cliente = R.cli.map(med);
  // Sin el año anterior cargado no hay con qué comparar
  if (P.h0 < INFO.desde) cont.append(el("p","hint",`No hay facturas cargadas del ${P.txtP} (las primeras son del ${fec(INFO.desde)}): la comparación sale vacía.`));
  if (S.tab === "inicio") tabInicio(cont, P, p, R, D); else tabClientes(cont, P, R, D);
  box.append(el("p","hint", `Facturas del ${fec(INFO.desde)} al ${fec(INFO.hasta)}. Importe neto de la línea de factura de AX (LINEAMOUNTsinDPP): con todos los descuentos, incluido el de pronto pago, y sin IVA. Los abonos restan. ` +
    "Es el mismo importe que usan Rappels y la ficha del cliente del CRM. " +
    "Agente: el que tiene asignado hoy cada cliente, para toda su historia; Delegado APP: el de ese agente (Maestro datos › Estructura comercial), igual que en el Análisis de la demanda. UEN «Aseo» incluye lo que en 2025 se llamaba «Muebles». Las bañeras BH-J12-ARN-16 y BH-SP7-ARN-16 de 2025, que el Excel deja en «Otros Ingresos», cuentan en Baño."));
}

const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
function cabecera(box, P){
  const top = el("div","dem-top"), tit = el("div","dem-tit"), fx = el("p"), fl = el("div","dem-fil");
  fx.append(el("b",null,P.txt), document.createTextNode(" frente a "), el("b",null,P.txtP)); tit.append(el("h2",null, S.tab === "inicio" ? "Facturación · B10" : `${TABS.find(x => x[0] === S.tab)[1]} · Facturación`), fx);
  const sp = el("select"); for (const [v, t] of periodos()) sp.append(new Option(t, v)); sp.value = S.per; sp.dataset.k = "fac-per";
  sp.addEventListener("change", () => { S.per = sp.value; if (S.per === "pers" && !S.desde){ S.desde = P.d1; S.hasta = P.h1; } render(); }); fl.append(fld("Periodo", sp));
  if (S.per === "pers") for (const [k, lab] of [["desde","Desde"],["hasta","Hasta"]]){ const i = el("input"); i.type = "date"; i.value = S[k]; i.min = INFO.desde; i.max = INFO.hasta; i.dataset.k = "fac-" + k; i.addEventListener("change", () => { S[k] = i.value; render(); }); fl.append(fld(lab, i)); }
  fl.append(...filtros());
  top.append(tit, fl); box.append(top);
}
function filtros(){
  const L = FILTROS.map(([k, lab]) => desplegable(k, lab));
  if (FILTROS.some(([k]) => S.f[k].length)) L.push(boton("Quitar filtros", () => { for (const [k] of FILTROS) S.f[k] = []; render(); }));
  return L;
}
// Desplegable con «Seleccionar todo», igual que en la demanda. Sin selección = todo marcado.
function desplegable(k, label){
  const id = "fac-" + k, ui = ctx.ui, abierto = ui.dd === id, sel = S.f[k], ning = sel[0] === NINGUNO;
  const opts = abierto ? opcionesDim(k) : [], todos = opts.filter(o => o.v !== "__").map(o => o.v), total = todos.length || ((C.get(optKey(k)) || {}).data || []).length;
  const txt = !sel.length ? "Todos" : ning ? "Ninguno" : sel.length === 1 ? etiqueta(k, sel[0], NOMBRES.get(k + "|" + sel[0])) : total && sel.length > total / 2 ? `Todos menos ${total - sel.length}` : `${sel.length} seleccionados`;
  const w = el("div","dd"), b = el("button","btn ddb" + (sel.length ? " on" : ""), `${label}: ${txt}`); b.type = "button"; b.title = b.textContent; b.setAttribute("aria-expanded", String(abierto));
  b.addEventListener("click", e => { e.stopPropagation(); ui.dd = abierto ? null : id; ui.ddq = ""; render(); }); w.append(b);
  if (!abierto) return w;
  const marcado = v => !ning && (!sel.length || sel.includes(v));
  const fija = n => { S.f[k] = !n.length ? [NINGUNO] : n.length >= todos.length && todos.length ? [] : n; render(); };
  const pn = el("div","ddp"); pn.addEventListener("click", e => e.stopPropagation());
  const q = el("input"); q.type = "search"; q.placeholder = "Buscar"; q.value = ui.ddq || ""; q.dataset.k = "ddq-" + id; q.setAttribute("aria-label","Buscar en " + label); q.addEventListener("input", () => { ui.ddq = q.value; render(); });
  const list = el("div","ddl"), qq = (ui.ddq || "").trim().toLowerCase(), vis = opts.filter(o => !qq || (o.l + " " + (o.sub || "")).toLowerCase().includes(qq)), visV = vis.filter(o => o.v !== "__").map(o => o.v);
  const lt = el("label","dem-ddall"), ct = el("input"); ct.type = "checkbox"; ct.dataset.k = `dd-${id}-__todo`; ct.checked = qq ? visV.length > 0 && visV.every(marcado) : !sel.length;
  ct.addEventListener("change", () => { if (!qq) return fija(ct.checked ? todos : []); const base = new Set(ning || !sel.length ? [] : sel); if (!ct.checked && !sel.length) for (const v of todos) base.add(v); for (const v of visV) ct.checked ? base.add(v) : base.delete(v); fija([...base]); });
  lt.append(ct, el("span",null, qq ? `Seleccionar los ${visV.length} resultados` : "Seleccionar todo")); list.append(lt);
  for (const o of vis){
    const lb = el("label"), cb = el("input"); cb.type = "checkbox"; cb.checked = o.v !== "__" && marcado(o.v); cb.dataset.k = `dd-${id}-${o.v}`; cb.disabled = o.v === "__";
    cb.addEventListener("change", () => { const base = ning ? [] : sel.length ? [...sel] : [...todos]; fija(cb.checked ? [...base, o.v] : base.filter(x => x !== o.v)); });
    const s = el("span",null,o.l); if (o.sub) s.append(el("small",null,o.sub)); lb.append(cb, s); list.append(lb);
  }
  if (!vis.length) list.append(el("p","secsub","Sin resultados"));
  const ft = el("div","ddf"); ft.append(boton("Aceptar", () => { ui.dd = null; render(); }, "btn small primary")); pn.append(q, list, ft); w.append(pn); return w;
}

// ================= Inicio =================
function tabInicio(cont, P, p, R, D){
  const A = R.kpi["1"] || {}, B = R.kpi["0"] || {}, K = R.clientes, u = UDS(), vA = +((u ? A.unidades : A.importe) || 0), vB = +((u ? B.unidades : B.importe) || 0), dif = vA - vB;
  const tA = A.facturas ? vA / A.facturas : null, tB = B.facturas ? vB / B.facturas : null, abA = Math.abs(+A.abonos || 0), abB = Math.abs(+B.abonos || 0);
  const bruto = (+A.importe || 0) + abA, brutoB = (+B.importe || 0) + abB;
  const k = el("div","dem-kpis"); if (!CLIENTES_NR) k.style.gridTemplateColumns = "repeat(5,minmax(0,1fr))"; cont.append(k);
  const ir = (c, t) => { c.classList.add("dem-kgo"); c.tabIndex = 0; c.setAttribute("role","button"); c.title = "Ver los clientes"; const go = () => { S.tab = t; render(); }; c.addEventListener("click", go); c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); go(); } }); return c; };
  k.append(kpi(u ? "Unidades facturadas" : "Facturación", vT(vA), delta(varf(vA, vB), `vs ${vT(vB)}`), "dem-k1"),
    kpi("Diferencia", mas(dif, vT(dif)), nota("frente al mismo periodo año anterior"), null, dif > 0 ? "up" : dif < 0 ? "down" : ""),
    kpi(u ? "Unidades por factura" : "Media por factura", tA == null ? "—" : u ? tA.toLocaleString("es-ES",{ maximumFractionDigits:1 }) + " uds" : eurT(tA), delta(varf(tA, tB), `${nf(A.facturas)} facturas y abonos`)),
    kpi("Abonos", abA ? eurT(-abA) : "0 €", nota(`${bruto ? pctf(abA / bruto) : "—"} de lo facturado · año ant. ${brutoB ? pctf(abB / brutoB) : "—"}`)),
    kpi("Clientes con factura", nf(K.a), delta(varf(K.a, K.b), `vs ${nf(K.b)}`)));
  if (CLIENTES_NR) k.append(R.historia.a ? ir(kpi("Nuevos + recup.", `${nf(K.nuevos)} + ${nf(K.recuperados)}`, nota(R.historia.b ? `año anterior ${nf(K.nuevos0)} + ${nf(K.recuperados0)}` : "año anterior sin historia suficiente")), "nuevos")
      : kpi("Nuevos + recup.", "—", nota(`sin historia suficiente (facturas desde ${fec(INFO.desde)})`)));
  const est = ESTADO_CLIENTES ? estados(cont, p) : new Map();
  const g = el("div","dem-g2"); cont.append(g); evolucion(g, p, P, false); evolucion(g, p, P, true);
  ranking(cont, D, P, est);
  tablaClientes(cont, "cf", "Clientes con factura en el periodo", D.cliente.filter(x => x.a > 0.005), COL_TODOS, "");
}

function estados(cont, p){
  const e = cached("est|" + JSON.stringify(p), () => rpc("fact_estado_clientes", { p, ref:INFO.hasta })), L = e.data || [], k = el("div","dem-est"); cont.append(k);
  if (e.error) cont.append(el("p","err-msg","No se ha podido calcular el estado de los clientes: " + errTxt(e.error)));
  // «Perdido» necesita más de dos años de facturas
  const ver = ESTADOS.filter(([id]) => id !== "perdido" || Date.parse(INFO.hasta) - Date.parse(INFO.desde) > 731 * 864e5); k.style.gridTemplateColumns = `repeat(${ver.length},minmax(0,1fr))`;
  for (const [id, t, , d] of ver){
    const arr = L.filter(x => x.estado === id), c = el("div","card dem-e" + (S.estado === id ? " sel" : "")), iz = el("div"), h = el("div"), de = el("div","dem-en"); c.tabIndex = 0; c.setAttribute("role","button"); c.title = S.estado === id ? "Ocultar la lista" : "Ver los clientes";
    h.append(el("span","dem-badge " + ETQ[id][1], t), el("small",null,` a ${fec(INFO.hasta)}`)); iz.append(h, el("p",null,d));
    de.append(el("b",null, e.loading ? "…" : nf(arr.length)), el("small",null, e.loading ? "" : `${nf(arr.reduce((s, x) => s + +x.importe_12m, 0))} €/año`)); c.append(iz, de);
    const go = () => { S.estado = S.estado === id ? null : id; render(); }; c.addEventListener("click", go); c.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " "){ ev.preventDefault(); go(); } }); k.append(c);
  }
  if (S.estado && e.data) tablaClientes(cont, "est", `Clientes ${ESTADOS.find(x => x[0] === S.estado)[2]}`, L.filter(x => x.estado === S.estado).map(x => ({ clave:x.cliente_id, nombre:x.cliente_nombre, agente:x.agente, delegado:x.delegado, ultima:x.ultimo, dias:x.dias, imp12:+x.importe_12m })),
    [["ultima","Última factura","f"],["dias","Días sin factura","n"],["imp12","€/año","e"]], "€/año: lo facturado en los 12 meses anteriores a su última factura", "imp12");
  return new Map(L.map(x => [x.cliente_id, x.estado]));
}

// ---------- Evolución mensual y acumulada ----------
function serie(rows, Y, u){
  const U = INFO.hasta, act = Y === +U.slice(0,4), H = act ? +U.slice(5,7) : 12, a = Array(13).fill(0), b = Array(13).fill(0);
  for (const r of rows || []) (+r.anio === Y ? a : b)[+r.mes] = +(u ? r.unidades : r.importe);
  return { a, b, H, parcial:act && +U.slice(8,10) < diasMes(Y, H) };
}
const hastaDe = Y => Y === +INFO.hasta.slice(0,4) && INFO.hasta.slice(5) !== "12-31" ? INFO.hasta.slice(5) : "";
function evolucion(box, p, P, acum){
  const Y = P.Y, Yp = Y - 1, card = el("div","card dem-card dem-evo"); box.append(card);
  card.append(el("h3",null, acum ? "Evolución acumulada" : "Evolución mensual"), el("p","dem-sub",`${acum ? "Acumulado desde enero · " : ""}${Y} en azul · ${Yp} en gris`));
  const e = cached("serie|" + JSON.stringify([p, Y]), () => rpc("fact_serie", { p, anios:[Y, Yp], hasta:hastaDe(Y) }));
  if (e.error){ card.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error))); return; }
  if (!e.data){ card.append(el("div","empty","Calculando…")); return; }
  const s = serie(e.data, Y, UDS()); if (acum) for (let m = 2; m <= 12; m++){ s.a[m] += s.a[m - 1]; s.b[m] += s.b[m - 1]; }
  const meses = Array.from({ length:s.H }, (_, i) => i + 1), max = Math.max(1, ...meses.map(m => Math.max(s.a[m], s.b[m]))), t = el("table","tbl dem-tbl dem-evot"), hr = el("tr"), lg = el("th","dem-ley"), tb = el("tbody");
  lg.append(el("span","dem-l1",String(Y)), el("span","dem-l0",String(Yp))); hr.append(el("th",null,"Mes"), lg, el("th","n dem-cur",String(Y)), el("th","n",String(Yp)), el("th","n","Var.")); t.createTHead().append(hr); t.append(tb);
  const vv = v => el("td","n " + clsV(v), v == null ? "—" : mas(v, pctf(v)));
  for (const m of meses){
    const pc = s.parcial && m === s.H, tr = el("tr"), bc = el("td","dem-bars"), b0 = el("i","b0"), b1 = el("i","b1" + (pc ? " parc" : ""));
    b0.style.width = Math.max(0, s.b[m] / max * 100) + "%"; b1.style.width = Math.max(0, s.a[m] / max * 100) + "%"; bc.append(b0, b1);
    tr.append(el("td","dem-mes", MESES[m - 1] + (pc ? "*" : "")), bc, el("td","n dem-cur", vT(s.a[m])), el("td","n dem-ant", vT(s.b[m])), vv(varf(s.a[m], s.b[m]))); tb.append(tr);
  }
  const sum = v => acum ? v[s.H] : meses.reduce((x, m) => x + v[m], 0), tr = el("tr","dem-tot"); tr.append(el("td",null,"Total"), el("td"), el("td","n dem-cur", vT(sum(s.a))), el("td","n dem-ant", vT(sum(s.b))), vv(varf(sum(s.a), sum(s.b)))); tb.append(tr);
  const w = el("div","dem-evow"); w.append(t); card.append(w);
  if (s.parcial) card.append(el("p","dem-sub","* Mes en curso: comparado con el mismo tramo de días del año anterior."));
  if (!acum && !["acum","cerr","a" + Y].includes(S.per)) card.append(el("p","dem-sub",`Año ${Y} completo por meses (no depende del periodo elegido; sí de los filtros).`));
}

// ---------- Ranking ----------
function ranking(box, D, P, est){
  const [g, tit, fk, col] = GRUPOS.find(x => x[0] === S.grp), L = D[g].filter(x => Math.abs(x.a) > 0.005 || Math.abs(x.b) > 0.005).sort((x, y) => y.a - x.a || y.b - x.b);
  const card = el("div","card dem-card dem-rank"); box.append(card);
  const hd = el("div","dem-ch"), ht = el("div"), sg = el("div","seg dem-seg"), medida = UDS() ? "Unidades" : "Facturación";
  ht.append(el("h3",null,"Ranking"), el("p","dem-sub", (g === "cliente" ? `Los 15 clientes con más ${medida.toLowerCase()} en el periodo` : `${medida} por ${col.toLowerCase().replace("app","APP")} · ${L.length} registros`) + " · % s/ total: peso sobre el total del ranking"));
  for (const [k, t] of GRUPOS){ const b = boton(t, () => { S.grp = k; render(); }, null); b.setAttribute("aria-pressed", String(k === S.grp)); sg.append(b); }
  const max = g === "cliente" ? 15 : 10, id = "rk|" + g, todo = g !== "cliente" && S.verTodo.has(id), vis = todo ? L : L.slice(0, max), tope = Math.max(1, ...vis.map(x => Math.max(x.a, x.b))), TA = L.reduce((s, x) => s + x.a, 0), TB = L.reduce((s, x) => s + x.b, 0);
  const t = el("table","tbl dem-tbl dem-rk"), hr = el("tr"), tb = el("tbody"); hr.append(el("th",null, g === "familia" ? "Familia / producto" : col)); const conEstado = g === "cliente" && (ESTADO_CLIENTES || CLIENTES_NR); if (conEstado) hr.append(el("th",null,"Estado"));
  hr.append(el("th","dem-barh")); for (const h of [medida,"Año ant.", UDS() ? "Dif." : "Dif. €","Var. %","% s/ total","% año ant."]) hr.append(el("th","n",h)); t.createTHead().append(hr); t.append(tb);
  const fila = (x, lab, cls, go, izq) => {
    const d = x.a - x.b, v = varf(x.a, x.b), tr = el("tr","dem-fila" + cls), tdn = el("td","dem-nom"); tr.title = "Ver su evolución mensual"; if (izq) tdn.append(izq); tdn.append(document.createTextNode(lab)); tr.append(tdn);
    if (conEstado){ const s = x.tipo || est.get(x.clave), td = el("td"); if (ETQ[s]) td.append(el("span","dem-badge " + ETQ[s][1], ETQ[s][0])); tr.append(td); }
    const bc = el("td","dem-bar"), tk = el("span","trk"), f = el("i"); f.style.width = Math.max(0, x.a / tope * 100) + "%"; tk.append(f); if (x.b > 0){ const mk = el("b"); mk.style.left = Math.min(100, x.b / tope * 100) + "%"; mk.title = "Año anterior"; tk.append(mk); } bc.append(tk);
    tr.append(bc, el("td","n dem-cur", vT(x.a)), el("td","n dem-ant", vT(x.b)), el("td","n " + clsV(d), mas(d, vT(d))), el("td","n " + clsV(v), varTxt(v)), el("td","n dem-cur", TA ? pctf(x.a / TA) : "—"), el("td","n dem-ant", TB ? pctf(x.b / TB) : "—"));
    tr.addEventListener("click", go); tb.append(tr);
  };
  const nom = x => etiqueta(g, x.clave, x.nombre) + (g === "cliente" ? ` (${x.clave})` : "");
  for (const x of vis){
    let bt = null; if (g === "familia"){ const ab = S.abiertas.has(x.clave); bt = boton(ab ? "▾" : "▸", ev => { ev.stopPropagation(); ab ? S.abiertas.delete(x.clave) : S.abiertas.add(x.clave); render(); }, "pto-tog"); bt.title = ab ? "Ocultar los productos" : "Ver los productos"; }
    fila(x, nom(x), "", () => detalle(fk, x.clave, nom(x)), bt);
    if (g === "familia" && S.abiertas.has(x.clave)) for (const y of D.producto.filter(y => y.padre === x.clave && (Math.abs(y.a) > 0.005 || Math.abs(y.b) > 0.005)).sort((m, n) => n.a - m.a || n.b - m.b)){ const ly = etiqueta("producto", y.clave); fila(y, ly, " dem-prod", () => detalle("producto", y.clave, `${ly} (${nom(x)})`, { familia:[x.clave] })); }
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); hd.append(ht, sg, boton("Exportar a Excel", () => exportarVista(w, `Facturación ${col} ${P.txt.replace(/\//g, "-")}`))); card.append(hd, w);
  if (!L.length) card.append(el("p","hint","Sin facturas en el periodo."));
  if (g !== "cliente" && L.length > max) card.append(boton(todo ? "Ver menos" : `Ver más (${L.length - max} restantes)`, () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }, "btn small dem-vermas"));
  if (g === "cliente" && TA > 0){ const sh = n => pctf(L.slice(0, n).reduce((s, x) => s + Math.max(0, x.a), 0) / TA); card.append(el("p","dem-sub",`Concentración: los 10 primeros clientes suman el ${sh(10)}, los 20 primeros el ${sh(20)} y los 50 primeros el ${sh(50)}.`)); }
  const g2 = el("div","dem-g2 dem-g2b dem-g2eq"); box.append(g2);
  for (const sg2 of [1, -1]){
    const c = el("div","card dem-card"), M = L.map(x => ({ ...x, d:x.a - x.b })).filter(x => sg2 * x.d > 0.5).sort((x, y) => sg2 * (y.d - x.d)).slice(0, 12); g2.append(c); c.append(el("h3",null,`${tit} que más ${sg2 > 0 ? "crecen" : "caen"}`));
    for (const x of M){ const r = boton("", () => detalle(fk, x.clave, nom(x)), "dem-mov"), iz = el("span"); r.title = "Ver su evolución mensual"; iz.append(el("span","dem-movn",nom(x)), el("small",null,`${vT(x.b)} → ${vT(x.a)}`)); r.append(iz, el("b", x.d > 0 ? "up" : "down", mas(x.d, vT(x.d)))); c.append(r); }
    if (!M.length) c.append(el("p","dem-sub", sg2 > 0 ? "Ninguno crece." : "Ninguno cae."));
  }
}

// ================= Pestañas de clientes y tablas de clientes =================
const COL_TODOS = [...(CLIENTES_NR ? [["tipo","Tipo","t"]] : []),["a","Facturación","v"],["b","Año ant.","v"],["dif","Dif.","d"],["v","Var. %","p"],["pt","% s/ total","q"],["pa","% acumulado","q"]];
function tabClientes(cont, P, R, D){
  const sin = S.tab === "sin", tipo = S.tab === "nuevos" ? "nuevo" : "recuperado";
  if (!sin && !R.historia.a){ cont.append(el("div","card empty",`Para saber qué clientes son nuevos o recuperados hace falta un año de facturas antes del periodo, y las primeras son del ${fec(INFO.desde)}.`)); return; }
  const L = sin ? D.cliente.filter(x => x.b > 0.005 && x.a <= 0.005) : D.cliente.filter(x => x.tipo === tipo), v = sin ? "b" : "a", tot = L.reduce((s, x) => s + x[v], 0), TT = D.cliente.reduce((s, x) => s + x[v], 0);
  const k = el("div","dem-kpis dem-kpis4"); cont.append(k);
  k.append(kpi(TABS.find(x => x[0] === S.tab)[1], nf(L.length), nota(sin ? "facturaron el año anterior y nada en el periodo" : tipo === "nuevo" ? "primera compra de su historia" : "vuelven tras más de un año sin factura"), "dem-k1"),
    kpi(sin ? "Facturaron el año anterior" : "Facturación del periodo", vT(tot), nota(TT ? `${pctf(tot / TT)} del total${sin ? " del año anterior" : ""}` : ""), null, sin && tot > 0 ? "down" : ""), kpi("Media por cliente", L.length ? vT(tot / L.length) : "—", nota("importe / clientes")));
  const ult = L.map(x => ({ ...x, ultima:x.ultima }));
  tablaClientes(cont, S.tab, sin ? "Clientes que dejan de facturar" : `Clientes ${tipo === "nuevo" ? "nuevos" : "recuperados"}`, ult, sin ? [["pais","País","t"],["ultima","Última factura","f"],["b","Facturado año ant.","v"]]
    : tipo === "nuevo" ? [["pais","País","t"],["primera","Primera factura","f"],["facturas","Facturas","n"],["a","Facturación","v"]] : [["pais","País","t"],["ult_ant","Última compra anterior","f"],["primera","Primera factura","f"],["facturas","Facturas","n"],["a","Facturación","v"]], "", v);
  cont.append(el("p","hint", sin ? "Clientes con facturación en el mismo periodo del año anterior y sin facturación (o solo con abonos) en el periodo elegido. Con un periodo corto salen también los que compran de forma esporádica: el año completo da la mejor lectura."
    : tipo === "nuevo" ? "Cliente nuevo: factura en el periodo, no tenía facturas en los 365 días anteriores y tampoco había comprado antes (según las facturas y los pedidos cargados, desde 2023)." : "Cliente recuperado: factura en el periodo tras más de 365 días sin facturas, y ya había comprado antes (según las facturas y los pedidos cargados, desde 2023)."));
}
// Tabla de clientes ordenable: cliente, agente, delegado, grupo y las columnas pedidas
function tablaClientes(cont, id, titulo, L0, cols, sub, ordK = "a"){
  const tot = L0.reduce((s, x) => s + (x.a || 0), 0); let ac = 0;
  const F = L0.slice().sort((x, y) => (y[ordK] || 0) - (x[ordK] || 0)).map(x => { ac += x.a || 0; return { ...x, lab:`${x.nombre || x.clave} (${x.clave})`, agente:x.agente || "(sin agente)", dif:x.a - x.b, v:varf(x.a, x.b), pt:tot ? x.a / tot : null, pa:tot ? ac / tot : null, tipo:x.tipo ? ETQ[x.tipo][0] : "" }; });
  const o = S.ord[id] || { k:ordK, dir:-1 }, conGrupo = id !== "cf" && F.some(x => x.grupo), C0 = [["lab","Cliente","t"],["agente","Agente","t"],["delegado","Delegado APP","t"], ...(conGrupo ? [["grupo","Grupo","t"]] : []), ...cols];
  F.sort((x, y) => { const u = x[o.k], w = y[o.k]; return o.dir * (typeof u === "string" || typeof w === "string" ? String(u || "").localeCompare(String(w || ""), "es") : (u ?? -Infinity) - (w ?? -Infinity)); });
  const card = el("div","card dem-card dem-rank"), hd = el("div","dem-ch"), ht = el("div"), t = el("table","tbl dem-tbl"), hr = el("tr"), tb = el("tbody"), w = el("div","tblwrap dem-rkw"); cont.append(card); card.append(hd);
  const todo = S.verTodo.has(id), vis = todo ? F : F.slice(0, 25);
  ht.append(el("h3",null,titulo), el("p","dem-sub",`${nf(F.length)} clientes${tot ? " · " + vT(tot) : ""}${sub ? " · " + sub : ""} · pulsa uno para ver su evolución; pulsa una cabecera para ordenar`)); hd.append(ht, boton("Exportar a Excel", () => exportarVista(w, titulo)));
  if (!F.length){ card.append(el("p","hint","Ningún cliente con estos filtros.")); return; }
  for (const [k, h, c] of C0){ const n = c !== "t", th = el("th",(n ? "n " : "") + "dem-ord" + (o.k === k ? " on" : ""), h + (o.k === k ? (o.dir > 0 ? " ▲" : " ▼") : "")); th.title = "Ordenar"; th.addEventListener("click", () => { S.ord[id] = o.k === k ? { k, dir:-o.dir } : { k, dir:n ? -1 : 1 }; render(); }); hr.append(th); }
  t.createTHead().append(hr); t.append(tb); w.append(t); card.append(w);
  const celda = (x, k, c) => { const v = x[k]; return c === "t" ? el("td", k === "lab" ? "dem-nom" : null, v || "") : c === "f" ? el("td","n",fec(v)) : c === "n" ? el("td","n",nf(v)) : c === "e" ? el("td","n dem-cur",eurT(v)) : c === "v" ? el("td","n " + (k === "a" ? "dem-cur" : "dem-ant"), vT(v))
    : c === "d" ? el("td","n " + clsV(v), mas(v, vT(v))) : c === "p" ? el("td","n " + clsV(v), v == null ? "—" : mas(v, pctf(v))) : el("td","n",pctf(v)); };
  for (const x of vis){ const tr = el("tr","dem-fila"); tr.title = "Ver su evolución mensual"; for (const [k, , c] of C0) tr.append(celda(x, k, c)); for (const i of [0, 1]){ tr.cells[i].style.whiteSpace = "normal"; } tr.cells[0].style.maxWidth = "280px"; tr.addEventListener("click", () => detalle("cliente", x.clave, x.lab)); tb.append(tr); }
  if (F.length > 25) card.append(boton(todo ? "Ver menos" : `Ver todos (${nf(F.length - 25)} más)`, () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }, "btn small dem-vermas"));
  if (F.length > 25 && !todo) card.append(el("p","dem-sub","«Exportar a Excel» exporta las filas visibles: pulsa antes «Ver todos» para exportarlos todos."));
}

// ---------- Detalle: evolución mensual de una fila (el mismo de la demanda, con el diseño de Cierres) ----------
async function detalle(fk, clave, lab, extra){
  const conUds = fk === "producto" || prodSel(); let u = conUds && S.med === "uds";
  const Y = periodo().Y, Yp = Y - 1, tipo = ETIQ_F[fk], h5 = hastaDe(Y), otros = Object.keys(params()).some(k => k !== fk);
  document.getElementById("dlgFacDet")?.remove();
  const dlg = el("dialog","cie-dlg dem-dlg fac"), h = el("div","cie-dlgh"), sub = el("p","sub"), bar = el("div","cie-dlgbar"), cuerpo = el("div"); dlg.id = "dlgFacDet"; dlg.style.maxWidth = "1400px"; document.body.append(dlg);
  h.append(el("h2",null,`${tipo}: ${lab}`), boton("Cerrar", () => dlg.close())); cuerpo.append(el("div","card empty","Calculando…")); dlg.append(h, sub, bar, cuerpo); dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
  const puesto = S.f[fk].length === 1 && S.f[fk][0] === clave;
  bar.append(boton(puesto ? "Quitar el filtro del cuadro" : "Filtrar el cuadro por " + tipo.toLowerCase().replace("app","APP").replace("uen","UEN"), () => { S.f[fk] = puesto ? [] : [clave]; dlg.close(); render(); }),
    boton("Exportar a Excel", () => exportarVista(cuerpo, `Facturación ${tipo} ${lab} ${Y} frente a ${Yp}`)));
  let rows, pinta = () => {};
  if (conUds){ const md = el("div","seg dem-med"); for (const [k, t] of [[false,"Importe (€)"],[true,"Unidades"]]){ const b = boton(t, () => { u = k; for (const x of md.children) x.setAttribute("aria-pressed", String(x === b)); pinta(); }, null); b.setAttribute("aria-pressed", String(u === k)); md.append(b); } bar.prepend(md); }
  sub.textContent = `Facturación de ${Y} frente a ${Yp}${h5 ? ` (hasta el ${fec(INFO.hasta).slice(0,5)})` : ""}${otros ? " · con los filtros del cuadro" : ""}`;
  try { rows = await rpc("fact_serie", { p:{ ...params(), ...(extra || {}), [fk]:[clave] }, anios:[Y, Yp], hasta:h5 }); }
  catch(e){ cuerpo.textContent = ""; cuerpo.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e))); return; }
  pinta = () => { const s = serie(rows, Y, u), o = { uds:u, lab:"Facturación (€)" }; cuerpo.textContent = "";
    cuerpo.append(graficoComparativo(s.a, s.b, Y, Yp, s.H, s.parcial, o), tablaCierres(s.a, s.b, Y, Yp, s.H, s.parcial, false, o), el("h3","cie-h3",`Acumulado desde enero: ${Y} frente a ${Yp}`), tablaCierres(s.a, s.b, Y, Yp, s.H, s.parcial, true, o));
    if (s.parcial) cuerpo.append(el("p","hint",`* Mes en curso: comparado con el mismo tramo de días de ${Yp}.`)); };
  pinta();
}
