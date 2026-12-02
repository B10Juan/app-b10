// APP B10 · Comercial › Rappels: cálculo (sin pantalla, para poder probarlo aparte)
// Una línea de factura:
//   · computa si no le afecta ninguna regla «no computa» (entra en la cifra del rappel);
//   · devenga si computa y no le afecta ninguna regla «no devenga»;
//   · es de marca propia si su cliente está marcado como marca propia en la ficha.
// Bases de columna: computa · devenga · no_devenga (computa sin devengo) · marca_propia.

export const CAMPOS = { producto:"Producto", articulo_nombre:"Nombre del artículo (ITEMNAME)", familia:"Familia" };
export const CAMPO_EXCEL = { producto:"PRODUCTO", articulo_nombre:"ITEMNAME", familia:"FAMILIA" };
export const OPERADORES = { igual:"es igual a", contiene:"contiene", empieza:"empieza por" };
export const EFECTOS = { no_devenga:"Computa pero no devenga", no_computa:"No computa (se excluye)" };
export const BASES = { computa:"Facturación que computa", devenga:"Facturación que devenga", no_devenga:"Computa sin devengo", marca_propia:"Marca propia",
  rappel_grupo:"Rappel del grupo (devenga × % de la ficha)", rappel_linea:"Rappel del asociado (devenga × % de la línea, si llega al mínimo)" };
export const ID_CAMPOS = { shopgroup:"SHOPGROUPID (grupo de clientes)", cliente_cod:"Código de cliente (ORDERACCOUNT)" };

const nrm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export function cumple(regla, fila){
  const v = nrm(fila[regla.campo]), x = nrm(regla.valor);
  if (!x) return false;
  if (regla.operador === "igual") return v === x;
  if (regla.operador === "contiene") return v.includes(x);
  if (regla.operador === "empieza") return v.startsWith(x);
  return false;
}

// Clasifica una línea según las reglas de la ficha
export function clasificar(fila, reglas){
  const nc = reglas.find(r => r.efecto === "no_computa" && cumple(r, fila));
  if (nc) return { computa:false, devenga:false, regla:nc };
  const nd = reglas.find(r => r.efecto === "no_devenga" && cumple(r, fila));
  return { computa:true, devenga:!nd, regla:nd || null };
}

export const bases = (fila, c, mp) => {
  const i = +fila.importe || 0;
  return { computa: c.computa ? i : 0, devenga: c.devenga ? i : 0, no_devenga: c.computa && !c.devenga ? i : 0, marca_propia: c.computa && mp ? i : 0 };
};
const sumaB = (a, b) => { for (const k in b) a[k] = (a[k] || 0) + b[k]; };
const vacio = () => ({ computa:0, devenga:0, no_devenga:0, marca_propia:0 });

// ficha: { reglas, lineas:[{id,nombre,orden}], clientes:[{linea_id,cliente_cod,cliente_nombre,marca_propia}] }
// filas: líneas de factura del grupo en el periodo
// opts.acum: Map(id de línea → facturación que computa en el año hasta el mes): con ella se mira si cada asociado llega
// a su mínimo (el rappel de asociado es anual); sin ella se usa lo que computa en el propio periodo.
export function calcular(ficha, filas, opts = {}){
  const reglas = (ficha.reglas || []).slice().sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const porCod = new Map((ficha.clientes || []).map(c => [c.cliente_cod, c]));
  const nodo = (id, nombre, orden) => ({ id, nombre, orden, b:vacio(), n:0, hijos:new Map() });
  const lineas = new Map((ficha.lineas || []).map(l => [l.id, nodo(l.id, l.nombre, l.orden)]));
  const sinAsignar = nodo(null, "Clientes sin asignar a ninguna línea", 1e9);
  const total = vacio(), excluidas = [], difAx = [], porRegla = new Map();
  let n = 0;
  for (const f of filas){
    const c = clasificar(f, reglas);
    if (c.regla){ const x = porRegla.get(c.regla) || { n:0, importe:0 }; x.n++; x.importe += +f.importe || 0; porRegla.set(c.regla, x); }
    if (!c.computa){ excluidas.push({ ...f, regla:c.regla }); continue; }
    // AX lleva su propio % de rappel por línea: si dice lo contrario que la ficha, se avisa
    if (f.pct_rappel_ax != null && (+f.pct_rappel_ax > 0) !== c.devenga) difAx.push({ ...f, devenga:c.devenga, regla:c.regla });
    const cl = porCod.get(f.cliente_cod), mp = !!(cl && cl.marca_propia);
    const b = bases(f, c, mp);
    const L = cl ? lineas.get(cl.linea_id) || sinAsignar : sinAsignar;
    const kc = f.cliente_cod || "?";
    let C = L.hijos.get(kc); if (!C){ C = nodo(kc, f.cliente || kc, 0); C.cod = f.cliente_cod; C.marca_propia = mp; L.hijos.set(kc, C); }
    const kp = f.producto || "(sin producto)";
    let P = C.hijos.get(kp); if (!P){ P = nodo(kp, kp, 0); P.devenga = c.devenga; P.regla = c.regla; P.filas = []; C.hijos.set(kp, P); }
    P.filas.push({ ...f, devenga:c.devenga, b });
    for (const x of [L, C, P]){ sumaB(x.b, b); x.n++; }
    sumaB(total, b); n++;
  }
  // Rappel de cada asociado (línea): % de la línea sobre lo que devenga, si su facturación (computa) llega al mínimo
  const defL = new Map((ficha.lineas || []).map(l => [l.id, l]));
  total.rappel_linea = 0;
  for (const L of lineas.values()){
    const d = defL.get(L.id); L.b.rappel_linea = 0;
    if (!d || d.rappel_pct == null || d.rappel_pct === "") continue;
    const base = opts.acum && opts.acum.has(L.id) ? opts.acum.get(L.id) : L.b.computa;
    const umbral = d.rappel_umbral == null || d.rappel_umbral === "" ? null : +d.rappel_umbral;
    L.rap = { pct:+d.rappel_pct, umbral, base, llega: umbral == null || base >= umbral, falta: umbral == null ? 0 : Math.max(0, umbral - base) };
    if (L.rap.llega) L.b.rappel_linea = L.b.devenga * L.rap.pct / 100;
    total.rappel_linea += L.b.rappel_linea;
  }
  const res = [...lineas.values()].sort((a, b) => a.orden - b.orden);
  if (sinAsignar.n) res.push(sinAsignar);
  return { lineas:res, sinAsignar, total, n, excluidas, difAx, porRegla };
}

export function valorColumna(b, col, ficha){
  if (col.base === "rappel_grupo") return ficha && ficha.pct_rappel != null ? (b.devenga || 0) * ficha.pct_rappel / 100 : 0;
  return b[col.base] || 0;
}
