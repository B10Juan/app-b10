// APP B10 · Compras: análisis por proveedor de las facturas de compra (tabla ax.facturas_compras_lineas)
import { sb, ctx, render, cabecera, isAdmin } from "../app.js";
import { el, toast, ddMulti, dLong, parseKey, xDate, fmtE, fmtN, fmtM, sheet, saveXlsx, safe, stamp } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";

const A = { agrupar:"ref", openFac:new Set(), origen:"", prov:"", refs:[], gran:"mes", medida:"uds", moneda:"div", anio:"", per:null, openGroups:new Set(), _last:null };
const D = { provs:null, cargandoProvs:false, lineas:{}, cargando:{} };
const MESES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const perKey = (f,g) => { const y = f.slice(0,4), m = +f.slice(5,7); return g==="anio" ? y : g==="trim" ? `${y}-T${Math.ceil(m/3)}` : f.slice(0,7); };
const perLabel = (k,g) => g==="anio" ? k : g==="trim" ? k.replace("-"," ") : MESES[+k.slice(5,7)-1]+" "+k.slice(0,4);

async function cargarProveedores(){
  D.cargandoProvs = true;
  const { data, error } = await sb.schema("ax").from("v_compras_proveedores").select("*").order("importe_eur", { ascending:false });
  if (error){ toast("No se han podido cargar los proveedores."); D.provs = []; }
  else {
    // Origen según el grupo de impuestos de AX de sus facturas: IMPORT = importación, INTRAC = intracomunitario, NORMAL = nacional
    const g = {};
    for (let i = 0; ; i += 1000){
      const r = await sb.schema("ax").from("facturas_compras_lineas").select("proveedor_cuenta,grupo_impuesto").in("grupo_impuesto", ["IMPORT","INTRAC"]).order("id").range(i, i+999);
      if (r.error || !r.data) break;
      for (const x of r.data){ const k = g[x.proveedor_cuenta] || (g[x.proveedor_cuenta] = { IMPORT:0, INTRAC:0 }); k[x.grupo_impuesto]++; }
      if (r.data.length < 1000) break;
    }
    D.provs = data.map(p => { const k = g[p.proveedor_cuenta], mon = p.moneda || "EUR";
      const origen = k && k.IMPORT >= k.INTRAC ? "imp" : k ? "intra" : mon !== "EUR" ? "imp" : "nac";
      return { cod:p.proveedor_cuenta, nombre:p.nombre, mon, eur:+p.importe_eur, n:p.lineas, origen }; });
  }
  D.cargandoProvs = false; render();
}

// Lee las líneas de varios proveedores a la vez (opción «Todos los proveedores») y las guarda por proveedor
async function cargarLineasVarios(cods){
  const falta = cods.filter(c => !D.lineas[c]); if (!falta.length) return;
  D.cargandoTodos = true; const por = Object.fromEntries(falta.map(c => [c, []]));
  for (let j = 0; j < falta.length; j += 60){ const grupo = falta.slice(j, j+60);
    for (let i = 0; ; i += 1000){
      const { data, error } = await sb.schema("ax").from("facturas_compras_lineas")
        .select("proveedor_cuenta,factura_id,factura_fecha,articulo_id,articulo_descripcion,unidad_compra,cantidad,precio_compra,unidad_precio,importe_linea_divisa,moneda,importe_eur,linea,pedido_compra")
        .in("proveedor_cuenta", grupo).order("id").range(i, i+999);
      if (error){ toast("No se han podido cargar las facturas."); D.cargandoTodos = false; render(); return; }
      for (const r of data) por[r.proveedor_cuenta].push(lineaDe(r));
      if (data.length < 1000) break;
    }
  }
  for (const c of falta) if (!D.lineas[c]) D.lineas[c] = por[c].sort((a,b) => a.fecha === b.fecha ? (a.fac === b.fac ? a.lin - b.lin : (a.fac < b.fac ? -1 : 1)) : (a.fecha < b.fecha ? -1 : 1));
  D.cargandoTodos = false; render();
}
const lineaDe = r => ({ fac:r.factura_id, fecha:r.factura_fecha, ped:r.pedido_compra || "", lin:+r.linea, item:r.articulo_id || "(sin artículo)", desc:(r.articulo_descripcion||"").split(" | ")[0],
  ud:r.unidad_compra, qty:+r.cantidad, pu:+r.precio_compra/((+r.unidad_precio)||1), imp:+r.importe_linea_divisa, mon:r.moneda, eur:+r.importe_eur, prov:r.proveedor_cuenta });

// Lee todas las líneas de un proveedor, de 1.000 en 1.000
async function cargarLineas(cod){
  D.cargando[cod] = true; const out = [];
  for (let i = 0; ; i += 1000){
    const { data, error } = await sb.schema("ax").from("facturas_compras_lineas")
      .select("proveedor_cuenta,factura_id,factura_fecha,articulo_id,articulo_descripcion,unidad_compra,cantidad,precio_compra,unidad_precio,importe_linea_divisa,moneda,importe_eur,linea,pedido_compra")
      .eq("proveedor_cuenta", cod).order("factura_fecha").order("factura_id").order("linea").range(i, i+999);
    if (error){ toast("No se han podido cargar las facturas."); break; }
    for (const r of data) out.push(lineaDe(r));
    if (data.length < 1000) break;
  }
  D.lineas[cod] = out; D.cargando[cod] = false; render();
}

export function renderCompras(app){
  document.title = "Facturas Proveed.: análisis por proveedor";
  cabecera(app, "Facturas Proveed.", "Análisis de las facturas de compra.", { txt:"Operaciones", href:"#operaciones" }, "compras");
  pestanas(app, "compras");
  const box = el("div","pad"); box.style.paddingBottom = "32px"; app.append(box);
  if (!D.provs){ if (!D.cargandoProvs) cargarProveedores(); box.append(el("div","card empty","Cargando proveedores…")); return; }
  if (!D.provs.length){ box.append(el("div","card empty","Todavía no hay facturas cargadas o no tienes permiso para verlas.")); return; }
  const ORIGENES = [["","Todos"],["imp","Importación"],["intra","Intracomunitario"],["nac","Nacional"]];
  const provs = D.provs.filter(p => !A.origen || p.origen === A.origen);
  const seg = (opts,val,on) => { const s = el("div","seg"); for (const [v,l] of opts){ const bt = el("button",null,l); bt.type = "button"; bt.setAttribute("aria-pressed", String(v===val)); bt.addEventListener("click", () => on(v)); s.append(bt); } return s; };
  const segOrigen = seg(ORIGENES, A.origen, v => { A.origen = v; A.refs = []; A.per = null; A.anio = ""; ctx.ui.dd = null; render(); });
  segOrigen.title = "Según el grupo de impuestos de las facturas en AX (IMPORT, INTRAC o NORMAL); sin ese dato, los proveedores en otra moneda cuentan como importación";
  if (!provs.length){ const c0 = el("div","ctrl"); const d0 = el("div","fld"); d0.append(el("span",null,"Origen"), segOrigen); c0.append(d0); box.append(c0, el("div","card empty","No hay proveedores de este origen.")); return; }
  if (!A.prov || (A.prov !== "*" && !provs.some(p => p.cod===A.prov))) A.prov = provs[0].cod;
  const todos = A.prov === "*", nomOrigen = { imp:"importación", intra:"intracomunitarios", nac:"nacionales" }[A.origen];
  const prov = todos ? { cod:"todos", nombre:`Todos los proveedores${nomOrigen ? " " + nomOrigen : ""}`, mon:"EUR" } : provs.find(p => p.cod===A.prov);
  A._nom = Object.fromEntries(D.provs.map(p => [p.cod, p.nombre.replace(/@+$/,"")]));
  const ui = ctx.ui;

  // Controles
  const c = el("div","ctrl");
  const fs = (lab,node) => { const isSel = node.tagName==="SELECT"; const d = el(isSel?"label":"div","fld"); d.append(isSel?lab:el("span",null,lab), node); return d; };
  const sp = el("select");
  { const o = el("option",null,`Todos los proveedores (${provs.length}) · ${fmtE(provs.reduce((a,p) => a + p.eur, 0))}`); o.value = "*"; sp.append(o); }
  for (const p of provs){ const o = el("option",null,`${p.nombre} (${p.cod}) · ${fmtE(p.eur)}`); o.value = p.cod; sp.append(o); } sp.value = A.prov;
  sp.addEventListener("change", () => { A.prov = sp.value; A.refs = []; A.per = null; A.anio = ""; ui.dd = null; render(); });
  c.append(fs("Origen", segOrigen), fs("Proveedor", sp));
  const L = todos ? (provs.every(p => D.lineas[p.cod]) ? provs.flatMap(p => D.lineas[p.cod]) : null) : D.lineas[A.prov];
  if (!L){ box.append(c);
    if (todos){ if (!D.cargandoTodos) cargarLineasVarios(provs.map(p => p.cod)); box.append(el("div","card empty",`Cargando las facturas de ${provs.length} proveedores…`)); return; }
    if (!D.cargando[A.prov]) cargarLineas(A.prov); box.append(el("div","card empty","Cargando facturas del proveedor…")); return; }

  const years = [...new Set(L.map(l => l.fecha.slice(0,4)))].sort();
  const sy = el("select"); const o0 = el("option",null,"Todos"); o0.value = ""; sy.append(o0); for (const y of years){ const o = el("option",null,y); o.value = y; sy.append(o); }
  if (A.anio && !years.includes(A.anio)) A.anio = ""; sy.value = A.anio; sy.addEventListener("change", () => { A.anio = sy.value; A.per = null; render(); });
  const lp = L.filter(l => !A.anio || l.fecha.startsWith(A.anio));
  const items = new Map(); for (const l of lp){ const x = items.get(l.item) || { item:l.item, desc:l.desc }; x.desc = l.desc; items.set(l.item, x); }
  const refOpts = [...items.values()].sort((a,b) => a.item<b.item?-1:1).map(x => ({ v:x.item, l:x.item, sub:x.desc }));
  A.refs = A.refs.filter(r => items.has(r));
  const monProv = prov.mon || "EUR";
  c.append(fs("Año", sy), fs("Referencias", ddMulti(ui, "refs", "Artículos", refOpts, A.refs, n => { A.refs = n; A.per = null; render(); }, render)),
    fs("Periodo", seg([["anio","Año"],["trim","Trimestre"],["mes","Mes"]], A.gran, v => { A.gran = v; A.per = null; render(); })));
  if (monProv !== "EUR") c.append(fs("Moneda", seg([["div",monProv],["eur","EUR"]], A.moneda, v => { A.moneda = v; render(); })));
  if (A.agrupar === "ref") c.append(fs("Ver en la tabla", seg([["uds","Unidades"],["precio","Precio medio"],["imp","Importe"]], A.medida, v => { A.medida = v; render(); })));
  c.append(fs("Agrupar por", seg([["ref","Referencias"],["fac","Facturas"]], A.agrupar, v => { A.agrupar = v; A.per = null; render(); })));
  const eb = el("button","btn","Exportar a Excel"); eb.style.marginLeft = "auto"; eb.addEventListener("click", exportar); c.append(eb);
  box.append(c);

  const sel = A.refs.length ? lp.filter(l => A.refs.includes(l.item)) : lp;
  const useEur = A.moneda==="eur" || monProv==="EUR", mon = useEur ? "EUR" : monProv;
  const imp = l => useEur ? l.eur : l.imp;

  // Indicadores
  const k = el("div","kpis"); const kp = (t,v) => { const d = el("div","kpi"); d.append(el("small",null,t), el("b",null,v)); return d; };
  k.append(kp("Importe", fmtM(sel.reduce((a,l)=>a+imp(l),0), mon, 0)), kp("Facturas", String(new Set(sel.map(l=>l.prov+"|"+l.fac)).size)), kp("Artículos", String(new Set(sel.map(l=>l.item)).size)),
    kp("Líneas", String(sel.length)), kp("Última factura", sel.length ? dLong(parseKey(sel.map(l=>l.fecha).sort().pop())) : "—"));
  box.append(k);

  if (A.agrupar === "fac"){ vistaFacturas(box, sel, mon, useEur, imp, prov); return; }

  // Cabecera: tabla dinámica
  box.append(el("h2","sec","Cabecera"));
  box.append(el("p","hint", A.medida==="precio" ? "Precio medio de cada periodo = importe facturado ÷ unidades facturadas. Pulsa una celda para ver sus facturas en el detalle." : "Pulsa un artículo, un periodo o una celda para filtrar el detalle."));
  const per = [...new Set(sel.map(l => perKey(l.fecha, A.gran)))].sort();
  const piv = new Map();
  for (const l of sel){ const r = piv.get(l.item) || { item:l.item, desc:l.desc, ud:l.ud, p:{}, q:0, i:0 }; const pk = perKey(l.fecha, A.gran); const c2 = r.p[pk] || { q:0, i:0 }; c2.q += l.qty; c2.i += imp(l); r.p[pk] = c2; r.q += l.qty; r.i += imp(l); piv.set(l.item, r); }
  const rows = [...piv.values()].sort((a,b) => b.i - a.i);
  const val = c3 => !c3 ? null : A.medida==="uds" ? c3.q : A.medida==="imp" ? c3.i : (c3.q ? c3.i/c3.q : null);
  const show = v => v==null ? "" : A.medida==="uds" ? fmtN(v) : fmtM(v, mon, 2);
  const tw = el("div","tblwrap"), t = el("table","tbl pivot");
  const th = el("thead"), hr = el("tr"); hr.append(el("th","code","Código"), el("th",null,"Descripción"), el("th",null,"Unidad"));
  for (const p of per){ const hc = el("th","n pk"+(A.per===p?" on":""), perLabel(p, A.gran)); hc.title = "Filtrar el detalle por este periodo"; hc.addEventListener("click", () => { A.per = A.per===p ? null : p; render(); }); hr.append(hc); }
  hr.append(el("th","n tot","Total")); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const r of rows){
    const tr = el("tr", A.refs.length===1 && A.refs[0]===r.item ? "sel" : ""); tr.title = "Ver solo este artículo en el detalle";
    tr.addEventListener("click", () => { A.refs = (A.refs.length===1 && A.refs[0]===r.item && !A.per) ? [] : [r.item]; A.per = null; render(); });
    tr.append(el("td","code",r.item), el("td",null,r.desc), el("td",null,r.ud||""));
    for (const p of per){
      const v = val(r.p[p]); const on = A.per===p && A.refs.length===1 && A.refs[0]===r.item;
      const cell = el("td","n cell"+(v<0?" neg":"")+(on?" selc":""), show(v));
      if (r.p[p]){ cell.title = `Ver las facturas de ${r.item} en ${perLabel(p, A.gran)}`; cell.addEventListener("click", e => { e.stopPropagation(); if (on) A.per = null; else { A.refs = [r.item]; A.per = p; } render(); }); }
      tr.append(cell);
    }
    tr.append(el("td","n tot", show(val({ q:r.q, i:r.i })))); tb.append(tr);
  }
  t.append(tb);
  if (A.medida!=="precio" || new Set(rows.map(r => r.ud)).size===1){
    const tf = el("tfoot"), fr = el("tr"); fr.append(el("td","code","Total"), el("td"), el("td"));
    for (const p of per){ const q = rows.reduce((a,r)=>a+((r.p[p]||{}).q||0),0), i = rows.reduce((a,r)=>a+((r.p[p]||{}).i||0),0); fr.append(el("td","n",show(val({q,i})))); }
    fr.append(el("td","n tot", show(val({ q:rows.reduce((a,r)=>a+r.q,0), i:rows.reduce((a,r)=>a+r.i,0) })))); tf.append(fr); t.append(tf);
  }
  tw.append(t); box.append(tw);

  // Detalle de líneas
  box.append(el("h2","sec","Detalle de líneas"));
  const detSel = A.per ? sel.filter(l => perKey(l.fecha, A.gran)===A.per) : sel;
  const dg = new Map(); for (const l of detSel){ const x = dg.get(l.item) || { item:l.item, desc:l.desc, ud:l.ud, q:0, i:0 }; x.q += l.qty; x.i += imp(l); dg.set(l.item, x); }
  const drows = [...dg.values()].sort((a,b) => b.i - a.i);
  if (A.refs.length || A.per){
    const fb = el("div","prow"); fb.style.margin = "6px 0 10px";
    if (A.refs.length) fb.append(el("span","tag neutral", A.refs.length===1 ? `Artículo ${A.refs[0]}` : `${A.refs.length} artículos`));
    if (A.per){ fb.append(el("span","tag pend", `Periodo ${perLabel(A.per, A.gran)}`)); const qb = el("button","btn small","Quitar periodo"); qb.addEventListener("click", () => { A.per = null; render(); }); fb.append(qb); }
    const cb = el("button","btn small","Ver todo"); cb.addEventListener("click", () => { A.per = null; A.refs = []; render(); }); fb.append(cb);
    const nf = new Set(detSel.map(l => l.prov + "|" + l.fac)).size;
    fb.append(el("span","cnt", `${detSel.length} ${detSel.length===1?"línea":"líneas"} en ${nf} ${nf===1?"factura":"facturas"}`)); box.append(fb);
  }
  const dw = el("div","tblwrap"); dw.style.maxHeight = "70vh"; const dt = el("table","tbl det");
  const dh = el("thead"), dr = el("tr"); for (const [x,cl] of [["Fecha factura",""],["Nº factura",""],["Artículo",""],["Descripción",""],["Unidad",""],["Cantidad","n"],["Precio","n"],["Total línea","n"]]) dr.append(el("th",cl,x)); dh.append(dr); dt.append(dh);
  const dbody = el("tbody"); const many = drows.length>8 && !A.refs.length;
  for (const r of drows){
    const open = !many || A.openGroups.has(r.item);
    const g = el("tr","grp"); const td = el("td"); td.colSpan = 5; td.append(`${open?"▾":"▸"} ${r.item}  ${r.desc}`); td.append(el("small",null,r.ud||""));
    g.append(td, el("td","n",fmtN(r.q)), el("td","n", r.q ? fmtM(r.i/r.q, mon, 2) : ""), el("td","n", fmtM(r.i, mon, 2)));
    g.addEventListener("click", () => { open ? A.openGroups.delete(r.item) : A.openGroups.add(r.item); render(); }); dbody.append(g);
    if (!open) continue;
    for (const l of detSel.filter(x => x.item===r.item).sort((a,b) => a.fecha<b.fecha?1:-1)){
      const tr = el("tr", l.qty<0 || imp(l)<0 ? "neg" : ""); const pu = useEur && l.qty ? l.eur/l.qty : l.pu;
      tr.append(el("td",null,dLong(parseKey(l.fecha))), el("td",null, prov.cod === "todos" ? `${l.fac} · ${A._nom[l.prov] || l.prov}` : l.fac), el("td",null,l.item), el("td",null,l.desc), el("td",null,l.ud||""), el("td","n",fmtN(l.qty)), el("td","n",fmtM(pu,mon,2)), el("td","n",fmtM(imp(l),mon,2)));
      dbody.append(tr);
    }
  }
  dt.append(dbody); dw.append(dt); box.append(dw);
  if (many) box.append(el("p","hint","Pulsa un artículo del detalle para desplegar sus líneas, o filtra por referencias."));
  if (useEur && monProv!=="EUR") box.append(el("p","hint","En euros, el precio es el contravalor contable de cada línea (importe en euros ÷ cantidad)."));
  A._last = { rows, per, sel:detSel, mon, useEur, prov };
}

// Vista agrupada por facturas: una fila por factura, que se despliega para ver sus líneas
function vistaFacturas(box, sel, mon, useEur, imp, prov){
  const fm = new Map();
  for (const l of sel){ const k = l.prov + "|" + l.fac; const f = fm.get(k) || { k, fac:l.fac, nom:A._nom[l.prov] || l.prov, fecha:l.fecha, peds:new Set(), lineas:[], i:0 }; if (l.ped) f.peds.add(l.ped); f.lineas.push(l); f.i += imp(l); if (l.fecha > f.fecha) f.fecha = l.fecha; fm.set(k, f); }
  const varios = prov.cod === "todos";
  const facs = [...fm.values()].sort((a,b) => a.fecha === b.fecha ? (a.fac < b.fac ? 1 : -1) : (a.fecha < b.fecha ? 1 : -1));
  const h = el("div","prow"); h.style.cssText = "margin:6px 0 10px;align-items:center";
  h.append(el("h2","sec","Facturas")); h.lastChild.style.margin = "0";
  const todas = facs.length && facs.every(f => A.openFac.has(f.k));
  const bt = el("button","btn small", todas ? "Agrupar todas" : "Desplegar todas"); bt.type = "button";
  bt.addEventListener("click", () => { if (todas) A.openFac.clear(); else facs.forEach(f => A.openFac.add(f.k)); render(); });
  h.append(bt, el("span","cnt", `${facs.length} ${facs.length === 1 ? "factura" : "facturas"} · ${sel.length} ${sel.length === 1 ? "línea" : "líneas"}${A.refs.length ? " · solo las líneas de los artículos elegidos" : ""}`));
  box.append(h);
  const dw = el("div","tblwrap"); dw.style.maxHeight = "75vh"; const dt = el("table","tbl det");
  const dh = el("thead"), dr = el("tr"); for (const [x,cl] of [["Factura",""],["Pedido",""],["Artículo",""],["Descripción",""],["Unidad",""],["Cantidad","n"],[`Precio (${mon})`,"n"],[`Total (${mon})`,"n"]]) dr.append(el("th",cl,x)); dh.append(dr); dt.append(dh);
  const tb = el("tbody");
  for (const f of facs){
    const open = A.openFac.has(f.k);
    const g = el("tr","grp"); g.title = open ? "Agrupar la factura" : "Ver las líneas de la factura";
    const td = el("td"); td.colSpan = 7; td.append(`${open ? "▾" : "▸"} ${dLong(parseKey(f.fecha))}  ·  ${f.fac}${varios ? "  ·  " + f.nom : ""}`);
    td.append(el("small",null, `${f.peds.size ? "pedido " + [...f.peds].join(", ") + " · " : ""}${f.lineas.length} ${f.lineas.length === 1 ? "línea" : "líneas"}`));
    g.append(td, el("td","n"+(f.i < 0 ? " neg" : ""), fmtM(f.i, mon, 2)));
    g.addEventListener("click", () => { open ? A.openFac.delete(f.k) : A.openFac.add(f.k); render(); }); tb.append(g);
    if (!open) continue;
    for (const l of f.lineas.sort((a,b) => a.lin - b.lin)){
      const tr = el("tr", l.qty < 0 || imp(l) < 0 ? "neg" : ""); const pu = useEur && l.qty ? l.eur/l.qty : l.pu;
      tr.append(el("td"), el("td",null,l.ped), el("td",null,l.item), el("td",null,l.desc), el("td",null,l.ud || ""), el("td","n",fmtN(l.qty)), el("td","n",fmtM(pu,mon,2)), el("td","n",fmtM(imp(l),mon,2)));
      tb.append(tr);
    }
  }
  const tf = el("tfoot"), fr = el("tr"); const tt = el("td",null,"Total"); tt.colSpan = 7; fr.append(tt, el("td","n", fmtM(facs.reduce((a,f) => a + f.i, 0), mon, 2))); tf.append(fr);
  dt.append(tb, tf); dw.append(dt); box.append(dw);
  box.append(el("p","hint","Pulsa una factura para ver sus líneas."));
  A._last = { fac:true, facs, mon, useEur, prov };
}

function exportar(){
  const X = A._last; if (!X) return;
  if (X.fac){   // agrupado por facturas
    const wb = XLSX.utils.book_new(), im = l => X.useEur ? l.eur : l.imp, r2 = v => Math.round(v*100)/100;
    const F = [[`Proveedor: ${X.prov.nombre} (${X.prov.cod})`], [`Importes en ${X.mon}`], [], ["Fecha factura","Nº factura","Proveedor","Pedido","Líneas",`Total (${X.mon})`]];
    for (const f of X.facs) F.push([xDate(parseKey(f.fecha)), f.fac, f.nom, [...f.peds].join(", "), f.lineas.length, r2(f.i)]);
    XLSX.utils.book_append_sheet(wb, sheet(F, [13,20,34,16,8,14]), "Facturas");
    const Dt = [["Fecha factura","Nº factura","Proveedor","Pedido","Artículo","Descripción","Unidad","Cantidad",`Precio (${X.mon})`,`Total línea (${X.mon})`]];
    for (const f of X.facs) for (const l of [...f.lineas].sort((a,b) => a.lin - b.lin)) Dt.push([xDate(parseKey(l.fecha)), l.fac, f.nom, l.ped, l.item, l.desc, l.ud || "", l.qty, X.useEur && l.qty ? Math.round(l.eur/l.qty*10000)/10000 : Math.round(l.pu*10000)/10000, im(l)]);
    XLSX.utils.book_append_sheet(wb, sheet(Dt, [13,20,34,16,18,44,8,10,14,14]), "Detalle");
    saveXlsx(wb, `Facturas_proveedor_${safe(X.prov.nombre)}_${stamp()}.xlsx`); return;
  }
  const wb = XLSX.utils.book_new(), med = { uds:"Unidades", precio:"Precio medio", imp:"Importe" }[A.medida];
  const val = c3 => !c3 ? "" : A.medida==="uds" ? c3.q : A.medida==="imp" ? Math.round(c3.i*100)/100 : (c3.q ? Math.round(c3.i/c3.q*10000)/10000 : "");
  const C = [[`Proveedor: ${X.prov.nombre} (${X.prov.cod})`], [`Medida: ${med}${A.medida!=="uds" ? " ("+X.mon+")" : ""}`], [], ["Código","Descripción","Unidad", ...X.per.map(p => perLabel(p, A.gran)), "Total"]];
  for (const r of X.rows) C.push([r.item, r.desc, r.ud||"", ...X.per.map(p => val(r.p[p])), val({ q:r.q, i:r.i })]);
  XLSX.utils.book_append_sheet(wb, sheet(C, [18,40,10,...X.per.map(()=>12),14]), "Cabecera");
  const Dt = [["Fecha factura","Nº factura","Proveedor","Artículo","Descripción","Unidad","Cantidad",`Precio (${X.mon})`,`Total línea (${X.mon})`]];
  for (const l of [...X.sel].sort((a,b) => a.item===b.item ? (a.fecha<b.fecha?1:-1) : (a.item<b.item?-1:1))){
    const im = X.useEur ? l.eur : l.imp; Dt.push([xDate(parseKey(l.fecha)), l.fac, A._nom[l.prov] || l.prov, l.item, l.desc, l.ud||"", l.qty, X.useEur && l.qty ? Math.round(l.eur/l.qty*10000)/10000 : Math.round(l.pu*10000)/10000, im]);
  }
  XLSX.utils.book_append_sheet(wb, sheet(Dt, [13,20,34,18,44,8,10,14,14]), "Detalle");
  saveXlsx(wb, `Facturas_proveedor_${safe(X.prov.nombre)}_${stamp()}.xlsx`);
}


/* ===================== Pestañas del módulo ===================== */
function pestanas(app, activa){
  const nav = el("nav","tabs pad"); nav.style.marginBottom = "4px";
  for (const [h,t] of [["compras","Análisis por proveedor"],["compras-ref","Análisis por referencia"]]){ const a = el("a",null,t); a.href = "#"+h; if (h === activa) a.setAttribute("aria-current","page"); nav.append(a); }
  if (isAdmin()){   // escribir en las facturas solo lo permite la seguridad de la base de datos a los administradores
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; inp.hidden = true;
    const up = el("button","btn primary small","Actualizar con Excel"); up.type = "button"; up.style.marginLeft = "auto";
    up.title = "Subir el fichero Lineas_facturas_compras de AX (hoja «Datos»)"; up.addEventListener("click", () => inp.click());
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFicheroFacturas(inp.files[0], inp)); });
    nav.append(up, inp);
  }
  app.append(nav);
  // fecha del fichero cargado
  const info = el("p","hint pad"); info.style.cssText = "margin:0 0 12px;font-size:13px";
  if (!FI.info){ if (!FI.cargando) cargarInfoFacturas(); info.textContent = "Comprobando el fichero cargado…"; }
  else info.textContent = FI.info;
  app.append(info);
  if (FI.msg) { const m = el("p","hint pad",FI.msg); m.style.cssText = "margin:-6px 0 12px;font-weight:600"; app.append(m); }
}

/* ===================== Fichero de facturas: fecha y actualización ===================== */
const FI = { info:null, cargando:false, msg:"" };
const fD = s => s ? dLong(parseKey(String(s).slice(0,10))) : "";
const fDH = s => { const d = new Date(s); return isNaN(d) ? "" : d.toLocaleString("es-ES",{ day:"numeric", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit" }).replace(".",""); };
async function cargarInfoFacturas(){
  FI.cargando = true;
  try{
    const [c, u] = await Promise.all([
      sb.schema("core").from("cargas").select("fichero,periodo,filas,fecha_datos,cargado_en").eq("tipo","facturas_compra").eq("estado","ok").order("cargado_en",{ ascending:false }).limit(1),
      sb.schema("ax").from("facturas_compras_lineas").select("factura_fecha,origen_fichero,cargado_en").order("factura_fecha",{ ascending:false }).limit(1),
    ]);
    const k = c.data && c.data[0], l = u.data && u.data[0];
    if (!l) FI.info = "Todavía no hay facturas cargadas.";
    else if (k) FI.info = `Fichero: ${k.fichero}${k.fecha_datos ? ` (guardado el ${fDH(k.fecha_datos)})` : ""} · subido a la app el ${fDH(k.cargado_en)} · última factura del ${fD(l.factura_fecha)}.`;
    else FI.info = `Fichero: ${l.origen_fichero || "no consta"} · cargado el ${fDH(l.cargado_en)} · última factura del ${fD(l.factura_fecha)}.`;
  } catch(e){ console.error(e); FI.info = "No se ha podido comprobar la fecha del fichero."; }
  FI.cargando = false; render();
}
const S = v => { if (v == null) return null; if (v instanceof Date) return v.toISOString().slice(0,10); const s = String(v).trim(); return s && !/^#(REF|N\/A|VALUE|DIV\/0|NAME|NUM|NULL)/.test(s) && s !== "nan" ? s : null; };
const N = v => { if (v == null || v === "") return null; const x = typeof v === "number" ? v : Number(String(v).replace(",", ".")); return isFinite(x) ? x : null; };
const DT = v => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); if (isNaN(d) || d.getFullYear() < 1950) return null; const p = n => String(n).padStart(2,"0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`; };
const errTxt = e => !e ? "error desconocido" : [e.message, e.details, e.hint].filter(Boolean).join(" · ") + (e.code ? ` (código ${e.code})` : "");
async function cargarFicheroFacturas(file, inp){
  const set = t => { FI.msg = t; pasoEspera(t); render(); };
  let paso = "leer el fichero";
  try{
    inp.disabled = true; set("Leyendo el fichero…");
    const wb = XLSX.read(await file.arrayBuffer(), { type:"array", cellDates:true, cellFormula:false, sheets:["Datos"] });
    const ws = wb.Sheets["Datos"]; if (!ws) throw new Error("el fichero no tiene la hoja «Datos» (la exportación de líneas de facturas de compra de AX)");
    const R = XLSX.utils.sheet_to_json(ws, { defval:null, raw:true });
    const req = ["INVOICEACCOUNT","INVOICEID","INVOICEDATE","LINENUM","ITEMID","QTY","PURCHPRICE","CURRENCYCODE","LINEAMOUNT","LINEAMOUNTMST","INTERNALINVOICEID"];
    const falta = req.filter(c => !R.length || !(c in R[0]));
    if (falta.length) throw new Error(`no es el fichero de líneas de facturas de compra: en la hoja «Datos» faltan las columnas ${falta.join(", ")}`);
    const vistos = new Map();
    for (const r of R){
      const fecha = DT(r.INVOICEDATE); if (!fecha || !S(r.INVOICEACCOUNT) || !S(r.INVOICEID) || N(r.LINENUM) == null) continue;
      const g = S(r["Grupo Import"]);
      const x = { proveedor_cuenta:S(r.INVOICEACCOUNT), proveedor_nombre:S(r.NAME), proveedor_alias:S(r.NAMEALIAS), factura_id:S(r.INVOICEID), factura_fecha:fecha, linea:N(r.LINENUM),
        pais_destino:S(r.DESTCOUNTRYREGIONID), articulo_id:S(r.ITEMID), config_id:S(r.CONFIGID), talla_id:S(r.INVENTSIZEID), articulo_ref_proveedor:S(r.EXTERNALITEMID), articulo_descripcion:S(r.NAME2),
        grupo_impuesto:S(r.TAXGROUP), moneda:S(r.CURRENCYCODE), unidad_precio:N(r.PRICEUNIT), cantidad:N(r.QTY), unidad_compra:S(r.PURCHUNIT), precio_compra:N(r.PURCHPRICE), descuento_pct:N(r.DISCPERCENT),
        descuento_importe:N(r.DISCAMOUNT), importe_linea_divisa:N(r.LINEAMOUNT), importe_impuesto:N(r.TAXAMOUNT), pedido_compra:S(r.PURCHID), pedido_origen:S(r.ORIGPURCHID), factura_interna:S(r.INTERNALINVOICEID),
        asiento:S(r.LEDGERVOUCHER), invent_dim_id:S(r.INVENTDIMID), fecha_inventario:DT(r.INVENTDATE), cantidad_inventario:N(r.INVENTQTY), importe_eur:N(r.LINEAMOUNTMST), familia_ban:S(r.BANFAMILYID),
        tipo:S(r.TIPOID), familia:S(r.FAMILIAID), subfamilia:S(r.SUBFAMILIAID), grupo_articulo:S(r.ITEMGROUPID), cuenta_contable:S(r.LEDGERACCOUNTID),
        cuenta_3d:S(r["3d"]) || (S(r.LEDGERACCOUNTID) ? S(r.LEDGERACCOUNTID).slice(0,3) : null), grupo_articulo_nombre:S(r["Descripición"] ?? r["Descripción"]), grupo_compra: g && g !== "0" ? g : null,
        anio:+fecha.slice(0,4), mes:+fecha.slice(5,7), origen_fichero:file.name };
      vistos.set([x.proveedor_cuenta, x.factura_id, x.factura_interna, x.linea].join("|"), x);   // una línea repetida en el Excel se guarda una sola vez
    }
    const rows = [...vistos.values()];
    if (!rows.length) throw new Error("la hoja «Datos» no tiene líneas con fecha de factura");
    const meses = [...new Set(rows.map(r => r.anio*100 + r.mes))].sort();
    const desde = rows.reduce((m,r) => r.factura_fecha < m ? r.factura_fecha : m, "9999"), hasta = rows.reduce((m,r) => r.factura_fecha > m ? r.factura_fecha : m, "");
    const imp = Math.round(rows.reduce((s,r) => s + (r.importe_eur || 0), 0)*100)/100;
    const txtMes = k => `${MESES[k%100-1]} ${Math.floor(k/100)}`;
    if (!confirm(`El fichero tiene ${rows.length.toLocaleString("es-ES")} líneas de facturas del ${fD(desde)} al ${fD(hasta)} (${fmtM(imp,"EUR",0)}).\n\n` +
      `Se sustituirán las líneas de ${meses.length === 1 ? txtMes(meses[0]) : `${meses.length} meses (de ${txtMes(meses[0])} a ${txtMes(meses[meses.length-1])})`}. Los demás meses no se tocan.\n\n¿Continuar?`)){ FI.msg = ""; inp.disabled = false; inp.value = ""; render(); return; }
    paso = "registrar la carga";
    const anios = [...new Set(rows.map(r => r.anio))];
    const c = await sb.schema("core").from("cargas").insert({ tipo:"facturas_compra", fichero:file.name, periodo:anios.join(", "), filas:rows.length, importe_total:imp, fecha_datos:new Date(file.lastModified || Date.now()).toISOString(), notas:"Carga desde la app" }).select("id").single();
    if (c.error) throw c.error; const id = c.data.id;
    // 1) se guardan las líneas: las que ya existían se actualizan y las nuevas se añaden (los datos anteriores no se quedan nunca a medias)
    paso = "guardar las líneas";
    for (let i = 0; i < rows.length; i += 500){ set(`Guardando líneas ${(i+1).toLocaleString("es-ES")}–${Math.min(i+500, rows.length).toLocaleString("es-ES")} de ${rows.length.toLocaleString("es-ES")}…`);
      const r = await sb.schema("ax").from("facturas_compras_lineas").upsert(rows.slice(i, i+500).map(x => Object.assign({ carga_id:id, cargado_en:new Date().toISOString() }, x)), { onConflict:"proveedor_cuenta,factura_id,factura_interna,linea" });
      if (r.error) throw r.error; }
    // 2) se quitan las líneas de esos meses que ya no vienen en el fichero (anuladas o corregidas en AX)
    paso = "quitar las líneas que ya no están en el fichero";
    for (const k of meses){ set(`Revisando ${txtMes(k)}…`);
      const d = await sb.schema("ax").from("facturas_compras_lineas").delete().eq("anio", Math.floor(k/100)).eq("mes", k%100).or(`carga_id.is.null,carga_id.neq.${id}`); if (d.error) throw d.error; }
    FI.msg = `Hecho: ${rows.length.toLocaleString("es-ES")} líneas cargadas, facturas hasta el ${fD(hasta)}.`; toast("Facturas de proveedores actualizadas");
    FI.info = null; D.provs = null; D.lineas = {}; DR.arts = null; DR.lineas = {};
  } catch(e){
    console.error(e);
    FI.msg = `No se ha podido cargar (al ${paso}): ${errTxt(e)}.` + (paso === "guardar las líneas" ? " Parte de las líneas pueden haberse actualizado ya: vuelve a subir el mismo fichero." : paso === "leer el fichero" ? " No se ha cambiado nada." : "");
  }
  inp.disabled = false; inp.value = ""; render();
}

/* ===================== Análisis por referencia ===================== */
const R = { refs:[], anio:"", gran:"mes", medida:"uds", prov:null, _last:null };
const DR = { arts:null, cargandoArts:false, lineas:{}, cargando:{}, provNombres:null };

async function cargarArticulos(){
  DR.cargandoArts = true;
  const [a, p] = await Promise.all([
    sb.schema("ax").from("v_compras_articulos").select("*").order("importe_eur", { ascending:false }).range(0, 9999),
    sb.schema("ax").from("v_compras_proveedores").select("proveedor_cuenta,nombre,moneda").range(0, 9999),
  ]);
  DR.cargandoArts = false;
  if (a.error || p.error){ toast("No se han podido cargar los artículos."); DR.arts = []; render(); return; }
  DR.arts = a.data; DR.provNombres = new Map(p.data.map(x => [x.proveedor_cuenta, x.nombre])); render();
}
async function cargarLineasRef(item){
  DR.cargando[item] = true; const out = [];
  for (let i = 0; ; i += 1000){
    const { data, error } = await sb.schema("ax").from("facturas_compras_lineas")
      .select("proveedor_cuenta,proveedor_nombre,factura_id,factura_fecha,articulo_id,articulo_descripcion,unidad_compra,cantidad,precio_compra,unidad_precio,importe_linea_divisa,moneda,importe_eur,linea,pedido_compra")
      .eq("articulo_id", item).order("factura_fecha", { ascending:false }).order("factura_id").order("linea").range(i, i+999);
    if (error){ toast("No se han podido cargar las facturas."); break; }
    for (const r of data) out.push({ prov:r.proveedor_cuenta, provNombre:r.proveedor_nombre, fac:r.factura_id, fecha:r.factura_fecha, item:r.articulo_id, desc:(r.articulo_descripcion||"").split(" | ")[0],
      ud:r.unidad_compra, qty:+r.cantidad, pu:+r.precio_compra/((+r.unidad_precio)||1), imp:+r.importe_linea_divisa, mon:r.moneda || "EUR", eur:+r.importe_eur, ped:r.pedido_compra });
    if (data.length < 1000) break;
  }
  DR.lineas[item] = out; DR.cargando[item] = false; render();
}

export function renderComprasRef(app){
  document.title = "Facturas Proveed.: análisis por referencia";
  cabecera(app, "Facturas Proveed.", "Análisis de las facturas de compra.", { txt:"Operaciones", href:"#operaciones" }, "compras");
  pestanas(app, "compras-ref");
  const box = el("div","pad"); box.style.paddingBottom = "32px"; app.append(box);
  if (!DR.arts){ if (!DR.cargandoArts) cargarArticulos(); box.append(el("div","card empty","Cargando artículos…")); return; }
  const ui = ctx.ui;
  const c = el("div","ctrl");
  const fs = (lab,node) => { const isSel = node.tagName==="SELECT"; const d = el(isSel?"label":"div","fld"); d.append(isSel?lab:el("span",null,lab), node); return d; };
  const opts = DR.arts.map(a => ({ v:a.articulo_id, l:a.articulo_id, sub:`${a.descripcion || ""} · ${a.proveedores} prov. · ${fmtE(+a.importe_eur)}` }));
  c.append(fs("Referencias", ddMulti(ui, "aref", "Artículos", opts, R.refs, n => { R.refs = n; R.prov = null; render(); }, render)));
  const pend = R.refs.filter(r => !DR.lineas[r]);
  for (const r of pend) if (!DR.cargando[r]) cargarLineasRef(r);
  if (!R.refs.length){ box.append(c); box.append(el("div","card empty","Elige una o varias referencias para ver en qué facturas aparecen, a qué proveedores se han comprado y a qué precio.")); return; }
  if (pend.length){ box.append(c); box.append(el("div","card empty","Cargando facturas…")); return; }

  const L = R.refs.flatMap(r => DR.lineas[r]);
  const years = [...new Set(L.map(l => l.fecha.slice(0,4)))].sort();
  const sy = el("select"); const o0 = el("option",null,"Todos"); o0.value = ""; sy.append(o0); for (const y of years){ const o = el("option",null,y); o.value = y; sy.append(o); }
  if (R.anio && !years.includes(R.anio)) R.anio = ""; sy.value = R.anio; sy.addEventListener("change", () => { R.anio = sy.value; render(); });
  const seg = (o,val,on) => { const s2 = el("div","seg"); for (const [v,l] of o){ const bt = el("button",null,l); bt.type = "button"; bt.setAttribute("aria-pressed", String(v===val)); bt.addEventListener("click", () => on(v)); s2.append(bt); } return s2; };
  c.append(fs("Año", sy), fs("Periodo", seg([["anio","Año"],["trim","Trimestre"],["mes","Mes"]], R.gran, v => { R.gran = v; render(); })));
  const eb = el("button","btn","Exportar a Excel"); eb.style.marginLeft = "auto"; eb.addEventListener("click", exportarRef); c.append(eb);
  box.append(c);
  const lp = L.filter(l => !R.anio || l.fecha.startsWith(R.anio));
  const sel = R.prov ? lp.filter(l => l.prov === R.prov) : lp;
  const pname = cod => (DR.provNombres && DR.provNombres.get(cod)) || cod;

  // Indicadores (en euros, para poder comparar proveedores con distinta moneda)
  const q = sel.reduce((a,l) => a+l.qty, 0), e = sel.reduce((a,l) => a+l.eur, 0);
  const k = el("div","kpis"); const kp = (t,v) => { const d = el("div","kpi"); d.append(el("small",null,t), el("b",null,v)); return d; };
  k.append(kp("Unidades compradas", fmtN(q)), kp("Importe", fmtM(e,"EUR",0)), kp("Precio medio", q ? fmtM(e/q,"EUR",2) : "—"),
    kp("Facturas", String(new Set(sel.map(l => l.prov+"|"+l.fac)).size)), kp("Proveedores", String(new Set(sel.map(l => l.prov)).size)),
    kp("Última compra", sel.length ? dLong(parseKey(sel.map(l => l.fecha).sort().pop())) : "—"));
  box.append(k);

  // Resumen por proveedor
  box.append(el("h2","sec","Resumen por proveedor"));
  box.append(el("p","hint","Pulsa un proveedor para ver solo sus facturas. Los precios se comparan en euros (contravalor contable); el precio en la moneda de la factura está en el detalle."));
  const pv = new Map(); for (const l of lp){ const key = l.prov+"|"+l.item; const x = pv.get(key) || { prov:l.prov, item:l.item, desc:l.desc, ud:l.ud, q:0, e:0, i:0, mon:l.mon, n:new Set(), ult:"", ultPu:null }; x.q += l.qty; x.e += l.eur; x.i += l.imp; x.n.add(l.fac); if (l.fecha > x.ult){ x.ult = l.fecha; x.ultPu = l.pu; x.mon = l.mon; } pv.set(key, x); }
  const prow = [...pv.values()].sort((a,b) => b.e - a.e);
  const tw = el("div","tblwrap"); const t = el("table","tbl pivot");
  const th = el("thead"), hr = el("tr"); for (const [x,cl] of [["Proveedor",""],["Artículo",""],["Descripción",""],["Unidad",""],["Facturas","n"],["Unidades","n"],["Importe (EUR)","n"],["Precio medio (EUR)","n"],["Último precio",""],["Última factura",""]]) hr.append(el("th",cl,x)); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const x of prow){
    const tr = el("tr", R.prov === x.prov ? "sel" : ""); tr.title = "Ver solo las facturas de este proveedor";
    tr.addEventListener("click", () => { R.prov = R.prov === x.prov ? null : x.prov; render(); });
    tr.append(el("td",null,pname(x.prov)), el("td",null,x.item), el("td",null,x.desc), el("td",null,x.ud||""), el("td","n",String(x.n.size)), el("td","n",fmtN(x.q)), el("td","n",fmtM(x.e,"EUR",2)),
      el("td","n", x.q ? fmtM(x.e/x.q,"EUR",2) : ""), el("td","n", fmtM(x.ultPu, x.mon, 2)), el("td",null, x.ult ? dLong(parseKey(x.ult)) : ""));
    tb.append(tr);
  }
  t.append(tb); tw.append(t); box.append(tw);

  // Evolución por periodo
  box.append(el("h2","sec","Evolución"));
  const ms = el("div","measure"); ms.append(seg([["uds","Unidades"],["precio","Precio medio (EUR)"],["imp","Importe (EUR)"]], R.medida, v => { R.medida = v; render(); })); box.append(ms);
  const perKeyR = (f,g) => { const y = f.slice(0,4), m = +f.slice(5,7); return g==="anio" ? y : g==="trim" ? `${y}-T${Math.ceil(m/3)}` : f.slice(0,7); };
  const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
  const perLab = (k2,g) => g==="anio" ? k2 : g==="trim" ? k2.replace("-"," ") : MES[+k2.slice(5,7)-1]+" "+k2.slice(0,4);
  const per = [...new Set(sel.map(l => perKeyR(l.fecha, R.gran)))].sort();
  const ev = new Map(); for (const l of sel){ const key = l.item+"|"+l.prov; const x = ev.get(key) || { item:l.item, prov:l.prov, p:{} }; const pk = perKeyR(l.fecha, R.gran); const c2 = x.p[pk] || { q:0, e:0 }; c2.q += l.qty; c2.e += l.eur; x.p[pk] = c2; ev.set(key, x); }
  const val = c3 => !c3 ? null : R.medida==="uds" ? c3.q : R.medida==="imp" ? c3.e : (c3.q ? c3.e/c3.q : null);
  const show = v => v==null ? "" : R.medida==="uds" ? fmtN(v) : fmtM(v,"EUR",2);
  const tw2 = el("div","tblwrap"); const t2 = el("table","tbl pivot");
  const h2 = el("thead"), hr2 = el("tr"); hr2.append(el("th","code","Artículo"), el("th",null,"Proveedor")); for (const p2 of per) hr2.append(el("th","n",perLab(p2, R.gran))); h2.append(hr2); t2.append(h2);
  const b2 = el("tbody"); for (const x of [...ev.values()]){ const tr = el("tr"); tr.append(el("td","code",x.item), el("td",null,pname(x.prov))); for (const p2 of per) tr.append(el("td","n",show(val(x.p[p2])))); b2.append(tr); }
  t2.append(b2); tw2.append(t2); box.append(tw2);

  // Facturas
  box.append(el("h2","sec","Facturas"));
  if (R.prov){ const fb = el("div","prow"); fb.style.margin = "6px 0 10px"; fb.append(el("span","tag neutral",`Proveedor: ${pname(R.prov)}`)); const qb = el("button","btn small","Ver todos los proveedores"); qb.addEventListener("click", () => { R.prov = null; render(); }); fb.append(qb); box.append(fb); }
  const dw = el("div","tblwrap"); dw.style.maxHeight = "70vh"; const dt = el("table","tbl det");
  const dh = el("thead"), dr = el("tr"); for (const [x,cl] of [["Fecha factura",""],["Nº factura",""],["Proveedor",""],["Artículo",""],["Descripción",""],["Unidad",""],["Cantidad","n"],["Precio","n"],["Total línea","n"],["Total (EUR)","n"],["Pedido",""]]) dr.append(el("th",cl,x)); dh.append(dr); dt.append(dh);
  const db = el("tbody");
  for (const l of [...sel].sort((a,b) => a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)){
    const tr = el("tr", l.qty<0 || l.eur<0 ? "neg" : "");
    tr.append(el("td",null,dLong(parseKey(l.fecha))), el("td",null,l.fac), el("td",null,pname(l.prov)), el("td",null,l.item), el("td",null,l.desc), el("td",null,l.ud||""),
      el("td","n",fmtN(l.qty)), el("td","n",fmtM(l.pu,l.mon,2)), el("td","n",fmtM(l.imp,l.mon,2)), el("td","n",fmtM(l.eur,"EUR",2)), el("td",null,l.ped||""));
    db.append(tr);
  }
  dt.append(db); dw.append(dt); box.append(dw);
  R._last = { sel, prow, ev:[...ev.values()], per, perLab, pname };
}

function exportarRef(){
  const X = R._last; if (!X) return; const wb = XLSX.utils.book_new();
  const A1 = [["Proveedor","Artículo","Descripción","Unidad","Facturas","Unidades","Importe (EUR)","Precio medio (EUR)","Último precio","Moneda","Última factura"]];
  for (const x of X.prow) A1.push([X.pname(x.prov), x.item, x.desc, x.ud||"", x.n.size, x.q, Math.round(x.e*100)/100, x.q ? Math.round(x.e/x.q*10000)/10000 : "", x.ultPu==null ? "" : Math.round(x.ultPu*10000)/10000, x.mon, x.ult ? xDate(parseKey(x.ult)) : ""]);
  XLSX.utils.book_append_sheet(wb, sheet(A1, [30,18,40,8,9,10,14,16,12,8,13]), "Resumen por proveedor");
  const A2 = [["Fecha factura","Nº factura","Proveedor","Artículo","Descripción","Unidad","Cantidad","Precio","Moneda","Total línea","Total (EUR)","Pedido"]];
  for (const l of [...X.sel].sort((a,b) => a.fecha < b.fecha ? 1 : -1)) A2.push([xDate(parseKey(l.fecha)), l.fac, X.pname(l.prov), l.item, l.desc, l.ud||"", l.qty, Math.round(l.pu*10000)/10000, l.mon, l.imp, l.eur, l.ped||""]);
  XLSX.utils.book_append_sheet(wb, sheet(A2, [13,20,30,18,40,8,10,12,8,12,12,14]), "Facturas");
  const A3 = [["Artículo","Proveedor",...X.per.map(p => X.perLab(p, R.gran))]];
  for (const x of X.ev) A3.push([x.item, X.pname(x.prov), ...X.per.map(p => { const c3 = x.p[p]; if (!c3) return ""; return R.medida==="uds" ? c3.q : R.medida==="imp" ? Math.round(c3.e*100)/100 : (c3.q ? Math.round(c3.e/c3.q*10000)/10000 : ""); })]);
  XLSX.utils.book_append_sheet(wb, sheet(A3, [18,30,...X.per.map(()=>12)]), "Evolución");
  saveXlsx(wb, `Facturas_proveedor_referencias_${safe(R.refs.slice(0,3).join("_"))}_${stamp()}.xlsx`);
}
