// APP B10 · Finanzas › Cierres oficiales: informe en PDF (jsPDF + autotable), con el formato de
// «B10 - Información Financiera Bancos» (portada azul, títulos con serifa, tablas con cabecera azul y pie de página).
// Recibe las secciones ya calculadas en cierres.js; aquí solo se dibujan.

const COL = { navy:[30,39,97], navy2:[20,27,71], ink:[27,27,47], gris:[107,114,128], linea:[227,231,240], suave:[244,246,251],
  verde:[27,175,122], rojo:[179,38,30], azul:[42,120,214], naranja:[235,104,52], celeste:[202,220,252], blanco:[255,255,255] };
const W = 297, Hh = 210, M = 12;

let cargaPdf = null;
export function pdfLib(){
  if (window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API.autoTable) return Promise.resolve();
  const una = src => new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ko; document.head.append(s); });
  const dos = base => una(`${base}/jspdf@2.5.1/dist/jspdf.umd.min.js`).then(() => una(`${base}/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js`));
  if (!cargaPdf) cargaPdf = dos("https://cdn.jsdelivr.net/npm").catch(() => dos("https://unpkg.com")).catch(() => { cargaPdf = null; throw new Error("No se ha podido cargar la librería de PDF"); });
  return cargaPdf;
}
// Las fuentes estándar del PDF no tienen algunos signos: se cambian por equivalentes
const tx = s => String(s ?? "").replace(/−/g, "-").replace(/[↑↗]/g, "+").replace(/[↓↘]/g, "-").replace(/[   ]/g, " ");

/**
 * spec: { titulo, subtitulo, corte (texto «Cierre a …»), etiqueta (texto pequeño de las páginas), pie, nombre (fichero),
 *   secciones: [
 *     { tipo:"kpis", etiqueta, titulo, kpis:[{ v, lab, sub, bien:true|false|null }], puntos:[texto], tituloPuntos },
 *     { tipo:"tabla", etiqueta, titulo, cab:[[celdas]] , filas:[{ c:[texto|{t,neg}], estilo:"total"|"calc"|"grupo"|"sub"|null, niv }], anchos:[mm], nota },
 *     { tipo:"donut", etiqueta, titulo, centro, total, partes:[{ lab, v, color }], cab, filas }
 *   ] }
 */
export async function pdfInforme(spec){
  await pdfLib();
  const doc = new window.jspdf.jsPDF({ orientation:"landscape", unit:"mm", format:"a4" });
  doc.setLineHeightFactor(1.25);
  let pag = 0;
  const pie = () => {
    pag++;
    doc.setFont("helvetica","normal"); doc.setFontSize(6.5); doc.setTextColor(...COL.gris);
    doc.text(tx(spec.pie), M, Hh - 6); doc.text(String(pag), W - M, Hh - 6, { align:"right" });
  };
  const cabecera = (etiqueta, titulo) => {
    doc.setFont("helvetica","bold"); doc.setFontSize(7); doc.setTextColor(...COL.gris);
    doc.text(tx(etiqueta).toUpperCase(), M, 11, { charSpace:0.4 });
    doc.setFont("times","bold"); doc.setFontSize(20); doc.setTextColor(...COL.navy);
    doc.text(tx(titulo), M, 20);
  };

  // ---------- Portada ----------
  if (spec.portada){
    doc.setFillColor(...COL.navy); doc.rect(0, 0, W, Hh, "F");
    doc.setFillColor(...COL.navy2); doc.circle(W - 25, 4, 68, "F"); doc.circle(W - 22, Hh - 4, 48, "F");
    doc.setFillColor(...COL.celeste); doc.circle(M + 13, 31, 9.5, "F");
    doc.setFont("times","bold"); doc.setFontSize(12); doc.setTextColor(...COL.navy); doc.text("B10", M + 13, 32.6, { align:"center" });
    doc.setFontSize(26); doc.setTextColor(...COL.blanco); doc.text("B10", M + 28, 34.5);
    doc.setFontSize(30); doc.text(tx(spec.titulo || "Información Financiera"), M + 8, 82);
    doc.setFont("helvetica","normal"); doc.setFontSize(11); doc.setTextColor(...COL.celeste); doc.text(tx(spec.subtitulo || ""), M + 8, 93);
    if (spec.corte){
      doc.setFont("helvetica","bold"); doc.setFontSize(9); const w = Math.max(70, doc.getTextWidth(tx(spec.corte)) + 22);
      doc.setDrawColor(...COL.blanco); doc.setLineWidth(0.4); doc.roundedRect(M + 8, 104, w, 12, 6, 6, "S");
      doc.setTextColor(...COL.blanco); doc.text(tx(spec.corte), M + 8 + w / 2, 111.3, { align:"center" });
    }
    pag++;
  }

  for (const s of spec.secciones){
    if (pag) doc.addPage();
    if (s.tipo === "kpis") pagKpis(doc, s, cabecera);
    else if (s.tipo === "donut") pagDonut(doc, s, cabecera);
    else { pagTabla(doc, s, cabecera, pie); continue; }
    pie();
  }
  if (!pag){ doc.text("Sin contenido", M, 20); }
  doc.save(tx(spec.nombre || "Informe financiero") + ".pdf");
}

function tarjeta(doc, x, y, w, h, k){
  doc.setFillColor(...COL.suave); doc.setDrawColor(...COL.linea); doc.setLineWidth(0.2); doc.roundedRect(x, y, w, h, 2, 2, "FD");
  doc.setFillColor(...COL.navy); doc.circle(x + 9, y + 9, 4.2, "F");
  doc.setFont("helvetica","bold"); doc.setFontSize(8); doc.setTextColor(...COL.blanco); doc.text(tx(k.ic || "•"), x + 9, y + 10.3, { align:"center" });
  doc.setFont("times","bold"); doc.setFontSize(17); doc.setTextColor(...COL.navy); doc.text(tx(k.v), x + 5, y + 24);
  doc.setFont("helvetica","normal"); doc.setFontSize(7.5); doc.setTextColor(...COL.gris);
  const l = doc.splitTextToSize(tx(k.lab), w - 10); doc.text(l, x + 5, y + 30);
  let yy = y + 30 + l.length * 3.4;
  if (k.ref){ doc.setFontSize(6.8); doc.text(tx(k.ref), x + 5, yy + 1); yy += 3.6; }
  if (k.sub){ doc.setFont("helvetica","bold"); doc.setFontSize(6.8); doc.setTextColor(...(k.bien == null ? COL.gris : k.bien ? COL.verde : COL.rojo)); doc.text(tx(k.sub), x + 5, yy + 1.5); }
}
function pagKpis(doc, s, cabecera){
  cabecera(s.etiqueta, s.titulo);
  const n = s.kpis.length, gap = 5, w = (W - 2 * M - gap * (n - 1)) / n, h = 44;
  s.kpis.forEach((k, i) => tarjeta(doc, M + i * (w + gap), 30, w, h, k));
  if (s.puntos && s.puntos.length){
    const y = 82; let lineas = [];
    doc.setFont("helvetica","normal"); doc.setFontSize(8.5);
    for (const p of s.puntos) lineas.push(doc.splitTextToSize(tx(p), W - 2 * M - 22));
    const alto = 16 + lineas.reduce((t, l) => t + l.length * 4.2 + 2.5, 0);
    if (s.oscuro){ doc.setFillColor(...COL.navy); doc.roundedRect(M, y, W - 2 * M, alto, 2, 2, "F"); }
    else { doc.setFillColor(...COL.suave); doc.roundedRect(M, y, W - 2 * M, alto, 2, 2, "F"); }
    doc.setFont("helvetica","bold"); doc.setFontSize(7); doc.setTextColor(...(s.oscuro ? COL.celeste : COL.gris)); doc.text(tx(s.tituloPuntos || "Datos del periodo").toUpperCase(), M + 7, y + 8, { charSpace:0.4 });
    doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(...(s.oscuro ? COL.blanco : COL.ink));
    let yy = y + 15;
    for (const l of lineas){ doc.text("•", M + 9, yy); doc.text(l, M + 15, yy); yy += l.length * 4.2 + 2.5; }
  }
}
// Anillo con sectores (polígonos)
function donut(doc, cx, cy, r, r0, partes){
  const tot = partes.reduce((t, p) => t + Math.max(0, p.v), 0); if (!tot) return;
  let a0 = -Math.PI / 2;
  for (const p of partes){
    const v = Math.max(0, p.v); if (!v) continue;
    const a1 = a0 + 2 * Math.PI * v / tot, n = Math.max(8, Math.ceil((a1 - a0) / 0.04)), pts = [];
    for (let i = 0; i <= n; i++){ const a = a0 + (a1 - a0) * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    for (let i = n; i >= 0; i--){ const a = a0 + (a1 - a0) * i / n; pts.push([cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)]); }
    const rel = pts.slice(1).map((q, i) => [q[0] - pts[i][0], q[1] - pts[i][1]]);
    doc.setFillColor(...p.color); doc.lines(rel, pts[0][0], pts[0][1], [1, 1], "F", true);
    a0 = a1;
  }
}
function pagDonut(doc, s, cabecera){
  cabecera(s.etiqueta, s.titulo);
  const cx = M + 58, cy = 92, r = 50;
  donut(doc, cx, cy, r, r * 0.62, s.partes);
  doc.setFont("helvetica","bold"); doc.setFontSize(7); doc.setTextColor(...COL.gris); doc.text(tx(s.centro).toUpperCase(), cx, cy - 3, { align:"center", charSpace:0.3 });
  doc.setFont("times","bold"); doc.setFontSize(15); doc.setTextColor(...COL.navy); doc.text(tx(s.total), cx, cy + 5, { align:"center" });
  // Leyenda
  doc.setFont("helvetica","normal"); doc.setFontSize(7.5); let lx = M + 6;
  for (const p of s.partes){ doc.setFillColor(...p.color); doc.rect(lx, 152, 3, 3, "F"); doc.setTextColor(...COL.ink); doc.text(tx(p.lab), lx + 4.5, 154.6); lx += doc.getTextWidth(tx(p.lab)) + 11; }
  tabla(doc, s, { startY:32, margin:{ left:140, right:M, top:26, bottom:16 } });
}
const celda = (x, niv, i, estilo, pad) => {
  const o = typeof x === "object" && x !== null ? x : { t:x };
  const st = {};
  if (i === 0) st.cellPadding = { top:pad, bottom:pad, right:2, left: 2.5 + 3.5 * (niv || 0) };
  if (o.neg && estilo !== "total") st.textColor = COL.rojo;
  if (o.bien === true) st.textColor = COL.verde; else if (o.bien === false) st.textColor = COL.rojo;
  return { content: tx(o.t), styles: st };
};
function tabla(doc, s, extra){
  const pad = s.compacto ? 0.9 : 1.6;
  const body = s.filas.map(f => f.c.map((x, i) => celda(x, f.niv, i, f.estilo, pad)));
  const head = s.cab.map(r => r.map(x => typeof x === "object" ? { ...x, content:tx(x.content) } : tx(x)));
  const colStyles = {}; (s.anchos || []).forEach((w, i) => { colStyles[i] = { cellWidth:w }; });
  for (let i = 1; i < 40; i++) colStyles[i] = { ...(colStyles[i] || {}), halign:"right" };
  doc.autoTable({
    head, body, theme:"plain", ...extra,
    styles:{ font:"helvetica", fontSize: s.fuente || 7.6, textColor:COL.ink, cellPadding:{ top:pad, bottom:pad, left:2, right:2 }, lineColor:COL.linea, lineWidth:{ bottom:0.2 }, overflow:"linebreak" },
    headStyles:{ fillColor:COL.navy, textColor:COL.blanco, fontStyle:"bold", halign:"right", valign:"middle", lineWidth:{ bottom:0.2 }, lineColor:COL.navy2 },
    columnStyles: { 0:{ halign:"left", ...(colStyles[0] || {}) }, ...Object.fromEntries(Object.entries(colStyles).filter(([k]) => k !== "0")) },
    didParseCell: d => {
      if (d.section === "head"){ if (d.column.index === 0 && (!d.cell.raw || !d.cell.raw.colSpan)) d.cell.styles.halign = "left"; if (d.cell.raw && d.cell.raw.colSpan) d.cell.styles.halign = "center"; return; }
      const f = s.filas[d.row.index]; if (!f) return;
      if (f.estilo === "total"){ d.cell.styles.fillColor = COL.navy; d.cell.styles.textColor = COL.blanco; d.cell.styles.fontStyle = "bold"; }
      else if (f.estilo === "calc"){ d.cell.styles.fillColor = COL.suave; d.cell.styles.fontStyle = "bold"; if (!d.cell.styles.textColor || d.cell.styles.textColor === COL.ink) d.cell.styles.textColor = COL.navy; }
      else if (f.estilo === "grupo"){ d.cell.styles.fillColor = COL.suave; d.cell.styles.fontStyle = "bold"; if (d.column.index === 0) d.cell.styles.textColor = COL.navy; }
      else if (f.estilo === "sub"){ d.cell.styles.fontStyle = "bold"; }
      else if (f.estilo === "pct"){ d.cell.styles.fontStyle = "italic"; d.cell.styles.textColor = COL.gris; }
    },
  });
  return doc.lastAutoTable.finalY;
}
function pagTabla(doc, s, cabecera, pie){
  const ini = doc.internal.getNumberOfPages();
  cabecera(s.etiqueta, s.titulo);
  const lateral = s.lateral; // { titulo, items:[{v, lab, bien}] } panel azul a la derecha
  const right = lateral ? 92 : M;
  let y = tabla(doc, s, { startY:27, margin:{ left:M, right, top:26, bottom: s.compacto ? 12 : 16 } });
  if (s.nota){ doc.setFont("helvetica","italic"); doc.setFontSize(7); doc.setTextColor(...COL.gris); const l = doc.splitTextToSize(tx(s.nota), W - M - right); if (y + 4 + l.length * 3.2 > Hh - 14){ doc.addPage(); y = 26; } doc.text(l, M, y + 5); }
  if (lateral){
    doc.setPage(ini);
    const x = W - 86, w = 74, h = 120;
    doc.setFillColor(...COL.navy); doc.roundedRect(x + 2, 28, w, h, 2, 2, "F");
    doc.setFont("helvetica","bold"); doc.setFontSize(7); doc.setTextColor(...COL.celeste); doc.text(tx(lateral.titulo).toUpperCase(), x + 8, 37, { charSpace:0.4 });
    let yy = 50;
    for (const it of lateral.items){
      doc.setFont("times","bold"); doc.setFontSize(18); doc.setTextColor(...COL.blanco); doc.text(tx(it.v), x + 8, yy);
      doc.setFont("helvetica","normal"); doc.setFontSize(7.5); doc.setTextColor(...COL.celeste); doc.text(tx(it.lab), x + 8, yy + 6);
      yy += 24;
    }
  }
  // Cabecera de las páginas siguientes y pie en todas
  const fin = doc.internal.getNumberOfPages();
  for (let p = ini; p <= fin; p++){
    doc.setPage(p);
    if (p > ini){ cabecera(s.etiqueta, s.titulo + " (cont.)"); }
    pie();
  }
  doc.setPage(fin);
}
