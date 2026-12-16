// APP B10 · Comercial › Maestro datos
// Tablas maestras comerciales que completa el equipo y que usan los análisis.
// Pestaña «Zonas comerciales»: por país, cada código de provincia de AX (el de la dirección de entrega de los pedidos)
// con su nombre oficial y la zona comercial que agrupa provincias. La zona es el filtro «Zona comercial» del
// análisis de la demanda. Precargadas España (INE) y Francia (INSEE); se pueden añadir países y provincias.
// Datos: comercial.zonas_provincias y comercial.zonas_uso() (ventas de los últimos 12 meses) — migración 65.
import { sb, render, cabecera, nivel } from "../app.js";
import { el, toast, sheet, saveXlsx, stamp } from "../util.js";

const MOD = "maestro_comercial";
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const T = { datos:null, uso:null, usoErr:null, loading:false, error:null, tab:"zonas", pais:null, vista:"lista", q:"", sinZona:false, tog:new Map() };

const eur = v => v == null || !isFinite(v) ? "" : Math.round(v).toLocaleString("es-ES") + " €";
const pct = v => v == null || !isFinite(v) ? "" : (v * 100).toLocaleString("es-ES", { minimumFractionDigits:1, maximumFractionDigits:1 }) + " %";
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
const norm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const Sx = v => { if (v == null) return null; const s = String(v).trim(); return s && s !== "nan" && !/^#(N\/D|N\/A|¡?REF!|VALOR!|VALUE!)/i.test(s) ? s : null; };
const clave = (p, c) => p + "|" + c;
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ");
const faltaMig = e => /zonas_provincias|zonas_uso|does not exist|schema cache/i.test(errTxt(e));

async function cargar(){
  T.loading = true; T.error = null;
  try{
    const [z, u] = await Promise.all([
      cm().from("zonas_provincias").select("pais_cod,pais,provincia_cod,provincia,zona_comercial,actualizado_en").order("pais_cod").order("provincia_cod").limit(5000),
      cm().rpc("zonas_uso", {}),
    ]);
    if (z.error) throw z.error;
    T.datos = z.data || [];
    if (u.error){ console.warn(u.error); T.uso = []; T.usoErr = errTxt(u.error); } else { T.uso = u.data || []; T.usoErr = null; }
  } catch(e){ console.error(e); T.error = e; T.datos = null; }
  T.loading = false; render();
}
const recargar = () => { T.datos = null; T.uso = null; render(); };

// Países del maestro (más los que tienen ventas pero ninguna provincia en el maestro no se listan: se avisa en su país)
function paises(){
  const m = new Map();
  for (const r of T.datos) if (!m.has(r.pais_cod)) m.set(r.pais_cod, { cod:r.pais_cod, nombre:r.pais, imp:0 });
  for (const u of T.uso || []) if (m.has(u.pais_cod)) m.get(u.pais_cod).imp += +u.importe || 0;
  return [...m.values()].sort((a, b) => b.imp - a.imp || a.nombre.localeCompare(b.nombre, "es"));
}

// ================= Pantalla =================
export function renderMaestro(app){
  document.title = "Comercial: maestro datos";
  cabecera(app, "Maestro datos", "Tablas maestras comerciales que completa el equipo y que usan los análisis de la app.", { txt:"Comercial" }, MOD);
  const box = el("div","pad mz"); box.style.paddingBottom = "32px"; app.append(box);

  const nav = el("nav","tabs");
  for (const [k, t] of [["zonas","Zonas comerciales"]]){
    const a = el("a",null,t); a.href = "#maestro-comercial"; if (T.tab === k) a.setAttribute("aria-current","page");
    a.addEventListener("click", e => { e.preventDefault(); T.tab = k; render(); }); nav.append(a);
  }
  box.append(nav);

  if (T.error){ box.append(el("p","err-msg", faltaMig(T.error) ? "Falta ejecutar en Supabase la migración 65 (65_comercial_maestro_zonas.sql)." : "No se han podido leer los datos: " + errTxt(T.error))); return; }
  if (!T.datos){ if (!T.loading) cargar(); box.append(el("div","card empty","Cargando…")); return; }
  tabZonas(box);
}

// ================= Zonas comerciales =================
function tabZonas(box){
  const P = paises();
  if (!T.pais || !P.some(p => p.cod === T.pais)) T.pais = (P.find(p => p.cod === "FR") || P[0] || {}).cod || null;

  // Cabecera: país, vista, búsqueda y acciones
  const top = el("div","ctrl mz-top");
  const sp = el("div","seg"); sp.title = "País";
  for (const p of P){ const b = el("button",null,p.nombre); b.type = "button"; b.setAttribute("aria-pressed", String(p.cod === T.pais)); b.addEventListener("click", () => { T.pais = p.cod; render(); }); sp.append(b); }
  top.append(sp);
  const sv = el("div","seg"); sv.title = "Ver la lista de provincias o agrupada por zona comercial";
  for (const [k, t] of [["lista","Lista"],["zona","Por zona"]]){ const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(T.vista === k)); b.addEventListener("click", () => { T.vista = k; render(); }); sv.append(b); }
  top.append(sv);
  const q = el("input"); q.type = "search"; q.placeholder = "Código, provincia o zona"; q.value = T.q; q.dataset.k = "mz-q"; q.className = "mz-q";
  q.addEventListener("input", () => { T.q = q.value; render(); }); top.append(q);
  const lb = el("label","chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = T.sinZona; cb.addEventListener("change", () => { T.sinZona = cb.checked; render(); });
  lb.append(cb, document.createTextNode(" Solo sin zona")); top.append(lb);
  const acc = el("div","acc");
  const ex = el("button","btn small","Exportar a Excel"); ex.type = "button"; ex.title = "Todas las provincias de todos los países, para revisar o rellenar las zonas y volver a subirlo"; ex.addEventListener("click", exportar); acc.append(ex);
  if (ed()){
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xls"; inp.hidden = true;
    inp.addEventListener("change", () => { if (inp.files[0]) subir(inp.files[0], inp); });
    const up = el("button","btn small","Actualizar con Excel"); up.type = "button"; up.title = "Excel con las columnas «País (código)», «País», «Código provincia», «Provincia» y «Zona comercial» (el mismo formato que «Exportar a Excel»). Añade las nuevas y actualiza las existentes."; up.addEventListener("click", () => inp.click());
    const nu = el("button","btn small primary","＋ Añadir provincia"); nu.type = "button"; nu.title = "Añadir una provincia (o un país nuevo)"; nu.addEventListener("click", () => dlgNueva({ pais_cod:T.pais }));
    acc.append(inp, up, nu);
  }
  top.append(acc); box.append(top);
  if (!T.pais){ box.append(el("div","card empty","No hay provincias en el maestro.")); return; }

  // Filas del país con sus ventas de los últimos 12 meses
  const uso = new Map((T.uso || []).filter(u => u.pais_cod === T.pais).map(u => [u.provincia_cod, u]));
  const filas = T.datos.filter(r => r.pais_cod === T.pais).map(r => ({ ...r, imp: uso.has(r.provincia_cod) ? +uso.get(r.provincia_cod).importe : 0 }));
  const enMaestro = new Set(filas.map(r => r.provincia_cod));
  const huerf = [...uso.values()].filter(u => !enMaestro.has(u.provincia_cod)).sort((a, b) => +b.importe - +a.importe);
  const totPais = [...uso.values()].reduce((s, u) => s + (+u.importe || 0), 0);
  const conZona = filas.filter(r => r.zona_comercial), zonas = [...new Set(conZona.map(r => r.zona_comercial))].sort((a, b) => a.localeCompare(b, "es", { numeric:true }));
  const impCon = conZona.reduce((s, r) => s + r.imp, 0), impSin = totPais - impCon;
  const hayUso = !T.usoErr && (T.uso || []).length > 0;
  const u0 = (T.uso || [])[0];

  // KPIs
  const k = el("div","kpis");
  const kp = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  k.append(kp("Provincias", filas.length.toLocaleString("es-ES"), `${conZona.length} con zona · ${filas.length - conZona.length} sin zona`),
    kp("Zonas comerciales", zonas.length.toLocaleString("es-ES"), zonas.length ? zonas.slice(0, 4).join(", ") + (zonas.length > 4 ? "…" : "") : "todavía ninguna"));
  if (hayUso) k.append(kp("Ventas con zona (12 meses)", eur(impCon), totPais ? pct(impCon / totPais) + " de " + eur(totPais) : ""),
    kp("Ventas sin zona (12 meses)", eur(impSin), totPais ? pct(impSin / totPais) + (huerf.length ? " · incluye códigos fuera del maestro" : "") : "", impSin > 0.5 ? "warn" : ""));
  box.append(k);

  // Avisos: códigos que usan los pedidos y no están en el maestro (o pedidos sin código de provincia)
  if (huerf.length){
    const c = el("div","card mz-aviso");
    c.append(el("h3",null,"Códigos de AX sin provincia en el maestro"),
      el("p","hint","Pedidos de los últimos 12 meses con este país de entrega cuyo código de provincia no está en el maestro: salen como «(sin zona)» en la demanda. Si el código es válido, añádelo; si falta o está mal, hay que corregir la dirección de entrega en AX."));
    const t = el("table","tbl mz-tbl"), h = el("tr");
    for (const [x, c2] of [["Código AX","l"],["Nombre en AX","l"],["Líneas","n"],["Ventas 12 meses","n"],["",""]]) h.append(el("th", c2, x));
    const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
    for (const u of huerf){
      const tr = el("tr"); const a = el("td");
      if (ed() && u.provincia_cod){ const bt = el("button","btn small","Añadir"); bt.type = "button"; bt.addEventListener("click", () => dlgNueva({ pais_cod:T.pais, provincia_cod:u.provincia_cod, provincia:u.provincia_ax })); a.append(bt); }
      tr.append(el("td","l", u.provincia_cod || "(vacío)"), el("td","l", u.provincia_ax || ""), el("td","n", (+u.lineas).toLocaleString("es-ES")), el("td","n", eur(+u.importe)), a); b.append(tr);
    }
    t.append(b); const w = el("div","tblwrap mz-wrap"); w.append(t); c.append(w); box.append(c);
  }

  // Tabla
  const qq = norm(T.q.trim());
  const vis = filas.filter(r => (!T.sinZona || !r.zona_comercial) && (!qq || norm(r.provincia_cod + " " + r.provincia + " " + (r.zona_comercial || "")).includes(qq)));
  if (!vis.length){ box.append(el("div","card empty","Ninguna provincia con esos filtros.")); }
  else if (T.vista === "lista") box.append(tabla(vis.sort((a, b) => a.provincia_cod.localeCompare(b.provincia_cod, "es", { numeric:true })), totPais, hayUso, zonas, null));
  else {
    const g = new Map(); for (const r of vis){ const z = r.zona_comercial || ""; if (!g.has(z)) g.set(z, []); g.get(z).push(r); }
    const grupos = [...g.entries()].map(([z, xs]) => ({ z, xs:xs.sort((a, b) => b.imp - a.imp || a.provincia_cod.localeCompare(b.provincia_cod, "es", { numeric:true })), imp:xs.reduce((s, r) => s + r.imp, 0) }))
      .sort((a, b) => (a.z === "") - (b.z === "") || b.imp - a.imp || a.z.localeCompare(b.z, "es"));
    const bar = el("div","ctrl");
    const todo = abierto => () => { for (const x of grupos) T.tog.set(T.pais + "|" + x.z, abierto); render(); };
    const b1 = el("button","btn small","Desplegar todo"); b1.type = "button"; b1.addEventListener("click", todo(true));
    const b2 = el("button","btn small","Agrupar todo"); b2.type = "button"; b2.addEventListener("click", todo(false));
    bar.append(b1, b2); box.append(bar);
    box.append(tabla(null, totPais, hayUso, zonas, grupos));
  }

  box.append(el("p","hint",
    "La zona comercial agrupa provincias y es el filtro «Zona comercial» del análisis de la demanda, que va por la provincia de entrega del pedido (país + código de provincia de AX). " +
    "Escribe la zona en cada provincia (se guarda al salir de la casilla; para quitarla, borra el texto) o hazlo en Excel con «Exportar a Excel» y «Actualizar con Excel». " +
    "Los nombres son los oficiales (INE para España, INSEE para Francia) y se pueden cambiar. " +
    (hayUso ? `Ventas: pedidos del ${fec(u0.desde)} al ${fec(u0.hasta)} (12 meses hasta el último pedido cargado), en euros sin IVA.` : T.usoErr ? "No se han podido leer las ventas: " + T.usoErr : "")));
}

// Tabla de provincias: lista plana (filas) o agrupada por zona (grupos plegables)
function tabla(filas, totPais, hayUso, zonas, grupos){
  const w = el("div","tblwrap mz-wrap"); const t = el("table","tbl mz-tbl"), h = el("tr");
  const cols = [["Código","l"],["Provincia","l"],["Zona comercial","l"]]; if (hayUso) cols.push(["Ventas 12 meses","n"],["% país","n"]); if (ed()) cols.push(["",""]);
  for (const [x, c] of cols) h.append(el("th", c, x));
  const hd = el("thead"); hd.append(h); t.append(hd); const b = el("tbody");
  // Lista de zonas ya usadas para autocompletar (mismo nombre exacto = misma zona)
  const dl = el("datalist"); dl.id = "mz-zonas"; for (const z of zonas) dl.append(new Option(z)); w.append(dl);
  const fila = r => {
    const tr = el("tr", r.zona_comercial ? "" : "mz-sin");
    const tdN = el("td","l"), tdZ = el("td","l");
    if (ed()){
      const ipN = el("input"); ipN.className = "mz-ip"; ipN.value = r.provincia; ipN.dataset.k = "mzn-" + clave(r.pais_cod, r.provincia_cod);
      ipN.addEventListener("change", () => { const v = ipN.value.trim(); if (!v){ ipN.value = r.provincia; toast("La provincia necesita un nombre"); return; } guardar(r, { provincia:v }); });
      const ipZ = el("input"); ipZ.className = "mz-ip"; ipZ.value = r.zona_comercial || ""; ipZ.placeholder = "Sin zona"; ipZ.setAttribute("list","mz-zonas"); ipZ.dataset.k = "mzz-" + clave(r.pais_cod, r.provincia_cod);
      ipZ.addEventListener("change", () => guardar(r, { zona_comercial:ipZ.value.trim().replace(/\s+/g, " ") || null }));
      tdN.append(ipN); tdZ.append(ipZ);
    } else { tdN.textContent = r.provincia; tdZ.textContent = r.zona_comercial || "—"; }
    tr.append(el("td","l mz-cod", r.provincia_cod), tdN, tdZ);
    if (hayUso) tr.append(el("td","n", r.imp ? eur(r.imp) : ""), el("td","n", r.imp && totPais ? pct(r.imp / totPais) : ""));
    if (ed()){ const td = el("td"); const x = el("button","btn small mz-del","✕"); x.type = "button"; x.title = "Quitar esta provincia del maestro";
      x.addEventListener("click", () => borrar(r)); td.append(x); tr.append(td); }
    b.append(tr);
  };
  if (filas) filas.forEach(fila);
  else for (const g of grupos){
    const k = T.pais + "|" + g.z, open = T.tog.has(k) ? T.tog.get(k) : g.z === "";
    const tr = el("tr","mz-gcab"); tr.title = open ? "Agrupar" : "Desplegar"; tr.addEventListener("click", () => { T.tog.set(k, !open); render(); });
    const td0 = el("td","l"); td0.colSpan = 3; td0.append(el("span","chev", open ? "▾" : "▸"), el("b",null, g.z || "(sin zona)"), el("span","mz-n", ` · ${g.xs.length} ${g.xs.length === 1 ? "provincia" : "provincias"}`));
    tr.append(td0); if (hayUso) tr.append(el("td","n", eur(g.imp)), el("td","n", totPais ? pct(g.imp / totPais) : "")); if (ed()) tr.append(el("td"));
    b.append(tr); if (open) g.xs.forEach(fila);
  }
  t.append(b); w.append(t); return w;
}

async function guardar(r, cambio){
  const q = await cm().from("zonas_provincias").update(cambio).eq("pais_cod", r.pais_cod).eq("provincia_cod", r.provincia_cod);
  if (q.error){ toast("No se ha podido guardar: " + errTxt(q.error)); return; }
  Object.assign(r, cambio); const o = T.datos.find(x => x.pais_cod === r.pais_cod && x.provincia_cod === r.provincia_cod); if (o) Object.assign(o, cambio);
  toast("Guardado"); render();
}
async function borrar(r){
  if (!confirm(`¿Quitar ${r.provincia} (${r.provincia_cod}) del maestro? Sus pedidos saldrán como «(sin zona)».`)) return;
  const q = await cm().from("zonas_provincias").delete().eq("pais_cod", r.pais_cod).eq("provincia_cod", r.provincia_cod);
  if (q.error){ toast("No se ha podido quitar: " + errTxt(q.error)); return; }
  T.datos = T.datos.filter(x => !(x.pais_cod === r.pais_cod && x.provincia_cod === r.provincia_cod)); toast("Quitada"); render();
}

// Alta de una provincia (o de un país nuevo: basta con escribir su código de AX y su nombre)
function dlgNueva(pre){
  let dlg = document.getElementById("dlgMzNueva"); if (dlg) dlg.remove();
  dlg = el("dialog","crm-dlg mz-dlg"); dlg.id = "dlgMzNueva"; document.body.append(dlg);
  const P = paises(), pp = P.find(p => p.cod === pre.pais_cod);
  dlg.append(el("h2",null,"Añadir provincia"), el("p","sub","El país y el código tienen que ser los de AX en la dirección de entrega del pedido (p. ej. ESP y 46, FR y 13, PT…)."));
  const f = el("div","mz-form");
  const campo = (lab, val, ph) => { const l = el("label"); const i = el("input"); i.value = val || ""; if (ph) i.placeholder = ph; l.append(el("span",null,lab), i); f.append(l); return i; };
  const iPc = campo("País (código de AX)", pre.pais_cod, "ESP, FR, PT…"), iP = campo("País", pp ? pp.nombre : "", "Francia");
  const iC = campo("Código provincia (AX)", pre.provincia_cod, "13, 2A…"), iN = campo("Provincia", pre.provincia || "", "Nombre oficial"), iZ = campo("Zona comercial", "", "Opcional");
  iPc.addEventListener("change", () => { const x = P.find(p => p.cod === iPc.value.trim().toUpperCase()); if (x) iP.value = x.nombre; });
  dlg.append(f);
  const bts = el("div","fc-bts mz-bts");
  const no = el("button","btn small","Cancelar"); no.type = "button"; no.addEventListener("click", () => dlg.close());
  const ok = el("button","btn small primary","Añadir"); ok.type = "button";
  ok.addEventListener("click", async () => {
    const fila = { pais_cod:iPc.value.trim().toUpperCase(), pais:iP.value.trim(), provincia_cod:iC.value.trim().toUpperCase(), provincia:iN.value.trim(), zona_comercial:iZ.value.trim() || null };
    if (!fila.pais_cod || !fila.pais || !fila.provincia_cod || !fila.provincia){ toast("Faltan datos: país, código y nombre de la provincia"); return; }
    if (T.datos.some(x => x.pais_cod === fila.pais_cod && x.provincia_cod === fila.provincia_cod)){ toast("Esa provincia ya está en el maestro"); return; }
    const q = await cm().from("zonas_provincias").insert(fila);
    if (q.error){ toast("No se ha podido añadir: " + errTxt(q.error)); return; }
    T.datos.push(fila); T.pais = fila.pais_cod; toast("Añadida"); dlg.close(); render();
  });
  bts.append(no, ok); dlg.append(bts);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal(); (pre.provincia_cod ? iN : iC).focus();
}

// ---------- Excel ----------
const CAB = ["País (código)","País","Código provincia","Provincia","Zona comercial","Ventas 12 meses (€)"];
async function exportar(){
  const uso = new Map((T.uso || []).map(u => [clave(u.pais_cod, u.provincia_cod), +u.importe || 0]));
  const orden = new Map(paises().map((p, i) => [p.cod, i]));
  const xs = [...T.datos].sort((a, b) => (orden.get(a.pais_cod) ?? 99) - (orden.get(b.pais_cod) ?? 99) || a.provincia_cod.localeCompare(b.provincia_cod, "es", { numeric:true }));
  const aoa = [CAB, ...xs.map(r => [r.pais_cod, r.pais, r.provincia_cod, r.provincia, r.zona_comercial || "", Math.round(uso.get(clave(r.pais_cod, r.provincia_cod)) || 0)])];
  const ws = sheet(aoa, [14, 14, 16, 28, 24, 18]);
  // Códigos como texto (para no perder los ceros: 01, 02…) e importes con separador de miles
  for (let i = 1; i < aoa.length; i++){ for (const c of [0, 2]){ const a = XLSX.utils.encode_cell({ r:i, c }); if (ws[a]){ ws[a].t = "s"; ws[a].v = String(ws[a].v); } }
    const a5 = XLSX.utils.encode_cell({ r:i, c:5 }); if (ws[a5]) ws[a5].z = "#,##0"; }
  ws["!autofilter"] = { ref:XLSX.utils.encode_range({ s:{ r:0, c:0 }, e:{ r:aoa.length - 1, c:CAB.length - 1 } }) };
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Zonas comerciales");
  await saveXlsx(wb, `Zonas_comerciales_${stamp()}.xlsx`);
}
async function subir(file, inp){
  try{
    inp.disabled = true;
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array" });
    const ws = wb.Sheets[wb.SheetNames[0]]; const A = XLSX.utils.sheet_to_json(ws, { header:1, defval:null, raw:false });
    const hdr = (A[0] || []).map(x => norm(x));
    const col = (...ns) => hdr.findIndex(h => ns.some(n => h === n || h.startsWith(n)));
    const cPc = col("pais (codigo)","pais_cod","cod. pais","codigo pais"), cP = hdr.findIndex(h => h === "pais"), cC = col("codigo provincia","provincia_cod","cod. provincia"),
      cN = hdr.findIndex(h => h === "provincia"), cZ = col("zona comercial","zona_comercial","zona");
    if (cPc < 0 || cC < 0 || cZ < 0){ toast("El Excel necesita las columnas «País (código)», «Código provincia» y «Zona comercial» (descárgalo antes con «Exportar a Excel»)"); return; }
    const act = new Map(T.datos.map(r => [clave(r.pais_cod, r.provincia_cod), r]));
    const filas = [], nuevas = [], sinNombre = [], vistos = new Set(); let cambios = 0, rellenos = 0;
    for (let i = 1; i < A.length; i++){
      const R = A[i] || []; const pc = (Sx(R[cPc]) || "").toUpperCase(); let c = (Sx(R[cC]) || "").toUpperCase(); if (!pc || !c) continue;
      if (/^\d$/.test(c) && (pc === "ESP" || pc === "FR")){ c = "0" + c; rellenos++; }   // el Excel quita el cero: 1 → 01
      const k = clave(pc, c); if (vistos.has(k)) continue; vistos.add(k);
      const o = act.get(k), z = (Sx(R[cZ]) || "").replace(/\s+/g, " ") || null;
      const nom = (cN >= 0 ? Sx(R[cN]) : null) || (o && o.provincia), pais = (cP >= 0 ? Sx(R[cP]) : null) || (o && o.pais) || (T.datos.find(x => x.pais_cod === pc) || {}).pais;
      if (!nom || !pais){ sinNombre.push(pc + " " + c); continue; }
      if (o && o.provincia === nom && (o.zona_comercial || null) === z && o.pais === pais) continue;
      if (!o) nuevas.push(pc + " " + c); else cambios++;
      filas.push({ pais_cod:pc, pais, provincia_cod:c, provincia:nom, zona_comercial:z });
    }
    if (!filas.length){ toast(sinNombre.length ? `Sin cambios. ${sinNombre.length} filas nuevas sin país o nombre de provincia: ${sinNombre.slice(0,3).join(", ")}…` : "El Excel no trae ningún cambio"); return; }
    const txt = `Se actualizarán ${cambios} provincias` + (nuevas.length ? ` y se añadirán ${nuevas.length} nuevas (${nuevas.slice(0,5).join(", ")}${nuevas.length > 5 ? "…" : ""})` : "") + "." +
      (rellenos ? ` ${rellenos} códigos de un dígito se han completado con un cero delante (1 → 01).` : "") +
      (sinNombre.length ? ` Se ignoran ${sinNombre.length} filas nuevas sin país o nombre de provincia.` : "") +
      " Las provincias que no estén en el Excel no se tocan. ¿Continuar?";
    if (!confirm(txt)) return;
    const q = await cm().from("zonas_provincias").upsert(filas, { onConflict:"pais_cod,provincia_cod" }); if (q.error) throw q.error;
    toast(`${filas.length} provincias guardadas`); recargar();
  } catch(e){ console.error(e); toast("No se ha podido cargar: " + errTxt(e)); }
  finally{ inp.disabled = false; inp.value = ""; }
}
