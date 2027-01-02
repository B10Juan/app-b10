// APP B10 · Subida de ficheros desde un único sitio: Administración › Actualización de datos (v0.96.0)
// Se sueltan uno o varios Excel, la app reconoce cuál es cada uno (por el nombre y, si no, por sus hojas) y lo sube con la
// misma función de siempre de su módulo, que comprueba el fichero, pide confirmación y guarda.
// AL AÑADIR UNA CARGA NUEVA: su ficha en js/cargas.js y aquí su entrada. fn(fichero, msg, inp): el texto final que deja en
// msg empieza por «Hecho» o «Cargadas» si ha ido bien; vacío o «Carga cancelada» si el usuario no ha seguido.
import { render } from "./app.js";
import { el, toast } from "./util.js";
import { CARGAS } from "./cargas.js";
import { conEspera } from "./espera.js";
import { puedeSubir, olvidarDatosA } from "./datos_a.js";
import { subirFacturasCompra } from "./modulos/compras.js";
import { subirStock } from "./modulos/planificador.js";
import { cargarFichero as subirProveedores } from "./modulos/tesoreria.js";
import { cargarFichero as subirCobros } from "./modulos/tesoreria_clientes.js";
import { subirCierre, subirCierreProvisional } from "./modulos/cierres.js";
import { cargarFichero as subirMargenes } from "./modulos/margenes.js";
import { cargarFichero as subirInventario } from "./modulos/inventario.js";
import { subirNominas } from "./modulos/rrhh.js";
import { cargarFichero as subirDemanda } from "./modulos/demanda.js";
import { cargarFichero as subirFacturasVenta } from "./modulos/rappels.js";
import { cargarFichero as subirIncidencias } from "./modulos/incidencias.js";
import { cargarFichero as subirClientes } from "./modulos/crm_clientes.js";

// carga: id en js/cargas.js (de ahí salen el permiso y el nombre del fichero); hojas: las que lo identifican si el nombre no lo dice
const TIPOS = [
  { id:"facturas_compra", txt:"Facturas de compra", fn:subirFacturasCompra },
  { id:"stock", txt:"Stock de AX", hojas:["inventsum"], fn:subirStock },
  { id:"tesoreria_proveedores", txt:"Pagos a proveedores", hojas:["vendtransopen"], fn:subirProveedores },
  { id:"tesoreria_clientes", txt:"Cobros de clientes", hojas:["custtransopen"], fn:subirCobros },
  { id:"cierres", txt:"Cierre contable (sustituye al vigente)", hojas:["combinar1"], fn:subirCierre },
  { id:"cierre_prov", carga:"cierres", txt:"Cierre provisional (no toca el vigente)", patron:null, fn:subirCierreProvisional },
  { id:"margenes", txt:"Márgenes por producto", hojas:["ventas_coste"], fn:subirMargenes },
  { id:"inventario", txt:"Inventario valorado", patron:/inventario_(valorado_carga|movimientos)/i, hojas:["cierres","movimientos"], fn:subirInventario },
  { id:"rrhh_nomina", txt:"Nómina (imputación de costes)", juntos:true, fn:subirNominas },
  { id:"pedidos_venta", txt:"Demanda: pedidos, cartera y agentes", hojas:["ac.pedidos"], fn:subirDemanda },
  { id:"facturas_venta", txt:"Facturas de venta", hojas:["ac.facturas"], fn:subirFacturasVenta },
  { id:"incidencias", txt:"Incidencias SAT", hojas:["incidencias"], fn:subirIncidencias },
  { id:"clientes_ax", txt:"Maestro de clientes de AX", patron:/revision_?ficha_?de_?clientes/i, fn:subirClientes },
].map(t => { const c = CARGAS.find(x => x.id === (t.carga || t.id)); return { ...t, c, patron:t.patron === undefined ? c.patron : t.patron }; });
const tipo = id => TIPOS.find(t => t.id === id);
const permitidos = () => TIPOS.filter(t => puedeSubir(t.c));
// Tipo con el que se sube una carga del catálogo (pedidos, cartera y agentes van en el mismo fichero); null si no se sube desde la app
export const tipoDeCarga = id => tipo(["cartera","clientes_agente"].includes(id) ? "pedidos_venta" : id) || null;

const Q = { lista:[], subiendo:false, n:0 };
const limpio = s => String(s || "").normalize("NFC");

async function reconocer(f){
  const n = limpio(f.name), por = TIPOS.find(t => t.patron && t.patron.test(n)); if (por) return por.id;
  try {   // por las hojas, solo si no hay duda
    const H = XLSX.read(await f.arrayBuffer(), { type:"array", bookSheets:true }).SheetNames.map(x => x.trim().toLowerCase());
    const c = TIPOS.filter(t => (t.hojas || []).some(h => H.includes(h))); return c.length === 1 ? c[0].id : "";
  } catch(e){ console.warn("No se han podido leer las hojas", e); return ""; }
}
export async function anadir(files, forzado){
  if (Q.subiendo) return;
  const F = [...files].filter(f => !f.name.startsWith("~$")), ok = F.filter(f => /\.(xlsx|xlsm|xlsb|xls)$/i.test(f.name));
  if (ok.length < F.length) toast("Solo se pueden subir ficheros de Excel");
  for (const f of ok){
    const id = forzado || await conReconocer(f), sin = id && !permitidos().some(t => t.id === id);
    const it = { k:++Q.n, f, id:sin ? "" : id, estado:sin ? "per" : "", msg:el("span","sub-msg") }; if (sin) it.msg.textContent = `No tienes permiso para subir «${tipo(id).txt}».`;
    Q.lista = Q.lista.filter(x => !(x.f.name === f.name && x.estado !== "ok")); Q.lista.push(it);
  }
  render();
}
const conReconocer = f => TIPOS.some(t => t.patron && t.patron.test(limpio(f.name))) ? reconocer(f) : conEspera(() => reconocer(f));

const resultado = t => /^(Hecho|Cargadas)/.test(t) ? "ok" : !t || /^Carga cancelada/.test(t) ? "can" : "mal";
async function subir(alTerminar){
  const L = Q.lista.filter(x => x.id && !x.estado); if (!L.length || Q.subiendo) return;
  Q.subiendo = true; render();
  const hechos = new Set();
  for (const it of L){
    if (hechos.has(it.k)) continue;
    const t = tipo(it.id), grupo = t.juntos ? L.filter(x => x.id === it.id) : [it], inp = { disabled:false, value:"" };
    grupo.forEach(x => hechos.add(x.k)); it.msg.textContent = "";
    try { await conEspera(() => t.fn(t.juntos ? grupo.map(x => x.f) : it.f, it.msg, inp)); }
    catch(e){ console.error(e); it.msg.textContent = "No se ha podido cargar: " + (e.message || "error"); }
    const r = resultado(it.msg.textContent); if (r === "can" && !it.msg.textContent) it.msg.textContent = "No se ha subido: lo has cancelado.";
    for (const x of grupo){ x.estado = r; if (x !== it) x.msg.textContent = it.msg.textContent; }
    render();
  }
  Q.subiendo = false; olvidarDatosA(); alTerminar();
}

// Elegir un fichero para una carga concreta (botón «Subir» de la tabla)
export function elegir(id){
  const i = el("input"); i.type = "file"; i.accept = ".xlsx,.xlsm,.xlsb,.xls"; i.multiple = !!tipo(id).juntos;
  i.addEventListener("change", () => { if (i.files.length) anadir(i.files, id === "cierres" ? null : id).then(() => { const z = document.querySelector(".sub-zona"); if (z) z.scrollIntoView({ block:"center" }); }); });
  i.click();
}

const ESTADO = { per:["Sin permiso","neutral"], ok:["Cargado","ok"], can:["Cancelado","neutral"], mal:["No se ha cargado","bad"] };
export function zonaSubida(box, alTerminar){
  const z = el("div","card sub-zona"), P = permitidos();
  const cab = el("div","sub-cab"), t = el("div"); t.append(el("b",null,"Suelta aquí los Excel"), el("small",null,"Uno o varios a la vez. La app reconoce cuál es cada uno; antes de sustituir datos, comprueba el fichero."));
  const i = el("input"); i.type = "file"; i.accept = ".xlsx,.xlsm,.xlsb,.xls"; i.multiple = true; i.hidden = true; i.addEventListener("change", () => { if (i.files.length) anadir(i.files); });
  const b = el("button","btn" + (Q.lista.some(x => x.id && !x.estado) ? "" : " primary"),"Elegir ficheros"); b.type = "button"; b.disabled = Q.subiendo; b.addEventListener("click", () => i.click());
  cab.append(t, b, i); z.append(cab);
  z.addEventListener("dragover", e => { e.preventDefault(); z.classList.add("encima"); });
  z.addEventListener("dragleave", e => { if (!z.contains(e.relatedTarget)) z.classList.remove("encima"); });
  z.addEventListener("drop", e => { e.preventDefault(); z.classList.remove("encima"); if (e.dataTransfer.files.length) anadir(e.dataTransfer.files); });
  if (Q.lista.length){
    const ul = el("ul","sub-lista");
    for (const it of Q.lista){
      const li = el("li"), s = el("select"); s.setAttribute("aria-label","Qué es " + it.f.name); s.append(new Option("Elige qué fichero es…","")); for (const x of P) s.append(new Option(x.txt, x.id)); s.value = it.id || "";
      s.disabled = Q.subiendo || it.estado === "ok"; if (it.estado === "per") s.hidden = true; else if (!it.id) s.classList.add("falta");
      s.addEventListener("change", () => { it.id = s.value; it.estado = ""; it.msg.textContent = ""; render(); });
      li.append(el("span","sub-nom", it.f.name), s);
      if (it.estado) li.append(el("span","tag " + ESTADO[it.estado][1], ESTADO[it.estado][0]));
      if (!Q.subiendo && it.estado !== "ok"){ if (it.estado && it.estado !== "per"){ const r = el("button","btn small","Reintentar"); r.type = "button"; r.addEventListener("click", () => { it.estado = ""; it.msg.textContent = ""; render(); }); li.append(r); }
        const q = el("button","btn small","Quitar"); q.type = "button"; q.setAttribute("aria-label","Quitar " + it.f.name); q.addEventListener("click", () => { Q.lista = Q.lista.filter(x => x !== it); render(); }); li.append(q); }
      li.append(it.msg); ul.append(li);
    }
    z.append(ul);
    const pie = el("div","sub-pie"), n = Q.lista.filter(x => x.id && !x.estado).length, sinT = Q.lista.filter(x => !x.id && !x.estado).length;
    if (n){ const g = el("button","btn primary", Q.subiendo ? "Subiendo…" : n === 1 ? "Subir el fichero" : `Subir ${n} ficheros`); g.type = "button"; g.disabled = Q.subiendo; g.addEventListener("click", () => subir(alTerminar)); pie.append(g); }
    if (sinT) pie.append(el("span","sub-aviso", sinT === 1 ? "Hay un fichero sin reconocer: elige qué es." : `Hay ${sinT} ficheros sin reconocer: elige qué son.`));
    if (!n && !Q.subiendo){ const v = el("button","btn small","Vaciar la lista"); v.type = "button"; v.addEventListener("click", () => { Q.lista = []; render(); }); pie.append(v); }
    z.append(pie);
  }
  box.append(z);
}
