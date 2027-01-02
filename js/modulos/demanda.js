// APP B10 · Comercial: análisis de la demanda (diario de pedidos de venta de AX, 2023 en adelante)
// Módulo rehecho el 13/12/2026 copiando el dashboard comercial de AKSIS. Pestaña «Inicio»: cabecera compacta con
// periodo y filtros, KPIs frente al mismo periodo del año anterior, estado de la cartera de clientes, evolución
// mensual con barras, panel «Para revisar» y ranking por agentes, grupos de cliente, clientes, UEN y familias.
// Al pulsar una fila del ranking se abre su evolución mensual con el diseño de Cierres (mensual y acumulado).
// Los cálculos se hacen en la base de datos (migraciones 62-64); aquí solo se pintan.
// Filtro «Zona comercial» (migraciones 65 y 66): zona del maestro Comercial › Maestro datos según la provincia o el CP de entrega.
// La carga del Excel Diario_Demanda_Cartera (pedidos y cartera pendiente) es la misma de siempre.
import { sb, ctx, render, nivel } from "../app.js";
import { el, toast, exportarVista, dLong, parseKey, fmtM } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";

const MOD = "demanda";
const puedeEd = () => nivel(MOD) === "editar";
const MESES_L = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const MESES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
// Filtros: clave = la de comercial._where (agente = SALESGROUP, grupo de cliente = SHOPGROUPID)
// Agente y delegado son los que tiene asignados HOY el cliente (no los de cada pedido): así la historia de un cliente
// que cambia de agente cuenta entera para su agente actual y la evolución es comparable.
const FILTROS = [["grupo","Agente"],["tipo_cliente","Grupo de cliente"],["pais","País"],
  ["delegado_app","Delegado APP"],["zona_comercial","Zona comercial"],["uen","UEN"],["familia","Familia"],["producto","Producto"],["cliente","Cliente"],
  ["provincia","Provincia de envío"],["provincia_cliente","Provincia cliente"]];   // sin «Delegado» de AX (18/12): se usa el Delegado APP
const ETIQ_F = Object.fromEntries(FILTROS);
const NINGUNO = "__ninguno__";   // en un desplegable: todo desmarcado
const PRINCIPALES = 9;   // los nueve primeros filtros van en la cabecera; las provincias, en «Más filtros»
// Grupos del ranking: clave en el resultado de demanda_inicio → filtro equivalente
const GRUPOS = [["agente","Agentes","grupo","Agente"],["delegado_app","Delegados APP","delegado_app","Delegado APP"],["grupo","Grupos de cliente","tipo_cliente","Grupo de cliente"],["cliente","Clientes","cliente","Cliente"],
  ["uen","UEN","uen","UEN"],["familia","Familias de producto","familia","Familia"],["pais","Países","pais","País"]];
const ESTADOS = [["riesgo","En riesgo","Más de 6 meses sin comprar"],
  ["inactivo","Inactivo","Más de 12 meses sin comprar"],
  ["perdido","Perdido","Más de 2 años sin comprar"]];
const ETQ = { activo:["Activo","ok"], riesgo:["En riesgo","riesgo"], inactivo:["Inactivo","inactivo"], perdido:["Perdido","perdido"], nuevo:["Nuevo","nuevo"], recuperado:["Recuperado","nuevo"] };
const PORTES = /\bportes?\b/i;   // familias de portes: fuera del ranking de familias (si existen en los datos)

const S = { sec:"n1", tab:"inicio", per:"acum", desde:"", hasta:"", f:Object.fromEntries(FILTROS.map(([k]) => [k, []])),
  med:"imp", cfecha:"entrega", csel:null, cabiertos:new Set(), mas:false, grp:"agente", abiertas:new Set(), estado:null, verTodo:new Set(), msg:null };
const C = new Map();   // caché de consultas
let INFO = null, infoLoading = false;

// ---------- Formatos ----------
const eur = v => { if (v == null || !isFinite(v)) return ""; const n = Math.round(v); return (n < 0 ? "-" : "") + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const eurT = v => (eur(v) || "0") + " €";
const nf = v => v == null || !isFinite(v) ? "" : eur(v);
// Valor en la medida elegida: importe (€) o unidades (QTYORDERED)
// Las unidades solo tienen sentido analizando productos: el selector aparece con el filtro de producto puesto
// (y en el detalle de un producto); sin él, todo va en importe.
const prodSel = () => S.f.producto.length > 0 && !(S.f.producto.length === 1 && S.f.producto[0] === NINGUNO);
let DLG_UDS = null;   // medida del detalle abierto (null = la del cuadro)
const UDS = () => DLG_UDS != null ? DLG_UDS : S.med === "uds" && prodSel();
const vT = v => UDS() ? (nf(v) || "0") + " uds" : eurT(v);
const valSerie = r => UDS() ? +(r.unidades || 0) : +r.importe;
const pctf = v => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";
const varf = (a, b) => b ? (a - b) / Math.abs(b) : null;
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const flecha = v => v == null ? "" : v > 0.01 ? "↗ " : v < -0.01 ? "↘ " : "— ";
const clsV = v => v == null ? "" : v > 0.0005 ? "up" : v < -0.0005 ? "down" : "";
const varTxt = v => v == null ? "—" : flecha(v) + (v > 0 ? "+" : "") + pctf(v);
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ") + (e.code ? ` (código ${e.code})` : "");
const kpi = (t, v, sub, cl, vcls) => { const d = el("div","kpi dem-kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t)); const b = el("b", vcls || null, v); d.append(b); if (sub) d.append(sub); return d; };
const delta = (v, txt) => { const s = el("span","delta"); if (v != null){ s.append(el("span", clsV(v), varTxt(v))); } if (txt) s.append(document.createTextNode((v != null ? "  " : "") + txt)); return s; };
const nota = txt => el("span","delta", txt);

// ---------- Fechas (aaaa-mm-dd) ----------
const pad = n => String(n).padStart(2, "0");
const diasMes = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const kd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const menos1 = k => { const y = +k.slice(0,4) - 1, m = +k.slice(5,7); return kd(y, m, Math.min(+k.slice(8,10), diasMes(y, m))); };
const masDia = k => kd(+k.slice(0,4), +k.slice(5,7), +k.slice(8,10) + 1);

// ---------- Datos ----------
// Supabase devuelve como máximo 1.000 filas por llamada: las funciones que pueden pasar de ahí (una fila por cliente o por línea)
// se piden por páginas, siempre con un orden fijo para no repetir ni saltar filas. También la usa Análisis facturación.
const PAGINADAS = { demanda_opciones_f:["clave"], demanda_estado_clientes:["cliente_id"], demanda_clientes_nr:["cliente_id"], demanda_perdidos_anios:["cliente_id"],
  cartera_lineas:["pedido","linea","articulo_id","fecha_pedido","importe_pendiente"], fact_opciones:["clave"], fact_estado_clientes:["cliente_id"] };
export async function rpc(fn, args){
  const orden = PAGINADAS[fn], out = [];
  for (let i = 0; ; i += 1000){
    let q = sb.schema("comercial").rpc(fn, args);
    if (orden){ for (const c of orden) q = q.order(c); q = q.range(i, i + 999); }
    const { data, error } = await q; if (error) throw error;
    if (!orden) return data;
    out.push(...data); if (data.length < 1000) return out;
  }
}
function cached(key, fn){
  if (C.has(key)) return C.get(key);
  const e = { loading:true, data:null, error:null }; C.set(key, e);
  fn().then(d => { e.data = d; e.loading = false; render(); }).catch(err => { console.error(err); e.error = err; e.loading = false; render(); });
  return e;
}
function limpiarCache(){ C.clear(); INFO = null; }
async function cargarInfo(){
  infoLoading = true;
  try{
    const [i, c, ad, cg] = await Promise.all([
      rpc("demanda_info", {}),
      sb.schema("core").from("cargas").select("tipo,fichero,periodo,cargado_en,fecha_datos").in("tipo",["pedidos_venta","cartera"]).order("cargado_en",{ ascending:false }).limit(20),
      sb.schema("comercial").from("agentes_delegado").select("agente,delegado"),
      sb.schema("comercial").from("clientes_grupos").select("cliente_id,principal"),
    ]);
    INFO = { anios:i.map(x => x.anio), cargas:c.data || [] };
    CTAS = new Map(); for (const x of (cg && !cg.error ? cg.data || [] : [])) if (x.principal) CTAS.set(x.principal, (CTAS.get(x.principal) || 0) + 1);
    DAPP = new Map((ad && !ad.error ? ad.data || [] : []).map(x => [x.agente, x.delegado]));
    INFO.hasta = i.length ? i[i.length - 1].hasta : null; INFO.desde = i.length ? i[0].desde : null;
  } catch(e){ console.error(e); toast("No se han podido leer los datos de la demanda."); INFO = { anios:[], cargas:[], error:errTxt(e) }; }
  infoLoading = false; render();
}
// Filtros activos en el formato de comercial._where
const params = () => { const p = {}; for (const [k] of FILTROS) if (S.f[k].length) p[k] = S.f[k]; return p; };
// Clave de caché de un desplegable: depende de los demás filtros (cascada)
const optKey = dim => { const p = params(); delete p[dim]; return "opt|" + dim + "|" + JSON.stringify(p); };
function opcionesDim(dim){
  const p = params(); delete p[dim];
  // Zona comercial: sale del maestro de zonas (Comercial › Maestro datos), con su propia función
  const e = cached(optKey(dim), () => dim === "zona_comercial" ? rpc("demanda_opciones_zona", { p }) : dim === "delegado_app" ? rpc("demanda_opciones_delegado_app", { p }) : rpc("demanda_opciones_f", { dim, p }));
  if (!e.data) return e.loading ? [{ v:"__", l:"Cargando…", sub:"" }] : [];
  // En orden alfabético (antes iban por importe), para encontrar cada valor sin buscar
  return e.data.filter(x => x.clave != null).map(x => ({ v:x.clave, l:x.nombre || x.clave || etiqueta(dim, x.clave), sub:(dim === "cliente" || dim === "grupo" ? x.clave + " · " : "") + nf(+x.importe) + " €" }))
    .sort((a, b) => a.l.localeCompare(b.l, "es", { numeric:true, sensitivity:"base" }));
}
const etiqueta = (k, v, nombre) => {
  if (v === "" || v == null) return k === "grupo" || k === "agente" ? "(sin agente)" : k === "tipo_cliente" ? "(sin grupo)" : k === "familia" ? "(sin familia)" : k === "uen" ? "(sin UEN)" : k === "pais" ? "(sin país)" : k === "zona_comercial" ? "(sin zona)" : k === "delegado_app" ? "(sin delegado APP)" : "(sin dato)";
  return (nombre || v) + (k === "cliente" && CTAS.get(v) > 1 ? ` · ${CTAS.get(v)} cuentas` : "");
};
const NOMBRES = new Map();
// Clientes con varias cuentas agrupadas (Maestro datos › Clientes agrupados, migración 91): cuenta principal → nº de cuentas
let CTAS = new Map();
const minus = t => t.toLowerCase().replace(/\bapp\b/, "APP");   // «delegado APP»
// Delegado APP de cada agente agrupado (comercial.agentes_delegado, migración 78); clave = nombre del agente en mayúsculas
let DAPP = new Map();
const delApp = ag => DAPP.get(String(ag || "").trim().replace(/\s+/g, " ").toUpperCase()) || "";
function guardarNombres(dim){ for (const x of dim || []) if (x.nombre && (x.d === "agente" || x.d === "cliente")) NOMBRES.set((x.d === "agente" ? "grupo" : "cliente") + "|" + x.clave, x.nombre); }
const nombreDe = (k, v) => NOMBRES.get(k + "|" + v) || null;

// ---------- Periodo (como en AKSIS, relativo al último pedido cargado) ----------
function periodos(){
  // Primero, el mismo periodo del año anterior (SamePeriodLastYear): del 1 de enero al último pedido, frente a las mismas fechas del año anterior
  const U = INFO.hasta, Uy = +U.slice(0,4), Um = +U.slice(5,7), dm = d => `${d.slice(8,10)}/${d.slice(5,7)}`;
  const o = [["acum",`Mismo periodo año anterior (01/01–${dm(U)})`]];
  if (Um > 1) o.push(["cerr",`Meses cerrados (ene–${MESES[Um - 2].toLowerCase()} ${Uy})`]);
  o.push(["mes","Mes en curso"]);
  if (Um > 1 || INFO.anios.includes(Uy - 1)) o.push(["mesc","Último mes cerrado"]);
  o.push(["trim","Trimestre en curso"],["12m","Últimos 12 meses"]);
  for (const a of [Uy - 1, Uy - 2]) if (INFO.anios.includes(a)) o.push(["a" + a, `Año ${a} completo`]);
  o.push(["pers","Personalizado…"]); return o;
}
// Periodo elegido y el mismo periodo del año anterior (el mes en curso, hasta el mismo día)
function periodo(){
  const U = INFO.hasta, Uy = +U.slice(0,4), Um = +U.slice(5,7); let d1, h1 = U;
  if (S.per === "acum") d1 = kd(Uy, 1, 1);
  else if (S.per === "cerr"){ d1 = kd(Uy, 1, 1); h1 = kd(Uy, Um, 0); }
  else if (S.per === "mesc"){ d1 = kd(Uy, Um - 1, 1); h1 = kd(Uy, Um, 0); }
  else if (S.per === "mes") d1 = kd(Uy, Um, 1);
  else if (S.per === "trim") d1 = kd(Uy, 3 * Math.ceil(Um / 3) - 2, 1);
  else if (S.per === "12m") d1 = masDia(menos1(U));
  else if (/^a\d{4}$/.test(S.per)){ const a = +S.per.slice(1); d1 = kd(a, 1, 1); h1 = kd(a, 12, 31); }
  else { d1 = S.desde || kd(Uy, 1, 1); h1 = S.hasta || U; }
  if (h1 > U) h1 = U;
  const ok = d1 <= h1, largo = (Date.parse(h1) - Date.parse(d1)) / 864e5 > 365;
  return { d1, h1, d0:menos1(d1), h0:menos1(h1), ok, largo, Y:+h1.slice(0,4), txt:`${fec(d1)} – ${fec(h1)}`, txtP:`${fec(menos1(d1))} – ${fec(menos1(h1))}` };
}

// ================= Pantalla =================
export function renderDemanda(app){
  document.title = "Comercial: análisis de la demanda";
  // Sin el título del módulo, para ganar espacio (la miga del menú lateral ya dice dónde estamos)
  const box = el("div","pad cie inc dem2"); box.style.paddingBottom = "32px"; app.append(box);
  if (!INFO){ if (!infoLoading) cargarInfo(); box.append(el("div","card empty","Cargando datos…")); return; }
  if (INFO.error){ box.append(el("p","err-msg","No se han podido leer los pedidos: " + INFO.error)); cargaBox(box, true); return; }
  if (!INFO.anios.length){ box.append(el("div","card empty","Todavía no hay pedidos cargados. Sube el Excel Diario_Demanda_Cartera de un año.")); cargaBox(box, true); return; }

  // Apartados (arriba) y acciones; debajo, las pestañas del apartado N / N-1
  const nav = el("nav","tabs dem-secs");
  for (const [k, t] of [["n1","Comparativo N / N-1"],["anios","Comparativo años anteriores"]]){
    const a = el("a",null,t); a.href = "#demanda"; if (S.sec === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.sec = k; ctx.ui.dd = null; render(); }); nav.append(a);
  }
  const nav2 = el("nav","tabs dem-subtabs");
  for (const [k, t] of [["inicio","Inicio"],["cartera","Cartera"],["nuevos","Clientes nuevos"],["recuperados","Recuperados"]]){
    const a = el("a",null,t); a.href = "#demanda"; if (S.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; render(); }); nav2.append(a);
  }
  const cont = el("div","inc-cont");
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.style.marginLeft = "auto";
  if (prodSel() && (S.tab === "inicio" || S.sec === "anios")){
    const md = el("div","seg dem-med"); md.title = "Ver el cuadro de los productos filtrados en importe o en unidades";
    for (const [k, t] of [["imp","Importe (€)"],["uds","Unidades"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String((S.med === "uds") === (k === "uds"))); b.addEventListener("click", () => { S.med = k; render(); }); md.append(b); }
    ex.style.marginLeft = ""; md.style.marginLeft = "auto"; nav.append(md);
  }
  ex.addEventListener("click", () => exportarVista(cont, S.sec === "anios" ? "Demanda años anteriores" : S.tab === "cartera" ? `Cartera ${fec(hoyK())}` : `Demanda ${periodo().txt.replace(/\//g, "-")}`)); nav.append(ex);
  if (puedeEd()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; inp.hidden = true;
    const up = el("button","btn primary small","Actualizar con Excel"); up.type = "button"; up.title = "Subir el fichero Diario_Demanda_Cartera de un año (pedidos y cartera pendiente)"; up.addEventListener("click", () => inp.click());
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], S.msg, inp)); });
    nav.append(up, inp);
  }
  box.append(nav);
  if (S.sec === "n1") box.append(nav2);
  if (!S.msg) S.msg = el("p","hint upmsg");
  box.append(S.msg);
  if (S.sec === "anios"){ tabAnios(box, cont); cargaBox(box); return; }
  if (S.tab === "cartera"){ tabCartera(box, cont); cargaBox(box); return; }
  if (S.tab === "nuevos" || S.tab === "recuperados"){ tabClientesNR(box, cont, S.tab); return; }
  tabInicio(box, cont);
  box.append(el("p","hint", `Datos del ${fec(INFO.desde)} al ${fec(INFO.hasta)} (último pedido cargado). Importes en euros sin IVA, por fecha de creación de la línea de pedido; las líneas negativas (anulaciones y modificaciones) restan.`));
  cargaBox(box);
}

// ================= Inicio =================
// Cabecera con periodo y filtros (Inicio, Clientes nuevos y Recuperados)
function cabeceraPeriodo(box, P, titulo){
  const tit = el("div","dem-tit"); tit.append(el("h2",null,titulo));
  const fx = el("p"); fx.append(el("b",null,P.txt), document.createTextNode(" frente a "), el("b",null,P.txtP)); tit.append(fx);
  const fl = el("div","dem-fil");
  const sp = el("select"); for (const [v, t] of periodos()) sp.append(new Option(t, v)); sp.value = S.per; sp.dataset.k = "dem-per";
  sp.addEventListener("change", () => { S.per = sp.value; if (S.per === "pers" && !S.desde){ S.desde = P.d1; S.hasta = P.h1; } render(); });
  fl.append(fld("Periodo", sp));

  if (S.per === "pers") for (const [k, lab] of [["desde","Desde"],["hasta","Hasta"]]){
    const i = el("input"); i.type = "date"; i.value = S[k]; i.min = INFO.desde; i.max = INFO.hasta; i.dataset.k = "dem-" + k;
    i.addEventListener("change", () => { S[k] = i.value; render(); }); fl.append(fld(lab, i)); }
  cabeceraFiltros(box, tit, fl);
}
function tabInicio(box, cont){
  const P = periodo();
  // Cabecera compacta: título y fechas a la izquierda; periodo y filtros principales a la derecha
  cabeceraPeriodo(box, P, "Dashboard comercial · B10");

  box.append(cont);
  if (!P.ok){ cont.append(el("div","card empty","La fecha «desde» es posterior a la fecha «hasta».")); return; }
  if (P.largo){ cont.append(el("div","card empty","El periodo personalizado puede ser como máximo de un año, para poder compararlo con el mismo periodo del año anterior.")); return; }

  const p = params();
  const e = cached("ini|" + JSON.stringify([p, P.d1, P.h1, P.d0, P.h0]), () => rpc("demanda_inicio", { p, d1:P.d1, h1:P.h1, d0:P.d0, h0:P.h0 }));
  if (e.error){ cont.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error))); return; }
  if (!e.data){ cont.append(el("div","card empty","Calculando…")); return; }
  const R = e.data, A = R.kpi["1"] || {}, B = R.kpi["0"] || {};
  guardarNombres(R.dim);
  const est = estadoClientes(p);   // estado actual de cada cliente (para las tarjetas y las etiquetas del ranking)

  kpis(cont, A, B, P, R.desde_datos);
  tarjetasEstado(cont, est);

  const dim = d => R.dim.filter(x => x.d === d).map(x => ({ clave:x.clave, nombre:x.nombre, padre:x.padre, a: UDS() ? +(x.ua || 0) : +x.a, b: UDS() ? +(x.ub || 0) : +x.b }));
  const D = Object.fromEntries(GRUPOS.map(([g]) => [g, dim(g)]));
  { const m = new Map(); for (const x of D.agente){ const k = delApp(x.clave); const o = m.get(k) || { clave:k, nombre:k || null, a:0, b:0 }; o.a += x.a; o.b += x.b; m.set(k, o); } D.delegado_app = [...m.values()]; }
  D.cliente = D.cliente.filter(x => x.clave !== "");
  const portes = D.familia.filter(x => PORTES.test(x.clave)); D.familia = D.familia.filter(x => !PORTES.test(x.clave));

  const g = el("div","dem-g2"); cont.append(g);
  evolucion(g, p, P, false);
  evolucion(g, p, P, true);

  D.producto = dim("producto");
  ranking(cont, D, P, est, R);
  if (S.grp === "familia" && portes.length) cont.append(el("p","hint", `Fuera del ranking de familias: ${portes.map(x => `«${x.clave}» (${vT(x.a)} en el periodo; ${vT(x.b)} el año anterior)`).join(", ")}. Sí cuentan en los KPIs y en el resto de bloques.`));
  cont.append(el("p","hint", "Pulsa una fila del ranking para ver su evolución mensual frente al año anterior. " +
    "Pedido con compra: importe neto positivo. Ticket medio: importe del periodo / nº de pedidos. Cliente con compra: importe neto positivo en el periodo. " +
    "Nuevo: su primer pedido con compra (desde 2023) cae en el periodo. Recuperado: compra en el periodo, ya había comprado antes y no tenía pedidos con compra en los 365 días anteriores al inicio del periodo. " +
    "Agente: el que tiene asignado hoy cada cliente (hoja ClienteConPais o el puesto a mano en Maestro datos › Estructura comercial), para toda su historia aunque antes tuviera otro; Delegado APP: el asignado a ese agente en Maestro datos › Estructura comercial. " +
    "Estado de los clientes según su última compra: en riesgo, más de 6 meses sin comprar; inactivo, más de 12; perdido, más de 2 años. €/año: lo que compraron en los 12 meses anteriores a su último pedido. El estado es el de hoy (no depende del periodo), pero sí de los filtros."));
}

// Cabecera compacta común a las pestañas: título a la izquierda; controles propios de la pestaña y filtros a la derecha
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
function cabeceraFiltros(box, tit, fl){
  const top = el("div","dem-top"); top.append(tit);
  const dd = (k, lab) => { const abierto = ctx.ui.dd === "dem-" + k;
    const opts = abierto ? opcionesDim(k) : S.f[k].map(v => ({ v, l: etiqueta(k, v, nombreDe(k, v)) }));
    return ddTodos(k, lab, opts, abierto); };
  for (const [k, lab] of FILTROS.slice(0, PRINCIPALES)) fl.append(dd(k, lab));
  const nMas = FILTROS.slice(PRINCIPALES).filter(([k]) => S.f[k].length).length;
  const bm = el("button","btn small dem-mas" + (S.mas ? " on" : ""), (S.mas ? "Menos filtros" : "Más filtros") + (nMas ? ` (${nMas})` : "")); bm.type = "button";
  bm.addEventListener("click", () => { S.mas = !S.mas; render(); }); fl.append(bm);
  if (FILTROS.some(([k]) => S.f[k].length)){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.addEventListener("click", () => { for (const [k] of FILTROS) S.f[k] = []; render(); }); fl.append(q); }
  top.append(fl); box.append(top);
  if (S.mas){ const m = el("div","dem-fil dem-fil2"); for (const [k, lab] of FILTROS.slice(PRINCIPALES)) m.append(dd(k, lab)); box.append(m); }
}

// ---------- KPIs ----------
// Etiqueta pulsable que baja a su detalle en la misma página
function ir(c, id){
  c.classList.add("dem-kgo"); c.tabIndex = 0; c.setAttribute("role","button"); c.title = "Ver los clientes";
  const go = () => { const d = document.getElementById(id); if (d){ d.scrollIntoView({ behavior:"smooth", block:"start" }); d.classList.add("dem-flash"); setTimeout(() => d.classList.remove("dem-flash"), 1200); } };
  c.addEventListener("click", go); c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); go(); } });
  return c;
}
function kpis(box, A, B, P, desdeDatos){
  const k = el("div","dem-kpis");
  const vA = UDS() ? +(A.unidades || 0) : +(A.importe || 0), vB = UDS() ? +(B.unidades || 0) : +(B.importe || 0), dif = vA - vB;
  const tA = A.pedidos ? vA / A.pedidos : null, tB = B.pedidos ? vB / B.pedidos : null;
  // Nuevos y recuperados necesitan al menos un año de historia antes del inicio del periodo
  const fiable = d => desdeDatos && d >= kd(+desdeDatos.slice(0,4) + 1, +desdeDatos.slice(5,7), +desdeDatos.slice(8,10));
  const cuenta = (t, a, b) => {
    if (!fiable(P.d1)) return kpi(t, "—", nota(`sin historia suficiente (datos desde ${fec(desdeDatos)})`));
    return kpi(t, nf(a) || "0", nota(fiable(P.d0) ? `año anterior ${nf(b) || "0"}` : "año anterior sin historia suficiente"));
  };
  k.append(
    kpi(UDS() ? "Unidades del periodo" : "Pedidos del periodo", vT(vA), delta(varf(vA, vB), `vs ${vT(vB)}`), "dem-k1"),
    kpi("Diferencia", (dif > 0 ? "+" : "") + vT(dif), nota("frente al mismo periodo año anterior"), null, dif > 0 ? "up" : dif < 0 ? "down" : ""),
    kpi(UDS() ? "Unidades por pedido" : "Ticket medio", tA == null ? "—" : UDS() ? tA.toLocaleString("es-ES", { maximumFractionDigits:1 }) + " uds" : eurT(tA), delta(varf(tA, tB), `${nf(A.pedidos) || "0"} pedidos`)),
    ir(kpi("Clientes con compra", nf(A.clientes) || "0", delta(varf(A.clientes, B.clientes), `vs ${nf(B.clientes) || "0"}`)), "dem-concompra"),
    ir(cuenta("Clientes nuevos", A.nuevos, B.nuevos), "dem-nuevos"),
    ir(cuenta("Recuperados", A.recuperados, B.recuperados), "dem-recup"),
  );
  box.append(k);
}

// ---------- Estado de la cartera de clientes (hoy) ----------
function estadoClientes(p){
  const ref = INFO.hasta, e = cached("est|" + JSON.stringify([p, ref]), () => rpc("demanda_estado_clientes", { p, ref }));
  if (!e.data) return { loading:e.loading, error:e.error, L:[], map:new Map() };
  const L = e.data.map(x => ({ ...x, importe_12m: x.importe_12m == null ? 0 : +x.importe_12m }));
  return { L, map:new Map(L.map(x => [x.cliente_id, x])) };
}
function tarjetasEstado(box, est){
  const k = el("div","dem-est"); box.append(k);
  if (est.error){ box.append(el("p","err-msg","No se ha podido calcular el estado de los clientes: " + errTxt(est.error))); return; }
  for (const [id, t, d] of ESTADOS){
    const arr = est.L.filter(x => x.estado === id), imp = arr.reduce((s, x) => s + x.importe_12m, 0);
    const c = el("div","card dem-e" + (S.estado === id ? " sel" : "")); c.tabIndex = 0; c.setAttribute("role","button"); c.title = S.estado === id ? "Ocultar la lista" : "Ver los clientes";
    const iz = el("div"); const h = el("div"); h.append(el("span","dem-badge " + ETQ[id][1], t), el("small",null," estado actual")); iz.append(h, el("p",null,d));
    const de = el("div","dem-en"); de.append(el("b",null, est.loading ? "…" : (nf(arr.length) || "0")), el("small",null, est.loading ? "" : `${eur(imp) || 0} €/año`));
    c.append(iz, de);
    const go = () => { S.estado = S.estado === id ? null : id; render(); };
    c.addEventListener("click", go); c.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " "){ ev.preventDefault(); go(); } });
    k.append(c);
  }
  if (!S.estado || est.loading) return;
  const [id, t] = ESTADOS.find(x => x[0] === S.estado);
  const arr = est.L.filter(x => x.estado === id).sort((a, b) => b.importe_12m - a.importe_12m);
  const card = el("div","card dem-card dem-estlist"); box.append(card);
  const hd = el("div","dem-ch"); hd.append(el("h3",null, `Clientes ${({ riesgo:"en riesgo", inactivo:"inactivos", perdido:"perdidos" })[id]} (${nf(arr.length) || 0})`));
  const xb = el("button","btn small","Cerrar"); xb.type = "button"; xb.addEventListener("click", () => { S.estado = null; render(); }); hd.append(xb); card.append(hd);
  const max = 25, todo = S.verTodo.has("est"), vis = todo ? arr : arr.slice(0, max);
  const w = el("div","tblwrap inc-miniwrap"), tb = el("table","tbl dem-tbl"); w.append(tb);
  const hr = el("tr"); for (const [h, n] of [["Cliente"],["Agente"],["Delegado APP"],["Última compra",1],["Días sin comprar",1],["€/año",1]]) hr.append(el("th", n ? "n" : null, h));
  tb.createTHead().append(hr); const tbody = el("tbody"); tb.append(tbody);
  for (const x of vis){
    const tr = el("tr","dem-fila"); tr.title = "Ver su evolución mensual";
    tr.append(el("td",null, `${x.cliente_nombre || x.cliente_id} (${x.cliente_id})`), el("td",null, x.agente || "(sin agente)"), el("td",null, delApp(x.agente)), el("td","n", fec(x.ultimo)), el("td","n", nf(x.dias)), el("td","n", eur(x.importe_12m)));
    tr.addEventListener("click", () => detalle("cliente", x.cliente_id, `${x.cliente_nombre || x.cliente_id} (${x.cliente_id})`));
    tbody.append(tr);
  }
  card.append(w);
  if (arr.length > max){ const b = el("button","btn small", todo ? "Ver menos" : `Ver todos (${arr.length})`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete("est") : S.verTodo.add("est"); render(); }); card.append(b); }
}

// ---------- Evolución mensual con barras (año del final del periodo frente al anterior) ----------
function serieMensual(p, Y){
  const U = INFO.hasta, actual = Y === +U.slice(0,4), H = actual ? +U.slice(5,7) : 12;
  const q = { ...p, anios:[Y, Y - 1], hasta: actual ? U.slice(5) : "" };
  const e = cached("serie|" + JSON.stringify(q), () => rpc("demanda_serie", { p:q, gran:"mes" }));
  const a = Array(13).fill(0), b = Array(13).fill(0);
  if (e.data) for (const r of e.data){ if (+r.anio === Y) a[+r.periodo] = valSerie(r); else if (+r.anio === Y - 1) b[+r.periodo] = valSerie(r); }
  return { e, a, b, H, parcial: actual && +U.slice(8,10) < diasMes(Y, H), dia:+U.slice(8,10) };
}
function evolucion(box, p, P, acum){
  const Y = P.Y, Yp = Y - 1, card = el("div","card dem-card dem-evo"); box.append(card);
  card.append(el("h3",null, acum ? "Evolución acumulada" : "Evolución mensual"), el("p","dem-sub",`${acum ? "Acumulado desde enero · " : ""}${Y} en granate · ${Yp} en gris`));
  const s0 = serieMensual(p, Y), s = acum ? acumula(s0) : s0;
  if (s.e.error){ card.append(el("p","err-msg","No se ha podido calcular: " + errTxt(s.e.error))); return; }
  if (!s.e.data){ card.append(el("div","empty","Calculando…")); return; }
  const meses = Array.from({ length:s.H }, (_, i) => i + 1), max = Math.max(1, ...meses.map(m => Math.max(s.a[m], s.b[m])));
  const t = el("table","tbl dem-tbl dem-evot"), hr = el("tr");
  const lg = el("th","dem-ley"); lg.append(el("span","dem-l1",String(Y)), el("span","dem-l0",String(Yp)));
  hr.append(el("th",null,"Mes"), lg, el("th","n dem-cur",String(Y)), el("th","n",String(Yp)), el("th","n","Var.")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const m of meses){
    const tr = el("tr"), v = varf(s.a[m], s.b[m]);
    const bc = el("td","dem-bars"); const b0 = el("i","b0"), b1 = el("i","b1" + (s.parcial && m === s.H ? " parc" : ""));
    b0.style.width = Math.max(0, s.b[m] / max * 100) + "%"; b1.style.width = Math.max(0, s.a[m] / max * 100) + "%"; bc.append(b0, b1);
    tr.append(el("td","dem-mes", MESES[m - 1] + (s.parcial && m === s.H ? "*" : "")), bc, el("td","n dem-cur", vT(s.a[m])), el("td","n dem-ant", vT(s.b[m])), el("td","n " + clsV(v), v == null ? "—" : (v > 0 ? "+" : "") + pctf(v)));
    tb.append(tr);
  }
  const ta = acum ? s.a[s.H] : meses.reduce((x, m) => x + s.a[m], 0), tb0 = acum ? s.b[s.H] : meses.reduce((x, m) => x + s.b[m], 0), vt = varf(ta, tb0), tr = el("tr","dem-tot");
  tr.append(el("td",null,"Total"), el("td"), el("td","n dem-cur", vT(ta)), el("td","n dem-ant", vT(tb0)), el("td","n " + clsV(vt), vt == null ? "—" : (vt > 0 ? "+" : "") + pctf(vt))); tb.append(tr);
  const w = el("div","dem-evow"); w.append(t); card.append(w);
  if (s.parcial) card.append(el("p","dem-sub","* Mes en curso: comparado con el mismo tramo de días del año anterior."));
  if (!acum && !["acum","cerr","a" + Y].includes(S.per)) card.append(el("p","dem-sub",`Año ${Y} completo por meses (no depende del periodo elegido; sí de los filtros).`));
}

const irA = sel => setTimeout(() => { const n = document.querySelector(sel); if (n) n.scrollIntoView({ behavior:"smooth", block:"start" }); }, 80);

// Serie acumulada desde enero (misma forma que la mensual)
function acumula(s){ const a = Array(13).fill(0), b = Array(13).fill(0); for (let m = 1; m <= s.H; m++){ a[m] = a[m - 1] + s.a[m]; b[m] = b[m - 1] + s.b[m]; } return { ...s, a, b }; }

// ---------- Desplegable con «Seleccionar todo» (como las segmentaciones de Power BI) ----------
// Sin selección = todo marcado. Desmarcar uno deja «todos menos ese»; «Seleccionar todo» vuelve a todos.
function ddTodos(k, label, opts, abierto){
  const id = "dem-" + k, ui = ctx.ui, sel = S.f[k], ning = sel.length === 1 && sel[0] === NINGUNO;
  const total = abierto ? opts.filter(o => o.v !== "__").length : (C.get(optKey(k)) || {}).data?.filter(x => x.clave != null).length || 0;
  const txt = !sel.length ? "Todos" : ning ? "Ninguno" : sel.length === 1 ? etiqueta(k, sel[0], nombreDe(k, sel[0]) || (opts.find(o => o.v === sel[0]) || {}).l)
    : total && sel.length > total / 2 ? `Todos menos ${total - sel.length}` : `${sel.length} seleccionados`;
  const w = el("div","dd"), b = el("button","btn ddb" + (sel.length ? " on" : ""), `${label}: ${txt}`); b.type = "button"; b.title = b.textContent;
  b.setAttribute("aria-expanded", String(ui.dd === id));
  b.addEventListener("click", e => { e.stopPropagation(); ui.dd = ui.dd === id ? null : id; ui.ddq = ""; render(); });
  w.append(b);
  if (ui.dd !== id) return w;
  const todos = opts.filter(o => o.v !== "__").map(o => o.v);
  const marcado = v => !ning && (!sel.length || sel.includes(v));
  const fija = n => { S.f[k] = !n.length ? [NINGUNO] : n.length >= todos.length && todos.length ? [] : n; render(); };
  const pn = el("div","ddp"); pn.addEventListener("click", e => e.stopPropagation());
  const q = el("input"); q.type = "search"; q.placeholder = "Buscar"; q.value = ui.ddq || ""; q.dataset.k = "ddq-" + id; q.setAttribute("aria-label","Buscar en " + label);
  q.addEventListener("input", () => { ui.ddq = q.value; render(); });
  const list = el("div","ddl"), qq = (ui.ddq || "").trim().toLowerCase();
  const vis = opts.filter(o => !qq || (o.l + " " + (o.sub || "")).toLowerCase().includes(qq));
  // «Seleccionar todo» (o, con búsqueda, todos los resultados)
  const lt = el("label","dem-ddall"), ct = el("input"); ct.type = "checkbox"; ct.dataset.k = `dd-${id}-__todo`;
  const visV = vis.filter(o => o.v !== "__").map(o => o.v);
  ct.checked = qq ? visV.length > 0 && visV.every(marcado) : !sel.length;
  ct.addEventListener("change", () => {
    if (!qq) return fija(ct.checked ? todos : []);
    const base = new Set(ning ? [] : sel.length ? sel : todos);
    for (const v of visV) ct.checked ? base.add(v) : base.delete(v);
    fija([...base]);
  });
  lt.append(ct, el("span",null, qq ? `Seleccionar los ${visV.length} resultados` : "Seleccionar todo")); list.append(lt);
  for (const o of vis){
    const lb = el("label"), cb = el("input"); cb.type = "checkbox"; cb.checked = o.v !== "__" && marcado(o.v); cb.dataset.k = `dd-${id}-${o.v}`; cb.disabled = o.v === "__";
    cb.addEventListener("change", () => { const base = ning ? [] : sel.length ? [...sel] : [...todos]; fija(cb.checked ? [...base, o.v] : base.filter(x => x !== o.v)); });
    const sp = el("span",null,o.l); if (o.sub) sp.append(el("small",null,o.sub)); lb.append(cb, sp); list.append(lb);
  }
  if (!vis.length) list.append(el("p","secsub","Sin resultados"));
  const ft = el("div","ddf"), ok = el("button","btn small primary","Aceptar"); ok.type = "button"; ok.addEventListener("click", () => { ui.dd = null; render(); });
  ft.append(ok); pn.append(q, list, ft); w.append(pn);
  return w;
}

// ---------- Ranking (agentes, grupos de cliente, clientes, UEN, familias) ----------
function ranking(box, D, P, est, R){
  const [g, , fk, col] = GRUPOS.find(x => x[0] === S.grp);
  const L = D[g].filter(x => x.a || x.b).sort((x, y) => y.a - x.a || y.b - x.b);
  const card = el("div","card dem-card dem-rank"); box.append(card);
  const hd = el("div","dem-ch"), ht = el("div");
  ht.append(el("h3",null,"Ranking"), el("p","dem-sub", (g === "cliente" ? `Los 15 clientes con más ${UDS() ? "unidades" : "pedidos"} en el periodo` : `${UDS() ? "Unidades" : "Pedidos"} por ${minus(col)} · ${L.length} registros · % s/ total: peso sobre el total del ranking`)));
  const sg = el("div","seg dem-seg"); for (const [k, t] of GRUPOS){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(k === S.grp)); b.addEventListener("click", () => { S.grp = k; render(); }); sg.append(b); }
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button";
  hd.append(ht, sg, ex); card.append(hd);
  const max = g === "cliente" ? 15 : 10, id = "rk|" + g, todo = g !== "cliente" && S.verTodo.has(id), vis = todo ? L : L.slice(0, max);
  const tope = Math.max(1, ...vis.map(x => Math.max(x.a, x.b)));
  const nuevos = new Set(R.nuevos || []), recup = new Set(R.recuperados || []);
  // Peso de cada fila sobre el total del ranking (periodo y año anterior)
  const TA = L.reduce((s, x) => s + x.a, 0), TB = L.reduce((s, x) => s + x.b, 0);
  const peso = (a, b) => [el("td","n dem-cur", TA ? pctf(a / TA) : "—"), el("td","n dem-ant", TB ? pctf(b / TB) : "—")];
  const t = el("table","tbl dem-tbl dem-rk"), hr = el("tr"); hr.append(el("th",null, g === "familia" ? "Familia / producto" : col));
  if (g === "cliente") hr.append(el("th",null,"Estado"));
  hr.append(el("th","dem-barh"), el("th","n", UDS() ? "Unidades" : "Pedidos"), el("th","n","Año ant."), el("th","n", UDS() ? "Dif." : "Dif. €"), el("th","n","Var. %"), el("th","n","% s/ total"), el("th","n","% año ant.")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const x of vis){
    const lab = etiqueta(g, x.clave, x.nombre) + (g === "cliente" ? ` (${x.clave})` : ""), d = x.a - x.b, v = varf(x.a, x.b);
    const tr = el("tr","dem-fila"); tr.title = "Ver su evolución mensual";
    const tdn = el("td","dem-nom");
    if (g === "familia"){ const ab = S.abiertas.has(x.clave), bt = el("button","pto-tog", ab ? "▾" : "▸"); bt.type = "button"; bt.title = ab ? "Ocultar los productos" : "Ver los productos";
      bt.addEventListener("click", ev => { ev.stopPropagation(); ab ? S.abiertas.delete(x.clave) : S.abiertas.add(x.clave); render(); }); tdn.append(bt); }
    tdn.append(document.createTextNode(lab)); tr.append(tdn);
    if (g === "cliente"){ const s = nuevos.has(x.clave) ? "nuevo" : recup.has(x.clave) ? "recuperado" : (est.map.get(x.clave) || {}).estado; const td = el("td"); if (s && ETQ[s]) td.append(el("span","dem-badge " + ETQ[s][1], ETQ[s][0])); tr.append(td); }
    const bc = el("td","dem-bar"), tr0 = el("span","trk"), f = el("i"); f.style.width = Math.max(0, x.a / tope * 100) + "%"; tr0.append(f);
    if (x.b > 0){ const mk = el("b"); mk.style.left = Math.min(100, x.b / tope * 100) + "%"; mk.title = "Año anterior"; tr0.append(mk); }
    bc.append(tr0);
    tr.append(bc, el("td","n dem-cur", vT(x.a)), el("td","n dem-ant", vT(x.b)), el("td","n " + clsV(d), (d > 0 ? "+" : "") + vT(d)), el("td","n " + clsV(v), v == null ? "—" : varTxt(v)), ...peso(x.a, x.b));
    tr.addEventListener("click", () => detalle(fk, x.clave, lab));
    tb.append(tr);
    // productos de la familia (desplegados)
    if (g === "familia" && S.abiertas.has(x.clave)){
      const Pr = D.producto.filter(y => (y.padre || "") === x.clave && (y.a || y.b)).sort((u, v2) => v2.a - u.a || v2.b - u.b);
      for (const y of Pr){
        const ly = etiqueta("producto", y.clave), dy = y.a - y.b, vy = varf(y.a, y.b), trp = el("tr","dem-fila dem-prod"); trp.title = "Ver su evolución mensual";
        const bcp = el("td","dem-bar"), tp = el("span","trk"), fp = el("i"); fp.style.width = Math.max(0, y.a / tope * 100) + "%"; tp.append(fp);
        if (y.b > 0){ const mk = el("b"); mk.style.left = Math.min(100, y.b / tope * 100) + "%"; tp.append(mk); }
        bcp.append(tp);
        trp.append(el("td","dem-nom", ly), bcp, el("td","n dem-cur", vT(y.a)), el("td","n dem-ant", vT(y.b)), el("td","n " + clsV(dy), (dy > 0 ? "+" : "") + vT(dy)), el("td","n " + clsV(vy), vy == null ? "—" : varTxt(vy)), ...peso(y.a, y.b));
        trp.addEventListener("click", () => detalle("producto", y.clave, `${ly} (${lab})`, { familia:[x.clave] }));
        tb.append(trp);
      }
    }
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); card.append(w);
  ex.addEventListener("click", () => exportarVista(w, `Ranking ${col} ${P.txt.replace(/\//g, "-")}`));
  if (!L.length) card.append(el("p","hint","Sin pedidos en el periodo."));
  if (g !== "cliente" && L.length > max){ const b = el("button","btn small dem-vermas", todo ? "Ver menos" : `Ver más (${L.length - max} restantes)`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }); card.append(b); }
  if (g === "cliente"){ const tc = L.reduce((s, x) => s + x.a, 0), ord = L.filter(x => x.a > 0), sh = n => tc ? ord.slice(0, n).reduce((s, x) => s + x.a, 0) / tc : null;
    if (ord.length) card.append(el("p","dem-sub", `Concentración: los 10 primeros clientes suman el ${pctf(sh(10))} de los pedidos, los 20 primeros el ${pctf(sh(20))} y los 50 primeros el ${pctf(sh(50))}${UDS() ? " (en unidades)" : ""}.`)); }
  // Los que más crecen y más caen
  const g2 = el("div","dem-g2 dem-g2b dem-g2eq"); box.append(g2);
  for (const [sg2, tt] of [[1, "que más crecen"], [-1, "que más caen"]]){
    const c = el("div","card dem-card"); g2.append(c);
    c.append(el("h3",null, `${GRUPOS.find(x => x[0] === g)[1]} ${tt}`));
    const M = L.map(x => ({ ...x, d:x.a - x.b })).filter(x => sg2 > 0 ? x.d > 0.5 : x.d < -0.5).sort((x, y) => sg2 * (y.d - x.d)).slice(0, 12);
    for (const x of M){
      const lab = etiqueta(g, x.clave, x.nombre) + (g === "cliente" ? ` (${x.clave})` : "");
      const r = el("button","dem-mov"); r.type = "button"; r.title = "Ver su evolución mensual";
      const iz = el("span"); iz.append(el("span","dem-movn", lab), el("small",null, `${vT(x.b)} → ${vT(x.a)}`));
      r.append(iz, el("b", x.d > 0 ? "up" : "down", (x.d > 0 ? "+" : "") + vT(x.d)));
      r.addEventListener("click", () => detalle(fk, x.clave, lab)); c.append(r);
    }
    if (!M.length) c.append(el("p","dem-sub", sg2 > 0 ? "Ninguno crece." : "Ninguno cae."));
  }
  clientesDelPeriodo(box, D, est, R);
}

// ---------- Inicio: clientes nuevos, recuperados y todos los clientes con compra (21/12) ----------
// Salen de los mismos datos que las etiquetas (comercial.demanda_inicio): no hace falta otra consulta.
function clientesDelPeriodo(box, D, est, R){
  const nue = new Set(R.nuevos || []), rec = new Set(R.recuperados || []);
  const ag = c => (est.map.get(c) || {}).agente || "";
  const lab = x => `${etiqueta("cliente", x.clave, x.nombre)} (${x.clave})`;
  const C = D.cliente.filter(x => x.a > 0.005).sort((x, y) => y.a - x.a);
  // Dos cuadros iguales: nuevos y recuperados
  const g = el("div","dem-g2 dem-g2b dem-g2eq"); box.append(g);
  for (const [id, set, t, vacio, tab] of [["dem-nuevos", nue, "Clientes nuevos", "Ningún cliente nuevo en el periodo.", "nuevos"],
                                          ["dem-recup", rec, "Clientes recuperados", "Ningún cliente recuperado en el periodo.", "recuperados"]]){
    const c = el("div","card dem-card"); c.id = id; g.append(c);
    const L = C.filter(x => set.has(x.clave)), tot = L.reduce((s, x) => s + x.a, 0);
    const hd = el("div","dem-ch"), ht = el("div"); ht.append(el("h3",null, t), el("p","dem-sub", L.length ? `${nf(L.length)} clientes · ${vT(tot)} en el periodo` : ""));
    hd.append(ht);
    const b = el("button","btn small","Ver detalle"); b.type = "button"; b.title = "Abrir la pestaña " + t; b.addEventListener("click", () => { S.tab = tab; render(); }); hd.append(b);
    c.append(hd);
    for (const x of L.slice(0, 12)){
      const r = el("button","dem-mov"); r.type = "button"; r.title = "Ver su evolución mensual";
      const iz = el("span"); iz.append(el("span","dem-movn", lab(x)), el("small",null, [ag(x.clave) || "(sin agente)", delApp(ag(x.clave))].filter(Boolean).join(" · ")));
      r.append(iz, el("b",null, vT(x.a))); r.addEventListener("click", () => detalle("cliente", x.clave, lab(x))); c.append(r);
    }
    if (L.length > 12) c.append(el("p","dem-sub", `Y ${nf(L.length - 12)} más: pulsa «Ver detalle».`));
    if (!L.length) c.append(el("p","dem-sub", vacio));
  }
  // Todos los clientes con compra en el periodo
  const card = el("div","card dem-card dem-rank"); card.id = "dem-concompra"; box.append(card);
  const tot = C.reduce((s, x) => s + x.a, 0);
  const hd = el("div","dem-ch"), ht = el("div"), ex = el("button","btn small","Exportar a Excel"); ex.type = "button";
  ht.append(el("h3",null,"Clientes con compra en el periodo"), el("p","dem-sub", `${nf(C.length) || 0} clientes · ${vT(tot)} · pulsa uno para ver su evolución; pulsa una cabecera para ordenar`));
  hd.append(ht, ex); card.append(hd);
  if (!C.length){ card.append(el("p","hint","Sin clientes con compra en el periodo.")); return; }
  let acc = 0;
  const F = C.map(x => { acc += x.a; const a = ag(x.clave);
    return { ...x, lab:lab(x), ag:a, del:delApp(a), tipo: nue.has(x.clave) ? "Nuevo" : rec.has(x.clave) ? "Recuperado" : "", dif:x.a - x.b, v:varf(x.a, x.b), pt: tot ? x.a / tot : null, pa: tot ? acc / tot : null }; });
  const COLS = [["lab","Cliente"],["ag","Agente"],["del","Delegado APP"],["tipo","Tipo"],["a", UDS() ? "Unidades" : "Pedidos", 1],["b","Año ant.", 1],["dif", UDS() ? "Dif." : "Dif. €", 1],["v","Var. %", 1],["pt","% s/ total", 1],["pa","% acumulado", 1]];
  const o = S.ccord || { k:"a", dir:-1 };
  const cmp = (x, y) => { const u = x[o.k], w = y[o.k]; if (typeof u === "string" || typeof w === "string") return o.dir * String(u || "").localeCompare(String(w || ""), "es"); return o.dir * ((u ?? -Infinity) - (w ?? -Infinity)); };
  const L = F.slice().sort(cmp), id = "concompra", max = 25, todo = S.verTodo.has(id), vis = todo ? L : L.slice(0, max);
  const t = el("table","tbl dem-tbl"), hr = el("tr");
  for (const [k, h, n] of COLS){
    const th = el("th", (n ? "n " : "") + "dem-ord" + (o.k === k ? " on" : ""), h + (o.k === k ? (o.dir > 0 ? " ▲" : " ▼") : "")); th.title = "Ordenar";
    th.addEventListener("click", () => { S.ccord = o.k === k ? { k, dir:-o.dir } : { k, dir: n ? -1 : 1 }; render(); }); hr.append(th);
  }
  t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const x of vis){
    const tr = el("tr","dem-fila"); tr.title = "Ver su evolución mensual";
    tr.append(el("td","dem-nom", x.lab), el("td",null, x.ag || "(sin agente)"), el("td",null, x.del), el("td",null, x.tipo),
      el("td","n dem-cur", vT(x.a)), el("td","n dem-ant", vT(x.b)), el("td","n " + (x.dif > 0.5 ? "up" : x.dif < -0.5 ? "down" : ""), (x.dif > 0 ? "+" : "") + vT(x.dif)),
      el("td","n " + (x.v == null ? "" : x.v > 0.0005 ? "up" : x.v < -0.0005 ? "down" : ""), x.v == null ? "nuevo" : (x.v > 0 ? "+" : "") + pctf(x.v)),
      el("td","n", pctf(x.pt)), el("td","n", pctf(x.pa)));
    tr.addEventListener("click", () => detalle("cliente", x.clave, x.lab)); tb.append(tr);
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); card.append(w);
  ex.addEventListener("click", () => exportarVista(w, "Clientes con compra"));
  if (L.length > max){ const b = el("button","btn small dem-vermas", todo ? "Ver menos" : `Ver todos (${nf(L.length - max)} más)`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }); card.append(b); }
  if (!todo && L.length > max) card.append(el("p","dem-sub","«Exportar a Excel» exporta las filas visibles: pulsa antes «Ver todos» para exportarlos todos."));
}

// ================= Clientes nuevos y recuperados =================
// Mismos criterios que los KPIs de Inicio (función comercial.demanda_clientes_nr, migración 70).
function tabClientesNR(box, cont, tipo){
  const P = periodo(), nue = tipo === "nuevos";
  cabeceraPeriodo(box, P, nue ? "Clientes nuevos · B10" : "Clientes recuperados · B10");
  box.append(cont);
  if (!P.ok){ cont.append(el("div","card empty","La fecha «desde» es posterior a la fecha «hasta».")); return; }
  if (P.largo){ cont.append(el("div","card empty","El periodo personalizado puede ser como máximo de un año.")); return; }
  const p = params();
  const e = cached(`nr|${tipo}|` + JSON.stringify([p, P.d1, P.h1]), () => rpc("demanda_clientes_nr", { p, d1:P.d1, h1:P.h1, tipo }));
  if (e.error){ cont.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error) + (/function|does not exist/i.test(errTxt(e.error)) ? ". ¿Está ejecutada la migración 70 en Supabase?" : ""))); return; }
  if (!e.data){ cont.append(el("div","card empty","Calculando…")); return; }
  const L = e.data.map(x => ({ ...x, importe:+x.importe || 0, pedidos:+x.pedidos || 0, importe_ant: x.importe_ant == null ? null : +x.importe_ant })).sort((a, b) => b.importe - a.importe);
  for (const x of L) if (x.cliente_nombre) NOMBRES.set("cliente|" + x.cliente_id, x.cliente_nombre);
  // Etiquetas
  const tot = L.reduce((s, x) => s + x.importe, 0), ped = L.reduce((s, x) => s + x.pedidos, 0);
  const k = el("div","dem-kpis dem-kpis4");
  k.append(kpi(nue ? "Clientes nuevos" : "Clientes recuperados", nf(L.length) || "0", nota(nue ? "primera compra de su historia en el periodo" : "vuelven tras más de un año sin comprar"), "dem-k1"),
    kpi("Pedidos del periodo", eurT(tot), nota(`${nf(ped) || 0} pedidos`)),
    kpi("Media por cliente", L.length ? eurT(tot / L.length) : "—", nota("importe del periodo / clientes")));
  if (!nue){ const ant = L.reduce((s, x) => s + (x.importe_ant || 0), 0), dm = L.length ? Math.round(L.reduce((s, x) => s + (x.dias_sin || 0), 0) / L.length) : null;
    k.append(kpi("Tiempo medio sin comprar", dm == null ? "—" : `${nf(Math.round(dm / 30.4))} meses`, nota(`antes compraban ${eurT(ant)} al año`))); }
  cont.append(k);
  if (!L.length){ cont.append(el("div","card empty", nue ? "No hay clientes nuevos en este periodo con estos filtros." : "No hay clientes recuperados en este periodo con estos filtros.")); return; }
  // Listado con el formato del ranking
  const card = el("div","card dem-card dem-rank"); cont.append(card);
  const hd = el("div","dem-ch"), ht = el("div");
  ht.append(el("h3",null, nue ? "Listado de clientes nuevos" : "Listado de clientes recuperados"), el("p","dem-sub", `Ordenados por pedidos del periodo · ${nf(L.length)} clientes · pulsa uno para ver su evolución mensual`));
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; hd.append(ht, ex); card.append(hd);
  const id = "nr|" + tipo, max = 25, todo = S.verTodo.has(id), vis = todo ? L : L.slice(0, max), tope = Math.max(1, ...L.map(x => x.importe));
  const t = el("table","tbl dem-tbl dem-rk"), hr = el("tr");
  const cols = nue ? [["Cliente"],["Agente"],["Delegado APP"],["Grupo"],["País"],["Primera compra",1]] : [["Cliente"],["Agente"],["Delegado APP"],["Grupo"],["Última compra anterior",1],["Meses sin comprar",1],["Compraba antes (12 meses)",1]];
  for (const [h, n] of cols) hr.append(el("th", n ? "n" : null, h));
  hr.append(el("th","dem-barh"), el("th","n","Pedidos"), el("th","n","Importe del periodo")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const x of vis){
    const lab = `${x.cliente_nombre || x.cliente_id} (${x.cliente_id})`, tr = el("tr","dem-fila"); tr.title = "Ver su evolución mensual";
    tr.append(el("td","dem-nom", lab), el("td",null, x.agente || "(sin agente)"), el("td",null, delApp(x.agente)), el("td",null, x.tipo_cliente || ""));
    if (nue) tr.append(el("td",null, x.pais || ""), el("td","n", fec(x.primero)));
    else tr.append(el("td","n", fec(x.ultima_ant)), el("td","n", x.dias_sin == null ? "" : nf(Math.round(x.dias_sin / 30.4))), el("td","n dem-ant", x.importe_ant == null ? "" : eurT(x.importe_ant)));
    const bc = el("td","dem-bar"), tk = el("span","trk"), f = el("i"); f.style.width = Math.max(0, x.importe / tope * 100) + "%"; tk.append(f); bc.append(tk);
    tr.append(bc, el("td","n", nf(x.pedidos)), el("td","n dem-cur", eurT(x.importe)));
    tr.addEventListener("click", () => detalle("cliente", x.cliente_id, lab));
    tb.append(tr);
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); card.append(w);
  ex.addEventListener("click", () => exportarVista(w, `${nue ? "Clientes nuevos" : "Clientes recuperados"} ${P.txt.replace(/\//g, "-")}`));
  if (L.length > max){ const b = el("button","btn small dem-vermas", todo ? "Ver menos" : `Ver más (${L.length - max} restantes)`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }); card.append(b); }
  cont.append(el("p","hint", nue ? "Cliente nuevo: su primera compra (línea con importe positivo, desde 2023) cae dentro del periodo. Su historia se mira completa, sin filtros: un cliente que ya compraba con otro agente no es nuevo."
    : "Cliente recuperado: compra en el periodo, ya había comprado antes y no tenía ninguna compra en los 365 días anteriores al inicio del periodo. «Compraba antes»: lo que compró en los 12 meses anteriores a su última compra antes de volver."));
}

// ================= Cartera =================
// Cartera de pedidos pendientes de servir (hoja CarteraPendiente del mismo Excel; tabla ax.cartera_pendiente).
// Importe = importe pendiente. Vencida = líneas con la fecha de entrega solicitada por el cliente anterior a hoy.
const hoyK = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const mesLab = k => k === "sin" ? "Sin fecha" : `${MESES[+k.slice(5,7) - 1]} ${k.slice(2,4)}`;
const mesLargo = k => k === "sin" ? "sin fecha" : `${MESES[+k.slice(5,7) - 1].toLowerCase()} ${k.slice(0,4)}`;
function tabCartera(box, cont){
  const hoy = hoyK(), carga = (INFO.cargas || []).find(c => c.tipo === "cartera");
  const tit = el("div","dem-tit"); tit.append(el("h2",null,"Cartera pendiente · B10"));
  const fx = el("p"); fx.append(document.createTextNode("Vencida respecto a hoy, "), el("b",null,fec(hoy)), document.createTextNode(carga ? ` · cartera cargada el ${fec(carga.cargado_en.slice(0,10))}` : "")); tit.append(fx);
  const fl = el("div","dem-fil");
  const sf = el("div","seg dem-med"); sf.title = "Fecha con la que se reparten los importes por meses";
  for (const [k, t] of [["entrega","Entrega solicitada"],["pedido","Fecha de pedido"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(S.cfecha === k)); b.addEventListener("click", () => { S.cfecha = k; S.csel = null; render(); }); sf.append(b); }
  fl.append(fld("Meses según", sf));
  cabeceraFiltros(box, tit, fl);
  box.append(cont);

  const p = params();
  const e = cached("car|" + JSON.stringify(p), () => rpc("cartera_lineas", { p }));
  if (e.error){ cont.append(el("p","err-msg","No se ha podido leer la cartera: " + errTxt(e.error) + (/function|does not exist/i.test(errTxt(e.error)) ? ". ¿Está ejecutada la migración 68 en Supabase?" : ""))); return; }
  if (!e.data){ cont.append(el("div","card empty","Cargando la cartera…")); return; }
  const L = e.data.map(x => { const f = S.cfecha === "entrega" ? x.fecha_entrega : x.fecha_pedido;
    return { ...x, imp:+x.importe_pendiente || 0, uds:+x.pendiente || 0, mes: f ? f.slice(0,7) : "sin", venc: !!x.fecha_entrega && x.fecha_entrega < hoy }; });
  for (const x of L) if (x.agente_nombre) NOMBRES.set("grupo|" + x.agente, x.agente_nombre);
  for (const x of L) if (x.cliente_nombre) NOMBRES.set("cliente|" + x.cliente_id, x.cliente_nombre);
  if (!L.length){ cont.append(el("div","card empty","No hay cartera pendiente con estos filtros.")); return; }

  // ----- Etiquetas
  const suma = arr => arr.reduce((s, x) => s + x.imp, 0), ped = arr => new Set(arr.map(x => x.pedido)).size;
  const tot = suma(L), V = L.filter(x => x.venc), PV = L.filter(x => x.fecha_entrega && !x.venc), SF = L.filter(x => !x.fecha_entrega);
  const cli = new Set(L.map(x => x.cliente_id)).size, viejo = L.reduce((m, x) => x.fecha_pedido && (!m || x.fecha_pedido < m) ? x.fecha_pedido : m, null);
  const k = el("div","dem-kpis");
  const kc = (t, v, sub, sel, cls, vcls) => { const c = kpi(t, v, nota(sub), cls, vcls); if (sel){ c.classList.add("dem-kclic"); c.title = "Ver los pedidos"; c.tabIndex = 0; c.addEventListener("click", () => { S.csel = sel; render(); irA(".dem-cped"); }); } return c; };
  k.append(
    kc("Total cartera", eurT(tot), `${nf(ped(L))} pedidos · ${nf(cli)} clientes`, { todo:true }, "dem-k1"),
    kc("Cartera vencida", eurT(suma(V)), `${pctf(tot ? suma(V) / tot : null)} del total · ${nf(ped(V)) || 0} pedidos`, V.length ? { venc:true } : null, null, V.length ? "down" : ""),
    kc("Por vencer", eurT(suma(PV)), `${pctf(tot ? suma(PV) / tot : null)} del total · ${nf(ped(PV)) || 0} pedidos`, PV.length ? { porvencer:true } : null),
    kc("Sin fecha de entrega", eurT(suma(SF)), `${nf(ped(SF)) || 0} pedidos`, SF.length ? { sinfecha:true } : null),
    kc("Pedido más antiguo", viejo ? fec(viejo) : "—", viejo ? `hace ${nf(Math.round((Date.parse(hoy) - Date.parse(viejo)) / 864e5))} días` : ""),
    kc("Retraso medio vencida", V.length ? `${nf(Math.round(V.reduce((s, x) => s + x.imp * (Date.parse(hoy) - Date.parse(x.fecha_entrega)) / 864e5, 0) / (suma(V) || 1)))} días` : "—", "ponderado por importe"),
  );
  cont.append(k);

  // ----- Meses (columnas) presentes en la cartera
  // solo los meses con cartera (los que suman cero no se muestran), por orden, y «Sin fecha» al final si la hay
  const impMes = new Map(); for (const x of L) impMes.set(x.mes, (impMes.get(x.mes) || 0) + x.imp);
  const meses = [...impMes.keys()].filter(m => Math.abs(impMes.get(m)) >= 0.5).sort((a, b) => a === "sin" ? 1 : b === "sin" ? -1 : a < b ? -1 : 1);
  const mesHoy = hoy.slice(0,7), vencM = m => S.cfecha === "entrega" && m !== "sin" && m < mesHoy;
  const porMes = new Map(meses.map(m => [m, impMes.get(m)]));

  // Gráfico por meses (como la evolución mensual de Inicio)
  const g = el("div","dem-g2 dem-g2eq"); cont.append(g);
  const c1 = el("div","card dem-card"); g.append(c1);
  c1.append(el("h3",null,"Cartera por meses"), el("p","dem-sub", S.cfecha === "entrega" ? "Según la fecha de entrega solicitada por el cliente · en rojo, meses ya vencidos" : "Según la fecha en que se hizo el pedido"));
  const max = Math.max(1, ...porMes.values());
  const t1 = el("table","tbl dem-tbl dem-evot"), h1 = el("tr"); h1.append(el("th",null,"Mes"), el("th"), el("th","n","Cartera"), el("th","n","% total"), el("th","n","Pedidos")); t1.createTHead().append(h1);
  const b1 = el("tbody"); t1.append(b1);
  for (const m of meses){
    const v = porMes.get(m), tr = el("tr","dem-fila" + (S.csel && S.csel.mes === m && !S.csel.cli ? " dem-on" : "")); tr.title = "Ver los pedidos de " + mesLargo(m);
    const bc = el("td","dem-bars"), bi = el("i","b1" + (vencM(m) ? " venc" : ""));
    if (!v) bi.style.display = "none"; bi.style.width = Math.max(0, v / max * 100) + "%"; bc.append(bi);
    tr.append(el("td","dem-mes" + (vencM(m) ? " down" : ""), mesLab(m)), bc, el("td","n dem-cur", eurT(v)), el("td","n dem-ant", pctf(tot ? v / tot : null)), el("td","n dem-ant", nf(ped(L.filter(x => x.mes === m)))));
    tr.addEventListener("click", () => { S.csel = { mes:m }; render(); irA(".dem-cped"); }); b1.append(tr);
  }
  const trt = el("tr","dem-tot"); trt.append(el("td",null,"Total"), el("td"), el("td","n dem-cur", eurT(tot)), el("td","n", "100,0 %"), el("td","n", nf(ped(L)))); b1.append(trt);
  const w1 = el("div","dem-evow"); w1.append(t1); c1.append(w1);
  // Al lado: reparto por grupo de cliente (SHOPGROUPID), con % sobre el total y % acumulado
  const c2 = el("div","card dem-card"); g.append(c2);
  c2.append(el("h3",null,"Cartera por grupo de cliente"), el("p","dem-sub","Distribución de la cartera · en rojo, la parte vencida · pulsa para ver sus pedidos"));
  const gm = new Map(); for (const x of L){ const k2 = x.tipo_cliente || ""; const a = gm.get(k2) || { clave:k2, imp:0, venc:0 }; a.imp += x.imp; if (x.venc) a.venc += x.imp; gm.set(k2, a); }
  const GR = [...gm.values()].sort((a, b) => b.imp - a.imp);
  c2.append(tablaGruposCartera(GR, tot, 12));
  if (GR.length > 12){ const bt = el("button","btn small dem-vermas", `Ver todos (${GR.length} grupos)`); bt.type = "button";
    bt.addEventListener("click", () => ventanaGruposCartera(GR, tot)); c2.append(bt); }

  // ----- Matriz: clientes (filas, por cartera descendente) × meses (columnas). Cada cifra se puede pulsar.
  const cm = el("div","card dem-card dem-cmat"); cont.append(cm);
  const hd = el("div","dem-ch"), ht = el("div"); ht.append(el("h3",null,"Cartera por cliente y mes"), el("p","dem-sub",`Clientes ordenados por cartera · ${S.cfecha === "entrega" ? "meses de entrega solicitada" : "meses de pedido"} · pulsa una cifra para ver sus pedidos`));
  const exm = el("button","btn small","Exportar a Excel"); exm.type = "button"; hd.append(ht, exm); cm.append(hd);
  const pc = new Map(); for (const x of L){ let c = pc.get(x.cliente_id); if (!c){ c = { id:x.cliente_id, nombre:x.cliente_nombre, tot:0, venc:0, m:new Map() }; pc.set(x.cliente_id, c); } c.tot += x.imp; if (x.venc) c.venc += x.imp; c.m.set(x.mes, (c.m.get(x.mes) || 0) + x.imp); }
  const CL = [...pc.values()].filter(c => Math.abs(c.tot) >= 0.5).sort((a, b) => b.tot - a.tot), verC = S.verTodo.has("car-cli"), CLv = verC ? CL : CL.slice(0, 25);
  const tm = el("table","tbl fija dem-tbl dem-mat"), hm = el("tr"); hm.append(el("th",null,"Cliente"));
  for (const m of meses){ const th = el("th","n dem-clic" + (vencM(m) ? " down" : ""), mesLab(m)); th.title = "Ver los pedidos de " + mesLargo(m); th.addEventListener("click", () => { S.csel = { mes:m }; render(); irA(".dem-cped"); }); hm.append(th); }
  hm.append(el("th","n cie-acu","Total"), el("th","n","Vencida"), el("th","n","% total"), el("th","n","% acum.")); tm.createTHead().append(hm);
  const bm = el("tbody"); tm.append(bm);
  const esSel = (cid, m) => S.csel && S.csel.cli === cid && S.csel.mes === m;
  let acumC = 0;
  for (const c of CLv){
    acumC += c.tot;
    const tr = el("tr"), tn = el("td","dem-nom dem-clic" + (S.csel && S.csel.cli === c.id && !S.csel.mes ? " dem-on" : ""), `${c.nombre || c.id} (${c.id})`);
    tn.title = "Ver todos sus pedidos"; tn.addEventListener("click", () => { S.csel = { cli:c.id }; render(); irA(".dem-cped"); }); tr.append(tn);
    for (const m of meses){ const v = c.m.get(m); const td = el("td","n" + (v ? " dem-clic" : "") + (esSel(c.id, m) ? " dem-on" : "") + (v && vencM(m) ? " dem-vencc" : ""), v ? eur(v) : "");
      if (v){ td.title = `Ver los pedidos de ${c.nombre || c.id} en ${mesLargo(m)}`; td.addEventListener("click", () => { S.csel = { cli:c.id, mes:m }; render(); irA(".dem-cped"); }); } tr.append(td); }
    tr.append(el("td","n cie-acu", eur(c.tot)), el("td","n" + (c.venc > 0.5 ? " down" : ""), c.venc > 0.5 ? eur(c.venc) : ""),
      el("td","n dem-ant", pctf(tot ? c.tot / tot : null)), el("td","n dem-ant", pctf(tot ? acumC / tot : null)));
    bm.append(tr);
  }
  const tt = el("tr","cie-calc"); tt.append(el("td",null,"Total"));
  for (const m of meses){ const td = el("td","n dem-clic", eur(porMes.get(m))); td.addEventListener("click", () => { S.csel = { mes:m }; render(); irA(".dem-cped"); }); tt.append(td); }
  tt.append(el("td","n cie-acu", eur(tot)), el("td","n" + (suma(V) > 0.5 ? " down" : ""), eur(suma(V))), el("td","n","100,0 %"), el("td","n")); bm.append(tt);
  const wm = el("div","tblwrap cie-wrap dem-matw"); wm.append(tm); cm.append(wm);
  exm.addEventListener("click", () => exportarVista(wm, `Cartera por cliente y mes ${fec(hoy).replace(/\//g, "-")}`));
  if (CL.length > 25){ const bt = el("button","btn small dem-vermas", verC ? "Ver menos" : `Ver todos (${CL.length} clientes)`); bt.type = "button"; bt.addEventListener("click", () => { verC ? S.verTodo.delete("car-cli") : S.verTodo.add("car-cli"); render(); }); cm.append(bt); }

  // ----- Pedidos de lo que se ha pulsado
  if (S.csel) pedidosCartera(cont, L, hoy);
  cont.append(el("p","hint", "Datos de la hoja CarteraPendiente del Excel Diario_Demanda_Cartera (la misma cartera de la ficha del cliente del CRM). Importe = importe pendiente de servir. " +
    "Vencida: líneas cuya fecha de entrega solicitada por el cliente es anterior a hoy. «Meses según» reparte la cartera por la fecha de entrega solicitada o por la fecha del pedido. " +
    "UEN, familia, producto y cliente salen de la línea de cartera; agente, el asignado hoy al cliente (y su Delegado APP); grupo de cliente, país y provincias, del último pedido del cliente en el diario de pedidos."));
}

// Tabla de grupos de cliente de la cartera: barra (vencida en rojo), cartera, % del total, % acumulado y vencida
function tablaGruposCartera(GR, tot, n){
  const vis = n ? GR.slice(0, n) : GR, maxG = Math.max(1, ...GR.map(a => a.imp));
  const t = el("table","tbl dem-tbl dem-rk dem-gcar"), h = el("tr");
  h.append(el("th",null,"Grupo de cliente"), el("th","dem-barh"), el("th","n","Cartera"), el("th","n","% total"), el("th","n","% acum."), el("th","n","Vencida")); t.createTHead().append(h);
  const b = el("tbody"); t.append(b); let ac = 0;
  // el % acumulado cuenta desde el primero aunque solo se vean los n primeros
  for (const a of vis){
    ac += a.imp;
    const tr = el("tr","dem-fila" + (S.csel && S.csel.gr === a.clave ? " dem-on" : "")); tr.title = "Ver sus pedidos";
    const bc = el("td","dem-bar"), tk = el("span","trk"), f = el("i"); f.style.width = (a.imp / maxG * 100) + "%"; tk.append(f);
    if (a.venc > 0){ const fv = el("i","venc"); fv.style.width = (a.venc / maxG * 100) + "%"; tk.append(fv); }
    bc.append(tk);
    tr.append(el("td","dem-nom", etiqueta("tipo_cliente", a.clave)), bc, el("td","n dem-cur", eurT(a.imp)), el("td","n dem-ant", pctf(tot ? a.imp / tot : null)),
      el("td","n dem-ant", pctf(tot ? ac / tot : null)), el("td","n" + (a.venc > 0.5 ? " down" : ""), a.venc > 0.5 ? eurT(a.venc) : "—"));
    tr.addEventListener("click", () => { const d = document.getElementById("dlgDemGr"); if (d) d.close(); S.csel = { gr:a.clave }; render(); irA(".dem-cped"); });
    b.append(tr);
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); return w;
}
function ventanaGruposCartera(GR, tot){
  let dlg = document.getElementById("dlgDemGr"); if (dlg) dlg.remove();
  dlg = el("dialog","cie-dlg dem-dlg dem2"); dlg.id = "dlgDemGr"; dlg.style.maxWidth = "1000px"; document.body.append(dlg);
  const h = el("div","cie-dlgh"); h.append(el("h2",null,`Cartera por grupo de cliente (${GR.length} grupos)`));
  const x = el("button","btn small","Cerrar"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(x);
  const cuerpo = tablaGruposCartera(GR, tot, 0);
  const bar = el("div","cie-dlgbar"), eb = el("button","btn small","Exportar a Excel"); eb.type = "button"; eb.addEventListener("click", () => exportarVista(cuerpo, "Cartera por grupo de cliente")); bar.append(eb);
  dlg.append(h, el("p","sub","Ordenados por cartera, de mayor a menor · pulsa un grupo para ver sus pedidos"), bar, cuerpo);
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal();
}

// Pedidos de la selección (mes, cliente, cliente y mes, agente, vencida…), agrupados por pedido y desplegables
function pedidosCartera(box, L, hoy){
  const s = S.csel;
  const F = L.filter(x => (s.todo || true) && (s.mes == null || x.mes === s.mes) && (s.cli == null || x.cliente_id === s.cli) && (s.ag == null || (x.agente || "") === s.ag) && (s.gr == null || (x.tipo_cliente || "") === s.gr)
    && (!s.venc || x.venc) && (!s.porvencer || (x.fecha_entrega && !x.venc)) && (!s.sinfecha || !x.fecha_entrega));
  const nomCli = s.cli ? (L.find(x => x.cliente_id === s.cli) || {}).cliente_nombre || s.cli : null;
  const partes = [];
  if (s.venc) partes.push("cartera vencida"); if (s.porvencer) partes.push("cartera por vencer"); if (s.sinfecha) partes.push("sin fecha de entrega");
  if (s.ag != null) partes.push("agente " + etiqueta("grupo", s.ag, nombreDe("grupo", s.ag)));
  if (s.gr != null) partes.push("grupo " + etiqueta("tipo_cliente", s.gr));
  if (nomCli) partes.push(`${nomCli} (${s.cli})`);
  if (s.mes) partes.push((S.cfecha === "entrega" ? "entrega en " : "pedidos de ") + mesLargo(s.mes));
  const PE = new Map(); for (const x of F){ let q = PE.get(x.pedido); if (!q){ q = { pedido:x.pedido, su:x.pedido_cliente, cli:x.cliente_id, nom:x.cliente_nombre, fp:x.fecha_pedido, fe:x.fecha_entrega, lin:[], imp:0, venc:false }; PE.set(x.pedido, q); }
    q.lin.push(x); q.imp += x.imp; if (x.venc) q.venc = true; if (x.fecha_entrega && (!q.fe || x.fecha_entrega < q.fe)) q.fe = x.fecha_entrega; }
  // Orden: el que se elija pulsando la cabecera (por defecto, entrega solicitada de la más antigua a la más reciente)
  const ret = q => q.fe && q.fe < hoy ? Math.round((Date.parse(hoy) - Date.parse(q.fe)) / 864e5) : null;
  const CLAVE = { pedido:q => q.pedido || "", su:q => (q.su || "").toLowerCase(), cliente:q => (q.nom || q.cli || "").toLowerCase(), fp:q => q.fp || "",
    fe:q => q.fe || "9999", retraso:q => ret(q) ?? -1, lineas:q => q.lin.length, imp:q => q.imp };
  const o = S.cord || { k:"fe", dir:1 }, fk = CLAVE[o.k] || CLAVE.fe;
  const cmp = (x, y) => typeof x === "string" && typeof y === "string" ? x.localeCompare(y, "es", { numeric:true, sensitivity:"base" }) : x < y ? -1 : x > y ? 1 : 0;
  const P = [...PE.values()].sort((a, b) => cmp(fk(a), fk(b)) * o.dir || b.imp - a.imp);
  const card = el("div","card dem-card dem-cped"); box.append(card);
  const hd = el("div","dem-ch"), ht = el("div");
  ht.append(el("h3",null, "Pedidos" + (partes.length ? ": " + partes.join(" · ") : " en cartera")), el("p","dem-sub", `${nf(P.length) || 0} ${P.length === 1 ? "pedido" : "pedidos"} · ${nf(F.length) || 0} ${F.length === 1 ? "línea" : "líneas"} · ${eurT(F.reduce((a, x) => a + x.imp, 0))} pendientes`));
  const acc = el("div","dem-acc"), ab = el("button","btn small", "Desplegar todos"), ex = el("button","btn small","Exportar a Excel"), xb = el("button","btn small","Cerrar");
  for (const b of [ab, ex, xb]) b.type = "button";
  ab.addEventListener("click", () => { const todos = P.every(q => S.cabiertos.has(q.pedido)); for (const q of P) todos ? S.cabiertos.delete(q.pedido) : S.cabiertos.add(q.pedido); render(); });
  if (P.length && P.every(q => S.cabiertos.has(q.pedido))) ab.textContent = "Agrupar todos";
  xb.addEventListener("click", () => { S.csel = null; render(); });
  acc.append(ab, ex, xb); hd.append(ht, acc); card.append(hd);
  const t = el("table","tbl dem-tbl dem-ped"), hr = el("tr");
  for (const [h, n, k] of [["Pedido",0,"pedido"],["Su pedido",0,"su"],["Cliente",0,"cliente"],["Fecha pedido",1,"fp"],["Entrega solicitada",1,"fe"],["Días de retraso",1,"retraso"],["Líneas",1,"lineas"],["Importe pendiente",1,"imp"]]){
    const th = el("th", (n ? "n " : "") + "dem-ord" + (o.k === k ? " on" : ""), h + (o.k === k ? (o.dir > 0 ? " ▲" : " ▼") : ""));
    th.title = "Ordenar por " + h.toLowerCase(); th.setAttribute("role","button"); th.tabIndex = 0;
    // primera pulsación: textos de la A a la Z y cifras de mayor a menor; la siguiente, al revés
    const go = () => { S.cord = o.k === k ? { k, dir:-o.dir } : { k, dir: n && k !== "fp" && k !== "fe" ? -1 : 1 }; render(); };
    th.addEventListener("click", go); th.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " "){ ev.preventDefault(); go(); } });
    hr.append(th);
  }
  t.createTHead().append(hr); const tb = el("tbody"); t.append(tb);
  const max = 60, todo = S.verTodo.has("car-ped"), vis = todo ? P : P.slice(0, max);
  for (const q of vis){
    const ab2 = S.cabiertos.has(q.pedido), tr = el("tr","dem-fila dem-pcab" + (q.venc ? " dem-pvenc" : ""));
    const tg = el("button","pto-tog", ab2 ? "▾" : "▸"); tg.type = "button";
    const td0 = el("td","dem-nom"); td0.append(tg, document.createTextNode(q.pedido || "(sin pedido)"));
    const rq = ret(q);
    tr.append(td0, el("td",null, q.su || ""), el("td",null, `${q.nom || q.cli} (${q.cli})`), el("td","n", fec(q.fp)), el("td","n" + (q.venc ? " down" : ""), q.fe ? fec(q.fe) : "sin fecha"),
      el("td","n" + (rq ? " down" : ""), rq ? nf(rq) : ""), el("td","n", nf(q.lin.length)), el("td","n dem-cur", eur(q.imp)));
    tr.addEventListener("click", () => { ab2 ? S.cabiertos.delete(q.pedido) : S.cabiertos.add(q.pedido); render(); });
    tb.append(tr);
    if (ab2) for (const x of q.lin.sort((a, b) => (+a.linea || 0) - (+b.linea || 0))){
      const tl = el("tr","dem-plin");
      tl.append(el("td","dem-nom", `${x.articulo_id || ""}`), el("td",null, x.descripcion || ""), el("td",null, [x.familia, x.producto].filter(Boolean).join(" · ")), el("td","n", ""),
        el("td","n" + (x.venc ? " down" : ""), x.fecha_entrega ? fec(x.fecha_entrega) : "sin fecha"), el("td","n", ""), el("td","n", `${nf(x.uds) || 0} uds`), el("td","n", eur(x.imp)));
      tb.append(tl);
    }
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); card.append(w);
  ex.addEventListener("click", () => exportarVista(w, `Pedidos en cartera ${partes.join(" ").slice(0, 60)}`));
  if (P.length > max){ const b = el("button","btn small dem-vermas", todo ? "Ver menos" : `Ver todos (${P.length} pedidos)`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete("car-ped") : S.verTodo.add("car-ped"); render(); }); card.append(b); }
  if (!P.length) card.append(el("p","hint","No hay pedidos en esta selección."));
}

// ---------- Detalle: evolución mensual de un agente, grupo, cliente, UEN o familia (diseño de Cierres) ----------
async function detalle(fk, clave, lab, extra, opt){
  const conUds = fk === "producto" || prodSel();
  DLG_UDS = conUds ? S.med === "uds" : false;
  const Y = (opt && opt.Y) || periodo().Y, Yp = Y - 1, U = INFO.hasta, actual = Y === +U.slice(0,4), H = actual ? +U.slice(5,7) : 12;
  const parcial = actual && +U.slice(8,10) < diasMes(Y, H), tipo = ETIQ_F[fk] || "";
  let dlg = document.getElementById("dlgDemDet"); if (dlg) dlg.remove();
  dlg = el("dialog","cie-dlg dem-dlg"); dlg.id = "dlgDemDet"; dlg.style.maxWidth = "1400px"; document.body.append(dlg);
  const h = el("div","cie-dlgh"); h.append(el("h2",null, `${tipo}: ${lab}`)); const x = el("button","btn small","Cerrar"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(x);
  const otros = Object.entries(params()).filter(([k]) => k !== fk);
  const sub = el("p","sub"); dlg.append(h, sub);
  const ponSub = () => { sub.textContent = `${UDS() ? "Unidades pedidas" : "Pedidos (€)"} de ${Y} frente a ${Yp}${actual ? ` (hasta el ${fec(U).slice(0,5)})` : ""}` + (otros.length ? " · con los filtros del cuadro" : ""); };
  ponSub();
  const bar = el("div","cie-dlgbar"), cuerpo = el("div");
  const fb = el("button","btn small", !S.f[fk] ? "" : S.f[fk].length === 1 && S.f[fk][0] === clave ? "Quitar el filtro del cuadro" : "Filtrar el cuadro por " + minus(tipo)); fb.type = "button";
  fb.addEventListener("click", () => { S.f[fk] = S.f[fk].length === 1 && S.f[fk][0] === clave ? [] : [clave]; dlg.close(); render(); });
  const eb = el("button","btn small","Exportar a Excel"); eb.type = "button"; eb.addEventListener("click", () => exportarVista(cuerpo, `${tipo} ${lab} ${UDS() ? "unidades " : ""}${Y} frente a ${Yp}`));
  if (S.f[fk]) bar.append(fb); bar.append(eb);
  let pintar = () => {};
  if (conUds){ const md = el("div","seg dem-med");
    for (const [k, t] of [[false,"Importe (€)"],[true,"Unidades"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(DLG_UDS === k));
      b.addEventListener("click", () => { DLG_UDS = k; for (const x of md.children) x.setAttribute("aria-pressed", String(x === b)); ponSub(); pintar(); }); md.append(b); }
    bar.prepend(md); }
  dlg.append(bar, cuerpo);
  dlg.addEventListener("close", () => { DLG_UDS = null; dlg.remove(); });
  cuerpo.append(el("div","card empty","Calculando…")); dlg.showModal();
  let rows;
  try { rows = await rpc("demanda_serie", { p:{ ...params(), ...(extra || {}), [fk]:[clave], anios:[Y, Yp], hasta: actual ? U.slice(5) : "" }, gran:"mes" }); }
  catch(e){ cuerpo.textContent = ""; cuerpo.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e))); return; }
  pintar = () => {
    const a = Array(13).fill(0), b = Array(13).fill(0);
    for (const r of rows){ if (+r.anio === Y) a[+r.periodo] = valSerie(r); else if (+r.anio === Yp) b[+r.periodo] = valSerie(r); }
    cuerpo.textContent = "";
    cuerpo.append(graficoComparativo(a, b, Y, Yp, H, parcial), tablaCierres(a, b, Y, Yp, H, parcial, false), el("h3","cie-h3", `Acumulado desde enero: ${Y} frente a ${Yp}`), tablaCierres(a, b, Y, Yp, H, parcial, true));
    if (parcial) cuerpo.append(el("p","hint", `* Mes en curso: comparado con el mismo tramo de días de ${Yp} (hasta el día ${+U.slice(8,10)}).`));
  };
  pintar();
  if (fk === "cliente" && CTAS.get(clave) > 1) cuentasAgrupadas(dlg, clave);
}

// La misma ventana para otros módulos (Presupuesto de ventas): se abre enseguida y se pinta cuando llegan los datos.
// rows: [{ anio, mes, imp }] del año Y y el anterior; hasta: último día con pedidos del año Y (el anterior viene ya hasta ese día)
export function ventanaMeses(titulo){
  let dlg = document.getElementById("dlgDemDet"); if (dlg) dlg.remove();
  dlg = el("dialog","cie-dlg dem-dlg"); dlg.id = "dlgDemDet"; dlg.style.maxWidth = "1400px"; document.body.append(dlg); DLG_UDS = false;
  const h = el("div","cie-dlgh"), x = el("button","btn small","Cerrar"), sub = el("p","sub"), bar = el("div","cie-dlgbar"), cuerpo = el("div"); x.type = "button"; x.addEventListener("click", () => dlg.close()); h.append(el("h2",null,titulo), x);
  cuerpo.append(el("div","card empty","Calculando…")); dlg.append(h, sub, bar, cuerpo); dlg.addEventListener("close", () => { DLG_UDS = null; dlg.remove(); }); dlg.showModal();
  return { error(t){ cuerpo.textContent = ""; cuerpo.append(el("p","err-msg",t)); },
    pinta(rows, Y, hasta){
      const Yp = Y - 1, H = +hasta.slice(5,7), parcial = +hasta.slice(8,10) < diasMes(Y, H), a = Array(13).fill(0), b = Array(13).fill(0);
      for (const r of rows) (+r.anio === Y ? a : b)[+r.mes] += +r.imp || 0;
      const fin = H === 12 && !parcial; sub.textContent = `Pedidos (€) de ${Y} frente a ${Yp}${fin ? "" : ` (hasta el ${fec(hasta).slice(0,5)})`}`;
      const eb = el("button","btn small","Exportar a Excel"); eb.type = "button"; eb.addEventListener("click", () => exportarVista(cuerpo, `${titulo} ${Y} frente a ${Yp}`)); bar.append(eb); cuerpo.textContent = "";
      cuerpo.append(graficoComparativo(a, b, Y, Yp, H, parcial), tablaCierres(a, b, Y, Yp, H, parcial, false), el("h3","cie-h3", `Acumulado desde enero: ${Y} frente a ${Yp}`), tablaCierres(a, b, Y, Yp, H, parcial, true));
      if (parcial) cuerpo.append(el("p","hint", `* Mes en curso: comparado con el mismo tramo de días de ${Yp} (hasta el día ${+hasta.slice(8,10)}).`)); } };
}

// Detalle de un cliente con varias cuentas: compras de cada cuenta por año
async function cuentasAgrupadas(dlg, principal){
  const box = el("div","card dem-card"); box.append(el("h3","cie-h3","Cuentas agrupadas de este cliente"), el("p","dem-sub","Pedidos de cada cuenta de AX por año (Comercial › Maestro datos › Clientes agrupados). Arriba, la suma de todas."));
  dlg.append(box);
  const r = await sb.schema("comercial").rpc("demanda_cuentas", { principal });
  if (r.error){ box.append(el("p","err-msg","No se han podido leer las cuentas: " + errTxt(r.error))); return; }
  const rows = r.data || [], anios = [...new Set(rows.map(x => +x.anio))].sort(), C = new Map();
  for (const x of rows){ if (!C.has(x.cliente_id)) C.set(x.cliente_id, { id:x.cliente_id, nom:x.nombre, pri:x.primera, ult:x.ultima, v:{} });
    const o = C.get(x.cliente_id); o.v[x.anio] = +x.importe; if (x.primera && (!o.pri || x.primera < o.pri)) o.pri = x.primera; if (x.ultima && (!o.ult || x.ultima > o.ult)) o.ult = x.ultima; }
  const t = el("table","tbl cie-tbl cie-estrecha"), h = el("tr");
  for (const x of ["Cuenta","Nombre","Primera compra","Última compra", ...anios.map(String)]) h.append(el("th", /^\d{4}$/.test(x) || /compra/.test(x) ? "n" : null, x));
  t.createTHead().append(h); const tb = el("tbody"); t.append(tb);
  for (const o of [...C.values()].sort((a, b) => String(b.ult || "").localeCompare(String(a.ult || "")))){
    const tr = el("tr"); tr.append(el("td",null, o.id + (o.id === principal ? " (principal)" : "")), el("td",null, o.nom || ""), el("td","n", fec(o.pri)), el("td","n", fec(o.ult)));
    for (const a of anios) tr.append(el("td","n", o.v[a] ? eur(o.v[a]) : "")); tb.append(tr);
  }
  const w = el("div","tblwrap cie-wrap"); w.append(t); box.append(w);
}
// Tabla con el formato de Cierres: meses en columnas; año, año anterior y variaciones en € y %
// ---------- Gráfico de los comparativos: mensual (barras) y acumulado (líneas) en dos paneles con los mismos meses ----------
// Cada panel tiene su propia escala (así el acumulado no aplasta las barras). Al pasar el ratón por un mes se ve el importe.
// La usa también Análisis facturación (o.uds: en unidades).
export function graficoComparativo(a, b, Y, Yp, H, parcial, o){
  const C1 = "var(--dem-azul, #7A1F2B)", C0 = "#B9B2AB", INK = "var(--ink-2, #555)", GRID = "var(--line, #E6E1DB)";
  const uds = o ? o.uds : UDS(), un = uds ? " uds" : " €";
  const W = 980, L = 70, R = 24, pw = W - L - R, n = H, cw = pw / n, meses = Array.from({ length:n }, (_, i) => i + 1);
  const ca = [], cb = []; let sa = 0, sb = 0; for (const m of meses){ sa += a[m] || 0; sb += b[m] || 0; ca[m] = sa; cb[m] = sb; }
  const kf = v => { const x = Math.abs(v); return x >= 1e6 ? (v/1e6).toLocaleString("es-ES",{ maximumFractionDigits:2 }) + " M" : x >= 1e3 ? Math.round(v/1e3).toLocaleString("es-ES") + " k" : Math.round(v).toLocaleString("es-ES"); };
  const eje = max => { const p = Math.pow(10, Math.floor(Math.log10(max || 1))), q = max / p, st = (q <= 2 ? 0.5 : q <= 5 ? 1 : 2) * p; return { paso:st, top:Math.max(st, Math.ceil(max / st) * st) }; };
  const mB = eje(Math.max(1, ...meses.map(m => Math.max(a[m] || 0, b[m] || 0)))), mC = eje(Math.max(1, ca[n], cb[n]));
  const txt = (x, y, t, an = "middle", ex = "") => `<text x="${x}" y="${y}" text-anchor="${an}" font-size="11" fill="${INK}" ${ex}>${t}</text>`;
  const t1 = 34, h1 = 170, t2 = t1 + h1 + 56, h2 = 150, alto = t2 + h2 + 30;
  let s = "";
  // panel mensual
  const yb = v => t1 + h1 - (Math.max(0, v) / mB.top) * h1;
  for (let v = 0; v <= mB.top + 1e-9; v += mB.paso) s += `<line x1="${L}" x2="${L + pw}" y1="${yb(v)}" y2="${yb(v)}" stroke="${GRID}"/>` + txt(L - 8, yb(v) + 4, kf(v), "end");
  const bw = Math.min(22, (cw - 10) / 2);
  for (const m of meses){ const cx = L + (m - 0.5) * cw, op = parcial && m === n ? ' opacity="0.55"' : "";
    s += `<rect x="${cx - bw - 1}" y="${yb(b[m] || 0)}" width="${bw}" height="${t1 + h1 - yb(b[m] || 0)}" rx="3" fill="${C0}"${op}/>`;
    s += `<rect x="${cx + 1}" y="${yb(a[m] || 0)}" width="${bw}" height="${t1 + h1 - yb(a[m] || 0)}" rx="3" fill="${C1}"${op}/>`;
    s += txt(cx, t1 + h1 + 16, MESES[m - 1] + (parcial && m === n ? "*" : "")); }
  s += `<line x1="${L}" x2="${L + pw}" y1="${t1 + h1}" y2="${t1 + h1}" stroke="${INK}"/>` + txt(L, t1 - 14, "Mensual", "start", 'font-weight="700"');
  // panel acumulado
  const yc = v => t2 + h2 - (Math.max(0, v) / mC.top) * h2;
  for (let v = 0; v <= mC.top + 1e-9; v += mC.paso) s += `<line x1="${L}" x2="${L + pw}" y1="${yc(v)}" y2="${yc(v)}" stroke="${GRID}"/>` + txt(L - 8, yc(v) + 4, kf(v), "end");
  const pts = arr => meses.map(m => `${L + (m - 0.5) * cw},${yc(arr[m])}`).join(" ");
  s += `<polyline points="${pts(cb)}" fill="none" stroke="${C0}" stroke-width="2.5" stroke-dasharray="6 4"/><polyline points="${pts(ca)}" fill="none" stroke="${C1}" stroke-width="2.5"/>`;
  for (const m of meses){ const x = L + (m - 0.5) * cw;
    s += `<circle cx="${x}" cy="${yc(cb[m])}" r="4" fill="#fff" stroke="${C0}" stroke-width="2"/><circle cx="${x}" cy="${yc(ca[m])}" r="4" fill="${C1}" stroke="#fff" stroke-width="1.5"/>`;
    s += txt(x, t2 + h2 + 18, MESES[m - 1] + (parcial && m === n ? "*" : "")); }
  s += txt(L, t2 - 14, "Acumulado desde enero", "start", 'font-weight="700"');
  s += txt(L + (n - 0.5) * cw, yc(ca[n]) - 10, `${Y}: ${kf(ca[n])}${un}`, "end", 'font-weight="700"') + txt(L + (n - 0.5) * cw - 8, Math.min(yc(cb[n]) + 20, t2 + h2 - 6), `${Yp}: ${kf(cb[n])}${un}`, "end");
  // zonas sensibles al ratón: una columna por mes y panel
  for (const m of meses){ const x = L + (m - 1) * cw;
    s += `<rect class="dem-hit" data-m="${m}" data-k="m" x="${x}" y="${t1}" width="${cw}" height="${h1}" fill="transparent"/>`;
    s += `<rect class="dem-hit" data-m="${m}" data-k="c" x="${x}" y="${t2}" width="${cw}" height="${h2}" fill="transparent"/>`; }
  const lg = `<g transform="translate(${L + pw - 420},8)"><rect width="14" height="10" rx="2" fill="${C1}"/>${txt(20,9,`${Y} (barras)`,"start")}<rect x="100" width="14" height="10" rx="2" fill="${C0}"/>${txt(120,9,`${Yp} (barras)`,"start")}<line x1="200" x2="222" y1="5" y2="5" stroke="${C1}" stroke-width="2.5"/>${txt(228,9,`${Y} acumulado`,"start")}<line x1="312" x2="334" y1="5" y2="5" stroke="${C0}" stroke-width="2.5" stroke-dasharray="6 4"/>${txt(340,9,`${Yp} acumulado`,"start")}</g>`;
  const w = el("div","dem-graf");
  w.innerHTML = `<svg viewBox="0 0 ${W} ${alto}" width="100%" role="img" aria-label="Gráfico: ${Y} frente a ${Yp}, mensual y acumulado (los datos están en las tablas de debajo)" style="max-width:${W}px;display:block">${lg}${s}</svg>`;
  // ventanita con los importes del mes
  const tip = el("div","dem-tip"); tip.hidden = true; w.append(tip);
  const fmtv = v => uds ? `${nf(v) || 0} uds` : eurT(v);
  w.addEventListener("mousemove", ev => {
    const r = ev.target.closest && ev.target.closest(".dem-hit"); if (!r){ tip.hidden = true; return; }
    const m = +r.dataset.m, ac = r.dataset.k === "c", va = ac ? ca[m] : (a[m] || 0), vb = ac ? cb[m] : (b[m] || 0), v = varf(va, vb);
    tip.innerHTML = ""; tip.append(el("b",null, ac ? `Acumulado a fin de ${MESES[m - 1].toLowerCase()}` : MESES_L[m - 1] + (parcial && m === n ? " (hasta el día de hoy)" : "")));
    for (const [yy, vv, c] of [[Y, va, "c1"], [Yp, vb, "c0"]]){ const d = el("div"); d.append(el("i", c), document.createTextNode(`${yy}: ${fmtv(vv)}`)); tip.append(d); }
    if (v != null) tip.append(el("div", clsV(v), `Variación: ${(va - vb > 0 ? "+" : "")}${fmtv(va - vb)} (${(v > 0 ? "+" : "")}${pctf(v)})`));
    tip.hidden = false;
    const bx = w.getBoundingClientRect(); let x = ev.clientX - bx.left + 14, y = ev.clientY - bx.top + 14;
    if (x + 240 > bx.width) x = ev.clientX - bx.left - 250; tip.style.left = x + "px"; tip.style.top = y + "px";
  });
  w.addEventListener("mouseleave", () => { tip.hidden = true; });
  return w;
}

export function tablaCierres(a, b, Y, Yp, H, parcial, acum, o){
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const celda = (v, fmt, extra) => { let txt = "", c = "n" + (extra || "");
    if (v == null || !isFinite(v)) txt = "";
    else if (fmt === "var"){ txt = (v > 0 ? "+" : "") + pctf(v); if (Math.abs(v) >= 0.0005) c += v > 0 ? " up" : " down"; }
    else if (fmt === "dif"){ txt = Math.abs(v) >= 0.5 ? (v > 0 ? "+" : "") + eur(v) : ""; if (Math.abs(v) >= 0.5) c += v > 0 ? " up" : " down"; }
    else txt = eur(v);
    return el("td", c, txt); };
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-estrecha"); w.append(t);
  const hr = el("tr"); hr.append(el("th",null, acum ? "Acumulado a fin de" : (o ? o.uds : UDS()) ? "Unidades" : (o && o.lab) || "Pedidos (€)"));
  for (const m of meses) hr.append(el("th","n", MESES[m - 1] + (parcial && m === H ? "*" : "")));
  hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  const serie = v => { const o = Array(13).fill(null); let s = 0; for (const m of meses){ s += v[m]; o[m] = acum ? s : v[m]; } return o; };
  const sa = serie(a), sb_ = serie(b), ta = meses.reduce((s, m) => s + a[m], 0), tb_ = meses.reduce((s, m) => s + b[m], 0);
  const fila = (lab, vals, tot, cls, fmt) => { const tr = el("tr", cls); tr.append(el("td",null,lab)); for (const m of meses) tr.append(celda(vals[m], fmt)); tr.append(celda(tot, fmt, " cie-acu")); tb.append(tr); };
  fila(String(Y), sa, ta, "wk"); fila(String(Yp), sb_, tb_, "wk");
  fila(o && o.uds ? "Variación (uds)" : "Variación (€)", sa.map((v, i) => v == null ? null : v - sb_[i]), ta - tb_, null, "dif");
  fila("Variación (%)", sa.map((v, i) => v == null ? null : varf(v, sb_[i])), varf(ta, tb_), null, "var");
  return w;
}

/* ---------------- Carga del Excel (la misma de siempre: pedidos del año y cartera pendiente) ---------------- */
function cargaBox(box, abierto){
  if (!puedeEd()) return;
  const d = el("details","card cargas"); d.style.marginTop = "18px"; if (abierto) d.open = true;
  d.append(el("summary",null,"Actualizar datos (fichero Diario_Demanda_Cartera de AX)"));
  d.append(el("p","hint","Elige el Excel de un año. Se sustituyen todas las líneas de ese año y, si el fichero trae la hoja CarteraPendiente, también la cartera pendiente (la que se ve en la ficha del cliente del CRM). El fichero es grande: la lectura puede tardar unos segundos."));
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm";
  const msg = el("p","hint");
  inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], msg, inp)); });
  d.append(inp, msg);
  if (INFO && INFO.cargas.length){ const ul = el("ul"); ul.style.cssText = "font-size:13px;color:var(--ink-2)"; for (const c of INFO.cargas.slice(0,6)) ul.append(el("li",null,`${c.tipo === "cartera" ? "Cartera" : "Pedidos " + c.periodo}: ${c.fichero}, cargado el ${dLong(parseKey(c.cargado_en.slice(0,10)))}`)); d.append(ul); }
  box.append(d);
}
const Sx = v => { if (v == null) return null; const s = String(v).trim(); return s && !["nan","Error","#N/A","None"].includes(s) ? s : null; };
const N = v => { if (v == null || v === "") return null; const x = typeof v === "number" ? v : Number(String(v).replace(",", ".")); return isFinite(x) ? x : null; };
// Columna del CP de la dirección de entrega (DELIVERYZIPCODE). Solo se envía si el Excel la trae: así la carga
// sigue funcionando con los ficheros sin esa columna (y antes de ejecutar la migración 66).
const colCP = filas => filas.length ? Object.keys(filas[0]).find(k => /^(DELIVERYZIPCODE|CP ENV[IÍ]O|ZIPCODE ENV[IÍ]O)$/i.test(String(k).trim())) : null;
const conCP = (o, r, c) => { if (c) o.cp_envio = Sx(r[c]); return o; };
const TS = v => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); if (isNaN(d)) return null; const p = n => String(n).padStart(2,"0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; pasoEspera(t); };
  let paso = "leer el fichero", nuevaCarga = null, y = null;
  try{
    set("Leyendo el fichero…"); inp.disabled = true;
    // solo las dos hojas que se usan: el fichero completo pesa mucho y puede agotar la memoria del navegador
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array", cellDates:true, cellFormula:false, sheets:["AC.Pedidos","CarteraPendiente","ClienteConPais"] });
    const ws = wb.Sheets["AC.Pedidos"]; if (!ws) throw new Error("El fichero no tiene la hoja AC.Pedidos.");
    const R = XLSX.utils.sheet_to_json(ws, { defval:null, raw:true }).filter(r => r.CREATEDDATETIME && !isNaN(new Date(r.CREATEDDATETIME)));
    if (!R.length) throw new Error("La hoja AC.Pedidos no tiene líneas con fecha.");
    const cuenta = {}; for (const r of R){ const a = new Date(r.CREATEDDATETIME).getFullYear(); cuenta[a] = (cuenta[a] || 0) + 1; }
    y = +Object.entries(cuenta).sort((a,b) => b[1] - a[1])[0][0];   // el año con más líneas (no el máximo: una fecha errónea no cambia el año)
    const otros = Object.entries(cuenta).filter(([a]) => +a !== y), cCP = colCP(R);
    const rows = R.filter(r => new Date(r.CREATEDDATETIME).getFullYear() === y).map(r => conCP({ anio_fichero:y, fecha:TS(r.CREATEDDATETIME), pedido:Sx(r.SALESID), linea:N(r.LINENUM), articulo_id:Sx(r.ITEMID), config_id:Sx(r.CONFIGID), talla_id:Sx(r.INVENTSIZEID),
      ancho:N(r.BANWIDTH), alto:N(r.BANHEIGHT), descripcion:Sx(r.NAME), cliente_id:Sx(r.CUSTACCOUNT), cliente_nombre:Sx(r.SALESNAME), cantidad:N(r.QTYORDERED), importe:N(r.LINEAMOUNT), moneda:Sx(r.CURRENCYCODE),
      grupo_comercial:Sx(r.SALESGROUP), grupo_comercial_nombre:Sx(r["Desc. SALESGROUP"]), pedido_cliente:Sx(r.PURCHORDERFORMNUM), modo_entrega:Sx(r.DLVMODE), provincia_envio_cod:Sx(r.DELIVERYCOUNTY),
      pais_envio_cod:Sx(r.DELIVERYCOUNTRYREGIONID), uen:Sx(r.UEN), familia:Sx(r.FAMILIA), producto:Sx(r.PRODUCTO), articulo_nombre:Sx(r.ITEMNAME), origen:Sx(r.ORIGEN), zona:Sx(r.Zona),
      pais:Sx(r.PAIS) ? Sx(r.PAIS).toUpperCase() : null, provincia_envio:Sx(r["PROVINCIA ENVIO"]), tipo_cliente:Sx(r.SHOPGROUPID), cliente_alta:TS(r["DATECREATED CUSTOMER"]), delegado:Sx(r.Delegados ?? r.Delegado),
      provincia_cliente:Sx(r["PROVINCIA cliente"]), top:String(r.TOP) === "1" }, r, cCP));
    const imp = Math.round(rows.reduce((s,r) => s + (r.importe || 0), 0)*100)/100;
    const ultima = rows.reduce((m,r) => r.fecha > m ? r.fecha : m, "");
    if (!confirm(`El fichero tiene ${rows.length.toLocaleString("es-ES")} líneas de ${y} hasta el ${ultima.slice(8,10)}/${ultima.slice(5,7)}/${ultima.slice(0,4)} (${fmtM(imp,"EUR",0)}).` +
      (otros.length ? `\n\nSe ignoran ${otros.map(([a,n]) => `${n} líneas de ${a}`).join(", ")}, porque el fichero es de ${y}.` : "") +
      `\n\nSe sustituirán los datos de ${y}. ¿Continuar?`)){ set(""); inp.disabled = false; inp.value = ""; return; }
    paso = "registrar la carga";
    const c = await sb.schema("core").from("cargas").insert({ tipo:"pedidos_venta", fichero:file.name, periodo:String(y), filas:rows.length, importe_total:imp, fecha_datos:new Date(file.lastModified || Date.now()).toISOString(), notas:"Carga desde la app" }).select("id").single();
    if (c.error) throw c.error; nuevaCarga = c.data.id;
    // 1) se guardan primero las líneas nuevas (si algo falla, los datos anteriores siguen intactos)
    paso = "guardar las líneas nuevas";
    for (let i = 0; i < rows.length; i += 500){ set(`Guardando líneas ${(i+1).toLocaleString("es-ES")}–${Math.min(i+500, rows.length).toLocaleString("es-ES")} de ${rows.length.toLocaleString("es-ES")}…`);
      const r = await sb.schema("ax").from("pedidos_venta_diario").insert(rows.slice(i, i+500).map(x => Object.assign({ carga_id:nuevaCarga }, x))); if (r.error) throw r.error; }
    // 2) después se borran las anteriores de ese año, mes a mes (un único borrado de todo el año puede superar el tiempo máximo)
    paso = "borrar las líneas anteriores";
    for (let m = 1; m <= 12; m++){ set(`Borrando los datos anteriores de ${y}: mes ${m} de 12…`);
      const d = await sb.schema("ax").from("pedidos_venta_diario").delete().eq("anio_fichero", y).eq("anio", y).eq("mes", m).neq("carga_id", nuevaCarga); if (d.error) throw d.error; }
    const d0 = await sb.schema("ax").from("pedidos_venta_diario").delete().eq("anio_fichero", y).neq("carga_id", nuevaCarga); if (d0.error) throw d0.error;
    nuevaCarga = null;   // a partir de aquí ya no se deshace: los pedidos están cargados
    paso = "actualizar el resumen mensual"; set(`Actualizando el resumen mensual de ${y}…`);
    { const rr = await sb.schema("comercial").rpc("demanda_mes_refrescar", { p_anio:y }); if (rr.error){ console.error(rr.error); toast("No se ha podido actualizar el resumen mensual (¿falta la migración 71?). El resto de la carga sigue."); } }
    const wc = wb.Sheets["CarteraPendiente"];
    if (wc){
      paso = "actualizar la cartera pendiente";
      const K = XLSX.utils.sheet_to_json(wc, { defval:null, raw:true }).filter(r => r.SALESID), kCP = colCP(K);
      const kr = K.map(r => conCP({ lote:Sx(r.INVENTTRANSID), pedido:Sx(r.SALESID), cliente_nombre:Sx(r.SALESNAME), cliente_id:Sx(r.CUSTACCOUNT), linea:N(r.LINENUM), articulo_id:Sx(r.ITEMID), config_id:Sx(r.CONFIGID), talla_id:Sx(r.INVENTSIZEID),
        descripcion:Sx(r.NAME), almacen:Sx(r.INVENTLOCATIONID), cantidad:N(r.SALESQTY), pendiente:N(r.REMAINSALESPHYSICAL), precio:N(r.SALESPRICE), dto:N(r.LINEDISC), dto_pct:N(r.LINEPERCENT), importe:N(r.LINEAMOUNT),
        moneda:Sx(r.CURRENCYCODE), fecha_pedido:TS(r.CREATEDDATETIME), fecha_entrega_solicitada: r.RECEIPTDATEREQUESTED && TS(r.RECEIPTDATEREQUESTED) ? TS(r.RECEIPTDATEREQUESTED).slice(0,10) : null, grupo_comercial:Sx(r.SALESGROUP),
        grupo_comercial_nombre:Sx(r["Desc. SALESGROUP"]), pedido_cliente:Sx(r.PURCHORDERFORMNUM), provincia_envio_cod:Sx(r.DELIVERYCOUNTY), pais_envio_cod:Sx(r.DELIVERYCOUNTRYREGIONID),
        importe_pendiente:N(r["REMAIN LINEAMOUNT"]), uen:Sx(r.UEN), familia:Sx(r.FAMILIA), producto:Sx(r.PRODUCTO), articulo_nombre:Sx(r.ITEMNAME), origen:Sx(r.Origen) }, r, kCP));
      set("Actualizando la cartera pendiente…");
      const cc = await sb.schema("core").from("cargas").insert({ tipo:"cartera", fichero:file.name, periodo:String(y), filas:kr.length, fecha_datos:new Date(file.lastModified || Date.now()).toISOString(), notas:"Carga desde la app" }).select("id").single(); if (cc.error) throw cc.error;
      for (let i = 0; i < kr.length; i += 500){ const r = await sb.schema("ax").from("cartera_pendiente").insert(kr.slice(i, i+500).map(x => Object.assign({ carga_id:cc.data.id }, x))); if (r.error) throw r.error; }
      const dc = await sb.schema("ax").from("cartera_pendiente").delete().neq("carga_id", cc.data.id); if (dc.error) throw dc.error;
    }
    // Agente asignado a cada cliente (hoja ClienteConPais): se sustituye entera
    const wa = wb.Sheets["ClienteConPais"]; let nAg = 0;
    if (wa){
      paso = "actualizar el agente de los clientes";
      const A0 = XLSX.utils.sheet_to_json(wa, { defval:null, raw:true });
      const cols = A0.length ? Object.keys(A0[0]) : [];
      const col = re => cols.find(c => re.test(String(c).trim()));   // cabeceras por nombre, sin depender de la posición
      const cAcc = col(/^ACCOUNT/i), cAg = col(/^SALESGROUP$/i), cAgN = col(/^NAME_SALESGROUP$/i), cRep = col(/^SALESREP$/i), cShop = col(/^SHOPGROUPID$/i),
            cPais = col(/^NAME2$/i), cAmb = col(/^DESCRIPCI/i), cProv = col(/^PROVINCIA/i);
      if (!cAcc || !cAg) throw new Error("la hoja ClienteConPais no tiene las columnas ACCOUNTNUM y SALESGROUP");
      const vistos = new Set(), ar = [];
      for (const r of A0){ const id = Sx(r[cAcc]); if (!id || vistos.has(id)) continue; vistos.add(id);
        ar.push({ cliente_id:id, agente:Sx(r[cAg]), agente_nombre:cAgN ? Sx(r[cAgN]) : null, comercial:cRep ? Sx(r[cRep]) : null, tipo_cliente:cShop ? Sx(r[cShop]) : null,
          pais:cPais && Sx(r[cPais]) ? Sx(r[cPais]).toUpperCase() : null, ambito:cAmb ? Sx(r[cAmb]) : null, provincia:cProv ? Sx(r[cProv]) : null }); }
      if (ar.length){
        set("Actualizando el agente de los clientes…");
        const ca = await sb.schema("core").from("cargas").insert({ tipo:"clientes_agente", fichero:file.name, periodo:String(y), filas:ar.length, fecha_datos:new Date(file.lastModified || Date.now()).toISOString(), notas:"Carga desde la app" }).select("id").single(); if (ca.error) throw ca.error;
        for (let i = 0; i < ar.length; i += 500){ const r = await sb.schema("ax").from("clientes_agente").upsert(ar.slice(i, i+500).map(x => Object.assign({ carga_id:ca.data.id }, x)), { onConflict:"cliente_id" }); if (r.error) throw r.error; }
        const da = await sb.schema("ax").from("clientes_agente").delete().neq("carga_id", ca.data.id); if (da.error) throw da.error;
        nAg = ar.length;
      }
    }
    set(`Hecho: ${rows.length.toLocaleString("es-ES")} líneas de ${y} cargadas${wc ? ", cartera pendiente actualizada" : ""}${nAg ? ` y agente de ${nAg.toLocaleString("es-ES")} clientes` : ""}.`); toast("Datos de la demanda actualizados");
    limpiarCache(); render();
  } catch(e){
    console.error(e);
    // si falló al guardar las líneas nuevas, se quitan las que llegaron a entrar para no duplicar
    if (nuevaCarga){ for (let m = 1; m <= 12; m++) await sb.schema("ax").from("pedidos_venta_diario").delete().eq("carga_id", nuevaCarga).eq("mes", m); await sb.schema("ax").from("pedidos_venta_diario").delete().eq("carga_id", nuevaCarga); }
    set(`No se ha podido cargar (al ${paso}): ${errTxt(e)}.${nuevaCarga ? " Los datos anteriores se mantienen." : ""}`);
  }
  inp.disabled = false; inp.value = "";
}

// ================= Comparativo años anteriores =================
// Años cerrados (sin el año en curso), hasta los cuatro últimos con datos. Lee la tabla resumen comercial.demanda_mes
// (migración 71). Mismos filtros que el apartado N / N-1. Clientes perdidos con el mismo criterio (más de 2 años sin comprar).
const RAMPA = ["#DDB0B7","#C07A86","#A2495A","#7A1F2B"];   // del año más antiguo (claro) al más reciente (granate)
function tabAnios(box, cont){
  const Uy = +INFO.hasta.slice(0,4), anios = INFO.anios.filter(a => a < Uy).slice(-4), col = a => RAMPA[RAMPA.length - anios.length + anios.indexOf(a)];
  const tit = el("div","dem-tit"); tit.append(el("h2",null,"Comparativo años anteriores · B10"));
  tit.append(el("p",null, anios.length ? `Años cerrados ${anios[0]} – ${anios[anios.length - 1]}` + (anios.length < 4 ? ` (no hay pedidos cargados antes de ${anios[0]})` : "") : "Todavía no hay años cerrados"));
  cabeceraFiltros(box, tit, el("div","dem-fil"));
  box.append(cont);
  if (anios.length < 2){ cont.append(el("div","card empty","Hace falta al menos dos años cerrados para comparar.")); return; }
  const p = params(), uds = UDS(), fmtv = v => uds ? `${nf(v) || 0} uds` : eurT(v), un = uds ? " uds" : " €";
  const e = cached("anios|" + JSON.stringify([p, anios]), () => rpc("demanda_anios", { p, anios }));
  if (e.error){ cont.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error) + (/function|does not exist/i.test(errTxt(e.error)) ? ". ¿Está ejecutada la migración 71 en Supabase?" : ""))); return; }
  if (!e.data){ cont.append(el("div","card empty","Calculando…")); return; }
  const V = {}, CL = {}; for (const a of anios){ V[a] = Array(13).fill(0); CL[a] = 0; }
  for (const r of e.data){ if (!V[r.anio]) continue; V[r.anio][+r.mes] = uds ? +(r.unidades || 0) : +r.importe; if (+r.mes === 0) CL[r.anio] = +r.clientes; }
  // Etiquetas: un año por tarjeta, con la variación frente al anterior
  const k = el("div","dem-kpis"); k.style.gridTemplateColumns = `repeat(${anios.length},minmax(0,1fr))`;
  anios.forEach((a, i) => { const pa = anios[i - 1];
    k.append(kpi(`${uds ? "Unidades" : "Pedidos"} ${a}`, fmtv(V[a][0]), delta(pa ? varf(V[a][0], V[pa][0]) : null, `${nf(CL[a]) || 0} clientes con compra${pa ? ` (${CL[a] >= CL[pa] ? "+" : ""}${nf(CL[a] - CL[pa]) || 0})` : ""}`), i === anios.length - 1 ? "dem-k1" : null)); });
  cont.append(k);
  // Gráficos: barras horizontales por mes y año; acumulado en líneas
  const g = el("div","dem-g2 dem-g2eq"); cont.append(g);
  const c1 = el("div","card dem-card"); g.append(c1); c1.append(el("h3",null,"Evolución mensual"), leyendaAnios(anios, col), barrasAnios(V, anios, col, fmtv));
  const c2 = el("div","card dem-card"); g.append(c2); c2.append(el("h3",null,"Acumulado desde enero"), leyendaAnios(anios, col), lineasAnios(V, anios, col, fmtv, un));
  // Tabla mes a mes (para leer las cifras y exportarlas)
  const tc = el("div","card dem-card"); cont.append(tc); tc.append(el("h3",null,"Mes a mes"));
  const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-estrecha"); w.append(t);
  const hr = el("tr"); hr.append(el("th",null, uds ? "Unidades" : "Pedidos (€)")); for (let m = 1; m <= 12; m++) hr.append(el("th","n", MESES[m - 1])); hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  anios.forEach((a, i) => { const tr = el("tr","wk"); tr.append(el("td",null,String(a))); for (let m = 1; m <= 12; m++) tr.append(el("td","n", eur(V[a][m]))); tr.append(el("td","n cie-acu", eur(V[a][0]))); tb.append(tr);
    const pa = anios[i - 1]; if (pa){ const tv = el("tr"); tv.append(el("td",null,`Variación ${a} / ${pa}`));
      for (const m of [1,2,3,4,5,6,7,8,9,10,11,12,0]){ const v = varf(V[a][m], V[pa][m]); tv.append(el("td","n" + (m === 0 ? " cie-acu" : "") + (v == null ? "" : v > 0.0005 ? " up" : v < -0.0005 ? " down" : ""), v == null ? "" : (v > 0 ? "+" : "") + pctf(v))); }
      tb.append(tv); } });
  tc.append(w);
  // Clientes perdidos para recuperar
  perdidosAnios(cont, p, anios, col);
  cont.append(el("p","hint", `Años cerrados (sin ${Uy}). Pedidos por fecha de creación de la línea; las anulaciones restan. Agente: el asignado hoy al cliente; Delegado APP: el de ese agente (Maestro datos › Estructura comercial). ` +
    "Clientes perdidos: más de 2 años sin comprar desde su última compra (mismo criterio que el apartado N / N-1)."));
}
function leyendaAnios(anios, col){ const d = el("div","dem-ley2"); for (const a of anios){ const s = el("span"); const i = el("i"); i.style.background = col(a); s.append(i, document.createTextNode(String(a))); d.append(s); } return d; }
// Ventanita al pasar el ratón: f(elemento) devuelve las líneas a mostrar o null
function conTooltip(w, f){
  const tip = el("div","dem-tip"); tip.hidden = true; w.append(tip);
  w.addEventListener("mousemove", ev => { const r = ev.target.closest && ev.target.closest("[data-tip]"); const c = r && f(r); if (!c){ tip.hidden = true; return; }
    tip.textContent = ""; tip.append(...c); tip.hidden = false;
    const bx = w.getBoundingClientRect(); let x = ev.clientX - bx.left + 14; if (x + 240 > bx.width) x = ev.clientX - bx.left - 250; tip.style.left = x + "px"; tip.style.top = (ev.clientY - bx.top + 14) + "px"; });
  w.addEventListener("mouseleave", () => { tip.hidden = true; });
}
function lineaTip(color, texto){ const d = el("div"); const i = el("i"); i.style.background = color; d.append(i, document.createTextNode(texto)); return d; }
// Barras horizontales: una fila por mes y, dentro, una barra por año
function barrasAnios(V, anios, col, fmtv){
  const W = 620, L = 44, R = 16, bh = 7, gap = 2, fila = anios.length * (bh + gap) + 10, top = 8, alto = top + 12 * fila + 26;
  const { st, tp:max } = escala(Math.max(...anios.flatMap(a => V[a].slice(1)))), pw = W - L - R - 14;
  let s = "";
  for (let v = 0; v <= max + 1e-9; v += st){ const x = L + pw * v / max; s += `<line x1="${x}" x2="${x}" y1="${top}" y2="${top + 12 * fila}" stroke="var(--line,#E6E1DB)"/><text x="${x}" y="${top + 12 * fila + 16}" text-anchor="middle" font-size="11" fill="var(--ink-2,#555)">${kfm(v)}</text>`; }
  for (let m = 1; m <= 12; m++){ const y0 = top + (m - 1) * fila + 5;
    s += `<text x="${L - 8}" y="${y0 + (anios.length * (bh + gap)) / 2 + 3}" text-anchor="end" font-size="11.5" font-weight="700" fill="var(--ink,#222)">${MESES[m - 1]}</text>`;
    anios.forEach((a, i) => { const v = Math.max(0, V[a][m]); s += `<rect x="${L}" y="${y0 + i * (bh + gap)}" width="${v / max * pw}" height="${bh}" rx="3" fill="${col(a)}"/>`; });
    s += `<rect data-tip="1" data-m="${m}" x="0" y="${y0 - 4}" width="${W}" height="${fila}" fill="transparent"/>`; }
  const w = el("div","dem-graf"); w.innerHTML = `<svg viewBox="0 0 ${W} ${alto}" width="100%" style="display:block" role="img" aria-label="Pedidos por mes y año (las cifras están en la tabla Mes a mes)">${s}</svg>`;
  conTooltip(w, r => { const m = +r.dataset.m; return [el("b",null, MESES_L[m - 1][0].toUpperCase() + MESES_L[m - 1].slice(1)), ...anios.slice().reverse().map(a => lineaTip(col(a), `${a}: ${fmtv(V[a][m])}`))]; });
  return w;
}
// Acumulado desde enero: una línea por año (el más reciente, granate y continuo)
function lineasAnios(V, anios, col, fmtv, un){
  const W = 620, L = 62, R = 16, top = 14, h = 12 * (anios.length * 9 + 10) - 6, alto = top + h + 28, pw = W - L - R, cw = pw / 12;
  const C = {}; for (const a of anios){ C[a] = [0]; for (let m = 1; m <= 12; m++) C[a][m] = C[a][m - 1] + V[a][m]; }
  const { st, tp } = escala(Math.max(...anios.map(a => C[a][12])));
  const y = v => top + h - Math.max(0, v) / tp * h;
  let s = "";
  for (let v = 0; v <= tp + 1e-9; v += st) s += `<line x1="${L}" x2="${L + pw}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line,#E6E1DB)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--ink-2,#555)">${kfm(v)}</text>`;
  for (let m = 1; m <= 12; m++) s += `<text x="${L + (m - 0.5) * cw}" y="${top + h + 18}" text-anchor="middle" font-size="11" fill="var(--ink-2,#555)">${MESES[m - 1]}</text>`;
  const ey = {}; let prev = -1e9;   // posición de las etiquetas finales, separadas al menos 14 px
  for (const a of anios.slice().sort((p, q) => C[q][12] - C[p][12])){ ey[a] = Math.max(y(C[a][12]) - 8, prev + 14); prev = ey[a]; }
  anios.forEach((a, i) => { const ult = i === anios.length - 1, pts = Array.from({ length:12 }, (_, k) => `${L + (k + 0.5) * cw},${y(C[a][k + 1])}`).join(" ");
    s += `<polyline points="${pts}" fill="none" stroke="${col(a)}" stroke-width="${ult ? 3 : 2.2}"/>`;
    s += `<text x="${L + 11.5 * cw - 10}" y="${ey[a]}" text-anchor="end" font-size="11" font-weight="${ult ? 700 : 400}" fill="var(--ink-2,#555)">${a}: ${kfm(C[a][12])}${un}</text>`; });
  for (let m = 1; m <= 12; m++) s += `<rect data-tip="1" data-m="${m}" x="${L + (m - 1) * cw}" y="${top}" width="${cw}" height="${h}" fill="transparent"/>`;
  const w = el("div","dem-graf"); w.innerHTML = `<svg viewBox="0 0 ${W} ${alto}" width="100%" style="display:block" role="img" aria-label="Acumulado desde enero por año">${s}</svg>`;
  conTooltip(w, r => { const m = +r.dataset.m; return [el("b",null, `Acumulado a fin de ${MESES[m - 1].toLowerCase()}`), ...anios.slice().reverse().map(a => lineaTip(col(a), `${a}: ${fmtv(C[a][m])}`))]; });
  return w;
}
const escala = mx => { mx = Math.max(1, mx); const pot = Math.pow(10, Math.floor(Math.log10(mx))), q = mx / pot, st = (q <= 2 ? 0.5 : q <= 5 ? 1 : 2) * pot; return { st, tp: Math.ceil(mx / st) * st }; };
const kfm = v => { const x = Math.abs(v); return x >= 1e6 ? (v/1e6).toLocaleString("es-ES",{ maximumFractionDigits:2 }) + " M" : x >= 1e3 ? Math.round(v/1e3).toLocaleString("es-ES") + " k" : Math.round(v).toLocaleString("es-ES"); };
// Clientes perdidos con lo que compraron cada año
function perdidosAnios(cont, p, anios, col){
  const ref = INFO.hasta, e = cached("perd|" + JSON.stringify([p, ref, anios]), () => rpc("demanda_perdidos_anios", { p, ref, anios }));
  const card = el("div","card dem-card dem-rank"); cont.append(card);
  const hd = el("div","dem-ch"), ht = el("div"), ex = el("button","btn small","Exportar a Excel"); ex.type = "button";
  ht.append(el("h3",null,"Clientes perdidos para recuperar"), el("p","dem-sub", `Más de 2 años sin comprar a ${fec(ref)} · ordenados por lo que compraron en ${anios[0]}–${anios[anios.length - 1]} · pulsa uno para ver su evolución`));
  hd.append(ht, ex); card.append(hd);
  if (e.error){ card.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error))); return; }
  if (!e.data){ card.append(el("div","empty","Calculando…")); return; }
  const L = e.data.map(x => ({ ...x, total:+x.total || 0, importe_12m:+x.importe_12m || 0, pa:x.por_anio || {} })).filter(x => x.total > 0.5 || x.importe_12m > 0.5).sort((a, b) => b.total - a.total || b.importe_12m - a.importe_12m);
  const tot = L.reduce((s, x) => s + x.total, 0);
  card.querySelector(".dem-sub").textContent += ` · ${nf(L.length) || 0} clientes · ${eurT(tot)}`;
  if (!L.length){ card.append(el("p","hint","No hay clientes perdidos con estos filtros.")); return; }
  const id = "perd", max = 25, todo = S.verTodo.has(id), vis = todo ? L : L.slice(0, max), tope = Math.max(1, ...L.map(x => x.total));
  const t = el("table","tbl dem-tbl dem-rk"), hr = el("tr");
  for (const [h, n] of [["Cliente"],["Agente"],["Delegado APP"],["Grupo"],["País"],["Última compra",1],["Meses sin comprar",1]]) hr.append(el("th", n ? "n" : null, h));
  for (const a of anios) hr.append(el("th","n", String(a)));
  hr.append(el("th","dem-barh"), el("th","n","Total")); t.createTHead().append(hr);
  const tb = el("tbody"); t.append(tb);
  for (const x of vis){
    const lab = `${x.cliente_nombre || x.cliente_id} (${x.cliente_id})`, tr = el("tr","dem-fila"); tr.title = "Ver su evolución mensual";
    tr.append(el("td","dem-nom", lab), el("td",null, x.agente || "(sin agente)"), el("td",null, delApp(x.agente)), el("td",null, x.tipo_cliente || ""), el("td",null, x.pais || ""), el("td","n", fec(x.ultimo)), el("td","n", nf(Math.round((x.dias || 0) / 30.4))));
    for (const a of anios){ const v = +(x.pa[a] || 0); tr.append(el("td","n dem-ant", v ? eur(v) : "")); }
    const bc = el("td","dem-bar"), tk = el("span","trk"); let acc = 0;
    for (const a of anios){ const v = Math.max(0, +(x.pa[a] || 0)); const f = el("i"); f.style.left = (acc / tope * 100) + "%"; f.style.width = (v / tope * 100) + "%"; f.style.background = col(a); f.style.borderRadius = "0"; tk.append(f); acc += v; }
    bc.append(tk); tr.append(bc, el("td","n dem-cur", eur(x.total)));
    tr.addEventListener("click", () => detalle("cliente", x.cliente_id, lab, null, { Y: anios[anios.length - 1] })); tb.append(tr);
  }
  const w = el("div","tblwrap dem-rkw"); w.append(t); card.append(w);
  ex.addEventListener("click", () => exportarVista(w, "Clientes perdidos para recuperar"));
  if (L.length > max){ const b = el("button","btn small dem-vermas", todo ? "Ver menos" : `Ver más (${L.length - max} restantes)`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }); card.append(b); }
}

