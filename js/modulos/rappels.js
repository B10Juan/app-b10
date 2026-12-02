// APP B10 · Comercial › Rappels de clientes
// Una ficha por grupo o cliente (p. ej. Ibergroup) con sus condiciones: cómo se identifican sus facturas,
// reglas de qué no computa o no devenga, líneas del informe (asociados) con sus clientes de AX y columnas del informe.
// Abajo, el detalle del mes (o acumulado) calculado con las facturas de venta (ax.facturas_venta_lineas, migración 40)
// y la exportación a Excel en el formato que se comunica al cliente.
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, saveXlsx, sheet, safe, stamp } from "../util.js";
import { calcular, valorColumna, CAMPOS, CAMPO_EXCEL, OPERADORES, EFECTOS, BASES, ID_CAMPOS } from "./rappels_calc.js";

const MOD = "rappels";
const MES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
const MESL = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const p2 = n => String(n).padStart(2, "0");
const ed = () => nivel(MOD) === "editar";
const cm = () => sb.schema("comercial");
const COLS_DEF = [{ titulo:"TOTAL FACTURACIÓN", base:"computa" }, { titulo:"DEVENGA", base:"devenga" }];

const R = { fichas:null, loading:false, nombre:null, anio:null, mes:null, modo:"mes", anios:[], cargas:[], ultima:new Map(),
  filas:new Map(), cargandoFilas:new Set(), draft:null, tog:new Map(), det:1, verFicha:true, verLineas:false, verAvisos:new Set(), msg:null };

// Importes a la española, con 2 decimales (lo que se comunica al cliente)
const eur = (v, d = 2) => { if (v == null || !isFinite(v)) return ""; const r = Math.round(v * 10 ** d) / 10 ** d; if (!r) return d ? "0,00" : "0";
  const [e, f] = Math.abs(r).toFixed(d).split("."); return (r < 0 ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (f ? "," + f : ""); };
const fec = k => k ? `${k.slice(8,10)}/${k.slice(5,7)}/${k.slice(0,4)}` : "";
// Las condiciones se guardan por año: una ficha por grupo o cliente (nombre) y año
const ficha = () => (R.fichas || []).find(f => f.nombre === R.nombre && f.anio === R.anio) || null;
const nombres = () => [...new Set((R.fichas || []).map(f => f.nombre))].sort((a, b) => a.localeCompare(b, "es"));
const fichasDe = n => (R.fichas || []).filter(f => f.nombre === n).sort((a, b) => b.anio - a.anio);
const pctTxt = v => eur(+v, 2).replace(/,00$/, "") + " %";
const mesesPeriodo = () => R.modo === "acum" ? Array.from({ length:R.mes }, (_, i) => i + 1) : [R.mes];
const txtPeriodo = () => R.modo === "acum" ? `enero–${MESL[R.mes-1]} ${R.anio}` : `${MESL[R.mes-1]} ${R.anio}`;
const diasMes = (a, m) => new Date(a, m, 0).getDate();

// ---------------- Carga de datos ----------------
async function cargarFichas(){
  R.loading = true;
  try{
    const [f, r, l, c, cg] = await Promise.all([
      cm().from("rappel_fichas").select("*").order("nombre"),
      cm().from("rappel_reglas").select("*").order("orden"),
      cm().from("rappel_lineas").select("*").order("orden"),
      cm().from("rappel_clientes").select("*").order("cliente_cod"),
      sb.schema("core").from("cargas").select("id,fichero,periodo,filas,fecha_datos,cargado_en").eq("tipo","facturas_venta").order("cargado_en",{ ascending:false }).limit(50),
    ]);
    for (const x of [f, r, l, c]) if (x.error) throw x.error;
    R.fichas = f.data.map(x => ({ ...x, columnas: Array.isArray(x.columnas) && x.columnas.length ? x.columnas : COLS_DEF,
      reglas:r.data.filter(y => y.ficha_id === x.id), lineas:l.data.filter(y => y.ficha_id === x.id), clientes:c.data.filter(y => y.ficha_id === x.id) }));
    R.cargas = cg.data || [];
    // años: los que tienen facturas cargadas o condiciones guardadas
    const anios = [...new Set([...R.cargas.map(x => +x.periodo), ...R.fichas.map(x => x.anio)].filter(Boolean))].sort((a, b) => b - a);
    R.anios = anios.length ? anios : [new Date().getFullYear()];
    if (!R.anio || !R.anios.includes(R.anio)) R.anio = Math.max(0, ...R.cargas.map(x => +x.periodo || 0)) || R.anios[0];
    if (!R.nombre || !R.fichas.some(f => f.nombre === R.nombre)) R.nombre = nombres()[0] || null;
  } catch(e){ console.error(e); toast("No se han podido cargar las fichas de rappel."); R.fichas = R.fichas || []; }
  R.loading = false; render();
}

const claveFilas = (f, a) => `${f.id}|${f.campo_id}|${f.valor_id}|${a}`;
async function cargarFilas(f, anio){
  const k = claveFilas(f, anio); if (R.cargandoFilas.has(k)) return; R.cargandoFilas.add(k);
  try{
    const out = [];
    for (let i = 0; ; i += 1000){
      const q = sb.schema("ax").from("facturas_venta_lineas")
        .select("id,factura,fecha,mes,cliente_cod,cliente,articulo_id,descripcion,cantidad,importe,producto,articulo_nombre,familia,pct_rappel_ax,tipo_doc")
        .eq("anio", anio).eq(f.campo_id, f.valor_id).order("fecha").order("id").range(i, i + 999);
      const { data, error } = await q; if (error) throw error; out.push(...data); if (data.length < 1000) break;
    }
    // última factura cargada del año (de todos los clientes): indica hasta qué día están los datos
    const u = await sb.schema("ax").from("facturas_venta_lineas").select("fecha").eq("anio", anio).order("fecha",{ ascending:false }).limit(1);
    R.ultima.set(anio, (u.data || [])[0] ? u.data[0].fecha : null);
    R.filas.set(k, out);
    if (R.mes == null){ const um = R.ultima.get(anio); R.mes = um ? +um.slice(5,7) : new Date().getMonth() + 1; }
  } catch(e){ console.error(e); toast("No se han podido leer las facturas de venta."); R.filas.set(k, []); }
  R.cargandoFilas.delete(k); render();
}

// ---------------- Pantalla ----------------
export function renderRappels(app){
  document.title = "Comercial: rappels de clientes";
  cabecera(app, "Rappels de clientes", "Ficha de condiciones de cada grupo o cliente y cálculo de lo que computa y devenga cada mes, con la exportación a Excel para comunicárselo.", { txt:"Comercial" }, MOD);
  const box = el("div","pad rap"); box.style.paddingBottom = "32px"; app.append(box);
  if (!R.fichas){ if (!R.loading) cargarFichas(); box.append(el("div","card empty","Cargando fichas…")); return; }
  const f = ficha();

  // origen de los datos
  const cg = R.cargas.find(x => +x.periodo === R.anio), ult = R.ultima.get(R.anio);
  const ori = el("p","hint");
  if (cg) ori.textContent = `Facturas de venta ${R.anio}: fichero «${cg.fichero}», cargado el ${new Date(cg.cargado_en).toLocaleDateString("es-ES")} (${(cg.filas || 0).toLocaleString("es-ES")} líneas)${ult ? `; la última factura es del ${fec(ult)}` : ""}. Importe = LINEAMOUNTsinDPP (sin DPP), con los abonos en negativo.`;
  else ori.textContent = `Todavía no hay facturas de venta de ${R.anio}. Súbelas con «Actualizar facturas con Excel» (fichero b10_lineas_de_factura_anual_AAAA, hoja «AC.Facturas»).`;
  box.append(ori);

  // controles
  const top = el("div","ctrl");
  const fs = el("div","fld"); const sel = el("select"); sel.setAttribute("aria-label","Grupo o cliente");
  for (const n of nombres()){ const o = el("option", null, n); o.value = n; o.selected = n === R.nombre; sel.append(o); }
  if (!R.fichas.length) sel.append(el("option", null, "No hay fichas"));
  sel.addEventListener("change", () => { R.nombre = sel.value; R.draft = null; R.tog.clear(); render(); });
  fs.append(el("span",null,"Grupo o cliente"), sel); top.append(fs);
  const fa = el("div","fld"); const sa = el("select"); sa.setAttribute("aria-label","Año");
  for (const a of R.anios){ const o = el("option", null, String(a)); o.value = a; o.selected = a === R.anio; sa.append(o); }
  sa.addEventListener("change", () => { R.anio = +sa.value; R.mes = null; R.draft = null; R.tog.clear(); render(); });
  fa.append(el("span",null,"Año"), sa); top.append(fa);
  const fm = el("div","fld"); const sm = el("div","seg");
  MES.forEach((m, i) => { const b = el("button", null, m); b.type = "button"; b.setAttribute("aria-pressed", String(R.mes === i + 1));
    if (ult && R.anio === +ult.slice(0,4) && i + 1 > +ult.slice(5,7)){ b.disabled = true; b.title = "Sin facturas cargadas todavía"; }
    b.addEventListener("click", () => { R.mes = i + 1; render(); }); sm.append(b); });
  fm.append(el("span",null,"Mes"), sm); top.append(fm);
  const fp = el("div","fld"); const sp = el("div","seg");
  for (const [v, t] of [["mes","Mes"],["acum","Acumulado del año"]]){ const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", String(R.modo === v)); b.addEventListener("click", () => { R.modo = v; render(); }); sp.append(b); }
  fp.append(el("span",null,"Periodo"), sp); top.append(fp);
  const acc = el("div","acc");
  if (f){ const ex = el("button","btn","Exportar a Excel"); ex.title = "Informe del periodo en el formato que se comunica, con el detalle de facturas y las condiciones"; ex.addEventListener("click", () => exportar(f)); acc.append(ex); }
  if (ed()){
    const nf = el("button","btn","Nueva ficha"); nf.addEventListener("click", nuevaFicha); acc.append(nf);
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; inp.hidden = true;
    const up = el("button","btn primary","Actualizar facturas con Excel"); up.title = "Subir b10_lineas_de_factura_anual_AAAA (hoja «AC.Facturas»). Sustituye las facturas de ese año.";
    up.addEventListener("click", () => inp.click()); inp.addEventListener("change", () => { if (inp.files[0]) cargarFichero(inp.files[0], inp); });
    acc.append(up, inp);
  }
  top.append(acc); box.append(top);
  if (!R.msg) R.msg = el("p","hint upmsg"); box.append(R.msg);

  if (!R.nombre){ box.append(el("div","card empty", ed() ? "No hay ninguna ficha. Crea la primera con «Nueva ficha»." : "No hay ninguna ficha de rappel.")); return; }
  if (!f){
    // no hay condiciones de este año: se crean copiando las de otro año (y después se cambian)
    const c = el("div","card rap-sinanio"), otras = fichasDe(R.nombre);
    c.append(el("h2",null,`${R.nombre}: no hay condiciones de ${R.anio}`),
      el("p","hint",`Las condiciones se guardan por año y el cálculo de ${R.anio} usa las de ${R.anio} con las facturas de ${R.anio}. Años con condiciones: ${otras.map(x => x.anio).join(", ") || "ninguno"}.`));
    if (ed() && otras.length){ const ref = otras.find(x => x.anio < R.anio) || otras[0];
      const b = el("button","btn primary",`Crear las condiciones de ${R.anio} copiando las de ${ref.anio}`); b.addEventListener("click", () => copiarFicha(ref, R.anio, b)); c.append(b); }
    box.append(c); return;
  }
  // datos del periodo (se calculan antes de pintar la ficha, que muestra a cuánto afecta cada regla)
  const k = claveFilas(f, R.anio);
  if (!R.filas.has(k)){ R._res = null; box.append(seccionFicha(f)); cargarFilas(f, R.anio); box.append(el("div","card empty","Cargando facturas…")); return; }
  if (R.mes == null) R.mes = new Date().getMonth() + 1;
  const meses = new Set(mesesPeriodo());
  const filasP = R.filas.get(k).filter(x => meses.has(x.mes));
  const fc = R.draft || f;   // con la ficha en edición se ve el efecto de los cambios antes de guardar
  // el mínimo de los asociados es anual: se mira con lo facturado en el año hasta el mes elegido
  const acum = new Map(); if (fc.lineas.some(l => l.rappel_pct != null)){
    const ra = calcular(fc, R.filas.get(k).filter(x => x.mes <= R.mes)); for (const L of ra.lineas) acum.set(L.id, L.b.computa); }
  const res = calcular(fc, filasP, { acum });
  R._res = res;
  box.append(seccionFicha(f));

  if (ult && R.anio === +ult.slice(0,4) && R.mes === +ult.slice(5,7) && +ult.slice(8,10) < diasMes(R.anio, R.mes))
    box.append(el("p","rap-aviso",`Ojo: las facturas cargadas llegan al ${fec(ult)}; ${MESL[R.mes-1]} puede no estar completo. Actualiza el Excel antes de comunicarlo.`));

  // indicadores
  const T = res.total, k2 = el("div","kpis");
  const kp = (t, v, s, cl) => { const d = el("div","kpi" + (cl ? " " + cl : "")); d.append(el("small",null,t), el("b",null,v)); if (s) d.append(el("span","delta",s)); return d; };
  k2.append(kp("Facturación que computa", eur(T.computa) + " €", `${txtPeriodo()} · ${res.n} líneas`),
    kp("Devenga rappel", eur(T.devenga) + " €", T.computa ? `${eur(T.devenga / T.computa * 100, 1)} % de lo que computa` : ""),
    kp("Computa sin devengo", eur(T.no_devenga) + " €", "productos de las reglas «no devenga»"));
  if (fc.clientes.some(c => c.marca_propia)) k2.append(kp("Marca propia", eur(T.marca_propia) + " €", "clientes marcados como marca propia"));
  if (fc.pct_rappel != null) k2.append(kp(`Rappel del grupo (${pctTxt(fc.pct_rappel)})`, eur(T.devenga * fc.pct_rappel / 100) + " €", "sobre lo que devenga"));
  if (fc.lineas.some(l => l.rappel_pct != null)){ const n = res.lineas.filter(L => L.rap && L.rap.llega && L.b.rappel_linea).length;
    k2.append(kp("Rappel de asociados", eur(T.rappel_linea) + " €", `${n} asociado${n === 1 ? "" : "s"} con rappel en el periodo`)); }
  box.append(k2);

  box.append(avisos(fc, res));
  box.append(tablaDetalle(fc, res));
}

// ---------------- Ficha: condiciones ----------------
function seccionFicha(f){
  const D = R.draft, x = D || f, edit = !!D;
  const card = el("section","card rap-ficha" + (edit ? " editando" : ""));
  const cab = el("div","rap-cab");
  const tg = el("button","rap-tog"); tg.type = "button"; tg.setAttribute("aria-expanded", String(R.verFicha || edit));
  tg.append(el("span","chev", R.verFicha || edit ? "▾" : "▸"), el("h2",null,`Condiciones ${x.anio} · ${x.nombre}`));
  tg.addEventListener("click", () => { if (!edit){ R.verFicha = !R.verFicha; render(); } });
  cab.append(tg);
  const bts = el("div","rap-bts");
  if (ed() && !edit && !fichasDe(f.nombre).some(z => z.anio === f.anio + 1)){ const cp = el("button","btn small",`Copiar a ${f.anio + 1}`); cp.title = `Crea las condiciones de ${f.anio + 1} a partir de estas, para cambiar lo que sea distinto`; cp.addEventListener("click", () => copiarFicha(f, f.anio + 1, cp)); bts.append(cp); }
  if (ed() && !edit){ const b = el("button","btn small","Editar ficha"); b.addEventListener("click", () => { R.draft = JSON.parse(JSON.stringify(f)); R.verFicha = true; render(); }); bts.append(b); }
  if (edit){
    const g = el("button","btn small primary","Guardar"); g.addEventListener("click", () => guardar(g));
    const c = el("button","btn small","Cancelar"); c.addEventListener("click", () => { R.draft = null; render(); });
    const d = el("button","btn small danger","Eliminar ficha"); d.addEventListener("click", () => eliminar(f));
    bts.append(g, c, d);
  }
  cab.append(bts); card.append(cab);
  if (!R.verFicha && !edit){
    card.append(el("p","hint rap-res", `${ID_CAMPOS[x.campo_id].split(" (")[0]} = ${x.valor_id} · ${x.reglas.length} regla${x.reglas.length === 1 ? "" : "s"} · ${x.lineas.length} líneas en el informe${x.pct_rappel != null ? " · " + pctTxt(x.pct_rappel) + " de rappel del grupo" : ""}${x.lineas.some(l => l.rappel_pct != null) ? " · " + x.lineas.filter(l => l.rappel_pct != null).length + " asociados con rappel" : ""} · ${x.periodicidad}`));
    return card;
  }
  if (edit) card.append(el("p","hint","Los cambios se ven ya en el detalle de abajo; no se guardan hasta pulsar «Guardar»."));

  // 1 · identificación
  const g1 = el("div","rap-grid");
  const dato = (t, v) => { const d = el("div","rap-dato"); d.append(el("small",null,t)); if (typeof v === "string") d.append(el("b",null,v)); else d.append(v); g1.append(d); };
  if (edit){
    const inpT = (k, ph, type) => { const i = el("input"); i.type = type || "text"; i.value = D[k] ?? ""; if (ph) i.placeholder = ph; i.addEventListener("input", () => { D[k] = type === "number" ? (i.value === "" ? null : +i.value) : i.value; }); i.addEventListener("change", () => render()); return i; };
    dato("Nombre de la ficha", inpT("nombre"));
    const s = el("select"); for (const [v, t] of Object.entries(ID_CAMPOS)){ const o = el("option",null,t); o.value = v; o.selected = D.campo_id === v; s.append(o); }
    s.addEventListener("change", () => { D.campo_id = s.value; render(); });
    const w = el("div","rap-id"); w.append(s, el("span",null,"="), inpT("valor_id", "p. ej. IBERGROUP")); dato("Sus facturas son las que tienen", w);
    const pi = inpT("pct_rappel", "opcional", "number"); pi.step = "0.01"; pi.min = "0"; dato("% de rappel del grupo sobre lo que devenga", pi);
    dato("Periodicidad", inpT("periodicidad", "Mensual"));
    const ac = el("label","chk"); const ai = el("input"); ai.type = "checkbox"; ai.checked = D.activo; ai.addEventListener("change", () => { D.activo = ai.checked; }); ac.append(ai, " Ficha activa"); dato("Estado", ac);
  } else {
    dato("Sus facturas son las que tienen", `${ID_CAMPOS[x.campo_id].split(" (")[0]} = ${x.valor_id}`);
    dato("% de rappel del grupo sobre lo que devenga", x.pct_rappel != null ? pctTxt(x.pct_rappel) : "—");
    dato("Periodicidad", x.periodicidad || "—");
    if (!x.activo) dato("Estado", "Inactiva");
  }
  card.append(g1);
  const cd = el("div","rap-cond"); cd.append(el("small",null,"Condiciones del acuerdo"));
  if (edit){ const t = el("textarea"); t.rows = 3; t.value = D.condiciones || ""; t.placeholder = "Acuerdo, tramos, forma de liquidar, a quién se envía…"; t.addEventListener("input", () => { D.condiciones = t.value; }); cd.append(t); }
  else cd.append(el("p",null, x.condiciones || "—"));
  card.append(cd);

  // 2 · reglas
  card.append(el("h3",null,"Reglas: qué no computa o no devenga"));
  card.append(el("p","hint","Todo lo facturado computa y devenga salvo lo que cumpla una de estas reglas. «Computa pero no devenga»: suma en la cifra del rappel, pero no genera rappel. «No computa»: no se tiene en cuenta en nada."));
  const res = R._res && !edit ? R._res : null;
  const tr = el("table","tbl rap-reglas"); const th = el("tr");
  for (const h of ["Efecto","Campo","Condición","Valor","Nota", res ? `Afecta en ${txtPeriodo()}` : "", ""]) th.append(el("th", /Afecta/.test(h) ? "n" : "", h));
  const thead = el("thead"); thead.append(th); tr.append(thead);
  const tb = el("tbody");
  const reglas = x.reglas;
  if (!reglas.length) { const r0 = el("tr"); const td = el("td","empty","Sin reglas: todo computa y devenga."); td.colSpan = 7; r0.append(td); tb.append(r0); }
  reglas.forEach((r, i) => {
    const row = el("tr");
    if (edit){
      const selT = (map, k) => { const s = el("select"); for (const [v, t] of Object.entries(map)){ const o = el("option",null,t); o.value = v; o.selected = r[k] === v; s.append(o); } s.addEventListener("change", () => { r[k] = s.value; render(); }); const td = el("td"); td.append(s); return td; };
      const inp = (k, ph) => { const i2 = el("input"); i2.value = r[k] || ""; i2.placeholder = ph || ""; i2.addEventListener("change", () => { r[k] = i2.value; render(); }); const td = el("td"); td.append(i2); return td; };
      row.append(selT(EFECTOS, "efecto"), selT(CAMPOS, "campo"), selT(OPERADORES, "operador"), inp("valor", "p. ej. PS-SSZ"), inp("nota", "opcional"), el("td"));
      const td = el("td"); const q = el("button","btn small","Quitar"); q.type = "button"; q.addEventListener("click", () => { D.reglas.splice(i, 1); render(); }); td.append(q); row.append(td);
    } else {
      const a = res && res.porRegla.get(r);
      row.append(el("td",null,EFECTOS[r.efecto]), el("td",null,`${CAMPOS[r.campo]}`), el("td",null,OPERADORES[r.operador]), el("td",null,r.valor), el("td",null,r.nota || ""),
        el("td","n", a ? `${a.n} líneas · ${eur(a.importe)} €` : "—"), el("td"));
    }
    tb.append(row);
  });
  tr.append(tb); const tw = el("div","tblwrap"); tw.append(tr); card.append(tw);
  if (edit){ const b = el("button","btn small","＋ Añadir regla"); b.type = "button"; b.addEventListener("click", () => { D.reglas.push({ efecto:"no_devenga", campo:"producto", operador:"igual", valor:"", nota:"", orden:D.reglas.length + 1 }); render(); }); card.append(b); }

  // 3 · líneas del informe y clientes
  const lt = el("button","rap-tog sub"); lt.type = "button"; lt.setAttribute("aria-expanded", String(R.verLineas || edit));
  lt.append(el("span","chev", R.verLineas || edit ? "▾" : "▸"), el("h3",null,`Líneas del informe y sus clientes de AX (${x.lineas.length})`));
  lt.addEventListener("click", () => { if (!edit){ R.verLineas = !R.verLineas; render(); } });
  card.append(lt);
  if (R.verLineas || edit){
    card.append(el("p","hint","Cada línea es una fila del informe (p. ej. un asociado del grupo) y suma las facturas de sus clientes. Un cliente marcado como «marca propia» suma en su línea y, además, en la columna de marca propia. Las líneas sin clientes salen a cero. Rappel del asociado: % sobre lo que devenga la línea, si en el año su facturación (lo que computa, con lo que no devenga incluido) llega al mínimo; sin mínimo, se aplica siempre."));
    const tl = el("table","tbl rap-lineas"); const h = el("tr"); for (const t of ["#","Línea del informe","Clientes de AX (código · nombre · marca propia)","Rappel asociado %","Mínimo de venta €",""]) h.append(el("th",/Rappel|Mínimo/.test(t) ? "n" : null,t));
    const hd = el("thead"); hd.append(h); tl.append(hd); const b2 = el("tbody");
    const lin = x.lineas.slice().sort((a, b) => a.orden - b.orden);
    lin.forEach((l, i) => {
      const row = el("tr"); row.append(el("td","n",String(i + 1)));
      const cls = x.clientes.filter(c => c.linea_id === l.id);
      if (edit){
        const tdn = el("td"); const n = el("input"); n.value = l.nombre; n.addEventListener("change", () => { l.nombre = n.value; render(); }); tdn.append(n); row.append(tdn);
        const tdc = el("td","rap-cls");
        cls.forEach(c => { const sp = el("span","rap-cl"); sp.append(el("b",null,c.cliente_cod), " ", c.cliente_nombre || "");
          const mpl = el("label","chk"); const mpi = el("input"); mpi.type = "checkbox"; mpi.checked = c.marca_propia; mpi.addEventListener("change", () => { c.marca_propia = mpi.checked; render(); }); mpl.append(mpi, " marca propia"); sp.append(mpl);
          const q = el("button","btn small","×"); q.type = "button"; q.title = "Quitar este cliente de la línea"; q.addEventListener("click", () => { D.clientes = D.clientes.filter(z => z !== c); render(); }); sp.append(q); tdc.append(sp); });
        const add = el("input"); add.placeholder = "＋ código de cliente"; add.size = 14; add.setAttribute("list","rap-dl-cli");
        add.addEventListener("change", () => { const cod = add.value.trim().split(" ")[0]; if (!cod) return;
          if (D.clientes.some(z => z.cliente_cod === cod)){ toast(`El cliente ${cod} ya está en otra línea`); add.value = ""; return; }
          D.clientes.push({ linea_id:l.id, cliente_cod:cod, cliente_nombre:nombreCliente(cod), marca_propia:false }); render(); });
        tdc.append(add); row.append(tdc);
        const num = (k, ph) => { const td = el("td","n"); const i3 = el("input"); i3.type = "number"; i3.step = "0.01"; i3.min = "0"; i3.className = "rap-num"; i3.placeholder = ph; i3.value = l[k] ?? "";
          i3.addEventListener("change", () => { l[k] = i3.value === "" ? null : +i3.value; render(); }); td.append(i3); return td; };
        row.append(num("rappel_pct", "sin rappel"), num("rappel_umbral", "sin mínimo"));
        const tda = el("td","rap-ord");
        const up = el("button","btn small","↑"); up.type = "button"; up.disabled = i === 0; up.title = "Subir"; up.addEventListener("click", () => { [lin[i-1].orden, l.orden] = [l.orden, lin[i-1].orden]; render(); });
        const dn = el("button","btn small","↓"); dn.type = "button"; dn.disabled = i === lin.length - 1; dn.title = "Bajar"; dn.addEventListener("click", () => { [lin[i+1].orden, l.orden] = [l.orden, lin[i+1].orden]; render(); });
        const q = el("button","btn small","Quitar"); q.type = "button"; q.addEventListener("click", () => { D.lineas = D.lineas.filter(z => z !== l); D.clientes = D.clientes.filter(z => z.linea_id !== l.id); render(); });
        tda.append(up, dn, q); row.append(tda);
      } else {
        row.append(el("td",null,l.nombre));
        const tdc = el("td","rap-cls"); if (!cls.length) tdc.append(el("span","hint","sin clientes"));
        cls.forEach(c => { const sp = el("span","rap-cl"); sp.append(el("b",null,c.cliente_cod), " ", c.cliente_nombre || ""); if (c.marca_propia) sp.append(" ", el("span","tag mod","marca propia")); tdc.append(sp); });
        row.append(tdc, el("td","n", l.rappel_pct != null ? pctTxt(l.rappel_pct) : ""), el("td","n", l.rappel_pct != null ? (l.rappel_umbral != null ? eur(+l.rappel_umbral, 0) + " €" : "sin mínimo") : ""), el("td"));
      }
      b2.append(row);
    });
    tl.append(b2); const w2 = el("div","tblwrap"); w2.append(tl); card.append(w2);
    if (edit){
      const dl = el("datalist"); dl.id = "rap-dl-cli"; for (const [cod, nom] of clientesGrupo()){ const o = el("option"); o.value = `${cod} ${nom}`; dl.append(o); } card.append(dl);
      const fila = el("div","rap-bts izq");
      const b = el("button","btn small","＋ Añadir línea"); b.type = "button"; b.addEventListener("click", () => { D.lineas.push({ id:"n" + Date.now(), nombre:"Nueva línea", orden:Math.max(0, ...D.lineas.map(z => z.orden)) + 1 }); render(); });
      const sa = sinAsignar(D);
      const b2b = el("button","btn small",`＋ Una línea por cada cliente sin asignar (${sa.length})`); b2b.type = "button"; b2b.disabled = !sa.length;
      b2b.title = "Crea una línea con el nombre del cliente para cada cliente del grupo que aún no está en ninguna línea";
      b2b.addEventListener("click", () => { let o = Math.max(0, ...D.lineas.map(z => z.orden)); for (const [cod, nom] of sa){ const id = "n" + cod + Date.now(); D.lineas.push({ id, nombre:nom, orden:++o }); D.clientes.push({ linea_id:id, cliente_cod:cod, cliente_nombre:nom, marca_propia:false }); } render(); });
      fila.append(b, b2b); card.append(fila);
    }
  }

  // 4 · columnas del informe
  card.append(el("h3",null,"Columnas del informe"));
  if (edit){
    const tc = el("table","tbl rap-cols"); const h = el("tr"); for (const t of ["Título de la columna","Qué importe lleva",""]) h.append(el("th",null,t));
    const hd = el("thead"); hd.append(h); tc.append(hd); const b3 = el("tbody");
    D.columnas.forEach((c, i) => { const row = el("tr");
      const t1 = el("td"); const n = el("input"); n.value = c.titulo; n.addEventListener("change", () => { c.titulo = n.value; render(); }); t1.append(n);
      const t2 = el("td"); const s = el("select"); for (const [v, t] of Object.entries(BASES)){ const o = el("option",null,t); o.value = v; o.selected = c.base === v; s.append(o); } s.addEventListener("change", () => { c.base = s.value; render(); }); t2.append(s);
      const t3 = el("td","rap-ord");
      const up = el("button","btn small","↑"); up.type = "button"; up.disabled = !i; up.addEventListener("click", () => { [D.columnas[i-1], D.columnas[i]] = [D.columnas[i], D.columnas[i-1]]; render(); });
      const q = el("button","btn small","Quitar"); q.type = "button"; q.disabled = D.columnas.length === 1; q.addEventListener("click", () => { D.columnas.splice(i, 1); render(); });
      t3.append(up, q); row.append(t1, t2, t3); b3.append(row); });
    tc.append(b3); card.append(tc);
    const b = el("button","btn small","＋ Añadir columna"); b.type = "button"; b.addEventListener("click", () => { D.columnas.push({ titulo:"NUEVA COLUMNA", base:"computa" }); render(); }); card.append(b);
  } else {
    const ul = el("ul","rap-colist"); for (const c of x.columnas){ const li = el("li"); li.append(el("b",null,c.titulo), ` = ${BASES[c.base] || c.base}`); ul.append(li); } card.append(ul);
  }
  return card;
}

// clientes con facturas en el grupo este año (para añadirlos a una línea)
function clientesGrupo(){
  const f = ficha(); if (!f) return new Map();
  const filas = R.filas.get(claveFilas(R.draft || f, R.anio)) || R.filas.get(claveFilas(f, R.anio)) || [];
  const m = new Map(); for (const r of filas) if (r.cliente_cod && !m.has(r.cliente_cod)) m.set(r.cliente_cod, r.cliente || r.cliente_cod);
  return new Map([...m.entries()].sort((a, b) => a[1].localeCompare(b[1], "es")));
}
const nombreCliente = cod => clientesGrupo().get(cod) || null;
const sinAsignar = x => [...clientesGrupo().entries()].filter(([cod]) => !x.clientes.some(c => c.cliente_cod === cod));

// ---------------- Avisos ----------------
function avisos(fc, res){
  const w = el("div","rap-avisos");
  const caja = (id, cls, titulo, cuerpo) => {
    const d = el("div","rap-av " + cls); const ab = R.verAvisos.has(id);
    const b = el("button","rap-tog"); b.type = "button"; b.setAttribute("aria-expanded", String(ab)); b.append(el("span","chev", ab ? "▾" : "▸"), el("span",null,titulo));
    b.addEventListener("click", () => { ab ? R.verAvisos.delete(id) : R.verAvisos.add(id); render(); }); d.append(b);
    if (ab) d.append(cuerpo()); w.append(d);
  };
  const tabla = (filas, cols) => { const t = el("table","tbl"); const h = el("tr"); for (const c of cols) h.append(el("th", c[2] || "", c[0])); const hd = el("thead"); hd.append(h); t.append(hd);
    const b = el("tbody"); for (const r of filas.slice(0, 300)){ const tr = el("tr"); for (const c of cols) tr.append(el("td", c[2] || "", c[1](r))); b.append(tr); } t.append(b); const tw = el("div","tblwrap rap-avt"); tw.append(t); return tw; };
  const sa = res.sinAsignar;
  if (sa.n) caja("sa","bad",`${sa.hijos.size} cliente${sa.hijos.size === 1 ? "" : "s"} del grupo sin línea en el informe (${eur(sa.b.computa)} €): asígnalos en la ficha`,
    () => tabla([...sa.hijos.values()], [["Código", c => c.cod || ""], ["Cliente", c => c.nombre], ["Computa", c => eur(c.b.computa), "n"], ["Devenga", c => eur(c.b.devenga), "n"]]));
  if (res.difAx.length) caja("ax","warn",`${res.difAx.length} línea${res.difAx.length === 1 ? "" : "s"} en las que AX dice lo contrario que la ficha sobre si devenga (${eur(res.difAx.reduce((s, r) => s + (+r.importe || 0), 0))} €)`,
    () => tabla(res.difAx, [["Factura", r => r.factura], ["Fecha", r => fec(r.fecha)], ["Cliente", r => r.cliente], ["Producto", r => r.producto], ["Artículo", r => r.articulo_nombre || ""], ["Importe", r => eur(+r.importe), "n"],
      ["% rappel AX", r => eur(+r.pct_rappel_ax * 100, 2) + " %", "n"], ["Según la ficha", r => r.devenga ? "devenga" : "no devenga"]]));
  if (res.excluidas.length) caja("ex","info",`${res.excluidas.length} línea${res.excluidas.length === 1 ? "" : "s"} excluida${res.excluidas.length === 1 ? "" : "s"} por reglas «no computa» (${eur(res.excluidas.reduce((s, r) => s + (+r.importe || 0), 0))} €)`,
    () => tabla(res.excluidas, [["Factura", r => r.factura], ["Fecha", r => fec(r.fecha)], ["Cliente", r => r.cliente], ["Producto", r => r.producto], ["Artículo", r => r.articulo_nombre || ""], ["Importe", r => eur(+r.importe), "n"]]));
  return w;
}

// ---------------- Detalle del periodo ----------------
function tablaDetalle(fc, res){
  const w = el("section","rap-det");
  const h = el("div","rap-cab"); h.append(el("h2",null,`Detalle · ${txtPeriodo()}`));
  const ctl = el("div","fld rap-nivel"); const sg = el("div","seg");
  ["Línea","Cliente","Producto","Factura"].forEach((t, i) => { const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(R.det === i + 1)); b.addEventListener("click", () => { R.det = i + 1; R.tog.clear(); render(); }); sg.append(b); });
  ctl.append(el("span",null,"Desplegar hasta"), sg); h.append(ctl); w.append(h);
  const cols = fc.columnas;
  const t = el("table","rtbl rap-tbl"); const th = el("thead"), hr = el("tr");
  hr.append(el("th","l fix","Línea del informe › cliente › producto › factura"));
  for (const c of cols){ const x = el("th","n"); x.append(c.titulo); x.append(el("br")); x.append(el("small",null,BASES[c.base] || "")); hr.append(x); }
  th.append(hr); t.append(th);
  const tb = el("tbody");
  const abierto = (path, d) => R.tog.has(path) ? R.tog.get(path) : d < R.det;
  const celdas = (tr, b) => { for (const c of cols){ const v = valorColumna(b, c, fc); const td = el("td","n" + (v < 0 ? " neg" : ""), v ? eur(v) : "0,00"); if (!v) td.classList.add("cero"); tr.append(td); } };
  const fila = (d, path, etiqueta, b, tiene, extra) => {
    const open = tiene && abierto(path, d);
    const tr = el("tr","rap-l" + d + (open ? " open" : "") + (tiene ? " clic" : ""));
    const td = el("td","l fix");
    td.append(el("span","chev", tiene ? (open ? "▾" : "▸") : ""), etiqueta); if (extra) td.append(extra);
    tr.append(td); celdas(tr, b);
    if (tiene) tr.addEventListener("click", () => { R.tog.set(path, !open); render(); });
    tb.append(tr); return open;
  };
  for (const L of res.lineas){
    const pL = "L" + L.id;
    const eL = el("b",null,L.nombre); const xL = L.id == null ? el("span","tag bad","asignar") : L.n ? el("small",null,` ${L.hijos.size} cliente${L.hijos.size === 1 ? "" : "s"} · ${L.n} líneas`) : null;
    const sx = el("span"); if (xL) sx.append(" ", xL);
    if (L.rap){ const t = L.rap.llega ? `rappel ${pctTxt(L.rap.pct)}` : `rappel ${pctTxt(L.rap.pct)} · le faltan ${eur(L.rap.falta, 0)} €`;
      const tg = el("span","tag " + (L.rap.llega ? "ok" : "neutral"), t); tg.title = L.rap.umbral == null ? "Sin mínimo de venta" : `Mínimo ${eur(L.rap.umbral, 0)} € de facturación en el año; lleva ${eur(L.rap.base, 0)} € hasta ${MESL[R.mes-1]}`; sx.append(" ", tg); }
    if (!fila(1, pL, eL, L.b, L.n > 0, sx)) continue;
    for (const C of [...L.hijos.values()].sort((a, b) => b.b.computa - a.b.computa)){
      const pC = pL + "|" + C.id; const ex = el("small",null,` ${C.cod}`); const s = el("span"); s.append(ex); if (C.marca_propia) s.append(" ", el("span","tag mod","marca propia"));
      if (!fila(2, pC, C.nombre, C.b, true, s)) continue;
      for (const P of [...C.hijos.values()].sort((a, b) => b.b.computa - a.b.computa)){
        const pP = pC + "|" + P.id; const s2 = el("span"); s2.append(el("small",null,` ${P.filas.length} líneas`));
        if (!P.devenga) s2.append(" ", el("span","tag warn", P.regla && P.regla.nota ? `no devenga · ${P.regla.nota}` : "no devenga"));
        if (!fila(3, pP, P.nombre, P.b, true, s2)) continue;
        for (const r of P.filas){
          const s3 = el("span","rap-fac"); s3.append(el("b",null,r.factura), ` ${fec(r.fecha)} · ${r.articulo_id || ""} ${r.articulo_nombre || r.descripcion || ""}${r.cantidad != null ? " · " + eur(+r.cantidad, 0) + " ud" : ""}`);
          fila(4, pP + "|" + r.id, s3, r.b, false);
        }
      }
    }
  }
  t.append(tb);
  const tf = el("tfoot"), fr = el("tr"); fr.append(el("td","l fix","TOTAL")); celdas(fr, res.total); tf.append(fr); t.append(tf);
  const tw = el("div","rwrap"); tw.append(t); w.append(tw);
  w.append(el("p","hint","Pulsa una fila para desplegarla. Las líneas del informe sin facturas en el periodo salen a cero, como en el informe que se comunica."));
  return w;
}

// ---------------- Guardar, crear y eliminar fichas ----------------
async function guardar(btn){
  const D = R.draft, f = ficha();
  const err = t => { toast(t); btn.disabled = false; };
  if (!D.nombre.trim()) return err("Pon un nombre a la ficha.");
  if (!D.valor_id.trim()) return err("Indica cómo se identifican sus facturas (p. ej. SHOPGROUPID = IBERGROUP).");
  if (D.reglas.some(r => !String(r.valor || "").trim())) return err("Hay reglas sin valor: complétalas o quítalas.");
  if (D.lineas.some(l => !String(l.nombre || "").trim())) return err("Hay líneas del informe sin nombre.");
  if (!D.columnas.length || D.columnas.some(c => !String(c.titulo || "").trim())) return err("Revisa las columnas del informe: todas necesitan título.");
  btn.disabled = true;
  try{
    const u = await cm().from("rappel_fichas").update({ nombre:D.nombre.trim(), campo_id:D.campo_id, valor_id:D.valor_id.trim(), pct_rappel:D.pct_rappel ?? null,
      periodicidad:(D.periodicidad || "").trim() || "Mensual", condiciones:D.condiciones || null, columnas:D.columnas, activo:!!D.activo, actualizado_en:new Date().toISOString() }).eq("id", f.id);
    if (u.error) throw u.error;
    // reglas, líneas y clientes: se sustituyen
    let x = await cm().from("rappel_reglas").delete().eq("ficha_id", f.id); if (x.error) throw x.error;
    if (D.reglas.length){ x = await cm().from("rappel_reglas").insert(D.reglas.map((r, i) => ({ ficha_id:f.id, efecto:r.efecto, campo:r.campo, operador:r.operador, valor:String(r.valor).trim(), nota:r.nota || null, orden:i + 1 }))); if (x.error) throw x.error; }
    x = await cm().from("rappel_lineas").delete().eq("ficha_id", f.id); if (x.error) throw x.error;   // borra también sus clientes
    const lin = D.lineas.slice().sort((a, b) => a.orden - b.orden);
    if (lin.length){
      const ins = await cm().from("rappel_lineas").insert(lin.map((l, i) => ({ ficha_id:f.id, nombre:l.nombre.trim(), orden:i + 1,
        rappel_pct:l.rappel_pct ?? null, rappel_umbral:l.rappel_pct == null ? null : (l.rappel_umbral ?? null) }))).select("id,orden");
      if (ins.error) throw ins.error;
      const nuevo = new Map(lin.map((l, i) => [l.id, ins.data.find(z => z.orden === i + 1).id]));
      const cl = D.clientes.filter(c => nuevo.has(c.linea_id)).map(c => ({ ficha_id:f.id, linea_id:nuevo.get(c.linea_id), cliente_cod:c.cliente_cod, cliente_nombre:c.cliente_nombre || null, marca_propia:!!c.marca_propia }));
      if (cl.length){ x = await cm().from("rappel_clientes").insert(cl); if (x.error) throw x.error; }
    }
    R.draft = null; toast("Ficha guardada"); await cargarFichas();
  } catch(e){ console.error(e); err("No se ha podido guardar: " + (e.message || "error")); }
}

async function nuevaFicha(){
  const nombre = (prompt(`Nombre de la ficha (grupo o cliente), p. ej. «Ibergroup». Se crean las condiciones de ${R.anio}:`) || "").trim(); if (!nombre) return;
  const valor = (prompt(`¿Qué SHOPGROUPID tienen sus facturas? (p. ej. IBERGROUP)\nSi es un cliente suelto, déjalo vacío y después elige «Código de cliente» al editar la ficha.`) || "").trim().toUpperCase();
  const r = await cm().from("rappel_fichas").insert({ nombre, anio:R.anio, campo_id:"shopgroup", valor_id:valor || "(por definir)", columnas:COLS_DEF }).select("id").single();
  if (r.error){ toast(/duplicate|unique/.test(r.error.message) ? `Ya hay condiciones de ${nombre} para ${R.anio}` : "No se ha podido crear la ficha"); return; }
  R.nombre = nombre; await cargarFichas();
  R.draft = JSON.parse(JSON.stringify(ficha())); R.verFicha = true; render();
  toast("Ficha creada: completa las reglas, las líneas del informe y las columnas, y pulsa «Guardar».");
}

async function eliminar(f){
  if (!confirm(`¿Eliminar las condiciones ${f.anio} de «${f.nombre}» con sus reglas, líneas y clientes? Las de otros años y las facturas no se borran.`)) return;
  const r = await cm().from("rappel_fichas").delete().eq("id", f.id);
  if (r.error){ toast("No se ha podido eliminar"); return; }
  R.draft = null; toast("Condiciones eliminadas"); await cargarFichas();
}

// Copia las condiciones de un año (ficha, reglas, líneas con su rappel y clientes) a otro año
async function copiarFicha(f, anio, btn){
  if (!confirm(`¿Crear las condiciones ${anio} de «${f.nombre}» copiando las de ${f.anio}? Después podrás cambiar lo que sea distinto.`)) return;
  if (btn) btn.disabled = true;
  const r = await cm().rpc("copiar_ficha_rappel", { p_ficha:f.id, p_anio:anio });
  if (r.error){ console.error(r.error); toast("No se han podido copiar: " + (r.error.message || "error")); if (btn) btn.disabled = false; return; }
  R.anio = anio; R.nombre = f.nombre; R.mes = null; toast(`Condiciones ${anio} creadas`); await cargarFichas();
}

// ---------------- Exportación a Excel (formato que se comunica) ----------------
function exportar(f){
  const res = R._res; if (!res){ toast("Todavía se están cargando los datos"); return; }
  const fc = R.draft || f, cols = fc.columnas, wb = XLSX.utils.book_new(), r2 = v => Math.round((v || 0) * 100) / 100;
  const ms = mesesPeriodo(), a = R.anio, d1 = `01/${p2(ms[0])}/${a}`, d2 = `${p2(diasMes(a, ms[ms.length-1]))}/${p2(ms[ms.length-1])}/${a}`;
  // Hoja 1: el informe (una fila por línea; los totales con fórmulas)
  const A = [[], ["", "Periodo:"], ["", `${d1} - ${d2}`], [], ["", "ASOCIADO", ...cols.map(c => c.titulo)]];
  const ini = 6; const L = res.lineas.filter(l => l.id != null);
  for (const l of L) A.push(["", l.nombre, ...cols.map(c => r2(valorColumna(l.b, c, fc)))]);
  if (res.sinAsignar.n) A.push(["", "SIN ASIGNAR (revisar)", ...cols.map(c => r2(valorColumna(res.sinAsignar.b, c, fc)))]);
  const fin = ini + L.length - 1 + (res.sinAsignar.n ? 1 : 0);
  const letra = i => XLSX.utils.encode_col(i);
  A.push(["", "TOTAL", ...cols.map((c, i) => ({ f:`SUBTOTAL(9,${letra(i + 2)}${ini}:${letra(i + 2)}${fin})` }))]);
  const ws = sheet(A, [3, 26, ...cols.map(() => 20)]);
  for (let r = ini; r <= fin + 1; r++) cols.forEach((c, i) => { const cell = ws[letra(i + 2) + r]; if (cell) cell.z = "#,##0.00"; });
  const nomHoja = R.modo === "acum" ? `ene-${MES[R.mes-1]}` : MES[R.mes-1];
  XLSX.utils.book_append_sheet(wb, ws, nomHoja);
  // Hoja 2: detalle de las líneas de factura con su clasificación
  const lin = new Map(fc.lineas.map(l => [l.id, l.nombre])), cli = new Map(fc.clientes.map(c => [c.cliente_cod, c]));
  const B = [["Línea del informe","Código cliente","Cliente","Factura","Fecha","Producto","Artículo","Nombre del artículo","Cantidad","Importe (sin DPP)","Computa","Devenga","Marca propia","Regla aplicada","% rappel AX"]];
  const todas = []; for (const l of res.lineas) for (const c of l.hijos.values()) for (const p of c.hijos.values()) for (const r of p.filas) todas.push([l, c, p, r]);
  for (const [l, c, p, r] of todas.sort((x, y) => (x[0].orden - y[0].orden) || String(x[3].fecha).localeCompare(String(y[3].fecha)))){
    const cl = cli.get(r.cliente_cod);
    B.push([l.id == null ? "SIN ASIGNAR" : lin.get(l.id) || l.nombre, r.cliente_cod, r.cliente, r.factura, r.fecha ? new Date(r.fecha + "T00:00:00") : "", r.producto, r.articulo_id || "", r.articulo_nombre || "",
      r.cantidad == null ? "" : +r.cantidad, r2(+r.importe), "Sí", r.devenga ? "Sí" : "No", cl && cl.marca_propia ? "Sí" : "", p.regla ? `${EFECTOS[p.regla.efecto]}: ${CAMPO_EXCEL[p.regla.campo]} ${OPERADORES[p.regla.operador]} ${p.regla.valor}` : "", r.pct_rappel_ax == null ? "" : +r.pct_rappel_ax]);
  }
  for (const r of res.excluidas) B.push(["(excluida)", r.cliente_cod, r.cliente, r.factura, r.fecha ? new Date(r.fecha + "T00:00:00") : "", r.producto, r.articulo_id || "", r.articulo_nombre || "", r.cantidad == null ? "" : +r.cantidad, r2(+r.importe), "No", "No", "", r.regla ? `${EFECTOS[r.regla.efecto]}: ${CAMPO_EXCEL[r.regla.campo]} ${OPERADORES[r.regla.operador]} ${r.regla.valor}` : "", r.pct_rappel_ax == null ? "" : +r.pct_rappel_ax]);
  const wsB = sheet(B, [22,10,36,14,11,12,14,34,9,14,8,8,11,44,10]);
  for (let r = 2; r <= B.length; r++){ const c = wsB["J" + r]; if (c) c.z = "#,##0.00"; const e = wsB["E" + r]; if (e) e.z = "dd/mm/yyyy"; const o = wsB["O" + r]; if (o) o.z = "0.0%"; }
  XLSX.utils.book_append_sheet(wb, wsB, "Detalle facturas");
  // Hoja 3: condiciones de la ficha
  const ult = R.ultima.get(a);
  const C = [[`Condiciones de rappel ${fc.anio} · ${fc.nombre}`], [], ["Sus facturas son las que tienen", `${ID_CAMPOS[fc.campo_id]} = ${fc.valor_id}`], ["% de rappel del grupo sobre lo que devenga", fc.pct_rappel == null ? "" : +fc.pct_rappel / 100],
    ["Periodicidad", fc.periodicidad || ""], ["Condiciones del acuerdo", fc.condiciones || ""], [], ["Reglas"], ["Efecto","Campo","Condición","Valor","Nota"],
    ...fc.reglas.map(r => [EFECTOS[r.efecto], CAMPO_EXCEL[r.campo], OPERADORES[r.operador], r.valor, r.nota || ""]), [], ["Columnas del informe"], ...cols.map(c => [c.titulo, BASES[c.base]]), [],
    ["Líneas del informe","Clientes de AX","Rappel asociado %","Mínimo de venta €"], ...fc.lineas.slice().sort((x, y) => x.orden - y.orden).map(l => [l.nombre, fc.clientes.filter(c => c.linea_id === l.id).map(c => `${c.cliente_cod} ${c.cliente_nombre || ""}${c.marca_propia ? " (marca propia)" : ""}`).join(" · "),
      l.rappel_pct == null ? "" : +l.rappel_pct / 100, l.rappel_pct == null ? "" : (l.rappel_umbral == null ? "sin mínimo" : +l.rappel_umbral)]), [],
    ["Origen de los datos", `Facturas de venta de AX (b10_lineas_de_factura_anual_${a}, hoja AC.Facturas). Importe = LINEAMOUNTsinDPP.${ult ? " Última factura cargada: " + fec(ult) + "." : ""}`], ["Exportado", new Date().toLocaleString("es-ES") + (ctx.me ? " · " + (ctx.me.nombre || ctx.me.email) : "")]];
  const wsC = sheet(C, [34, 90]); if (wsC.B4 && wsC.B4.t === "n") wsC.B4.z = "0.00%";
  XLSX.utils.book_append_sheet(wb, wsC, "Condiciones");
  saveXlsx(wb, `Rappel_${safe(fc.nombre)}_${a}_${R.modo === "acum" ? "acumulado_" : ""}${MES[R.mes-1]}_${stamp()}.xlsx`);
}

// ---------------- Carga del Excel de líneas de factura ----------------
const COLS = [
  // [columna del Excel, obligatoria, campo]
  ["INVOICEID", true, "factura"], ["INVOICEDATE", true, "fecha"], ["ORDERACCOUNT", true, "cliente_cod"], ["NAME", true, "cliente"], ["LINENUM", false, "linea"],
  ["ITEMID", false, "articulo_id"], ["CONFIGID", false, "config_id"], ["INVENTSIZEID", false, "talla_id"], ["NAME2", false, "descripcion"], ["QTY", false, "cantidad"],
  ["SALESPRICE", false, "precio"], ["LINEPERCENT", false, "dto_pct"], ["LINEAMOUNTMST", false, "importe_mst"], ["%DPP", false, "dpp_pct"], ["DPP AMOUNT", false, "dpp_importe"],
  ["LINEAMOUNTsinDPP", true, "importe"], ["SALESGROUP", false, "grupo_comercial"], ["SHOPGROUPID", true, "shopgroup"], ["LEDGERVOUCHER", false, "asiento"], ["VATNUM", false, "nif"],
  ["UEN", false, "uen"], ["FAMILIA", false, "familia"], ["PRODUCTO", true, "producto"], ["ITEMNAME", true, "articulo_nombre"], ["PAIS", false, "pais"], ["Zona", false, "zona"],
  ["NAC / EXT", false, "mercado"], ["Nombre Agente", false, "agente"], ["Nombre Comercial b10", false, "comercial"], ["Ab/Fr", false, "tipo_doc"],
  ["SHOPGroup Rappel", false, "pct_rappel_ax"], ["Importe SHG Rappel", false, "importe_rappel_ax"], ["Provincia Customer", false, "provincia"],
];
const NUM = new Set(["linea","cantidad","precio","dto_pct","importe_mst","dpp_pct","dpp_importe","importe","pct_rappel_ax","importe_rappel_ax"]);
const nrm = x => String(x ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/\s+/g," ").trim();
const S = v => { if (v == null) return null; const s = String(v).trim(); return s && s !== "nan" && !/^#(N\/D|N\/A|¡?REF!|VALOR!|VALUE!)/i.test(s) ? s : null; };
const N = v => { if (v == null || v === "") return null; if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v).trim().replace(/\s|€/g, ""); const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t); return isFinite(x) ? x : null; };
const Dt = v => { if (!v) return null; let d = v;
  if (!(v instanceof Date)){ const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v).trim()); d = m ? new Date(+m[3], +m[2]-1, +m[1]) : new Date(v); }
  if (isNaN(d)) return null; return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`; };

async function cargarFichero(file, inp){
  const msg = R.msg, set = t => { msg.textContent = t; };
  const fin = () => { inp.disabled = false; inp.value = ""; };
  const rechazar = t => { set(t); toast("Fichero no válido: no se ha cargado nada"); fin(); };
  try{
    inp.disabled = true; set("Leyendo el fichero (puede tardar unos segundos)…");
    const buf = await file.arrayBuffer();
    let wb = XLSX.read(buf, { type:"array", cellDates:true, sheets:["AC.Facturas"] });
    let nombre = wb.SheetNames.find(n => wb.Sheets[n] && wb.Sheets[n]["!ref"]);
    if (!nombre){ set("Buscando la hoja en todo el fichero…"); wb = XLSX.read(buf, { type:"array", cellDates:true }); nombre = wb.SheetNames.find(n => nrm(n) === "ac.facturas"); }
    if (!nombre) return rechazar("No se encuentra la hoja «AC.Facturas». No se ha cargado nada.");
    const ws = wb.Sheets[nombre];
    const head = (XLSX.utils.sheet_to_json(ws, { header:1, range:0, defval:null })[0] || []).map(x => x == null ? "" : String(x));
    const hn = head.map(nrm), m = {}; for (const [c] of COLS){ const i = hn.indexOf(nrm(c)); if (i >= 0) m[c] = head[i]; }
    const faltan = COLS.filter(([c, ob]) => ob && !m[c]).map(([c]) => c);
    if (faltan.length) return rechazar(`No es el fichero de líneas de factura: en la hoja «${nombre}» faltan las columnas ${faltan.map(c => "«" + c + "»").join(", ")}. No se ha cargado nada.`);
    set("Comprobando las líneas…");
    const R0 = XLSX.utils.sheet_to_json(ws, { defval:null, raw:true });
    const errores = [], rows = [];
    R0.forEach((r, i) => {
      if (!S(r[m.INVOICEID]) && !S(r[m.NAME])) return;
      const o = {};
      for (const [c, , k] of COLS){ const v = m[c] ? r[m[c]] : null; o[k] = k === "fecha" ? Dt(v) : NUM.has(k) ? N(v) : S(v); }
      const cod = r[m.ORDERACCOUNT]; if (typeof cod === "number") o.cliente_cod = String(cod).padStart(5, "0");
      if (!o.fecha) errores.push(`fila ${i + 2}: «INVOICEDATE» no es una fecha`);
      if (o.importe == null) errores.push(`fila ${i + 2}: «LINEAMOUNTsinDPP» no es un número`);
      rows.push(o);
    });
    if (errores.length) return rechazar(`El fichero tiene ${errores.length} error${errores.length === 1 ? "" : "es"} y no se ha cargado nada: ${errores.slice(0, 5).join("; ")}${errores.length > 5 ? "…" : ""}`);
    if (!rows.length) return rechazar("La hoja no tiene líneas. No se ha cargado nada.");
    // año del fichero: el de la mayoría de las facturas
    const cuenta = {}; for (const r of rows) { const y = r.fecha.slice(0, 4); cuenta[y] = (cuenta[y] || 0) + 1; }
    const anio = +Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0][0];
    const fuera = rows.filter(r => +r.fecha.slice(0, 4) !== anio).length;
    const ult = rows.reduce((mx, r) => r.fecha > mx ? r.fecha : mx, "");
    const total = rows.reduce((s, r) => s + r.importe, 0);
    if (!confirm(`Fichero correcto (hoja «${nombre}»): ${rows.length.toLocaleString("es-ES")} líneas de factura de ${anio}, la última del ${fec(ult)}; total ${eur(total, 0)} €.${fuera ? `\n(${fuera} líneas tienen fecha de otro año: se guardan con su fecha.)` : ""}\n\nSe sustituirán las facturas de ${anio} que hay en la app. ¿Continuar?`)){ set(""); fin(); return; }
    const c = await sb.schema("core").from("cargas").insert({ tipo:"facturas_venta", fichero:file.name, periodo:String(anio), filas:rows.length, importe_total:Math.round(total * 100) / 100,
      fecha_datos:new Date(ult + "T12:00:00").toISOString(), notas:"Carga desde la app (Comercial › Rappels)" }).select("id").single();
    if (c.error) throw c.error;
    const cid = c.data.id;
    // primero se insertan las nuevas y después se borran las anteriores: si algo falla, los datos de antes siguen
    try{
      for (let i = 0; i < rows.length; i += 1000){
        set(`Subiendo líneas: ${Math.min(i + 1000, rows.length).toLocaleString("es-ES")} de ${rows.length.toLocaleString("es-ES")}…`);
        const x = await sb.schema("ax").from("facturas_venta_lineas").insert(rows.slice(i, i + 1000).map(r => ({ ...r, carga_id:cid, anio_fichero:anio })));
        if (x.error) throw x.error;
      }
    } catch(e){ await sb.schema("ax").from("facturas_venta_lineas").delete().eq("carga_id", cid); throw e; }
    set("Quitando las facturas anteriores…");
    const del = await sb.schema("ax").from("facturas_venta_lineas").delete().eq("anio_fichero", anio).neq("carga_id", cid);
    if (del.error) throw del.error;
    set(`Cargadas ${rows.length.toLocaleString("es-ES")} líneas de factura de ${anio} (hasta el ${fec(ult)}).`); toast("Facturas actualizadas");
    for (const k of [...R.filas.keys()]) if (k.endsWith("|" + anio)) R.filas.delete(k);
    R.anio = anio; R.mes = +ult.slice(5, 7); fin(); await cargarFichas();
  } catch(e){ console.error(e); set("No se ha podido cargar: " + (e.message || "error") + ". Los datos anteriores no se han tocado."); toast("Error al cargar el fichero"); fin(); }
}
