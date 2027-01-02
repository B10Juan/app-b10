// APP B10 · Fecha de los datos de cada pantalla y avisos de las cargas automáticas (v0.96.0)
// Los ficheros solo se suben en un sitio: Administración › Actualización de datos (js/subidas.js). En cada módulo queda
// datosA(id): «Datos a 31/12/2026 · Actualizar ›», que lleva a ese panel (solo texto para quien no puede subir ese fichero).
import { sb, render, nivel, isAdmin, soloSusClientes } from "./app.js";
import { el } from "./util.js";
import { CARGAS } from "./cargas.js";

const p2 = n => String(n).padStart(2, "0");
const fec = d => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;

// Quién puede subir cada fichero: la misma regla que aplica la base de datos. Quien solo ve sus clientes no sube ficheros.
export const puedeSubir = c => c.permiso === "admin" ? isAdmin() : !!c.permiso && nivel(c.permiso) === "editar" && !soloSusClientes();
export const puedeVerPanel = () => isAdmin() || CARGAS.some(puedeSubir);

// Carga que tiene que salir abierta al llegar al panel desde un módulo
export const FOCO = { id:null };

// Última carga de cada tipo (una sola consulta, se vuelve a leer a los 10 minutos o tras una subida)
const U = { m:null, t:0, leyendo:false };
export function olvidarDatosA(){ U.m = null; U.t = 0; }
async function leer(){
  if (U.leyendo) return; U.leyendo = true;
  let m = U.m || new Map();
  try {
    const r = await sb.schema("core").from("cargas").select("tipo,fecha_datos,cargado_en").eq("estado","ok").order("cargado_en", { ascending:false }).limit(1000);
    if (r.error) throw r.error;
    m = new Map();
    for (const x of r.data || []){ const o = m.get(x.tipo) || { datos:"", cargado:"" }, d = x.fecha_datos || x.cargado_en || "";
      if (d > o.datos) o.datos = d; if ((x.cargado_en || "") > o.cargado) o.cargado = x.cargado_en; m.set(x.tipo, o); }
  } catch(e){ console.warn("No se han podido leer las últimas cargas", e); }
  U.m = m; U.t = Date.now(); U.leyendo = false; render();
}
const ultimas = () => { if (!U.m || Date.now() - U.t > 600000) leer(); return U.m; };

export function datosA(id){
  const c = CARGAS.find(x => x.id === id), sube = puedeSubir(c), m = c.fuente.t === "cargas" && c.control === "dias" ? ultimas() : null, u = m && m.get(c.fuente.tipo);
  const fecha = u && u.datos ? `Datos a ${fec(new Date(u.datos))}` : "";
  if (!sube) return el("span","dato-a", fecha);
  const a = el("a","btn small dato-a", fecha ? `${fecha} · Actualizar ›` : "Actualizar datos ›"); a.href = "#actualizacion";
  a.title = `${c.auto ? "Se carga sola (" + c.auto.txt + "). " : ""}Para subirlo a mano: Administración › Actualización de datos`;
  a.addEventListener("click", () => { FOCO.id = id; });
  return a;
}

// ---------- Cargas automáticas ----------
// Última vez que la tarea tendría que haber terminado (se da hora y media de margen desde su hora de inicio)
export function ultimaPrevista(auto, ahora = new Date()){
  const [h, mi] = auto.hora.split(":").map(Number);
  for (let i = 0; i < 9; i++){
    const d = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - i, h, mi);
    if (auto.dias.includes(d.getDay()) && d.getTime() + 90 * 60000 <= ahora.getTime()) return d;
  }
  return null;
}
// Fecha prevista que ha fallado, o null si los datos entraron a tiempo. cargado: fecha de la última carga (a mano también vale)
export function falloAuto(c, cargado, ahora){
  if (!c.auto) return null;
  const p = ultimaPrevista(c.auto, ahora); return p && (!cargado || new Date(cargado) < p) ? p : null;
}
// Para Inicio (administradores): nombres de las cargas automáticas que no han entrado
export function cargasFallidas(){
  if (!isAdmin()) return [];
  const m = ultimas(); if (!m || !m.size) return [];
  return CARGAS.filter(c => c.auto && c.fuente.t === "cargas" && falloAuto(c, (m.get(c.fuente.tipo) || {}).cargado)).map(c => c.corto || c.datos);
}
