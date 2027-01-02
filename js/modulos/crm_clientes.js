// APP B10 · Comercial › CRM › Maestro de clientes
// Maestro de clientes de AX: se sustituye subiendo el Excel «RevisionFichaDeClientes» (hoja «clientes»,
// títulos técnicos de AX en una de las primeras filas: ACCOUNTNUM, NAME…). Solo se guardan los campos acordados.
// Lo calculado (municipio por CP, provincia por código, descripción del plazo, móvil/contacto) sale de la vista
// comercial.clientes_v (migración 50). Al abrir no se lee ningún cliente: solo el resumen; la lista se pide al servidor
// al buscar o filtrar (migración 55). Permiso: «crm». Ficha del cliente (página #crm-cliente/<código>, en otra pestaña) con pestañas: Datos generales (resumen y evolución mensual
// por UEN › familia › producto), Contacto y condiciones, Facturas, Pendiente de cobro, Cartera
// Acuerdos (lectura de las tablas de Rappels, Cobros de clientes y Análisis de la demanda: migración 54)
// e Incidencias (expedientes del SAT de comercial.incidencias, que se cargan en Comercial › Incidencias SAT: migración 58).
import { sb, ctx, render, cabecera, nivel, isAdmin, esAgente } from "../app.js";
import { el, toast, ddMulti, sheet, saveXlsx, stamp } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";
import { accionesTitular, actividadTitular } from "./crm_gestion.js";
import { subirAcuerdo, abrirAcuerdo, descargarAcuerdo, botonesDoc, estadoDoc, txtVigencia, claseEstado } from "./crm.js";
import { leerIncidencias, ultimaCargaInc, expedientes, agrupar, nuevo as nuevoInc, suma as sumaInc, ordDep, deltaInc, listaExpedientes, abrirConCliente } from "./incidencias.js";

const MOD = "crm";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const VER_MAX = 300;   // filas que se pintan de golpe (el resto con «Ver más»)

// Columnas del Excel de AX que se guardan → campo de la tabla
const CAMPOS = [
  ["ACCOUNTNUM","cliente_cod","Cuenta de cliente", true],
  ["NAME","nombre","Nombre", true],
  ["CURRENCY","divisa","Divisa"],
  ["CREDITMAX","limite_credito","Límite de crédito", false, "num"],
  ["ADDRESS","direccion","Dirección"],
  ["PHONE","telefono","Teléfono"],
  ["PHONEAUX","telefono_aux","Teléfono auxiliar"],
  ["ZIPCODE","cp","Código postal"],
  ["STATE","comunidad","Comunidad autónoma"],
  ["COUNTY","provincia_cod","Provincia (código)"],
  ["URL","url","Dirección de Internet"],
  ["EMAIL","email","Correo electrónico"],
  ["CELLULARPHONE","movil_ax","Teléfono móvil"],
  ["STREET","calle","Calle"],
  ["DLVTERM","cond_entrega","Condiciones de entrega"],
  ["TAXGROUP","grupo_impuestos","Grupo de impuestos"],
  ["VATNUM","nif","NIF"],
  ["SHOPGROUPID","grupo_tiendas","Grupo de tiendas"],
  ["PAYMTERMID","cond_pago","Condiciones de pago"],
  ["PAYMMODE","forma_pago","Forma de pago"],
  ["BLOCKED","bloqueado","Bloqueado", false, "int"],
  ["COD_CYC","cod_cyc","Cod_CYC"],
  ["CITY","localidad","Localidad"],
  ["PARTYCOUNTRY","pais","País/región"],
];
// Tabla CP → municipio del INE (paquete npm «spain-postal-codes», datos INE CC BY 4.0), versión fija y comprobada
const CP_URL = "https://cdn.jsdelivr.net/npm/spain-postal-codes@1.0.1/data.js";
const CP_SHA = "8f7a24466c0be02f119d501416f0020feb18357377e4020f52385d11c256d0a0";

const T = { res:null, av:null, loading:false, carga:null, cpInfo:null, plazos:null, q:"", todos:false, f:{ grupo:[], prov:[], estado:[], aviso:[] },
  L:null, total:0, activos:0, buscando:false, seq:0, timer:null, caja:null, sucio:false };
const AVISOS = ["Plazo sin descripción","Municipio a revisar","CP no encontrado","Provincia distinta del CP","Sin código postal"];
const fmtE = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
const fmtN = n => (n || 0).toLocaleString("es-ES");
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const estado = r => r.bloqueado ? "Bloqueado" : "Activo";
function avisos(r){
  const a = [];
  if (r.cond_pago && !r.cond_pago_desc) a.push("Plazo sin descripción");
  if (r.es_espana && /revisar/.test(r.municipio_origen || "")) a.push("Municipio a revisar");
  if (r.es_espana && /no encontrado/.test(r.municipio_origen || "")) a.push("CP no encontrado");
  if (r.provincia_distinta_cp) a.push("Provincia distinta del CP");
  if (r.es_espana && !r.cp) a.push("Sin código postal");
  return a;
}

// ---------------- Carga de datos ----------------
// Al abrir NO se leen los clientes: solo el resumen (recuentos y opciones de los filtros). La lista se pide
// al servidor al buscar o filtrar (migración 55), de VER_MAX en VER_MAX.
async function cargar(){
  T.loading = true;
  try{
    const [r, c, f, p] = await Promise.all([
      cm().rpc("crm_clientes_resumen"),
      sb.schema("core").from("cargas").select("fichero,cargado_en,filas,notas").eq("tipo","clientes_ax").order("cargado_en",{ ascending:false }).limit(1),
      cm().from("cp_fuente").select("*").maybeSingle(),
      cm().from("condiciones_pago").select("codigo,descripcion").order("codigo"),
    ]);
    if (r.error) throw r.error;
    T.res = r.data || { total:0 }; T.carga = (c.data || [])[0] || null; T.cpInfo = f.data || null; T.plazos = p.data || [];
    cm().rpc("crm_clientes_avisos").then(a => { if (!a.error){ T.av = a.data || {}; if (T.caja && T.caja.isConnected) repinta(); } });
  } catch(e){ console.error(e); toast("No se ha podido cargar el maestro de clientes."); T.res = T.res || { total:0, error:true }; }
  T.loading = false; render();
  if (hayFiltro() && !T.L) buscar();
}
// Repinta la pantalla sin mover el cursor del buscador si se está escribiendo
function repinta(){
  const a = document.activeElement, pos = a && a.dataset && a.dataset.k === "crmc-q" ? [a.selectionStart, a.selectionEnd] : null;
  render();   // pinta en el siguiente fotograma: el cursor se recoloca justo después
  if (pos) requestAnimationFrame(() => { const n = document.querySelector('[data-k="crmc-q"]'); if (n && document.activeElement === n) try{ n.setSelectionRange(pos[0], pos[1]); } catch(e){} });
}
const recargar = () => { T.res = null; T.av = null; T.L = null; T.sucio = false; cargar(); };
const qOk = () => T.q.trim().length >= 2;
const hayFiltro = () => T.todos || qOk() || Object.values(T.f).some(v => v.length);
const params = (lim, off) => ({ p_q:qOk() ? T.q.trim() : null, p_grupos:T.f.grupo, p_provs:T.f.prov, p_estados:T.f.estado, p_avisos:T.f.aviso, p_lim:lim, p_off:off, p_ocultos:!!T.verOcultos });
async function buscar(mas){
  const n = ++T.seq;
  if (!hayFiltro()){ T.L = null; T.buscando = false; pintaRes(); return; }
  T.buscando = true; if (!mas) T.L = null; pintaRes();
  const { data, error } = await cm().rpc("crm_clientes_buscar", params(VER_MAX, mas && T.L ? T.L.length : 0));
  if (n !== T.seq) return;            // ya hay otra búsqueda más reciente
  T.buscando = false;
  if (error){ console.error(error); toast("No se ha podido buscar: " + error.message); pintaRes(); return; }
  const filas = (data.filas || []).map(r => (r._av = avisos(r), r));
  T.L = mas && T.L ? [...T.L, ...filas] : filas; T.total = data.total || 0; T.activos = data.activos || 0;
  pintaRes();
}

// ---------------- Pantalla ----------------
export function renderCrmClientes(app){
  document.title = "CRM: maestro de clientes";
  cabecera(app, "Maestro de clientes", "Clientes de AX con los datos de contacto, condiciones de pago y entrega. Se actualiza subiendo el Excel de la ficha de clientes.", { txt:"Comercial › CRM" }, MOD);
  const box = el("div","pad crmc"); box.style.paddingBottom = "32px"; app.append(box);
  if (!T.res){ if (!T.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  const rr = () => render(), F = T.f, R = T.res;

  // Botones y estado de la última carga
  const top = el("div","ctrl crmc-top");
  const msg = el("span","hint crmc-msg");
  if (ed()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls,.xlsm"; inp.hidden = true;
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], msg, inp)); });
    const up = el("button","btn primary","Actualizar con Excel"); up.type = "button"; up.title = "Subir el Excel de la ficha de clientes de AX (hoja «clientes»). Se sustituyen todos los clientes."; up.addEventListener("click", () => inp.click());
    top.append(inp, up);
  }
  const pl = el("button","btn","Condiciones de pago"); pl.type = "button"; pl.title = "Tabla de códigos de condiciones de pago y su descripción"; pl.addEventListener("click", dlgPlazos); top.append(pl);
  if (isAdmin()){ const cpb = el("button","btn", T.cpInfo ? "Códigos postales (INE)" : "Cargar códigos postales (INE)"); cpb.type = "button";
    cpb.title = T.cpInfo ? `Tabla CP → municipio: ${T.cpInfo.filas} filas, periodo ${T.cpInfo.periodo}. Pulsa para volver a cargarla.` : "Carga la tabla del INE para calcular el municipio a partir del código postal";
    cpb.addEventListener("click", () => cargarCP(msg)); top.append(cpb); }
  const ex = el("button","btn","Exportar a Excel"); ex.type = "button"; ex.title = "Exporta los clientes de la búsqueda o filtros actuales (o todos, si no hay ninguno)"; ex.addEventListener("click", () => exportar(ex)); top.append(ex);
  const info = el("span","hint"); info.textContent = T.carga ? `Última carga: ${fec(T.carga.cargado_en.slice(0,10))} · ${T.carga.fichero || ""} · ${fmtN(T.carga.filas)} clientes` : "Todavía no se ha cargado ningún fichero.";
  top.append(info, msg); box.append(top);
  if (!T.cpInfo) box.append(el("p","err-msg", isAdmin() ? "Falta la tabla de códigos postales del INE: pulsa «Cargar códigos postales (INE)» para que se calcule el municipio." : "Falta la tabla de códigos postales del INE (la carga un administrador): el municipio se toma de la localidad de AX."));
  if (!R.total){ box.append(el("div","card empty", R.error ? "No se ha podido leer el maestro de clientes." : ed() ? "No hay clientes. Pulsa «Actualizar con Excel» y elige el fichero de la ficha de clientes de AX." : "No hay clientes cargados.")); return; }

  // KPIs (de toda la tabla; los avisos llegan un momento después)
  const k = el("div","kpis"); const kp = (t, v, s, cl, fn) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s));
    if (fn){ d.classList.add("kclick"); d.addEventListener("click", fn); } return d; };
  const filtraAv = a => () => { F.aviso = F.aviso.length === a.length && a.every(x => F.aviso.includes(x)) ? [] : [...a]; rr(); buscar(); };
  const A = T.av, sinPl = A ? A["Plazo sin descripción"] || 0 : null, rev = A ? A["Dirección a revisar"] || 0 : null;
  k.append(kp("Clientes", fmtN(R.total), `${fmtN(R.total - R.bloqueados)} activos · ${fmtN(R.bloqueados)} bloqueados`),
    kp("Con grupo de tiendas", fmtN(R.con_grupo), `${fmtN(R.n_grupos)} grupos`),
    kp("Plazo sin descripción", A ? fmtN(sinPl) : "…", !A ? "calculando…" : sinPl ? "completa la tabla de condiciones de pago · pulsa para verlos" : "todos con descripción", sinPl ? "warn" : "", sinPl ? filtraAv(["Plazo sin descripción"]) : null),
    kp("Dirección a revisar", A ? fmtN(rev) : "…", !A ? "calculando…" : rev ? "CP no encontrado, municipio dudoso o provincia distinta · pulsa para verlos" : "ninguna", rev ? "warn" : "", rev ? filtraAv(AVISOS.filter(a => a !== "Plazo sin descripción")) : null));
  box.append(k);

  // Búsqueda y filtros (se aplican en el servidor)
  const ctl = el("div","ctrl");
  const cl = el("button","btn small","Quitar filtros"); cl.type = "button"; cl.hidden = !(hayFiltro() || T.q);
  cl.addEventListener("click", () => { Object.assign(F, { grupo:[], prov:[], estado:[], aviso:[] }); T.q = ""; T.todos = false; T.L = null; T.seq++; clearTimeout(T.timer); rr(); });
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Nombre, código, NIF, localidad, teléfono, contacto, correo…"; q.value = T.q; q.dataset.k = "crmc-q";
  q.addEventListener("input", () => { T.q = q.value; cl.hidden = !(hayFiltro() || T.q); clearTimeout(T.timer); T.timer = setTimeout(() => buscar(), 350); });
  qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const ops = L => (L || []).map(o => ({ v:o.v, l:o.v, sub:fmtN(o.n) }));
  const dd = (id, lab, key, o) => ddMulti(ctx.ui, "crmc-" + id, lab, o, F[key], v => { F[key] = v; rr(); buscar(); }, rr);
  ctl.append(dd("g","Grupo","grupo", ops(R.grupos)), dd("p","Provincia","prov", ops(R.provincias)),
    dd("e","Estado","estado", [{ v:"Activo", l:"Activo", sub:fmtN(R.total - R.bloqueados) }, { v:"Bloqueado", l:"Bloqueado", sub:fmtN(R.bloqueados) }]),
    dd("a","Avisos","aviso", AVISOS.map(a => ({ v:a, l:a, sub:A ? fmtN(A[a]) : "" }))));
  ctl.append(cl); box.append(ctl);

  T.caja = el("div","crmc-res"); box.append(T.caja); pintaRes();
  box.append(el("p","hint","Pulsa un cliente para abrir su ficha en otra pestaña del navegador. El municipio se calcula con el código postal (tabla del INE); si el CP tiene varios municipios se elige el que coincide con la localidad de AX y, si ninguno coincide, se marca para revisar. La provincia sale del código de provincia de AX (o del CP si falta). El móvil y el contacto se separan del campo «Teléfono móvil» de AX. «NOGRUPO» se trata como sin grupo."));
}

// Dónde aparece lo buscado cuando no está en el nombre (misma normalización que comercial.nrm_txt, migración 57)
const nrmTxt = t => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
function dondeCoincide(r){
  const q = nrmTxt(T.q); if (q.length < 2 || nrmTxt(r.nombre).includes(q)) return "";
  const dig = T.q.replace(/\D/g, "");
  const campos = [["código", r.cliente_cod], ["NIF", r.nif], ["localidad", r.localidad], ["correo", r.email], ["grupo", r.grupo_tiendas], ["contacto", r.movil_ax]];
  const en = campos.filter(([, v]) => nrmTxt(v).includes(q)).map(([k]) => k);
  if (r.cp && String(r.cp).startsWith(q)) en.push("código postal");
  if (dig.length >= 3 && [r.telefono, r.telefono_aux, r.movil_ax].some(v => String(v || "").replace(/\D/g, "").includes(dig)) && !en.includes("contacto")) en.push("teléfono");
  return en.join(", ");
}
// Resultado de la búsqueda: solo se repinta esta parte (así no se pierde lo que se está escribiendo)
function pintaRes(){
  const caja = T.caja; if (!caja || !caja.isConnected) return;
  caja.textContent = "";
  if (!hayFiltro()){
    const d = el("div","card empty"); d.append(el("p",null, T.q.trim() ? "Escribe al menos 2 letras para buscar." : "Busca un cliente o elige un filtro para ver la lista."));
    const b = el("button","btn","Ver todos los clientes"); b.type = "button"; b.title = "Lista completa, de " + VER_MAX + " en " + VER_MAX; b.addEventListener("click", () => { T.todos = true; render(); buscar(); });
    d.append(b); caja.append(d); return;
  }
  if (!T.L){ caja.append(el("div","card empty", T.buscando ? "Buscando…" : "No se ha podido buscar.")); return; }
  const L = T.L;
  const cuenta = el("p","hint crmc-cuenta", `${fmtN(T.total)} cliente${T.total === 1 ? "" : "s"} · ${fmtN(T.activos)} activo${T.activos === 1 ? "" : "s"} · ${fmtN(T.total - T.activos)} bloqueado${T.total - T.activos === 1 ? "" : "s"}` + (T.total > L.length ? ` · se muestran ${fmtN(L.length)}` : ""));
  // Clientes ocultos: en AX su nombre empieza por un símbolo (#, &, *…) o no tienen nombre (migración 57)
  const nOc = (T.res && T.res.ocultos) || 0;
  if (nOc){ const b = el("button","crmc-lnkbtn", T.verOcultos ? "ocultarlos" : "mostrarlos"); b.type = "button"; b.addEventListener("click", () => { T.verOcultos = !T.verOcultos; buscar(); });
    cuenta.append(T.verOcultos ? ` · incluidos los ${fmtN(nOc)} clientes cuyo nombre empieza por un símbolo (` : ` · ${fmtN(nOc)} clientes ocultos porque su nombre empieza por un símbolo (#, &, *…) (`, b, ")"); }
  caja.append(cuenta);
  const w = el("div","tblwrap crmc-wrap"); const t = el("table","tbl crmc-tbl");
  const th = el("thead"), hr = el("tr");
  const COLS = [["Código","l"],["Nombre","l"],["NIF","l"],["Grupo","l"],["Municipio","l"],["Provincia","l"],["Teléfono","l"],["Móvil","l"],["Contacto","l"],["Correo","l"],["Cond. pago","l"],["Forma pago","l"],["Entrega","l"],["Límite crédito","n"]];
  for (const [h, c] of COLS) hr.append(el("th", c, h)); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const r of L){
    const tr = el("tr", r.bloqueado ? "crmc-bloq" : ""); tr.title = "Abrir la ficha del cliente en otra pestaña del navegador"; tr.addEventListener("click", () => abrirFicha(r.cliente_cod));
    const nom = el("td","l"); nom.append(el("b",null,r.nombre || "—")); if (r.bloqueado) nom.append(" ", el("span","tag neutral","bloqueado"));
    if (r._av.length){ const s = el("span","tag warn","!"); s.title = r._av.join(" · "); nom.append(" ", s); }
    const donde = dondeCoincide(r); if (donde) nom.append(el("small","crmc-donde", "encontrado en " + donde));
    const mun = el("td","l", r.municipio || ""); if (r.municipio && r.municipio_origen && r.municipio_origen !== "INE") mun.title = r.municipio_origen;
    const pl = el("td","l", r.cond_pago_desc || (r.cond_pago ? r.cond_pago : "")); if (r.cond_pago && !r.cond_pago_desc){ pl.classList.add("crmc-falta"); pl.title = "Código sin descripción en la tabla de condiciones de pago"; }
    const cc = el("td","l"); const a = el("a","crmc-lnk", r.cliente_cod); a.href = urlFicha(r.cliente_cod); a.target = "_blank"; a.rel = "noopener"; a.addEventListener("click", e => e.stopPropagation()); cc.append(a);
    tr.append(cc, nom, el("td","l",r.nif || ""), el("td","l",r.grupo || ""), mun, el("td","l",r.provincia || (r.es_espana ? "" : r.pais || "")),
      el("td","l",r.telefono || ""), el("td","l",r.movil || ""), el("td","l",r.contacto || ""), el("td","l crmc-mail",r.email || ""), pl,
      el("td","l",r.forma_pago || ""), el("td","l",r.cond_entrega || ""), el("td","n",fmtE(+r.limite_credito)));
    tb.append(tr);
  }
  if (!L.length){ const tr = el("tr"); const td = el("td","empty","Ningún cliente con esta búsqueda o filtros."); td.colSpan = COLS.length; tr.append(td); tb.append(tr); }
  t.append(tb); w.append(t); caja.append(w);
  if (T.total > L.length){ const m = el("button","btn", T.buscando ? "Cargando…" : `Ver más (${fmtN(Math.min(VER_MAX, T.total - L.length))} de ${fmtN(T.total - L.length)} restantes)`); m.type = "button"; m.disabled = T.buscando;
    m.addEventListener("click", () => buscar(true)); caja.append(m); }
}

// ---------------- Ficha del cliente: página propia (#crm-cliente/<código>), se abre en otra pestaña del navegador ----------------
const urlFicha = cod => location.pathname + location.search + "#crm-cliente/" + encodeURIComponent(cod);
const abrirFicha = cod => { const w = window.open(urlFicha(cod), "_blank"); if (!w) location.hash = "crm-cliente/" + encodeURIComponent(cod); };
// Pestañas de la ficha en dos grupos: Análisis (datos de AX y de la app) y Gestión (actividad comercial: gestiones, acciones y oportunidades)
const PESTANAS = [["datos","Datos cliente"],["consumos","Análisis de consumos"],["facturas","Facturas"],["cobro","Pendiente de cobro"],["cartera","Cartera"],["acuerdos","Acuerdos"],["incidencias","Incidencias"]];
const PESTANAS_GESTION = [["actividad","Actividad"]];
const FP = { cod:null, r:null, error:null, cargando:false, tab:"datos" };
async function cargarFicha(cod){
  FP.cargando = true;
  try{
    const { data, error } = await cm().from("clientes_v").select("*").eq("cliente_cod", cod).maybeSingle();
    if (error) throw error;
    FP.r = data ? (data._av = avisos(data), data) : null; FP.error = data ? null : `No existe el cliente ${cod} en el maestro de clientes.`;
  } catch(e){ console.error(e); FP.r = null; FP.error = "No se ha podido leer el cliente: " + (e.message || "error"); }
  FP.cargando = false; render();
}
export function renderCrmFicha(app, cod){
  if (FP.cod !== cod){ Object.assign(FP, { cod, r:null, error:null, tab:"datos" }); }
  if (!FP.r && !FP.error){ document.title = "Ficha de cliente " + cod;
    cabecera(app, "Cliente " + cod, "", { txt:"Comercial › CRM › Ficha de cliente" }, MOD); app.append(el("div","pad", "Cargando…")); if (!FP.cargando) cargarFicha(cod); return; }
  if (FP.error){ cabecera(app, "Cliente " + cod, "", { txt:"Comercial › CRM › Ficha de cliente" }, MOD); const d = el("div","pad"); d.append(el("p","err-msg", FP.error)); app.append(d); return; }
  const r = FP.r;
  document.title = (r.nombre || r.cliente_cod) + " · ficha";
  cabecera(app, r.nombre || r.cliente_cod, `Cliente ${r.cliente_cod}${r.grupo ? " · grupo " + r.grupo : ""} · ${estado(r)}${r.municipio ? " · " + r.municipio : ""}${r.provincia ? " (" + r.provincia + ")" : ""}`, { txt:"Comercial › CRM › Ficha de cliente" }, MOD, { subVisible:true });
  const box = el("div","pad crmc-pag"); box.style.paddingBottom = "32px"; app.append(box);
  // Acciones de gestión (Preparar visita, Enviar documentación, Registrar gestión…)
  const tit = { cliente_cod:r.cliente_cod, nombre:r.nombre || r.cliente_cod, movil:r.movil, telefono:r.telefono, email:r.email, grupo:r.grupo || null };
  box.append(accionesTitular(tit));
  const tabs = el("div","seg crmc-tabs"), tabsG = el("div","seg crmc-tabs"), cuerpo = el("div","crmc-cuerpo");
  const ir = t => { FP.tab = t; for (const b of [...tabs.children, ...tabsG.children]) b.setAttribute("aria-pressed", String(b.dataset.t === t)); cuerpo.textContent = "";
    if (t === "actividad") return actividadTitular(tit, cuerpo);
    ({ datos:datosCliente, consumos:consumosCliente, facturas:facturasCliente, cobro:cobroCliente, cartera:carteraCliente, acuerdos:acuerdosCliente, incidencias:incidenciasCliente })[t](r, cuerpo); };
  for (const [t, txt] of PESTANAS){ const b = el("button",null,txt); b.type = "button"; b.dataset.t = t; b.addEventListener("click", () => ir(t)); tabs.append(b); }
  for (const [t, txt] of PESTANAS_GESTION){ const b = el("button",null,txt); b.type = "button"; b.dataset.t = t; b.addEventListener("click", () => ir(t)); tabsG.append(b); }
  const vt = el("a","btn small crmc-volver","← Maestro de clientes"); vt.href = "#crm-clientes";
  const grupo = (txt, s) => { const g = el("div","crmc-tgrupo"); g.append(el("span","crmc-tlab",txt), s); return g; };
  const top = el("div","crmc-pagtop"); top.append(grupo("Análisis", tabs), grupo("Gestión", tabsG), vt);
  box.append(top, cuerpo); ir(FP.tab);
}
async function datosCliente(r, box){
  const pinta = () => { box.textContent = ""; datosCliente(r, box); };
  if (r._av.length) box.append(el("p","err-msg", "A revisar: " + r._av.join(" · ")));
  const sec = (titulo, filas) => { box.append(el("h3",null,titulo)); const t = el("table","tbl crmc-fic"); const b = el("tbody");
    for (const [k, v, nota] of filas){ const tr = el("tr"); const td = el("td","l", v == null || v === "" ? "—" : String(v)); if (nota){ td.append(" "); td.append(el("small",null,nota)); } tr.append(el("th","l",k), td); b.append(tr); }
    t.append(b); box.append(t); };
  sec("Empresa", [["Nombre", r.nombre], ["NIF", r.nif], ["Divisa", r.divisa], ["Grupo de tiendas", r.grupo || "sin grupo"], ["Grupo de impuestos", r.grupo_impuestos]]);
  sec("Dirección", [["Dirección (AX)", r.direccion], ["Calle", r.calle], ["Código postal", r.cp], ["Municipio", r.municipio, r.municipio_origen && r.municipio_origen !== "INE" ? "(" + r.municipio_origen + ")" : ""],
    ["Localidad (AX)", r.localidad], ["Provincia", r.provincia, r.provincia_origen === "prefijo del CP" ? "(sacada del CP)" : r.provincia_distinta_cp ? "(no coincide con el CP)" : ""],
    ["Comunidad autónoma", r.comunidad], ["País", r.pais]]);
  sec("Contacto (AX)", [["Teléfono", r.telefono], ["Teléfono auxiliar", r.telefono_aux], ["Móvil", r.movil], ["Contacto", r.contacto], ["Móvil en AX (original)", r.movil_ax], ["Correo electrónico", r.email], ["Dirección de Internet", r.url]]);

  // Otros contactos (comercial.crm_contactos, migración 56): se añaden desde aquí
  const h = el("div","crmc-h3bar"); h.append(el("h3",null,"Otros contactos"));
  if (ed()){ const b = el("button","btn small","＋ Añadir contacto"); b.type = "button"; b.addEventListener("click", () => dlgContacto(r, null, pinta)); h.append(b); }
  box.append(h);
  const caja = el("div"); box.append(caja);
  sec("Condiciones", [["Condiciones de pago", r.cond_pago_desc || "", r.cond_pago ? "(código " + r.cond_pago + (r.cond_pago_desc ? "" : ", sin descripción") + ")" : ""], ["Forma de pago", r.forma_pago],
    ["Condiciones de entrega", r.cond_entrega], ["Límite de crédito", fmtE(+r.limite_credito)], ["Cod_CYC", r.cod_cyc]]);
  let CT;
  try{ CT = await datosDe(r.cliente_cod, "contactos", async () => { const q = await cm().from("crm_contactos").select("*").eq("cliente_cod", r.cliente_cod).order("nombre"); if (q.error) throw q.error; return q.data; }); }
  catch(e){ console.error(e); caja.append(el("p","err-msg","No se han podido leer los contactos: " + (e.message || "error") + ((e.message || "").includes("crm_contactos") ? ". Falta ejecutar la migración 56 en Supabase." : ""))); return; }
  if (!CT.length){ caja.append(el("p","hint", ed() ? "Sin contactos añadidos. Pulsa «＋ Añadir contacto»." : "Sin contactos añadidos.")); return; }
  const t = el("table","tbl crmc-ftbl crmc-cont"); const hr = el("tr"); for (const x of ["Nombre completo","Cargo","Teléfono","Correo","Notas"]) hr.append(el("th","l",x)); if (ed()) hr.append(el("th"));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody");
  for (const c of CT){
    const tr = el("tr");
    const tel = el("td","l"); if (c.telefono){ const a = el("a",null,c.telefono); a.href = "tel:" + c.telefono.replace(/[^\d+]/g, ""); tel.append(a); }
    const em = el("td","l"); if (c.email){ const a = el("a",null,c.email); a.href = "mailto:" + c.email; em.append(a); }
    tr.append(el("td","l b", c.nombre), el("td","l", c.cargo || ""), tel, em, el("td","l crmc-nota", c.notas || ""));
    if (ed()){ const td = el("td","r"); const e1 = el("button","btn small","Editar"), e2 = el("button","btn small","Eliminar"); e1.type = e2.type = "button";
      e1.addEventListener("click", () => dlgContacto(r, c, pinta));
      e2.addEventListener("click", async () => { if (!confirm(`¿Eliminar el contacto «${c.nombre}»?`)) return;
        const q = await cm().from("crm_contactos").delete().eq("id", c.id); if (q.error){ toast("No se ha podido eliminar: " + q.error.message); return; }
        FC.datos.delete("contactos"); toast("Contacto eliminado"); pinta(); });
      td.append(e1, " ", e2); tr.append(td); }
    tb.append(tr);
  }
  t.append(tb); caja.append(t);
}
function dlgContacto(r, c, alTerminar){
  let dlg = document.getElementById("dlgCrmCont"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg crmc-dlgc"); dlg.id = "dlgCrmCont"; document.body.append(dlg);
  const cab = el("div","fc-cab"); const tit = el("div"); tit.append(el("h2",null, c ? "Editar contacto" : "Añadir contacto"), el("p","sub", `${r.nombre} (${r.cliente_cod})`)); cab.append(tit); dlg.append(cab);
  const f = el("form","crmc-form"); const campos = {};
  for (const [k, lab, tipo, ob] of [["nombre","Nombre completo","text",true],["cargo","Cargo","text"],["telefono","Teléfono","tel"],["email","Correo electrónico","email"],["notas","Notas","area"]]){
    const d = el("label","fld"); d.append(el("span",null, lab + (ob ? " *" : "")));
    const inp = tipo === "area" ? el("textarea") : el("input"); if (tipo !== "area") inp.type = tipo; if (tipo === "area") inp.rows = 3; inp.value = (c && c[k]) || ""; if (ob) inp.required = true;
    d.append(inp); f.append(d); campos[k] = inp;
  }
  const bts = el("div","fc-bts"); const ok = el("button","btn primary","Guardar"), no = el("button","btn","Cancelar"); ok.type = "submit"; no.type = "button";
  no.addEventListener("click", () => dlg.close()); bts.append(no, ok); f.append(bts); dlg.append(f);
  f.addEventListener("submit", async e => { e.preventDefault();
    const v = {}; for (const k in campos){ const x = campos[k].value.trim(); v[k] = x || null; }
    if (!v.nombre){ campos.nombre.focus(); return; }
    ok.disabled = true;
    const q = c ? await cm().from("crm_contactos").update(v).eq("id", c.id) : await cm().from("crm_contactos").insert([{ ...v, cliente_cod:r.cliente_cod }]);
    ok.disabled = false;
    if (q.error){ toast("No se ha podido guardar: " + q.error.message + (q.error.message.includes("crm_contactos") ? " (¿falta la migración 56?)" : "")); return; }
    FC.datos.delete("contactos"); toast("Contacto guardado"); dlg.close(); alTerminar(); });
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal(); campos.nombre.focus();
}

// ---- Incidencias: expedientes del SAT de este cliente (comercial.incidencias, se carga en Comercial › Incidencias SAT; migración 58) ----
async function incidenciasCliente(r, box){
  const pinta = () => { box.textContent = ""; incidenciasCliente(r, box); };
  let L, carga;
  try{
    box.append(el("p","hint","Cargando…"));
    [L, carga] = await Promise.all([
      datosDe(r.cliente_cod, "incidencias", () => leerIncidencias(q => q.eq("cliente_cod", r.cliente_cod))),
      datosDe(r.cliente_cod, "carga_incidencias", () => ultimaCargaInc()),
    ]);
    box.textContent = "";
  } catch(e){ console.error(e); box.textContent = ""; box.append(el("p","err-msg","No se han podido leer las incidencias: " + (e.message || "error") + ((e.message || "").match(/permission|does not exist|schema/i) ? ". Falta ejecutar la migración 58 en Supabase." : ""))); return; }
  if (!carga && !L.length){ box.append(el("div","card empty","Todavía no se ha cargado el fichero de incidencias (Comercial › Incidencias SAT › Actualizar con Excel).")); return; }
  // Año en curso hasta hoy frente al mismo periodo del año anterior
  const Y = +hoyK.slice(0,4), md = hoyK.slice(5);
  const hasta = (x, a) => x.anio === a && x.fecha_creacion.slice(5) <= md;
  const a = nuevoInc(), b = nuevoInc(); for (const x of L){ if (hasta(x, Y)) sumaInc(a, x); else if (hasta(x, Y - 1)) sumaInc(b, x); }
  const E = expedientes(L), abiertos = E.filter(e => e.x.abierto);
  const ult = E[0], vs = `vs ${fec(`${Y - 1}-${md}`).slice(0,5)}/${Y - 1}`;
  const dl = deltaInc(a.e.size, b.e.size, vs);
  const k = el("div","kpis crmc-fkpi");
  const kd = (t, v, s, cl) => { const d = kpiF(t, v, null, cl); if (s){ d.append(el("span","delta" + (s.c ? " " + s.c : ""), s.t)); } return d; };
  k.append(kd(`Expedientes ${Y} (hasta hoy)`, cant(a.e.size), dl || { t:`${cant(b.e.size)} en el mismo periodo de ${Y - 1}` }),
    kd(`Unidades afectadas ${Y}`, cant(a.u), deltaInc(a.u, b.u, vs)),
    kd("Abiertos ahora", cant(abiertos.length), abiertos.length ? { t:`el más antiguo, de hace ${diasDesde(abiertos.reduce((m, e) => e.x.fecha_creacion < m ? e.x.fecha_creacion : m, hoyK))} días` } : null, abiertos.length ? "warn" : ""),
    kd("Último expediente", ult ? fec(ult.x.fecha_creacion) : "—", ult ? { t:`hace ${diasDesde(ult.x.fecha_creacion)} días · ${[...ult.deps].join(", ")}` } : null));
  box.append(k);
  if (nivel("incidencias")){
    const bar = el("div","crmc-fctl"); const bt = el("button","btn small","Analizar en Incidencias SAT"); bt.type = "button"; bt.title = "Abrir el módulo de incidencias filtrado por este cliente";
    bt.addEventListener("click", () => abrirConCliente(r.cliente_cod)); bar.append(bt); box.append(bar);
  }
  if (!L.length){ box.append(el("div","card empty","Este cliente no tiene incidencias en el fichero cargado.")); }
  else {
    // Selección al pulsar una cifra: filtra la lista de expedientes de abajo
    if (!FC.incSel || FC.incSel.cod !== r.cliente_cod) FC.incSel = { cod:r.cliente_cod, f:null };
    const sel = FC.incSel;
    const mismo = f => sel.f && JSON.stringify(sel.f) === JSON.stringify(f);
    const pasa = (x, f) => x.anio === f.anio && (!f.mes || x.mes === f.mes) && (!f.dep || x.dep === f.dep) && (!f.mot || x.mot === f.mot) && (!f.ab || x.abierto);
    const cel = (txt, f, cls) => {
      const td = el("td", "n" + (cls ? " " + cls : ""), txt); if (!txt) return td;
      td.classList.add("inc-clk"); if (mismo(f)) td.classList.add("inc-on"); td.title = "Ver estos expedientes en el detalle";
      td.addEventListener("click", ev => { ev.stopPropagation(); sel.f = mismo(f) ? null : f; pinta(); if (sel.f) setTimeout(() => box.querySelector(".inc-crmdet")?.scrollIntoView({ behavior:"smooth", block:"start" }), 50); });
      return td;
    };
    const cuenta = f => { const s = new Set(); for (const x of L) if (pasa(x, f)) s.add(x.expediente); return s.size; };
    const deps = [...new Set(L.map(x => x.dep))].sort(ordDep), anios = [...new Set(L.map(x => x.anio))].sort((p, q) => q - p);
    const MES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
    // 1. Evolución temporal: expedientes por mes (los años se despliegan a sus departamentos)
    box.append(el("h3",null,"Evolución mensual de expedientes"));
    { const w = el("div","tblwrap crmc-fwrap"); const t = el("table","tbl crmc-ftbl inc-evol"); const th = el("thead"), hr = el("tr");
      hr.append(el("th","l","Año / departamento"), ...MES.map(m => el("th","n", m)), el("th","n","Total"));
      th.append(hr); t.append(th); const tb = el("tbody");
      const mesMax = an => an === Y ? +hoyK.slice(5,7) : 12;
      for (const an of anios){
        const c0 = el("td","l"); c0.append(el("b",null, an === Y ? `${an} (hasta hoy)` : String(an)));
        const fila = (dep) => [...MES.map((_, i) => { if (i + 1 > mesMax(an)) return el("td","n",""); const f = { anio:an, mes:i + 1, ...(dep ? { dep } : {}) }; const n = cuenta(f); return cel(n ? cant(n) : "", f); }),
          (() => { const f = { anio:an, ...(dep ? { dep } : {}) }; return cel(cant(cuenta(f)), f, "b"); })()];
        const open = filaGrupo(tb, "incm|" + an, an === Y, [c0, ...fila(null)], pinta);
        if (!open) continue;
        for (const d of deps){ if (!cuenta({ anio:an, dep:d })) continue; const tr = el("tr","crmc-flin"); tr.append(el("td","l", d), ...fila(d)); tb.append(tr); }
      }
      t.append(tb); w.append(t); box.append(w); }
    // 2. Por año y motivo × departamento, con su % sobre el total de expedientes del año
    box.append(el("h3",null,"Por año, motivo y departamento"));
    const w = el("div","tblwrap crmc-fwrap"); const t = el("table","tbl crmc-ftbl"); const th = el("thead"), hr = el("tr");
    hr.append(el("th","l","Año / motivo"), ...deps.map(d => el("th","n", d)), el("th","n","Total exped."), el("th","n","% s/ total"), el("th","n","Unidades"), el("th","n","Abiertos"));
    th.append(hr); t.append(th); const tb = el("tbody");
    for (const an of anios){
      const La = L.filter(x => x.anio === an), g = agrupar(La, x => x.dep), tot = g.t;
      const c0 = el("td","l"); c0.append(el("b",null, an === Y ? `${an} (hasta hoy)` : String(an)));
      const open = filaGrupo(tb, "inc|" + an, false, [c0, ...deps.map(d => cel(g.m.has(d) ? cant(g.m.get(d).e.size) : "", { anio:an, dep:d })),
        cel(cant(tot.e.size), { anio:an }, "b"), [tot.e.size ? "100 %" : "", "n"], [cant(tot.u), "n"], cel(tot.ab.size ? cant(tot.ab.size) : "", { anio:an, ab:true })], pinta);
      if (!open) continue;
      const gm = agrupar(La, x => x.mot), porMot = [...gm.m].sort((p, q) => q[1].e.size - p[1].e.size);
      for (const [m, ac] of porMot){
        const tr = el("tr","crmc-flin"); tr.append(el("td","l", m));
        for (const d of deps){ const f = { anio:an, mot:m, dep:d }, n = cuenta(f); tr.append(cel(n ? cant(n) : "", f)); }
        tr.append(cel(cant(ac.e.size), { anio:an, mot:m }), el("td","n", tot.e.size ? (ac.e.size / tot.e.size * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %" : ""),
          el("td","n", cant(ac.u)), cel(ac.ab.size ? cant(ac.ab.size) : "", { anio:an, mot:m, ab:true }));
        tb.append(tr);
      }
    }
    t.append(tb); w.append(t); box.append(w);
    // 3. Expedientes: los de la cifra pulsada o todos (primero los abiertos)
    const det = el("div","inc-crmdet"); box.append(det);
    let lista = [...abiertos, ...E.filter(e => !e.x.abierto)];
    if (sel.f){
      const cods = new Set(L.filter(x => pasa(x, sel.f)).map(x => x.expediente)); lista = lista.filter(e => cods.has(e.exp));
      const f = sel.f, txt = [f.mes ? `${MES[f.mes - 1].toLowerCase()} ${f.anio}` : String(f.anio), f.dep, f.mot, f.ab ? "abiertos" : null].filter(Boolean).join(" · ");
      const h = el("h3",null,`Expedientes de ${txt} (${cant(lista.length)})`);
      const q = el("button","btn small","Ver todos"); q.type = "button"; q.style.marginLeft = "10px"; q.addEventListener("click", () => { sel.f = null; pinta(); }); h.append(q); det.append(h);
    } else det.append(el("h3",null,`Expedientes (${cant(E.length)})`));
    listaExpedientes(det, lista, { tog:FC.tog, pinta, pre:"incx|", sinCliente:true, max:100, id:"crm-" + r.cliente_cod });
  }
  box.append(el("p","hint",`Expedientes de incidencia del SAT de este cliente (Comercial › Incidencias SAT; fichero «${carga ? carga.fichero : "—"}» del ${fechaCarga(carga)}). Se cuentan expedientes distintos: uno puede tener varias órdenes de trabajo y artículos. En ámbar, los abiertos. Pulsa un año para desplegarlo, una cifra para ver en el detalle los expedientes que la forman (otra vez para quitarlo) y un expediente para ver sus órdenes de trabajo, artículos y observaciones.`));
}

// ---- Facturas del cliente (ax.facturas_venta_lineas: líneas de factura de venta de AX, cargadas por año desde Rappels) ----
const FX = { cliente:null, anios:null, anio:null, lineas:new Map(), q:"", tog:new Map(), todas:null };
const imp2 = v => { if (v == null || !isFinite(v)) return ""; const a = Math.abs(Math.round(v * 100) / 100), [e, d] = a.toFixed(2).split("."); return (v <= -0.005 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + d; };
const cant = v => v == null || !isFinite(v) ? "" : (+v).toLocaleString("es-ES", { maximumFractionDigits:2 });
const pct = v => v == null || !isFinite(v) || !+v ? "" : (+v).toLocaleString("es-ES", { maximumFractionDigits:2 }) + " %";
const COLS_FAC = "factura,fecha,linea,articulo_id,config_id,talla_id,descripcion,articulo_nombre,cantidad,precio,dto_pct,importe_mst,dpp_pct,dpp_importe,importe,tipo_doc,agente,uen,familia,producto";
async function cargarAnios(cod){
  // años con facturas cargadas (registro de cargas de Rappels); el del cliente se ve al cargarlo
  const c = await sb.schema("core").from("cargas").select("periodo,fecha_datos,cargado_en").eq("tipo","facturas_venta").order("periodo",{ ascending:false });
  if (c.error) throw c.error;
  const vistos = new Set(); FX.anios = []; FX.fechaDatos = new Map();
  for (const x of c.data || []){ const a = +x.periodo; if (a && !vistos.has(a)){ vistos.add(a); FX.anios.push(a); }
    const f = (x.fecha_datos || "").slice(0,10); if (a && f && f > (FX.fechaDatos.get(a) || "")) FX.fechaDatos.set(a, f); }
  if (!FX.anios.length) FX.anios = [new Date().getFullYear()];
}
// Dos bañeras de 2025 que el Excel deja en «Otros Ingresos» cuentan en Baño, igual que en el Análisis facturación (migración 106)
const BANERAS = { "BH-J12-ARN-16":"BH-J12", "BH-SP7-ARN-16":"BH-SP7" };
const uenFac = x => x.uen === "Otros Ingresos" && BANERAS[x.articulo_id] ? { ...x, uen:"U.E.N. - Baño", familia:"Bañera con hidromasaje", producto:BANERAS[x.articulo_id] } : x;
// Cuentas de un mismo cliente agrupadas en Maestro datos › Clientes agrupados: sus facturas y pedidos se suman en la ficha,
// como en el Análisis facturación y el de la demanda (migración 109). Cobros, riesgo, cartera y objetivo van por cuenta.
const CUENTAS = new Map();
async function cuentasDe(cod){
  if (CUENTAS.has(cod)) return CUENTAS.get(cod).map(x => x.cod);
  let L = [{ cod, nombre:"" }];
  const g = await cm().from("clientes_grupos").select("grupo").eq("cliente_id", cod); if (g.error) throw g.error;
  if ((g.data || []).length){
    const t = await cm().from("clientes_grupos").select("cliente_id").eq("grupo", g.data[0].grupo); if (t.error) throw t.error;
    const cods = [...new Set([cod, ...(t.data || []).map(x => x.cliente_id)])];
    const n = await cm().from("clientes").select("cliente_cod,nombre").in("cliente_cod", cods), nom = new Map((n.data || []).map(x => [x.cliente_cod, x.nombre]));
    L = cods.map(c => ({ cod:c, nombre:nom.get(c) || "" }));
  }
  CUENTAS.set(cod, L);
  return L.map(x => x.cod);
}
function avisoCuentas(box, cod, que){
  const otras = (CUENTAS.get(cod) || []).filter(x => x.cod !== cod); if (!otras.length) return;
  box.append(el("p","hint",`Cliente con ${otras.length + 1} cuentas agrupadas: ${que} suman también ${otras.map(x => `${x.cod}${x.nombre ? " " + x.nombre : ""}`).join(", ")}. Cobros, riesgo, cartera y objetivo son solo de la cuenta ${cod}.`));
}
async function cargarLineas(cod, anio){
  const out = [], cuentas = await cuentasDe(cod);
  for (let i = 0; ; i += 1000){
    const { data, error } = await sb.schema("ax").from("facturas_venta_lineas").select(COLS_FAC).in("cliente_cod", cuentas).eq("anio", anio)
      .order("fecha",{ ascending:false }).order("factura",{ ascending:false }).order("linea").range(i, i + 999);
    if (error) throw error; out.push(...data.map(uenFac)); if (data.length < 1000) break;
  }
  return out;
}
async function facturasCliente(r, box){
  if (FX.cliente !== r.cliente_cod){ Object.assign(FX, { cliente:r.cliente_cod, anios:null, anio:null, lineas:new Map(), q:"", tog:new Map(), todas:null }); }
  const pinta = () => { box.textContent = ""; facturasCliente(r, box); };
  try{
    if (!FX.anios){ box.append(el("p","hint","Cargando…")); await cargarAnios(r.cliente_cod); box.textContent = ""; }
    if (FX.anio == null) FX.anio = FX.anios[0];
    if (!FX.lineas.has(FX.anio)){ box.append(el("p","hint",`Cargando las facturas de ${FX.anio}…`)); FX.lineas.set(FX.anio, await cargarLineas(r.cliente_cod, FX.anio)); box.textContent = ""; }
  } catch(e){ console.error(e); box.textContent = ""; box.append(el("p","err-msg","No se han podido leer las facturas: " + (e.message || "error") + ". Si dice «permission denied», falta ejecutar la migración 54 en Supabase.")); return; }
  const L = FX.lineas.get(FX.anio);
  avisoCuentas(box, r.cliente_cod, "las facturas");

  // Controles: año, búsqueda, plegar/desplegar, exportar
  const ctl = el("div","ctrl crmc-fctl");
  const fa = el("div","fld"); const sa = el("select"); for (const a of FX.anios) sa.append(new Option(String(a), a)); sa.value = FX.anio;
  sa.addEventListener("change", () => { FX.anio = +sa.value; FX.tog.clear(); FX.todas = null; pinta(); }); fa.append(el("span",null,"Año"), sa);
  const fq = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Nº factura, artículo, descripción, familia…"; q.value = FX.q;
  q.addEventListener("input", () => { FX.q = q.value; pinta(); const n = box.querySelector("input[type=search]"); if (n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); fq.append(el("span",null,"Buscar"), q);
  const ab = el("button","btn small","Desplegar todo"), pl = el("button","btn small","Agrupar todo"), ex = el("button","btn small","Exportar a Excel"); ab.type = pl.type = ex.type = "button";
  ab.addEventListener("click", () => { FX.todas = true; FX.tog.clear(); pinta(); }); pl.addEventListener("click", () => { FX.todas = false; FX.tog.clear(); pinta(); });
  ctl.append(fa, fq, ab, pl, ex); box.append(ctl);

  // Búsqueda: por nº de factura (toda la factura) o por artículo, descripción, familia o producto (solo las líneas que coinciden)
  const qq = FX.q.trim().toLowerCase();
  const lineaOk = x => !qq || (x.factura || "").toLowerCase().includes(qq) || [x.articulo_id, x.descripcion, x.articulo_nombre, x.config_id, x.familia, x.producto, x.uen].join(" ").toLowerCase().includes(qq);
  // Agrupar por factura (cabecera = suma de sus líneas que se ven)
  const porF = new Map(), nLin = new Map();
  for (const x of L){ const k = x.factura || "(sin número)"; nLin.set(k, (nLin.get(k) || 0) + 1);
    if (!lineaOk(x)) continue;
    if (!porF.has(k)) porF.set(k, { factura:k, fecha:x.fecha, tipo:x.tipo_doc, agente:x.agente, lineas:[], bruto:0, dpp:0, neto:0, uds:0 });
    const f = porF.get(k); f.lineas.push(x); f.bruto += +x.importe_mst || 0; f.dpp += +x.dpp_importe || 0; f.neto += +x.importe || 0; f.uds += +x.cantidad || 0; if (x.fecha > f.fecha) f.fecha = x.fecha; }
  for (const f of porF.values()) f.total = nLin.get(f.factura);
  const F = [...porF.values()].sort((a, b) => a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.factura < b.factura ? 1 : -1);
  const esAbono = f => /^ab/i.test(f.tipo || "") || f.neto < 0;
  ex.addEventListener("click", () => exportarFacturas(r, F));

  // KPIs
  const sum = (a, k) => a.reduce((s, f) => s + f[k], 0), fac = F.filter(f => !esAbono(f)), abo = F.filter(esAbono);
  const k = el("div","kpis crmc-fkpi"); const kp = (t, v, s) => { const d = el("div","kpi"); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  const ult = L.reduce((m, x) => x.fecha > m ? x.fecha : m, "");
  const nVis = F.reduce((s, f) => s + f.lineas.length, 0), udsVis = F.reduce((s, f) => s + f.uds, 0);
  k.append(kp(qq ? `Neto ${FX.anio} de lo buscado` : `Facturación neta ${FX.anio}`, imp2(sum(F,"neto")) + " €", qq ? `${nVis.toLocaleString("es-ES")} líneas · ${cant(udsVis)} unidades` : `bruto ${imp2(sum(F,"bruto"))} € · DPP ${imp2(sum(F,"dpp"))} €`),
    kp("Facturas", fac.length.toLocaleString("es-ES"), imp2(sum(fac,"neto")) + " € netos"),
    kp("Abonos", abo.length.toLocaleString("es-ES"), abo.length ? imp2(sum(abo,"neto")) + " € netos" : "ninguno"),
    kp("Última factura", ult ? fec(ult) : "—", `${L.length.toLocaleString("es-ES")} líneas en el año`));
  box.append(k);
  if (!L.length){ box.append(el("div","card empty",`Este cliente no tiene facturas en ${FX.anio}.` + (FX.anios.length > 1 ? " Prueba con otro año." : ""))); return; }

  // Tabla: cabecera de factura plegable y su detalle
  const w = el("div","tblwrap crmc-fwrap"); const t = el("table","tbl crmc-ftbl");
  const th = el("thead"), hr = el("tr");
  for (const [h, c] of [["Factura / artículo","l"],["Fecha / descripción","l"],["Tipo / familia","l"],["Líneas / cantidad","n"],["Precio","n"],["Dto.","n"],["Importe","n"],["DPP","n"],["Neto (sin DPP)","n"]]) hr.append(el("th", c, h));
  th.append(hr); t.append(th); const tb = el("tbody");
  const abierta = f => FX.tog.has(f.factura) ? FX.tog.get(f.factura) : (FX.todas != null ? FX.todas : !!qq);
  for (const f of F){
    const open = abierta(f), tr = el("tr","crmc-fcab" + (esAbono(f) ? " abono" : "")); tr.title = open ? "Agrupar" : "Ver el detalle de la factura";
    tr.addEventListener("click", () => { FX.tog.set(f.factura, !open); pinta(); });
    const c1 = el("td","l"); c1.append(el("span","chev", open ? "▾" : "▸"), el("b",null,f.factura));
    tr.append(c1, el("td","l", fec(f.fecha)), el("td","l", esAbono(f) ? "Abono" : "Factura"), el("td","n", qq && f.lineas.length < f.total ? `${f.lineas.length} de ${f.total}` : String(f.lineas.length)), el("td"), el("td"),
      el("td","n", imp2(f.bruto)), el("td","n", f.dpp ? imp2(f.dpp) : ""), el("td","n b", imp2(f.neto)));
    tb.append(tr);
    if (!open) continue;
    for (const x of f.lineas){
      const d = el("tr","crmc-flin"); const art = el("td","l", x.articulo_id || ""); const ds = el("td","l", x.descripcion || x.articulo_nombre || "");
      const var_ = [x.config_id, x.talla_id].filter(Boolean).join(" · "); if (var_){ ds.append(" "); ds.append(el("small",null,var_)); }
      d.append(art, ds, el("td","l", x.familia || ""), el("td","n", cant(x.cantidad)), el("td","n", imp2(+x.precio)), el("td","n", pct(x.dto_pct)),
        el("td","n", imp2(+x.importe_mst)), el("td","n", x.dpp_importe ? imp2(+x.dpp_importe) : ""), el("td","n", imp2(+x.importe)));
      tb.append(d);
    }
  }
  if (!F.length){ const tr = el("tr"); const td = el("td","empty","Ninguna línea de factura con esta búsqueda."); td.colSpan = 9; tr.append(td); tb.append(tr); }
  t.append(tb);
  const tf = el("tfoot"), fr = el("tr"); const c0 = el("td","l"); c0.colSpan = 6; c0.append(el("b",null,`Total ${F.length} documentos` + (qq ? ` (${nVis.toLocaleString("es-ES")} líneas buscadas · ${cant(udsVis)} unidades)` : "")));
  fr.append(c0, el("td","n", imp2(sum(F,"bruto"))), el("td","n", imp2(sum(F,"dpp"))), el("td","n", imp2(sum(F,"neto")))); tf.append(fr); t.append(tf);
  w.append(t); box.append(w);
  box.append(el("p","hint",`Líneas de factura de venta de AX (las que se cargan por año en Rappels de clientes; datos hasta el ${ult ? fec(ult) : "—"} para este cliente). Importes sin IVA: «Importe» es el de la línea y «Neto» descuenta el descuento por pronto pago (DPP). Pulsa una factura para ver o agrupar su detalle. Al buscar un artículo, descripción, familia o producto solo se ven sus líneas y los importes son los de esas líneas (con el nº de factura se ve la factura completa).`));
}
function exportarFacturas(r, F){
  const wb = XLSX.utils.book_new();
  const C = [["Nº factura","Fecha","Tipo","Líneas","Importe","DPP","Neto (sin DPP)","Agente"], ...F.map(f => [f.factura, f.fecha ? new Date(f.fecha + "T00:00:00") : "", /^ab/i.test(f.tipo || "") || f.neto < 0 ? "Abono" : "Factura", f.lineas.length, +f.bruto.toFixed(2), +f.dpp.toFixed(2), +f.neto.toFixed(2), f.agente || ""])];
  const D = [["Nº factura","Fecha","Línea","Artículo","Configuración","Talla","Descripción","Familia","Producto","Cantidad","Precio","Dto. %","Importe","DPP %","DPP","Neto (sin DPP)"]];
  for (const f of F) for (const x of f.lineas) D.push([x.factura, x.fecha ? new Date(x.fecha + "T00:00:00") : "", x.linea, x.articulo_id || "", x.config_id || "", x.talla_id || "", x.descripcion || x.articulo_nombre || "", x.familia || "", x.producto || "",
    x.cantidad == null ? "" : +x.cantidad, x.precio == null ? "" : +x.precio, x.dto_pct == null ? "" : +x.dto_pct, x.importe_mst == null ? "" : +x.importe_mst, x.dpp_pct == null ? "" : +x.dpp_pct, x.dpp_importe == null ? "" : +x.dpp_importe, x.importe == null ? "" : +x.importe]);
  XLSX.utils.book_append_sheet(wb, sheet(C, [16,11,9,7,13,11,14,24]), "Facturas");
  XLSX.utils.book_append_sheet(wb, sheet(D, [16,11,6,16,10,8,40,16,16,9,11,7,13,7,11,14]), "Detalle");
  saveXlsx(wb, `Facturas_${r.cliente_cod}_${FX.anio}_${stamp()}.xlsx`);
}

// ---- Datos de las otras pestañas: se leen una vez por cliente y se guardan mientras la ficha es del mismo cliente ----
const FC = { cliente:null, datos:new Map(), tog:new Map() };
async function datosDe(cod, clave, leer){
  if (FC.cliente !== cod){ FC.cliente = cod; FC.datos = new Map(); FC.tog = new Map(); FC.cobroSolo = null; FC.kVer = null; }
  if (!FC.datos.has(clave)) FC.datos.set(clave, await leer());
  return FC.datos.get(clave);
}
async function todas(q){ const out = []; for (let i = 0; ; i += 1000){ const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break; } return out; }
async function ultimaCarga(tipo){ const c = await sb.schema("core").from("cargas").select("fichero,fecha_datos,cargado_en").eq("tipo", tipo).order("cargado_en",{ ascending:false }).limit(1); return (c.data || [])[0] || null; }
const fechaCarga = c => c ? fec((c.fecha_datos || c.cargado_en || "").slice(0,10)) : "—";
const hoyK = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; })();
const diasDesde = k => k ? Math.round((Date.parse(hoyK) - Date.parse(k.slice(0,10))) / 864e5) : null;
const errorPestana = (box, e) => { console.error(e); box.textContent = ""; box.append(el("p","err-msg","No se han podido leer los datos: " + (e.message || "error") + ((e.message || "").includes("permission") ? ". Falta ejecutar la migración 54 en Supabase." : ""))); };
const kpiF = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
// Fila de grupo plegable (cabecera) para las tablas de la ficha
function filaGrupo(tb, clave, abiertoDef, celdas, pinta){
  const open = FC.tog.has(clave) ? FC.tog.get(clave) : abiertoDef;
  const tr = el("tr","crmc-fcab"); tr.title = open ? "Agrupar" : "Desplegar";
  tr.addEventListener("click", () => { FC.tog.set(clave, !open); pinta(); });
  celdas.forEach((c, i) => { const td = c instanceof Node ? c : el("td", c[1] || "l", c[0]); if (i === 0){ const ch = el("span","chev", open ? "▾" : "▸"); td.prepend(ch); } tr.append(td); });
  tb.append(tr); return open;
}

const leerCobro = cod => datosDe(cod, "cobro", () => todas(() => sb.schema("tesoreria").from("facturas_clientes").select("factura,asiento,texto,fecha_factura,vencimiento,importe,modo_pago,estado,estado_efecto,remesa,banco")
  .eq("cliente_cod", cod).neq("importe", 0).order("vencimiento")));
const leerCartera = cod => datosDe(cod, "cartera", () => todas(() => sb.schema("ax").from("cartera_pendiente")
  .select("pedido,linea,articulo_id,config_id,talla_id,descripcion,articulo_nombre,almacen,cantidad,pendiente,precio,dto_pct,importe,importe_pendiente,fecha_pedido,fecha_entrega_solicitada,pedido_cliente,familia")
  .eq("cliente_id", cod).order("fecha_pedido").order("pedido").order("linea")));
// Cálculos de cobro compartidos por «Datos generales» y «Pendiente de cobro»
const vencida = x => x.vencimiento && x.vencimiento < hoyK;
const estCobro = x => x.estado || "(sin estado)";
const sumaImp = a => a.reduce((s, x) => s + (+x.importe || 0), 0);
function resumenCobro(P){
  const cobrar = P.filter(x => ["General","Impago"].includes(estCobro(x)));
  const V = cobrar.filter(x => vencida(x) && +x.importe > 0);
  const RM = P.filter(x => estCobro(x) === "Remesa" && !vencida(x));
  return { cobrar, V, V90:V.filter(x => diasDesde(x.vencimiento) > 90), RM, maxD:V.reduce((m, x) => Math.max(m, diasDesde(x.vencimiento)), 0) };
}

// ---- Datos generales: resumen del cliente y evolución mensual (facturas del año elegido frente al anterior) ----
const MESES = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
const MESES_L = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
// Objetivo de facturación del cliente por mes (Map mes → importe); vacío si no tiene o si falta la migración 56
const leerObjetivo = (cod, anio) => datosDe(cod, "obj|" + anio, async () => {
  const q = await cm().from("crm_objetivos").select("mes,importe").eq("cliente_cod", cod).eq("anio", anio);
  if (q.error){ console.warn("Objetivos no disponibles:", q.error.message); return new Map(); }
  return new Map((q.data || []).map(x => [+x.mes, +x.importe]));
});
function dlgObjetivo(r, A, OBJ, LB, alTerminar){
  let dlg = document.getElementById("dlgCrmObj"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg crmc-dlgobj"); dlg.id = "dlgCrmObj"; document.body.append(dlg);
  const cab = el("div","fc-cab"); const tit = el("div"); tit.append(el("h2",null,`Objetivo ${A}`), el("p","sub", `${r.nombre} (${r.cliente_cod}) · facturación neta en euros, sin DPP ni IVA`)); cab.append(tit); dlg.append(cab);
  const f = el("form","crmc-form");
  // Importe escrito a la española: «12.000», «12.000,50» o «12000,5»
  const num = v => { let t = String(v ?? "").trim().replace(/\s|€/g, ""); if (!t) return null; if (!t.includes(",") && /^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); const x = N(t); return x == null ? NaN : x; };
  const fmt2 = v => v == null ? "" : (Math.round(v * 100) / 100).toLocaleString("es-ES", { maximumFractionDigits:2 });
  // Reparto rápido: un total anual a partes iguales o como las ventas del año anterior
  const rep = el("div","crmc-objrep"); const it = el("input"); it.placeholder = "Total anual (€)"; it.inputMode = "decimal";
  const b1 = el("button","btn small","A partes iguales"), b2 = el("button","btn small",`Como las ventas de ${A - 1}`); b1.type = b2.type = "button";
  const vB = Array(13).fill(0); for (const x of LB){ const m = mesDe(x); if (m >= 1 && m <= 12) vB[m] += +x.importe || 0; } const totB = vB.reduce((s, v) => s + v, 0);
  if (totB <= 0){ b2.disabled = true; b2.title = `No hay ventas de ${A - 1} para repartir`; }
  rep.append(el("span",null,"Repartir un total:"), it, b1, b2); f.append(rep);
  const g = el("div","crmc-objgrid"), ins = [];
  for (let m = 1; m <= 12; m++){ const d = el("label","fld"); d.append(el("span",null, MESES_L[m - 1][0].toUpperCase() + MESES_L[m - 1].slice(1)));
    const inp = el("input"); inp.inputMode = "decimal"; inp.value = OBJ.has(m) ? fmt2(OBJ.get(m)) : ""; d.append(inp); g.append(d); ins[m] = inp; }
  f.append(g);
  const tot = el("p","crmc-objtot"); f.append(tot);
  const recalc = () => { let s = 0, mal = false; for (let m = 1; m <= 12; m++){ const v = num(ins[m].value); if (Number.isNaN(v)) mal = true; else if (v) s += v; } tot.textContent = mal ? "Hay importes que no son números." : `Total del año: ${imp2(s)} €`; tot.classList.toggle("err-msg", mal); };
  for (let m = 1; m <= 12; m++) ins[m].addEventListener("input", recalc);
  const repartir = como => { const T = num(it.value); if (!T || Number.isNaN(T)){ it.focus(); toast("Escribe el total anual"); return; }
    for (let m = 1; m <= 12; m++) ins[m].value = fmt2(como === "igual" ? T / 12 : T * vB[m] / totB); recalc(); };
  b1.addEventListener("click", () => repartir("igual")); b2.addEventListener("click", () => repartir("prev"));
  recalc();
  const bts = el("div","fc-bts"); const ok = el("button","btn primary","Guardar"), no = el("button","btn","Cancelar"), del = el("button","btn","Quitar objetivo"); ok.type = "submit"; no.type = del.type = "button";
  no.addEventListener("click", () => dlg.close()); if (OBJ.size) bts.append(del); bts.append(no, ok); f.append(bts); dlg.append(f);
  const guardar = async filas => {
    ok.disabled = del.disabled = true;
    const d0 = await cm().from("crm_objetivos").delete().eq("cliente_cod", r.cliente_cod).eq("anio", A);
    const q = d0.error ? d0 : filas.length ? await cm().from("crm_objetivos").insert(filas) : { error:null };
    ok.disabled = del.disabled = false;
    if (q.error){ toast("No se ha podido guardar: " + q.error.message + (q.error.message.includes("crm_objetivos") ? " (¿falta la migración 56?)" : "")); return; }
    FC.datos.delete("obj|" + A); toast(filas.length ? "Objetivo guardado" : "Objetivo quitado"); dlg.close(); alTerminar(); };
  del.addEventListener("click", () => { if (confirm(`¿Quitar el objetivo ${A} de este cliente?`)) guardar([]); });
  f.addEventListener("submit", e => { e.preventDefault(); const filas = [];
    for (let m = 1; m <= 12; m++){ const v = num(ins[m].value); if (Number.isNaN(v)){ ins[m].focus(); toast("Revisa el importe de " + MESES_L[m - 1]); return; } if (v != null) filas.push({ cliente_cod:r.cliente_cod, anio:A, mes:m, importe:Math.round(v * 100) / 100 }); }
    if (!filas.length){ toast("Escribe al menos un mes o usa «Quitar objetivo»"); return; }
    guardar(filas); });
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal(); it.focus();
}
const GV = { cliente:null, anio:null, medida:"eur", fuente:"fac", f:{ uen:[], fam:[], prod:[] } };
// Demanda del cliente: pedidos de venta de AX (ax.pedidos_venta_diario, los que carga el Análisis de la demanda; migración 107)
const DM = { cliente:null, anios:null, fechaDatos:new Map(), lineas:new Map() };
const COLS_DEM = "pedido,linea,fecha_dia,articulo_id,config_id,talla_id,descripcion,articulo_nombre,cantidad,importe,pedido_cliente,uen,familia,producto";
async function aniosDem(cod){
  if (DM.cliente !== cod) Object.assign(DM, { cliente:cod, anios:null, fechaDatos:new Map(), lineas:new Map() });
  if (DM.anios) return DM.anios;
  const c = await sb.schema("core").from("cargas").select("periodo,fecha_datos").eq("tipo","pedidos_venta").order("periodo",{ ascending:false });
  if (c.error) throw c.error;
  const vistos = new Set(); DM.anios = [];
  for (const x of c.data || []){ const a = +x.periodo; if (a && !vistos.has(a)){ vistos.add(a); DM.anios.push(a); }
    const f = (x.fecha_datos || "").slice(0,10); if (a && f && f > (DM.fechaDatos.get(a) || "")) DM.fechaDatos.set(a, f); }
  DM.anios.sort((a, b) => b - a);
  return DM.anios;
}
async function lineasDem(cod, anio){
  await aniosDem(cod);
  if (!DM.lineas.has(anio)){
    const out = [], cuentas = await cuentasDe(cod);
    for (let i = 0; ; i += 1000){
      const { data, error } = await sb.schema("ax").from("pedidos_venta_diario").select(COLS_DEM).in("cliente_id", cuentas).eq("anio", anio)
        .order("fecha",{ ascending:false }).order("pedido",{ ascending:false }).order("linea").order("id").range(i, i + 999);
      if (error) throw error; for (const x of data) out.push({ ...x, fecha:x.fecha_dia }); if (data.length < 1000) break;
    }
    DM.lineas.set(anio, out);
  }
  return DM.lineas.get(anio);
}
async function lineasDe(cod, anio){
  if (FX.cliente !== cod) Object.assign(FX, { cliente:cod, anios:null, anio:null, lineas:new Map(), q:"", tog:new Map(), todas:null });
  if (!FX.anios) await cargarAnios(cod);
  if (!FX.lineas.has(anio)) FX.lineas.set(anio, await cargarLineas(cod, anio));
  return FX.lineas.get(anio);
}
const mesDe = x => +String(x.fecha).slice(5,7);
// Mismos formatos que Cierres contables: importes enteros con punto de miles; variación = (actual − anterior) / |anterior|
const ent = v => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v); if (!r) return Math.abs(v) < 0.005 ? "" : "0"; return (r < 0 ? "-" : "") + String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, "."); };
const pctF = (v, d = 1) => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:d, maximumFractionDigits:d }) + " %";
const varF = (a, b) => { if (!a || !b || !isFinite(a) || !isFinite(b)) return null; return (a - b) / Math.abs(b); };

async function consumosCliente(r, box){
  if (GV.cliente !== r.cliente_cod) Object.assign(GV, { cliente:r.cliente_cod, anio:null, f:{ uen:[], fam:[], prod:[] } });
  const pinta = () => { box.textContent = ""; consumosCliente(r, box); };
  const dem = GV.fuente === "dem", SRC = dem ? "Demanda" : "Facturación";
  let A, LA0, LB0, P, C, OBJ, LF, ANIOS;
  try{
    box.append(el("p","hint","Cargando…"));
    if (FX.cliente !== r.cliente_cod) Object.assign(FX, { cliente:r.cliente_cod, anios:null, anio:null, lineas:new Map(), q:"", tog:new Map(), todas:null });
    if (!FX.anios) await cargarAnios(r.cliente_cod);
    if (dem){ await aniosDem(r.cliente_cod); ANIOS = DM.anios.length ? DM.anios : FX.anios; }
    else ANIOS = FX.anios;
    A = GV.anio && ANIOS.includes(GV.anio) ? GV.anio : ANIOS[0];
    // En Demanda, el objetivo (en facturación) se sigue comparando con las facturas del año: LF
    [LA0, LB0, P, C, OBJ, LF] = await Promise.all([dem ? lineasDem(r.cliente_cod, A) : lineasDe(r.cliente_cod, A), dem ? lineasDem(r.cliente_cod, A - 1) : lineasDe(r.cliente_cod, A - 1),
      leerCobro(r.cliente_cod), leerCartera(r.cliente_cod), leerObjetivo(r.cliente_cod, A), dem ? lineasDe(r.cliente_cod, A) : null]);
    if (!dem) LF = LA0;
    box.textContent = "";
  } catch(e){ return errorPestana(box, e); }
  const B = A - 1;
  avisoCuentas(box, r.cliente_cod, "la facturación y la demanda");
  if (dem && !DM.anios.length) box.append(el("p","hint","No se ven pedidos cargados: hay que cargarlos en el Análisis de la demanda o falta ejecutar la migración 107 en Supabase."));
  // Filtros UEN › Familia › Producto (cada lista muestra lo que queda dentro de los filtros anteriores)
  const F = GV.f, kU = x => x.uen || "(sin UEN)", kF = x => x.familia || "(sin familia)", kP = x => x.producto || "(sin producto)";
  const pasa = (x, hasta) => (!F.uen.length || F.uen.includes(kU(x))) && (hasta < 2 || !F.fam.length || F.fam.includes(kF(x))) && (hasta < 3 || !F.prod.length || F.prod.includes(kP(x)));
  const filtrado = F.uen.length || F.fam.length || F.prod.length;
  const LA = filtrado ? LA0.filter(x => pasa(x, 3)) : LA0, LB = filtrado ? LB0.filter(x => pasa(x, 3)) : LB0;

  // Fecha de corte para comparar el mismo periodo: fecha de los datos cargados de ese año (si es un año cerrado, 31/12;
  // si la carga no la indica, la última factura de todos los clientes no se conoce aquí y se usa la última del cliente)
  const ultCli = LA0.reduce((m, x) => x.fecha > m ? x.fecha : m, "");
  const fd = dem ? DM.fechaDatos : FX.fechaDatos;
  const ult = A < +hoyK.slice(0,4) ? `${A}-12-31` : (fd && fd.get(A)) || ultCli;
  // Corte de las facturas (para el objetivo, que siempre es de facturación)
  const ultCliF = (LF || []).reduce((m, x) => x.fecha > m ? x.fecha : m, "");
  const ultF = dem ? (A < +hoyK.slice(0,4) ? `${A}-12-31` : (FX.fechaDatos && FX.fechaDatos.get(A)) || ultCliF) : ult;
  const corte = ult ? ult.slice(5,10) : "12-31";
  const neto = L => L.reduce((s, x) => s + (+x.importe || 0), 0);
  const nA = neto(LA), nBp = neto(LB.filter(x => String(x.fecha).slice(5,10) <= corte)), nB = neto(LB);
  const { cobrar, V, RM, maxD } = resumenCobro(P);
  const pend = sumaImp(cobrar), rem = sumaImp(RM), venc = sumaImp(V);
  const cart = C.reduce((s, x) => s + (+x.importe_pendiente || 0), 0);
  const riesgoSin = pend + rem, riesgo = riesgoSin + cart, lim = +r.limite_credito || 0;

  // Controles
  const ctl = el("div","ctrl crmc-fctl");
  const fa = el("div","fld"); const sa = el("select"); for (const a of ANIOS) sa.append(new Option(`${a} frente a ${a - 1}`, a)); sa.value = A;
  sa.addEventListener("change", () => { GV.anio = +sa.value; pinta(); }); fa.append(el("span",null,"Años"), sa); ctl.append(fa);
  const opciones = (k, nivel) => { const m = new Map(); for (const x of [...LA0, ...LB0]) if (pasa(x, nivel)){ const v = k(x); m.set(v, (m.get(v) || 0) + (+x.importe || 0)); }
    return [...m].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ v, l:v, sub:ent(n) + " €" })); };
  const dd = (id, lab, key, ops) => ddMulti(ctx.ui, "crmc-" + id, lab, ops, F[key], v => { F[key] = v; if (key === "uen"){ F.fam = []; F.prod = []; } if (key === "fam") F.prod = []; render(); }, render);
  ctl.append(dd("uen","UEN (unidad estratégica de negocio)","uen", opciones(kU, 1)), dd("fam","Familia","fam", opciones(kF, 2)), dd("prod","Producto","prod", opciones(kP, 3)));
  if (filtrado){ const q = el("button","btn small","Quitar filtros"); q.type = "button"; q.addEventListener("click", () => { GV.f = { uen:[], fam:[], prod:[] }; pinta(); }); ctl.append(q); }
  box.append(ctl);
  if (filtrado) box.append(el("p","hint crmc-filtro", `${SRC} y comparativos filtrados por ` + [F.uen.length && "UEN: " + F.uen.join(", "), F.fam.length && "familia: " + F.fam.join(", "), F.prod.length && "producto: " + F.prod.join(", ")].filter(Boolean).join(" · ") + ". Cartera, riesgo y cobros son siempre del total del cliente."));

  // KPIs: valor absoluto arriba; la variación, debajo y más pequeña (verde si sube, rojo si baja)
  const k = el("div","kpis crmc-fkpi");
  const kv = kpiF(`${SRC} ${A}${filtrado ? " (filtrada)" : ""}`, imp2(nA) + " €");
  const vv = varF(nA, nBp);
  const pie = el("div");   // un solo bloque bajo la cifra (la tarjeta reparte título, cifra y pie en 3 filas)
  if (vv != null) pie.append(el("span","delta " + (vv > 0 ? "up" : vv < 0 ? "down" : ""), `${vv > 0 ? "+" : ""}${pctF(vv)} vs ${B} mismo periodo`));
  pie.append(el("span","delta", `${B} hasta el ${ult ? fec(B + ult.slice(4)) : "—"}: ${imp2(nBp)} €`)); kv.append(pie);
  // Objetivo del año (comercial.crm_objetivos, en € netos; se compara con la facturación total del cliente)
  const H0 = ultF ? +ultF.slice(5,7) : 12;
  const objAnio = [...OBJ.values()].reduce((s, v) => s + v, 0), hayObj = OBJ.size > 0;
  const objHasta = [...OBJ].filter(([m]) => m <= H0).reduce((s, [, v]) => s + v, 0);
  const realHasta = (LF || []).filter(x => mesDe(x) <= H0).reduce((s, x) => s + (+x.importe || 0), 0);
  const ko = kpiF(`Objetivo ${A}`, hayObj ? imp2(objAnio) + " €" : "Sin objetivo"); const pieO = el("div");
  if (hayObj){ const c = objHasta ? realHasta / objHasta : null;
    if (c != null) pieO.append(el("span","delta " + (c >= 1 ? "up" : "down"), `${pctF(c)} de cumplimiento hasta ${MESES_L[H0 - 1]}`));
    pieO.append(el("span","delta", `${dem ? "facturado" : "real"} ${imp2(realHasta)} € · objetivo ${imp2(objHasta)} €`)); }
  else pieO.append(el("span","delta", ed() ? "Defínelo para compararlo mes a mes" : "No se ha definido"));
  if (ed()){ const b = el("button","btn small crmc-kbtn", hayObj ? "Cambiar objetivo" : "Definir objetivo"); b.type = "button"; b.addEventListener("click", () => dlgObjetivo(r, A, OBJ, LB0, pinta)); pieO.append(b); }
  ko.append(pieO);
  // Total riesgo: la cifra es sin pedidos; debajo, con pedidos.
  const kr = kpiF("Total riesgo (sin pedidos)", imp2(riesgoSin) + " €", null, lim > 1 && riesgoSin > lim ? "bad" : lim > 1 && riesgo > lim ? "warn" : "");
  const pieR = el("div");
  pieR.append(el("span","delta crmc-rcon" + (lim > 1 && riesgo > lim ? " down" : ""), `Con pedidos: ${imp2(riesgo)} €` + (lim > 1 ? ` · ${Math.round(riesgo / lim * 100)} % del límite` : "")));
  pieR.append(el("span","delta", `cobro ${imp2(pend)} + remesado sin vencer ${imp2(rem)}` + (cart ? ` · cartera ${imp2(cart)}` : "") + (lim > 1 ? ` · sin pedidos, ${Math.round(riesgoSin / lim * 100)} % del límite (${fmtE(lim)})` : "")));
  kr.append(pieR);
  const kB = kpiF(`${SRC} ${B} (año completo${filtrado ? ", filtrada" : ""})`, imp2(nB) + " €", nB ? `en ${A} va el ${Math.round(nA / nB * 100)} % de lo ${dem ? "pedido" : "facturado"} en ${B}` : "");
  const kC = kpiF("Cartera pendiente de servir", imp2(cart) + " €", `${new Set(C.map(x => x.pedido)).size} pedidos`);
  const kV = kpiF("Facturas vencidas pendientes de cobro", imp2(venc) + " €", V.length ? `${V.length} facturas · la más antigua, ${maxD} días` : "nada vencido", venc > 0.5 ? "bad" : "");
  // Cada tarjeta se puede pulsar para ver lo que la compone (un detalle abierto a la vez, debajo de las tarjetas)
  const ver = FC.kVer || null;
  const clicK = (card, clave, ayuda) => { card.classList.add("kclick"); if (ver === clave) card.classList.add("kact");
    card.title = ver === clave ? "Ocultar el detalle" : ayuda;
    card.addEventListener("click", e => { if (e.target.closest("button")) return; FC.kVer = ver === clave ? null : clave; pinta(); }); };
  clicK(kv, "fA", dem ? `Ver los pedidos de ${A}` : `Ver las facturas de ${A}`); clicK(kB, "fB", dem ? `Ver los pedidos de ${B}` : `Ver las facturas de ${B}`);
  if (hayObj) clicK(ko, "obj", "Ver el objetivo y lo real mes a mes");
  else if (ed()){ ko.classList.add("kclick"); ko.title = "Definir el objetivo"; ko.addEventListener("click", e => { if (!e.target.closest("button")) dlgObjetivo(r, A, OBJ, LB0, pinta); }); }
  clicK(kC, "cart", "Ver los pedidos pendientes de servir"); clicK(kr, "riesgo", "Ver las facturas, vencimientos y pedidos que forman el riesgo"); clicK(kV, "venc", "Ver las facturas vencidas");
  k.append(kv, kB, ko, kC, kr, kV);
  box.append(k);
  if (ver){
    const doc = dem ? "Pedidos" : "Facturas";
    const cuerpo = panelK(ver === "fA" ? `${doc} de ${A}${filtrado ? (dem ? " (filtrados)" : " (filtradas)") : ""}` : ver === "fB" ? `${doc} de ${B} (año completo${filtrado ? (dem ? ", filtrados" : ", filtradas") : ""})` : ver === "obj" ? `Objetivo ${A} mes a mes` : ver === "cart" ? "Pedidos pendientes de servir" : ver === "riesgo" ? "Composición del riesgo" : "Facturas vencidas pendientes de cobro", pinta);
    if (ver === "fA") (dem ? detPedidosDem : detFacturas)(cuerpo, LA, "kA", pinta, filtrado);
    else if (ver === "fB") (dem ? detPedidosDem : detFacturas)(cuerpo, LB, "kB", pinta, filtrado);
    else if (ver === "obj") detObjetivo(cuerpo, A, OBJ, LF || [], H0, ed() ? () => dlgObjetivo(r, A, OBJ, LB0, pinta) : null);
    else if (ver === "cart"){ detPedidos(cuerpo, C, cart, "kcart", pinta); cuerpo.append(el("p","hint","En rojo, las entregas solicitadas que ya han pasado. Pulsa un pedido para ver sus líneas.")); }
    else if (ver === "riesgo") detalleRiesgo(cuerpo, { cobrar, RM, C, pend, rem, cart, riesgoSin, riesgo, lim }, pinta);
    else if (ver === "venc"){ cuerpo.append(tablaCobro("Vencidas", V, "kvenc", pinta)); cuerpo.append(el("p","hint","Facturas en estado General o Impago cuyo vencimiento ya ha pasado.")); }
    box.append(cuerpo.parentNode);
  }

  // Evolución mensual (mismo diseño que el desglose mensual comparado de Cierres contables):
  // fila del año elegido arriba y del anterior debajo, desplegables a UEN › Familia › Producto; después la variación en € y en %;
  // debajo, el acumulado desde enero. Solo los meses con datos del año elegido, comparados con los mismos meses del anterior.
  const H = ult ? +ult.slice(5,7) : 12;
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const ctl2 = el("div","ctrl crmc-fctl");
  const seg = (opc, valAct, fn) => { const d = el("div","seg"); for (const [v, t] of opc){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(v === valAct)); b.addEventListener("click", () => fn(v)); d.append(b); } return d; };
  // Demanda (pedidos) o Facturación (facturas): cambia las dos primeras tarjetas y los comparativos
  const sF = seg([["dem","Demanda"],["fac","Facturación"]], GV.fuente, v => { if (v !== GV.fuente){ GV.fuente = v; if (FC.kVer === "fA" || FC.kVer === "fB") FC.kVer = null; pinta(); } });
  sF.classList.add("crmc-fuente"); sF.title = "Demanda: pedidos de venta (fecha del pedido). Facturación: facturas de venta (fecha de la factura).";
  ctl2.append(sF);
  if (!LA.length && !LB.length){ box.append(ctl2, el("div","card empty", dem ? `Este cliente no tiene pedidos en ${A} ni en ${B}.` : `Este cliente no tiene facturas en ${A} ni en ${B}.`)); return; }
  ctl2.append(seg([["eur","Valor (€)"],["uds","Unidades"]], GV.medida, v => { GV.medida = v; pinta(); }));
  const ab = el("button","btn small","Desplegar todo"), pl = el("button","btn small","Agrupar todo"), ex = el("button","btn small","Exportar a Excel"); ab.type = pl.type = ex.type = "button";
  ctl2.append(ab, pl, ex);
  box.append(ctl2, el("h3","cie-h3",`Comparativo en meses (${SRC.toLowerCase()}): ${A} frente a ${B}`));

  const val = x => GV.medida === "uds" ? (+x.cantidad || 0) : (+x.importe || 0);
  const nodo = (n, nivel) => ({ n, nivel, v:Array(13).fill(0), hijos:new Map() });
  const arbol = L => { const raiz = nodo("", 0); for (const x of L){ const m = mesDe(x); if (!(m >= 1 && m <= 12)) continue; const v = val(x); let nd = raiz; nd.v[m] += v;
    for (const kk of [x.uen || "(sin UEN)", x.familia || "(sin familia)", x.producto || "(sin producto)"]){ if (!nd.hijos.has(kk)) nd.hijos.set(kk, nodo(kk, nd.nivel + 1)); nd = nd.hijos.get(kk); nd.v[m] += v; } } return raiz; };
  const TA = arbol(LA), TB = arbol(LB);
  const tot = nd => meses.reduce((s, m) => s + nd.v[m], 0);
  const claves = []; const reg = (nd, pref) => { for (const [kk, h] of nd.hijos){ if (h.hijos.size){ claves.push(pref + "|" + kk); reg(h, pref + "|" + kk); } } };
  reg(TA, "ev|A"); reg(TB, "ev|B");
  ab.addEventListener("click", () => { FC.tog.set("ev|A", true); FC.tog.set("ev|B", true); for (const c of claves) FC.tog.set(c, true); pinta(); });
  pl.addEventListener("click", () => { FC.tog.set("ev|A", false); FC.tog.set("ev|B", false); for (const c of claves) FC.tog.set(c, false); pinta(); });
  ex.addEventListener("click", () => exportarEvolucion(r, A, B, TA, TB, H, dem));

  const fmtV = v => GV.medida === "uds" ? ent(v) : ent(v);
  const celda = (v, fmt, extra) => { let txt = "", c = "n" + (extra || "");
    if (v == null || !isFinite(v)) txt = "";
    else if (fmt === "var"){ txt = (v > 0 ? "+" : "") + pctF(v); if (Math.abs(v) >= 0.0005) c += v > 0 ? " up" : " down"; }
    else if (fmt === "dif"){ txt = Math.abs(v) >= 0.5 ? (v > 0 ? "+" : "") + fmtV(v) : ""; if (Math.abs(v) >= 0.5) c += v > 0 ? " up" : " down"; }
    else txt = fmtV(v);
    return el("td", c, txt); };
  const fila = (tb, lab, vals, total, cls, fmt, nodoLab) => { const tr = el("tr", cls || ""); const td = el("td"); if (nodoLab) td.append(nodoLab); else td.append(document.createTextNode(lab)); tr.append(td);
    for (const m of meses) tr.append(celda(vals[m], fmt)); tr.append(celda(total, fmt, " cie-acu")); tb.append(tr); return tr; };
  const etq = (txt, pad, clave, abierto) => { const sp = el("span"); sp.style.paddingLeft = pad + "px";
    if (clave){ const bt = el("button","pto-tog", abierto ? "▾" : "▸"); bt.type = "button"; bt.title = abierto ? "Agrupar" : "Desplegar"; bt.addEventListener("click", () => { FC.tog.set(clave, !abierto); pinta(); }); sp.append(bt); }
    sp.append(document.createTextNode(txt)); return sp; };
  const ordenar = nd => [...nd.hijos.values()].sort((x, y) => tot(y) - tot(x) || x.n.localeCompare(y.n, "es"));
  // Detalle de un año: UEN (desplegable) › familia (desplegable) › producto
  const detalle = (tb, nd, pref) => { for (const h of ordenar(nd)){ if (!tot(h) && meses.every(m => !h.v[m])) continue;
    const clave = pref + "|" + h.n, ab2 = !!h.hijos.size && FC.tog.get(clave) === true;
    fila(tb, "", h.v, tot(h), h.nivel === 3 ? "cie-lin" : "cie-n2", null, etq(h.n, 22 * h.nivel, h.hijos.size ? clave : null, ab2));
    if (ab2) detalle(tb, h, clave); } };
  const tabla = acum => {
    const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl crmc-cmp"); w.append(t);
    const hr = el("tr"); hr.append(el("th",null, acum ? "Acumulado a fin de" : "Detalle")); for (const m of meses) hr.append(el("th","n", MESES[m - 1])); hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
    const tb = el("tbody"); t.append(tb);
    const serie = nd => { const o = Array(13).fill(null); let s = 0; for (const m of meses){ s += nd.v[m]; o[m] = acum ? s : nd.v[m]; } return o; };
    const a = serie(TA), b = serie(TB), aT = tot(TA), bT = tot(TB);
    if (acum){ fila(tb, `Acumulado ${A}`, a, aT, "wk"); fila(tb, `Acumulado ${B}`, b, bT, "wk"); }
    else for (const [anio, T, clave, def] of [[A, TA, "ev|A", true], [B, TB, "ev|B", false]]){
      const ab2 = FC.tog.has(clave) ? FC.tog.get(clave) : def;
      fila(tb, "", serie(T), tot(T), "wk", null, etq(String(anio), 0, clave, ab2));
      if (ab2) detalle(tb, T, clave);
    }
    fila(tb, "Variación (" + (GV.medida === "uds" ? "uds" : "€") + ")", a.map((v, i) => v == null ? null : v - b[i]), aT - bT, null, "dif");
    fila(tb, "Variación (%)", a.map((v, i) => v == null ? null : varF(v, b[i])), varF(aT, bT), null, "var");
    return w;
  };
  box.append(tabla(false), el("h3","cie-h3", `Comparativo acumulado (${SRC.toLowerCase()}): ${A} frente a ${B} (desde enero)`), tabla(true));
  // Comparativo con objetivo: mismo formato que el comparativo en meses (real arriba, objetivo debajo, variación en € y en %)
  if (hayObj){
    box.append(el("h3","cie-h3", `Comparativo con objetivo: ${A}`));
    if (dem) box.append(el("p","hint","El objetivo es de facturación: elige «Facturación» para compararlo mes a mes."));
    else if (GV.medida === "uds") box.append(el("p","hint","El objetivo está en euros: elige «Valor (€)» para compararlo."));
    else if (filtrado) box.append(el("p","hint","El objetivo es del total del cliente: quita los filtros de UEN, familia y producto para compararlo."));
    else {
      const w = el("div","tblwrap cie-wrap"), t = el("table","tbl fija cie-tbl crmc-cmp"); w.append(t);
      const hr = el("tr"); hr.append(el("th",null,"Detalle")); for (const m of meses) hr.append(el("th","n", MESES[m - 1])); hr.append(el("th","n cie-acu","Total")); t.createTHead().append(hr);
      const tb = el("tbody"); t.append(tb);
      const real = Array(13).fill(null), obj = Array(13).fill(null); for (const m of meses){ real[m] = TA.v[m]; obj[m] = OBJ.has(m) ? OBJ.get(m) : null; }
      const rT = meses.reduce((s, m) => s + real[m], 0), oT = meses.reduce((s, m) => s + (obj[m] || 0), 0);
      fila(tb, `Real ${A}`, real, rT, "wk"); fila(tb, `Objetivo ${A}`, obj, oT, "wk");
      fila(tb, "Variación (€)", real.map((v, i) => v == null || obj[i] == null ? null : v - obj[i]), rT - oT, null, "dif");
      fila(tb, "Variación (%)", real.map((v, i) => v == null || obj[i] == null ? null : varF(v, obj[i])), varF(rT, oT), null, "var");
      box.append(w);
      if (H < 12) box.append(el("p","hint", `Objetivo del año completo: ${ent(objAnio)} €; quedan ${ent(objAnio - rT)} € para cumplirlo.`));
    }
  }
  box.append(el("p","hint",(dem ? `Demanda: pedidos de venta de AX por fecha del pedido (los que se cargan en el Análisis de la demanda), ${GV.medida === "uds" ? "en unidades pedidas" : "en euros (importe de línea)"}. La tarjeta del objetivo se compara siempre con la facturación. `
      : `Facturación: facturas de venta de AX por fecha de la factura (las que se cargan por año en Rappels de clientes), ${GV.medida === "uds" ? "en unidades" : "en euros netos sin DPP ni IVA"}; los abonos restan. `) + `El objetivo, en euros netos de facturación, lo define cada cliente quien tenga permiso para editar el CRM. ` +
    `Meses de ${A} con datos (hasta el ${ult ? fec(ult) : "—"}) comparados con los mismos meses de ${B}; «Total» es la suma de esos meses. Pulsa ▸ en un año para ver sus UEN, familias y productos. ` +
    `Total riesgo sin pedidos = pendiente de cobro (General e Impago) + remesado sin vencer; con pedidos, además la cartera pendiente de servir. Pulsa cualquier tarjeta para ver lo que la compone.`));
}
// ---- Detalles de las tarjetas de Análisis de consumos (se abren al pulsar cada tarjeta) ----
// Marco común: tarjeta con título y «Cerrar»; devuelve el contenedor donde va el detalle
function panelK(titulo, pinta){
  const box = el("div","card crmc-riesgo");
  const h = el("div","crmc-h3bar"); h.append(el("h3",null,titulo));
  const cerrar = el("button","btn small","Cerrar"); cerrar.type = "button"; cerrar.addEventListener("click", () => { FC.kVer = null; pinta(); }); h.append(cerrar);
  const cuerpo = el("div"); box.append(h, cuerpo); return cuerpo;
}
// Facturas del año (líneas de facturas de venta) agrupadas por factura, plegables
function detFacturas(box, L, pref, pinta, filtrado){
  const porF = new Map();
  for (const x of L){ const kk = x.factura || "(sin número)"; if (!porF.has(kk)) porF.set(kk, { f:kk, fecha:x.fecha, tipo:x.tipo_doc, lineas:[], imp:0, uds:0 });
    const f = porF.get(kk); f.lineas.push(x); f.imp += +x.importe || 0; f.uds += +x.cantidad || 0; }
  const FS = [...porF.values()].sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")) || b.f.localeCompare(a.f, "es", { numeric:true }));
  const tot = FS.reduce((s, f) => s + f.imp, 0), nAb = FS.filter(f => f.imp < 0).length;
  const res = el("p","crmc-rres"); res.append(el("b",null,`${fmtN(FS.length)} facturas · ${imp2(tot)} €`), nAb ? ` (incluye ${nAb} abonos, que restan)` : "", filtrado ? ". Solo las líneas de la UEN, familia o producto filtrados." : ".");
  box.append(res);
  if (!FS.length){ box.append(el("p","hint","Sin facturas.")); return; }
  const t = el("table","tbl crmc-ftbl"); const hr = el("tr");
  for (const [x, c] of [["Factura / artículo","l"],["Fecha / descripción","l"],["UEN · familia · producto","l"],["Líneas / unidades","n"],["Importe neto","n"]]) hr.append(el("th", c, x));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody"); t.append(tb);
  for (const f of FS){ const c0 = el("td","l"); c0.append(el("b",null,f.f));
    const open = filaGrupo(tb, pref + "|" + f.f, false, [c0, [fec(String(f.fecha || "").slice(0,10))], [""], [String(f.lineas.length), "n"], [imp2(f.imp), "n b"]], pinta);
    if (!open) continue;
    for (const x of f.lineas){ const tr = el("tr","crmc-flin" + (+x.importe < 0 ? " abono" : "")); const ds = el("td","l", x.descripcion || x.articulo_nombre || "");
      const var_ = [x.config_id, x.talla_id].filter(Boolean).join(" · "); if (var_){ ds.append(" "); ds.append(el("small",null,var_)); }
      tr.append(el("td","l", x.articulo_id || ""), ds, el("td","l", [x.uen, x.familia, x.producto].filter(Boolean).join(" · ")), el("td","n", cant(x.cantidad)), el("td","n", imp2(+x.importe))); tb.append(tr); } }
  const tf = el("tfoot"), fr = el("tr"); const c0 = el("td","l"); c0.colSpan = 4; c0.append(el("b",null,`Total ${fmtN(FS.length)} facturas`)); fr.append(c0, el("td","n", imp2(tot))); tf.append(fr); t.append(tf);
  const w = el("div","tblwrap crmc-fwrap"); w.append(t); box.append(w);
  box.append(el("p","hint","Importes netos sin DPP ni IVA. Pulsa una factura para ver sus líneas."));
}
// Pedidos del año (demanda: líneas de pedidos de venta) agrupados por pedido, plegables
function detPedidosDem(box, L, pref, pinta, filtrado){
  const porP = new Map();
  for (const x of L){ const kk = x.pedido || "(sin pedido)"; if (!porP.has(kk)) porP.set(kk, { p:kk, fecha:x.fecha, cli:x.pedido_cliente, lineas:[], imp:0, uds:0 });
    const q = porP.get(kk); q.lineas.push(x); q.imp += +x.importe || 0; q.uds += +x.cantidad || 0; if (x.fecha < q.fecha) q.fecha = x.fecha; }
  const PS = [...porP.values()].sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")) || b.p.localeCompare(a.p, "es", { numeric:true }));
  const tot = PS.reduce((s, q) => s + q.imp, 0);
  const res = el("p","crmc-rres"); res.append(el("b",null,`${fmtN(PS.length)} pedidos · ${imp2(tot)} €`), filtrado ? ". Solo las líneas de la UEN, familia o producto filtrados." : ".");
  box.append(res);
  if (!PS.length){ box.append(el("p","hint","Sin pedidos.")); return; }
  const t = el("table","tbl crmc-ftbl"); const hr = el("tr");
  for (const [x, c] of [["Pedido / artículo","l"],["Fecha / descripción","l"],["Su pedido · UEN · familia · producto","l"],["Líneas / unidades","n"],["Importe","n"]]) hr.append(el("th", c, x));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody"); t.append(tb);
  for (const q of PS){ const c0 = el("td","l"); c0.append(el("b",null,q.p));
    const open = filaGrupo(tb, pref + "|" + q.p, false, [c0, [fec(String(q.fecha || "").slice(0,10))], [q.cli || ""], [String(q.lineas.length), "n"], [imp2(q.imp), "n b"]], pinta);
    if (!open) continue;
    for (const x of q.lineas){ const tr = el("tr","crmc-flin" + (+x.importe < 0 ? " abono" : "")); const ds = el("td","l", x.descripcion || x.articulo_nombre || "");
      const var_ = [x.config_id, x.talla_id].filter(Boolean).join(" · "); if (var_){ ds.append(" "); ds.append(el("small",null,var_)); }
      tr.append(el("td","l", x.articulo_id || ""), ds, el("td","l", [x.uen, x.familia, x.producto].filter(Boolean).join(" · ")), el("td","n", cant(x.cantidad)), el("td","n", imp2(+x.importe))); tb.append(tr); } }
  const tf = el("tfoot"), fr = el("tr"); const c0 = el("td","l"); c0.colSpan = 4; c0.append(el("b",null,`Total ${fmtN(PS.length)} pedidos`)); fr.append(c0, el("td","n", imp2(tot))); tf.append(fr); t.append(tf);
  const w = el("div","tblwrap crmc-fwrap"); w.append(t); box.append(w);
  box.append(el("p","hint","Pedidos de venta por fecha del pedido, con el importe de línea en euros. Pulsa un pedido para ver sus líneas."));
}
// Objetivo frente a lo real, mes a mes y acumulado
function detObjetivo(box, A, OBJ, LA0, H0, cambiar){
  const real = Array(13).fill(0); for (const x of LA0){ const m = mesDe(x); if (m >= 1 && m <= 12) real[m] += +x.importe || 0; }
  const t = el("table","tbl crmc-ftbl crmc-objtbl"); const hr = el("tr");
  for (const [x, c] of [["Mes","l"],["Objetivo","n"],["Real","n"],["Diferencia","n"],["Cumplimiento","n"],["Objetivo acumulado","n"],["Real acumulado","n"],["Cumplimiento acumulado","n"]]) hr.append(el("th", c, x));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody"); t.append(tb);
  let oA = 0, rA = 0;
  const cl = v => v == null ? "n" : "n " + (v >= 0 ? "up" : "down");
  for (let m = 1; m <= 12; m++){ const o = OBJ.has(m) ? OBJ.get(m) : null, hay = m <= H0, rr = hay ? real[m] : null;
    if (o != null) oA += o; if (hay) rA += rr;
    const dif = hay && o != null ? rr - o : null, c = hay && o ? rr / o : null, cA = hay && oA ? rA / oA : null;
    const tr = el("tr","crmc-flin");
    tr.append(el("td","l", MESES_L[m - 1][0].toUpperCase() + MESES_L[m - 1].slice(1)), el("td","n", o == null ? "" : imp2(o)), el("td","n", hay ? imp2(rr) : ""), el("td", cl(dif), dif == null ? "" : (dif > 0 ? "+" : "") + imp2(dif)),
      el("td", cl(c == null ? null : c - 1), c == null ? "" : pctF(c)), el("td","n", imp2(oA)), el("td","n", hay ? imp2(rA) : ""), el("td", cl(cA == null ? null : cA - 1), cA == null ? "" : pctF(cA)));
    tb.append(tr); }
  const oT = [...OBJ.values()].reduce((s, v) => s + v, 0);
  const tf = el("tfoot"), fr = el("tr"); fr.append(el("td","l b","Año"), el("td","n", imp2(oT)), el("td","n", imp2(rA)), el("td", cl(rA - oT), (rA - oT > 0 ? "+" : "") + imp2(rA - oT)), el("td","n", oT ? pctF(rA / oT) : ""), el("td"), el("td"), el("td")); tf.append(fr); t.append(tf);
  const w = el("div","tblwrap crmc-fwrap"); w.append(t); box.append(w);
  if (cambiar){ const b = el("button","btn small","Cambiar objetivo"); b.type = "button"; b.addEventListener("click", cambiar); box.append(b); }
  box.append(el("p","hint",`Real: facturación total del cliente en ${A} (euros netos, sin filtros), hasta ${MESES_L[H0 - 1]}. Verde si llega al objetivo, rojo si no.`));
}
// Facturas de cobro (tesoreria.facturas_clientes) en una tabla con su grupo plegable
function tablaCobro(titulo, xs, clave, pinta, nota){
  const esVenc = x => vencida(x) && +x.importe > 0, dias = x => vencida(x) ? diasDesde(x.vencimiento) : null;
  const ordV = a => [...a].sort((p, q) => String(p.vencimiento || "").localeCompare(String(q.vencimiento || "")) || String(p.factura || "").localeCompare(String(q.factura || ""), "es", { numeric:true }));
  const t = el("table","tbl crmc-ftbl crmc-cobro"); const hr = el("tr");
  for (const x of ["Factura","Estado","Fecha factura","Vencimiento","Días vencida","Forma de pago","Remesa / banco","Importe"]) hr.append(el("th","l",x));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody"); t.append(tb);
  const nv = xs.filter(esVenc).length; const c0 = el("td","l"); c0.append(el("b",null,titulo), el("small",null,` · ${xs.length} doc.${nv ? ` · ${nv} vencidas` : ""}${nota ? " · " + nota : ""}`));
  const open = filaGrupo(tb, clave, true, [c0, [""], [""], [""], [""], [""], [""], [imp2(sumaImp(xs)), "l b"]], pinta);
  if (open){ if (!xs.length){ const tr = el("tr","crmc-flin"); const td = el("td","l hint","Ninguno"); td.colSpan = 8; tr.append(td); tb.append(tr); }
    for (const x of ordV(xs)){ const d = dias(x), tr = el("tr","crmc-flin" + (+x.importe < 0 ? " abono" : "") + (esVenc(x) ? " venc" : ""));
      tr.title = [x.asiento && "Asiento " + x.asiento, x.texto, x.estado_efecto, esVenc(x) && `Vencida hace ${d} días`].filter(Boolean).join(" · ");
      tr.append(el("td","l", x.factura || x.asiento || "—"), el("td","l", estCobro(x)), el("td","l", fec(x.fecha_factura)), el("td","l", fec(x.vencimiento)), el("td","l", d == null ? "" : String(d)),
        el("td","l", x.modo_pago || ""), el("td","l", [x.remesa, x.banco].filter(Boolean).join(" · ")), el("td","l", imp2(+x.importe)));
      tb.append(tr); } }
  const w = el("div","tblwrap crmc-fwrap crmc-cobrow"); w.append(t); return w;
}
// Pedidos pendientes de servir (cartera), plegables por pedido
function detPedidos(box, C, cart, pref, pinta){
  const porP = new Map();
  for (const x of C){ const kk = x.pedido || "(sin pedido)"; if (!porP.has(kk)) porP.set(kk, { pedido:kk, fecha:x.fecha_pedido, cli:x.pedido_cliente, entrega:null, lineas:[], imp:0 });
    const p = porP.get(kk); p.lineas.push(x); p.imp += +x.importe_pendiente || 0;
    if (x.fecha_entrega_solicitada && (!p.entrega || x.fecha_entrega_solicitada < p.entrega)) p.entrega = x.fecha_entrega_solicitada; }
  const PE = [...porP.values()].sort((a, b) => String(a.fecha || "").localeCompare(String(b.fecha || "")));
  if (!PE.length){ box.append(el("p","hint","Sin pedidos pendientes de servir.")); return; }
  const t = el("table","tbl crmc-ftbl"); const hr = el("tr");
  for (const [x, c] of [["Pedido / artículo","l"],["Fecha pedido / descripción","l"],["Su pedido / almacén","l"],["Entrega solicitada","l"],["Líneas / pendiente","n"],["Importe pendiente","n"]]) hr.append(el("th", c, x));
  const hd = el("thead"); hd.append(hr); t.append(hd); const tb = el("tbody"); t.append(tb);
  for (const p of PE){ const late = p.entrega && p.entrega < hoyK; const c0 = el("td","l"); c0.append(el("b",null,p.pedido));
    const open = filaGrupo(tb, pref + "|" + p.pedido, false, [c0, [fec(String(p.fecha || "").slice(0,10))], [p.cli || ""], [fec(p.entrega), "l" + (late ? " late" : "")], [String(p.lineas.length), "n"], [imp2(p.imp), "n b"]], pinta);
    if (!open) continue;
    for (const x of p.lineas){ const tr = el("tr","crmc-flin"); const ent2 = x.fecha_entrega_solicitada;
      tr.append(el("td","l", x.articulo_id || ""), el("td","l", x.descripcion || x.articulo_nombre || ""), el("td","l", x.almacen || ""), el("td","l" + (ent2 && ent2 < hoyK ? " late" : ""), fec(ent2)),
        el("td","n", cant(x.pendiente)), el("td","n", imp2(+x.importe_pendiente))); tb.append(tr); } }
  const tf = el("tfoot"), fr = el("tr"); const c0 = el("td","l"); c0.colSpan = 5; c0.append(el("b",null,`Total ${PE.length} pedidos`)); fr.append(c0, el("td","n", imp2(cart))); tf.append(fr); t.append(tf);
  const w = el("div","tblwrap crmc-fwrap"); w.append(t); box.append(w);
}
// Total riesgo: facturas pendientes y vencimientos, remesado sin vencer y pedidos pendientes de servir
function detalleRiesgo(box, D, pinta){
  const { cobrar, RM, C, pend, rem, cart, riesgoSin, riesgo, lim } = D;
  const res = el("p","crmc-rres");
  res.append(el("b",null,`Sin pedidos: ${imp2(riesgoSin)} €`), ` = pendiente de cobro ${imp2(pend)} € + remesado sin vencer ${imp2(rem)} €. `,
    el("b",null,`Con pedidos: ${imp2(riesgo)} €`), ` = sin pedidos + cartera pendiente de servir ${imp2(cart)} €.` + (lim > 1 ? ` Límite de crédito: ${fmtE(lim)}.` : ""));
  box.append(res,
    el("h4",null,"1. Facturas y vencimientos pendientes de cobro"), tablaCobro("Pendiente de cobro (General e Impago)", cobrar, "riesgo|cobro", pinta),
    el("h4",null,"2. Efectos remesados que aún no han vencido"), tablaCobro("Remesado sin vencer", RM, "riesgo|rem", pinta, "siguen siendo riesgo hasta su vencimiento"),
    el("h4",null,"3. Pedidos pendientes de servir"));
  detPedidos(box, C, cart, "riesgo|ped", pinta);
  box.append(el("p","hint","En rojo, las facturas vencidas y las entregas solicitadas que ya han pasado. Pulsa un grupo o un pedido para desplegarlo o plegarlo."));
}
function exportarEvolucion(r, A, B, TA, TB, H, dem){
  const meses = Array.from({ length:H }, (_, i) => i + 1);
  const filas = [["Año","Nivel","UEN","Familia","Producto", ...meses.map(m => MESES[m - 1]), "Total"]];
  const fila = (anio, niv, ruta, nd) => filas.push([anio, niv, ruta[0] || "", ruta[1] || "", ruta[2] || "", ...meses.map(m => Math.round(nd.v[m] * 100) / 100), Math.round(meses.reduce((s, m) => s + nd.v[m], 0) * 100) / 100]);
  for (const [anio, T] of [[A, TA], [B, TB]]){ fila(anio, "Total cliente", [], T);
    const rec = (nd, ruta) => { for (const h of nd.hijos.values()){ const rr = [...ruta, h.n]; fila(anio, ["","UEN","Familia","Producto"][h.nivel], rr, h); rec(h, rr); } }; rec(T, []); }
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, sheet(filas, [6,12,18,22,22,...meses.map(() => 11),13]), (dem ? "Demanda " : "Facturación ") + (GV.medida === "uds" ? "uds" : "€"));
  saveXlsx(wb, `Evolucion_${dem ? "demanda" : "facturacion"}_${r.cliente_cod}_${A}_${B}_${GV.medida}_${stamp()}.xlsx`);
}

// ---- Pendiente de cobro (Cobros de clientes: tesoreria.facturas_clientes y gestion_cobro) ----
const ORDEN_EST = ["Impago","General","Cartera","Remesa","Dotación"];
async function cobroCliente(r, box){
  const pinta = () => { box.textContent = ""; cobroCliente(r, box); };
  let P, G, carga;
  try{
    box.append(el("p","hint","Cargando…"));
    [P, G, carga] = await Promise.all([
      leerCobro(r.cliente_cod),
      datosDe(r.cliente_cod, "gestion", async () => { const g = await sb.schema("tesoreria").from("gestion_cobro").select("*").eq("cliente_cod", r.cliente_cod).order("fecha",{ ascending:false }).order("id",{ ascending:false }).limit(20); if (g.error) throw g.error; return g.data; }),
      datosDe(r.cliente_cod, "carga_cobro", () => ultimaCarga("tesoreria_clientes")),
    ]);
    box.textContent = "";
  } catch(e){ return errorPestana(box, e); }
  const venc = vencida, est = estCobro, cuenta = sumaImp;
  const { cobrar, V, V90, RM, maxD } = resumenCobro(P);
  // KPIs: «Vencido» y «Vencido > 90 días» muestran directamente esas facturas; «Pendiente de cobro», todas
  const solo = FC.cobroSolo || null, ord = FC.cobroOrden || (FC.cobroOrden = { k:"vencimiento", dir:1 });
  const verSolo = v => () => { FC.cobroSolo = FC.cobroSolo === v ? null : v; pinta(); };
  const clic = (d, fn, activo) => { d.classList.add("kclick"); if (activo) d.classList.add("kact"); d.title = activo ? "Volver a ver todas las facturas" : "Ver la relación de estas facturas"; d.addEventListener("click", fn); return d; };
  const k = el("div","kpis crmc-fkpi");
  k.append(clic(kpiF("Pendiente de cobro", imp2(cuenta(cobrar)) + " €", "estados General e Impago (con abonos)"), () => { FC.cobroSolo = null; pinta(); }, false),
    clic(kpiF("Vencido", imp2(cuenta(V)) + " €", V.length ? `${V.length} facturas · la más antigua, ${maxD} días` : "nada vencido", cuenta(V) > 0.5 ? "bad" : ""), verSolo("venc"), solo === "venc"),
    clic(kpiF("Vencido > 90 días", imp2(cuenta(V90)) + " €", `${V90.length} facturas`, V90.length ? "bad" : ""), verSolo("v90"), solo === "v90"),
    kpiF("Remesado sin vencer", imp2(cuenta(RM)) + " €", RM.length ? `${RM.length} efectos: riesgo hasta su vencimiento` : "ninguno"));
  if (+r.limite_credito > 1) k.append(kpiF("Límite de crédito (AX)", fmtE(+r.limite_credito), `uso: ${Math.round((cuenta(cobrar) + cuenta(RM)) / +r.limite_credito * 100)} % (pendiente + remesado)`));
  box.append(k);
  if (!P.length) box.append(el("div","card empty","Este cliente no tiene facturas pendientes de cobro."));
  else {
    const esVenc = x => venc(x) && +x.importe > 0, dias = x => venc(x) ? diasDesde(x.vencimiento) : null;
    const CLAVE = { factura:x => x.factura || x.asiento || "", estado:est, fecha_factura:x => x.fecha_factura || "", vencimiento:x => x.vencimiento || "", dias:x => dias(x) ?? -1, modo_pago:x => x.modo_pago || "", remesa:x => [x.remesa, x.banco].filter(Boolean).join(" "), importe:x => +x.importe || 0 };
    const ordena = xs => [...xs].sort((a, b) => { const va = CLAVE[ord.k](a), vb = CLAVE[ord.k](b); return (typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "es", { numeric:true })) * ord.dir; });
    const plano = !!solo, lista = solo === "venc" ? V : solo === "v90" ? V90 : P;
    if (plano){ const av = el("p","crmc-aviso"); av.append(`Mostrando solo las facturas vencidas${solo === "v90" ? " hace más de 90 días" : ""}: ${lista.length} · ${imp2(cuenta(lista))} €. `);
      const b = el("button","btn small","Ver todas"); b.type = "button"; b.addEventListener("click", () => { FC.cobroSolo = null; pinta(); }); av.append(b); box.append(av); }
    const w = el("div","tblwrap crmc-fwrap crmc-cobrow"); const t = el("table","tbl crmc-ftbl crmc-cobro"); const th = el("thead"), hr = el("tr");
    const COLS = plano ? [["factura","Factura"],["estado","Estado"],["fecha_factura","Fecha factura"],["vencimiento","Vencimiento"],["dias","Días vencida"],["modo_pago","Forma de pago"],["remesa","Remesa / banco"],["importe","Importe"]]
                       : [["factura","Estado / factura"],["fecha_factura","Fecha factura"],["vencimiento","Vencimiento"],["dias","Días vencida"],["modo_pago","Forma de pago"],["remesa","Remesa / banco"],["importe","Importe"]];
    for (const [kk, h] of COLS){ const c = el("th","l crmc-ord" + (ord.k === kk ? " act" : ""), h + (ord.k === kk ? (ord.dir > 0 ? " ▲" : " ▼") : "")); c.title = "Ordenar por " + h.toLowerCase();
      c.addEventListener("click", () => { if (ord.k === kk) ord.dir = -ord.dir; else { ord.k = kk; ord.dir = ["dias","importe"].includes(kk) ? -1 : 1; } pinta(); }); hr.append(c); }
    th.append(hr); t.append(th); const tb = el("tbody");
    const linea = x => { const d = dias(x), tr = el("tr","crmc-flin" + (+x.importe < 0 ? " abono" : "") + (esVenc(x) ? " venc" : ""));
      tr.title = [x.asiento && "Asiento " + x.asiento, x.texto, x.estado_efecto, esVenc(x) && `Vencida hace ${d} días`].filter(Boolean).join(" · ");
      tr.append(el("td","l", x.factura || x.asiento || "—")); if (plano) tr.append(el("td","l", est(x)));
      tr.append(el("td","l", fec(x.fecha_factura)), el("td","l", fec(x.vencimiento)), el("td","l", d == null ? "" : String(d)), el("td","l", x.modo_pago || ""), el("td","l", [x.remesa, x.banco].filter(Boolean).join(" · ")), el("td","l", imp2(+x.importe)));
      tb.append(tr); };
    if (plano) ordena(lista).forEach(linea);
    else {
      const grupos = [...new Set(P.map(est))].sort((a, b) => (ORDEN_EST.indexOf(a) + 1 || 99) - (ORDEN_EST.indexOf(b) + 1 || 99));
      for (const g of grupos){
        const xs = P.filter(x => est(x) === g), nv = xs.filter(esVenc).length;
        const c0 = el("td","l"); c0.append(el("b",null,g), el("small",null,` · ${xs.length} doc.${nv ? ` · ${nv} vencidas` : ""}`));
        const open = filaGrupo(tb, "cobro|" + g, ["General","Impago"].includes(g), [c0, [""], [""], [""], [""], [""], [imp2(cuenta(xs)), "l b"]], pinta);
        if (open) ordena(xs).forEach(linea);
      }
    }
    t.append(tb); const tf = el("tfoot"), fr = el("tr"); const c0 = el("td","l"); c0.colSpan = COLS.length - 1; c0.append(el("b",null, plano ? `Total ${lista.length} facturas vencidas` : "Total pendiente (todos los estados)")); fr.append(c0, el("td","l", imp2(cuenta(lista)))); tf.append(fr); t.append(tf);
    w.append(t); box.append(w);
  }
  // Gestión del cobro (se registra en Finanzas › Cobros de clientes)
  box.append(el("h3",null,"Gestión del cobro"));
  if (!G.length) box.append(el("p","hint","Sin acciones de cobro registradas."));
  else {
    const t = el("table","tbl crmc-ftbl"); const h = el("tr"); for (const x of ["Fecha","Acción","Nota","Promesa","Próxima acción","Quién"]) h.append(el("th","l",x)); const hd = el("thead"); hd.append(h); t.append(hd);
    const b = el("tbody");
    for (const a of G){ const tr = el("tr","crmc-flin"); const prox = a.proxima_fecha ? `${a.proxima_accion || "Seguimiento"} · ${fec(a.proxima_fecha)}${a.hecha ? " (hecha)" : ""}` : "";
      const pr = el("td","l" + (a.proxima_fecha && !a.hecha && a.proxima_fecha <= hoyK ? " late" : ""), prox);
      tr.append(el("td","l", fec(a.fecha)), el("td","l", a.tipo || ""), el("td","l", a.nota || ""), el("td","l", a.promesa_importe ? `${imp2(+a.promesa_importe)} € · ${fec(a.promesa_fecha)}` : ""), pr, el("td","l", a.usuario || "")); b.append(tr); }
    t.append(b); box.append(t);
  }
  box.append(el("p","hint",`Datos de Finanzas › Cobros de clientes (fichero de AX del ${fechaCarga(carga)}). Las acciones de cobro se registran allí. En rojo, las facturas vencidas. Pulsa un estado para ver o agrupar sus documentos, el título de una columna para ordenar y «Vencido» para ver solo las vencidas.`));
}

// ---- Cartera: pedidos pendientes de servir (Análisis de la demanda: ax.cartera_pendiente) ----
async function carteraCliente(r, box){
  const pinta = () => { box.textContent = ""; carteraCliente(r, box); };
  let C, carga;
  try{
    box.append(el("p","hint","Cargando…"));
    [C, carga] = await Promise.all([
      leerCartera(r.cliente_cod),
      datosDe(r.cliente_cod, "carga_cartera", () => ultimaCarga("cartera")),
    ]);
    box.textContent = "";
  } catch(e){ return errorPestana(box, e); }
  const porP = new Map();
  for (const x of C){ const k = x.pedido || "(sin pedido)"; if (!porP.has(k)) porP.set(k, { pedido:k, fecha:x.fecha_pedido, cli:x.pedido_cliente, entrega:x.fecha_entrega_solicitada, lineas:[], imp:0, uds:0 });
    const p = porP.get(k); p.lineas.push(x); p.imp += +x.importe_pendiente || 0; p.uds += +x.pendiente || 0;
    if (x.fecha_entrega_solicitada && (!p.entrega || x.fecha_entrega_solicitada < p.entrega)) p.entrega = x.fecha_entrega_solicitada; }
  const PE = [...porP.values()].sort((a, b) => (a.fecha || "") < (b.fecha || "") ? -1 : 1);
  const tot = PE.reduce((s, p) => s + p.imp, 0), atr = PE.filter(p => p.entrega && p.entrega < hoyK), impAtr = atr.reduce((s, p) => s + p.imp, 0);
  const masViejo = PE.length ? diasDesde(PE[0].fecha) : null;
  const k = el("div","kpis crmc-fkpi");
  k.append(kpiF("Cartera pendiente de servir", imp2(tot) + " €", `${PE.length} pedidos · ${C.length} líneas`),
    kpiF("Unidades pendientes", cant(PE.reduce((s, p) => s + p.uds, 0))),
    kpiF("Con la entrega solicitada ya pasada", imp2(impAtr) + " €", `${atr.length} pedidos`, atr.length ? "bad" : ""),
    kpiF("Pedido más antiguo", PE.length ? fec((PE[0].fecha || "").slice(0,10)) : "—", masViejo != null ? `hace ${masViejo} días` : ""));
  box.append(k);
  if (!PE.length){ box.append(el("div","card empty","Este cliente no tiene pedidos pendientes de servir.")); }
  else {
    const w = el("div","tblwrap crmc-fwrap"); const t = el("table","tbl crmc-ftbl"); const th = el("thead"), hr = el("tr");
    for (const [h, c] of [["Pedido / artículo","l"],["Fecha pedido / descripción","l"],["Su pedido / almacén","l"],["Entrega solicitada","l"],["Líneas / pendiente","n"],["Precio","n"],["Dto.","n"],["Importe pendiente","n"]]) hr.append(el("th", c, h));
    th.append(hr); t.append(th); const tb = el("tbody");
    for (const p of PE){
      const late = p.entrega && p.entrega < hoyK;
      const c0 = el("td","l"); c0.append(el("b",null,p.pedido));
      const ce = el("td","l" + (late ? " late" : ""), fec(p.entrega)); if (late) ce.title = `Entrega solicitada hace ${diasDesde(p.entrega)} días`;
      const open = filaGrupo(tb, "cart|" + p.pedido, false, [c0, [fec((p.fecha || "").slice(0,10))], [p.cli || ""], ce, [String(p.lineas.length), "n"], [""], [""], [imp2(p.imp), "n b"]], pinta);
      if (!open) continue;
      for (const x of p.lineas){
        const tr = el("tr","crmc-flin"); const ds = el("td","l", x.descripcion || x.articulo_nombre || ""); const var_ = [x.config_id, x.talla_id].filter(Boolean).join(" · "); if (var_){ ds.append(" "); ds.append(el("small",null,var_)); }
        const ent = x.fecha_entrega_solicitada; const ce2 = el("td","l" + (ent && ent < hoyK ? " late" : ""), fec(ent));
        tr.append(el("td","l", x.articulo_id || ""), ds, el("td","l", x.almacen || ""), ce2, el("td","n", cant(x.pendiente) + (x.cantidad != null && +x.cantidad !== +x.pendiente ? ` de ${cant(x.cantidad)}` : "")),
          el("td","n", imp2(+x.precio)), el("td","n", pct(x.dto_pct)), el("td","n", imp2(+x.importe_pendiente)));
        tb.append(tr);
      }
    }
    t.append(tb); const tf = el("tfoot"), fr = el("tr"); const c0 = el("td","l"); c0.colSpan = 7; c0.append(el("b",null,`Total ${PE.length} pedidos`)); fr.append(c0, el("td","n", imp2(tot))); tf.append(fr); t.append(tf);
    w.append(t); box.append(w);
  }
  box.append(el("p","hint",`Pedidos pendientes de servir de la hoja «cartera pendiente» del fichero de pedidos (Comercial › Análisis de la demanda; carga del ${fechaCarga(carga)}). En rojo, las entregas solicitadas que ya han pasado. Pulsa un pedido para ver sus líneas.`));
}

// ---- Acuerdos: PDF del cliente y de su grupo (comercial.crm_documentos, los mismos de Plantillas comerciales) ----
async function acuerdosCliente(r, box){
  const pinta = () => { box.textContent = ""; acuerdosCliente(r, box); };
  const recargarAcu = () => { FC.datos.delete("acuerdos"); if (box.isConnected) pinta(); };
  let D;
  try{
    box.append(el("p","hint","Cargando…"));
    D = await datosDe(r.cliente_cod, "acuerdos", async () => {
      let q = sb.schema("comercial").from("crm_documentos").select("*");
      q = q.or(`and(ambito.eq.cliente,cliente_cod.eq."${r.cliente_cod}"),ambito.eq.general` + (r.grupo ? `,and(ambito.eq.grupo,grupo.eq."${r.grupo}")` : ""));
      const res = await q.order("creado_en",{ ascending:false }); if (res.error) throw res.error; return res.data; });
    box.textContent = "";
  } catch(e){ return errorPestana(box, e); }
  if (ed() && !esAgente()){
    const bar = el("div","crmc-fctl crm-bar");
    const b1 = el("button","btn small primary","＋ Acuerdo del cliente"); b1.type = "button"; b1.title = "Subir un PDF firmado con este cliente";
    b1.addEventListener("click", () => subirAcuerdo({ ambito:"cliente", cod:r.cliente_cod, nombre:r.nombre }, recargarAcu)); bar.append(b1);
    if (r.grupo){ const b2 = el("button","btn small","＋ Acuerdo del grupo " + r.grupo); b2.type = "button"; b2.title = "Subir un PDF firmado con el grupo: aplica a todos sus clientes";
      b2.addEventListener("click", () => subirAcuerdo({ ambito:"grupo", grupo:r.grupo }, recargarAcu)); bar.append(b2); }
    box.append(bar);
  }
  if (!D.length){ box.append(el("div","card empty", "No hay acuerdos de este cliente" + (r.grupo ? " ni de su grupo " + r.grupo : "") + " ni documentos para todos los clientes.")); }
  else {
    const t = el("table","tbl crmc-ftbl"); const h = el("tr"); for (const [x, c] of [["Firmado con","l"],["Documento","l"],["Tipo","l"],["Firma","l"],["Vigencia","l"],["Estado","l"],["",""]]) h.append(el("th", c, x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const d of D){
      const e = estadoDoc(d), tr = el("tr","crmc-flin");
      const tit = el("td","l"); const lk = el("button","lnk", d.titulo); lk.type = "button"; lk.title = d.enlace ? "Abrir el enlace" : "Abrir el PDF"; lk.addEventListener("click", () => abrirAcuerdo(d)); tit.append(lk); if (d.enlace) tit.append(" ", el("span","tag neutral","enlace")); if (d.notas){ tit.append(el("br")); tit.append(el("small",null,d.notas)); }
      const te = el("td","l"); te.append(el("span","tag " + claseEstado(e), e));
      const acc = el("td","r crm-acc"); acc.append(...botonesDoc(d));
      const quien = el("td","l"); if (d.ambito === "grupo"){ quien.append(el("span","tag mod","grupo"), " " + d.grupo); } else if (d.ambito === "general"){ quien.append(el("span","tag mod","general"), " Todos los clientes"); } else quien.textContent = "Cliente";
      tr.append(quien, tit, el("td","l", d.tipo || ""), el("td","l", fec(d.fecha_firma)), el("td","l", txtVigencia(d)), te, acc); b.append(tr);
    }
    t.append(b); box.append(t);
  }
  const p = el("p","hint", "Son los mismos documentos de Comercial › CRM › Plantillas comerciales" + (r.grupo ? ": los del cliente, los firmados con su grupo " + r.grupo + " y los que aplican a todos los clientes" : ": los del cliente y los que aplican a todos los clientes") + ". Para editarlos o eliminarlos, ve a ");
  const a = el("a",null,"Plantillas comerciales"); a.href = "#crm-plantillas"; p.append(a, "."); box.append(p);
}

// ---------------- Exportar ----------------
async function exportar(btn){
  const R = T.res || {};
  if (!hayFiltro() && !confirm(`No hay búsqueda ni filtros: se exportarán los ${fmtN(R.total)} clientes. ¿Continuar?`)) return;
  const txt = btn.textContent; btn.disabled = true; btn.textContent = "Preparando…";
  let L;
  try{
    const p = hayFiltro() ? params(null, 0) : { p_lim:null, p_off:0, p_ocultos:!!T.verOcultos };
    const { data, error } = await cm().rpc("crm_clientes_buscar", p); if (error) throw error;
    L = (data.filas || []).map(r => (r._av = avisos(r), r));
  } catch(e){ console.error(e); toast("No se ha podido exportar: " + (e.message || "error")); btn.disabled = false; btn.textContent = txt; return; }
  btn.disabled = false; btn.textContent = txt;
  const H = ["Cuenta de cliente","Nombre","NIF","Grupo de tiendas","Estado","Dirección","Calle","Código postal","Municipio","Origen del municipio","Localidad AX","Provincia","Comunidad","País",
    "Teléfono","Teléfono auxiliar","Móvil","Contacto","Móvil AX (original)","Correo electrónico","Dirección de Internet","Cond. pago (código)","Condiciones de pago","Forma de pago","Condiciones de entrega",
    "Grupo de impuestos","Divisa","Límite de crédito","Cod_CYC","Avisos"];
  const A = [H, ...L.map(r => [r.cliente_cod, r.nombre, r.nif, r.grupo, estado(r), r.direccion, r.calle, r.cp, r.municipio, r.municipio_origen, r.localidad, r.provincia, r.comunidad, r.pais,
    r.telefono, r.telefono_aux, r.movil, r.contacto, r.movil_ax, r.email, r.url, r.cond_pago, r.cond_pago_desc, r.forma_pago, r.cond_entrega, r.grupo_impuestos, r.divisa,
    r.limite_credito == null ? "" : +r.limite_credito, r.cod_cyc, r._av.join(" · ")].map(v => v ?? ""))];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, sheet(A, [10,38,12,12,10,40,30,8,24,24,20,18,8,6,13,10,14,20,22,30,24,10,22,13,10,10,6,13,12,30]), "Clientes");
  saveXlsx(wb, `Maestro_clientes_${stamp()}.xlsx`);
}

// ---------------- Carga del Excel de AX ----------------
const S = v => { if (v == null) return null; const s = String(v).replace(/\r\n?/g, "\n").trim(); return s && s !== "nan" && !/^#(N\/D|N\/A|¡?REF!|VALOR!|VALUE!)/i.test(s) ? s : null; };
const N = v => { if (v == null || v === "") return null; if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v).trim().replace(/\s|€/g, ""); const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t); return isFinite(x) ? x : null; };
// Busca la hoja y la fila de títulos técnicos (ACCOUNTNUM, NAME…) en las 10 primeras filas
function localizar(wb){
  const orden = [...wb.SheetNames].sort((a, b) => (b.toLowerCase() === "clientes") - (a.toLowerCase() === "clientes"));
  for (const n of orden){
    const ws = wb.Sheets[n]; if (!ws || !ws["!ref"]) continue;
    const A = XLSX.utils.sheet_to_json(ws, { header:1, defval:null, raw:true });
    for (let i = 0; i < Math.min(10, A.length); i++){
      const fila = (A[i] || []).map(x => x == null ? "" : String(x).trim().toUpperCase());
      if (fila.includes("ACCOUNTNUM") && fila.includes("NAME")){ const idx = {}; for (const [c] of CAMPOS){ const j = fila.indexOf(c); if (j >= 0) idx[c] = j; } return { nombre:n, A, fila:i, idx }; }
    }
  }
  return null;
}
async function cargarFichero(file, msg, inp){
  const set = t => { msg.textContent = t; pasoEspera(t); };
  const fin = () => { inp.disabled = false; inp.value = ""; };
  const rechazar = t => { set(t); toast("Fichero no válido: no se ha cargado nada"); fin(); };
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const buf = await file.arrayBuffer();
    let wb = XLSX.read(buf, { type:"array", sheets:["clientes","Clientes","CLIENTES"] });
    let h = localizar(wb);
    if (!h){ set("Buscando la hoja en todo el fichero…"); wb = XLSX.read(buf, { type:"array" }); h = localizar(wb); }
    if (!h) return rechazar("No encuentro una hoja con los títulos de AX (ACCOUNTNUM, NAME…) en las 10 primeras filas. No se ha cargado nada.");
    const faltan = CAMPOS.filter(([c]) => h.idx[c] == null).map(([c]) => c);
    const rows = [], vistos = new Map(), dup = [];
    for (let i = h.fila + 1; i < h.A.length; i++){
      const a = h.A[i] || []; const v = c => h.idx[c] == null ? null : a[h.idx[c]];
      let cod = v("ACCOUNTNUM"); cod = typeof cod === "number" ? String(cod).padStart(5, "0") : S(cod);
      if (!cod){ if (S(v("NAME"))) dup.push(`fila ${i + 1}: cliente sin código`); continue; }
      if (vistos.has(cod)){ dup.push(`código ${cod} repetido (filas ${vistos.get(cod)} y ${i + 1})`); continue; }
      vistos.set(cod, i + 1);
      const r = {};
      for (const [c, campo, , , tipo] of CAMPOS){ const x = v(c); r[campo] = tipo === "num" ? N(x) : tipo === "int" ? (N(x) == null ? null : Math.round(N(x))) : (c === "ACCOUNTNUM" ? cod : S(x)); }
      rows.push(r);
    }
    if (!rows.length) return rechazar(`La hoja «${h.nombre}» no tiene clientes. No se ha cargado nada.`);
    if (dup.length) return rechazar(`El fichero tiene ${dup.length} problema${dup.length === 1 ? "" : "s"} y no se ha cargado nada: ${dup.slice(0, 5).join("; ")}${dup.length > 5 ? "…" : ""}`);
    const bloq = rows.filter(r => r.bloqueado).length;
    if (!confirm(`Fichero correcto (hoja «${h.nombre}»): ${rows.length.toLocaleString("es-ES")} clientes (${bloq.toLocaleString("es-ES")} bloqueados).` +
      (faltan.length ? `\n\nAtención: faltan las columnas ${faltan.join(", ")}; esos datos quedarán vacíos.` : "") + "\n\nSe sustituirán todos los clientes actuales. ¿Continuar?")){ set(""); fin(); return; }
    const c = await sb.schema("core").from("cargas").insert({ tipo:"clientes_ax", fichero:file.name, filas:rows.length, notas:`Carga desde la app (hoja ${h.nombre})` + (faltan.length ? `; sin columnas ${faltan.join(", ")}` : "") }).select("id").single();
    if (c.error) throw c.error;
    set("Sustituyendo los clientes…");
    const del = await cm().from("clientes").delete().not("cliente_cod","is",null); if (del.error) throw del.error;
    for (let i = 0; i < rows.length; i += 1000){
      set(`Guardando clientes ${(i + 1).toLocaleString("es-ES")}–${Math.min(i + 1000, rows.length).toLocaleString("es-ES")} de ${rows.length.toLocaleString("es-ES")}…`);
      const r = await cm().from("clientes").insert(rows.slice(i, i + 1000).map(x => ({ ...x, carga_id:c.data.id }))); if (r.error) throw r.error;
    }
    set(`Hecho: ${rows.length.toLocaleString("es-ES")} clientes cargados.`); toast("Maestro de clientes actualizado"); recargar();
  } catch(e){ console.error(e); set("No se ha podido cargar: " + (e.message || "error") + ". Vuelve a subir el fichero."); }
  fin();
}

// ---------------- Condiciones de pago ----------------
function dlgPlazos(){
  let dlg = document.getElementById("dlgCrmPlazos"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg crmc-plazos"); dlg.id = "dlgCrmPlazos"; document.body.append(dlg);
  const pinta = () => {
    dlg.textContent = "";
    const cab = el("div","fc-cab"); const tit = el("div");
    tit.append(el("h2",null,"Condiciones de pago"), el("p","sub","Código de AX (PAYMTERMID) y su descripción. Arriba, los códigos que usan los clientes y no tienen descripción."));
    const bts = el("div","fc-bts");
    if (ed()){
      const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls"; inp.hidden = true;
      inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => subirPlazos(inp.files[0], inp, pinta)); });
      const up = el("button","btn small","Actualizar con Excel"); up.type = "button"; up.title = "Excel con dos columnas: código y descripción (primera fila de títulos). Añade los nuevos y actualiza los existentes."; up.addEventListener("click", () => inp.click());
      bts.append(inp, up);
    }
    const cerrar = el("button","btn small","Cerrar"); cerrar.type = "button"; cerrar.addEventListener("click", () => dlg.close()); bts.append(cerrar);
    cab.append(tit, bts); dlg.append(cab);
    const uso = new Map(((T.res && T.res.plazos) || []).map(o => [o.v, o.n]));
    const desc = new Map((T.plazos || []).map(p => [p.codigo, p.descripcion]));
    const faltan = [...uso.entries()].filter(([c]) => !desc.has(c)).sort((a, b) => b[1] - a[1]);
    const lista = [...faltan.map(([c, n]) => ({ codigo:c, descripcion:"", n, falta:true })), ...[...desc.entries()].map(([c, d]) => ({ codigo:c, descripcion:d, n:uso.get(c) || 0 }))];
    const w = el("div","tblwrap"); const t = el("table","tbl"); const h = el("tr"); for (const x of ["Código","Descripción","Clientes"]) h.append(el("th", x === "Clientes" ? "n" : "l", x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const p of lista){
      const tr = el("tr", p.falta ? "crmc-faltarow" : ""); const tdD = el("td","l");
      if (ed()){ const ip = el("input"); ip.value = p.descripcion; ip.placeholder = p.falta ? "Sin descripción: escríbela" : ""; ip.className = "crmc-ip";
        ip.addEventListener("change", async () => { const d = ip.value.trim();
          const r = d ? await cm().from("condiciones_pago").upsert({ codigo:p.codigo, descripcion:d, actualizado_en:new Date().toISOString() }) : await cm().from("condiciones_pago").delete().eq("codigo", p.codigo);
          if (r.error){ toast("No se ha podido guardar: " + r.error.message); return; }
          toast("Guardado"); T.plazos = d ? [...T.plazos.filter(x => x.codigo !== p.codigo), { codigo:p.codigo, descripcion:d }] : T.plazos.filter(x => x.codigo !== p.codigo); T.sucio = true; });
        tdD.append(ip); }
      else tdD.textContent = p.descripcion || "—";
      tr.append(el("td","l", p.codigo), tdD, el("td","n", p.n ? p.n.toLocaleString("es-ES") : ""));
      b.append(tr);
    }
    t.append(b); w.append(t); dlg.append(w);
    dlg.append(el("p","hint", "Los cambios se aplican a todos los clientes sin volver a cargar su fichero." + (ed() ? " Para quitar una descripción, borra el texto." : "")));
  };
  pinta();
  dlg.addEventListener("close", () => { dlg.remove(); if (T.sucio) recargar(); });
  dlg.showModal();
}
async function subirPlazos(file, inp, pinta){
  try{
    inp.disabled = true;
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array" });
    const ws = wb.Sheets[wb.SheetNames[0]]; const A = XLSX.utils.sheet_to_json(ws, { header:1, defval:null, raw:false });
    const filas = [], numericos = [];
    for (let i = 1; i < A.length; i++){
      const [c, d] = A[i] || []; const cod = S(c), des = S(d); if (!cod || !des) continue;
      const celda = ws[XLSX.utils.encode_cell({ r:i, c:0 })]; if (celda && celda.t === "n") numericos.push(cod);
      filas.push({ codigo:cod, descripcion:des, actualizado_en:new Date().toISOString() });
    }
    if (!filas.length){ toast("El Excel no tiene filas con código y descripción"); return; }
    if (numericos.length && !confirm(`${numericos.length} códigos están guardados como número en el Excel (p. ej. ${numericos.slice(0,3).join(", ")}) y pueden haber perdido los ceros a la izquierda. ¿Cargar igualmente?`)) return;
    if (!confirm(`Se añadirán o actualizarán ${filas.length} condiciones de pago. ¿Continuar?`)) return;
    const r = await cm().from("condiciones_pago").upsert(filas); if (r.error) throw r.error;
    const p = await cm().from("condiciones_pago").select("codigo,descripcion").order("codigo"); T.plazos = p.data || T.plazos;
    toast(`${filas.length} condiciones de pago guardadas`); T.sucio = true; pinta();
  } catch(e){ console.error(e); toast("No se ha podido cargar: " + (e.message || "error")); }
  finally{ inp.disabled = false; inp.value = ""; }
}

// ---------------- Tabla CP → municipio (INE) ----------------
async function cargarCP(msg){
  if (!confirm("Se cargará la tabla de códigos postales y municipios del INE (unas 14.000 filas, «spain-postal-codes» 1.0.1, datos INE CC BY 4.0) y sustituirá la actual. ¿Continuar?")) return;
  const set = t => { msg.textContent = t; pasoEspera(t); };
  try{
    set("Descargando la tabla del INE…");
    const txt = await (await fetch(CP_URL, { cache:"no-store" })).text();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)))).map(b => b.toString(16).padStart(2, "0")).join("");
    if (hash !== CP_SHA) throw new Error("el fichero descargado no es el esperado (comprobación de seguridad)");
    const bloque = nombre => { const i = txt.indexOf(`export const ${nombre} = `); if (i < 0) throw new Error("formato inesperado"); const ini = i + `export const ${nombre} = `.length; const finL = txt.indexOf(";\n", ini); return JSON.parse(txt.slice(ini, finL < 0 ? undefined : finL)); };
    const MUN = bloque("MUNICIPIOS"), META = bloque("META");
    const filas = [], vistos = new Set();
    for (const [id, nombre, cps] of MUN) for (const cp of String(cps).split(/\s+/).filter(Boolean)){ const k = cp + "|" + id; if (vistos.has(k)) continue; vistos.add(k); filas.push({ cp, municipio_id:id, municipio:nombre }); }
    set("Sustituyendo la tabla…");
    const del = await cm().from("cp_municipios").delete().not("cp","is",null); if (del.error) throw del.error;
    for (let i = 0; i < filas.length; i += 2000){ set(`Guardando ${Math.min(i + 2000, filas.length).toLocaleString("es-ES")} de ${filas.length.toLocaleString("es-ES")}…`); const r = await cm().from("cp_municipios").insert(filas.slice(i, i + 2000)); if (r.error) throw r.error; }
    const f = await cm().from("cp_fuente").upsert({ id:1, fuente:"INE (spain-postal-codes 1.0.1)", periodo:META.period || null, filas:filas.length, cargado_en:new Date().toISOString() }); if (f.error) throw f.error;
    set(`Tabla de códigos postales cargada: ${filas.length.toLocaleString("es-ES")} filas.`); toast("Códigos postales cargados"); recargar();
  } catch(e){ console.error(e); set("No se ha podido cargar la tabla de códigos postales: " + (e.message || "error")); }
}
