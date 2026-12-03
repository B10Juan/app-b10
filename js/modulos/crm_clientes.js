// APP B10 · Comercial › CRM › Tabla de clientes
// Maestro de clientes de AX: se sustituye subiendo el Excel «RevisionFichaDeClientes» (hoja «clientes»,
// títulos técnicos de AX en una de las primeras filas: ACCOUNTNUM, NAME…). Solo se guardan los campos acordados.
// Lo calculado (municipio por CP, provincia por código, descripción del plazo, móvil/contacto) sale de la vista
// comercial.clientes_v (migración 50). Permiso: «crm».
import { sb, ctx, render, cabecera, nivel, isAdmin } from "../app.js";
import { el, toast, ddMulti, sheet, saveXlsx, stamp } from "../util.js";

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

const T = { rows:null, loading:false, carga:null, cpInfo:null, plazos:null, q:"", ver:VER_MAX, f:{ grupo:[], prov:[], estado:[], aviso:[] } };
const AVISOS = ["Plazo sin descripción","Municipio a revisar","CP no encontrado","Provincia distinta del CP","Sin código postal"];
const fmtE = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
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
async function cargar(){
  T.loading = true;
  try{
    const out = [];
    for (let i = 0; ; i += 1000){
      const { data, error } = await cm().from("clientes_v").select("*").order("cliente_cod").range(i, i + 999);
      if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    const [c, f, p] = await Promise.all([
      sb.schema("core").from("cargas").select("fichero,cargado_en,filas,notas").eq("tipo","clientes_ax").order("cargado_en",{ ascending:false }).limit(1),
      cm().from("cp_fuente").select("*").maybeSingle(),
      cm().from("condiciones_pago").select("codigo,descripcion").order("codigo"),
    ]);
    T.carga = (c.data || [])[0] || null; T.cpInfo = f.data || null; T.plazos = p.data || [];
    for (const r of out) r._av = avisos(r);
    T.rows = out;
  } catch(e){ console.error(e); toast("No se ha podido cargar la tabla de clientes."); T.rows = T.rows || []; }
  T.loading = false; render();
}
const recargar = () => { T.rows = null; cargar(); };

// ---------------- Pantalla ----------------
export function renderCrmClientes(app){
  document.title = "CRM: tabla de clientes";
  cabecera(app, "Tabla de clientes", "Maestro de clientes de AX con los datos de contacto, condiciones de pago y entrega. Se actualiza subiendo el Excel de la ficha de clientes.", { txt:"Comercial › CRM" }, MOD);
  const box = el("div","pad crmc"); box.style.paddingBottom = "32px"; app.append(box);
  if (!T.rows){ if (!T.loading) cargar(); box.append(el("div","card empty","Cargando clientes…")); return; }
  const rr = () => render(), F = T.f;

  // Botones y estado de la última carga
  const top = el("div","ctrl crmc-top");
  const msg = el("span","hint crmc-msg");
  if (ed()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls,.xlsm"; inp.hidden = true;
    inp.addEventListener("change", () => { if (inp.files[0]) cargarFichero(inp.files[0], msg, inp); });
    const up = el("button","btn primary","Actualizar con Excel"); up.type = "button"; up.title = "Subir el Excel de la ficha de clientes de AX (hoja «clientes»). Se sustituyen todos los clientes."; up.addEventListener("click", () => inp.click());
    top.append(inp, up);
  }
  const pl = el("button","btn","Condiciones de pago"); pl.type = "button"; pl.title = "Tabla de códigos de condiciones de pago y su descripción"; pl.addEventListener("click", dlgPlazos); top.append(pl);
  if (isAdmin()){ const cpb = el("button","btn", T.cpInfo ? "Códigos postales (INE)" : "Cargar códigos postales (INE)"); cpb.type = "button";
    cpb.title = T.cpInfo ? `Tabla CP → municipio: ${T.cpInfo.filas} filas, periodo ${T.cpInfo.periodo}. Pulsa para volver a cargarla.` : "Carga la tabla del INE para calcular el municipio a partir del código postal";
    cpb.addEventListener("click", () => cargarCP(msg)); top.append(cpb); }
  const ex = el("button","btn","Exportar a Excel"); ex.type = "button"; ex.addEventListener("click", () => exportar()); top.append(ex);
  const info = el("span","hint"); info.textContent = T.carga ? `Última carga: ${fec(T.carga.cargado_en.slice(0,10))} · ${T.carga.fichero || ""} · ${T.carga.filas} clientes` : "Todavía no se ha cargado ningún fichero.";
  top.append(info, msg); box.append(top);
  if (!T.cpInfo) box.append(el("p","err-msg", isAdmin() ? "Falta la tabla de códigos postales del INE: pulsa «Cargar códigos postales (INE)» para que se calcule el municipio." : "Falta la tabla de códigos postales del INE (la carga un administrador): el municipio se toma de la localidad de AX."));
  if (!T.rows.length){ box.append(el("div","card empty", ed() ? "No hay clientes. Pulsa «Actualizar con Excel» y elige el fichero de la ficha de clientes de AX." : "No hay clientes cargados.")); return; }

  // Filtros
  const ctl = el("div","ctrl");
  const qd = el("div","fld"); const q = el("input"); q.type = "search"; q.placeholder = "Nombre, código, NIF, municipio, contacto, email…"; q.value = T.q; q.dataset.k = "crmc-q";
  q.addEventListener("input", () => { T.q = q.value; T.ver = VER_MAX; rr(); }); qd.append(el("span",null,"Buscar"), q); ctl.append(qd);
  const cuenta = (k) => { const m = new Map(); for (const r of T.rows){ const v = k(r) || "(sin dato)"; m.set(v, (m.get(v) || 0) + 1); } return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => ({ v, l:v, sub:n.toLocaleString("es-ES") })); };
  const dd = (id, lab, key, ops) => ddMulti(ctx.ui, "crmc-" + id, lab, ops, F[key], v => { F[key] = v; T.ver = VER_MAX; rr(); }, rr);
  ctl.append(dd("g","Grupo","grupo", cuenta(r => r.grupo)), dd("p","Provincia","prov", cuenta(r => r.provincia)),
    dd("e","Estado","estado", cuenta(estado)), dd("a","Avisos","aviso", AVISOS.map(a => ({ v:a, l:a, sub:T.rows.filter(r => r._av.includes(a)).length.toLocaleString("es-ES") }))));
  if (T.q || F.grupo.length || F.prov.length || F.estado.length || F.aviso.length){ const cl = el("button","btn small","Quitar filtros"); cl.type = "button";
    cl.addEventListener("click", () => { Object.assign(F, { grupo:[], prov:[], estado:[], aviso:[] }); T.q = ""; rr(); }); ctl.append(cl); }
  box.append(ctl);

  const qq = T.q.trim().toLowerCase();
  const L = T.rows.filter(r => (!F.grupo.length || F.grupo.includes(r.grupo || "(sin dato)")) && (!F.prov.length || F.prov.includes(r.provincia || "(sin dato)"))
    && (!F.estado.length || F.estado.includes(estado(r))) && (!F.aviso.length || F.aviso.some(a => r._av.includes(a)))
    && (!qq || [r.cliente_cod, r.nombre, r.nif, r.municipio, r.localidad, r.contacto, r.email, r.grupo, r.telefono, r.movil].join(" ").toLowerCase().includes(qq)));
  T._L = L;

  // KPIs
  const k = el("div","kpis"); const kp = (t, v, s, cl, fn) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s));
    if (fn){ d.classList.add("kclick"); d.addEventListener("click", fn); } return d; };
  const act = L.filter(r => !r.bloqueado).length, conG = L.filter(r => r.grupo).length;
  const sinPl = L.filter(r => r._av.includes("Plazo sin descripción")).length, rev = L.filter(r => r._av.some(a => a !== "Plazo sin descripción")).length;
  const filtraAv = a => () => { F.aviso = F.aviso.length === a.length && a.every(x => F.aviso.includes(x)) ? [] : [...a]; rr(); };
  k.append(kp("Clientes", L.length.toLocaleString("es-ES"), `${act.toLocaleString("es-ES")} activos · ${(L.length - act).toLocaleString("es-ES")} bloqueados`),
    kp("Con grupo de tiendas", conG.toLocaleString("es-ES"), `${new Set(L.map(r => r.grupo).filter(Boolean)).size} grupos`),
    kp("Plazo sin descripción", sinPl.toLocaleString("es-ES"), sinPl ? "completa la tabla de condiciones de pago · pulsa para verlos" : "todos con descripción", sinPl ? "warn" : "", sinPl ? filtraAv(["Plazo sin descripción"]) : null),
    kp("Dirección a revisar", rev.toLocaleString("es-ES"), rev ? "CP no encontrado, municipio dudoso o provincia distinta · pulsa para verlos" : "ninguna", rev ? "warn" : "", rev ? filtraAv(AVISOS.filter(a => a !== "Plazo sin descripción")) : null));
  box.append(k);

  // Tabla
  const w = el("div","tblwrap crmc-wrap"); const t = el("table","tbl crmc-tbl");
  const th = el("thead"), hr = el("tr");
  const COLS = [["Código","l"],["Nombre","l"],["NIF","l"],["Grupo","l"],["Municipio","l"],["Provincia","l"],["Teléfono","l"],["Móvil","l"],["Contacto","l"],["Correo","l"],["Cond. pago","l"],["Forma pago","l"],["Entrega","l"],["Límite crédito","n"]];
  for (const [h, c] of COLS) hr.append(el("th", c, h)); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const r of L.slice(0, T.ver)){
    const tr = el("tr", r.bloqueado ? "crmc-bloq" : ""); tr.title = "Ver la ficha del cliente"; tr.addEventListener("click", () => ficha(r));
    const nom = el("td","l"); nom.append(el("b",null,r.nombre || "—")); if (r.bloqueado) nom.append(" ", el("span","tag neutral","bloqueado"));
    if (r._av.length){ const s = el("span","tag warn","!"); s.title = r._av.join(" · "); nom.append(" ", s); }
    const mun = el("td","l", r.municipio || ""); if (r.municipio && r.municipio_origen && r.municipio_origen !== "INE") mun.title = r.municipio_origen;
    const pl = el("td","l", r.cond_pago_desc || (r.cond_pago ? r.cond_pago : "")); if (r.cond_pago && !r.cond_pago_desc){ pl.classList.add("crmc-falta"); pl.title = "Código sin descripción en la tabla de condiciones de pago"; }
    tr.append(el("td","l",r.cliente_cod), nom, el("td","l",r.nif || ""), el("td","l",r.grupo || ""), mun, el("td","l",r.provincia || (r.es_espana ? "" : r.pais || "")),
      el("td","l",r.telefono || ""), el("td","l",r.movil || ""), el("td","l",r.contacto || ""), el("td","l crmc-mail",r.email || ""), pl,
      el("td","l",r.forma_pago || ""), el("td","l",r.cond_entrega || ""), el("td","n",fmtE(+r.limite_credito)));
    tb.append(tr);
  }
  if (!L.length){ const tr = el("tr"); const td = el("td","empty","Ningún cliente con estos filtros."); td.colSpan = COLS.length; tr.append(td); tb.append(tr); }
  t.append(tb); w.append(t); box.append(w);
  if (L.length > T.ver){ const m = el("button","btn","Ver más (" + (L.length - T.ver).toLocaleString("es-ES") + " clientes más)"); m.type = "button"; m.addEventListener("click", () => { T.ver += 1000; rr(); }); box.append(m); }
  box.append(el("p","hint","Pulsa un cliente para ver su ficha. El municipio se calcula con el código postal (tabla del INE); si el CP tiene varios municipios se elige el que coincide con la localidad de AX y, si ninguno coincide, se marca para revisar. La provincia sale del código de provincia de AX (o del CP si falta). El móvil y el contacto se separan del campo «Teléfono móvil» de AX. «NOGRUPO» se trata como sin grupo."));
}

// ---------------- Ficha del cliente ----------------
function ficha(r){
  let dlg = document.getElementById("dlgCrmCli"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg crmc-ficha"); dlg.id = "dlgCrmCli"; document.body.append(dlg);
  const cab = el("div","fc-cab"); const tit = el("div"); tit.append(el("h2",null,r.nombre || r.cliente_cod), el("p","sub",`Cliente ${r.cliente_cod}${r.grupo ? " · grupo " + r.grupo : ""} · ${estado(r)}`));
  const cerrar = el("button","btn small","Cerrar"); cerrar.type = "button"; cerrar.addEventListener("click", () => dlg.close()); cab.append(tit, cerrar); dlg.append(cab);
  if (r._av.length) dlg.append(el("p","err-msg", "A revisar: " + r._av.join(" · ")));
  const sec = (titulo, filas) => { dlg.append(el("h3",null,titulo)); const t = el("table","tbl crmc-fic"); const b = el("tbody");
    for (const [k, v, nota] of filas){ const tr = el("tr"); const td = el("td","l", v == null || v === "" ? "—" : String(v)); if (nota){ td.append(" "); td.append(el("small",null,nota)); } tr.append(el("th","l",k), td); b.append(tr); }
    t.append(b); dlg.append(t); };
  sec("Empresa", [["Nombre", r.nombre], ["NIF", r.nif], ["Divisa", r.divisa], ["Grupo de tiendas", r.grupo || "sin grupo"], ["Grupo de impuestos", r.grupo_impuestos]]);
  sec("Dirección", [["Dirección (AX)", r.direccion], ["Calle", r.calle], ["Código postal", r.cp], ["Municipio", r.municipio, r.municipio_origen && r.municipio_origen !== "INE" ? "(" + r.municipio_origen + ")" : ""],
    ["Localidad (AX)", r.localidad], ["Provincia", r.provincia, r.provincia_origen === "prefijo del CP" ? "(sacada del CP)" : r.provincia_distinta_cp ? "(no coincide con el CP)" : ""],
    ["Comunidad autónoma", r.comunidad], ["País", r.pais]]);
  sec("Contacto", [["Teléfono", r.telefono], ["Teléfono auxiliar", r.telefono_aux], ["Móvil", r.movil], ["Contacto", r.contacto], ["Móvil en AX (original)", r.movil_ax], ["Correo electrónico", r.email], ["Dirección de Internet", r.url]]);
  sec("Condiciones", [["Condiciones de pago", r.cond_pago_desc || "", r.cond_pago ? "(código " + r.cond_pago + (r.cond_pago_desc ? "" : ", sin descripción") + ")" : ""], ["Forma de pago", r.forma_pago],
    ["Condiciones de entrega", r.cond_entrega], ["Límite de crédito", fmtE(+r.limite_credito)], ["Cod_CYC", r.cod_cyc]]);
  dlg.addEventListener("close", () => dlg.remove()); dlg.showModal(); cerrar.focus();
}

// ---------------- Exportar ----------------
function exportar(){
  const L = T._L || T.rows || [];
  const H = ["Cuenta de cliente","Nombre","NIF","Grupo de tiendas","Estado","Dirección","Calle","Código postal","Municipio","Origen del municipio","Localidad AX","Provincia","Comunidad","País",
    "Teléfono","Teléfono auxiliar","Móvil","Contacto","Móvil AX (original)","Correo electrónico","Dirección de Internet","Cond. pago (código)","Condiciones de pago","Forma de pago","Condiciones de entrega",
    "Grupo de impuestos","Divisa","Límite de crédito","Cod_CYC","Avisos"];
  const A = [H, ...L.map(r => [r.cliente_cod, r.nombre, r.nif, r.grupo, estado(r), r.direccion, r.calle, r.cp, r.municipio, r.municipio_origen, r.localidad, r.provincia, r.comunidad, r.pais,
    r.telefono, r.telefono_aux, r.movil, r.contacto, r.movil_ax, r.email, r.url, r.cond_pago, r.cond_pago_desc, r.forma_pago, r.cond_entrega, r.grupo_impuestos, r.divisa,
    r.limite_credito == null ? "" : +r.limite_credito, r.cod_cyc, r._av.join(" · ")].map(v => v ?? ""))];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, sheet(A, [10,38,12,12,10,40,30,8,24,24,20,18,8,6,13,10,14,20,22,30,24,10,22,13,10,10,6,13,12,30]), "Clientes");
  saveXlsx(wb, `Tabla_clientes_${stamp()}.xlsx`);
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
  const set = t => { msg.textContent = t; };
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
    set(`Hecho: ${rows.length.toLocaleString("es-ES")} clientes cargados.`); toast("Tabla de clientes actualizada"); recargar();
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
      inp.addEventListener("change", () => { if (inp.files[0]) subirPlazos(inp.files[0], inp, pinta); });
      const up = el("button","btn small","Actualizar con Excel"); up.type = "button"; up.title = "Excel con dos columnas: código y descripción (primera fila de títulos). Añade los nuevos y actualiza los existentes."; up.addEventListener("click", () => inp.click());
      bts.append(inp, up);
    }
    const cerrar = el("button","btn small","Cerrar"); cerrar.type = "button"; cerrar.addEventListener("click", () => dlg.close()); bts.append(cerrar);
    cab.append(tit, bts); dlg.append(cab);
    const uso = new Map(); for (const r of (T.rows || [])) if (r.cond_pago) uso.set(r.cond_pago, (uso.get(r.cond_pago) || 0) + 1);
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
          toast("Guardado"); T.plazos = d ? [...T.plazos.filter(x => x.codigo !== p.codigo), { codigo:p.codigo, descripcion:d }] : T.plazos.filter(x => x.codigo !== p.codigo); T.rows = null; });
        tdD.append(ip); }
      else tdD.textContent = p.descripcion || "—";
      tr.append(el("td","l", p.codigo), tdD, el("td","n", p.n ? p.n.toLocaleString("es-ES") : ""));
      b.append(tr);
    }
    t.append(b); w.append(t); dlg.append(w);
    dlg.append(el("p","hint", "Los cambios se aplican a todos los clientes sin volver a cargar su fichero." + (ed() ? " Para quitar una descripción, borra el texto." : "")));
  };
  pinta();
  dlg.addEventListener("close", () => { dlg.remove(); if (!T.rows) cargar(); });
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
    toast(`${filas.length} condiciones de pago guardadas`); T.rows = null; pinta();
  } catch(e){ console.error(e); toast("No se ha podido cargar: " + (e.message || "error")); }
  finally{ inp.disabled = false; inp.value = ""; }
}

// ---------------- Tabla CP → municipio (INE) ----------------
async function cargarCP(msg){
  if (!confirm("Se cargará la tabla de códigos postales y municipios del INE (unas 14.000 filas, «spain-postal-codes» 1.0.1, datos INE CC BY 4.0) y sustituirá la actual. ¿Continuar?")) return;
  const set = t => { msg.textContent = t; };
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
