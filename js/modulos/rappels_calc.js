// APP B10 · Comercial › Rappels: cálculo (sin pantalla, para poder probarlo aparte)
// Del Excel de facturación solo se toma la facturación (LINEAMOUNTsinDPP); el rappel lo marcan las condiciones de la ficha.
// Una línea de factura:
//   · computa si no le afecta ninguna regla «no computa» (entra en el volumen);
//   · devenga si computa y no le afecta ninguna regla «no devenga»;
//   · es de marca propia si su cliente está marcado como marca propia en la ficha.
// Rappel del grupo: escalado por volumen; el % del escalón alcanzado se aplica a todo lo que devenga.
//   El escalón se elige con el volumen previsto del año (provisión) o, sin previsión, con lo facturado en el año.
// Condiciones generales de asociados: escalado que se aplica a cada línea del informe que llegue por su volumen.
// Condiciones particulares: % adicional de un cliente sobre la facturación de unos productos (o de todos).

export const CAMPOS = { producto:"Producto", articulo_nombre:"Nombre del artículo (ITEMNAME)", familia:"Familia", uen:"Unidad de negocio (UEN)" };
export const CAMPO_EXCEL = { producto:"PRODUCTO", articulo_nombre:"ITEMNAME", familia:"FAMILIA", uen:"UEN", todos:"todos los productos" };
export const OPERADORES = { igual:"es igual a", contiene:"contiene", empieza:"empieza por" };
export const EFECTOS = { no_devenga:"Computa pero no devenga", no_computa:"No computa (se excluye)" };
export const BASES = { computa:"Facturación que computa", devenga:"Facturación que devenga", no_devenga:"Computa sin devengo", marca_propia:"Marca propia",
  rappel_grupo:"Rappel del grupo (escalón × devenga)", rappel_linea:"Rappel del asociado (condiciones generales)", particular:"Descuentos particulares",
  total_rappel:"Total rappel y descuentos" };
export const ID_CAMPOS = { shopgroup:"SHOPGROUPID (grupo de clientes)", cliente_cod:"Código de cliente (ORDERACCOUNT)" };

const nrm = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export function cumple(regla, fila){
  if (regla.campo === "todos") return true;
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

// Escalado: [{desde, pct}]. Devuelve el escalón alcanzado con ese volumen y el siguiente.
// Un escalón sin «desde» está pendiente de definir y no se aplica.
export function escalon(esc, volumen){
  const E = (Array.isArray(esc) ? esc : []).filter(e => e && e.pct != null && e.pct !== "" && e.desde != null && e.desde !== "")
    .map(e => ({ desde:+e.desde, pct:+e.pct })).sort((a, b) => a.desde - b.desde);
  let act = null; for (const e of E) if ((volumen || 0) >= e.desde) act = e;
  const sig = E.find(e => e.desde > (volumen || 0)) || null;
  return { pct: act ? act.pct : 0, desde: act ? act.desde : null, sig, falta: sig ? sig.desde - (volumen || 0) : 0, definido: E.length > 0,
    pendiente: (Array.isArray(esc) ? esc : []).some(e => e && e.pct != null && e.pct !== "" && (e.desde == null || e.desde === "")) };
}

const sumaB = (a, b) => { for (const k in b) a[k] = (a[k] || 0) + b[k]; };
const vacio = () => ({ computa:0, devenga:0, no_devenga:0, marca_propia:0, particular:0 });

// ficha: { reglas, lineas:[{id,nombre,orden,volumen_previsto}], clientes:[{linea_id,cliente_cod,marca_propia}], particulares, escalado_grupo, escalado_asoc, volumen_previsto }
// filas: líneas de factura del grupo en el periodo
// opts.acumGrupo / opts.acumL (Map línea → computa): facturación del año hasta el mes, para elegir escalón sin previsión
export function calcular(ficha, filas, opts = {}){
  const reglas = (ficha.reglas || []).slice().sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const porCod = new Map((ficha.clientes || []).map(c => [c.cliente_cod, c]));
  const part = new Map(); for (const p of (ficha.particulares || [])){ if (p.pct == null || p.pct === "") continue; const l = part.get(p.cliente_cod) || []; l.push(p); part.set(p.cliente_cod, l); }
  const nodo = (id, nombre, orden) => ({ id, nombre, orden, b:vacio(), n:0, hijos:new Map() });
  const lineas = new Map((ficha.lineas || []).map(l => [l.id, nodo(l.id, l.nombre, l.orden)]));
  // Los clientes del grupo que no están en ninguna línea de la ficha entran solos, con una línea propia (automática)
  const autos = new Map();
  const auto = f => { const k = "auto:" + (f.cliente_cod || "?"); let A = autos.get(k);
    if (!A){ A = nodo(k, f.cliente || f.cliente_cod || "?", 1e6); A.auto = true; A.cod = f.cliente_cod; autos.set(k, A); } return A; };
  const total = vacio(), excluidas = [], porRegla = new Map(), porPart = new Map();
  let n = 0;
  for (const f of filas){
    const c = clasificar(f, reglas);
    if (c.regla){ const x = porRegla.get(c.regla) || { n:0, importe:0 }; x.n++; x.importe += +f.importe || 0; porRegla.set(c.regla, x); }
    if (!c.computa){ excluidas.push({ ...f, regla:c.regla }); continue; }
    const cl = porCod.get(f.cliente_cod), mp = !!(cl && cl.marca_propia), i = +f.importe || 0;
    const b = { computa:i, devenga: c.devenga ? i : 0, no_devenga: c.devenga ? 0 : i, marca_propia: mp ? i : 0, particular:0 };
    // condiciones particulares del cliente: sobre la facturación de esos productos (devenguen o no)
    const ps = []; for (const p of (part.get(f.cliente_cod) || [])) if (cumple(p, f)){ const d = i * p.pct / 100; b.particular += d; ps.push(p);
      const x = porPart.get(p) || { n:0, base:0, importe:0 }; x.n++; x.base += i; x.importe += d; porPart.set(p, x); }
    const L = cl ? lineas.get(cl.linea_id) || auto(f) : auto(f);
    const kc = f.cliente_cod || "?";
    let C = L.hijos.get(kc); if (!C){ C = nodo(kc, f.cliente || kc, 0); C.cod = f.cliente_cod; C.nif = f.nif || null; C.marca_propia = mp; L.hijos.set(kc, C); }
    if (!C.nif && f.nif) C.nif = f.nif;
    const kp = f.producto || "(sin producto)";
    let P = C.hijos.get(kp); if (!P){ P = nodo(kp, kp, 0); P.devenga = c.devenga; P.regla = c.regla; P.filas = []; C.hijos.set(kp, P); }
    P.filas.push({ ...f, devenga:c.devenga, regla:c.regla, b, particulares:ps });
    for (const x of [L, C, P]){ sumaB(x.b, b); x.n++; }
    sumaB(total, b); n++;
  }
  // Rappel del grupo: escalón según el volumen previsto (provisión) o, sin previsión, lo facturado en el año
  const prev = ficha.volumen_previsto == null || ficha.volumen_previsto === "" ? null : +ficha.volumen_previsto;
  const real = opts.acumGrupo != null ? opts.acumGrupo : total.computa;
  const eg = escalon(ficha.escalado_grupo, prev != null ? prev : real);
  const grupo = { ...eg, base: prev != null ? "previsto" : "real", volumen: prev != null ? prev : real, real, previsto: prev, real_esc: escalon(ficha.escalado_grupo, real) };
  total.rappel_grupo = total.devenga * grupo.pct / 100;
  // Condiciones generales de asociados: cada línea del informe, por su volumen (previsto o real del año)
  const defL = new Map((ficha.lineas || []).map(l => [l.id, l]));
  const hayAsoc = Array.isArray(ficha.escalado_asoc) && ficha.escalado_asoc.length > 0;
  total.rappel_linea = 0;
  for (const L of [...lineas.values(), ...autos.values()]){
    L.b.rappel_linea = 0; if (!hayAsoc) continue;
    const d = defL.get(L.id) || {}, pv = d.volumen_previsto == null || d.volumen_previsto === "" ? null : +d.volumen_previsto;
    const realL = opts.acumL && opts.acumL.has(L.id) ? opts.acumL.get(L.id) : L.b.computa;
    const e = escalon(ficha.escalado_asoc, pv != null ? pv : realL);
    L.rap = { ...e, base: pv != null ? "previsto" : "real", volumen: pv != null ? pv : realL };
    L.b.rappel_linea = L.b.devenga * e.pct / 100;
    total.rappel_linea += L.b.rappel_linea;
    // el mismo % llega a sus clientes, productos y líneas de factura (para el detalle y la exportación)
    if (e.pct) for (const C of L.hijos.values()){ C.b.rappel_linea = C.b.devenga * e.pct / 100;
      for (const P of C.hijos.values()){ P.b.rappel_linea = P.b.devenga * e.pct / 100; for (const r of P.filas) r.b.rappel_linea = r.b.devenga * e.pct / 100; } }
  }
  const res = [...lineas.values()].sort((a, b) => a.orden - b.orden);
  const au = [...autos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  res.push(...au);
  return { lineas:res, autos:au, total, n, excluidas, porRegla, porPart, grupo, hayAsoc };
}

// Importe de una columna del informe para un nodo (línea, cliente, producto o factura). res = resultado de calcular
export function valorColumna(b, col, res){
  const pg = res && res.grupo ? res.grupo.pct : 0;
  if (col.base === "rappel_grupo") return (b.devenga || 0) * pg / 100;
  if (col.base === "total_rappel") return (b.devenga || 0) * pg / 100 + (b.rappel_linea || 0) + (b.particular || 0);
  return b[col.base] || 0;
}
