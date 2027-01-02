// APP B10 · Comercial › Maestro datos
// Tablas maestras comerciales que completa el equipo y que usan los análisis.
// Pestaña «Zonas comerciales»: cada país tiene un método para asignar la zona comercial a sus pedidos:
//  · Por provincia: el código de provincia de AX de la dirección de entrega (España y Francia, precargadas con los
//    nombres oficiales del INE y del INSEE).
//  · Por código postal: reglas por prefijo del CP (gana el prefijo más largo). Se usa el CP de entrega del pedido
//    y, si no viene, el de la ficha del cliente (Maestro de clientes del CRM).
// La zona es el filtro «Zona comercial» del análisis de la demanda.
// Datos: comercial.zonas_paises, zonas_provincias, zonas_cp, zonas_uso() y zonas_uso_cp() — migraciones 65 y 66.
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";
import { conEspera } from "../espera.js";
import { tabAgentes } from "./maestro_agentes.js";
import { tabEstructura } from "./maestro_estructura.js";
import { tabClientes } from "./maestro_clientes.js";
import { tabIncoterm } from "./maestro_incoterm.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const T = { paises:null, datos:null, cp:null, uso:null, usoErr:null, usoCp:new Map(), loading:false, error:null, tab:"estructura", pais:null, vista:"lista", q:"", sinZona:false, tog:new Map(), nueva:{ prefijo:"", descripcion:"", zona:"" } };

const eur = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
const pct = v => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cpNorm = s => String(s || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
const Sx = v => { if (v == null) return null; const s = String(v).trim(); return s && s !== "nan" && !/^#(N\/D|N\/A|¡?REF!|VALOR!|VALUE!)/i.test(s) ? s : null; };
const clave = (p, c) => p + "|" + c;
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /zonas_provincias|zonas_paises|zonas_cp|zonas_uso|does not exist|schema cache/i.test(errTxt(e));
const zonaTxt = s => (s || "").trim().replace(/\s+/g, " ") || null;
const METODO = { provincia:"Por provincia (código de AX)", cp:"Por código postal" };

// Tipos de fila: provincias (código de AX) o reglas de código postal (prefijo)
const DEF = {
  prov: { tabla:"zonas_provincias", cod:"provincia_cod", nom:"provincia", nomReq:true, labCod:"Código", labNom:"Provincia", lista:() => T.datos },
  cp:   { tabla:"zonas_cp", cod:"prefijo", nom:"descripcion", nomReq:false, labCod:"Prefijo CP", labNom:"Descripción", lista:() => T.cp },
};

async function cargar(){
  T.loading = true; T.error = null;
  try{
    const [p, z, c, u] = await Promise.all([
      cm().from("zonas_paises").select("pais_cod,pais,metodo").order("pais_cod"),
      cm().from("zonas_provincias").select("pais_cod,pais,provincia_cod,provincia,zona_comercial").order("pais_cod").order("provincia_cod").limit(5000),
      cm().from("zonas_cp").select("pais_cod,prefijo,descripcion,zona_comercial").order("pais_cod").order("prefijo").limit(10000),
      cm().rpc("zonas_uso", {}),
    ]);
    for (const r of [p, z, c]) if (r.error) throw r.error;
    T.paises = p.data || []; T.datos = z.data || []; T.cp = c.data || []; T.usoCp = new Map();
    if (u.error){ console.warn(u.error); T.uso = []; T.usoErr = errTxt(u.error); } else { T.uso = u.data || []; T.usoErr = null; }
  } catch(e){ console.error(e); T.error = e; T.datos = null; }
  T.loading = false; render();
}
const recargar = () => { T.datos = null; T.uso = null; render(); };
// Ventas por CP de un país (se piden al entrar en un país por CP)
function usoCp(pais){
  if (T.usoCp.has(pais)) return T.usoCp.get(pais);
  const e = { loading:true, data:null, error:null }; T.usoCp.set(pais, e);
  cm().rpc("zonas_uso_cp", { p_pais:pais }).then(r => { if (r.error) e.error = errTxt(r.error); else e.data = r.data || []; e.loading = false; render(); });
  return e;
}

// Países del maestro, ordenados por ventas de los últimos 12 meses
function paises(){
  const imp = new Map(); for (const u of T.uso || []) imp.set(u.pais_cod, (imp.get(u.pais_cod) || 0) + (+u.importe || 0));
  return T.paises.map(p => ({ cod:p.pais_cod, nombre:p.pais, metodo:p.metodo, imp:imp.get(p.pais_cod) || 0 }))
    .sort((a, b) => b.imp - a.imp || a.nombre.localeCompare(b.nombre, "es"));
}

// ================= Pantalla =================
export function renderMaestro(app){
  document.title = "Comercial: maestro datos";
  cabecera(app, "Maestro datos", "Tablas maestras comerciales que completa el equipo y que usan los análisis de la app.", { txt:"Comercial" }, MOD);
  const box = el("div","pad mz"); box.style.paddingBottom = "32px"; app.append(box);

  const nav = el("nav","tabs");
  for (const [k, t] of [["estructura","Estructura comercial"],["zonas","Zonas comerciales"],["agentes","Gestión de agentes"],["clientes","Clientes agrupados"],["incoterm","Incoterm"]]){
    const a = el("a",null,t); a.href = "#maestro-comercial"; if (T.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); T.tab = k; render(); }); nav.append(a);
  }
  box.append(nav);
  if (T.tab === "agentes"){ tabAgentes(box); return; }
  if (T.tab === "estructura"){ tabEstructura(box); return; }
  if (T.tab === "clientes"){ tabClientes(box); return; }
  if (T.tab === "incoterm"){ tabIncoterm(box); return; }

  if (T.error){ box.append(el("p","err-msg", faltaMig(T.error) ? "Falta ejecutar en Supabase las migraciones 65 y 66 (65_comercial_maestro_zonas.sql y 66_zonas_por_codigo_postal.sql)." : "No se han podido leer los datos: " + errTxt(T.error))); return; }
  if (!T.datos){ if (!T.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  tabZonas(box);
}

// ================= Zonas comerciales =================
function tabZonas(box){
  const P = paises();
  if (!T.pais || !P.some(p => p.cod === T.pais)) T.pais = (P.find(p => p.cod === "FR") || P[0] || {}).cod || null;
  const PA = P.find(p => p.cod === T.pais), porCP = PA && PA.metodo === "cp";

  // Cabecera: país, vista, búsqueda y acciones
  const top = el("div","ctrl mz-top");
  const sp = el("div","seg"); sp.title = "País";
  for (const p of P){ const b = el("button",null,p.nombre); b.type = "button"; b.title = METODO[p.metodo]; b.setAttribute("aria-pressed", String(p.cod === T.pais)); b.addEventListener("click", () => { T.pais = p.cod; T.q = ""; render(); }); sp.append(b); }
  top.append(sp);
  const sv = el("div","seg"); sv.title = "Ver la lista o agrupada por zona comercial";
  for (const [k, t] of [["lista","Lista"],["zona","Por zona"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(T.vista === k)); b.addEventListener("click", () => { T.vista = k; render(); }); sv.append(b); }
  top.append(sv);
  const q = el("input"); q.type = "search"; q.placeholder = porCP ? "Prefijo, descripción o zona" : "Código, provincia o zona"; q.value = T.q; q.dataset.k = "mz-q"; q.className = "mz-q";
  q.addEventListener("input", () => { T.q = q.value; render(); }); top.append(q);
  const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = T.sinZona; cb.addEventListener("change", () => { T.sinZona = cb.checked; render(); });
  lb.append(cb, document.createTextNode(" Solo sin zona")); top.append(lb);
  const acc = el("div","acc");
  const bp = el("button","btn small", ed() ? "Países…" : "Países"); bp.type = "button"; bp.title = "Países del maestro y método de cada uno (por provincia o por código postal)" + (ed() ? "; añadir países" : ""); bp.addEventListener("click", dlgPaises); acc.append(bp);
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.title = "Todas las provincias y reglas de código postal de todos los países, para revisar o rellenar las zonas y volver a subirlo"; ex.addEventListener("click", exportar); acc.append(ex);
  if (ed()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls"; inp.hidden = true;
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => subir(inp.files[0], inp)); });
    const up = el("button","btn small","Actualizar con Excel"); up.type = "button"; up.title = "El mismo Excel de «Exportar a Excel» (hojas «Zonas por provincia» y «Zonas por CP»). Añade lo nuevo y actualiza lo existente; lo que no viene no se toca."; up.addEventListener("click", () => inp.click());
    acc.append(inp, up);
    if (PA && !porCP){ const nu = el("button","btn small primary","＋ Añadir provincia"); nu.type = "button"; nu.addEventListener("click", () => dlgNueva({ pais_cod:T.pais })); acc.append(nu); }
  }
  top.append(acc); box.append(top);
  if (!PA){ box.append(el("div","card empty", ed() ? "No hay países en el maestro. Pulsa «Países…» para añadir uno." : "No hay países en el maestro.")); return; }
  box.append(el("p","mz-metodo", `${PA.nombre} (${PA.cod} en AX): ${porCP ? "zonas por código postal. Se usa el CP de la dirección de entrega del pedido y, si no viene, el de la ficha del cliente. Si dos prefijos encajan, gana el más largo." : "zonas por provincia, con el código de provincia de AX de la dirección de entrega."}`));
  if (porCP) vistaCP(box, PA); else vistaProvincias(box, PA);
}

const kpi = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
const filtrar = (filas, def) => { const qq = norm(T.q.trim());
  return filas.filter(r => (!T.sinZona || !r.zona_comercial) && (!qq || norm(r[def.cod] + " " + (r[def.nom] || "") + " " + (r.zona_comercial || "")).includes(qq))); };
const zonasDe = filas => [...new Set(filas.filter(r => r.zona_comercial).map(r => r.zona_comercial))].sort((a, b) => a.localeCompare(b, "es", { numeric:true }));

// ---------- País por provincia ----------
function vistaProvincias(box, PA){
  const def = DEF.prov;
  const uso = new Map((T.uso || []).filter(u => u.pais_cod === PA.cod).map(u => [u.provincia_cod, u]));
  const filas = T.datos.filter(r => r.pais_cod === PA.cod).map(r => ({ ...r, imp: uso.has(r.provincia_cod) ? +uso.get(r.provincia_cod).importe : 0 }));
  const enMaestro = new Set(filas.map(r => r.provincia_cod));
  const huerf = [...uso.values()].filter(u => !enMaestro.has(u.provincia_cod)).sort((a, b) => +b.importe - +a.importe);
  const totPais = [...uso.values()].reduce((s, u) => s + (+u.importe || 0), 0);
  const conZona = filas.filter(r => r.zona_comercial), zonas = zonasDe(filas);
  const impCon = conZona.reduce((s, r) => s + r.imp, 0), impSin = totPais - impCon;
  const hayUso = !T.usoErr && (T.uso || []).length > 0, u0 = (T.uso || [])[0];

  const k = el("div","kpis");
  k.append(kpi("Provincias", filas.length.toLocaleString("es-ES"), `${conZona.length} con zona · ${filas.length - conZona.length} sin zona`),
    kpi("Zonas comerciales", zonas.length.toLocaleString("es-ES"), zonas.length ? zonas.slice(0, 4).join(", ") + (zonas.length > 4 ? "…" : "") : "todavía ninguna"));
  if (hayUso) k.append(kpi("Ventas con zona (12 meses)", eur(impCon), totPais ? pct(impCon / totPais) + " de " + eur(totPais) : ""),
    kpi("Ventas sin zona (12 meses)", eur(impSin), totPais ? pct(impSin / totPais) + (huerf.length ? " · incluye códigos fuera del maestro" : "") : "", impSin > 0.5 ? "warn" : ""));
  box.append(k);

  if (huerf.length){
    const c = el("div","card mz-aviso");
    c.append(el("h3",null,"Códigos de AX sin provincia en el maestro"),
      el("p","hint","Pedidos de los últimos 12 meses con este país de entrega cuyo código de provincia no está en el maestro: salen como «(sin zona)» en la demanda. Si el código es válido, añádelo; si falta o está mal, hay que corregir la dirección de entrega en AX. Si en este país el código de provincia no viene casi nunca, cambia el país a «Por código postal» en «Países…»."));
    const t = el("table","tbl mz-tbl"), h = el("tr");
    for (const [x, c2] of [["Código AX","l"],["Nombre en AX","l"],["Líneas","n"],["Ventas 12 meses","n"],["",""]]) h.append(el("th", c2, x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const u of huerf){
      const tr = el("tr"); const a = el("td");
      if (ed() && u.provincia_cod){ const bt = el("button","btn small","Añadir"); bt.type = "button"; bt.addEventListener("click", () => dlgNueva({ pais_cod:PA.cod, provincia_cod:u.provincia_cod, provincia:u.provincia_ax })); a.append(bt); }
      tr.append(el("td","l", u.provincia_cod || "(vacío)"), el("td","l", u.provincia_ax || ""), el("td","n", (+u.lineas).toLocaleString("es-ES")), el("td","n", eur(+u.importe)), a); b.append(tr);
    }
    t.append(b); const w = el("div","tblwrap mz-wrap"); w.append(t); c.append(w); box.append(c);
  }

  listado(box, filtrar(filas, def), def, totPais, hayUso, zonas);
  box.append(el("p","hint",
    "La zona comercial agrupa provincias y es el filtro «Zona comercial» del análisis de la demanda, que va por la dirección de entrega del pedido. " +
    "Escribe la zona en cada provincia (se guarda al salir de la casilla; para quitarla, borra el texto) o hazlo en Excel con «Exportar a Excel» y «Actualizar con Excel». " +
    "Los nombres de España y Francia son los oficiales (INE e INSEE) y se pueden cambiar. " +
    (hayUso ? `Ventas: pedidos del ${fec(u0.desde)} al ${fec(u0.hasta)} (12 meses hasta el último pedido cargado), en euros sin IVA.` : T.usoErr ? "No se han podido leer las ventas: " + T.usoErr : "")));
}

// ---------- País por código postal ----------
// Regla que se aplica a un CP: la de prefijo más largo
const reglaDe = (reglas, cp) => { let m = null; for (const r of reglas) if (cp.startsWith(r.prefijo) && (!m || r.prefijo.length > m.prefijo.length)) m = r; return m; };
function vistaCP(box, PA){
  const def = DEF.cp;
  const reglas = T.cp.filter(r => r.pais_cod === PA.cod);
  const U = usoCp(PA.cod), hayUso = !!(U.data && U.data.length);
  const filas = reglas.map(r => ({ ...r, imp:0, ncp:0 }));
  const sinRegla = new Map(); let sinCp = 0, tot = 0, impCon = 0; const orig = { entrega:0, cliente:0, "sin CP":0 };
  for (const u of U.data || []){
    const imp = +u.importe || 0; tot += imp; orig[u.origen] = (orig[u.origen] || 0) + imp;
    if (!u.cp){ sinCp += imp; continue; }
    const r = reglaDe(filas, u.cp);
    if (r){ r.imp += imp; r.ncp++; if (r.zona_comercial) impCon += imp; continue; }
    const k2 = u.cp.slice(0, 2); if (!sinRegla.has(k2)) sinRegla.set(k2, { pref:k2, imp:0, cps:new Set(), ej:[] });
    const s = sinRegla.get(k2); s.imp += imp; if (!s.cps.has(u.cp)){ s.cps.add(u.cp); if (s.ej.length < 4) s.ej.push(u.cp); }
  }
  const zonas = zonasDe(filas), impSin = tot - impCon;

  const k = el("div","kpis");
  k.append(kpi("Reglas de código postal", filas.length.toLocaleString("es-ES"), `${filas.filter(r => r.zona_comercial).length} con zona`),
    kpi("Zonas comerciales", zonas.length.toLocaleString("es-ES"), zonas.length ? zonas.slice(0, 4).join(", ") + (zonas.length > 4 ? "…" : "") : "todavía ninguna"));
  if (hayUso){
    k.append(kpi("Ventas con zona (12 meses)", eur(impCon), tot ? pct(impCon / tot) + " de " + eur(tot) : ""),
      kpi("Ventas sin zona (12 meses)", eur(impSin), tot ? pct(impSin / tot) : "", impSin > 0.5 ? "warn" : ""),
      kpi("Origen del código postal", tot ? pct(orig.entrega / tot) + " entrega" : "—", tot ? `${pct(orig.cliente / tot)} ficha del cliente · ${pct(orig["sin CP"] / tot)} sin CP` : ""));
  }
  box.append(k);
  if (U.loading) box.append(el("p","hint","Calculando las ventas por código postal…"));
  if (U.error) box.append(el("p","err-msg","No se han podido leer las ventas por código postal: " + U.error));

  // CP con ventas que no encajan en ninguna regla, agrupados por sus dos primeros caracteres
  const pend = [...sinRegla.values()].sort((a, b) => b.imp - a.imp);
  if (pend.length || sinCp > 0.5){
    const c = el("div","card mz-aviso");
    c.append(el("h3",null,"Ventas sin regla de código postal"),
      el("p","hint","Códigos postales con ventas en los últimos 12 meses que no encajan en ninguna regla, agrupados por sus dos primeros caracteres. «Crear regla» la prepara abajo con ese prefijo; luego puedes afinarla con prefijos más largos."));
    const t = el("table","tbl mz-tbl"), h = el("tr");
    for (const [x, c2] of [["Empieza por","l"],["CP distintos","n"],["Ejemplos","l"],["Ventas 12 meses","n"],["",""]]) h.append(el("th", c2, x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const s of pend){
      const tr = el("tr"); const a = el("td");
      if (ed()){ const bt = el("button","btn small","Crear regla"); bt.type = "button"; bt.addEventListener("click", () => { T.nueva.prefijo = s.pref; T.nueva.descripcion = ""; render(); setTimeout(() => { const i = document.querySelector('[data-k="mz-nz"]'); if (i){ i.scrollIntoView({ block:"center" }); i.focus(); } }, 50); }); a.append(bt); }
      tr.append(el("td","l mz-cod", s.pref), el("td","n", s.cps.size.toLocaleString("es-ES")), el("td","l mz-ej", s.ej.join(", ") + (s.cps.size > s.ej.length ? "…" : "")), el("td","n", eur(s.imp)), a); b.append(tr);
    }
    if (sinCp > 0.5){ const tr = el("tr"); tr.append(el("td","l","(sin CP)"), el("td"), el("td","l mz-ej","pedidos sin CP de entrega y cliente sin CP en su ficha"), el("td","n", eur(sinCp)), el("td")); b.append(tr); }
    t.append(b); const w = el("div","tblwrap mz-wrap"); w.append(t); c.append(w); box.append(c);
  }

  // Alta de una regla
  if (ed()){
    const f = el("div","ctrl mz-alta");
    const campo = (lab, k, ph, w) => { const d = el("div","fld"); const i = el("input"); i.value = T.nueva[k]; i.placeholder = ph; i.dataset.k = "mz-n" + k[0]; if (w) i.style.width = w;
      if (k === "zona") i.setAttribute("list","mz-zonas");
      i.addEventListener("input", () => { T.nueva[k] = i.value; }); i.addEventListener("keydown", e => { if (e.key === "Enter") alta(); }); d.append(el("span",null,lab), i); f.append(d); return i; };
    campo("Prefijo CP", "prefijo", "p. ej. 47", "110px"); campo("Descripción (opcional)", "descripcion", "p. ej. Braga"); campo("Zona comercial", "zona", "p. ej. Norte");
    const ok = el("button","btn primary small","＋ Añadir regla"); ok.type = "button"; ok.addEventListener("click", alta); f.append(ok);
    box.append(f);
    async function alta(){
      const prefijo = cpNorm(T.nueva.prefijo), fila = { pais_cod:PA.cod, prefijo, descripcion:(T.nueva.descripcion || "").trim() || null, zona_comercial:zonaTxt(T.nueva.zona) };
      if (!prefijo){ toast("Escribe el prefijo del código postal"); return; }
      if (reglas.some(r => r.prefijo === prefijo)){ toast(`Ya hay una regla con el prefijo ${prefijo}`); return; }
      const r = await cm().from("zonas_cp").insert(fila);
      if (r.error){ toast("No se ha podido añadir: " + errTxt(r.error)); return; }
      T.cp.push(fila); T.nueva = { prefijo:"", descripcion:"", zona:T.nueva.zona }; toast("Regla añadida"); render();
    }
  }

  if (!filas.length){ box.append(el("div","card empty","Este país todavía no tiene reglas de código postal." + (ed() ? " Añádelas arriba o desde «Ventas sin regla»." : ""))); box.append(listaZonas(zonas)); }
  else listado(box, filtrar(filas, def), def, tot, hayUso, zonas);
  const u0 = (U.data || [])[0];
  box.append(el("p","hint",
    "Cada regla asigna una zona a los códigos postales que empiezan por su prefijo (sin espacios ni guiones: 4700-123 se lee 4700123). Si encajan varias, gana la de prefijo más largo: con «4» → Norte y «47» → Minho, el 4700-123 va a Minho. " +
    "El código postal es el de la dirección de entrega del pedido; si el pedido no lo trae, el de la ficha del cliente de AX. " +
    (u0 ? `Ventas: pedidos del ${fec(u0.desde)} al ${fec(u0.hasta)}, en euros sin IVA.` : "")));
}

// Zonas ya usadas, para autocompletar (mismo nombre exacto = misma zona)
const listaZonas = zonas => { const dl = el("datalist"); dl.id = "mz-zonas"; for (const z of zonas) dl.append(new Option(z)); return dl; };

// ---------- Tabla común (provincias o reglas): lista o agrupada por zona ----------
function listado(box, vis, def, tot, hayUso, zonas){
  box.append(listaZonas(zonas));
  if (!vis.length){ box.append(el("div","card empty","Nada con esos filtros.")); return; }
  const orden = (a, b) => a[def.cod].localeCompare(b[def.cod], "es", { numeric:true });
  if (T.vista === "lista"){ box.append(tabla(vis.sort(orden), null, def, tot, hayUso)); return; }
  const g = new Map(); for (const r of vis){ const z = r.zona_comercial || ""; if (!g.has(z)) g.set(z, []); g.get(z).push(r); }
  const grupos = [...g.entries()].map(([z, xs]) => ({ z, xs:xs.sort((a, b) => b.imp - a.imp || orden(a, b)), imp:xs.reduce((s, r) => s + r.imp, 0) }))
    .sort((a, b) => (a.z === "") - (b.z === "") || b.imp - a.imp || a.z.localeCompare(b.z, "es"));
  const bar = el("div","ctrl");
  const todo = abierto => () => { for (const x of grupos) T.tog.set(T.pais + "|" + x.z, abierto); render(); };
  const b1 = el("button","btn small","Desplegar todo"); b1.type = "button"; b1.addEventListener("click", todo(true));
  const b2 = el("button","btn small","Agrupar todo"); b2.type = "button"; b2.addEventListener("click", todo(false));
  bar.append(b1, b2); box.append(bar);
  box.append(tabla(null, grupos, def, tot, hayUso));
}
function tabla(filas, grupos, def, tot, hayUso){
  const w = el("div","tblwrap mz-wrap"); const t = el("table","tbl mz-tbl"), h = el("tr");
  const cols = [[def.labCod,"l"],[def.labNom,"l"],["Zona comercial","l"]]; if (hayUso) cols.push(["Ventas 12 meses","n"],["% país","n"]); if (ed()) cols.push(["",""]);
  for (const [x, c] of cols) h.append(el("th", c, x));
  const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
  const fila = r => {
    const tr = el("tr", r.zona_comercial ? "" : "mz-sin");
    const tdN = el("td","l"), tdZ = el("td","l");
    if (ed()){
      const ipN = el("input"); ipN.className = "mz-ip"; ipN.value = r[def.nom] || ""; ipN.dataset.k = "mzn-" + clave(r.pais_cod, r[def.cod]); if (!def.nomReq) ipN.placeholder = "—";
      ipN.addEventListener("change", () => { const v = ipN.value.trim(); if (!v && def.nomReq){ ipN.value = r[def.nom]; toast("La provincia necesita un nombre"); return; } guardar(r, { [def.nom]:v || null }, def); });
      const ipZ = el("input"); ipZ.className = "mz-ip"; ipZ.value = r.zona_comercial || ""; ipZ.placeholder = "Sin zona"; ipZ.setAttribute("list","mz-zonas"); ipZ.dataset.k = "mzz-" + clave(r.pais_cod, r[def.cod]);
      ipZ.addEventListener("change", () => guardar(r, { zona_comercial:zonaTxt(ipZ.value) }, def));
      tdN.append(ipN); tdZ.append(ipZ);
    } else { tdN.textContent = r[def.nom] || "—"; tdZ.textContent = r.zona_comercial || "—"; }
    const tdC = el("td","l mz-cod", r[def.cod]); if (def === DEF.cp && hayUso) tdC.title = `${r.ncp} códigos postales con ventas`;
    tr.append(tdC, tdN, tdZ);
    if (hayUso) tr.append(el("td","n", r.imp ? eur(r.imp) : ""), el("td","n", r.imp && tot ? pct(r.imp / tot) : ""));
    if (ed()){ const td = el("td"); const x = el("button","btn small mz-del","✕"); x.type = "button"; x.title = def === DEF.cp ? "Borrar esta regla" : "Quitar esta provincia del maestro";
      x.addEventListener("click", () => borrar(r, def)); td.append(x); tr.append(td); }
    b.append(tr);
  };
  if (filas) filas.forEach(fila);
  else for (const g of grupos){
    const k = T.pais + "|" + g.z, open = T.tog.has(k) ? T.tog.get(k) : g.z === "";
    const tr = el("tr","mz-gcab"); tr.title = open ? "Agrupar" : "Desplegar"; tr.addEventListener("click", () => { T.tog.set(k, !open); render(); });
    const n = g.xs.length, txt = def === DEF.cp ? (n === 1 ? "regla" : "reglas") : (n === 1 ? "provincia" : "provincias");
    const td0 = el("td","l"); td0.colSpan = 3; td0.append(el("span","chev", open ? "▾" : "▸"), el("b",null, g.z || "(sin zona)"), el("span","mz-n", ` · ${n} ${txt}`));
    tr.append(td0); if (hayUso) tr.append(el("td","n", eur(g.imp)), el("td","n", tot ? pct(g.imp / tot) : "")); if (ed()) tr.append(el("td"));
    b.append(tr); if (open) g.xs.forEach(fila);
  }
  t.append(b); w.append(t); return w;
}

async function guardar(r, cambio, def){
  const q = await cm().from(def.tabla).update(cambio).eq("pais_cod", r.pais_cod).eq(def.cod, r[def.cod]);
  if (q.error){ toast("No se ha podido guardar: " + errTxt(q.error)); return; }
  const o = def.lista().find(x => x.pais_cod === r.pais_cod && x[def.cod] === r[def.cod]); if (o) Object.assign(o, cambio);
  toast("Guardado"); render();
}
async function borrar(r, def){
  const txt = def === DEF.cp ? `¿Borrar la regla ${r.prefijo}${r.zona_comercial ? " → " + r.zona_comercial : ""}? Sus códigos postales pasarán a la regla más corta que encaje o quedarán sin zona.`
    : `¿Quitar ${r.provincia} (${r.provincia_cod}) del maestro? Sus pedidos saldrán como «(sin zona)».`;
  if (!confirm(txt)) return;
  const q = await cm().from(def.tabla).delete().eq("pais_cod", r.pais_cod).eq(def.cod, r[def.cod]);
  if (q.error){ toast("No se ha podido borrar: " + errTxt(q.error)); return; }
  if (def === DEF.cp) T.cp = T.cp.filter(x => !(x.pais_cod === r.pais_cod && x.prefijo === r.prefijo));
  else T.datos = T.datos.filter(x => !(x.pais_cod === r.pais_cod && x.provincia_cod === r.provincia_cod));
  toast("Borrado"); render();
}

// ---------- Países: lista, método y alta ----------
function dlgPaises(){
  let dlg = document.getElementById("dlgMzPaises"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg mz-dlg mz-dlgp"); dlg.id = "dlgMzPaises"; document.body.append(dlg);
  const pinta = () => {
    dlg.textContent = "";
    dlg.append(el("h2",null,"Países"), el("p","sub","Código de país de AX (el de la dirección de entrega de los pedidos) y cómo se asigna la zona: por el código de provincia de AX o por reglas de código postal."));
    const lista = paises();
    // Países con ventas que aún no están en el maestro
    const sinAlta = new Map(); for (const u of T.uso || []) if (u.pais_cod && !T.paises.some(p => p.pais_cod === u.pais_cod)) sinAlta.set(u.pais_cod, (sinAlta.get(u.pais_cod) || 0) + (+u.importe || 0));
    const t = el("table","tbl mz-tbl"), h = el("tr"); for (const [x, c] of [["Código AX","l"],["País","l"],["Método","l"],["Ventas 12 meses","n"]]) h.append(el("th", c, x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const p of lista){
      const tr = el("tr"); const tdM = el("td","l");
      if (ed()){ const s = el("select"); for (const [v, l] of Object.entries(METODO)) s.append(new Option(l, v)); s.value = p.metodo;
        s.addEventListener("change", async () => {
          if (!confirm(`¿Cambiar ${p.nombre} a «${METODO[s.value]}»? La zona de sus pedidos se calculará a partir de ahora con ${s.value === "cp" ? "las reglas de código postal" : "las provincias"}. No se borra nada.`)){ s.value = p.metodo; return; }
          const r = await cm().from("zonas_paises").update({ metodo:s.value }).eq("pais_cod", p.cod);
          if (r.error){ toast("No se ha podido cambiar: " + errTxt(r.error)); s.value = p.metodo; return; }
          T.paises.find(x => x.pais_cod === p.cod).metodo = s.value; toast("Guardado"); render(); pinta(); });
        tdM.append(s); }
      else tdM.textContent = METODO[p.metodo];
      tr.append(el("td","l mz-cod", p.cod), el("td","l", p.nombre), tdM, el("td","n", eur(p.imp))); b.append(tr);
    }
    t.append(b); const w = el("div","tblwrap mz-wrap"); w.append(t); dlg.append(w);
    if (ed()){
      dlg.append(el("h3",null,"Añadir país"));
      const f = el("div","mz-form mz-form3");
      const campo = (lab, ph) => { const l = el("label"); const i = el("input"); i.placeholder = ph; l.append(el("span",null,lab), i); f.append(l); return i; };
      const iC = campo("Código de país en AX", "PT, IT…"), iN = campo("País", "Portugal");
      const l3 = el("label"); const sM = el("select"); for (const [v, l] of Object.entries(METODO)) sM.append(new Option(l, v)); sM.value = "cp"; l3.append(el("span",null,"Método"), sM); f.append(l3);
      const ok = el("button","btn small primary","Añadir país"); ok.type = "button";
      ok.addEventListener("click", async () => {
        const fila = { pais_cod:iC.value.trim().toUpperCase(), pais:iN.value.trim(), metodo:sM.value };
        if (!fila.pais_cod || !fila.pais){ toast("Faltan el código y el nombre del país"); return; }
        if (T.paises.some(p => p.pais_cod === fila.pais_cod)){ toast("Ese país ya está en el maestro"); return; }
        const r = await cm().from("zonas_paises").insert(fila);
        if (r.error){ toast("No se ha podido añadir: " + errTxt(r.error)); return; }
        T.paises.push(fila); T.pais = fila.pais_cod; toast("País añadido"); render(); pinta();
      });
      f.append(ok); dlg.append(f);
      if (sinAlta.size){
        const s = el("p","hint"); s.append("Países con ventas en los últimos 12 meses que no están en el maestro (pulsa uno para rellenar su código): ");
        [...sinAlta.entries()].sort((a, b) => b[1] - a[1]).forEach(([c, v], i) => { if (i) s.append(", "); const a = el("a",null,`${c} (${eur(v)})`); a.href = "#"; a.addEventListener("click", e => { e.preventDefault(); iC.value = c; iN.focus(); }); s.append(a); });
        dlg.append(s);
      }
    }
    const bts = el("div","fc-bts mz-bts"); const c = el("button","btn small","Cerrar"); c.type = "button"; c.addEventListener("click", () => dlg.close()); bts.append(c); dlg.append(bts);
  };
  pinta();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

// Alta de una provincia en un país por provincia
function dlgNueva(pre){
  let dlg = document.getElementById("dlgMzNueva"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg mz-dlg"); dlg.id = "dlgMzNueva"; document.body.append(dlg);
  const pa = T.paises.find(p => p.pais_cod === pre.pais_cod);
  dlg.append(el("h2",null,"Añadir provincia · " + (pa ? pa.pais : pre.pais_cod)), el("p","sub","El código tiene que ser el código de provincia de AX de la dirección de entrega (p. ej. 46, 13, 2A…)."));
  const f = el("div","mz-form");
  const campo = (lab, val, ph) => { const l = el("label"); const i = el("input"); i.value = val || ""; if (ph) i.placeholder = ph; l.append(el("span",null,lab), i); f.append(l); return i; };
  const iC = campo("Código provincia (AX)", pre.provincia_cod, "13, 2A…"), iN = campo("Provincia", pre.provincia || "", "Nombre oficial"), iZ = campo("Zona comercial", "", "Opcional");
  dlg.append(f);
  const bts = el("div","fc-bts mz-bts");
  const no = el("button","btn small","Cancelar"); no.type = "button"; no.addEventListener("click", () => dlg.close());
  const ok = el("button","btn small primary","Añadir"); ok.type = "button";
  ok.addEventListener("click", async () => {
    const fila = { pais_cod:pre.pais_cod, pais:pa ? pa.pais : pre.pais_cod, provincia_cod:iC.value.trim().toUpperCase(), provincia:iN.value.trim(), zona_comercial:zonaTxt(iZ.value) };
    if (!fila.provincia_cod || !fila.provincia){ toast("Faltan el código y el nombre de la provincia"); return; }
    if (T.datos.some(x => x.pais_cod === fila.pais_cod && x.provincia_cod === fila.provincia_cod)){ toast("Esa provincia ya está en el maestro"); return; }
    const q = await cm().from("zonas_provincias").insert(fila);
    if (q.error){ toast("No se ha podido añadir: " + errTxt(q.error)); return; }
    T.datos.push(fila); toast("Añadida"); dlg.close(); render();
  });
  bts.append(no, ok); dlg.append(bts);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal(); (pre.provincia_cod ? iN : iC).focus();
}

// ---------- Excel: hojas «Zonas por provincia» y «Zonas por CP» ----------
const CAB_P = ["País (código)","País","Código provincia","Provincia","Zona comercial","Ventas 12 meses (€)"];
const CAB_C = ["País (código)","País","Prefijo CP","Descripción","Zona comercial"];
const comoTexto = (ws, n, cols) => { for (let i = 1; i < n; i++) for (const c of cols){ const a = XLSX.utils.encode_cell({ r:i, c }); if (ws[a]){ ws[a].t = "s"; ws[a].v = String(ws[a].v); } } };
const filtroAuto = (ws, n, m) => { ws["!autofilter"] = { ref:XLSX.utils.encode_range({ s:{ r:0, c:0 }, e:{ r:Math.max(n - 1, 0), c:m - 1 } }) }; };
async function exportar(){
  const uso = new Map((T.uso || []).map(u => [clave(u.pais_cod, u.provincia_cod), +u.importe || 0]));
  const orden = new Map(paises().map((p, i) => [p.cod, i])), nom = new Map(T.paises.map(p => [p.pais_cod, p.pais]));
  const o = (a, b, k) => (orden.get(a.pais_cod) ?? 99) - (orden.get(b.pais_cod) ?? 99) || a[k].localeCompare(b[k], "es", { numeric:true });
  const aP = [CAB_P, ...[...T.datos].sort((a, b) => o(a, b, "provincia_cod")).map(r => [r.pais_cod, r.pais, r.provincia_cod, r.provincia, r.zona_comercial || "", Math.round(uso.get(clave(r.pais_cod, r.provincia_cod)) || 0)])];
  const aC = [CAB_C, ...[...T.cp].sort((a, b) => o(a, b, "prefijo")).map(r => [r.pais_cod, nom.get(r.pais_cod) || r.pais_cod, r.prefijo, r.descripcion || "", r.zona_comercial || ""])];
  const wsP = sheet(aP, [14, 14, 16, 28, 24, 18]); comoTexto(wsP, aP.length, [0, 2]); filtroAuto(wsP, aP.length, CAB_P.length);
  for (let i = 1; i < aP.length; i++){ const a = XLSX.utils.encode_cell({ r:i, c:5 }); if (wsP[a]) wsP[a].z = "#,##0"; }
  const wsC = sheet(aC, [14, 14, 14, 28, 24]); comoTexto(wsC, aC.length, [0, 2]); filtroAuto(wsC, aC.length, CAB_C.length);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, wsP, "Zonas por provincia"); XLSX.utils.book_append_sheet(wb, wsC, "Zonas por CP");
  await saveXlsx(wb, `Zonas_comerciales_${stamp()}.xlsx`);
}
// Cabeceras de una hoja, buscadas por nombre (sin acentos ni mayúsculas)
function leerHoja(ws){
  const A = XLSX.utils.sheet_to_json(ws, { header:1, defval:null, raw:false });
  const hdr = (A[0] || []).map(x => norm(x));
  const col = (...ns) => hdr.findIndex(h => ns.some(n => h === n || h.startsWith(n)));
  return { A, hdr, col };
}
async function subir(file, inp){
  try{
    inp.disabled = true;
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array" });
    const nCP = wb.SheetNames.find(n => /\bcp\b|postal/i.test(n)), nP = wb.SheetNames.find(n => n !== nCP);
    const paisesNuevos = new Map(), filasP = [], filasC = [], avisos = []; let cambiosP = 0, nuevasP = 0, cambiosC = 0, nuevasC = 0, numericos = 0;
    const nomPais = new Map(T.paises.map(p => [p.pais_cod, p.pais]));
    const altaPais = (pc, nombre, metodo) => { if (!nomPais.has(pc) && !paisesNuevos.has(pc)) paisesNuevos.set(pc, { pais_cod:pc, pais:nombre || pc, metodo }); };
    // Provincias
    if (nP){
      const { A, hdr, col } = leerHoja(wb.Sheets[nP]);
      const cPc = col("pais (codigo)","pais_cod","cod. pais","codigo pais"), cP = hdr.findIndex(h => h === "pais"), cC = col("codigo provincia","provincia_cod","cod. provincia"),
        cN = hdr.findIndex(h => h === "provincia"), cZ = col("zona comercial","zona_comercial","zona");
      if (cPc >= 0 && cC >= 0 && cZ >= 0){
        const act = new Map(T.datos.map(r => [clave(r.pais_cod, r.provincia_cod), r])), vistos = new Set();
        for (let i = 1; i < A.length; i++){
          const R = A[i] || []; const pc = (Sx(R[cPc]) || "").toUpperCase(); let c = (Sx(R[cC]) || "").toUpperCase(); if (!pc || !c) continue;
          if (/^\d$/.test(c) && (pc === "ESP" || pc === "FR")) c = "0" + c;   // el Excel quita el cero: 1 → 01
          const k = clave(pc, c); if (vistos.has(k)) continue; vistos.add(k);
          const o = act.get(k), z = zonaTxt(Sx(R[cZ])), pais = (cP >= 0 ? Sx(R[cP]) : null) || nomPais.get(pc) || (o && o.pais);
          const nom = (cN >= 0 ? Sx(R[cN]) : null) || (o && o.provincia);
          if (!nom || !pais){ avisos.push(`provincia ${pc} ${c} sin nombre o sin país`); continue; }
          if (o && o.provincia === nom && (o.zona_comercial || null) === z) continue;
          if (o) cambiosP++; else nuevasP++;
          altaPais(pc, pais, "provincia"); filasP.push({ pais_cod:pc, pais, provincia_cod:c, provincia:nom, zona_comercial:z });
        }
      } else if (!nCP){ toast("El Excel necesita las columnas «País (código)», «Código provincia» y «Zona comercial» (descárgalo antes con «Exportar a Excel»)"); return; }
    }
    // Reglas de código postal
    if (nCP){
      const ws = wb.Sheets[nCP], { A, hdr, col } = leerHoja(ws);
      const cPc = col("pais (codigo)","pais_cod","cod. pais","codigo pais"), cP = hdr.findIndex(h => h === "pais"), cC = col("prefijo"), cD = col("descripcion"), cZ = col("zona comercial","zona_comercial","zona");
      if (cPc < 0 || cC < 0 || cZ < 0){ toast("La hoja «Zonas por CP» necesita las columnas «País (código)», «Prefijo CP» y «Zona comercial»"); return; }
      const act = new Map(T.cp.map(r => [clave(r.pais_cod, r.prefijo), r])), vistos = new Set();
      for (let i = 1; i < A.length; i++){
        const R = A[i] || []; const pc = (Sx(R[cPc]) || "").toUpperCase(), pre = cpNorm(Sx(R[cC])); if (!pc || !pre) continue;
        const celda = ws[XLSX.utils.encode_cell({ r:i, c:cC })]; if (celda && celda.t === "n") numericos++;
        const k = clave(pc, pre); if (vistos.has(k)) continue; vistos.add(k);
        const o = act.get(k), z = zonaTxt(Sx(R[cZ])), d = cD >= 0 ? (Sx(R[cD]) || null) : (o ? o.descripcion : null);
        if (o && (o.zona_comercial || null) === z && (o.descripcion || null) === d) continue;
        if (o) cambiosC++; else nuevasC++;
        altaPais(pc, (cP >= 0 ? Sx(R[cP]) : null), "cp"); filasC.push({ pais_cod:pc, prefijo:pre, descripcion:d, zona_comercial:z });
      }
    }
    if (!filasP.length && !filasC.length){ toast("El Excel no trae ningún cambio" + (avisos.length ? ` (${avisos.length} filas ignoradas)` : "")); return; }
    const txt = [filasP.length ? `Provincias: ${cambiosP} cambios y ${nuevasP} nuevas.` : "", filasC.length ? `Reglas de código postal: ${cambiosC} cambios y ${nuevasC} nuevas.` : "",
      paisesNuevos.size ? `Países nuevos: ${[...paisesNuevos.values()].map(p => `${p.pais} (${p.pais_cod}, ${p.metodo === "cp" ? "por código postal" : "por provincia"})`).join(", ")}.` : "",
      numericos ? `Atención: ${numericos} prefijos venían como número en el Excel y pueden haber perdido los ceros a la izquierda.` : "",
      avisos.length ? `Se ignoran ${avisos.length} filas: ${avisos.slice(0, 3).join("; ")}${avisos.length > 3 ? "…" : ""}.` : "",
      "Lo que no está en el Excel no se toca. ¿Continuar?"].filter(Boolean).join("\n\n");
    if (!confirm(txt)) return;
    if (paisesNuevos.size){ const r = await cm().from("zonas_paises").insert([...paisesNuevos.values()]); if (r.error) throw r.error; }
    if (filasP.length){ const r = await cm().from("zonas_provincias").upsert(filasP, { onConflict:"pais_cod,provincia_cod" }); if (r.error) throw r.error; }
    if (filasC.length){ const r = await cm().from("zonas_cp").upsert(filasC, { onConflict:"pais_cod,prefijo" }); if (r.error) throw r.error; }
    toast(`${filasP.length + filasC.length} filas guardadas`); recargar();
  } catch(e){ console.error(e); toast("No se ha podido cargar: " + errTxt(e)); }
  finally{ inp.disabled = false; inp.value = ""; }
}
