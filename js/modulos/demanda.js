// APP B10 · Comercial: análisis de la demanda (diario de pedidos de venta de AX, 2023 en adelante)
// Módulo rehecho el 13/12/2026. Primera pestaña: «Inicio», cuadro de mando comercial de un vistazo
// (inspirado en el dashboard comercial de AKSIS): filtros, KPIs frente al mismo periodo del año anterior,
// estado de la cartera de clientes, evolución mensual (diseño de Cierres), rankings de agentes y clientes,
// grupos de cliente y familias. Los cálculos se hacen en la base de datos (migración 62); aquí solo se pintan.
// La carga del Excel Diario_Demanda_Cartera (pedidos y cartera pendiente) es la misma de siempre.
import { sb, ctx, render, cabecera, nivel } from "../app.js";
import { el, toast, ddMulti, exportarVista, dLong, parseKey, fmtM } from "../util.js";

const MOD = "demanda";
const puedeEd = () => nivel(MOD) === "editar";
const MESES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
const MESES_L = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
// Filtros: clave = la de comercial._where (agente = SALESGROUP, grupo de cliente = SHOPGROUPID)
const FILTROS = [["grupo","Agente"],["delegado","Delegado"],["tipo_cliente","Grupo de cliente"],["zona","Zona"],["provincia","Provincia de envío"],
  ["uen","UEN"],["familia","Familia"],["cliente","Cliente"]];
const PERIODOS = [["acum","Acumulado del año"],["mes","Mes"],["trim","Trimestre"],["12m","Últimos 12 meses"],["anio","Año completo"],["pers","Personalizado…"]];
const ESTADOS = [["riesgo","En riesgo","Lleva más del doble de su intervalo habitual sin comprar"],
  ["inactivo","Inactivo","Lleva más de 4 veces su intervalo habitual sin comprar"],
  ["perdido","Perdido","Más de 6 veces su intervalo (mínimo un año) sin comprar"]];
const PORTES = /\bportes?\b/i;   // familias de portes: fuera del bloque de familias (si existen en los datos)

const S = { tab:"inicio", anio:null, mes:null, per:"acum", desde:"", hasta:"", f:Object.fromEntries(FILTROS.map(([k]) => [k, []])),
  estado:null, verTodo:new Set(), msg:null };
const C = new Map();   // caché de consultas
let INFO = null, infoLoading = false;

// ---------- Formatos ----------
const eur = v => { if (v == null || !isFinite(v)) return ""; const n = Math.round(v); return (n < 0 ? "-" : "") + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const eurT = v => (eur(v) || "0") + " €";
const nf = v => v == null || !isFinite(v) ? "" : eur(v);
const pctf = v => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";
const varf = (a, b) => b ? (a - b) / Math.abs(b) : null;
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const deltaTxt = (a, b, txt) => { const v = varf(a, b); return v == null ? (txt ? { t:txt } : null) : { t:`${v > 0 ? "+" : ""}${pctf(v)} ${txt || ""}`.trim(), c: Math.abs(v) < 0.0005 ? "" : v > 0 ? "up" : "down" }; };
const kpi = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s){ const x = typeof s === "string" ? { t:s } : s; d.append(el("span","delta" + (x.c ? " " + x.c : ""), x.t)); } return d; };
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ") + (e.code ? ` (código ${e.code})` : "");

// ---------- Fechas (aaaa-mm-dd) ----------
const pad = n => String(n).padStart(2, "0");
const diasMes = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const kd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const menos1 = k => { const y = +k.slice(0,4) - 1, m = +k.slice(5,7); return kd(y, m, Math.min(+k.slice(8,10), diasMes(y, m))); };

// ---------- Datos ----------
function rpc(fn, args){ return sb.schema("comercial").rpc(fn, args).then(r => { if (r.error) throw r.error; return r.data; }); }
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
    const [i, c] = await Promise.all([
      rpc("demanda_info", {}),
      sb.schema("core").from("cargas").select("tipo,fichero,periodo,cargado_en,fecha_datos").in("tipo",["pedidos_venta","cartera"]).order("cargado_en",{ ascending:false }).limit(20),
    ]);
    INFO = { anios:i.map(x => x.anio), cargas:c.data || [] };
    INFO.hasta = i.length ? i[i.length - 1].hasta : null; INFO.desde = i.length ? i[0].desde : null;
    if (INFO.hasta && (!S.anio || !INFO.anios.includes(S.anio))){ S.anio = +INFO.hasta.slice(0,4); S.mes = +INFO.hasta.slice(5,7); }
  } catch(e){ console.error(e); toast("No se han podido leer los datos de la demanda."); INFO = { anios:[], cargas:[], error:errTxt(e) }; }
  infoLoading = false; render();
}
// Filtros activos en el formato de comercial._where
const params = () => { const p = {}; for (const [k] of FILTROS) if (S.f[k].length) p[k] = S.f[k]; return p; };
function opcionesDim(dim){
  const e = cached("opt|" + dim, () => rpc("demanda_opciones", { dim }));
  if (!e.data) return e.loading ? [{ v:"__", l:"Cargando…", sub:"" }] : [];
  return e.data.filter(x => x.clave != null).map(x => ({ v:x.clave, l: dim === "cliente" ? (x.nombre || x.clave) : (x.nombre || x.clave), sub: (dim === "cliente" || dim === "grupo" ? x.clave + " · " : "") + nf(+x.importe) + " €" }));
}
const etiqueta = (k, v, nombre) => {
  if (v === "" || v == null) return k === "grupo" ? "(sin agente)" : k === "tipo_cliente" ? "(sin grupo)" : k === "familia" ? "(sin familia)" : "(sin dato)";
  return nombre || v;
};
function toggleFiltro(k, v){ const s = S.f[k]; S.f[k] = s.includes(v) ? s.filter(x => x !== v) : [...s, v]; render(); }

// ---------- Periodo ----------
// Periodo elegido y el mismo periodo del año anterior. El último día nunca pasa del último pedido cargado,
// así el mes en curso se compara con el mismo tramo de días del año anterior.
function periodo(){
  const U = INFO.hasta, Uy = +U.slice(0,4), Um = +U.slice(5,7);
  const Y = S.anio, Hmax = Y === Uy ? Um : 12; if (!S.mes || S.mes > Hmax) S.mes = Hmax;
  const H = S.mes; let d1, h1;
  if (S.per === "acum"){ d1 = kd(Y, 1, 1); h1 = kd(Y, H, diasMes(Y, H)); }
  else if (S.per === "mes"){ d1 = kd(Y, H, 1); h1 = kd(Y, H, diasMes(Y, H)); }
  else if (S.per === "trim"){ const q = Math.ceil(H / 3); d1 = kd(Y, 3*q - 2, 1); h1 = kd(Y, 3*q, diasMes(Y, 3*q)); }
  else if (S.per === "12m"){ h1 = kd(Y, H, diasMes(Y, H)); d1 = kd(Y - 1, H + 1, 1); }
  else if (S.per === "anio"){ d1 = kd(Y, 1, 1); h1 = kd(Y, 12, 31); }
  else { d1 = S.desde || kd(Y, 1, 1); h1 = S.hasta || U; }
  if (h1 > U) h1 = U;
  const ok = d1 <= h1;
  return { Y, H, Hmax, d1, h1, d0:menos1(d1), h0:menos1(h1), ok, txt:`${fec(d1)} – ${fec(h1)}`, txtP:`${fec(menos1(d1))} – ${fec(menos1(h1))}` };
}

// ================= Pantalla =================
export function renderDemanda(app){
  document.title = "Comercial: análisis de la demanda";
  cabecera(app, "Análisis de la demanda", "Pedidos de venta desde 2023 a partir del diario de pedidos de AX: cuadro de mando comercial frente al mismo periodo del año anterior.", { txt:"Comercial" }, MOD);
  const box = el("div","pad cie inc dem2"); box.style.paddingBottom = "32px"; app.append(box);
  if (!INFO){ if (!infoLoading) cargarInfo(); box.append(el("div","card empty","Cargando datos…")); return; }
  if (INFO.error){ box.append(el("p","err-msg","No se han podido leer los pedidos: " + INFO.error)); cargaBox(box, true); return; }
  if (!INFO.anios.length){ box.append(el("div","card empty","Todavía no hay pedidos cargados. Sube el Excel Diario_Demanda_Cartera de un año.")); cargaBox(box, true); return; }

  // Pestañas
  const nav = el("nav","tabs");
  for (const [k, t] of [["inicio","Inicio"]]){
    const a = el("a",null,t); a.href = "#demanda"; if (S.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; render(); }); nav.append(a);
  }
  if (puedeEd()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; inp.hidden = true;
    const up = el("button","btn primary small","Actualizar con Excel"); up.type = "button"; up.title = "Subir el fichero Diario_Demanda_Cartera de un año (pedidos y cartera pendiente)"; up.style.marginLeft = "auto"; up.addEventListener("click", () => inp.click());
    inp.addEventListener("change", () => { if (inp.files[0]) cargarFichero(inp.files[0], S.msg, inp); });
    nav.append(up, inp);
  }
  box.append(nav);
  if (!S.msg) S.msg = el("p","hint upmsg");
  box.append(S.msg);
  tabInicio(box);
  box.append(el("p","hint", `Datos del ${fec(INFO.desde)} al ${fec(INFO.hasta)} (último pedido cargado). Importes en euros sin IVA, por fecha de creación de la línea de pedido; las líneas negativas (anulaciones y modificaciones) restan.`));
  cargaBox(box);
}

// ================= Inicio =================
function tabInicio(box){
  const P = periodo();
  // Controles: periodo, año y mes (o fechas), exportación
  const ctl = el("div","ctrl"); ctl.style.marginTop = "12px";
  const sp = el("select"); for (const [v, t] of PERIODOS) sp.append(new Option(t, v)); sp.value = S.per; sp.dataset.k = "dem-per";
  sp.addEventListener("change", () => { S.per = sp.value; if (S.per === "pers" && !S.desde){ S.desde = P.d1; S.hasta = P.h1; } render(); });
  ctl.append(fld("Periodo", sp));
  if (S.per === "pers"){
    for (const [k, lab] of [["desde","Desde"],["hasta","Hasta"]]){
      const i = el("input"); i.type = "date"; i.value = S[k]; i.min = INFO.desde; i.max = INFO.hasta; i.dataset.k = "dem-" + k;
      i.addEventListener("change", () => { S[k] = i.value; render(); }); ctl.append(fld(lab, i));
    }
  } else {
    const sa = el("select"); for (const a of [...INFO.anios].reverse()) sa.append(new Option(String(a), a)); sa.value = S.anio; sa.dataset.k = "dem-anio";
    sa.addEventListener("change", () => { S.anio = +sa.value; S.mes = 12; render(); }); ctl.append(fld("Año", sa));
    if (S.per !== "anio"){
      const sm = el("select"); for (let m = 1; m <= P.Hmax; m++) sm.append(new Option(MESES_L[m - 1], m)); sm.value = S.mes; sm.dataset.k = "dem-mes";
      sm.addEventListener("change", () => { S.mes = +sm.value; render(); });
      ctl.append(fld(S.per === "mes" ? "Mes" : S.per === "trim" ? "Trimestre del mes" : "Hasta el mes de", sm));
    }
  }
  const acc = el("div","acc"), ex = el("button","btn","Exportar a Excel"); ex.type = "button";
  const cont = el("div","inc-cont");
  ex.addEventListener("click", () => exportarVista(cont, `Demanda ${P.txt.replace(/\//g, "-")}`));
  acc.append(ex); ctl.append(acc); box.append(ctl);

  // Filtros (desplegables con buscador)
  const fil = el("div","ctrl fil inc-fil");
  for (const [k, lab] of FILTROS){
    const abierto = ctx.ui.dd === "dem-" + k;
    const opts = abierto ? opcionesDim(k) : S.f[k].map(v => ({ v, l: etiqueta(k, v, nombreDe(k, v)) }));
    fil.append(ddMulti(ctx.ui, "dem-" + k, lab, opts, S.f[k], sel => { S.f[k] = sel; render(); }, render));
  }
  if (FILTROS.some(([k]) => S.f[k].length)){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.addEventListener("click", () => { for (const [k] of FILTROS) S.f[k] = []; render(); }); fil.append(q); }
  box.append(fil);

  box.append(el("p","dem-per", `${P.txt} frente a ${P.txtP}`));
  box.append(cont);
  if (!P.ok){ cont.append(el("div","card empty","La fecha «desde» es posterior a la fecha «hasta».")); return; }
  if ((Date.parse(P.h1) - Date.parse(P.d1)) / 864e5 > 365){ cont.append(el("div","card empty","El periodo personalizado puede ser como máximo de un año, para poder compararlo con el mismo periodo del año anterior.")); return; }

  const p = params();
  const e = cached("ini|" + JSON.stringify([p, P.d1, P.h1, P.d0, P.h0]), () => rpc("demanda_inicio", { p, d1:P.d1, h1:P.h1, d0:P.d0, h0:P.h0 }));
  if (e.error){ cont.append(el("p","err-msg","No se ha podido calcular: " + errTxt(e.error) + (/function|does not exist/i.test(errTxt(e.error)) ? ". ¿Está ejecutada la migración 62 en Supabase?" : ""))); return; }
  if (!e.data){ cont.append(el("div","card empty","Calculando…")); return; }
  const R = e.data, A = R.kpi["1"] || {}, B = R.kpi["0"] || {};
  guardarNombres(R.dim);

  kpis(cont, A, B, P, R.desde_datos);
  estadoCartera(cont, p);
  evolucionMensual(cont, p, P);

  const dim = d => R.dim.filter(x => x.d === d).map(x => ({ clave:x.clave, nombre:x.nombre, a:+x.a, b:+x.b }));
  const ag = dim("agente"), cl = dim("cliente"), gr = dim("grupo"), fa = dim("familia");

  cont.append(el("h3","cie-h3","Agentes"));
  const g1 = el("div","inc-grid"); cont.append(g1);
  tablaRank(g1, "Ranking de agentes", ag, "grupo", { max:10, total:true });
  tablaDif(g1, "Agentes que más crecen", ag, "grupo", 1);
  tablaDif(g1, "Agentes que más caen", ag, "grupo", -1);

  cont.append(el("h3","cie-h3","Clientes"));
  const g2 = el("div","inc-grid"); cont.append(g2);
  tablaRank(g2, "Los 15 clientes con más pedidos", cl.filter(x => x.clave !== ""), "cliente", { max:15, sinVer:true, conCodigo:true });
  tablaDif(g2, "Clientes que más suben", cl.filter(x => x.clave !== ""), "cliente", 1, 8, true);
  tablaDif(g2, "Clientes que más bajan", cl.filter(x => x.clave !== ""), "cliente", -1, 8, true);
  const tc = cl.reduce((s, x) => s + x.a, 0), ord = cl.filter(x => x.a > 0).sort((x, y) => y.a - x.a), sh = n => tc ? ord.slice(0, n).reduce((s, x) => s + x.a, 0) / tc : null;
  if (ord.length) cont.append(el("p","hint", `Concentración del periodo: los 10 primeros clientes suman el ${pctf(sh(10))} de los pedidos, los 20 primeros el ${pctf(sh(20))} y los 50 primeros el ${pctf(sh(50))}.`));

  cont.append(el("h3","cie-h3","Grupos de cliente y familias de producto"));
  const g3 = el("div","inc-grid"); cont.append(g3);
  tablaRank(g3, "Grupos de cliente", gr, "tipo_cliente", { max:12, total:true });
  const fp = fa.filter(x => PORTES.test(x.clave)), fs = fa.filter(x => !PORTES.test(x.clave));
  const caen = fs.filter(x => x.a < x.b).length;
  tablaRank(g3, `Familias de producto${fp.length ? " sin portes" : ""} · ${caen} ${caen === 1 ? "cae" : "caen"} frente al año anterior`, fs, "familia", { max:12, total:true });
  if (fp.length) cont.append(el("p","hint", `Fuera del reparto por familias: ${fp.map(x => `«${x.clave}» (${eurT(x.a)} en el periodo; ${eurT(x.b)} el año anterior)`).join(", ")}. Sí cuentan en los KPIs y en el resto de bloques.`));

  cont.append(el("p","hint", "Pulsa un agente, cliente, grupo o familia para filtrar todo el cuadro por él (vuelve a pulsarlo para quitar el filtro). " +
    "Pedido con compra: importe neto positivo. Ticket medio: importe del periodo / nº de pedidos. Cliente con compra: importe neto positivo en el periodo. " +
    "Nuevo: su primer pedido con compra (desde 2023) cae en el periodo. Recuperado: compra en el periodo, ya había comprado antes y no tenía pedidos con compra en los 365 días anteriores al inicio del periodo. " +
    "Para nuevos y recuperados se mira la historia completa del cliente, sin filtros."));
}

// Nombres de agentes y clientes que ya han salido (para la etiqueta de los filtros cerrados)
const NOMBRES = new Map();
function guardarNombres(dim){ for (const x of dim || []) if (x.nombre && (x.d === "agente" || x.d === "cliente")) NOMBRES.set((x.d === "agente" ? "grupo" : "cliente") + "|" + x.clave, x.nombre); }
const nombreDe = (k, v) => NOMBRES.get(k + "|" + v) || null;

// ---------- KPIs ----------
function kpis(box, A, B, P, desdeDatos){
  const k = el("div","kpis"), vs = "vs año ant.";
  const dif = (A.importe || 0) - (B.importe || 0);
  const tA = A.pedidos ? A.importe / A.pedidos : null, tB = B.pedidos ? B.importe / B.pedidos : null;
  // Nuevos y recuperados necesitan al menos un año de historia antes del inicio del periodo
  const fiable = d => desdeDatos && d >= kd(+desdeDatos.slice(0,4) + 1, +desdeDatos.slice(5,7), +desdeDatos.slice(8,10));
  const cuenta = (t, a, b) => {
    if (!fiable(P.d1)) return kpi(t, "—", { t:`sin historia suficiente (datos desde ${fec(desdeDatos)})` });
    if (!fiable(P.d0)) return kpi(t, nf(a) || "0", { t:"año anterior sin historia suficiente" });
    return kpi(t, nf(a) || "0", { t:`año anterior ${nf(b) || "0"}`, c: a > b ? "up" : a < b ? "down" : "" });
  };
  k.append(
    kpi("Pedidos del periodo", eurT(A.importe), deltaTxt(A.importe, B.importe, `vs ${eurT(B.importe)}`)),
    kpi("Diferencia", (dif > 0 ? "+" : "") + eurT(dif), { t:"frente al mismo periodo del año anterior" }, dif < 0 ? "bad" : dif > 0 ? "dem-good" : ""),
    kpi("Ticket medio", tA == null ? "—" : eurT(tA), (() => { const d = deltaTxt(tA, tB, vs); return { t:`${d && d.t !== vs ? d.t + " · " : ""}${nf(A.pedidos) || "0"} pedidos`, c: d ? d.c : "" }; })()),
    kpi("Clientes con compra", nf(A.clientes) || "0", deltaTxt(A.clientes, B.clientes, `vs ${nf(B.clientes) || "0"}`)),
    cuenta("Clientes nuevos", A.nuevos, B.nuevos),
    cuenta("Recuperados", A.recuperados, B.recuperados),
  );
  box.append(k);
}

// ---------- Estado de la cartera de clientes (hoy, según su intervalo habitual de compra) ----------
function estadoCartera(box, p){
  const ref = INFO.hasta;
  const e = cached("est|" + JSON.stringify([p, ref]), () => rpc("demanda_estado_clientes", { p, ref }));
  box.append(el("h3","cie-h3", `Estado de la cartera de clientes a ${fec(ref)}`));
  if (e.error){ box.append(el("p","err-msg","No se ha podido calcular el estado de los clientes: " + errTxt(e.error))); return; }
  if (!e.data){ box.append(el("div","card empty","Calculando…")); return; }
  const L = e.data.map(x => ({ ...x, importe_12m: x.importe_12m == null ? 0 : +x.importe_12m, intervalo: x.intervalo == null ? null : +x.intervalo }));
  const k = el("div","kpis dem-est");
  for (const [id, t, d] of ESTADOS){
    const arr = L.filter(x => x.estado === id), imp = arr.reduce((s, x) => s + x.importe_12m, 0);
    const c = kpi(t, nf(arr.length) || "0", { t:`${eurT(imp)} /año · ${d.toLowerCase()}` }, "dem-e-" + id + (S.estado === id ? " sel" : ""));
    c.tabIndex = 0; c.setAttribute("role","button"); c.title = S.estado === id ? "Ocultar la lista" : "Ver los clientes";
    const go = () => { S.estado = S.estado === id ? null : id; render(); };
    c.addEventListener("click", go); c.addEventListener("keydown", ev => { if (ev.key === "Enter" || ev.key === " "){ ev.preventDefault(); go(); } });
    k.append(c);
  }
  box.append(k);
  if (S.estado){
    const [id, t] = ESTADOS.find(x => x[0] === S.estado);
    const arr = L.filter(x => x.estado === id).sort((a, b) => b.importe_12m - a.importe_12m);
    const card = el("div","card inc-dim dem-estlist"); card.append(el("h3","cie-h3", `Clientes ${({ riesgo:"en riesgo", inactivo:"inactivos", perdido:"perdidos" })[id]} (${nf(arr.length) || 0})`));
    const max = 25, todo = S.verTodo.has("est"), vis = todo ? arr : arr.slice(0, max);
    const w = el("div","tblwrap inc-miniwrap"), tb = el("table","tbl inc-mini"); w.append(tb);
    const hr = el("tr"); for (const [h, n] of [["Cliente"],["Agente"],["Último pedido",1],["Pedidos",1],["Intervalo habitual (días)",1],["Días sin comprar",1],["Compra de sus últimos 12 meses (€)",1]]) hr.append(el("th", n ? "n" : null, h));
    tb.createTHead().append(hr); const tbody = el("tbody"); tb.append(tbody);
    for (const x of vis){
      const tr = el("tr"), td = el("td"), a = el("a","cie-lnk" + (S.f.cliente.includes(x.cliente_id) ? " inc-on" : ""), `${x.cliente_nombre || x.cliente_id} (${x.cliente_id})`);
      a.href = "#"; a.title = "Filtrar por este cliente"; a.addEventListener("click", ev => { ev.preventDefault(); toggleFiltro("cliente", x.cliente_id); }); td.append(a);
      tr.append(td, el("td",null, x.agente || "(sin agente)"), el("td","n", fec(x.ultimo)), el("td","n", nf(x.pedidos)), el("td","n", x.intervalo == null ? "" : x.intervalo.toLocaleString("es-ES", { maximumFractionDigits:1 })), el("td","n", nf(x.dias)), el("td","n", eur(x.importe_12m)));
      tbody.append(tr);
    }
    card.append(w);
    if (arr.length > max){ const b = el("button","btn small", todo ? "Ver menos" : `Ver todos (${arr.length})`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete("est") : S.verTodo.add("est"); render(); }); card.append(b); }
    box.append(card);
  }
  const unico = L.filter(x => x.estado === "un_pedido").length;
  box.append(el("p","hint", "Intervalo habitual: mediana de los días entre los pedidos con compra del cliente (mínimo 7 días). €/año: lo que compraron en los 12 meses anteriores a su último pedido. " +
    "No depende del periodo elegido (es el estado de hoy), pero sí de los filtros. Pulsa un estado para ver sus clientes." + (unico ? ` ${nf(unico)} clientes con un solo pedido en el último año no tienen intervalo todavía y no se clasifican.` : "")));
}

// ---------- Evolución mensual (diseño de Cierres: meses en columnas, año actual, anterior y variaciones) ----------
function evolucionMensual(box, p, P){
  const Y = P.Y, Yp = Y - 1, U = INFO.hasta, actual = Y === +U.slice(0,4), H = actual ? +U.slice(5,7) : 12;
  const q = { ...p, anios:[Y, Yp], hasta: actual ? U.slice(5) : "" };
  const e = cached("serie|" + JSON.stringify(q), () => rpc("demanda_serie", { p:q, gran:"mes" }));
  box.append(el("h3","cie-h3", `Evolución mensual: ${Y} frente a ${Yp}${actual ? ` (hasta el ${fec(U).slice(0,5)})` : ""}`));
  if (e.error){ box.append(el("p","err-msg","No se ha podido calcular la evolución mensual: " + errTxt(e.error))); return; }
  if (!e.data){ box.append(el("div","card empty","Calculando…")); return; }
  const a = Array(13).fill(0), b = Array(13).fill(0);
  for (const r of e.data){ if (+r.anio === Y) a[+r.periodo] = +r.importe; else if (+r.anio === Yp) b[+r.periodo] = +r.importe; }
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const parcial = actual && +U.slice(8,10) < diasMes(Y, H);
  const celda = (v, fmt, extra) => { let txt = "", c = "n" + (extra || "");
    if (v == null || !isFinite(v)) txt = "";
    else if (fmt === "var"){ txt = (v > 0 ? "+" : "") + pctf(v); if (Math.abs(v) >= 0.0005) c += v > 0 ? " up" : " down"; }
    else if (fmt === "dif"){ txt = Math.abs(v) >= 0.5 ? (v > 0 ? "+" : "") + eur(v) : ""; if (Math.abs(v) >= 0.5) c += v > 0 ? " up" : " down"; }
    else txt = eur(v);
    return el("td", c, txt); };
  const tabla = acum => {
    const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl cie-estrecha"); w.append(t);
    const hr = el("tr"); hr.append(el("th",null, acum ? "Acumulado a fin de" : "Pedidos (€)"));
    for (const m of meses) hr.append(el("th","n", MESES[m - 1] + (parcial && m === H ? "*" : "")));
    hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const serie = v => { const o = Array(13).fill(null); let s = 0; for (const m of meses){ s += v[m]; o[m] = acum ? s : v[m]; } return o; };
    const sa = serie(a), sb_ = serie(b), ta = meses.reduce((s, m) => s + a[m], 0), tb_ = meses.reduce((s, m) => s + b[m], 0);
    const fila = (lab, vals, tot, cls, fmt) => { const tr = el("tr", cls); tr.append(el("td",null,lab)); for (const m of meses) tr.append(celda(vals[m], fmt)); tr.append(celda(tot, fmt, " cie-acu")); tb.append(tr); };
    fila(String(Y), sa, ta, "wk"); fila(String(Yp), sb_, tb_, "wk");
    fila("Variación (€)", sa.map((v, i) => v == null ? null : v - sb_[i]), ta - tb_, null, "dif");
    fila("Variación (%)", sa.map((v, i) => v == null ? null : varf(v, sb_[i])), varf(ta, tb_), null, "var");
    return w;
  };
  box.append(tabla(false));
  box.append(el("h3","cie-h3", `Acumulado desde enero: ${Y} frente a ${Yp}`), tabla(true));
  box.append(el("p","hint", `Año ${Y} completo por meses (no depende del periodo elegido arriba, sí de los filtros).` + (parcial ? ` * Mes en curso: comparado con el mismo tramo de días de ${Yp} (hasta el día ${+U.slice(8,10)}).` : "")));
}

// ---------- Rankings ----------
const verMas = (card, id, n, max) => { if (n <= max) return; const todo = S.verTodo.has(id); const b = el("button","btn small", todo ? "Ver menos" : `Ver todos (${n})`); b.type = "button"; b.addEventListener("click", () => { todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }); card.append(b); };
function lnk(k, x, conCodigo){
  const lab = etiqueta(k, x.clave, x.nombre) + (conCodigo && x.clave ? ` (${x.clave})` : "");
  const on = S.f[k].includes(x.clave), a = el("a","cie-lnk" + (on ? " inc-on" : ""), lab); a.href = "#";
  a.title = on ? "Quitar este filtro" : "Filtrar por este valor"; a.addEventListener("click", ev => { ev.preventDefault(); toggleFiltro(k, x.clave); });
  const td = el("td"); td.append(a); return td;
}
// Ranking: importe del periodo, del año anterior y variación
function tablaRank(box, titulo, filas, k, opts = {}){
  const card = el("div","card inc-dim"); card.append(el("h3","cie-h3", titulo));
  const L = filas.filter(x => x.a || x.b).sort((x, y) => y.a - x.a || y.b - x.b);
  const id = "rk|" + titulo, max = opts.max || 10, todo = !opts.sinVer && S.verTodo.has(id), vis = todo ? L : L.slice(0, max);
  const tb = el("table","tbl inc-mini"), hr = el("tr"); hr.append(el("th",null, (FILTROS.find(f => f[0] === k) || [0, ""])[1]), el("th","n","Periodo"), el("th","n","Año ant."), el("th","n","Var. %"));
  tb.createTHead().append(hr); const tbody = el("tbody"); tb.append(tbody);
  for (const x of vis){ const v = varf(x.a, x.b), tr = el("tr"); tr.append(lnk(k, x, opts.conCodigo), el("td","n", eur(x.a)), el("td","n", eur(x.b)), el("td","n" + (v == null ? "" : v > 0.0005 ? " up" : v < -0.0005 ? " down" : ""), v == null ? (x.a && !x.b ? "nuevo" : "") : (v > 0 ? "+" : "") + pctf(v))); tbody.append(tr); }
  if (opts.total){ const ta = L.reduce((s, x) => s + x.a, 0), tb2 = L.reduce((s, x) => s + x.b, 0), v = varf(ta, tb2), tr = el("tr","cie-calc");
    tr.append(el("td",null,"Total"), el("td","n", eur(ta)), el("td","n", eur(tb2)), el("td","n", v == null ? "" : (v > 0 ? "+" : "") + pctf(v))); tbody.append(tr); }
  const w = el("div","tblwrap inc-miniwrap"); w.append(tb); card.append(w);
  if (!opts.sinVer) verMas(card, id, L.length, max);
  if (!L.length) card.append(el("p","hint","Sin pedidos en el periodo."));
  box.append(card);
}
// Los que más crecen (signo 1) o más caen (signo −1) en importe
function tablaDif(box, titulo, filas, k, signo, max = 6, conCodigo = false){
  const card = el("div","card inc-dim"); card.append(el("h3","cie-h3", titulo));
  const L = filas.map(x => ({ ...x, d:x.a - x.b })).filter(x => signo > 0 ? x.d > 0.5 : x.d < -0.5).sort((x, y) => signo * (y.d - x.d)).slice(0, max);
  const tb = el("table","tbl inc-mini"), hr = el("tr"); hr.append(el("th",null, k === "cliente" ? "Cliente" : "Agente"), el("th","n","Año ant."), el("th","n","Periodo"), el("th","n","Diferencia"));
  tb.createTHead().append(hr); const tbody = el("tbody"); tb.append(tbody);
  for (const x of L){ const tr = el("tr"); tr.append(lnk(k, x, conCodigo), el("td","n", eur(x.b)), el("td","n", eur(x.a)), el("td","n " + (x.d > 0 ? "up" : "down"), (x.d > 0 ? "+" : "") + eur(x.d))); tbody.append(tr); }
  const w = el("div","tblwrap inc-miniwrap"); w.append(tb); card.append(w);
  if (!L.length) card.append(el("p","hint", signo > 0 ? "Ninguno crece." : "Ninguno cae."));
  box.append(card);
}

/* ---------------- Carga del Excel (la misma de siempre: pedidos del año y cartera pendiente) ---------------- */
function cargaBox(box, abierto){
  if (!puedeEd()) return;
  const d = el("details","card cargas"); d.style.marginTop = "18px"; if (abierto) d.open = true;
  d.append(el("summary",null,"Actualizar datos (fichero Diario_Demanda_Cartera de AX)"));
  d.append(el("p","hint","Elige el Excel de un año. Se sustituyen todas las líneas de ese año y, si el fichero trae la hoja CarteraPendiente, también la cartera pendiente (la que se ve en la ficha del cliente del CRM). El fichero es grande: la lectura puede tardar unos segundos."));
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm";
  const msg = el("p","hint");
  inp.addEventListener("change", () => { if (inp.files[0]) cargarFichero(inp.files[0], msg, inp); });
  d.append(inp, msg);
  if (INFO && INFO.cargas.length){ const ul = el("ul"); ul.style.cssText = "font-size:13px;color:var(--ink-2)"; for (const c of INFO.cargas.slice(0,6)) ul.append(el("li",null,`${c.tipo === "cartera" ? "Cartera" : "Pedidos " + c.periodo}: ${c.fichero}, cargado el ${dLong(parseKey(c.cargado_en.slice(0,10)))}`)); d.append(ul); }
  box.append(d);
}
const Sx = v => { if (v == null) return null; const s = String(v).trim(); return s && !["nan","Error","#N/A","None"].includes(s) ? s : null; };
const N = v => { if (v == null || v === "") return null; const x = typeof v === "number" ? v : Number(String(v).replace(",", ".")); return isFinite(x) ? x : null; };
const TS = v => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); if (isNaN(d)) return null; const p = n => String(n).padStart(2,"0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; };
  let paso = "leer el fichero", nuevaCarga = null, y = null;
  try{
    set("Leyendo el fichero…"); inp.disabled = true;
    // solo las dos hojas que se usan: el fichero completo pesa mucho y puede agotar la memoria del navegador
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array", cellDates:true, cellFormula:false, sheets:["AC.Pedidos","CarteraPendiente"] });
    const ws = wb.Sheets["AC.Pedidos"]; if (!ws) throw new Error("El fichero no tiene la hoja AC.Pedidos.");
    const R = XLSX.utils.sheet_to_json(ws, { defval:null, raw:true }).filter(r => r.CREATEDDATETIME && !isNaN(new Date(r.CREATEDDATETIME)));
    if (!R.length) throw new Error("La hoja AC.Pedidos no tiene líneas con fecha.");
    const cuenta = {}; for (const r of R){ const a = new Date(r.CREATEDDATETIME).getFullYear(); cuenta[a] = (cuenta[a] || 0) + 1; }
    y = +Object.entries(cuenta).sort((a,b) => b[1] - a[1])[0][0];   // el año con más líneas (no el máximo: una fecha errónea no cambia el año)
    const otros = Object.entries(cuenta).filter(([a]) => +a !== y);
    const rows = R.filter(r => new Date(r.CREATEDDATETIME).getFullYear() === y).map(r => ({ anio_fichero:y, fecha:TS(r.CREATEDDATETIME), pedido:Sx(r.SALESID), linea:N(r.LINENUM), articulo_id:Sx(r.ITEMID), config_id:Sx(r.CONFIGID), talla_id:Sx(r.INVENTSIZEID),
      ancho:N(r.BANWIDTH), alto:N(r.BANHEIGHT), descripcion:Sx(r.NAME), cliente_id:Sx(r.CUSTACCOUNT), cliente_nombre:Sx(r.SALESNAME), cantidad:N(r.QTYORDERED), importe:N(r.LINEAMOUNT), moneda:Sx(r.CURRENCYCODE),
      grupo_comercial:Sx(r.SALESGROUP), grupo_comercial_nombre:Sx(r["Desc. SALESGROUP"]), pedido_cliente:Sx(r.PURCHORDERFORMNUM), modo_entrega:Sx(r.DLVMODE), provincia_envio_cod:Sx(r.DELIVERYCOUNTY),
      pais_envio_cod:Sx(r.DELIVERYCOUNTRYREGIONID), uen:Sx(r.UEN), familia:Sx(r.FAMILIA), producto:Sx(r.PRODUCTO), articulo_nombre:Sx(r.ITEMNAME), origen:Sx(r.ORIGEN), zona:Sx(r.Zona),
      pais:Sx(r.PAIS) ? Sx(r.PAIS).toUpperCase() : null, provincia_envio:Sx(r["PROVINCIA ENVIO"]), tipo_cliente:Sx(r.SHOPGROUPID), cliente_alta:TS(r["DATECREATED CUSTOMER"]), delegado:Sx(r.Delegado),
      provincia_cliente:Sx(r["PROVINCIA cliente"]), top:String(r.TOP) === "1" }));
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
    const wc = wb.Sheets["CarteraPendiente"];
    if (wc){
      paso = "actualizar la cartera pendiente";
      const K = XLSX.utils.sheet_to_json(wc, { defval:null, raw:true }).filter(r => r.SALESID);
      const kr = K.map(r => ({ lote:Sx(r.INVENTTRANSID), pedido:Sx(r.SALESID), cliente_nombre:Sx(r.SALESNAME), cliente_id:Sx(r.CUSTACCOUNT), linea:N(r.LINENUM), articulo_id:Sx(r.ITEMID), config_id:Sx(r.CONFIGID), talla_id:Sx(r.INVENTSIZEID),
        descripcion:Sx(r.NAME), almacen:Sx(r.INVENTLOCATIONID), cantidad:N(r.SALESQTY), pendiente:N(r.REMAINSALESPHYSICAL), precio:N(r.SALESPRICE), dto:N(r.LINEDISC), dto_pct:N(r.LINEPERCENT), importe:N(r.LINEAMOUNT),
        moneda:Sx(r.CURRENCYCODE), fecha_pedido:TS(r.CREATEDDATETIME), fecha_entrega_solicitada: r.RECEIPTDATEREQUESTED && TS(r.RECEIPTDATEREQUESTED) ? TS(r.RECEIPTDATEREQUESTED).slice(0,10) : null, grupo_comercial:Sx(r.SALESGROUP),
        grupo_comercial_nombre:Sx(r["Desc. SALESGROUP"]), pedido_cliente:Sx(r.PURCHORDERFORMNUM), provincia_envio_cod:Sx(r.DELIVERYCOUNTY), pais_envio_cod:Sx(r.DELIVERYCOUNTRYREGIONID),
        importe_pendiente:N(r["REMAIN LINEAMOUNT"]), uen:Sx(r.UEN), familia:Sx(r.FAMILIA), producto:Sx(r.PRODUCTO), articulo_nombre:Sx(r.ITEMNAME), origen:Sx(r.Origen) }));
      set("Actualizando la cartera pendiente…");
      const cc = await sb.schema("core").from("cargas").insert({ tipo:"cartera", fichero:file.name, periodo:String(y), filas:kr.length, fecha_datos:new Date(file.lastModified || Date.now()).toISOString(), notas:"Carga desde la app" }).select("id").single(); if (cc.error) throw cc.error;
      for (let i = 0; i < kr.length; i += 500){ const r = await sb.schema("ax").from("cartera_pendiente").insert(kr.slice(i, i+500).map(x => Object.assign({ carga_id:cc.data.id }, x))); if (r.error) throw r.error; }
      const dc = await sb.schema("ax").from("cartera_pendiente").delete().neq("carga_id", cc.data.id); if (dc.error) throw dc.error;
    }
    set(`Hecho: ${rows.length.toLocaleString("es-ES")} líneas de ${y} cargadas${wc ? " y cartera pendiente actualizada" : ""}.`); toast("Datos de la demanda actualizados");
    limpiarCache(); render();
  } catch(e){
    console.error(e);
    // si falló al guardar las líneas nuevas, se quitan las que llegaron a entrar para no duplicar
    if (nuevaCarga){ for (let m = 1; m <= 12; m++) await sb.schema("ax").from("pedidos_venta_diario").delete().eq("carga_id", nuevaCarga).eq("mes", m); await sb.schema("ax").from("pedidos_venta_diario").delete().eq("carga_id", nuevaCarga); }
    set(`No se ha podido cargar (al ${paso}): ${errTxt(e)}.${nuevaCarga ? " Los datos anteriores se mantienen." : ""}`);
  }
  inp.disabled = false; inp.value = "";
}
