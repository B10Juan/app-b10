// APP B10 · Comercial › Rappels de clientes
// Una ficha por grupo o cliente (p. ej. Ibergroup) con sus condiciones: cómo se identifican sus facturas,
// reglas de qué no computa o no devenga, líneas del informe (asociados) con sus clientes de AX y columnas del informe.
// Abajo, el detalle del mes (o acumulado) calculado con las facturas de venta (ax.facturas_venta_lineas, migración 40)
// y la exportación a Excel en el formato que se comunica al cliente.
import { sb, render, cabecera, nivel, ctx } from "../app.js";
import { el, toast, safe, stamp } from "../util.js";
import { conEspera, pasoEspera } from "../espera.js";
import { calcular, valorColumna, escalon, CAMPOS, OPERADORES, EFECTOS, BASES, ID_CAMPOS } from "./rappels_calc.js";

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
const txtEscalado = E => E.map(e => `${e.desde == null || e.desde === "" ? "desde ¿?" : e.desde > 0 ? "desde " + eur(+e.desde, 0) + " €" : "desde 0"} ${pctTxt(e.pct)}`).join(" · ");
// Tabla de escalones [{desde, pct}] (editable con la ficha en edición); info = escalón alcanzado, para marcarlo

// «i» de ayuda: el texto explicativo queda plegado y se despliega al pulsar la «i»
function ayuda(clave, cab, texto){
  if (!R.info) R.info = new Set();
  const p = el("p","hint rap-itxt", texto); p.hidden = !R.info.has(clave);
  const b = el("span","rap-i","i"); b.setAttribute("role","button"); b.tabIndex = 0;
  b.title = "Ver explicación"; b.setAttribute("aria-label","Ver explicación"); b.setAttribute("aria-expanded", String(!p.hidden));
  const tog = e => { e.preventDefault(); e.stopPropagation(); p.hidden = !p.hidden; if (p.hidden) R.info.delete(clave); else R.info.add(clave); b.setAttribute("aria-expanded", String(!p.hidden)); b.classList.toggle("on", !p.hidden); };
  b.classList.toggle("on", !p.hidden);
  b.addEventListener("click", tog); b.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") tog(e); });
  cab.append(b); return p;
}

function tablaEscalado(E, edit, info){
  const t = el("table","tbl rap-esc"); const h = el("tr"); for (const x of ["Desde volumen (€)","%",""]) h.append(el("th", x ? "n" : null, x)); const hd = el("thead"); hd.append(h); t.append(hd);
  const b = el("tbody");
  if (!E.length){ const r = el("tr"); const td = el("td","empty", edit ? "Sin escalones: añade uno (p. ej. desde 0, 3 %)." : "Sin escalones."); td.colSpan = 3; r.append(td); b.append(r); }
  E.forEach((e, i) => {
    const r = el("tr");
    if (info && e.desde != null && +e.desde === info.desde && +e.pct === info.pct) r.classList.add("rap-esc-on");
    if (edit){
      const n = (k, ph) => { const td = el("td","n"); const ip = el("input"); ip.type = "number"; ip.step = "0.01"; ip.min = "0"; ip.className = "rap-num"; ip.placeholder = ph; ip.value = e[k] ?? "";
        ip.addEventListener("change", () => { e[k] = ip.value === "" ? null : +ip.value; render(); }); td.append(ip); return td; };
      const tq = el("td"); const q = el("button","btn small","Quitar"); q.type = "button"; q.addEventListener("click", () => { E.splice(i, 1); render(); }); tq.append(q);
      r.append(n("desde", "pendiente"), n("pct", "%"), tq);
    } else r.append(el("td","n", e.desde == null || e.desde === "" ? "pendiente de definir" : eur(+e.desde, 0) + " €"), el("td","n", pctTxt(e.pct)), el("td"));
    b.append(r);
  });
  t.append(b); const w = el("div","rap-escw"); w.append(t);
  if (edit){ const a = el("button","btn small","＋ Escalón"); a.type = "button"; a.addEventListener("click", () => { E.push({ desde:E.length ? null : 0, pct:null }); render(); }); w.append(a); }
  return w;
}
const mesesPeriodo = () => R.modo === "acum" ? Array.from({ length:R.mes }, (_, i) => i + 1) : [R.mes];
const txtPeriodo = () => R.modo === "acum" ? `enero–${MESL[R.mes-1]} ${R.anio}` : `${MESL[R.mes-1]} ${R.anio}`;
const diasMes = (a, m) => new Date(a, m, 0).getDate();

// ---------------- Carga de datos ----------------
async function cargarFichas(){
  R.loading = true;
  try{
    const [f, r, l, c, cg, pa] = await Promise.all([
      cm().from("rappel_fichas").select("*").order("nombre"),
      cm().from("rappel_reglas").select("*").order("orden"),
      cm().from("rappel_lineas").select("*").order("orden"),
      cm().from("rappel_clientes").select("*").order("cliente_cod"),
      sb.schema("core").from("cargas").select("id,fichero,periodo,filas,fecha_datos,cargado_en").eq("tipo","facturas_venta").order("cargado_en",{ ascending:false }).limit(50),
      cm().from("rappel_particulares").select("*").order("orden"),
    ]);
    for (const x of [f, r, l, c, pa]) if (x.error) throw x.error;
    R.fichas = f.data.map(x => ({ ...x, columnas: Array.isArray(x.columnas) && x.columnas.length ? x.columnas : COLS_DEF,
      reglas:r.data.filter(y => y.ficha_id === x.id), lineas:l.data.filter(y => y.ficha_id === x.id), clientes:c.data.filter(y => y.ficha_id === x.id),
      particulares:pa.data.filter(y => y.ficha_id === x.id), escalado_grupo:Array.isArray(x.escalado_grupo) ? x.escalado_grupo : [], escalado_asoc:Array.isArray(x.escalado_asoc) ? x.escalado_asoc : [] }));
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
        .select("id,factura,fecha,mes,cliente_cod,cliente,nif,articulo_id,descripcion,cantidad,precio,dto_pct,importe,producto,articulo_nombre,familia,uen,tipo_doc")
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
  if (f){
    const ex = el("button","btn","Exportar a Excel"); ex.title = "Dos hojas: informe resumido por cliente (con NIF) y detalle por cliente con sus facturas (filas agrupadas y plegables)";
    ex.addEventListener("click", async () => { ex.disabled = true; try { await exportar(f); } catch (e){ console.error(e); toast("No se pudo exportar: " + (e.message || e)); } finally { ex.disabled = false; } }); acc.append(ex);
  }
  if (ed()){
    const nf = el("button","btn","Nueva ficha"); nf.addEventListener("click", nuevaFicha); acc.append(nf);
    const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm"; inp.hidden = true;
    const up = el("button","btn primary","Actualizar facturas con Excel"); up.title = "Subir b10_lineas_de_factura_anual_AAAA (hoja «AC.Facturas»). Sustituye las facturas de ese año.";
    up.addEventListener("click", () => inp.click()); inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => cargarFichero(inp.files[0], inp)); });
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
  // los escalones son anuales: sin volumen previsto, se elige con lo facturado en el año hasta el mes elegido
  const ra = calcular(fc, R.filas.get(k).filter(x => x.mes <= R.mes)), acumL = new Map(); for (const L of ra.lineas) acumL.set(L.id, L.b.computa);
  const res = calcular(fc, filasP, { acumL, acumGrupo:ra.total.computa });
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
  const G = res.grupo;
  if (G.definido){ const rr = G.real_esc;
    const sub = G.base === "previsto" ? `escalón ${pctTxt(G.pct)} con el volumen previsto (${eur(G.previsto, 0)} €). Con lo facturado hasta ${MESL[R.mes-1]} (${eur(G.real, 0)} €) sería ${pctTxt(rr.pct)}`
      : `escalón ${pctTxt(G.pct)} con lo facturado en el año hasta ${MESL[R.mes-1]} (${eur(G.real, 0)} €)${G.sig ? `; le faltan ${eur(G.falta, 0)} € para el ${pctTxt(G.sig.pct)}` : ""}. Sin volumen previsto en la ficha`;
    k2.append(kp("Rappel del grupo", eur(T.rappel_grupo) + " €", sub, G.base === "previsto" && rr.pct !== G.pct ? "warn" : "")); }
  if (res.hayAsoc){ const n = res.lineas.filter(L => L.b.rappel_linea).length;
    k2.append(kp("Rappel de asociados", eur(T.rappel_linea) + " €", `${n} asociado${n === 1 ? "" : "s"} llegan a algún escalón de las condiciones generales`)); }
  if ((fc.particulares || []).length) k2.append(kp("Descuentos particulares", eur(T.particular) + " €", `${fc.particulares.length} condición${fc.particulares.length === 1 ? "" : "es"} particular${fc.particulares.length === 1 ? "" : "es"}`));
  const tot = T.rappel_grupo + T.rappel_linea + T.particular;
  if (tot) k2.append(kp("Total a provisionar", eur(tot) + " €", `${txtPeriodo()}: rappel del grupo, de asociados y descuentos particulares`));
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
    card.append(el("p","hint rap-res", `${ID_CAMPOS[x.campo_id].split(" (")[0]} = ${x.valor_id} · ${x.reglas.length} regla${x.reglas.length === 1 ? "" : "s"} · ${x.lineas.length} líneas en el informe${x.escalado_grupo.length ? " · rappel del grupo " + txtEscalado(x.escalado_grupo) : ""}${x.escalado_asoc.length ? " · asociados " + txtEscalado(x.escalado_asoc) : ""}${(x.particulares || []).length ? " · " + x.particulares.length + " condiciones particulares" : ""} · ${x.periodicidad}`));
    return card;
  }
  if (edit) card.append(el("p","hint","Los cambios se ven ya en el detalle de abajo; no se guardan hasta pulsar «Guardar»."));

  // 1 · identificación
  const g1 = el("div","rap-grid");
  const dato = (t, v) => { const d = el("div","rap-dato"); d.append(el("small",null,t)); if (typeof v === "string") d.append(el("b",null,v)); else d.append(v); g1.append(d); return d; };
  if (edit){
    const inpT = (k, ph, type) => { const i = el("input"); i.type = type || "text"; i.value = D[k] ?? ""; if (ph) i.placeholder = ph; i.addEventListener("input", () => { D[k] = type === "number" ? (i.value === "" ? null : +i.value) : i.value; }); i.addEventListener("change", () => render()); return i; };
    dato("Nombre de la ficha", inpT("nombre"));
    const s = el("select"); for (const [v, t] of Object.entries(ID_CAMPOS)){ const o = el("option",null,t); o.value = v; o.selected = D.campo_id === v; s.append(o); }
    s.addEventListener("change", () => { D.campo_id = s.value; render(); });
    const w = el("div","rap-id"); w.append(s, el("span",null,"="), D.campo_id === "shopgroup" ? selGrupo(D) : inpT("valor_id", "código de cliente, p. ej. 04046")); dato("Sus facturas son las que tienen", w).classList.add("ancho");
    const pi = inpT("volumen_previsto", "para provisionar", "number"); pi.step = "1"; pi.min = "0"; dato("Volumen previsto del año (€)", pi);
    dato("Periodicidad", inpT("periodicidad", "Mensual"));
    const ac = el("label","chk"); const ai = el("input"); ai.type = "checkbox"; ai.checked = D.activo; ai.addEventListener("change", () => { D.activo = ai.checked; }); ac.append(ai, " Ficha activa"); dato("Estado", ac);
  } else {
    dato("Sus facturas son las que tienen", `${ID_CAMPOS[x.campo_id].split(" (")[0]} = ${x.valor_id}`);
    dato("Volumen previsto del año", x.volumen_previsto != null ? eur(+x.volumen_previsto, 0) + " €" : "sin previsión (se usa lo facturado)");
    dato("Periodicidad", x.periodicidad || "—");
    if (!x.activo) dato("Estado", "Inactiva");
  }
  if (edit) card.append(g1);
  const cd = el("div","rap-cond"); const cdh = el("small",null,"Condiciones del acuerdo"); cd.append(cdh);
  if (edit){ const t = el("textarea"); t.rows = 3; t.value = D.condiciones || ""; t.placeholder = "Acuerdo, tramos, forma de liquidar, a quién se envía…"; t.addEventListener("input", () => { D.condiciones = t.value; }); cd.append(t); }
  else if (x.condiciones) cd.append(ayuda("cond", cdh, x.condiciones)); else cd.append(el("p",null,"—"));
  if (edit) card.append(cd);

  // escalados: rappel del grupo y condiciones generales de los asociados
  const ge = el("div","rap-esc2");
  const res0 = R._res;
  const g = el("div"); { const h = el("h3",null,"Rappel del grupo: escalado por volumen"); g.append(h, ayuda("esg", h, "El % del escalón alcanzado se aplica a todo lo que devenga el grupo. El volumen es la facturación que computa del año: la prevista para provisionar o, sin previsión, la real.")); }
  g.append(tablaEscalado(x.escalado_grupo, edit, res0 && res0.grupo.definido ? res0.grupo : null)); ge.append(g);
  const a = el("div"); { const h = el("h3",null,"Condiciones generales de los asociados"); a.append(h, ayuda("esa", h, "Se aplican a cada línea del informe (asociado) que llegue al escalón con su facturación del año; el % va sobre lo que devenga. Escalado vacío: sin rappel de asociados.")); }
  a.append(tablaEscalado(x.escalado_asoc, edit, null)); ge.append(a);
  if (edit) card.append(ge);
  else { const top = el("div","rap-top"); top.append(g1, ge); card.append(top, cd); }

  // 2 · reglas
  { const h = el("h3",null,"Reglas: qué no computa o no devenga"); card.append(h, ayuda("reg", h, "Todo lo facturado computa y devenga salvo lo que cumpla una de estas reglas. «Computa pero no devenga»: suma en la cifra del rappel, pero no genera rappel. «No computa»: no se tiene en cuenta en nada.")); }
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
  const lth = el("h3",null,`Líneas del informe y sus clientes de AX (${x.lineas.length})`);
  lt.append(el("span","chev", R.verLineas || edit ? "▾" : "▸"), lth);
  lt.addEventListener("click", () => { if (!edit){ R.verLineas = !R.verLineas; render(); } });
  const ltp = ayuda("lin", lth, "Cada línea es una fila del informe (p. ej. un asociado del grupo) y suma las facturas de sus clientes. Un cliente marcado como «marca propia» suma en su línea y, además, en la columna de marca propia. Las líneas sin clientes salen a cero. Volumen previsto (opcional): elige el escalón de las condiciones generales para provisionar; vacío = lo facturado en el año.");
  card.append(lt, ltp);
  if (R.verLineas || edit){
    const tl = el("table","tbl rap-lineas"); const h = el("tr"); for (const t of ["#","Línea del informe","Clientes de AX (código · nombre · marca propia)","Volumen previsto €",""]) h.append(el("th",/Volumen/.test(t) ? "n" : null,t));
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
        row.append(num("volumen_previsto", "real"));
        const tda = el("td","rap-ord");
        const up = el("button","btn small","↑"); up.type = "button"; up.disabled = i === 0; up.title = "Subir"; up.addEventListener("click", () => { [lin[i-1].orden, l.orden] = [l.orden, lin[i-1].orden]; render(); });
        const dn = el("button","btn small","↓"); dn.type = "button"; dn.disabled = i === lin.length - 1; dn.title = "Bajar"; dn.addEventListener("click", () => { [lin[i+1].orden, l.orden] = [l.orden, lin[i+1].orden]; render(); });
        const q = el("button","btn small","Quitar"); q.type = "button"; q.addEventListener("click", () => { D.lineas = D.lineas.filter(z => z !== l); D.clientes = D.clientes.filter(z => z.linea_id !== l.id); render(); });
        tda.append(up, dn, q); row.append(tda);
      } else {
        row.append(el("td",null,l.nombre));
        const tdc = el("td","rap-cls"); if (!cls.length) tdc.append(el("span","hint","sin clientes"));
        cls.forEach(c => { const sp = el("span","rap-cl"); sp.append(el("b",null,c.cliente_cod), " ", c.cliente_nombre || ""); if (c.marca_propia) sp.append(" ", el("span","tag mod","marca propia")); tdc.append(sp); });
        row.append(tdc, el("td","n", l.volumen_previsto != null ? eur(+l.volumen_previsto, 0) + " €" : ""), el("td"));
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

  // 4 · condiciones particulares
  { const h = el("h3",null,"Condiciones particulares de clientes"); card.append(h, ayuda("par", h, "Descuento adicional de un cliente sobre la facturación de unos productos (o de todos), devenguen o no el rappel del grupo. Se suma a la columna «Descuentos particulares».")); }
  const PA = x.particulares || [];
  const tp = el("table","tbl rap-part"); const hp = el("tr"); for (const t of ["Cliente","Descripción","Productos","Condición","Valor","%", res ? `Base · importe en ${txtPeriodo()}` : "", ""]) hp.append(el("th", /%|Base/.test(t) ? "n" : null, t));
  const hdp = el("thead"); hdp.append(hp); tp.append(hdp); const bp = el("tbody");
  if (!PA.length){ const r0 = el("tr"); const td = el("td","empty","Sin condiciones particulares."); td.colSpan = 8; r0.append(td); bp.append(r0); }
  PA.forEach((pp, i) => {
    const row = el("tr");
    if (edit){
      const tdc = el("td"); const ic = el("input"); ic.value = pp.cliente_cod ? `${pp.cliente_cod} ${pp.cliente_nombre || ""}`.trim() : ""; ic.placeholder = "código de cliente"; ic.setAttribute("list","rap-dl-cli2"); ic.size = 26;
      ic.addEventListener("change", () => { const cod = ic.value.trim().split(" ")[0]; pp.cliente_cod = cod; pp.cliente_nombre = nombreCliente(cod) || (x.clientes.find(c => c.cliente_cod === cod) || {}).cliente_nombre || null; render(); }); tdc.append(ic);
      const tdd = el("td"); const idd = el("input"); idd.value = pp.descripcion || ""; idd.placeholder = "p. ej. 2 % adicional en platos"; idd.addEventListener("change", () => { pp.descripcion = idd.value; }); tdd.append(idd);
      const sel = (map, k, extra) => { const ss = el("select"); for (const [v, t] of Object.entries({ ...(extra || {}), ...map })){ const o = el("option",null,t); o.value = v; o.selected = (pp[k] || "") === v; ss.append(o); } ss.addEventListener("change", () => { pp[k] = ss.value; render(); }); const td = el("td"); td.append(ss); return td; };
      const tdv = el("td"); const iv = el("input"); iv.value = pp.valor || ""; iv.disabled = pp.campo === "todos"; iv.addEventListener("change", () => { pp.valor = iv.value; render(); }); tdv.append(iv);
      const tdp = el("td","n"); const ip = el("input"); ip.type = "number"; ip.step = "0.01"; ip.className = "rap-num"; ip.value = pp.pct ?? ""; ip.addEventListener("change", () => { pp.pct = ip.value === "" ? null : +ip.value; render(); }); tdp.append(ip);
      const tdo = sel(OPERADORES, "operador"); if (pp.campo === "todos") tdo.querySelector("select").disabled = true;
      row.append(tdc, tdd, sel(CAMPOS, "campo", { todos:"Todos los productos" }), tdo, tdv, tdp, el("td"));
      const tdq = el("td"); const q = el("button","btn small","Quitar"); q.type = "button"; q.addEventListener("click", () => { D.particulares.splice(i, 1); render(); }); tdq.append(q); row.append(tdq);
    } else {
      const a2 = res && res.porPart.get(pp);
      row.append(el("td",null,`${pp.cliente_cod} ${pp.cliente_nombre || ""}`), el("td",null,pp.descripcion || ""), el("td",null, pp.campo === "todos" ? "Todos los productos" : CAMPOS[pp.campo]),
        el("td",null, pp.campo === "todos" ? "" : OPERADORES[pp.operador] || ""), el("td",null, pp.campo === "todos" ? "" : pp.valor || ""), el("td","n", pctTxt(pp.pct)),
        el("td","n", a2 ? `${eur(a2.base)} € · ${eur(a2.importe)} €` : "—"), el("td"));
    }
    bp.append(row);
  });
  tp.append(bp); const twp = el("div","tblwrap"); twp.append(tp); card.append(twp);
  if (edit){
    const dl2 = el("datalist"); dl2.id = "rap-dl-cli2"; for (const [cod, nom] of clientesGrupo()){ const o = el("option"); o.value = `${cod} ${nom}`; dl2.append(o); } card.append(dl2);
    const b = el("button","btn small","＋ Añadir condición particular"); b.type = "button";
    b.addEventListener("click", () => { D.particulares.push({ cliente_cod:"", cliente_nombre:null, descripcion:"", campo:"todos", operador:"igual", valor:"", pct:null }); render(); }); card.append(b);
  }

  // 5 · columnas del informe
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
  const au = res.autos.filter(a => a.n);
  if (au.length) caja("sa","info",`${au.length} cliente${au.length === 1 ? "" : "s"} del grupo sin línea en la ficha: se ${au.length === 1 ? "ha" : "han"} añadido solo${au.length === 1 ? "" : "s"} al informe con su nombre (${eur(au.reduce((s2, a) => s2 + a.b.computa, 0))} €)`,
    () => { const d = el("div"); d.append(el("p","hint","Todos los clientes con este " + (fc.campo_id === "shopgroup" ? "SHOPGROUPID" : "código") + " entran en el cálculo. Solo hace falta tocar la ficha si alguno es otro código de un asociado que ya existe (se añade su código en esa línea) o para fijar su orden en el informe."),
      tabla(au, [["Código", c => c.cod || ""], ["Cliente", c => c.nombre], ["Computa", c => eur(c.b.computa), "n"], ["Devenga", c => eur(c.b.devenga), "n"]])); return d; });
  const pend = [fc.escalado_grupo, fc.escalado_asoc].some(E => E.some(e => e.pct != null && e.pct !== "" && (e.desde == null || e.desde === "")));
  if (pend) caja("pe","warn","Hay escalones sin «desde volumen»: están pendientes de definir y no se aplican hasta que se complete la ficha", () => el("p","hint","Edita la ficha y pon el volumen desde el que se aplica cada escalón."));
  if (!fc.escalado_grupo.length) caja("sg","info","La ficha no tiene escalado de rappel del grupo: el rappel del grupo sale a 0", () => el("p","hint","Edita la ficha y añade al menos un escalón (p. ej. desde 0 €, 6,5 %)."));
  if (res.excluidas.length) caja("ex","info",`${res.excluidas.length} línea${res.excluidas.length === 1 ? "" : "s"} excluida${res.excluidas.length === 1 ? "" : "s"} por reglas «no computa» (${eur(res.excluidas.reduce((s, r) => s + (+r.importe || 0), 0))} €)`,
    () => tabla(res.excluidas, [["Factura", r => r.factura], ["Fecha", r => fec(r.fecha)], ["Cliente", r => r.cliente], ["Producto", r => r.producto], ["Artículo", r => r.articulo_nombre || ""], ["Importe", r => eur(+r.importe), "n"]]));
  return w;
}

// ---------------- Detalle del periodo ----------------
function tablaDetalle(fc, res){
  const w = el("section","rap-det");
  const h = el("div","rap-cab"); const dh = el("h2",null,`Detalle · ${txtPeriodo()}`); h.append(dh);
  const ctl = el("div","fld rap-nivel"); const sg = el("div","seg");
  ["Línea","Cliente","Producto","Factura"].forEach((t, i) => { const b = el("button",null,t); b.type = "button"; b.setAttribute("aria-pressed", String(R.det === i + 1)); b.addEventListener("click", () => { R.det = i + 1; R.tog.clear(); render(); }); sg.append(b); });
  ctl.append(el("span",null,"Desplegar hasta"), sg); h.append(ctl); w.append(h, ayuda("det", dh, "Pulsa una fila para desplegarla. Las líneas del informe sin facturas en el periodo salen a cero, como en el informe que se comunica."));
  const cols = fc.columnas;
  const t = el("table","rtbl rap-tbl"); const th = el("thead"), hr = el("tr");
  hr.append(el("th","l fix","Línea del informe › cliente › producto › factura"));
  for (const c of cols){ const x = el("th","n"); x.append(c.titulo); x.append(el("br")); x.append(el("small",null,BASES[c.base] || "")); hr.append(x); }
  th.append(hr); t.append(th);
  const tb = el("tbody");
  const abierto = (path, d) => R.tog.has(path) ? R.tog.get(path) : d < R.det;
  const celdas = (tr, b) => { for (const c of cols){ const v = valorColumna(b, c, res); const td = el("td","n" + (v < 0 ? " neg" : ""), v ? eur(v) : "0,00"); if (!v) td.classList.add("cero"); tr.append(td); } };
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
    const eL = el("b",null,L.nombre); const xL = L.auto ? el("span","tag neutral","añadido solo") : L.n ? el("small",null,` ${L.hijos.size} cliente${L.hijos.size === 1 ? "" : "s"} · ${L.n} líneas`) : null;
    const sx = el("span"); if (xL) sx.append(" ", xL);
    if (L.rap && L.rap.definido && (L.n || L.rap.pct)){ const t = L.rap.pct ? `asociado ${pctTxt(L.rap.pct)}` : `le faltan ${eur(L.rap.falta, 0)} € para el ${pctTxt(L.rap.sig ? L.rap.sig.pct : 0)}`;
      const tg = el("span","tag " + (L.rap.pct ? "ok" : "neutral"), t); tg.title = `${L.rap.base === "previsto" ? "Volumen previsto" : "Facturado en el año hasta " + MESL[R.mes-1]}: ${eur(L.rap.volumen, 0)} €${L.rap.pct && L.rap.sig ? `; le faltan ${eur(L.rap.falta, 0)} € para el ${pctTxt(L.rap.sig.pct)}` : ""}`; sx.append(" ", tg); }
    if (!fila(1, pL, eL, L.b, L.n > 0, sx)) continue;
    for (const C of [...L.hijos.values()].sort((a, b) => b.b.computa - a.b.computa)){
      const pC = pL + "|" + C.id; const ex = el("small",null,` ${C.cod}${C.nif ? " · NIF " + C.nif : ""}`); const s = el("span"); s.append(ex); if (C.marca_propia) s.append(" ", el("span","tag mod","marca propia"));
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
  if ([...D.escalado_grupo, ...D.escalado_asoc].some(e => e.pct == null || e.pct === "")) return err("Hay escalones sin %: complétalos o quítalos.");
  if (D.particulares.some(p => !p.cliente_cod || p.pct == null || p.pct === "" || (p.campo !== "todos" && !String(p.valor || "").trim()))) return err("Hay condiciones particulares incompletas (cliente, productos o %).");
  btn.disabled = true;
  try{
    const u = await cm().from("rappel_fichas").update({ nombre:D.nombre.trim(), campo_id:D.campo_id, valor_id:D.valor_id.trim(), escalado_grupo:limpiaEsc(D.escalado_grupo), escalado_asoc:limpiaEsc(D.escalado_asoc), volumen_previsto:D.volumen_previsto ?? null,
      periodicidad:(D.periodicidad || "").trim() || "Mensual", condiciones:D.condiciones || null, columnas:D.columnas, activo:!!D.activo, actualizado_en:new Date().toISOString() }).eq("id", f.id);
    if (u.error) throw u.error;
    // reglas, líneas y clientes: se sustituyen
    let x = await cm().from("rappel_reglas").delete().eq("ficha_id", f.id); if (x.error) throw x.error;
    if (D.reglas.length){ x = await cm().from("rappel_reglas").insert(D.reglas.map((r, i) => ({ ficha_id:f.id, efecto:r.efecto, campo:r.campo, operador:r.operador, valor:String(r.valor).trim(), nota:r.nota || null, orden:i + 1 }))); if (x.error) throw x.error; }
    x = await cm().from("rappel_particulares").delete().eq("ficha_id", f.id); if (x.error) throw x.error;
    if (D.particulares.length){ x = await cm().from("rappel_particulares").insert(D.particulares.map((p, i) => ({ ficha_id:f.id, cliente_cod:p.cliente_cod, cliente_nombre:p.cliente_nombre || null, descripcion:p.descripcion || null,
      campo:p.campo || "todos", operador:p.campo === "todos" ? null : (p.operador || "igual"), valor:p.campo === "todos" ? null : String(p.valor).trim(), pct:+p.pct, orden:i + 1 }))); if (x.error) throw x.error; }
    x = await cm().from("rappel_lineas").delete().eq("ficha_id", f.id); if (x.error) throw x.error;   // borra también sus clientes
    const lin = D.lineas.slice().sort((a, b) => a.orden - b.orden);
    if (lin.length){
      const ins = await cm().from("rappel_lineas").insert(lin.map((l, i) => ({ ficha_id:f.id, nombre:l.nombre.trim(), orden:i + 1,
        volumen_previsto:l.volumen_previsto ?? null }))).select("id,orden");
      if (ins.error) throw ins.error;
      const nuevo = new Map(lin.map((l, i) => [l.id, ins.data.find(z => z.orden === i + 1).id]));
      const cl = D.clientes.filter(c => nuevo.has(c.linea_id)).map(c => ({ ficha_id:f.id, linea_id:nuevo.get(c.linea_id), cliente_cod:c.cliente_cod, cliente_nombre:c.cliente_nombre || null, marca_propia:!!c.marca_propia }));
      if (cl.length){ x = await cm().from("rappel_clientes").insert(cl); if (x.error) throw x.error; }
    }
    R.draft = null; toast("Ficha guardada"); await cargarFichas();
  } catch(e){ console.error(e); err("No se ha podido guardar: " + (e.message || "error")); }
}

const limpiaEsc = E => (E || []).filter(e => e.pct != null && e.pct !== "").map(e => ({ desde: e.desde == null || e.desde === "" ? null : +e.desde, pct:+e.pct }))
  .sort((a, b) => (a.desde == null ? 1e15 : a.desde) - (b.desde == null ? 1e15 : b.desde));

// Grupos de clientes (SHOPGROUPID) que hay en las facturas del año y del anterior: el grupo se elige de la lista, no se escribe
async function cargarGrupos(anio){
  R.grupos = R.grupos || {};
  if (R.grupos[anio]) return R.grupos[anio];
  const { data, error } = await cm().rpc("rappel_grupos", { p_anio:anio });
  if (error) throw error;
  return (R.grupos[anio] = (data || []).filter(g => g.shopgroup && g.shopgroup.trim()));
}
const txtGrupo = (g, anio) => g.clientes ? `${g.shopgroup} · ${g.clientes} cliente${g.clientes === 1 ? "" : "s"} · ${eur(+g.importe, 0)} € en ${anio}`
  : `${g.shopgroup} · ${g.clientes_ant} cliente${g.clientes_ant === 1 ? "" : "s"} · ${eur(+g.importe_ant, 0)} € en ${anio - 1}`;
const nombreDeGrupo = g => g.toLowerCase().replace(/(^|[\s\-\/.])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

// desplegable del grupo al editar la ficha
function selGrupo(D){
  const s = el("select"); s.setAttribute("aria-label","Grupo de clientes (SHOPGROUPID)");
  const G = R.grupos && R.grupos[R.anio];
  if (!G){ const o = el("option",null, D.valor_id || "Cargando grupos…"); o.value = D.valor_id || ""; s.append(o);
    cargarGrupos(R.anio).then(() => render()).catch(e => { console.error(e); toast("No se han podido leer los grupos de las facturas"); }); return s; }
  if (!G.some(g => g.shopgroup === D.valor_id)){ const o = el("option",null, D.valor_id && D.valor_id !== "(por definir)" ? `${D.valor_id} (sin facturas en ${R.anio - 1}-${R.anio})` : "Elige un grupo…"); o.value = D.valor_id || ""; s.append(o); }
  for (const g of G){ const o = el("option",null, txtGrupo(g, R.anio)); o.value = g.shopgroup; o.selected = g.shopgroup === D.valor_id; s.append(o); }
  s.addEventListener("change", () => { D.valor_id = s.value; });
  return s;
}

async function nuevaFicha(){
  let G;
  try { G = await cargarGrupos(R.anio); } catch(e){ console.error(e); toast("No se han podido leer los grupos de las facturas"); return; }
  if (!G.length){ toast(`No hay facturas de ${R.anio - 1} ni de ${R.anio} con grupo (SHOPGROUPID). Sube primero las facturas con «Actualizar facturas con Excel».`); return; }
  const usados = new Set(R.fichas.filter(x => x.anio === R.anio && x.campo_id === "shopgroup").map(x => String(x.valor_id)));
  let dlg = document.getElementById("dlgRapNueva"); if (dlg) dlg.remove();
  dlg = el("dialog"); dlg.id = "dlgRapNueva"; document.body.append(dlg); dlg.addEventListener("close", () => dlg.remove());
  const fm = el("form"); fm.method = "dialog"; dlg.append(fm);
  fm.append(el("h2",null,`Nueva ficha de rappel · ${R.anio}`), el("p","sub","Elige el grupo de clientes de la lista: son los SHOPGROUPID que tienen las facturas de venta. Sus clientes entran solos en el cálculo."));
  const fld = (t, ctl) => { const l = el("label","fld rap-nf"); l.append(el("span",null,t), ctl); fm.append(l); };
  const sg = el("select"); sg.required = true; const o0 = el("option",null,"Elige un grupo…"); o0.value = ""; sg.append(o0);
  for (const g of G){ const ya = usados.has(g.shopgroup); const o = el("option",null, txtGrupo(g, R.anio) + (ya ? ` — ya tiene condiciones ${R.anio}` : "")); o.value = g.shopgroup; o.disabled = ya; sg.append(o); }
  fld("Grupo de clientes (SHOPGROUPID)", sg);
  const nm = el("input"); nm.required = true; nm.placeholder = "p. ej. Gamma"; let tocado = false; nm.addEventListener("input", () => { tocado = true; });
  sg.addEventListener("change", () => { if (!tocado || !nm.value.trim()) { nm.value = sg.value ? nombreDeGrupo(sg.value) : ""; tocado = false; } });
  fld("Nombre de la ficha", nm);
  const msg = el("p","hint"); fm.append(msg);
  const ac = el("div","actions"); const ok = el("button","btn primary","Crear ficha"); ok.type = "submit"; const no = el("button","btn","Cancelar"); no.type = "button"; no.addEventListener("click", () => dlg.close());
  ac.append(ok, no); fm.append(ac);
  fm.addEventListener("submit", async ev => {
    ev.preventDefault();
    const valor = sg.value, nombre = nm.value.trim();
    if (!valor){ msg.textContent = "Elige el grupo."; return; }
    if (!nombre){ msg.textContent = "Pon un nombre a la ficha."; return; }
    if (R.fichas.some(x => x.anio === R.anio && x.nombre.toLowerCase() === nombre.toLowerCase())){ msg.textContent = `Ya hay una ficha «${nombre}» en ${R.anio}.`; return; }
    ok.disabled = true; msg.textContent = "Creando…";
    const r = await cm().from("rappel_fichas").insert({ nombre, anio:R.anio, campo_id:"shopgroup", valor_id:valor, columnas:COLS_DEF }).select("id").single();
    if (r.error){ ok.disabled = false; msg.textContent = /duplicate|unique/.test(r.error.message) ? `Ya hay condiciones de ${nombre} para ${R.anio}.` : "No se ha podido crear la ficha."; return; }
    dlg.close();
    R.nombre = nombre; await cargarFichas();
    R.draft = JSON.parse(JSON.stringify(ficha())); R.verFicha = true; render();
    toast("Ficha creada: completa el escalado, las reglas y las columnas, y pulsa «Guardar».");
  });
  dlg.showModal(); sg.focus();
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
// conLineas = false: por cliente con su NIF (cabeceras); true: además, debajo de cada cliente sus líneas de factura
// ExcelJS (permite dar formato a las celdas); se carga solo al exportar
const EXCELJS = "https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js";
async function cargarExcelJS(){
  if (window.ExcelJS) return window.ExcelJS;
  await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = EXCELJS; s.onload = ok; s.onerror = () => ko(new Error("no se pudo cargar la librería de Excel")); document.head.append(s); });
  return window.ExcelJS;
}

// Exportación (formato acordado con Juan, «Listado_clientes»): hoja «Informe resumido» (una fila por cliente con NIF y total)
// y hoja «Detalle por cliente» (cada cliente con sus líneas de factura debajo, agrupadas y plegables, y total al final)
async function exportar(f){
  const res = R._res; if (!res){ toast("Todavía se están cargando los datos"); return; }
  const ExcelJS = await cargarExcelJS();
  const fc = R.draft || f, cols = fc.columnas, a = R.anio;
  const val = (b, c) => Math.round(valorColumna(b, c, res) * 1e6) / 1e6;   // sin redondear: el formato muestra 2 decimales y los totales cuadran
  const letra = n => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const ancho = t => Math.max(12, Math.round(String(t).length * 1.15 + 5));
  // clientes en el orden del informe (líneas de la ficha y después los añadidos solos); dentro de cada línea, por facturación
  const CL = [];
  for (const l of res.lineas){ if (!l.n) continue; for (const C of [...l.hijos.values()].sort((x, y) => y.b.computa - x.b.computa)) CL.push(C); }

  const FUENTE = { name:"Aptos Narrow", size:9, color:{ argb:"FF000000" } };
  const CAB = { type:"pattern", pattern:"solid", fgColor:{ argb:"FF0F4761" } }, GRIS = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFE8E8E8" } };
  const NUM = "#,##0.00";
  const wb = new ExcelJS.Workbook(); wb.creator = "APP B10"; wb.created = new Date();
  const cabecera = (ws, H, centrar) => { const r = ws.addRow(H); r.eachCell((c, i) => { c.font = { ...FUENTE, color:{ argb:"FFFFFFFF" } }; c.fill = CAB; if (centrar(i)) c.alignment = { horizontal:"center" }; }); };
  const estilo = (r, n, desde, fill) => { for (let i = 1; i <= n; i++){ const c = r.getCell(i); c.font = FUENTE; if (fill) c.fill = fill; if (i >= desde) c.numFmt = NUM; } };
  const filaTotal = (ws, n, desde, formula) => {
    const r = ws.addRow(["TOTAL"]);
    for (let i = 1; i <= n; i++){ const c = r.getCell(i); c.font = FUENTE; c.fill = GRIS; c.border = { top:{ style:"thin" } };
      if (i >= desde){ c.value = formula(i); c.numFmt = NUM; c.font = { ...FUENTE, bold:true }; } }
  };

  // Hoja 1 · Informe resumido
  const w1 = wb.addWorksheet("Informe resumido"), n1 = 3 + cols.length;
  w1.columns = [14.2, 43.5, 11, ...cols.map(c => ancho(c.titulo))].map(width => ({ width }));
  cabecera(w1, ["Código cliente","Cliente","NIF", ...cols.map(c => c.titulo)], i => i > 3);
  for (const C of CL) estilo(w1.addRow([C.cod || "", C.nombre, C.nif || "", ...cols.map(c => val(C.b, c))]), n1, 4);
  const u1 = 1 + CL.length;
  filaTotal(w1, n1, 4, i => { const L = letra(i - 1); return { formula:`SUM(${L}2:${L}${u1})`, result:CL.reduce((s, C) => s + val(C.b, cols[i - 4]), 0) }; });

  // Hoja 2 · Detalle por cliente
  const w2 = wb.addWorksheet("Detalle por cliente", { properties:{ outlineLevelRow:2, outlineProperties:{ summaryBelow:false } } });
  const DET = ["Factura","Fecha","Artículo","Descripción","Cantidad","Precio unitario","Dto. %"], k0 = 3 + DET.length + 1, n2 = k0 - 1 + cols.length;
  w2.columns = [16.7, 37, 11.8, 15.2, 12.2, 22.5, 49.2, 13.2, 17.2, 10.2, ...cols.map(c => ancho(c.titulo))].map(width => ({ width }));
  cabecera(w2, ["Código cliente","Cliente","NIF", ...DET, ...cols.map(c => c.titulo)], () => true);
  for (const C of CL){
    const F = []; for (const P of C.hijos.values()) for (const r of P.filas) F.push(r);
    F.sort((x, y) => String(x.fecha).localeCompare(String(y.fecha)) || String(x.factura).localeCompare(String(y.factura)) || (x.linea || 0) - (y.linea || 0));
    const rc = w2.addRow([C.cod || "", C.nombre, C.nif || "", "", "", "", "", "", "", ""]); rc.outlineLevel = 1;
    const ini = rc.number + 1, fin = rc.number + F.length;
    cols.forEach((c, i) => { const L = letra(k0 - 1 + i); rc.getCell(k0 + i).value = { formula:`SUBTOTAL(9,${L}${ini}:${L}${fin})`, result:F.reduce((s, r) => s + val(r.b, c), 0) }; });
    estilo(rc, n2, k0, GRIS);
    for (const r of F){
      const [y, m, d] = String(r.fecha || "").slice(0, 10).split("-").map(Number);
      const rr = w2.addRow(["", "", "", r.factura || "", y ? new Date(Date.UTC(y, m - 1, d)) : "", r.articulo_id || "", r.articulo_nombre || r.descripcion || "",
        r.cantidad == null ? "" : +r.cantidad, r.precio == null ? "" : +r.precio, r.dto_pct == null ? "" : +r.dto_pct / 100, ...cols.map(c => val(r.b, c))]);
      rr.outlineLevel = 2; estilo(rr, n2, k0);
      rr.getCell(5).numFmt = "dd/mm/yyyy"; rr.getCell(9).numFmt = NUM; rr.getCell(10).numFmt = "0.0%";
    }
  }
  const u2 = w2.rowCount;
  filaTotal(w2, n2, k0, i => { const L = letra(i - 1); return { formula:`SUBTOTAL(9,${L}2:${L}${u2})`, result:CL.reduce((s, C) => s + val(C.b, cols[i - k0]), 0) }; });

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const aEl = document.createElement("a"); aEl.href = url;
  aEl.download = `Rappel_${safe(fc.nombre)}_${a}_${R.modo === "acum" ? "acumulado_" : ""}${MES[R.mes-1]}_${stamp()}.xlsx`;
  document.body.append(aEl); aEl.click(); aEl.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast("Archivo exportado");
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
  // Incoterm y costes variables (migración 110)
  ["DLVTERM", false, "incoterm_ax"], ["DLVMODE", false, "modo_entrega"], ["Art Comisiona", false, "comisiona"], ["%Comision", false, "pct_comision_ax"], ["Importe Comisión", false, "importe_comision_ax"],
  ["SHOPGroup Comision", false, "pct_comision_shg_ax"], ["Importe SHG Comision", false, "importe_comision_shg_ax"], ["%  Transporte", false, "pct_transporte_ax"], ["Importe Transporte", false, "importe_transporte_ax"],
  ["SHOPGroup Promo", false, "pct_promo_ax"], ["Importe SHG Promo", false, "importe_promo_ax"],
];
const VACIO = new Set(["incoterm_ax","modo_entrega"]);   // si la columna viene pero la celda está vacía se guarda '' (null = no cargado)
const NUM = new Set(["linea","cantidad","precio","dto_pct","importe_mst","dpp_pct","dpp_importe","importe","pct_rappel_ax","importe_rappel_ax",
  "pct_comision_ax","importe_comision_ax","pct_comision_shg_ax","importe_comision_shg_ax","pct_transporte_ax","importe_transporte_ax","pct_promo_ax","importe_promo_ax"]);
const nrm = x => String(x ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/\s+/g," ").trim();
const S = v => { if (v == null) return null; const s = String(v).trim(); return s && s !== "nan" && !/^#(N\/D|N\/A|¡?REF!|VALOR!|VALUE!)/i.test(s) ? s : null; };
const N = v => { if (v == null || v === "") return null; if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v).trim().replace(/\s|€/g, ""); const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t); return isFinite(x) ? x : null; };
const Dt = v => { if (!v) return null; let d = v;
  if (!(v instanceof Date)){ const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v).trim()); d = m ? new Date(+m[3], +m[2]-1, +m[1]) : new Date(v); }
  if (isNaN(d)) return null; return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`; };

async function cargarFichero(file, inp){
  const msg = R.msg, set = t => { msg.textContent = t; pasoEspera(t); };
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
      for (const [c, , k] of COLS){ const v = m[c] ? r[m[c]] : null; o[k] = k === "fecha" ? Dt(v) : NUM.has(k) ? N(v) : S(v) ?? (VACIO.has(k) && m[c] ? "" : null); }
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
    if (!confirm(`Fichero correcto (hoja «${nombre}»): ${rows.length.toLocaleString("es-ES")} líneas de factura de ${anio}, la última del ${fec(ult)}; total ${eur(total, 0)} €.${fuera ? `\n(${fuera} líneas tienen fecha de otro año: se guardan con su fecha.)` : ""}${m.DLVTERM ? "" : "\n(No trae la columna DLVTERM: las reglas de Incoterm no podrán usar estas facturas.)"}\n\nSe sustituirán las facturas de ${anio} que hay en la app. ¿Continuar?`)){ set(""); fin(); return; }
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
