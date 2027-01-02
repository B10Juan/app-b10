// APP B10 · Aviso de «cargando» en el centro de la pantalla mientras se lee y se guarda un fichero (v0.95.1)
// conEspera(fn): lo muestra, ejecuta fn y lo quita siempre al acabar, también si falla o se cancela.
// pasoEspera(texto): cambia la línea de detalle («Subiendo líneas: 5.000 de 45.682…»). Fuera de una carga no hace nada.
// sinEspera(fn): lo esconde mientras el usuario contesta a una ventana, y lo vuelve a mostrar.
// El círculo gira con transform: así no se para aunque la lectura del Excel tenga ocupada la página.
import { el } from "./util.js";

let caja = null, paso = null, activas = 0;
function crear(){
  caja = el("div","espera"); caja.id = "espera"; caja.setAttribute("role","status"); caja.setAttribute("aria-live","polite");
  if ("popover" in caja) caja.popover = "manual";   // capa superior: se ve también encima de las ventanas abiertas
  const c = el("div","espera-caja"), g = el("div","espera-giro"); g.setAttribute("aria-hidden","true"); paso = el("p","espera-paso");
  c.append(g, el("p","espera-tit","Cargando datos…"), paso, el("p","espera-nota","No cierres esta ventana. Puede tardar un poco.")); caja.append(c); document.body.append(caja);
}
function ver(si){
  if (!caja) crear();
  caja.classList.toggle("on", si);
  if (caja.showPopover && caja.matches(":popover-open") !== si) si ? caja.showPopover() : caja.hidePopover();
}
// deja que el navegador pinte antes de empezar el trabajo pesado (en una pestaña oculta no hay fotogramas: sigue a los 150 ms)
const pintar = () => new Promise(r => { const t = setTimeout(r, 150); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 30); })); });

export async function conEspera(fn){
  activas++; if (!caja) crear(); if (activas === 1) paso.textContent = "Leyendo el fichero…";
  ver(true); await pintar();
  try { return await fn(); } finally { if (--activas <= 0){ activas = 0; ver(false); } }
}
export function pasoEspera(t){ if (activas && t) paso.textContent = t; }
export async function sinEspera(fn){
  ver(false);
  try { return await fn(); } finally { if (activas){ ver(true); await pintar(); } }
}
