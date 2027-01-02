// APP B10 · Comercial › Incidencias SAT
// Traslada a la web el Power BI «B10_Incidencias» (páginas Seguimiento temporal, Producto, Comercial y Análisis por cliente)
// a partir de la hoja «INCIDENCIAS» del Excel b10_Incidencias_v200 de AX, en comercial.incidencias (migración 58).
// Una fila del Excel = una línea (expediente › orden de trabajo › artículo): se cuentan EXPEDIENTES DISTINTOS (el Power BI
// contaba filas) y se suman las unidades. Los cálculos se hacen en el navegador (unas 1.000 líneas por año).
// Pestañas: Seguimiento temporal, Comparativa N-1 (diseño de Cierres), Producto, Equipo SAT, Clientes y Detalle.
// Permiso: «incidencias». La ficha del cliente del CRM lee la misma tabla (pestaña Incidencias) con las funciones exportadas.
import { sb, ctx, render, cabecera, nivel } from "../app.js";
import { el, toast, ddMulti, exportarVista, sheet, saveXlsx, stamp } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";

const MOD = "incidencias";
const puedeEd = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
export const MESES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
export const MESES_L = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const VER_MAX = 200;
// Orden fijo de los departamentos (el resto, por volumen)
export const ORD_DEP = ["Transporte","Producción","Comercial","Almacén","Compras"];
const ORD_UEN = ["U.E.N. - Ducha","U.E.N. - Baño","U.E.N. - Aseo","U.E.N. - Muebles","Otros Ingresos"];

// ---------- Formatos ----------
const nf = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES");
const ent = v => !v ? "" : nf(v);
const pctf = (v, d = 1) => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
export const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const varf = (a, b) => b ? (a - b) / Math.abs(b) : null;
// En incidencias, subir es malo: más expedientes = rojo
export const deltaInc = (a, b, txt) => { const v = varf(a, b); if (v == null) return b === 0 && a ? { t:`nuevo ${txt}`, c:"down" } : null;
  return { t:`${v > 0 ? "+" : ""}${pctf(v)} ${txt}`, c: Math.abs(v) < 0.0005 ? "" : v > 0 ? "down" : "up" }; };
// Códigos dados de baja en AX llevan «@» delante: se muestran sin la arroba y con «(baja)»
export const limpia = v => { if (v == null) return null; const s = String(v).replace(/\s+/g, " ").trim(); if (!s) return null; return /^@/.test(s) ? s.replace(/^@+/, "").trim() + " (baja)" : s; };
const kpi = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s){ const x = typeof s === "string" ? { t:s } : s; d.append(el("span","delta" + (x.c ? " " + x.c : ""), x.t)); } return d; };
const seg = (opts, val, on) => { const s = el("div","seg"); for (const [v, t, title] of opts){ const b = el("button", null, t); b.type = "button"; if (title) b.title = title; b.setAttribute("aria-pressed", String(val === v)); b.addEventListener("click", () => on(v)); s.append(b); } return s; };
const fld = (lab, node) => { const d = el("div","fld"); d.append(el("span",null,lab), node); return d; };

// ---------- Preparación de las líneas (también la usa la ficha del CRM) ----------
const hoyK = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; })();
export const diasDesde = k => k ? Math.round((Date.parse(hoyK) - Date.parse(k.slice(0,10))) / 864e5) : null;
// Semana ISO (lunes a domingo) de una fecha aaaa-mm-dd → { s: número, lunes: aaaa-mm-dd }
function semanaIso(k){
  const d = new Date(Date.UTC(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10))), dw = (d.getUTCDay() + 6) % 7;
  const lunes = new Date(d); lunes.setUTCDate(d.getUTCDate() - dw);
  const jue = new Date(d); jue.setUTCDate(d.getUTCDate() - dw + 3);
  const ini = new Date(Date.UTC(jue.getUTCFullYear(), 0, 4)); const s = 1 + Math.round(((jue - ini) / 864e5 - 3 + ((ini.getUTCDay() + 6) % 7)) / 7);
  return { s, lunes: lunes.toISOString().slice(0,10) };
}
export function prepara(x){
  const f = x.fecha_creacion;
  x.anio = +f.slice(0,4); x.mes = +f.slice(5,7); x.dia = +f.slice(8,10);
  const w = semanaIso(f); x.sem = w.s; x.lunes = w.lunes;
  x.cantidad = +x.cantidad || 0;
  x.abierto = (x.estado_expediente || "").toLowerCase() !== "cerrado";
  x.esPart = !!x.particular_cod;
  // Retraso en el alta = fecha de creación − fecha de aviso del cliente, en días (0 = el mismo día)
  x.diasAlta = x.fecha_aviso ? Math.round((Date.parse(f) - Date.parse(x.fecha_aviso)) / 864e5) : null;
  x.retraso = x.diasAlta > 0;
  x.tramoAlta = x.diasAlta == null ? "Sin fecha de aviso" : x.diasAlta < 0 ? "Aviso posterior al alta (revisar)" : x.diasAlta === 0 ? "Mismo día" : x.diasAlta === 1 ? "1 día" : x.diasAlta <= 7 ? "2–7 días" : "Más de 7 días";
  x.dep = limpia(x.departamento) || "(sin departamento)";
  x.mot = limpia(x.motivo) || "(sin motivo)";
  x.sol = limpia(x.solucion) || "(sin solución)";
  x.uenL = x.uen || "(sin UEN)"; x.famL = x.familia || "(sin familia)";
  x.age = x.agencia || "(sin agencia)";
  x.gcl = !x.grupo_cliente || x.grupo_cliente === "NOGRUPO" ? "(sin grupo)" : x.grupo_cliente;
  x.cre = x.creado_por || "(sin dato)";
  x.del = x.responsable_ventas || "(sin delegado)";
  x.est = x.estado_expediente || "(sin estado)";
  return x;
}
// Acumulador: expedientes distintos, unidades, abiertos, con retraso de alta y de particulares
export const nuevo = () => ({ e:new Set(), u:0, ab:new Set(), rt:new Set(), pa:new Set(), dAlta:new Map() });
// Días medios de retraso en el alta (por expediente, solo los que tienen fecha de aviso; los negativos cuentan como 0)
export const mediaAlta = a => { let s = 0, n = 0; for (const d of a.dAlta.values()){ s += Math.max(0, d); n++; } return n ? s / n : null; };
export function suma(a, x){ if (x.diasAlta != null && !a.dAlta.has(x.expediente)) a.dAlta.set(x.expediente, x.diasAlta); a.e.add(x.expediente); a.u += x.cantidad; if (x.abierto) a.ab.add(x.expediente); if (x.retraso) a.rt.add(x.expediente); if (x.esPart) a.pa.add(x.expediente); }
export function agrupar(lineas, clave){ const m = new Map(), t = nuevo(); for (const x of lineas){ const k = clave(x); if (k == null) continue; if (!m.has(k)) m.set(k, nuevo()); suma(m.get(k), x); suma(t, x); } return { m, t }; }
export const ordDep = (a, b) => { const i = ORD_DEP.indexOf(a), j = ORD_DEP.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j) || a.localeCompare(b, "es"); };
// Expedientes (una entrada por código, con sus líneas), del más reciente al más antiguo
export function expedientes(lineas){
  const m = new Map();
  for (const x of lineas){
    if (!m.has(x.expediente)) m.set(x.expediente, { exp:x.expediente, x, lineas:[], u:0, deps:new Set(), mots:new Set(), sols:new Set() });
    const e = m.get(x.expediente); e.lineas.push(x); e.u += x.cantidad; e.deps.add(x.dep); e.mots.add(x.mot); e.sols.add(x.sol);
  }
  return [...m.values()].sort((a, b) => (b.x.fecha_creacion || "").localeCompare(a.x.fecha_creacion || "") || b.exp.localeCompare(a.exp));
}
export async function leerIncidencias(filtro){
  const out = [];
  for (let i = 0; ; i += 1000){
    let q = cm().from("incidencias").select("*").order("fecha_creacion").order("expediente").order("id").range(i, i + 999);
    if (filtro) q = filtro(q);
    const { data, error } = await q; if (error) throw error;
    out.push(...data); if (data.length < 1000) break;
  }
  return out.map(prepara);
}
export async function ultimaCargaInc(){ const c = await sb.schema("core").from("cargas").select("fichero,fecha_datos,cargado_en,filas").eq("tipo","incidencias").order("cargado_en",{ ascending:false }).limit(1); return (c.data || [])[0] || null; }

// ---------- Estado del módulo ----------
// Filtros: cada uno con su campo de la línea (clave) y su etiqueta
const FILTROS = [
  ["dep","Departamento", x => x.dep],
  ["mot","Motivo", x => x.mot],
  ["sol","Solución", x => x.sol],
  ["uen","UEN", x => x.uenL],
  ["fam","Familia", x => x.famL],
  ["age","Agencia", x => x.age],
  ["cre","Creado por", x => x.cre],
  ["gcl","Grupo de cliente", x => x.gcl],
  ["cli","Cliente", x => x.cliente_cod || "(sin código)"],
  ["del","Delegado", x => x.del],
  ["est","Estado expediente", x => x.est],
  ["par","Particular", x => x.esPart ? "Sí" : "No"],
  ["ret","Retraso en el alta", x => x.tramoAlta],
];
const FK = Object.fromEntries(FILTROS.map(([k, l, g]) => [k, { l, g }]));
const S = { rows:null, carga:null, loading:false, error:null, tab:"seguimiento", anio:null, mes:null, per:"acum", medida:"exp",
  f:Object.fromEntries(FILTROS.map(([k]) => [k, []])), q:"", ab:new Map(), lim:VER_MAX, msg:null, cmpPor:"dep", verTodo:new Set() };

// Desde la ficha del CRM: abrir el módulo filtrado por un cliente
export function abrirConCliente(cod){ for (const [k] of FILTROS) S.f[k] = []; S.f.cli = [cod]; S.tab = "clientes"; location.hash = "incidencias"; render(); }

async function cargar(){
  S.loading = true;
  try{
    const [rows, carga] = await Promise.all([leerIncidencias(), ultimaCargaInc()]);
    S.rows = rows; S.carga = carga; S.error = null;
    const fmax = rows.reduce((m, x) => x.fecha_creacion > m ? x.fecha_creacion : m, "");
    S.fmax = fmax || null;
    if (fmax && (!S.anio || !rows.some(x => x.anio === S.anio))){ S.anio = +fmax.slice(0,4); S.mes = +fmax.slice(5,7); }
  } catch(e){ console.error(e); S.rows = []; S.error = (e.message || "error") + ((e.message || "").match(/permission|does not exist|schema/i) ? ". ¿Está ejecutada la migración 58 en Supabase?" : ""); }
  S.loading = false; render();
}

// Filtros (salvo uno, para las opciones en cascada)
const pasa = (x, salvo) => FILTROS.every(([k, , g]) => k === salvo || !S.f[k].length || S.f[k].includes(g(x)));
// Periodo: año elegido, acumulado enero–mes o solo el mes. En el último mes con datos, el año anterior se corta al mismo día.
function periodo(){
  const Y = S.anio, h = S.mes, d = S.per === "mes" ? h : 1;
  const ult = S.fmax && +S.fmax.slice(0,4) === Y && +S.fmax.slice(5,7) === h ? +S.fmax.slice(8,10) : null;
  const en = (x, a) => x.anio === a && x.mes >= d && x.mes <= h && (!ult || x.mes < h || x.dia <= ult);
  const txtA = a => (d === h ? `${MESES_L[h - 1]} ${a}` : `ene–${MESES[h - 1].toLowerCase()} ${a}`) + (ult ? ` (hasta el ${ult})` : "");
  return { Y, Yp:Y - 1, d, h, ult, en, txt:txtA(Y), txtP:txtA(Y - 1), corto: d === h ? MESES_L[h - 1] : `ene–${MESES[h - 1].toLowerCase()}` };
}

// ================= Pantalla =================
export function renderIncidencias(app){
  document.title = "Comercial: incidencias SAT";
  cabecera(app, "Incidencias SAT", "Expedientes de incidencia de clientes y sus órdenes de trabajo: evolución, departamento responsable, motivo, producto, equipo del SAT y clientes.", { txt:"Comercial" }, MOD);
  const box = el("div","pad cie inc"); box.style.paddingBottom = "32px"; app.append(box);
  if (!S.rows){ if (!S.loading) cargar(); box.append(el("div","card empty","Cargando incidencias…")); return; }
  if (S.error){ box.append(el("p","err-msg","No se han podido leer las incidencias: " + S.error)); cargaBox(box); return; }
  if (!S.rows.length){ box.append(el("div","card empty","Todavía no hay incidencias cargadas. Sube el Excel b10_Incidencias (hoja «INCIDENCIAS») con «Actualizar con Excel».")); cargaBox(box, true); return; }

  // Pestañas
  const nav = el("nav","tabs");
  for (const [k, t] of [["seguimiento","Seguimiento temporal"],["comparativa","Comparativa N-1"],["producto","Producto"],["equipo","Equipo SAT"],["clientes","Clientes"],["detalle","Detalle de expedientes"]]){
    const a = el("a",null,t); a.href = "#incidencias"; if (S.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); S.tab = k; ctx.ui.dd = null; S.lim = VER_MAX; render(); }); nav.append(a);
  }
  if (puedeEd()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; inp.hidden = true;
    const up = el("button","btn primary small","Actualizar con Excel"); up.type = "button"; up.title = "Subir el Excel b10_Incidencias de AX (hoja INCIDENCIAS)"; up.style.marginLeft = "auto"; up.addEventListener("click", () => inp.click());
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], S.msg, inp)); });
    nav.append(up, inp);
  }
  box.append(nav);
  if (!S.msg) S.msg = el("p","hint upmsg");
  box.append(S.msg);

  // Controles: año, periodo, mes y medida
  const anios = [...new Set(S.rows.map(x => x.anio))].sort((a, b) => b - a);
  const ctl = el("div","ctrl"); ctl.style.marginTop = "12px";
  const sa = el("select"); for (const a of anios) sa.append(new Option(String(a), a)); sa.value = S.anio; sa.dataset.k = "inc-anio";
  const ultMes = a => S.fmax && +S.fmax.slice(0,4) === a ? +S.fmax.slice(5,7) : 12;
  // Al cambiar de año: hasta el último mes con datos (diciembre en los años cerrados)
  sa.addEventListener("change", () => { S.anio = +sa.value; S.mes = ultMes(S.anio); render(); });
  ctl.append(fld("Año", sa));
  const H = ultMes(S.anio); if (S.mes > H) S.mes = H;
  ctl.append(fld("Periodo", seg([["acum",`Acumulado enero–${MESES_L[S.mes - 1]}`],["mes",`Solo ${MESES_L[S.mes - 1]}`]], S.per, v => { S.per = v; render(); })));
  const sm = el("select"); for (let m = 1; m <= H; m++) sm.append(new Option(MESES_L[m - 1], m)); sm.value = S.mes; sm.dataset.k = "inc-mes";
  sm.addEventListener("change", () => { S.mes = +sm.value; render(); }); ctl.append(fld(S.per === "mes" ? "Mes" : "Hasta el mes de", sm));
  if (["seguimiento","comparativa","clientes"].includes(S.tab)) ctl.append(fld("Medida", seg([["exp","Expedientes"],["uds","Unidades"]], S.medida, v => { S.medida = v; render(); })));
  const acc = el("div","acc");
  const ex = el("button","btn","Exportar a Excel"); ex.type = "button";
  ex.addEventListener("click", () => S.tab === "detalle" ? exportarDetalle() : exportarVista(box.querySelector(".inc-cont"), `Incidencias ${S.tab} ${periodo().txt}`));
  acc.append(ex); ctl.append(acc); box.append(ctl);

  // Filtros en cascada (las opciones de cada uno dependen de los demás), como las segmentaciones del Power BI
  const fil = el("div","ctrl fil inc-fil");
  const P = periodo(), enP = S.rows.filter(x => P.en(x, P.Y) || P.en(x, P.Yp));
  const nomCli = new Map(); for (const x of S.rows) if (x.cliente_cod && !nomCli.has(x.cliente_cod)) nomCli.set(x.cliente_cod, x.cliente || x.cliente_cod);
  for (const [k, lab, g] of FILTROS){
    const abierto = ctx.ui.dd === "inc-" + k;
    let opts;
    if (abierto){
      const cnt = new Map(); for (const x of enP){ if (!pasa(x, k)) continue; const v = g(x); if (!cnt.has(v)) cnt.set(v, new Set()); cnt.get(v).add(x.expediente); }
      for (const v of S.f[k]) if (!cnt.has(v)) cnt.set(v, new Set());
      opts = [...cnt].map(([v, s]) => ({ v, l: k === "cli" ? (nomCli.get(v) || v) : v, sub: (k === "cli" ? v + " · " : "") + nf(s.size) + " exp." }));
      if (k === "dep") opts.sort((a, b) => ordDep(a.v, b.v)); else opts.sort((a, b) => cnt.get(b.v).size - cnt.get(a.v).size || a.l.localeCompare(b.l, "es"));
    } else opts = S.f[k].map(v => ({ v, l: k === "cli" ? (nomCli.get(v) || v) : v }));
    fil.append(ddMulti(ctx.ui, "inc-" + k, lab, opts, S.f[k], sel => { S.f[k] = sel; S.ab = new Map(); S.lim = VER_MAX; render(); }, render));
  }
  if (FILTROS.some(([k]) => S.f[k].length)){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.addEventListener("click", () => { for (const [k] of FILTROS) S.f[k] = []; S.ab = new Map(); render(); }); fil.append(q); }
  box.append(fil);

  const cont = el("div","inc-cont"); box.append(cont);
  const L = S.rows.filter(x => pasa(x));           // líneas que pasan los filtros (todos los años)
  const A = L.filter(x => P.en(x, P.Y)), B = L.filter(x => P.en(x, P.Yp));
  ({ seguimiento:tabSeguimiento, comparativa:tabComparativa, producto:tabProducto, equipo:tabEquipo, clientes:tabClientes, detalle:tabDetalle })[S.tab](cont, { L, A, B, P });

  const c = S.carga;
  box.append(el("p","hint", `Datos del fichero «${c ? c.fichero : "—"}» (hoja INCIDENCIAS)${c ? `, cargado el ${fec((c.cargado_en || "").slice(0,10))}` : ""}: ${nf(new Set(S.rows.map(x => x.expediente)).size)} expedientes (${nf(S.rows.length)} líneas) del ${fec(S.rows[0].fecha_creacion)} al ${fec(S.fmax)}. ` +
    "Se cuentan expedientes distintos (un expediente puede tener varias órdenes de trabajo y artículos) y se suman sus unidades; por eso, en los repartos por motivo o solución, un expediente con dos motivos cuenta en los dos. " +
    "Periodo por fecha de creación del expediente. Retraso en el alta: días entre el aviso del cliente (fecha del correo o la llamada, «Fecha de apertura» en AX) y la fecha en que se introduce el expediente en el sistema («Fecha creación»); con retraso, si es 1 día o más. Abierto: expediente no cerrado. Particular: expediente con código de particular. " +
    "«(baja)»: código dado de baja en AX (en el Excel lleva @ delante). Semanas ISO, de lunes a domingo."));
  cargaBox(box);
}

// ---------- KPI comunes ----------
function kpis(box, A, B, P){
  const a = nuevo(), b = nuevo(); for (const x of A) suma(a, x); for (const x of B) suma(b, x);
  const vs = `vs ${P.Yp}`, k = el("div","kpis");
  const pr = (s, t) => t.e.size ? s.size / t.e.size : null;
  const pp = (x, y) => x == null || y == null ? null : { t:`${(x - y) * 100 > 0 ? "+" : ""}${((x - y) * 100).toLocaleString("es-ES", { maximumFractionDigits:1 })} pp ${vs}`, c: Math.abs(x - y) < 0.0005 ? "" : x > y ? "down" : "up" };
  k.append(
    kpi(`Expedientes · ${P.txt}`, nf(a.e.size), deltaInc(a.e.size, b.e.size, vs)),
    kpi("Unidades afectadas", nf(a.u), deltaInc(a.u, b.u, vs)),
    kpi("Abiertos del periodo", nf(a.ab.size), { t:`${pctf(pr(a.ab, a))} del periodo` }, a.ab.size ? "warn" : ""),
    kpi("Retraso medio en el alta", mediaAlta(a) == null ? "—" : `${mediaAlta(a).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 })} días`,
      { t:`${pctf(pr(a.rt, a))} con retraso${mediaAlta(b) == null ? "" : ` · ${mediaAlta(b).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 })} días en ${P.Yp}`}`, c: mediaAlta(b) == null || Math.abs(mediaAlta(a) - mediaAlta(b)) < 0.05 ? "" : mediaAlta(a) > mediaAlta(b) ? "down" : "up" }),
    kpi("De particulares", pctf(pr(a.pa, a)), { t:`${nf(a.pa.size)} expedientes` }),
  );
  box.append(k);
  return { a, b };
}

// ---------- Tabla en árbol (grupos plegables) ----------
// niveles: [{ k: x => clave, lab?: clave => texto, ord?: "clave"|"valor"|fn }]; colKey: x => clave de columna (o "A"/"B")
function arbol(lineas, niveles, colKey){
  const raiz = { hijos:new Map(), acc:new Map(), tot:nuevo() };
  for (const x of lineas){
    const ck = colKey(x); if (ck == null) continue;
    const add = n => { if (!n.acc.has(ck)) n.acc.set(ck, nuevo()); suma(n.acc.get(ck), x); suma(n.tot, x); };
    let n = raiz; add(n);
    niveles.forEach((nv, i) => { const k = nv.k(x); if (!n.hijos.has(k)) n.hijos.set(k, { k, niv:i, hijos:new Map(), acc:new Map(), tot:nuevo() }); n = n.hijos.get(k); add(n); });
  }
  return raiz;
}
const medida = a => !a ? 0 : S.medida === "uds" ? a.u : a.e.size;
function tablaArbol(box, titulo, raiz, niveles, cols, opts = {}){
  if (titulo) box.append(el("h3","cie-h3", titulo));
  const w = el("div","tblwrap cie-wrap inc-wrap"), t = el("table","tbl fija cie-tbl inc-tbl" + (cols.length <= 7 ? " cie-estrecha" : "")); w.append(t);
  const th = t.createTHead();
  if (opts.grupos){
    let n0 = 0; opts.grupos.forEach((g, gi) => { if (gi && cols[n0]) cols[n0] = { ...cols[n0], cls:((cols[n0].cls || "").replace("cie-gini","") + " cie-gini").trim() }; n0 += g.n; });
    const tr = el("tr","cie-gr"); tr.append(el("th")); opts.grupos.forEach((g, gi) => { const x = el("th","n" + (gi ? " cie-gini" : ""), g.lab); x.colSpan = g.n; tr.append(x); }); th.append(tr); }
  const hr = el("tr"); hr.append(el("th", null, opts.lab0 || "")); for (const c of cols){ const x = el("th","n" + (c.cls ? " " + c.cls : ""), c.lab); if (c.title) x.title = c.title; hr.append(x); } th.append(hr);
  const tb = el("tbody"); t.append(tb);
  const defNiv = opts.defNiv ?? 0, tab = opts.tab || S.tab;
  const tot = raiz;
  const baja = (n, ruta) => {
    const nv = niveles[n === raiz ? 0 : n.niv + 1]; if (!nv) return;
    let h = [...n.hijos.values()];
    const ord = nv.ord || "valor";
    h.sort(typeof ord === "function" ? (a, b) => ord(a.k, b.k) : ord === "clave" ? (a, b) => String(a.k).localeCompare(String(b.k), "es", { numeric:true }) : (a, b) => (opts.valOrd ? opts.valOrd(b) - opts.valOrd(a) : medida(b.tot) - medida(a.tot)) || String(a.k).localeCompare(String(b.k), "es"));
    for (const c of h){
      const key = tab + "|" + ruta + "›" + c.k, tiene = c.hijos.size > 0 && !!niveles[c.niv + 1];
      const ab = tiene && (S.ab.has(key) ? S.ab.get(key) : c.niv < defNiv);
      const tr = el("tr", c.niv === 0 && niveles.length > 1 ? "wk" : null), td = el("td");
      td.style.paddingLeft = (8 + 16 * c.niv + (tiene ? 0 : 24)) + "px";
      if (tiene){ const b = el("button","pto-tog", ab ? "▾" : "▸"); b.type = "button"; b.title = ab ? "Agrupar" : "Desplegar"; b.setAttribute("aria-expanded", String(ab));
        b.addEventListener("click", () => { S.ab.set(key, !ab); render(); }); td.append(b); }
      const txt = nv.lab ? nv.lab(c.k) : String(c.k);
      if (nv.filtro){ const a = el("a","cie-lnk", txt); a.href = "#"; a.title = S.f[nv.filtro].includes(c.k) ? "Quitar este filtro" : "Filtrar por este valor (como en el Power BI)"; a.addEventListener("click", e => { e.preventDefault(); toggleFiltro(nv.filtro, c.k); }); td.append(a); }
      else td.append(document.createTextNode(txt));
      if (nv.nota){ const nt = nv.nota(c); if (nt) td.append(el("small","cie-nota", nt)); }
      if (nv.extra) nv.extra(c, td);
      tr.append(td);
      for (const col of cols) tr.append(celda(col, c, tot));
      tb.append(tr);
      if (ab) baja(c, ruta + "›" + c.k);
    }
  };
  baja(raiz, "");
  const tr = el("tr","cie-calc"); tr.append(el("td",null, opts.labTot || "Total"));
  for (const col of cols) tr.append(celda(col, raiz, tot));
  tb.append(tr);
  box.append(w);
}
function celda(col, n, tot){
  const v = col.val(n, tot); let txt = "", cls = "n" + (col.cls ? " " + col.cls : "");
  if (col.fmt === "pct") txt = pctf(v);
  else if (col.fmt === "var"){ if (v != null){ txt = (v > 0 ? "+" : "") + pctf(v); if (Math.abs(v) >= 0.0005) cls += v > 0 ? " down" : " up"; } }
  else if (col.fmt === "dec") txt = v == null ? "" : v.toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 });
  else if (col.fmt === "dif"){ if (v){ txt = (v > 0 ? "+" : "") + nf(v); cls += v > 0 ? " down" : " up"; } }
  else txt = ent(v);
  return el("td", cls, txt);
}
function toggleFiltro(k, v){ const s = S.f[k]; S.f[k] = s.includes(v) ? s.filter(x => x !== v) : [...s, v]; S.ab = new Map(); S.lim = VER_MAX; render(); }

// Reparto simple por una dimensión (las tablas pequeñas del Power BI): expedientes y unidades con su %
function tablaDim(box, titulo, lineas, k, opts = {}){
  const g = opts.g || FK[k].g, { m, t } = agrupar(lineas, g);
  const card = el("div","card inc-dim"); card.append(el("h3","cie-h3", titulo));
  let ks = [...m.keys()];
  ks.sort(opts.ord || (k === "dep" ? ordDep : (a, b) => (opts.porUds ? m.get(b).u - m.get(a).u : m.get(b).e.size - m.get(a).e.size) || String(a).localeCompare(String(b), "es")));
  const max = opts.max || 10, todo = S.verTodo.has(S.tab + k + titulo);
  const vis = todo ? ks : ks.slice(0, max);
  const tbl = el("table","tbl inc-mini"), th = el("thead"), hr = el("tr");
  hr.append(el("th", null, FK[k] ? FK[k].l : titulo), el("th","n","Exped."), el("th","n","%"), el("th","n","Unid."), el("th","n","%")); th.append(hr); tbl.append(th);
  const tb = el("tbody");
  for (const v of vis){
    const a = m.get(v), tr = el("tr"); const td = el("td");
    const lab = opts.lab ? opts.lab(v) : v;
    if (FK[k]){ const lk = el("a","cie-lnk" + (S.f[k].includes(v) ? " inc-on" : ""), lab); lk.href = "#"; lk.title = S.f[k].includes(v) ? "Quitar este filtro" : "Filtrar por este valor"; lk.addEventListener("click", e => { e.preventDefault(); toggleFiltro(k, v); }); td.append(lk); }
    else td.append(lab);
    tr.append(td, el("td","n", nf(a.e.size)), el("td","n", pctf(t.e.size ? a.e.size / t.e.size : null)), el("td","n", ent(a.u)), el("td","n", pctf(t.u ? a.u / t.u : null)));
    tb.append(tr);
  }
  const tf = el("tr","cie-calc"); tf.append(el("td",null,"Total"), el("td","n", nf(t.e.size)), el("td","n", t.e.size ? "100 %" : ""), el("td","n", ent(t.u)), el("td","n", t.u ? "100 %" : "")); tb.append(tf);
  tbl.append(tb); const w = el("div","tblwrap inc-miniwrap"); w.append(tbl); card.append(w);
  if (ks.length > max){ const b = el("button","btn small", todo ? "Ver menos" : `Ver todos (${ks.length})`); b.type = "button"; b.addEventListener("click", () => { const id = S.tab + k + titulo; todo ? S.verTodo.delete(id) : S.verTodo.add(id); render(); }); card.append(b); }
  if (!t.e.size) card.append(el("p","hint","Sin expedientes."));
  box.append(card);
}

// ---------- Gráfico mensual: año elegido (barras por departamento) frente al anterior (línea) ----------
function grafico(box, L, P){
  const Y = P.Y, Yp = P.Yp, H = S.fmax && +S.fmax.slice(0,4) === Y ? +S.fmax.slice(5,7) : 12;
  const deps = [...new Set(L.filter(x => x.anio === Y).map(x => x.dep))].sort(ordDep);
  // El mes en curso se compara con el año anterior hasta el mismo día
  const corte = S.fmax && +S.fmax.slice(0,4) === Y ? { m:+S.fmax.slice(5,7), d:+S.fmax.slice(8,10) } : null;
  const val = (a, m, dep) => { const s = new Set(); let u = 0; for (const x of L) if (x.anio === a && x.mes === m && (!dep || x.dep === dep) && !(a === Yp && corte && m === corte.m && x.dia > corte.d)){ s.add(x.expediente); u += x.cantidad; } return S.medida === "uds" ? u : s.size; };
  const barras = Array.from({ length:12 }, (_, i) => deps.map(d => i < H ? val(Y, i + 1, d) : 0));
  const tot = barras.map((b, i) => i < H ? val(Y, i + 1) : null), prev = Array.from({ length:12 }, (_, i) => val(Yp, i + 1));
  const W = 760, Hh = 240, pl = 40, pr = 10, pt = 14, pb = 26;
  const mx = Math.max(1, ...tot.filter(v => v != null), ...prev) * 1.08;
  const bw = (W - pl - pr) / 12, x = i => pl + bw * i, y = v => pt + (Hh - pt - pb) * (1 - v / mx);
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"); svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`); svg.setAttribute("class","cie-graf inc-graf"); svg.setAttribute("role","img");
  svg.setAttribute("aria-label", `${S.medida === "uds" ? "Unidades" : "Expedientes"} por mes ${Y} frente a ${Yp}`);
  const mk = (t, at, txt) => { const e = document.createElementNS(ns, t); for (const k in at) e.setAttribute(k, at[k]); if (txt != null){ const tt = document.createElementNS(ns, "title"); tt.textContent = txt; e.append(tt); } svg.append(e); return e; };
  const paso = [1,2,5,10,20,25,50,100,200,250,500,1000].find(p => mx / p <= 6) || 1000;
  for (let v = 0; v <= mx; v += paso){ mk("line", { x1:pl, x2:W - pr, y1:y(v), y2:y(v), class: v ? "rej" : "cero" }); const t = mk("text", { x:pl - 6, y:y(v) + 4, "text-anchor":"end" }); t.textContent = nf(v); }
  barras.forEach((b, i) => {
    let acc = 0;
    b.forEach((v, j) => { if (!v) return; mk("rect", { x:x(i) + bw * 0.18, width:bw * 0.64, y:y(acc + v), height:y(acc) - y(acc + v), class:"b" + Math.min(j, 5) }, `${deps[j]} · ${MESES_L[i]} ${Y}: ${nf(v)}`); acc += v; });
    if (tot[i]){ const t = mk("text", { x:x(i) + bw / 2, y:y(tot[i]) - 4, "text-anchor":"middle", class:"inc-gtot" }); t.textContent = nf(tot[i]); }
    const t = mk("text", { x:x(i) + bw / 2, y:Hh - 8, "text-anchor":"middle" }); t.textContent = MESES[i];
  });
  if (prev.some(v => v)){
    mk("polyline", { points: prev.map((v, i) => `${x(i) + bw / 2},${y(v)}`).join(" "), class:"inc-prev", fill:"none" });
    prev.forEach((v, i) => mk("circle", { cx:x(i) + bw / 2, cy:y(v), r:3, class:"inc-prevp" }, `${MESES_L[i]} ${Yp}: ${nf(v)}`));
  }
  const card = el("div","card cie-gcard inc-gcard"); card.append(el("h3","cie-h3", `${S.medida === "uds" ? "Unidades" : "Expedientes"} por mes: ${Y} por departamento frente al total de ${Yp}${corte ? ` (${MESES_L[corte.m - 1]}, hasta el día ${corte.d} en los dos años)` : ""}`));
  const ley = el("div","inc-ley"); deps.forEach((d, j) => ley.append(el("span","b" + Math.min(j, 5), d))); ley.append(el("span","inc-lprev", `Total ${Yp}`)); card.append(ley, svg); box.append(card);
}

// ================= Seguimiento temporal (página 1 del Power BI) =================
function tabSeguimiento(box, { L, A, B, P }){
  kpis(box, A, B, P);
  grafico(box, L, P);
  // Mes › Semana × departamento (las dos matrices del Power BI: expedientes y unidades, según la medida)
  const deps = [...new Set(A.map(x => x.dep))].sort(ordDep);
  // La semana que empieza en un mes y acaba en otro sale en los dos meses, con los días de cada uno
  const niv = [
    { k:x => x.mes, ord:"clave", lab:m => `${MESES_L[m - 1][0].toUpperCase()}${MESES_L[m - 1].slice(1)} ${P.Y}` },
    { k:x => x.lunes, ord:"clave", lab:l => { const fin = new Date(Date.parse(l) + 6 * 864e5); return `Semana ${semanaIso(l).s} · ${fec(l).slice(0,5)}–${String(fin.getUTCDate()).padStart(2,"0")}/${String(fin.getUTCMonth() + 1).padStart(2,"0")}`; } },
  ];
  const raiz = arbol(A, niv, x => x.dep);
  const cols = [...deps.map(d => ({ lab:d, val:n => medida(n.acc.get(d)) })), { lab:"Total", cls:"cie-acu", val:n => medida(n.tot) }, { lab:"% s/ total", fmt:"pct", val:(n, t) => medida(t.tot) ? medida(n.tot) / medida(t.tot) : null }];
  tablaArbol(box, `${S.medida === "uds" ? "Unidades" : "Expedientes creados"} por mes, semana y departamento · ${P.txt}`, raiz, niv, cols, { lab0:"Mes › Semana", defNiv: P.d === P.h ? 1 : 0, labTot:`Total ${P.txt}` });
  // Repartos (tablas laterales del Power BI)
  const g = el("div","inc-grid");
  tablaDim(g, "Por persona que lo crea", A, "cre");
  tablaDim(g, "Departamento responsable", A, "dep");
  tablaDim(g, "Motivos", A, "mot");
  tablaDim(g, "Solución", A, "sol");
  tablaDim(g, "Familia", A, "fam", { porUds:true });
  tablaDim(g, "Particulares", A, "par");
  const ORD_T = ["Mismo día","1 día","2–7 días","Más de 7 días","Aviso posterior al alta (revisar)","Sin fecha de aviso"];
  tablaDim(g, "Retraso en el alta (días del aviso a la creación)", A, "ret", { ord:(p, q) => ORD_T.indexOf(p) - ORD_T.indexOf(q) });
  box.append(g);
}

// ================= Comparativa N-1 (diseño de Cierres) =================
const AGRUP = {
  dep: { t:"Departamento › Motivo", niv:[{ k:x => x.dep, ord:ordDep, filtro:"dep" }, { k:x => x.mot, filtro:"mot" }] },
  uen: { t:"UEN › Familia", niv:[{ k:x => x.uenL, ord:(a, b) => { const i = ORD_UEN.indexOf(a), j = ORD_UEN.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); }, filtro:"uen" }, { k:x => x.famL, filtro:"fam" }] },
  sol: { t:"Solución", niv:[{ k:x => x.sol, filtro:"sol" }] },
  cli: { t:"Grupo de cliente › Cliente", niv:[{ k:x => x.gcl, filtro:"gcl" }, { k:x => x.cliente_cod || "(sin código)", filtro:"cli", lab:null }] },
  cre: { t:"Persona que lo crea", niv:[{ k:x => x.cre, filtro:"cre" }] },
  age: { t:"Agencia de transporte", niv:[{ k:x => x.age, filtro:"age" }] },
};
function tabComparativa(box, { L, A, B, P }){
  kpis(box, A, B, P);
  const ctl = el("div","ctrl cie-sub");
  ctl.append(fld("Agrupar por", seg(Object.entries(AGRUP).map(([k, v]) => [k, v.t]), S.cmpPor, v => { S.cmpPor = v; render(); })));
  box.append(ctl);
  if (!B.length && !L.some(x => x.anio === P.Yp)) box.append(el("p","cie-aviso", `No hay incidencias de ${P.Yp} en los datos cargados: la comparación sale vacía.`));
  const ag = AGRUP[S.cmpPor];
  const nombre = new Map(); for (const x of L) if (x.cliente_cod) nombre.set(x.cliente_cod, x.cliente);
  const niv = ag.niv.map(n => n.filtro === "cli" ? { ...n, lab:c => nombre.get(c) || c } : n);
  const raiz = arbol([...A, ...B], niv, x => x.anio === P.Y ? "A" : "B");
  const mA = n => medida(n.acc.get("A")), mB = n => medida(n.acc.get("B"));
  const cols = [
    { lab:`${S.medida === "uds" ? "Unid." : "Exped."} ${P.Y}`, cls:"cie-acu", val:n => mA(n) },
    { lab:"% s/ total", fmt:"pct", val:(n, t) => mA(t) ? mA(n) / mA(t) : null },
    { lab:`${S.medida === "uds" ? "Unid." : "Exped."} ${P.Yp}`, cls:"cie-gini", val:n => mB(n) },
    { lab:"% s/ total", fmt:"pct", val:(n, t) => mB(t) ? mB(n) / mB(t) : null },
    { lab:"Diferencia", fmt:"dif", cls:"cie-gini", val:n => mA(n) - mB(n) },
    { lab:"Var. %", fmt:"var", val:n => mB(n) ? (mA(n) - mB(n)) / mB(n) : null },
  ];
  tablaArbol(box, null, raiz, niv, cols, { lab0:ag.t, grupos:[{ lab:`${P.Y} (${P.corto}${P.ult ? ", hasta el " + P.ult : ""})`, n:2 }, { lab:`${P.Yp} (${P.corto}${P.ult ? ", hasta el " + P.ult : ""})`, n:2 }, { lab:`${P.Y} frente a ${P.Yp}`, n:2 }],
    valOrd:n => mA(n) + mB(n) / 1e6, labTot:"Total", defNiv:0 });
  box.append(el("p","hint", `Mismo periodo en los dos años${P.ult ? ` (el último mes, hasta el día ${P.ult} en los dos, para comparar a misma fecha)` : ""}. Diferencia y Var. %: en rojo, más incidencias que el año anterior; en verde, menos. Pulsa un nombre para filtrar por él.`));
}

// ================= Producto (página 2 del Power BI) =================
function tabProducto(box, { A, B, P }){
  kpis(box, A, B, P);
  const art = x => (x.articulo || "(sin artículo)").trim();
  const desc = new Map(); for (const x of A){ const a = art(x); if (!desc.has(a) && x.descripcion) desc.set(a, x.descripcion.trim()); }
  const niv = [
    { k:x => x.uenL, ord:(a, b) => { const i = ORD_UEN.indexOf(a), j = ORD_UEN.indexOf(b); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); }, filtro:"uen" },
    { k:x => x.famL, filtro:"fam" },
    { k:art, nota:c => desc.get(c.k) || "" },
  ];
  const deps = [...new Set(A.map(x => x.dep))].sort(ordDep);
  const raizD = arbol(A, niv, x => x.dep);
  const cols = [
    { lab:"Unid.", cls:"cie-acu", val:n => n.tot.u },
    { lab:"% unid.", fmt:"pct", val:(n, t) => t.tot.u ? n.tot.u / t.tot.u : null },
    { lab:"Exped.", val:n => n.tot.e.size },
    ...deps.map(d => ({ lab:d, title:`Unidades con incidencia de ${d}`, val:n => (n.acc.get(d) || nuevo()).u })),
  ];
  tablaArbol(box, `Unidades con incidencia por UEN › Familia › Artículo · ${P.txt}`, raizD, niv, cols, { lab0:"UEN › Familia › Artículo", valOrd:n => n.tot.u, defNiv:1 });
  const g = el("div","inc-grid");
  tablaDim(g, "Departamento responsable", A, "dep", { porUds:true });
  tablaDim(g, "Motivos", A, "mot", { porUds:true });
  tablaDim(g, "Agencias de transporte", A, "age", { porUds:true });
  tablaDim(g, "UEN", A, "uen", { porUds:true });
  box.append(g);
  box.append(el("p","hint","En esta pestaña se ordena por unidades (como la página Producto del Power BI). Las columnas por departamento son unidades. Pulsa ▸ para bajar a familia y artículo."));
}

// ================= Equipo SAT (página «Comercial» del Power BI) =================
const TRAMOS = [[0, 7, "≤ 7 días"], [8, 30, "8–30 días"], [31, 90, "31–90 días"], [91, 1e9, "> 90 días"]];
function tabEquipo(box, { L, A, B, P }){
  kpis(box, A, B, P);
  // Por persona: creados, retraso en el alta, estado y solución
  const sols = [...agrupar(A, x => x.sol).m].sort((a, b) => b[1].e.size - a[1].e.size).map(([k]) => k);
  const top = sols.slice(0, 4), otras = sols.slice(4);
  const raiz = arbol(A, [{ k:x => x.cre }], x => top.includes(x.sol) ? x.sol : "otras");
  const pr = (a, t) => t ? a / t : null;
  const cols = [
    { lab:"Exped.", cls:"cie-acu", val:n => n.tot.e.size },
    { lab:"% s/ total", fmt:"pct", val:(n, t) => pr(n.tot.e.size, t.tot.e.size) },
    { lab:"Con retraso", cls:"cie-gini", title:"Expedientes creados 1 día o más después del aviso del cliente", val:n => n.tot.rt.size },
    { lab:"% retraso", fmt:"pct", val:n => pr(n.tot.rt.size, n.tot.e.size) },
    { lab:"Días medios", fmt:"dec", title:"Días medios entre el aviso y la creación del expediente", val:n => mediaAlta(n.tot) },
    { lab:"Abiertos", cls:"cie-gini", val:n => n.tot.ab.size },
    { lab:"Cerrados", val:n => n.tot.e.size - n.tot.ab.size },
    { lab:"Particulares", val:n => n.tot.pa.size },
    ...top.map((s, i) => ({ lab:s, cls: i ? "" : "cie-gini", val:n => (n.acc.get(s) || nuevo()).e.size })),
    ...(otras.length ? [{ lab:"Otras soluciones", title:otras.join(", "), val:n => (n.acc.get("otras") || nuevo()).e.size }] : []),
  ];
  tablaArbol(box, `Expedientes por persona que los crea · ${P.txt}`, raiz, [{ filtro:"cre" }], cols,
    { lab0:"Creado por", grupos:[{ lab:"Creados", n:2 }, { lab:"Retraso en el alta", n:3 }, { lab:"Estado y tipo", n:3 }, { lab:"Solución", n:top.length + (otras.length ? 1 : 0) }] });

  // Situación actual de los abiertos (cualquier fecha, con los filtros salvo el periodo)
  const abiertos = expedientes(L.filter(x => x.abierto)).map(e => (e.dias = diasDesde(e.x.fecha_creacion), e));
  box.append(el("h3","cie-h3", `Expedientes abiertos hoy, por antigüedad (${nf(abiertos.length)})`));
  if (!abiertos.length){ box.append(el("div","card empty","No hay expedientes abiertos con estos filtros.")); return; }
  const tramo = d => TRAMOS.findIndex(([a, b]) => d >= a && d <= b);
  const porP = new Map(); for (const e of abiertos){ const k = e.x.cre; if (!porP.has(k)) porP.set(k, { t:[0,0,0,0], n:0, est:new Map() }); const p = porP.get(k); p.t[tramo(e.dias)]++; p.n++; p.est.set(e.x.est, (p.est.get(e.x.est) || 0) + 1); }
  const t = el("table","tbl cie-tbl cie-estrecha inc-tbl"), th = el("thead"), hr = el("tr"); hr.append(el("th",null,"Creado por"), el("th","n","Abiertos"), ...TRAMOS.map(([, , l]) => el("th","n", l)), el("th","n","Más antiguo")); th.append(hr); t.append(th);
  const tb = el("tbody"), T = [0,0,0,0];
  for (const [k, p] of [...porP].sort((a, b) => b[1].n - a[1].n)){
    const viejo = Math.max(...abiertos.filter(e => e.x.cre === k).map(e => e.dias));
    const tr = el("tr"); tr.append(el("td",null,k), el("td","n b", nf(p.n)), ...p.t.map((v, i) => el("td","n" + (i === 3 && v ? " down" : ""), ent(v))), el("td","n", `${nf(viejo)} días`)); tb.append(tr); p.t.forEach((v, i) => T[i] += v);
  }
  const tf = el("tr","cie-calc"); tf.append(el("td",null,"Total"), el("td","n", nf(abiertos.length)), ...T.map(v => el("td","n", ent(v))), el("td","n","")); tb.append(tf); t.append(tb);
  const w = el("div","tblwrap"); w.append(t); box.append(w);
  // Lista de los abiertos, del más antiguo al más reciente
  box.append(el("h3","cie-h3","Abiertos del más antiguo al más reciente"));
  listaExpedientes(box, abiertos.sort((a, b) => b.dias - a.dias), { dias:true, max:50, id:"abiertos" });
  box.append(el("p","hint","Los abiertos no dependen del año ni del periodo elegidos (son la situación de hoy según el último fichero), pero sí de los demás filtros. La antigüedad se cuenta desde la creación del expediente: AX casi nunca trae la fecha de cierre, así que no se puede medir el tiempo de resolución de los cerrados."));
}

// ================= Clientes (página «Análisis por cliente» del Power BI) =================
function tabClientes(box, { L, A, B, P }){
  kpis(box, A, B, P);
  const nombre = new Map(); for (const x of L) if (x.cliente_cod) nombre.set(x.cliente_cod, x.cliente);
  const deps = [...new Set(A.map(x => x.dep))].sort(ordDep);
  const raiz = arbol([...A, ...B], [{ k:x => x.gcl }, { k:x => x.cliente_cod || "(sin código)" }], x => x.anio === P.Y ? "A:" + x.dep : "B");
  const tA = n => { const a = nuevo(); for (const [k, v] of n.acc) if (k.startsWith("A:")){ for (const e of v.e) a.e.add(e); a.u += v.u; for (const e of v.ab) a.ab.add(e); for (const e of v.pa) a.pa.add(e); } return a; };
  const cache = new WeakMap(), TA = n => { if (!cache.has(n)) cache.set(n, tA(n)); return cache.get(n); };
  const mB = n => medida(n.acc.get("B"));
  const cols = [
    { lab:`${S.medida === "uds" ? "Unid." : "Exped."} ${P.Y}`, cls:"cie-acu", val:n => medida(TA(n)) },
    { lab:"% s/ total", fmt:"pct", val:(n, t) => medida(TA(t)) ? medida(TA(n)) / medida(TA(t)) : null },
    { lab:`${P.Yp}`, title:`Mismo periodo de ${P.Yp}`, val:n => mB(n) },
    { lab:"Var. %", fmt:"var", val:n => mB(n) ? (medida(TA(n)) - mB(n)) / mB(n) : null },
    { lab:"Abiertos", cls:"cie-gini", val:n => TA(n).ab.size },
    { lab:"Particul.", val:n => TA(n).pa.size },
    ...deps.map((d, i) => ({ lab:d, cls: i ? "" : "cie-gini", title:`${S.medida === "uds" ? "Unidades" : "Expedientes"} de ${d} en ${P.Y}`, val:n => medida(n.acc.get("A:" + d)) })),
  ];
  const crm = nivel("crm");
  const niv = [
    { filtro:"gcl" },
    { filtro:"cli", lab:c => nombre.get(c) || c, nota:c => c.k, extra: crm ? (c, td) => { if (!c.k || c.k.startsWith("(")) return; const a = el("a","inc-crm","ficha ↗"); a.href = "#crm-cliente/" + encodeURIComponent(c.k); a.target = "_blank"; a.title = "Abrir la ficha del cliente en el CRM"; td.append(a); } : null },
  ];
  tablaArbol(box, `${S.medida === "uds" ? "Unidades" : "Expedientes"} por grupo de cliente y cliente · ${P.txt}`, raiz, niv, cols,
    { lab0:"Grupo de cliente › Cliente", valOrd:n => medida(TA(n)) + mB(n) / 1e6, defNiv: S.f.cli.length || S.f.gcl.length ? 1 : 0,
      grupos:[{ lab:`${P.Y}`, n:2 }, { lab:`Frente a ${P.Yp}`, n:2 }, { lab:"Estado", n:2 }, { lab:`Por departamento (${P.Y})`, n:deps.length }] });
  // Si hay un cliente elegido, su evolución mensual y sus expedientes (como la página del Power BI con la segmentación de cliente)
  if (S.f.cli.length === 1){
    const cod = S.f.cli[0];
    box.append(el("h3","cie-h3", `Expedientes de ${nombre.get(cod) || cod} · ${P.txt}`));
    listaExpedientes(box, expedientes(A), { max:100, id:"cliente" });
  } else box.append(el("p","hint","Elige un cliente (pulsando su nombre o en el filtro Cliente) para ver aquí sus expedientes. «ficha ↗» abre su ficha del CRM, con la pestaña de incidencias."));
}

// ================= Detalle de expedientes =================
function tabDetalle(box, { A }){
  const ctl = el("div","ctrl cie-sub");
  const q = el("input"); q.type = "search"; q.placeholder = "Expediente, cliente, artículo, pedido u observaciones"; q.value = S.q; q.dataset.k = "inc-q";
  q.addEventListener("input", () => { S.q = q.value; S.lim = VER_MAX; render(); });
  ctl.append(fld("Buscar", q)); box.append(ctl);
  const t = S.q.trim().toLowerCase();
  const E = expedientes(A).filter(e => !t || e.lineas.some(x => [x.expediente, x.cliente, x.cliente_cod, x.articulo, x.descripcion, x.pedido_venta, x.orden_trabajo, x.observaciones, x.particular].some(v => v && String(v).toLowerCase().includes(t))));
  box.append(el("p","hint", `${nf(E.length)} expedientes (${nf(E.reduce((s, e) => s + e.lineas.length, 0))} líneas). Pulsa un expediente para ver sus órdenes de trabajo y artículos; en la cabecera, pulsa una columna para ordenar y usa la fila de filtros.`));
  listaExpedientes(box, E, { id:"detalle" });
}

// Lista de expedientes plegables (también la usa la ficha del CRM), con orden y filtro por columna.
// El orden y los filtros se guardan por lista (opts.id) y solo se repinta el cuerpo de la tabla, para no perder el foco al escribir.
const LST = new Map();
const COLS_EXP = [
  { k:"exp", h:"Expediente", f:"txt", v:e => e.exp, s:e => e.exp },
  { k:"aviso", h:"F. aviso (correo/llamada)", f:"txt", v:e => fec(e.x.fecha_aviso), s:e => e.x.fecha_aviso || "" },
  { k:"alta", h:"F. alta en AX", f:"txt", v:e => fec(e.x.fecha_creacion), s:e => e.x.fecha_creacion || "" },
  { k:"est", h:"Estado", f:"sel", v:e => [e.x.est], s:e => e.x.est },
  { k:"cre", h:"Creado por", f:"sel", v:e => [e.x.cre], s:e => e.x.cre },
  { k:"cli", h:"Cliente", f:"txt", v:e => (e.x.cliente || "") + " " + (e.x.cliente_cod || "") + (e.x.particular ? " " + e.x.particular : ""), s:e => e.x.cliente || "", sinCli:true },
  { k:"dep", h:"Departamento", f:"sel", v:e => [...e.deps], s:e => [...e.deps].join(", ") },
  { k:"mot", h:"Motivo", f:"sel", v:e => [...e.mots], s:e => [...e.mots].join(", ") },
  { k:"sol", h:"Solución", f:"sel", v:e => [...e.sols], s:e => [...e.sols].join(", ") },
  { k:"u", h:"Unid.", f:"num", n:true, v:e => e.u, s:e => e.u },
  { k:"dias", h:"Antigüedad", f:"num", n:true, v:e => e.dias, s:e => e.dias, soloDias:true },
];
export function listaExpedientes(box, E, opts = {}){
  const tog = opts.tog || S.ab, pre = opts.pre || "exp|", paso = opts.max || VER_MAX;
  const id = opts.id || pre;
  if (!LST.has(id)) LST.set(id, { sort:null, f:{}, lim:paso });
  const st = LST.get(id);
  const cols = COLS_EXP.filter(c => !(c.sinCli && opts.sinCliente) && !(c.soloDias && !opts.dias));
  const w = el("div","tblwrap inc-lista"), t = el("table","tbl inc-exp"), th = el("thead");
  // Cabecera: pulsar ordena (ascendente, descendente, sin orden)
  const hr = el("tr");
  for (const c of cols){
    const x = el("th", "inc-sort" + (c.n ? " n" : "")); const b = el("button", null, c.h); b.type = "button";
    const mk = el("span","inc-sarr", st.sort && st.sort[0] === c.k ? (st.sort[1] > 0 ? " ▲" : " ▼") : "");
    b.append(mk); b.title = "Ordenar por " + c.h.toLowerCase();
    b.addEventListener("click", () => { st.sort = !st.sort || st.sort[0] !== c.k ? [c.k, c.n || c.k === "aviso" || c.k === "alta" ? -1 : 1] : st.sort[1] === (c.n || c.k === "aviso" || c.k === "alta" ? -1 : 1) ? [c.k, -st.sort[1]] : null;
      for (const y of hr.querySelectorAll(".inc-sarr")) y.textContent = ""; if (st.sort) mk.textContent = st.sort[1] > 0 ? " ▲" : " ▼"; cuerpo(); });
    x.append(b); hr.append(x);
  }
  // Fila de filtros: desplegable con los valores de la columna o texto que contenga; en números, mínimo
  const fr = el("tr","inc-ftr");
  for (const c of cols){
    const x = el("th", c.n ? "n" : null);
    if (c.f === "sel"){
      const cnt = new Map(); for (const e of E) for (const v of c.v(e)) cnt.set(v, (cnt.get(v) || 0) + 1);
      const se = el("select"); se.append(new Option("Todos", ""));
      for (const [v, n] of [...cnt].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "es"))) se.append(new Option(`${v} (${nf(n)})`, v));
      se.value = st.f[c.k] || ""; se.addEventListener("change", () => { st.f[c.k] = se.value; st.lim = paso; cuerpo(); }); x.append(se);
    } else {
      const inp = el("input"); inp.type = c.n ? "number" : "search"; inp.placeholder = c.n ? "mín." : "contiene…"; inp.value = st.f[c.k] || "";
      inp.addEventListener("input", () => { st.f[c.k] = inp.value; st.lim = paso; cuerpo(); }); x.append(inp);
    }
    fr.append(x);
  }
  th.append(hr, fr); t.append(th);
  const tb = el("tbody"); t.append(tb); w.append(t);
  const pie = el("div","inc-lpie");
  box.append(w, pie);
  function filtrados(){
    let R = E.filter(e => cols.every(c => {
      const f = st.f[c.k]; if (f == null || f === "") return true;
      if (c.f === "sel") return c.v(e).includes(f);
      if (c.f === "num") return (c.v(e) ?? -Infinity) >= +f;
      return String(c.v(e)).toLowerCase().includes(String(f).trim().toLowerCase());
    }));
    if (st.sort){ const c = cols.find(z => z.k === st.sort[0]); if (c){ const d = st.sort[1];
      R = [...R].sort((a, b) => { const x = c.s(a), y = c.s(b); return (typeof x === "number" || typeof y === "number" ? (x ?? -Infinity) - (y ?? -Infinity) : String(x).localeCompare(String(y), "es", { numeric:true })) * d; }); } }
    return R;
  }
  function cuerpo(){
    const R = filtrados(), vis = R.slice(0, st.lim);
    tb.textContent = ""; pie.textContent = "";
    for (const e of vis){
      const x = e.x, key = pre + e.exp, ab = tog.get(key) === true;
      const tr = el("tr","inc-ecab" + (x.abierto ? " inc-abierto" : "")); tr.title = ab ? "Agrupar" : "Ver órdenes de trabajo y artículos";
      tr.addEventListener("click", () => { tog.set(key, !ab); cuerpo(); });
      const cells = [];
      for (const c of cols){
        if (c.k === "exp"){ const c0 = el("td"); c0.append(el("span","chev", ab ? "▾" : "▸"), el("b",null,e.exp)); cells.push(c0); }
        else if (c.k === "aviso"){ const ret = el("td", x.retraso ? "late" : null, fec(x.fecha_aviso)); if (x.retraso){ ret.append(el("small",null,` · ${x.diasAlta} d`)); ret.title = `Alta ${x.diasAlta} día${x.diasAlta === 1 ? "" : "s"} después del aviso`; } cells.push(ret); }
        else if (c.k === "cli"){ const cc = el("td",null, x.cliente || ""); if (x.esPart) cc.append(el("small",null," · particular")); cells.push(cc); }
        else if (c.k === "u") cells.push(el("td","n", ent(e.u)));
        else if (c.k === "dias") cells.push(el("td","n" + (e.dias > 90 ? " down" : ""), `${nf(e.dias)} d`));
        else cells.push(el("td", null, c.f === "sel" ? c.v(e).join(", ") : String(c.v(e))));
      }
      tr.append(...cells); tb.append(tr);
      if (ab) tb.append(detalleExp(e, cols.length));
    }
    if (!vis.length){ const tr = el("tr"), td = el("td","inc-vacio","Ningún expediente cumple los filtros de la tabla."); td.colSpan = cols.length; tr.append(td); tb.append(tr); }
    const act = cols.some(c => st.f[c.k]);
    pie.append(el("span","hint", R.length === E.length ? `${nf(E.length)} expedientes` : `${nf(R.length)} de ${nf(E.length)} expedientes con los filtros de la tabla`));
    if (act){ const q = el("button","btn small","Quitar filtros de la tabla"); q.type = "button"; q.addEventListener("click", () => { st.f = {}; st.lim = paso; for (const z of fr.querySelectorAll("select,input")) z.value = ""; cuerpo(); }); pie.append(q); }
    if (R.length > vis.length){ const b = el("button","btn small", `Ver más (${nf(R.length - vis.length)} más)`); b.type = "button"; b.addEventListener("click", () => { st.lim += paso; cuerpo(); }); pie.append(b); }
  }
  cuerpo();
}
function detalleExp(e, ncol){
  const x = e.x, tr2 = el("tr","inc-elin"), td = el("td"); td.colSpan = ncol;
  const dl = el("div","inc-edet");
  const info = [["Particular", x.particular ? `${x.particular}${x.provincia_particular ? " (" + x.provincia_particular + ")" : ""}` : "No"], ["Grupo de cliente", x.gcl], ["Delegado / agente", [x.responsable_ventas, x.grupo_ventas].filter(Boolean).join(" · ")], ["Pedido de venta", x.pedido_venta], ["Modo de resolución", x.modo_resolucion], ["Garantía", x.garantia ? "Sí" : "No"], ["Cierre expediente", fec(x.fecha_cierre_exp) || "sin fecha en AX"]];
  const ul = el("div","inc-einfo"); for (const [k, v] of info) if (v){ const s = el("span"); s.append(el("small",null,k + ": "), document.createTextNode(v)); ul.append(s); }
  dl.append(ul);
  if (x.observaciones) dl.append(el("p","inc-obs", x.observaciones));
  const lt = el("table","tbl inc-lin"), lh = el("tr"); for (const h of ["Orden de trabajo","Estado OT","Artículo","Descripción","Familia","Unid.","Departamento","Motivo","Solución","Agencia","Importe SAT"]) lh.append(el("th", h === "Unid." || h === "Importe SAT" ? "n" : null, h));
  const lth = el("thead"); lth.append(lh); lt.append(lth); const ltb = el("tbody");
  for (const l of e.lineas){ const r = el("tr"); r.append(el("td",null,l.orden_trabajo || ""), el("td", l.estado_ot === "Abierto" ? "inc-otab" : null, l.estado_ot || ""), el("td",null,l.articulo || ""), el("td",null,l.descripcion || ""), el("td",null,l.famL), el("td","n", ent(l.cantidad)), el("td",null,l.dep), el("td",null,l.mot), el("td",null,l.sol), el("td",null,l.agencia || ""), el("td","n", l.importe_sat ? (+l.importe_sat).toLocaleString("es-ES",{ minimumFractionDigits:2, maximumFractionDigits:2 }) : "")); ltb.append(r); }
  lt.append(ltb); dl.append(lt); td.append(dl); tr2.append(td);
  return tr2;
}

// Exportación del detalle: todas las líneas que pasan los filtros y el periodo, con todos los campos
function exportarDetalle(){
  const P = periodo(), t = S.q.trim().toLowerCase();
  const L = S.rows.filter(x => pasa(x) && P.en(x, P.Y)).filter(x => !t || [x.expediente, x.cliente, x.cliente_cod, x.articulo, x.descripcion, x.pedido_venta, x.orden_trabajo, x.observaciones, x.particular].some(v => v && String(v).toLowerCase().includes(t)));
  const D = k => k ? new Date(+k.slice(0,4), +k.slice(5,7) - 1, +k.slice(8,10)) : "";
  const cab = ["Expediente","Estado expediente","Fecha aviso","Fecha creación","Días de retraso en el alta","Tramo de retraso","Creado por","Cód. cliente","Cliente","Grupo de cliente","Particular","Nombre particular","Provincia particular","UEN","Familia","Artículo","Descripción","Cantidad","Pedido venta","Departamento","Agencia","Motivo","Solución","Garantía","Orden de trabajo","Estado OT","Modo de resolución","Importe factura SAT","Importe factura interno","Delegado","Agente","Observaciones"];
  const A = [cab, ...L.map(x => [x.expediente, x.est, D(x.fecha_aviso), D(x.fecha_creacion), x.diasAlta, x.tramoAlta, x.cre, x.cliente_cod || "", x.cliente || "", x.gcl, x.esPart ? "Sí" : "No", x.particular || "", x.provincia_particular || "", x.uenL, x.famL, x.articulo || "", x.descripcion || "", x.cantidad, x.pedido_venta || "", x.dep, x.age, x.mot, x.sol, x.garantia ? "Sí" : "No", x.orden_trabajo || "", x.estado_ot || "", x.modo_resolucion || "", +x.importe_sat || 0, +x.importe_interno || 0, x.responsable_ventas || "", x.grupo_ventas || "", x.observaciones || ""])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(A, [14,18,11,11,8,8,18,9,34,16,8,22,14,14,20,22,36,8,12,14,16,24,22,8,14,9,20,10,10,18,22,60]), "Incidencias");
  saveXlsx(wb, `Incidencias_detalle_${P.Y}_${stamp()}.xlsx`);
}

// ================= Actualizar con Excel =================
// Columnas de la hoja INCIDENCIAS → campo de comercial.incidencias. [título, campo, tipo, obligatoria]
const COLS = [
  ["Código del expediente","expediente","t",true], ["Estado Expediente","estado_expediente","t",true], ["Fecha de apertura","fecha_aviso","d",false],
  ["Fecha creación","fecha_creacion","d",true], ["Fecha cierre Expediente","fecha_cierre_exp","d",false], ["Creado por","creado_por","t",true],
  ["Cliente Código","cliente_cod","c",true], ["Cliente Nombre","cliente","t",true], ["Grupo de cliente","grupo_cliente","t",false],
  ["Particular Código","particular_cod","t",false], ["Nombre Particular","particular","t",false], ["Provincia del Particular","provincia_particular","t",false],
  ["UEN(ds)","uen","t",false], ["FAMILY(ds)","familia","t",false], ["Código de artículo / ConfigID","articulo","t",false], ["Desc.Artículo","descripcion","t",false],
  ["Cantidad","cantidad","n",true], ["SalesID","pedido_venta","t",false], ["Motivo Incidencia","departamento","t",true], ["dlvmode(ds)","agencia","t",false],
  ["Motivo OT","motivo","t",true], ["Solución","solucion","t",true], ["Garantía","garantia","b",false], ["Fecha adquisición","fecha_adquisicion","d",false],
  ["Orden de trabajo","orden_trabajo","t",false], ["Modo de resolución","modo_resolucion","t",false], ["Estado OT","estado_ot","t",false],
  ["Fecha de cierre OT","fecha_cierre_ot","d",false], ["Importe factura interno","importe_interno","n",false], ["Observaciones facturación interna","obs_fact_interna","t",false],
  ["Importe factura SAT","importe_sat","n",false], ["Observaciones facturación SAT","obs_fact_sat","t",false], ["Tecnico Asignado","tecnico","t",false],
  ["Grupo de ventas","grupo_ventas","t",false], ["Responsable Grupo de ventas","responsable_ventas","t",false], ["Fecha Ultima Modificación","fecha_modificacion","ts",false],
  ["Observaciones Expediente","observaciones","t",false], ["IDClaimsDB","id_claims","t",false],
];
const nrm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const p2 = n => String(n).padStart(2, "0");
const tS = v => { if (v == null) return null; const s = String(v).replace(/\r\n?/g, "\n").trim(); return s && s !== "nan" && !/^#(N\/D|N\/A|¡?REF!|VALOR!|VALUE!)/i.test(s) ? s : null; };
const tN = v => { if (v == null || v === "") return null; if (typeof v === "number") return isFinite(v) ? v : null; const t = String(v).trim().replace(/\s|€/g, ""); const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t); return isFinite(x) ? x : null; };
// Fechas: AX pone 01/01/1900 cuando no hay fecha → vacía
const tD = v => { if (!v) return null; let d = v;
  if (!(v instanceof Date)){ if (typeof v === "number") d = new Date(Math.round((v - 25569) * 864e5)); else { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v).trim()); d = m ? new Date(+m[3], +m[2]-1, +m[1]) : new Date(v); } }
  if (isNaN(d) || d.getFullYear() <= 1900) return null; return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`; };
export function procesarIncidencias(aoa){
  // La cabecera puede no estar en la primera fila: se busca la que tiene «Código del expediente»
  let fi = aoa.findIndex(r => (r || []).some(c => nrm(c) === nrm("Código del expediente")));
  if (fi < 0) throw new Error("No es el fichero de incidencias: no hay ninguna columna «Código del expediente».");
  const cab = aoa[fi].map(nrm), idx = {}, faltan = [];
  for (const [t, c, , ob] of COLS){ const i = cab.indexOf(nrm(t)); if (i >= 0) idx[c] = i; else if (ob) faltan.push(t); }
  if (faltan.length) throw new Error(`A la hoja le faltan columnas: ${faltan.map(c => "«" + c + "»").join(", ")}.`);
  const rows = [], errores = [];
  for (let r = fi + 1; r < aoa.length; r++){
    const f = aoa[r]; if (!f || f.every(v => v == null || v === "")) continue;
    const x = {};
    for (const [t, c, tp] of COLS){
      if (!(c in idx)){ x[c] = null; continue; }
      const v = f[idx[c]];
      if (tp === "t") x[c] = tS(v);
      else if (tp === "n") x[c] = tN(v);
      else if (tp === "d") x[c] = tD(v);
      else if (tp === "ts"){ const d = tD(v); x[c] = d ? (v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0,19) : d) : null; }
      else if (tp === "b"){ const s = nrm(v); x[c] = s ? s === "si" || s === "sí" || s === "1" || s === "true" : null; }
      else if (tp === "c"){ x[c] = v == null || v === "" ? null : typeof v === "number" ? String(v).padStart(5, "0") : tS(v); }
    }
    if (!x.expediente) continue;
    if (!x.fecha_creacion){ errores.push(`fila ${r + 1} (${x.expediente}): sin «Fecha creación» válida`); continue; }
    if (x.cantidad == null) x.cantidad = 0;
    rows.push(x);
  }
  return { rows, errores };
}
function cargaBox(box, abierto){
  if (!puedeEd()) return;
  const d = el("details","card cargas"); d.style.marginTop = "18px"; if (abierto) d.open = true;
  d.append(el("summary",null,"Cómo se actualiza (Excel b10_Incidencias, hoja «INCIDENCIAS»)"));
  d.append(el("p","hint","Sube el Excel b10_Incidencias_v200 de la carpeta Datos análisis con «Actualizar con Excel» (arriba a la derecha). Se lee la hoja «INCIDENCIAS» y se sustituyen todos los datos (el fichero trae el histórico completo desde 2024). Antes de cargar se comprueba que tiene las columnas necesarias; si algo falla, no se carga nada."));
  if (!S.rows || !S.rows.length){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; if (!S.msg) S.msg = el("p","hint upmsg");
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], S.msg, inp)); }); d.append(inp, S.msg);
  }
  box.append(d);
}
async function cargarFichero(file, msg, inp){
  const set = t => { if (msg) msg.textContent = t; pasoEspera(t); };
  const rechazar = t => { set(t); toast("Fichero no válido: no se ha cargado nada"); inp.disabled = false; inp.value = ""; };
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const buf = await file.arrayBuffer();
    const nombres = XLSX.read(buf, { type:"array", bookSheets:true }).SheetNames;
    const hoja = nombres.find(n => nrm(n) === "incidencias") || nombres.find(n => nrm(n) === "cuadrodemando") || nombres[0];
    const wb = XLSX.read(buf, { type:"array", sheets:[hoja], cellDates:true, dense:true });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[hoja], { header:1, raw:true, defval:null });
    let R; try { R = procesarIncidencias(aoa); } catch(e){ return rechazar(`Hoja «${hoja}»: ${e.message} No se ha cargado nada.`); }
    if (R.errores.length) return rechazar(`El fichero tiene ${R.errores.length} error${R.errores.length === 1 ? "" : "es"} y no se ha cargado nada: ${R.errores.slice(0,5).join("; ")}${R.errores.length > 5 ? "…" : ""}`);
    if (!R.rows.length) return rechazar(`La hoja «${hoja}» no tiene ninguna incidencia. No se ha cargado nada.`);
    const exps = new Set(R.rows.map(x => x.expediente)), fs = R.rows.map(x => x.fecha_creacion).sort();
    const porAnio = {}; for (const x of R.rows){ const a = x.fecha_creacion.slice(0,4); (porAnio[a] = porAnio[a] || new Set()).add(x.expediente); }
    const det = Object.entries(porAnio).sort().map(([a, s]) => `  · ${a}: ${nf(s.size)} expedientes`).join("\n");
    if (!confirm(`Fichero correcto (hoja «${hoja}»): ${nf(exps.size)} expedientes en ${nf(R.rows.length)} líneas, del ${fec(fs[0])} al ${fec(fs[fs.length - 1])}.\n${det}\n\nSe sustituirán todas las incidencias cargadas. ¿Continuar?`)){ set(""); inp.disabled = false; inp.value = ""; return; }
    const c = await sb.schema("core").from("cargas").insert({ tipo:"incidencias", fichero:file.name, filas:R.rows.length, periodo:`${fs[0].slice(0,4)}-${fs[fs.length - 1].slice(0,4)}`,
      fecha_datos:new Date(fs[fs.length - 1] + "T12:00:00").toISOString(), notas:`Carga desde la app (hoja ${hoja}): ${exps.size} expedientes` }).select("id").single();
    if (c.error) throw c.error;
    set("Sustituyendo los datos…");
    const del = await cm().from("incidencias").delete().gte("id", 0); if (del.error) throw del.error;
    for (let i = 0; i < R.rows.length; i += 1000){
      set(`Guardando líneas ${nf(i + 1)}–${nf(Math.min(i + 1000, R.rows.length))} de ${nf(R.rows.length)}…`);
      const r = await cm().from("incidencias").insert(R.rows.slice(i, i + 1000).map(x => ({ carga_id:c.data.id, ...x }))); if (r.error) throw r.error;
    }
    set(`Hecho: ${nf(exps.size)} expedientes (${nf(R.rows.length)} líneas) cargados.`); toast("Incidencias actualizadas");
    S.rows = null; S.anio = null; render();
  } catch(e){ console.error(e); set("No se ha podido cargar: " + (e.message || "error") + ((e.message || "").match(/permission|does not exist|schema/i) ? ". ¿Está ejecutada la migración 58?" : "")); }
  inp.disabled = false; inp.value = "";
}
