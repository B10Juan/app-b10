// Utilidades comunes de la APP B10
export const $ = s => document.querySelector(s);
export const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const DAY = 86400000;
export function parseKey(k){ const [y,m,d] = k.slice(0,10).split("-").map(Number); return new Date(Date.UTC(y,m-1,d)); }
export function key(d){ return d.toISOString().slice(0,10); }
export const hoy = (() => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); })();
export function dLong(d){ return d.toLocaleDateString("es-ES",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}).replace(".",""); }
export function xDate(d){ return d ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : ""; }
export const fmtE = v => v.toLocaleString("es-ES",{style:"currency",currency:"EUR",maximumFractionDigits:0});
export const fmtN = (v,d=2) => v==null||!isFinite(v) ? "" : v.toLocaleString("es-ES",{minimumFractionDigits:0,maximumFractionDigits:d});
export const fmtM = (v,mon,d=2) => v==null||!isFinite(v) ? "" : v.toLocaleString("es-ES",{style:"currency",currency:mon||"EUR",minimumFractionDigits:d,maximumFractionDigits:Math.max(d, v!==0&&Math.abs(v)<10?4:2)});
export const safe = s => s.replace(/[^\w\- ]+/g,"").trim().replace(/\s+/g,"_");
export const stamp = () => key(hoy);

let tt;
export function toast(m){ const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 3800); }

// Desplegable de selección múltiple con buscador y «Seleccionar todo» (como las segmentaciones de Power BI).
// sel vacío = todos marcados (sin filtro). Desmarcar uno deja «todos menos ese» (la lista explícita del resto);
// volver a marcarlos todos deja otra vez sel vacío. Desmarcarlos todos deja DD_NINGUNO (no coincide con nada).
export const DD_NINGUNO = "\u0000ninguno";
export function ddMulti(ui, id, label, opts, sel, onChange, rerender){
  const todos = opts.map(o => o.v), ning = sel.length === 1 && sel[0] === DD_NINGUNO;
  const marcado = v => !ning && (!sel.length || sel.includes(v));
  const nSel = ning ? 0 : sel.length ? sel.filter(v => todos.includes(v)).length : todos.length;
  const fuera = todos.filter(v => !marcado(v));
  const nom = v => (opts.find(o => o.v === v) || { l:String(v) }).l;
  const txt = ning ? "Ninguno" : !sel.length || !fuera.length ? "Todos"
    : nSel === 1 ? nom(todos.find(marcado)) : fuera.length <= 2 && nSel > fuera.length ? `Todos menos ${fuera.map(nom).join(", ")}`
    : nSel > todos.length / 2 ? `Todos menos ${fuera.length}` : `${nSel} seleccionados`;
  const w = el("div","dd"); const b = el("button","btn ddb"+(sel.length?" on":"")); b.type = "button";
  b.textContent = `${label}: ${txt}`; b.title = b.textContent;
  b.setAttribute("aria-expanded", String(ui.dd===id));
  b.addEventListener("click", e => { e.stopPropagation(); ui.dd = ui.dd===id ? null : id; ui.ddq = ""; rerender(); });
  w.append(b);
  if (ui.dd === id){
    const fija = n => onChange(!n.length ? [DD_NINGUNO] : todos.length && todos.every(v => n.includes(v)) ? [] : n);
    const pn = el("div","ddp"); pn.addEventListener("click", e => e.stopPropagation());
    const q = el("input"); q.type = "search"; q.placeholder = "Buscar"; q.value = ui.ddq; q.dataset.k = "ddq-"+id; q.setAttribute("aria-label","Buscar en "+label);
    q.addEventListener("input", () => { ui.ddq = q.value; rerender(); });
    const list = el("div","ddl"), qq = ui.ddq.trim().toLowerCase();
    const vis = opts.filter(o => !qq || (o.l+" "+(o.sub||"")).toLowerCase().includes(qq)), visV = vis.map(o => o.v);
    if (vis.length){
      const lt = el("label","dd-all"), ct = el("input"); ct.type = "checkbox"; ct.dataset.k = `dd-${id}-__todo`;
      ct.checked = visV.every(marcado); ct.indeterminate = !ct.checked && visV.some(marcado);
      ct.addEventListener("change", () => {
        const base = new Set(ning ? [] : sel.length ? sel : todos);
        for (const v of visV) ct.checked ? base.add(v) : base.delete(v);
        fija(todos.filter(v => base.has(v)));
      });
      lt.append(ct, el("span",null, qq ? `Seleccionar los ${visV.length} resultados` : "Seleccionar todo")); list.append(lt);
    }
    for (const o of vis){
      const lb = el("label"), cb = el("input"); cb.type = "checkbox"; cb.checked = marcado(o.v); cb.dataset.k = `dd-${id}-${o.v}`;
      cb.addEventListener("change", () => { const base = ning ? [] : sel.length ? [...sel] : [...todos]; fija(cb.checked ? [...base, o.v] : base.filter(x => x!==o.v)); });
      const sp = el("span",null,o.l); if (o.sub) sp.append(el("small",null,o.sub)); lb.append(cb, sp); list.append(lb);
    }
    if (!vis.length) list.append(el("p","secsub","Sin resultados"));
    const ft = el("div","ddf");
    const ok = el("button","btn small primary","Aceptar"); ok.type = "button"; ok.addEventListener("click", () => { ui.dd = null; rerender(); });
    ft.append(ok); pn.append(q, list, ft); w.append(pn);
  }
  return w;
}

// Exportación a Excel (SheetJS)
export function sheet(aoa, widths){ const ws = XLSX.utils.aoa_to_sheet(aoa, {cellDates:true}); if (widths) ws["!cols"] = widths.map(w => ({wch:w})); return ws; }
// Formato común de todas las descargas (criterio de Juan, 07/12/2026):
//  · cabecera: fondo azul oscuro, letra blanca en negrita · segunda cabecera (títulos de apartado): azul más claro
//  · totales y subtotales: fondo gris claro, negrita negra · comprobaciones (control, diferencia): letra roja
// SheetJS no guarda formatos: para escribir se usa xlsx-js-style (misma API), que se carga solo al descargar.
export const XL_EST = {
  h1:  { fill:{ patternType:"solid", fgColor:{ rgb:"17375D" } }, font:{ name:"Calibri", sz:10, bold:true, color:{ rgb:"FFFFFF" } }, alignment:{ vertical:"center", wrapText:true } },
  h2:  { fill:{ patternType:"solid", fgColor:{ rgb:"8DB3E2" } }, font:{ name:"Calibri", sz:10, bold:true, color:{ rgb:"FFFFFF" } } },
  tot: { fill:{ patternType:"solid", fgColor:{ rgb:"D9D9D9" } }, font:{ name:"Calibri", sz:10, bold:true, color:{ rgb:"000000" } } },
  chk: { font:{ name:"Calibri", sz:10, color:{ rgb:"FF0000" } } },
  grp: { font:{ name:"Calibri", sz:10, bold:true, color:{ rgb:"000000" } } },   // grupo de un árbol (A. Importe de la cifra de negocio…): negrita sin fondo
  pct: { font:{ name:"Calibri", sz:9, italic:true, color:{ rgb:"595959" } } },  // filas de % de un árbol
  normal: { font:{ name:"Calibri", sz:10 } },
};
const ES_CHK = /^(control|comprobaci|diferencia|descuadre|cuadre)/i, ES_TOT = /^(total|subtotal|=\s|suma )/i;
// Pone el estilo a una fila entera de la hoja (desde la columna 0 hasta la última usada)
export function estiloFila(ws, r, tipo){
  const rg = XLSX.utils.decode_range(ws["!ref"] || "A1"), st = XL_EST[tipo] || XL_EST.normal;
  for (let c = rg.s.c; c <= rg.e.c; c++){ const a = XLSX.utils.encode_cell({ r, c }); if (!ws[a]) ws[a] = { t:"s", v:"" }; ws[a].s = { ...st, ...(ws[a].s && ws[a].s.numFmt ? { numFmt:ws[a].s.numFmt } : {}) }; }
}
// Formato por defecto de una hoja sin estilos propios: primera fila = cabecera, filas «Total…» = totales, «Control…» = comprobaciones
function estiloPorDefecto(ws){
  if (!ws || !ws["!ref"] || ws["!estilado"]) return;
  const rg = XLSX.utils.decode_range(ws["!ref"]);
  for (let r = rg.s.r; r <= rg.e.r; r++){
    const a0 = ws[XLSX.utils.encode_cell({ r, c:rg.s.c })], t0 = a0 ? String(a0.v ?? "").trim() : "";
    const tipo = r === rg.s.r ? "h1" : ES_CHK.test(t0) ? "chk" : ES_TOT.test(t0) ? "tot" : null;
    if (tipo) estiloFila(ws, r, tipo);
    else for (let c = rg.s.c; c <= rg.e.c; c++){ const x = ws[XLSX.utils.encode_cell({ r, c })]; if (x && !x.s) x.s = XL_EST.normal; }
  }
}
let cargaEstilo = null;
function libEstilo(){
  if (window.XLSXS) return Promise.resolve(window.XLSXS);
  if (!cargaEstilo) cargaEstilo = new Promise((ok, ko) => {
    const previo = window.XLSX, urls = ["https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js", "https://unpkg.com/xlsx-js-style@1.2.0/dist/xlsx.bundle.js"];
    const prueba = i => { if (i >= urls.length){ cargaEstilo = null; ko(new Error("sin librería de formato")); return; }
      const sc = document.createElement("script"); sc.src = urls[i];
      sc.onload = () => { window.XLSXS = window.XLSX; window.XLSX = previo; ok(window.XLSXS); };
      sc.onerror = () => { sc.remove(); prueba(i + 1); }; document.head.append(sc); };
    prueba(0); });
  return cargaEstilo;
}
// Descarga el libro con el formato común; si la librería de formato no carga, se descarga igual sin formato.
export async function saveXlsx(wb, name){
  for (const n of wb.SheetNames || []){ const ws = wb.Sheets[n]; estiloPorDefecto(ws);
    // los números que ya tienen formato lo conservan dentro del estilo
    for (const a of Object.keys(ws)) if (a[0] !== "!" && ws[a] && ws[a].z){ ws[a].s = { ...(ws[a].s || XL_EST.normal), numFmt: ws[a].z }; } }
  try { const X = await libEstilo(); X.writeFile(wb, name, { cellDates:true, cellStyles:true }); }
  catch(e){ console.warn("Descarga sin formato", e); XLSX.writeFile(wb, name, { cellDates:true }); }
  toast("Archivo exportado");
}

// Exporta a Excel las tablas que se están viendo dentro de «box» (una hoja por tabla).
// Convierte a número los importes con formato español (1.234,56), los porcentajes y las fechas dd/mm/aaaa.
// opts: { wb, usados, prefijo } para juntar varias vistas en un mismo libro (entonces no lo descarga)
export function exportarVista(box, nombre, opts = {}){
  const tablas = [...box.querySelectorAll("table")].filter(t => t.offsetParent !== null);
  if (!tablas.length){ if (!opts.wb) toast("No hay ninguna tabla en esta vista"); return; }
  const valor = td => {
    const sel = td.querySelector("select"); if (sel) return sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex].text.replace(/^—$/, "") : "";
    if (td.dataset.xv != null) return td.dataset.xv === "" ? "" : { n:+td.dataset.xv };   // valor numérico explícito para exportar
    // Fuera: botones de acción, casillas, iconos y lo marcado .noexp; se quedan los botones que son enlaces de texto (importes, nombres)
    // En la columna de nombres, fuera también las notas de pantalla («calculado», «sin datos», descripciones): la etiqueta va sola
    const c = td.cloneNode(true); c.querySelectorAll("button:not([class*='lnk']):not([class*='link']),input,svg,.chev,.noexp" + (td.cellIndex === 0 && td.tagName === "TD" ? ",small.cie-nota,small.pto-desc" : "")).forEach(x => x.remove());
    const t = c.textContent.replace(/\s+/g, " ").trim();
    let m;
    if ((m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t))) return { n:(Date.UTC(+m[3], +m[2] - 1, +m[1]) - Date.UTC(1899, 11, 30)) / 86400000, z:"dd/mm/yyyy" };
    if (/^0\d/.test(t) && !t.includes(",")) return t; // códigos con ceros a la izquierda
    if (/^[+-]?\d{1,3}(\.\d{3})*(,\d+)?( €)?$/.test(t) || /^[+-]?\d+(,\d+)?( €)?$/.test(t)) return { n: +t.replace(/ €$/, "").replace(/\./g, "").replace(",", "."), dec: t.includes(",") };
    if (/^[+-]?\d+(\.\d{3})*(,\d+)? %$/.test(t)) return { n: +t.replace(" %", "").replace(/\./g, "").replace(",", ".") / 100, z: "0.0%" };
    return t;
  };
  const wb = opts.wb || XLSX.utils.book_new(), usados = opts.usados || new Set();
  tablas.forEach((t, i) => {
    const filas = [], tipos = [], sangria = [];
    // Árbol (filas con ▸/▾): el nivel de cada fila sale de su sangría; en Excel van agrupadas por niveles (esquema)
    const arbol = !!t.querySelector("tbody button.pto-tog");
    const ocup = [];   // celdas que ocupan filas de abajo (rowSpan): [fila relativa] → Set de columnas
    for (const tr of t.rows){ if (tr.offsetParent === null || tr.classList.contains("filtros")) continue; const f = [], oc = ocup.shift() || new Set(); let col = 0;
      for (const c of tr.cells){ while (oc.has(col)){ f.push(""); col++; } const cs = c.colSpan || 1, rs = c.rowSpan || 1;
        f.push(valor(c)); for (let k = 1; k < cs; k++) f.push("");
        for (let r = 1; r < rs; r++){ if (!ocup[r - 1]) ocup[r - 1] = new Set(); for (let k = 0; k < cs; k++) ocup[r - 1].add(col + k); }
        col += cs; }
      if (!f.some(v => v !== "")) continue;
      // tipo de fila para el formato: cabecera (th), título de apartado (una celda que ocupa toda la fila), total (fila «wk»), comprobación (control / diferencia o en rojo)
      const t0 = String(f[0] && typeof f[0] === "object" ? "" : f[0] || "").trim(), rojo = /var\(--red\)|rgb\(2[0-9]{2}, ?[0-9]{1,2}, ?[0-9]{1,2}\)/.test(tr.getAttribute("style") || "");
      const cab = tr.parentElement && tr.parentElement.tagName === "THEAD" || [...tr.cells].every(c => c.tagName === "TH");
      // En un árbol: subtotales calculados (márgenes, EBITDA, resultado) en gris; grupos en negrita; filas de % en cursiva
      const tipo = cab ? "h1"
        : ES_CHK.test(t0) || rojo ? "chk"
        : arbol && tr.classList.contains("cie-pct") ? "pct"
        : arbol && tr.classList.contains("cie-calc") ? "tot"
        : arbol && tr.classList.contains("wk") ? "grp"
        : tr.classList.contains("wk") || ES_TOT.test(t0) ? "tot"
        : tr.cells.length === 1 && (tr.cells[0].colSpan || 1) > 1 || tr.dataset.k === "tit" ? "h2" : null;
      let sg = null;
      if (arbol && !cab && tr.cells[0]){ const c0 = tr.cells[0], pl = parseFloat(c0.style.paddingLeft); if (isFinite(pl)) sg = Math.round(pl - (c0.querySelector("button.pto-tog") ? 0 : 24)); }
      filas.push(f); tipos.push(tipo); sangria.push(sg); }
    const aoa = filas.map(f => f.map(v => v && typeof v === "object" && "n" in v ? v.n : v));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    filas.forEach((f, r) => f.forEach((v, c) => { if (v && typeof v === "object" && "n" in v){ const cell = ws[XLSX.utils.encode_cell({ r, c })]; if (cell) cell.z = v.z || (Number.isInteger(v.n) && !v.dec ? "#,##0" : "#,##0.00"); } }));
    tipos.forEach((tp, r) => { if (tp) estiloFila(ws, r, tp); else for (let c = 0; c < filas[r].length; c++){ const x = ws[XLSX.utils.encode_cell({ r, c })]; if (x && !x.s) x.s = XL_EST.normal; } });
    ws["!estilado"] = true;
    // Esquema por niveles: cada sangría distinta es un nivel (0 = primer nivel). Se ven los niveles hasta data-xniv de la
    // tabla (por defecto 1: grupos y su primer desglose); el detalle (cuentas contables…) queda agrupado para desplegarlo en Excel.
    if (arbol){
      const ns = [...new Set(sangria.filter(x => x != null))].sort((a, b) => a - b), nivel = x => x == null ? 0 : Math.min(7, ns.indexOf(x));
      const ver = +(t.dataset.xniv ?? 1);
      if (ns.length > 1){ ws["!rows"] = sangria.map(x => { const n = nivel(x); return n ? { level:n, hidden:n > ver } : {}; }); ws["!outline"] = { above:true }; }
    }
    const anchos = []; for (const f of aoa) f.forEach((v, c) => { const l = String(v ?? "").length; anchos[c] = Math.min(45, Math.max(anchos[c] || 6, l + 2)); }); ws["!cols"] = anchos.map(w => ({ wch:w }));
    // nombre de hoja: el título que tenga encima la tabla
    let tit = ""; let n = t.closest(".tblwrap") || t; while (n && n !== box && !tit){ let p = n.previousElementSibling; while (p && !tit){ if (/^H[1-4]$/.test(p.tagName)) tit = p.textContent; p = p.previousElementSibling; } n = n.parentElement; }
    if (opts.prefijo) tit = tit && tablas.length > 1 ? `${opts.prefijo} · ${tit}` : opts.prefijo + (tablas.length > 1 ? ` ${i + 1}` : "");
    let base = (tit || (tablas.length > 1 ? `${nombre} ${i + 1}` : nombre)).replace(/[\[\]:*?\/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 28) || "Hoja", nm = base, k = 2;
    while (usados.has(nm.toLowerCase())) nm = `${base.slice(0, 26)} ${k++}`; usados.add(nm.toLowerCase());
    XLSX.utils.book_append_sheet(wb, ws, nm);
  });
  if (!opts.wb) saveXlsx(wb, `${safe(nombre)}_${stamp()}.xlsx`);
}
export function guardarLibro(wb, nombre){ saveXlsx(wb, `${safe(nombre)}_${stamp()}.xlsx`); }

// Botón «Opciones ▾» con un desplegable de acciones (para que las filas de una lista quepan en una línea).
// items: [{ txt, fn, title?, peligro? }] (los null se ignoran). El desplegable va en position:fixed para que no lo recorte la tabla.
export function menuOpciones(items, txt = "Opciones"){
  items = items.filter(Boolean);
  const w = el("span","menu-opc"), b = el("button","btn small", txt + " ▾"); b.type = "button"; b.setAttribute("aria-haspopup","menu"); b.setAttribute("aria-expanded","false"); w.append(b);
  if (!items.length){ b.disabled = true; return w; }
  let lista = null;
  const cerrar = () => { if (!lista) return; lista.remove(); lista = null; b.setAttribute("aria-expanded","false");
    document.removeEventListener("mousedown", fuera, true); window.removeEventListener("scroll", cerrar, true); window.removeEventListener("resize", cerrar); document.removeEventListener("keydown", esc); };
  const fuera = e => { if (lista && !lista.contains(e.target) && !b.contains(e.target)) cerrar(); };
  const esc = e => { if (e.key === "Escape") cerrar(); };
  b.addEventListener("click", () => {
    if (lista) return cerrar();
    lista = el("div","menu-opc-lista"); lista.setAttribute("role","menu");
    for (const it of items){ const o = el("button", it.peligro ? "peligro" : null, it.txt); o.type = "button"; o.setAttribute("role","menuitem"); if (it.title) o.title = it.title;
      o.addEventListener("click", () => { cerrar(); it.fn(); }); lista.append(o); }
    document.body.append(lista);
    const r = b.getBoundingClientRect(), h = lista.offsetHeight, wd = lista.offsetWidth;
    lista.style.left = Math.max(8, Math.min(r.right - wd, window.innerWidth - wd - 8)) + "px";
    lista.style.top = (r.bottom + 4 + h > window.innerHeight ? r.top - h - 4 : r.bottom + 4) + "px";
    b.setAttribute("aria-expanded","true");
    lista.querySelector("button").focus({ preventScroll:true });
    document.addEventListener("mousedown", fuera, true); window.addEventListener("resize", cerrar); document.addEventListener("keydown", esc);
    setTimeout(() => { if (lista) window.addEventListener("scroll", cerrar, true); }, 250);   // no se cierra por el desplazamiento del propio clic
  });
  return w;
}

// Ventanas flotantes: cualquier ventana (dialog) se puede mover arrastrando su título (h2).
// Se queda dentro de la pantalla; al cerrarla se olvida la posición, así que vuelve a abrirse centrada.
// Solo con ratón o lápiz: con el dedo, deslizar por el título es para desplazar la ventana.
(function(){
  if (window.__dlgMovil) return; window.__dlgMovil = true;
  document.addEventListener("pointerdown", e => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const h = e.target.closest && e.target.closest("dialog h2"), dlg = h && h.closest("dialog[open]");
    if (!dlg || e.target.closest("input,select,textarea,button,a")) return;
    const r = dlg.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    dlg.style.margin = "0"; dlg.style.position = "fixed"; dlg.style.left = r.left + "px"; dlg.style.top = r.top + "px";
    const mover = ev => { const x = Math.min(Math.max(ev.clientX - dx, 40 - r.width), window.innerWidth - 40), y = Math.min(Math.max(ev.clientY - dy, 0), window.innerHeight - 40);
      dlg.style.left = x + "px"; dlg.style.top = y + "px"; };
    const fin = () => { document.removeEventListener("pointermove", mover); document.removeEventListener("pointerup", fin); document.removeEventListener("pointercancel", fin); document.body.style.userSelect = ""; };
    document.body.style.userSelect = "none"; document.addEventListener("pointermove", mover); document.addEventListener("pointerup", fin); document.addEventListener("pointercancel", fin); e.preventDefault();
    dlg.addEventListener("close", () => { for (const k of ["margin","position","left","top"]) dlg.style[k] = ""; }, { once:true });
  });
})();
