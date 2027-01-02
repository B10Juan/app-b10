// =====================================================================
// Finanzas › Cierres provisionales
// Cierres que se suben como el normal (hoja Combinar1) pero sin sustituir al vigente: se guardan con su fecha
// (tabla finanzas.cierre_provisionales; sus apuntes, en cierre_apuntes con su número de carga) y se comparan
// dos a dos (o con el vigente): PyG analítica, balance según el PGC y asientos que cambian. Migración 100.
// =====================================================================
import { el, toast } from "../util.js";
import { conEspera } from "../espera.js";
import { MESES, MESES_L, PYG_GRUPOS, PYG_CALC, pygAnio, calcColumna, suma, balanceAnio } from "./cierres_calc.js";
import { BAL, balancePGC } from "./cierres_pgc.js";

const P = { lista:null, cargando:false, err:null, anio:null, a:null, b:null, hasta:null, vista:"pyg", solo:true, q:"",
  sal:new Map(), cue:new Map(), dif:new Map(), pend:new Set(), errDatos:new Map() };
export const provEstado = () => P;
export const provOlvidar = () => { P.lista = null; P.sal.clear(); P.cue.clear(); P.dif.clear(); P.errDatos.clear(); };

const fh = t => { if (!t) return ""; const d = new Date(t); return d.toLocaleDateString("es-ES", { day:"2-digit", month:"2-digit", year:"numeric" }) + " " + d.toLocaleTimeString("es-ES", { hour:"2-digit", minute:"2-digit" }); };

async function cargarLista(x){
  P.cargando = true;
  try{
    const { data, error } = await x.fz().from("cierre_provisionales").select("carga,anio,fichero,hasta_mes,filas,nota,avisos,cargado_en").order("cargado_en", { ascending:false });
    if (error) throw error; P.lista = data; P.err = null;
  } catch(e){ console.error(e); P.lista = []; P.err = "No se pueden leer los cierres provisionales: ¿está ejecutada la migración 100?"; }
  P.cargando = false; x.render();
}
// Cierres disponibles de un año: el vigente (cierre_cargas) y los provisionales, del más reciente al más antiguo
function cierresDe(x, anio){
  const v = (x.C.cargas || []).find(c => c.anio === anio), out = [];
  if (v) out.push({ carga:+v.carga, anio, vigente:true, fichero:v.fichero, hasta_mes:v.hasta_mes || 12, filas:v.filas, cargado_en:v.cargado_en, nota:"Cierre vigente" });
  for (const p of (P.lista || []).filter(p => p.anio === anio)) out.push({ ...p, carga:+p.carga });
  return out.sort((p, q) => String(q.cargado_en).localeCompare(String(p.cargado_en)));
}
const etiqueta = c => `${c.vigente ? "Vigente · " : ""}${fh(c.cargado_en)}${c.nota && !c.vigente ? " · " + c.nota : ""}${c.fichero ? " · " + c.fichero : ""} (hasta ${MESES[(c.hasta_mes || 12) - 1]})`;
const corta = c => `${c.vigente ? "Vigente · " : ""}${fh(c.cargado_en)}${c.nota && !c.vigente ? " · " + c.nota : ""}`;   // en los desplegables (el resto, al pasar el ratón)

// Datos de una carga: saldos (cierre_saldos_carga) y clasificación de cuentas (vigente: cierre_cuentas; provisional: la suya)
async function cargarDatos(x, c){
  const k = c.carga; if (P.pend.has(k) || (P.sal.has(k) && P.cue.has(k))) return; P.pend.add(k);
  try{
    const [s, cu] = await Promise.all([
      x.paginar(() => x.fz().rpc("cierre_saldos_carga", { p_anio:c.anio, p_carga:k })),
      c.vigente ? x.paginar(() => x.fz().from("cierre_cuentas").select("*").eq("anio", c.anio).order("cuenta"))
        : x.fz().from("cierre_provisionales").select("cuentas").eq("carga", k).single().then(r => { if (r.error) throw r.error; return r.data.cuentas || []; }),
    ]);
    for (const r of s) r.importe = +r.importe || 0;
    P.sal.set(k, s); P.cue.set(k, new Map(cu.map(r => [r.cuenta, r]))); P.errDatos.delete(k);
  } catch(e){ console.error(e); P.errDatos.set(k, e.message || "error"); }
  P.pend.delete(k); x.render();
}
async function cargarDif(x, anio, a, b, h){
  const k = `${anio}|${a}|${b}|${h}`; if (P.dif.has(k) || P.pend.has(k)) return; P.pend.add(k);
  try{ const r = await x.paginar(() => x.fz().rpc("cierre_dif_apuntes", { p_anio:anio, p_a:a, p_b:b, p_cuenta:null, p_hasta:h })); for (const y of r){ y.imp_a = +y.imp_a || 0; y.imp_b = +y.imp_b || 0; } P.dif.set(k, r); }
  catch(e){ console.error(e); P.dif.set(k, { error: e.message || "error" }); }
  P.pend.delete(k); x.render();
}

// ---------------------------------------------------------------------------------------------
export function renderProv(box, info, x){
  info.append(el("p", null, "Cierres provisionales: se suben igual que el cierre normal (fichero «Cierre AAAA.xlsx», hoja Combinar1), pero no sustituyen al cierre vigente. Cada uno se guarda con su fecha de carga para compararlo con otro o con el vigente y ver qué ha cambiado: cuenta de resultados analítica, balance según el PGC y asientos que entran, salen o cambian de importe."));
  info.append(el("p", null, "Borra los que se queden viejos (ocupan espacio: cada uno guarda todos sus apuntes). Si uno queda bien, «Hacer vigente» lo convierte en el cierre del año sin volver a subirlo; el vigente que había se guarda como provisional."));
  if (!P.lista){ if (!P.cargando) cargarLista(x); box.append(el("div","card empty","Cargando los cierres provisionales…")); return; }
  const anios = [...new Set([...(x.C.cargas || []).map(c => c.anio), ...P.lista.map(p => p.anio)])].sort((p, q) => q - p);
  if (!P.anio || !anios.includes(P.anio)) P.anio = P.lista[0] ? P.lista[0].anio : anios[0];
  const Y = P.anio, CS = cierresDe(x, Y);
  if (!CS.some(c => c.carga === P.b)) P.b = CS[0] ? CS[0].carga : null;
  if (!CS.some(c => c.carga === P.a) || P.a === P.b) P.a = (CS.find(c => c.carga !== P.b && c.vigente) || CS.find(c => c.carga !== P.b) || {}).carga ?? null;
  const cA = CS.find(c => c.carga === P.a), cB = CS.find(c => c.carga === P.b);
  const Hmax = Math.min(cA ? cA.hasta_mes || 12 : 12, cB ? cB.hasta_mes || 12 : 12);
  const H = Math.min(P.hasta || Hmax, 12);

  // Controles
  const ctl = el("div","ctrl");
  const sel = (k, opts, val, on) => { const s = el("select"); s.dataset.k = k; for (const [v, t] of opts) s.append(new Option(t, v)); s.value = val ?? ""; s.addEventListener("change", () => on(s.value)); return s; };
  ctl.append(x.fld("Año", sel("prov-anio", anios.map(a => [a, String(a)]), Y, v => { P.anio = +v; P.a = P.b = P.hasta = null; x.render(); })));
  if (CS.length >= 2){
    ctl.append(x.fld("Cierre anterior (A)", sel("prov-a", CS.filter(c => c.carga !== P.b).map(c => [c.carga, corta(c)]), P.a, v => { P.a = +v; P.hasta = null; x.render(); })));
    ctl.append(x.fld("Cierre nuevo (B)", sel("prov-b", CS.filter(c => c.carga !== P.a).map(c => [c.carga, corta(c)]), P.b, v => { P.b = +v; P.hasta = null; x.render(); })));
    ctl.append(x.fld("Hasta el mes de", sel("prov-mes", Array.from({ length:12 }, (_, i) => [i + 1, MESES_L[i] + (i + 1 === Hmax ? " (último cerrado de los dos)" : "")]), H, v => { P.hasta = +v; x.render(); })));
  }
  const acc = el("div","acc");
  const inp = el("input"); inp.type = "file"; inp.accept = ".xlsx,.xlsm,.xlsb"; inp.hidden = true;
  if (x.puedeEd()){
    const bs = el("button","btn primary","Subir cierre provisional"); bs.type = "button"; bs.title = "Elige un fichero «Cierre AAAA.xlsx»: se guarda como provisional, sin tocar el cierre vigente";
    bs.addEventListener("click", () => inp.click()); acc.append(bs, inp);
    inp.addEventListener("change", () => { if (inp.files[0]) conEspera(() => x.cargarFichero(inp.files[0], msg, inp, { prov:true, fin: anio => { provOlvidar(); P.anio = anio; P.a = P.b = P.hasta = null; } })); });
  }
  for (const [k, c] of [["prov-a", cA], ["prov-b", cB]]){ const s2 = ctl.querySelector(`[data-k="${k}"]`); if (s2 && c) s2.title = etiqueta(c); }
  ctl.append(acc); box.append(ctl);
  const msg = x.C.msgProv || (x.C.msgProv = el("p","hint upmsg")); box.append(msg);
  if (P.err) box.append(el("p","cie-aviso", P.err));

  // Comparación
  const cont = el("div","cie-cont"); box.append(cont);
  if (CS.length < 2){
    cont.append(el("div","card empty", CS.length ? `En ${Y} solo hay un cierre (${etiqueta(CS[0])}). Sube un cierre provisional para compararlo.` : "Todavía no hay cierres. Sube un cierre provisional."));
  } else {
    for (const c of [cA, cB]) if (!P.sal.has(c.carga) || !P.cue.has(c.carga)) cargarDatos(x, c);
    const err = [cA, cB].map(c => P.errDatos.get(c.carga)).filter(Boolean);
    if (err.length) cont.append(el("p","cie-aviso", "No se han podido leer los datos: " + err.join(" · ") + ". ¿Está ejecutada la migración 100?"));
    else if (![cA, cB].every(c => P.sal.has(c.carga) && P.cue.has(c.carga))) cont.append(el("div","card empty","Cargando los dos cierres…"));
    else comparar(cont, x, Y, H, cA, cB);
  }
  lista(box, x, Y);
}

// ---------------------------------------------------------------------------------------------
function comparar(box, x, Y, H, cA, cB){
  const sA = P.sal.get(cA.carga), sB = P.sal.get(cB.carga);
  // Misma clasificación para los dos (la del nuevo; las cuentas que solo están en el anterior, con la suya): así solo salen cambios de importes
  const cu = new Map([...P.cue.get(cA.carga), ...P.cue.get(cB.carga)]);
  const como = new Map(); for (const c of cu.values()) if (c.pgc || c.como) como.set(c.cuenta, c.pgc || c.como);
  const PA = pygAnio(sA, cu, true), PB = pygAnio(sB, cu, true);
  const vA = calcColumna(g => suma(PA.m.get("G|" + g), 1, H)), vB = calcColumna(g => suma(PB.m.get("G|" + g), 1, H));
  const BA = balanceAnio(sA), BB = balanceAnio(sB), sal = (B, h) => { const m = new Map(); for (const [c, a] of B.acu) m.set(c, a[h]); return m; };
  const EA = balancePGC(sal(BA, H), { como }), EB = balancePGC(sal(BB, H), { como });
  const n = (s, h) => s.filter(r => r.tipo === "A" || r.mes <= h).reduce((t, r) => t + (+r.apuntes || 0), 0);
  const kD = `${Y}|${cA.carga}|${cB.carga}|${H}`, DIF = P.dif.get(kD); if (!DIF) cargarDif(x, Y, cA.carga, cB.carga, H);
  const nAs = Array.isArray(DIF) ? new Set(DIF.map(r => r.asiento)).size : null;

  const k = el("div","kpis");
  const kp = (t, a, b, inv) => { const d = b - a; return x.kpi(t, (x.eur(b) || "0") + " €", { t:`${d > 0 ? "+" : ""}${x.eur(d) || "0"} € frente a A (${x.eur(a) || "0"} €)`, c: Math.abs(d) < 0.5 ? "" : (d > 0) !== !!inv ? "up" : "down" }); };
  k.append(kp(`Resultado ene-${MESES[H - 1]}`, vA.RN || 0, vB.RN || 0), kp(`EBITDA ene-${MESES[H - 1]}`, vA.EBITDA || 0, vB.EBITDA || 0),
    kp(`Total activo a ${MESES[H - 1]}`, EA.val.get("ACT") || 0, EB.val.get("ACT") || 0),
    x.kpi("Asientos que cambian", nAs == null ? (DIF && DIF.error ? "—" : "…") : nAs.toLocaleString("es-ES"), { t:`apuntes: A ${n(sA, H).toLocaleString("es-ES")} · B ${n(sB, H).toLocaleString("es-ES")}` }));
  box.append(k);

  const sub = el("div","ctrl cie-sub");
  sub.append(x.fld("Ver", x.seg([["pyg","PyG analítica"],["bal","Balance (PGC)"],["asi","Asientos que cambian"]], P.vista, v => { P.vista = v; x.render(); })));
  if (P.vista !== "asi"){ const ch = el("label","cie-chk"), cb = el("input"); cb.type = "checkbox"; cb.checked = P.solo; cb.addEventListener("change", () => { P.solo = cb.checked; x.render(); }); ch.append(cb, document.createTextNode(" Solo líneas con diferencias")); sub.append(ch); }
  const acc = el("div","acc"); sub.append(acc); box.append(sub);
  const labA = `A · ${fh(cA.cargado_en).slice(0, 10)}${cA.vigente ? " (vigente)" : ""}`, labB = `B · ${fh(cB.cargado_en).slice(0, 10)}${cB.vigente ? " (vigente)" : ""}`;
  const cols = [{ lab:labA, title:etiqueta(cA) }, { lab:labB, cls:"cie-acu", title:etiqueta(cB) }, { lab:"Diferencia (B − A)", fmt:"dif" }, { lab:"Var. %", fmt:"var" }];
  const ext = (a, b) => [a, b, b - a, x.varf(b, a)], hay = (a, b) => Math.abs(b - a) >= 0.5;
  const clickCta = (c, signo) => () => dlgAsientos(x, Y, cA, cB, H, c, signo);

  if (P.vista === "pyg"){
    const defNiv = x.botonesPlegar(acc, "prov-pyg", 1), filas = [];
    const tot = (Pm, kk) => suma(Pm.m.get(kk), 1, H);
    // Con «solo diferencias», las filas calculadas sin cambio se ocultan (el resultado del ejercicio siempre se ve)
    const calc = c => (!P.solo || c.id === "RN" || (vA[c.id] != null && vB[c.id] != null && Math.abs(vB[c.id] - vA[c.id]) >= (c.pct ? 0.00005 : 0.5))) && filas.push({ key:"calc" + c.id, niv:0, lab:c.lab, calc:c, cls: c.pct ? "cie-pct" : "cie-calc", fmt: c.pct ? "pct" : null,
      vals: c.pct ? [vA[c.id], vB[c.id], vA[c.id] != null && vB[c.id] != null ? vB[c.id] - vA[c.id] : null, null] : ext(vA[c.id] || 0, vB[c.id] || 0) });
    const ord = (a, b) => a.localeCompare(b, "es", { numeric:true });
    for (const g of PYG_GRUPOS){
      const L = g[0]; PYG_CALC.filter(c => c.antes === L).forEach(calc);
      const ga = tot(PA, "G|" + g), gb = tot(PB, "G|" + g);
      const subs = new Set(); for (const Pm of [PA, PB]) for (const kk of Pm.m.keys()) if (kk.startsWith(`S|${g}|`)) subs.add(kk.slice(g.length + 3));
      if (subs.size || hay(ga, gb)){
        const fg = { key:"G|" + g, niv:0, lab:g, cls:"wk", vals:ext(ga, gb) }, hijos = [];
        for (const s of [...subs].sort(ord)){
          const sa = tot(PA, `S|${g}|${s}`), sb = tot(PB, `S|${g}|${s}`), ctas = [];
          const cs = new Set(); for (const Pm of [PA, PB]) for (const [c, v] of Pm.cta) if (v.g1 === g && v.g2 === s) cs.add(c);
          for (const c of [...cs].sort()){ const a = tot(PA, "C|" + c), b = tot(PB, "C|" + c); if (P.solo && !hay(a, b)) continue; if (!P.solo && Math.abs(a) < 0.5 && Math.abs(b) < 0.5) continue;
            ctas.push({ key:"C|" + c, niv:2, lab:x.nomCta(c), vals:ext(a, b), click:clickCta(c, -1), titleClick:"Ver los asientos que cambian" }); }
          if (P.solo && !ctas.length && !hay(sa, sb)) continue;
          hijos.push({ key:`S|${g}|${s}`, niv:1, lab:s, cls:"cie-n2", vals:ext(sa, sb) }, ...ctas);
        }
        if (!P.solo || hijos.length || hay(ga, gb)) filas.push(fg, ...hijos);
      }
      PYG_CALC.filter(c => c.tras === L).forEach(calc);
    }
    x.tablaArbol(box, null, cols, filas, defNiv, { lab0:`Cuenta de resultados analítica · ene-${MESES[H - 1]} ${Y}`, tab:"prov-pyg", cls:"cie-estrecha" });
    box.append(el("p","hint", `Acumulado de enero a ${MESES_L[H - 1]}, con la venta del inmueble. Las dos columnas usan la misma clasificación de cuentas (la del cierre B), para que solo salgan cambios de importes. ${P.solo ? "Solo se ven las cuentas con diferencias (desmarca la casilla para verlas todas). " : ""}Pincha una cuenta para ver los asientos que cambian.`));
  } else if (P.vista === "bal"){
    const defNiv = x.botonesPlegar(acc, "prov-bal", 99), filas = [];
    const hoja = new Set(BAL.filter((b, i) => !(BAL[i + 1] && BAL[i + 1].niv > b.niv)).map(b => b.id));
    const cuadra = [EA, EB].every(e => Math.abs((e.val.get("ACT") || 0) - (e.val.get("PNP") || 0)) < 0.5);
    if (!cuadra) box.append(el("p","cie-aviso","El activo no cuadra con el patrimonio neto y el pasivo en alguno de los dos cierres."));
    for (const b of BAL){
      const a = EA.val.get(b.id) || 0, v = EB.val.get(b.id) || 0, ctas = [];
      if (hoja.has(b.id)){
        const m = new Map(); [EA, EB].forEach((e, i) => { for (const d of e.det.get(b.id) || []){ const kk = /^[67]/.test(d.cuenta) ? "PYG" : d.cuenta; const r = m.get(kk) || [0, 0]; r[i] += d.v; m.set(kk, r); } });
        const sg = b.lado === "A" ? 1 : -1;
        for (const [c, r] of [...m].sort((p, q) => p[0].localeCompare(q[0]))){ if (P.solo ? !hay(r[0], r[1]) : r.every(z => Math.abs(z) < 0.5)) continue;
          ctas.push({ key:`bp|${b.id}|${c}`, niv:b.niv + 1, lab: c === "PYG" ? "Gastos e ingresos del periodo (grupos 6 y 7)" : x.nomCta(c), vals:ext(r[0], r[1]), cls:"cie-lin", click: c === "PYG" ? null : clickCta(c, sg), titleClick:"Ver los asientos que cambian" }); }
      }
      if (b.niv > 0 && (P.solo ? !hay(a, v) && !ctas.length : Math.abs(a) < 0.5 && Math.abs(v) < 0.5)) continue;
      filas.push({ key:"bp|" + b.id, niv:b.niv, lab:b.lab, labLargo:b.lab, vals:ext(a, v), cls: b.niv === 0 ? "cie-calc" : b.niv === 1 ? "wk" : b.niv === 2 ? "cie-n2" : null }, ...ctas);
    }
    x.tablaArbol(box, null, cols, filas, defNiv, { lab0:`Balance al cierre de ${MESES_L[H - 1]} de ${Y}`, tab:"prov-bal", cls:"cie-pgc cie-estrecha" });
    box.append(el("p","hint", "Balance según el modelo normal del PGC (como en «Balance (PGC)») de cada cierre, con la misma clasificación para los dos. Pincha una cuenta para ver los asientos que cambian."));
  } else tablaAsientos(box, x, Y, H, cA, cB, DIF, labA, labB);
}

// Asientos que cambian (todas las cuentas o una): importe en A y en B por cuenta, asiento y mes
function filasAsientos(rows, x, signo = 1){
  const t = el("table","tbl cie-tbl cie-provasi"), h = el("tr");
  for (const [c, n] of [["Cuenta",0],["Asiento",0],["Mes",0],["Fecha",0],["Texto",0],["Importe en A",1],["Importe en B",1],["Diferencia",1],["Qué pasa",0]]) h.append(el("th", n ? "n" : null, c));
  t.createTHead().append(h); const tb = t.createTBody();
  for (const r of rows){
    const a = signo * r.imp_a, b = signo * r.imp_b, d = b - a, tr = el("tr");
    const que = !r.n_a ? "Nuevo en B" : !r.n_b ? "Ya no está en B" : "Cambia el importe";
    const tc = el("td", null, x.nomCta(r.cuenta)); tc.title = x.nomCta(r.cuenta);
    const tt = el("td", null, r.texto || ""); tt.title = r.texto || "";
    tr.append(tc, el("td", null, r.asiento || ""), el("td", null, r.tipo === "A" ? "apertura" : MESES[r.mes - 1]), el("td", null, r.fecha ? r.fecha.split("-").reverse().join("/") : ""), tt,
      el("td","n", r.n_a ? x.eur(a) || "0" : ""), el("td","n", r.n_b ? x.eur(b) || "0" : ""), el("td","n" + (Math.abs(d) >= 0.5 ? d > 0 ? " up" : " down" : ""), (d > 0 ? "+" : "") + (x.eur(d) || "0")), el("td", !r.n_a ? "cie-provnuevo" : !r.n_b ? "cie-provfuera" : null, que));
    tb.append(tr);
  }
  return t;
}
function tablaAsientos(box, x, Y, H, cA, cB, DIF, labA, labB){
  if (!DIF){ box.append(el("div","card empty","Buscando los asientos que cambian…")); return; }
  if (DIF.error){ box.append(el("p","cie-aviso","No se han podido comparar los asientos: " + DIF.error + ". ¿Está ejecutada la migración 100?")); return; }
  const bar = el("div","cie-dlgbar"), q = el("input"); q.type = "search"; q.placeholder = "Buscar cuenta, asiento o texto…"; q.value = P.q; q.dataset.k = "prov-q";
  bar.append(x.fld("Buscar", q)); box.append(bar);
  const w = el("div","tblwrap cie-wrap"); box.append(w);
  const pinta = () => {
    const s = P.q.trim().toLowerCase(), rows = s ? DIF.filter(r => `${r.cuenta} ${x.nomCta(r.cuenta)} ${r.asiento} ${r.texto || ""}`.toLowerCase().includes(s)) : DIF;
    w.textContent = ""; w.append(filasAsientos(rows.slice(0, 2000), x));
    if (rows.length > 2000) w.append(el("p","hint", `Se ven los 2.000 primeros de ${rows.length.toLocaleString("es-ES")}: usa el buscador o pincha una cuenta en la PyG o el balance.`));
    if (!rows.length) w.append(el("p","hint", DIF.length ? "Ningún asiento coincide con la búsqueda." : "Los dos cierres tienen los mismos asientos hasta este mes."));
  };
  q.addEventListener("input", () => { P.q = q.value; pinta(); }); pinta();
  box.append(el("p","hint", `Por cuenta, asiento y mes: importe en ${labA} y en ${labB} (debe en positivo). «Nuevo en B»: el asiento no estaba en A; «Ya no está en B»: estaba en A y ya no. ${DIF.length >= 20000 ? "Hay más de 20.000 diferencias: se ven las primeras 20.000." : ""}`));
}
async function dlgAsientos(x, Y, cA, cB, H, cuenta, signo){
  const { dlg, f } = x.dialogo("dlgProvAsi", x.nomCta(cuenta), `${Y} · asientos que cambian entre A (${etiqueta(cA)}) y B (${etiqueta(cB)}), hasta ${MESES_L[H - 1]}. ${signo < 0 ? "Gastos en negativo, ingresos y saldos acreedores en positivo." : "Debe en positivo."}`, "1500px");
  const c = el("div"); c.append(el("p","hint","Buscando…")); f.append(c); dlg.showModal();
  try{
    const r = await x.paginar(() => x.fz().rpc("cierre_dif_apuntes", { p_anio:Y, p_a:cA.carga, p_b:cB.carga, p_cuenta:cuenta, p_hasta:H }));
    for (const y of r){ y.imp_a = +y.imp_a || 0; y.imp_b = +y.imp_b || 0; }
    c.textContent = "";
    if (!r.length){ c.append(el("p","hint","No hay asientos distintos en esta cuenta: la diferencia viene de la clasificación (la cuenta está en otra partida en uno de los dos cierres).")); return; }
    const w = el("div","tblwrap"); w.append(filasAsientos(r, x, signo)); c.append(w);
    const t = r.reduce((s, y) => s + signo * (y.imp_b - y.imp_a), 0);
    c.append(el("p","hint", `${r.length.toLocaleString("es-ES")} asiento(s); diferencia total ${(t > 0 ? "+" : "") + (x.eur(t) || "0")} €.`));
  } catch(e){ console.error(e); c.textContent = ""; c.append(el("p","cie-aviso","No se han podido leer los asientos: " + (e.message || "error"))); }
}

// ---------------------------------------------------------------------------------------------
// Lista de cierres guardados: nota, hacer vigente y borrar
function lista(box, x, Y){
  const d = el("details","card cargas"); d.open = true; d.style.marginTop = "18px";
  d.append(el("summary", null, "Cierres guardados"));
  const todos = [...new Set([...(x.C.cargas || []).map(c => c.anio), ...P.lista.map(p => p.anio)])].sort((p, q) => q - p).flatMap(a => cierresDe(x, a));
  if (!todos.length){ d.append(el("p","hint","No hay cierres guardados.")); box.append(d); return; }
  const t = el("table","tbl cie-provlista"), h = el("tr");
  for (const [c, n] of [["Año",0],["Cierre",0],["Cargado el",0],["Fichero",0],["Hasta",0],["Apuntes",1],["Nota",0],["",0]]) h.append(el("th", n ? "n" : null, c));
  t.createTHead().append(h); const tb = t.createTBody();
  for (const c of todos){
    const tr = el("tr", c.vigente ? "cie-provvig" : null);
    tr.append(el("td", null, String(c.anio)), el("td", null, c.vigente ? "Vigente" : "Provisional"), el("td", null, fh(c.cargado_en)), el("td", null, c.fichero || ""), el("td", null, MESES_L[(c.hasta_mes || 12) - 1]), el("td","n", (+c.filas || 0).toLocaleString("es-ES")));
    const tn = el("td");
    if (!c.vigente && x.puedeEd()){ const i = el("input","pin-t"); i.value = c.nota || ""; i.placeholder = "Qué se ha revisado…"; i.dataset.k = "prov-nota-" + c.carga;
      i.addEventListener("change", async () => { const { error } = await x.fz().from("cierre_provisionales").update({ nota:i.value.trim() || null }).eq("carga", c.carga);
        if (error){ console.error(error); toast("No se ha podido guardar la nota."); return; } const p = P.lista.find(z => +z.carga === c.carga); if (p) p.nota = i.value.trim() || null; toast("Nota guardada"); x.render(); });
      tn.append(i); }
    else tn.textContent = c.vigente ? "Cierre que usan Cierres internos y oficiales" : c.nota || "";
    tr.append(tn);
    const ta = el("td","cie-provacc");
    if (!c.vigente && x.puedeEd()){
      const bv = el("button","btn small","Hacer vigente"); bv.type = "button"; bv.title = "Pasa a ser el cierre del año en Cierres internos y oficiales, sin volver a subirlo; el vigente actual se guarda como provisional";
      bv.addEventListener("click", () => dlgVigente(x, c));
      const bb = el("button","btn small danger","Borrar"); bb.type = "button"; bb.addEventListener("click", () => dlgBorrar(x, c));
      ta.append(bv, bb);
    }
    tr.append(ta); tb.append(tr);
  }
  const w = el("div","tblwrap"); w.append(t); d.append(w);
  box.append(d);
}
function confirmar(x, id, titulo, texto, boton, peligro, accion){
  const { dlg, f } = x.dialogo(id, titulo, texto, "620px");
  const msg = el("p","hint"); f.append(msg);
  const acts = el("div","actions"), no = el("button","btn","Cancelar"), si = el("button","btn primary" + (peligro ? " danger" : ""), boton); no.type = si.type = "button"; acts.append(no, si); f.append(acts);
  no.addEventListener("click", () => dlg.close());
  si.addEventListener("click", async () => { si.disabled = no.disabled = true; msg.textContent = "Un momento…";
    try{ await accion(msg); dlg.close(); } catch(e){ console.error(e); msg.textContent = "No se ha podido hacer: " + (e.message || "error"); no.disabled = false; } });
  dlg.showModal();
}
function dlgBorrar(x, c){
  confirmar(x, "dlgProvBorrar", "Borrar el cierre provisional", `Se borra el cierre provisional de ${c.anio} cargado el ${fh(c.cargado_en)} («${c.fichero || ""}», ${(+c.filas || 0).toLocaleString("es-ES")} apuntes). No se puede deshacer. El cierre vigente no cambia.`, "Borrar", true, async () => {
    const { error } = await x.fz().rpc("cierre_borrar_provisional", { p_carga:c.carga }); if (error) throw error;
    toast("Cierre provisional borrado"); provOlvidar(); x.render();
  });
}
function dlgVigente(x, c){
  const v = (x.C.cargas || []).find(z => z.anio === c.anio);
  confirmar(x, "dlgProvVig", `Hacer vigente el cierre de ${c.anio}`, `El cierre cargado el ${fh(c.cargado_en)} («${c.fichero || ""}», hasta ${MESES_L[(c.hasta_mes || 12) - 1]}) pasa a ser el cierre de ${c.anio} en Cierres internos y oficiales (y en lo que usa sus datos: rolling forecast, presupuestos, balance y tesorería).${v ? ` El vigente actual (cargado el ${fh(v.cargado_en)}) se guarda como provisional para poder compararlo.` : ""}`, "Hacer vigente", false, async msg => {
    const { error } = await x.fz().rpc("cierre_hacer_vigente", { p_carga:c.carga }); if (error) throw error;
    msg.textContent = "Calculando las facturas con IVA…";
    const r = await x.fz().rpc("cierre_calc_base_iva", { p_anio:c.anio }); if (r.error) console.warn(r.error);
    toast(`Cierre ${c.anio} actualizado`); provOlvidar(); x.olvidarVigentes(); x.render();
  });
}
