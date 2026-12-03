// APP B10 · Explicación de la app
// 1) Pestaña con el lápiz a la derecha de cada módulo: abre el panel «Qué hace este módulo» con descarga en PDF y Word.
// 2) Administración › Explicación de la app: todas las fichas y exportación completa a Word y PDF.
// Los textos están en js/ayuda.js.
import { render, cabecera, menuRutas } from "../app.js";
import { el, toast } from "../util.js";
import { APP_VERSION } from "../config.js";
import { icono } from "../marca.js";
import { AREAS, AYUDA_FECHA, ayudaDeRuta } from "../ayuda.js";
import { cargarDocx, cargarPdf, docxAyuda, pdfAyuda } from "./ayuda_export.js";

const nombreFichero = t => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_");

async function descargar(tipo, areas, opts, base, boton){
  const txt = boton && boton.textContent; if (boton){ boton.disabled = true; boton.textContent = "Preparando…"; }
  try {
    if (tipo === "word"){
      const D = await cargarDocx(); const blob = await D.Packer.toBlob(docxAyuda(D, areas, opts));
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = base + ".docx"; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } else {
      const jsPDF = await cargarPdf(); pdfAyuda(jsPDF, areas, opts).save(base + ".pdf");
    }
    toast("Archivo descargado");
  } catch (e){ toast(e.message || "No se ha podido generar el archivo"); }
  finally { if (boton){ boton.disabled = false; boton.textContent = txt; } }
}

// ---------- Pestaña y panel de cada módulo ----------
let fichaActual = null;
function cerrarPanel(){ const p = document.getElementById("ayudaPanel"), v = document.getElementById("ayudaVelo"); if (p) p.remove(); if (v) v.remove(); const t = document.getElementById("ayudaTab"); if (t){ t.setAttribute("aria-expanded","false"); t.focus(); } }
function abrirPanel(){
  if (!fichaActual) return; cerrarPanel();
  const { area, modulo:m } = fichaActual;
  const velo = el("div","ayuda-velo"); velo.id = "ayudaVelo"; velo.addEventListener("click", cerrarPanel);
  const p = el("aside","ayuda-panel"); p.id = "ayudaPanel"; p.setAttribute("role","dialog"); p.setAttribute("aria-label","Qué hace " + m.titulo);
  const cab = el("div","ayuda-cab");
  const tt = el("div"); tt.append(el("span","ayuda-miga", [area.titulo, m.seccion].filter(Boolean).join(" › ")), el("h2",null,m.titulo));
  const x = el("button","ayuda-x","×"); x.type = "button"; x.setAttribute("aria-label","Cerrar"); x.addEventListener("click", cerrarPanel);
  cab.append(tt, x); p.append(cab);
  const cu = el("div","ayuda-cuerpo");
  cu.append(el("p","ayuda-etq","Qué hace este módulo"));
  if (m.resumen) cu.append(el("p","ayuda-resumen", m.resumen));
  if ((m.apartados || []).length){
    const dl = el("dl","ayuda-lista");
    for (const a of m.apartados){ dl.append(el("dt",null,a.t), el("dd",null,a.d)); }
    cu.append(dl);
  }
  if (m.origen){ const o = el("div","ayuda-origen"); o.append(el("span",null,"Origen de los datos"), el("p",null,m.origen)); cu.append(o); }
  p.append(cu);
  const pie = el("div","ayuda-pie"); pie.append(el("span",null,"Descargar:"));
  const opts = { titulo:m.titulo, ruta:[area.titulo, m.seccion].filter(Boolean).join(" › "), fecha:AYUDA_FECHA, version:APP_VERSION, portada:false }, base = "APP_B10_" + nombreFichero(m.titulo);
  const bp = el("button","btn small","PDF"); bp.type = "button"; bp.addEventListener("click", () => descargar("pdf", [{ ...area, modulos:[m] }], opts, base, bp));
  const bw = el("button","btn small","Word"); bw.type = "button"; bw.addEventListener("click", () => descargar("word", [{ ...area, modulos:[m] }], opts, base, bw));
  pie.append(bp, bw); p.append(pie);
  document.body.append(velo, p);
  const t = document.getElementById("ayudaTab"); if (t) t.setAttribute("aria-expanded","true");
  x.focus();
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && document.getElementById("ayudaPanel")) cerrarPanel(); });

// Se llama después de pintar cada pantalla con la ruta del módulo que se ve (o null)
export function syncAyuda(r){
  const f = r ? ayudaDeRuta(r) : null;
  let t = document.getElementById("ayudaTab");
  if (!f){ fichaActual = null; if (t) t.remove(); cerrarPanel(); return; }
  const cambia = !fichaActual || fichaActual.modulo !== f.modulo; fichaActual = f;
  if (!t){
    t = el("button","ayuda-tab"); t.id = "ayudaTab"; t.type = "button"; t.setAttribute("aria-haspopup","dialog"); t.setAttribute("aria-expanded","false");
    t.append(icono("lapiz"), el("span",null,"Qué hace")); t.addEventListener("click", abrirPanel); document.body.append(t);
  }
  t.title = "Qué hace " + f.modulo.titulo;
  if (cambia && document.getElementById("ayudaPanel")) abrirPanel();
}

// ---------- Administración › Explicación de la app ----------
const st = { fuera:new Set(), pronto:true };
export function renderExplicacion(app){
  document.title = "Explicación de la app: APP B10";
  cabecera(app, "Explicación de la app", "Qué hace cada área, módulo y apartado de la APP B10. Se puede descargar completa en Word o en PDF.", { txt:"Administración" });
  const box = el("div","pad expl");

  // Módulos del menú que todavía no tienen ficha
  const falta = menuRutas().filter(i => i.href ? !ayudaDeRuta(i.href.replace(/^#/,"")) : !AREAS.some(a => a.modulos.some(m => m.titulo === i.txt)));
  if (falta.length){
    const av = el("div","expl-aviso"); av.append(el("strong",null,"Módulos del menú sin explicación: "), document.createTextNode(falta.map(i => [i.area, i.txt].filter(Boolean).join(" › ")).join(" · ") + ". Hay que añadir su ficha en js/ayuda.js."));
    box.append(av);
  }

  // Barra: áreas a incluir, módulos en preparación y descargas
  const barra = el("div","expl-barra");
  const chips = el("div","expl-chips"); chips.append(el("span","expl-lbl","Áreas:"));
  for (const a of AREAS){
    const c = el("button","expl-chip" + (st.fuera.has(a.id) ? "" : " on"), a.titulo); c.type = "button"; c.setAttribute("aria-pressed", String(!st.fuera.has(a.id)));
    c.addEventListener("click", () => { if (st.fuera.has(a.id)) st.fuera.delete(a.id); else st.fuera.add(a.id); render(); });
    chips.append(c);
  }
  const lb = el("label","expl-chk"); const ck = el("input"); ck.type = "checkbox"; ck.checked = st.pronto;
  ck.addEventListener("change", () => { st.pronto = ck.checked; render(); }); lb.append(ck, document.createTextNode(" Incluir lo que está en preparación"));
  const elegidas = () => AREAS.filter(a => !st.fuera.has(a.id)).map(a => ({ ...a, modulos:a.modulos.filter(m => st.pronto || !m.pronto) })).filter(a => a.modulos.length);
  const opts = () => ({ titulo:"Explicación de la app", subtitulo:"Qué hace cada área, módulo y apartado de la APP B10", fecha:AYUDA_FECHA, version:APP_VERSION, portada:true });
  const base = "APP_B10_Explicacion_de_la_app_" + AYUDA_FECHA.split("/").reverse().join("-");
  const acc = el("div","expl-acc");
  const bw = el("button","btn primary","Descargar Word"); bw.type = "button";
  bw.addEventListener("click", () => { const a = elegidas(); if (!a.length) return toast("Elige al menos un área"); descargar("word", a, opts(), base, bw); });
  const bp = el("button","btn","Descargar PDF"); bp.type = "button";
  bp.addEventListener("click", () => { const a = elegidas(); if (!a.length) return toast("Elige al menos un área"); descargar("pdf", a, opts(), base, bp); });
  acc.append(bw, bp);
  barra.append(chips, lb, acc); box.append(barra);
  box.append(el("p","expl-fecha", `Textos actualizados el ${AYUDA_FECHA} · versión de la app ${APP_VERSION}`));

  // Fichas
  for (const a of elegidas()){
    const s = el("section","expl-area");
    const h = el("h2",null,a.titulo); s.append(h); if (a.intro) s.append(el("p","expl-intro",a.intro));
    const g = el("div","expl-grid");
    for (const m of a.modulos){
      const c = el("article","expl-ficha" + (m.pronto ? " pronto" : ""));
      const ht = el("h3",null,m.titulo); if (m.pronto) ht.append(el("small",null,"próximamente")); c.append(ht);
      if (m.seccion) c.append(el("span","expl-sec", m.seccion));
      if (m.resumen) c.append(el("p","expl-res", m.resumen));
      if ((m.apartados || []).length){ const ul = el("ul"); for (const x of m.apartados){ const li = el("li"); li.append(el("strong",null,x.t + ": "), document.createTextNode(x.d)); ul.append(li); } c.append(ul); }
      if (m.origen){ const o = el("p","expl-origen"); o.append(el("strong",null,"Origen de los datos: "), document.createTextNode(m.origen)); c.append(o); }
      g.append(c);
    }
    s.append(g); box.append(s);
  }
  app.append(box);
}
