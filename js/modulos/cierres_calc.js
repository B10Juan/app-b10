// APP B10 · Finanzas › Cierres mensuales: lectura de la hoja «Combinar1» y cálculos de los informes.
// Sin dependencias del navegador: se puede probar en Node.
//
// Origen: hoja «Combinar1» de «Cierre AAAA.xlsx» (LedgerTrans de AX + ajustes de Excel) con las agrupaciones de
// «TABLA ESTRUCTURAS» (balance N1-N4, analítica G1/G2), NOF/CAPEX y deuda (tipo, detalle, banco).
// Importe = AMOUNTMST (debe +, haber −). En la cuenta de resultados se usa con el signo cambiado (= «Importe PyG»).
// Se descarta el asiento «Cierre del ejercicio» (regularización): si no, el resultado y el balance quedarían a cero.

export const MESES = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
export const MESES_L = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];

// ---------------------------------------------------------------------------------------------
// 1) Lectura de la hoja (filas como arrays, la primera es la cabecera)
// ---------------------------------------------------------------------------------------------
const nrm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const txt = v => v == null ? "" : String(v).trim();
const COLS = {
  cuenta:"accountnum", asiento:"voucher", texto:"txt", fecha:"transdate", importe:"amountmst", nombre_cta:"accountname", nombre:"name",
  tipo:"tipo asiento", origen:"origen",
  n1:"tabla estructuras.nivel 1", n2:"tabla estructuras.nivel 2", n3:"tabla estructuras.descripcion", n4:"tabla estructuras.grupo",
  g1:"tabla estructuras.g1 analitica", g2:"tabla estructuras.g2 analitica", nof:"nof", capex:"capex",
  deuda1:"hoja1.tipo deuda", deuda2:"hoja1.detalle deuda", banco:"bancos", marca_inm:"asiento vta inmueble",
};
const OBLIGATORIAS = ["cuenta","asiento","fecha","importe","tipo"];

// Excel guarda las fechas como número de días desde 30/12/1899
function fechaDe(v){
  if (v instanceof Date) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
  if (typeof v === "number" && isFinite(v)) return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(v || "")); if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  const d = new Date(v); return isNaN(d) ? null : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}
const asientoDe = v => typeof v === "number" ? String(Math.round(v)) : txt(v);
// Referencias a otros asientos dentro del texto («anulación asiento Fcl003999», «modif asiento FCI003918»)
const clave = s => s.toLowerCase().replace(/^fc[il]/, "fcl");
const refsDe = t => (String(t || "").match(/\b(?:f[cC][lLiI]|gen|fp|fr|fc)\d{5,7}v?\b/gi) || []).map(clave);

/**
 * Convierte las filas de la hoja en apuntes y cuentas.
 * @param {Array[]} filas  filas de la hoja (header:1)
 * @param {Array} reglas   reglas de cuentas (tabla cierre_reglas): { cuenta, tipo:"mover"|"como", destino }
 *   «mover»: los apuntes de la cuenta se llevan a la cuenta destino (p. ej. 000000001 → 768000000, error del sistema).
 *   «como»: la cuenta conserva su número pero toma la estructura (y la partida del PGC) de la cuenta destino.
 *   «pgc»: solo en el balance y la PyG del PGC se trata como la cuenta destino (la estructura del Excel no cambia).
 * @returns {{ anio, hasta, apuntes, cuentas, inmueble:{asientos, motivo}, avisos, descartadas, sinClasificar }}
 */
export function procesarCombinar(filas, reglas = []){
  const mover = new Map(reglas.filter(r => r.tipo === "mover").map(r => [String(r.cuenta), String(r.destino)]));
  const como = new Map(reglas.filter(r => r.tipo === "como").map(r => [String(r.cuenta), String(r.destino)]));
  const soloPgc = new Map(reglas.filter(r => r.tipo === "pgc").map(r => [String(r.cuenta), String(r.destino)]));
  if (!filas || filas.length < 2) throw new Error("La hoja está vacía.");
  // La cabecera puede no estar en la primera fila: se busca la que tenga ACCOUNTNUM
  let h = filas.findIndex((f, i) => i < 15 && (f || []).some(c => nrm(c) === "accountnum"));
  if (h < 0) throw new Error("No se encuentra la cabecera (columna ACCOUNTNUM) en la hoja.");
  const cab = filas[h].map(nrm), ix = {};
  for (const [k, n] of Object.entries(COLS)) ix[k] = cab.indexOf(n);
  const faltan = OBLIGATORIAS.filter(k => ix[k] < 0);
  if (faltan.length) throw new Error("Faltan columnas en la hoja: " + faltan.map(k => COLS[k].toUpperCase()).join(", "));
  const g = (f, k) => ix[k] < 0 ? null : f[ix[k]];

  const crudos = [], avisos = []; let descartadas = 0, cierre = 0;
  const porAnio = new Map();
  for (let i = h + 1; i < filas.length; i++){
    const f = filas[i]; if (!f) continue;
    const cuenta = txt(g(f, "cuenta")); if (!cuenta){ continue; }
    const imp = g(f, "importe"); if (imp == null || imp === "" || !isFinite(+imp)){ descartadas++; continue; }
    const texto = txt(g(f, "texto")), asiento = asientoDe(g(f, "asiento")), tipoTxt = nrm(g(f, "tipo"));
    // Asiento de cierre del ejercicio (regularización): no se carga
    if (tipoTxt !== "apertura" && (nrm(texto) === "cierre del ejercicio" || /^c-\d{4}/i.test(asiento))){ cierre++; continue; }
    const fecha = fechaDe(g(f, "fecha")); if (!fecha){ descartadas++; continue; }
    const r = { cuenta, asiento, texto, fecha, importe: Math.round(+imp * 100) / 100, nombre: txt(g(f, "nombre")), tipo: tipoTxt === "apertura" ? "A" : "E",
      origen: txt(g(f, "origen")) || "AX", marca: txt(g(f, "marca_inm")),
      cls: ["nombre_cta","n1","n2","n3","n4","g1","g2","nof","capex","deuda1","deuda2","banco"].map(k => txt(g(f, k))) };
    if (mover.has(cuenta)){ r.cuenta_origen = cuenta; r.cuenta = mover.get(cuenta); }
    crudos.push(r);
    if (r.tipo === "E"){ const a = fecha.getUTCFullYear(); porAnio.set(a, (porAnio.get(a) || 0) + 1); }
  }
  if (!crudos.length) throw new Error("La hoja no tiene apuntes.");
  // Año del fichero: el de la mayoría de los apuntes del ejercicio
  const anio = [...porAnio].sort((a, b) => b[1] - a[1])[0][0];
  const otros = crudos.filter(r => r.tipo === "E" && r.fecha.getUTCFullYear() !== anio).length;
  if (otros) avisos.push(`${otros} apuntes tienen fecha de otro año: se cuentan en ${anio} (enero o diciembre).`);

  // Cuentas: clasificación más frecuente de cada cuenta en el fichero
  const votos = new Map();
  for (const r of crudos){
    if (r.cuenta_origen) continue;   // los apuntes movidos no votan la estructura de la cuenta destino
    const k = r.cls.join("\u0001"); let m = votos.get(r.cuenta); if (!m){ m = new Map(); votos.set(r.cuenta, m); } m.set(k, (m.get(k) || 0) + 1);
  }
  const cuentas = [...votos].map(([cuenta, m]) => {
    const c = [...m].sort((a, b) => b[1] - a[1])[0][0].split("\u0001");
    return { anio, cuenta, nombre:c[0], n1:c[1], n2:c[2], n3:c[3], n4:c[4], g1:c[5], g2:c[6], nof:c[7], capex:c[8], deuda1:c[9], deuda2:c[10], banco:c[11], como:null, pgc:soloPgc.get(cuenta) || null };
  }).sort((a, b) => a.cuenta.localeCompare(b.cuenta));
  // Cuentas destino de «mover» que no tienen apuntes propios en el fichero
  for (const d of new Set(crudos.filter(r => r.cuenta_origen).map(r => r.cuenta))) if (!votos.has(d))
    cuentas.push({ anio, cuenta:d, nombre:"", n1:"", n2:"", n3:"", n4:"", g1:"", g2:"", nof:"", capex:"", deuda1:"", deuda2:"", banco:"", como:null, pgc:soloPgc.get(d) || null });
  const porCta = new Map(cuentas.map(c => [c.cuenta, c]));
  // «como»: toma la estructura de la cuenta destino (si está en el fichero)
  for (const c of cuentas){
    const d = como.get(c.cuenta); if (!d) continue;
    c.como = d;
    // La cuenta destino o, si no tiene apuntes este año, la del fichero más parecida a ella (mismo prefijo más largo)
    let x = porCta.get(d);
    if (!x || sinEstructura(x)){ let mejor = 0; for (const o of cuentas){ if (o === c || o.como || sinEstructura(o)) continue; let p = 0; while (p < d.length && o.cuenta[p] === d[p]) p++; if (p > mejor){ mejor = p; x = o; } } if (mejor < 3) x = null; }
    if (x) for (const k of ["n1","n2","n3","n4","g1","g2","nof","capex","deuda1","deuda2","banco"]) c[k] = x[k];
    else avisos.push(`La cuenta ${c.cuenta} se clasifica como la ${d}, pero no hay ninguna cuenta parecida en el fichero.`);
  }
  cuentas.sort((a, b) => a.cuenta.localeCompare(b.cuenta));
  for (const [o, d] of mover){ const n = crudos.filter(r => r.cuenta_origen === o).length; if (n) avisos.push(`${n} apuntes de la cuenta ${o} se llevan a la ${d}.`); }

  // Asientos de la venta del inmueble
  const inm = detectarInmueble(crudos);

  const mesDe = r => { const a = r.fecha.getUTCFullYear(); return r.tipo === "A" ? 1 : a < anio ? 1 : a > anio ? 12 : r.fecha.getUTCMonth() + 1; };
  const apuntes = crudos.map(r => ({ anio, mes: mesDe(r), fecha: r.fecha.toISOString().slice(0, 10), cuenta: r.cuenta, cuenta_origen: r.cuenta_origen || null, asiento: r.asiento,
    texto: r.texto || null, nombre: r.nombre || null, tipo: r.tipo, origen: r.origen, importe: r.importe, inmueble: inm.asientos.has(r.asiento) }));

  // Último mes cerrado: el último con un volumen de apuntes normal (diciembre puede tener solo periodificaciones)
  const n = Array(13).fill(0); for (const a of apuntes) if (a.tipo === "E") n[a.mes]++;
  const media = n.slice(1).filter(x => x).reduce((s, x) => s + x, 0) / Math.max(1, n.slice(1).filter(x => x).length);
  let hasta = 12; while (hasta > 1 && n[hasta] < media * 0.3) hasta--;
  // Control de cuadre: en cada mes (y en cada asiento) el debe tiene que ser igual al haber; si no, el balance no cuadra
  const dhMes = new Map(), dhAs = new Map(), e2 = v => v.toLocaleString("es-ES", { minimumFractionDigits:2, maximumFractionDigits:2 });
  for (const a of apuntes){ dhMes.set(a.mes, (dhMes.get(a.mes) || 0) + a.importe); const k = a.mes + "|" + a.asiento;
    const x = dhAs.get(k) || { mes:a.mes, asiento:a.asiento, texto:a.texto, s:0 }; x.s += a.importe; dhAs.set(k, x); }
  for (const [m, s] of [...dhMes].sort((x, y) => y[0] - x[0])) if (Math.abs(s) >= 0.01){
    const as = [...dhAs.values()].filter(x => x.mes === m && Math.abs(x.s) >= 0.01).slice(0, 5).map(x => `asiento ${x.asiento}${x.texto ? ` «${x.texto}»` : ""} (${e2(x.s)} €)`);
    avisos.unshift(`⚠ El balance no cuadra en ${MESES_L[m - 1]}: debe − haber = ${e2(s)} €${as.length ? `. Asientos descuadrados: ${as.join("; ")}` : ""}.`);
  }
  if (cierre) avisos.push(`No se carga el asiento «Cierre del ejercicio» (${cierre} líneas).`);
  if (descartadas) avisos.push(`${descartadas} líneas sin importe o sin fecha no se cargan.`);
  return { anio, hasta, apuntes, cuentas, inmueble: { asientos:[...inm.asientos].sort(), motivo:inm.motivo }, avisos, porMes:n.slice(1), descartadas, cierre,
    sinClasificar: sinClasificar(cuentas, apuntes) };
}

/**
 * Asientos de la venta del inmueble:
 *  - los marcados en la columna «Asiento vta inmueble» (si el fichero la tiene),
 *  - los que tocan las cuentas 771 / 671 (beneficios / pérdidas por venta de inmovilizado material),
 *  - los que hablan de la venta del inmueble o de la nave en el texto,
 *  - y las facturas que esos asientos anulan o modifican (citadas en su texto: «anulación asiento Fcl003999»).
 */
export function detectarInmueble(crudos){
  const asientos = new Set(), motivo = {};
  const add = (a, m) => { if (!a) return; if (!asientos.has(a)) motivo[a] = m; asientos.add(a); };
  for (const r of crudos){
    if (r.tipo !== "E") continue;
    if (r.marca) add(r.marca, "Marcado en la columna «Asiento vta inmueble»");
    if (/^(771|671)/.test(r.cuenta)) add(r.asiento, `Cuenta ${r.cuenta.slice(0,3)} (resultado por venta de inmovilizado material)`);
    if (/\b(venta|vta)\b.{0,20}\b(inmueble|nave)/i.test(r.texto)) add(r.asiento, "Texto: venta del inmueble / nave");
  }
  // Facturas citadas por esos asientos
  const porClave = new Map(); for (const r of crudos) porClave.set(clave(r.asiento), r.asiento);
  for (const r of crudos){
    if (!asientos.has(r.asiento)) continue;
    for (const k of refsDe(r.texto)){ const a = porClave.get(k); if (a && a !== r.asiento) add(a, `Citado en el asiento ${r.asiento}`); }
  }
  return { asientos, motivo };
}

// ---------------------------------------------------------------------------------------------
// 2) Informes a partir de los saldos (anio, mes, cuenta, tipo, inmueble, importe)
// ---------------------------------------------------------------------------------------------

// Estructura de la cuenta de resultados analítica (como el informe de Power BI)
export const PYG_GRUPOS = [
  "A. Importe de la cifra de negocio", "B. Otros ingresos de la explotación", "C. Consumos", "D. Costes de personal directo",
  "E. Coste de Ventas", "F. Costes de personal estructura", "G. Otros gastos de la explotación", "H. Trabajos para inmovilizado",
  "I. Amortizaciones", "J. Resultados financieros", "K. Resultados extraordinarios", "L. Impuesto sobre beneficio",
];
const L = l => PYG_GRUPOS.find(x => x.startsWith(l + "."));
// Filas calculadas: [después del grupo, etiqueta, fórmula sobre los totales por letra (v.A, v.B…) y subtotales previos, tipo]
// tipo «pct» = porcentaje (se pinta en cursiva); base de los % = A (cifra de negocio) salvo EBITDA y resultado (sobre ingresos de explotación)
export const PYG_CALC = [
  { antes:"C", id:"ING", lab:"Total ingresos de explotación", f:v => v.A + v.B },
  { tras:"C", id:"pC", lab:"% consumo s/ cifra de negocio", f:v => v.C / v.A, pct:true },
  { tras:"C", id:"MC", lab:"Margen comercial", f:v => v.ING + v.C },
  { tras:"C", id:"pMC", lab:"% margen comercial s/ cifra de negocio", f:v => v.MC / v.A, pct:true },
  { tras:"D", id:"pD", lab:"% coste directo RRHH s/ cifra de negocio", f:v => v.D / v.A, pct:true },
  { tras:"D", id:"MCo", lab:"Margen de contribución", f:v => v.MC + v.D },
  { tras:"D", id:"pMCo", lab:"% margen de contribución s/ cifra de negocio", f:v => v.MCo / v.A, pct:true },
  { tras:"E", id:"pE", lab:"% coste de ventas s/ cifra de negocio", f:v => v.E / v.A, pct:true },
  { tras:"H", id:"EBITDA", lab:"EBITDA", f:v => v.MCo + v.E + v.F + v.G + v.H },
  { tras:"H", id:"pEBITDA", lab:"% EBITDA s/ ingresos de explotación", f:v => v.EBITDA / v.ING, pct:true },
  { tras:"I", id:"REX", lab:"Resultado de explotación", f:v => v.EBITDA + v.I },
  { tras:"K", id:"BAI", lab:"Resultado antes de impuestos", f:v => v.REX + v.J + v.K },
  { tras:"K", id:"pBAI", lab:"% resultado s/ ingresos de explotación", f:v => v.BAI / v.ING, pct:true },
  { tras:"L", id:"RN", lab:"Resultado del ejercicio", f:v => v.BAI + v.L },
];

/**
 * Agrega la cuenta de resultados de un año: Map clave → Array(13) (índice 1..12 = meses; 0 sin uso), en «Importe PyG»
 * (ingresos +, gastos −). Claves: «G|A. …», «S|A. …|1. Ventas», «C|cuenta».
 * @param saldos filas de v_cierre_saldos de ese año
 * @param cuentas Map cuenta → clasificación
 * @param incluirInm si false, se quitan los apuntes de la venta del inmueble
 */
export function pygAnio(saldos, cuentas, incluirInm){
  const m = new Map(), cta = new Map();
  const acc = (k, mes, v) => { let a = m.get(k); if (!a){ a = Array(13).fill(0); m.set(k, a); } a[mes] += v; };
  for (const s of saldos){
    if (s.tipo !== "E") continue;
    if (!incluirInm && s.inmueble) continue;
    const c = cuentas.get(s.cuenta); if (!c || !c.g1) continue;
    const v = -(+s.importe || 0), g1 = c.g1, g2 = c.g2 || "(sin subgrupo)";
    acc("G|" + g1, s.mes, v); acc("S|" + g1 + "|" + g2, s.mes, v); acc("C|" + s.cuenta, s.mes, v);
    cta.set(s.cuenta, { g1, g2 });
  }
  return { m, cta };
}
// Totales por letra y filas calculadas para un vector de importes (una columna)
export function calcColumna(totalLetra){
  const v = {}; for (const g of PYG_GRUPOS) v[g[0]] = totalLetra(g) || 0;
  for (const c of PYG_CALC){ const x = c.f(v); v[c.id] = isFinite(x) ? x : null; }
  return v;
}
// Suma de meses (desde..hasta) de un vector
export const suma = (a, d, h) => { let s = 0; if (!a) return 0; for (let i = d; i <= h; i++) s += a[i] || 0; return s; };

/**
 * Saldos de balance por cuenta: Map cuenta → Array(13) con el saldo ACUMULADO a fin de cada mes (índice 0 = apertura).
 * Incluye las cuentas de resultados (van a «Resultado del ejercicio»).
 */
export function balanceAnio(saldos){
  const mov = new Map();
  for (const s of saldos){
    let a = mov.get(s.cuenta); if (!a){ a = Array(13).fill(0); mov.set(s.cuenta, a); }
    a[s.tipo === "A" ? 0 : s.mes] += +s.importe || 0;
  }
  const acu = new Map();
  for (const [c, a] of mov){ const b = Array(13).fill(0); let t = 0; for (let i = 0; i <= 12; i++){ t += a[i]; b[i] = t; } acu.set(c, b); }
  return { mov, acu };
}

// ---------------------------------------------------------------------------------------------
// Cuentas sin estructura en «TABLA ESTRUCTURAS»: balance sin NIVEL 1, o gastos/ingresos sin G1 analítica.
// Para cada una se proponen las cuentas clasificadas más parecidas (mismo prefijo y nombre parecido).
// ---------------------------------------------------------------------------------------------
const palabras = s => new Set(String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(w => w.length > 2));
export const sinEstructura = c => !c.como && (/^[67]/.test(c.cuenta) ? !c.g1 : !c.n1);
export function sinClasificar(cuentas, apuntes){
  const imp = new Map(); for (const a of apuntes) imp.set(a.cuenta, (imp.get(a.cuenta) || 0) + a.importe);
  const ok = cuentas.filter(c => !sinEstructura(c));
  return cuentas.filter(sinEstructura).map(c => {
    const pw = palabras(c.nombre);
    const cand = ok.map(o => {
      let pre = 0; while (pre < Math.min(o.cuenta.length, c.cuenta.length) && o.cuenta[pre] === c.cuenta[pre]) pre++;
      let comun = 0; for (const w of palabras(o.nombre)) if (pw.has(w)) comun++;
      return { cuenta:o.cuenta, nombre:o.nombre, pts: comun * 4 + Math.min(pre, 4) * 3 + (pre >= 9 ? 0 : 0) };
    }).filter(o => o.pts > 0).sort((a, b) => b.pts - a.pts || a.cuenta.localeCompare(b.cuenta)).slice(0, 6);
    return { cuenta:c.cuenta, nombre:c.nombre, importe:Math.round((imp.get(c.cuenta) || 0) * 100) / 100, propuestas:cand.map(({ cuenta, nombre }) => ({ cuenta, nombre })) };
  });
}
