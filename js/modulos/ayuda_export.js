// APP B10 · Explicación de la app: exportación a Word (librería docx) y a PDF (jsPDF + autotable).
// Las funciones de generación reciben la librería ya cargada, así se pueden probar fuera del navegador.

const C = { band:"1E1D1B", hi:"B9A27A", hiSoft:"F3EFE6", ink:"1E1D1B", ink2:"55524C", ink3:"8A857C", line:"E2DED7" };
const FUENTE = "Aptos", FUENTE_TIT = "Aptos Display";

// ---------- Carga de librerías (solo cuando se exporta) ----------
const unaVez = src => new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); ko(new Error(src)); }; document.head.append(s); });
let cargaDocx = null, cargaPdf = null;
export function cargarDocx(){
  if (window.docx && window.docx.Document) return Promise.resolve(window.docx);
  const de = base => unaVez(`${base}/docx@9.16.2/dist/index.iife.js`);
  if (!cargaDocx) cargaDocx = de("https://cdn.jsdelivr.net/npm").catch(() => de("https://unpkg.com"))
    .then(() => window.docx).catch(() => { cargaDocx = null; throw new Error("No se ha podido cargar la librería de Word"); });
  return cargaDocx;
}
export function cargarPdf(){
  if (window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API.autoTable) return Promise.resolve(window.jspdf.jsPDF);
  const dos = base => unaVez(`${base}/jspdf@2.5.1/dist/jspdf.umd.min.js`).then(() => unaVez(`${base}/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js`));
  if (!cargaPdf) cargaPdf = dos("https://cdn.jsdelivr.net/npm").catch(() => dos("https://unpkg.com"))
    .then(() => window.jspdf.jsPDF).catch(() => { cargaPdf = null; throw new Error("No se ha podido cargar la librería de PDF"); });
  return cargaPdf;
}

// ---------- Word ----------
// areas: [{ titulo, intro, modulos:[{ titulo, seccion, resumen, apartados, pronto }] }]
// opts: { titulo, subtitulo, fecha, version, portada (true = documento completo con portada e índice) }
export function docxAyuda(D, areas, opts){
  const { Document, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, ShadingType, AlignmentType,
    Header, Footer, PageNumber, PageBreak, TabStopType, VerticalAlign, HeightRule, TableLayoutType } = D;
  const sinBorde = { style:BorderStyle.NONE, size:0, color:"FFFFFF" };
  const bordes = (c, t) => ({ top:{ style:BorderStyle.SINGLE, size:t || 4, color:c }, bottom:{ style:BorderStyle.SINGLE, size:t || 4, color:c }, left:sinBorde, right:sinBorde, insideHorizontal:{ style:BorderStyle.SINGLE, size:t || 4, color:c }, insideVertical:sinBorde });
  const ANCHO = 9638;   // A4 con márgenes de 2 cm, en twips
  const p = (txt, o = {}) => new Paragraph({ spacing:{ after:o.after ?? 120, before:o.before ?? 0, line:o.line ?? 276 }, alignment:o.align, keepNext:o.keepNext,
    children:[].concat(txt).map(t => typeof t === "string" ? new TextRun({ text:t, font:o.font || FUENTE, size:o.size || 21, color:o.color || C.ink, bold:o.bold, italics:o.italics, allCaps:o.caps, characterSpacing:o.esp }) : t) });

  // Banda oscura de título (una tabla de una celda con fondo)
  const banda = (lineas, alto) => new Table({ width:{ size:ANCHO, type:WidthType.DXA }, columnWidths:[ANCHO], layout:TableLayoutType.FIXED, borders:bordes("FFFFFF", 0),
    rows:[ new TableRow({ height:alto ? { value:alto, rule:HeightRule.ATLEAST } : undefined, children:[ new TableCell({
      width:{ size:ANCHO, type:WidthType.DXA }, shading:{ type:ShadingType.CLEAR, color:"auto", fill:C.band }, verticalAlign:VerticalAlign.BOTTOM,
      margins:{ top:500, bottom:420, left:520, right:520 }, borders:{ top:sinBorde, bottom:{ style:BorderStyle.SINGLE, size:36, color:C.hi }, left:sinBorde, right:sinBorde },
      children:lineas }) ] }) ] });

  const fichaModulo = (m, area) => {
    const out = [];
    if (!opts.portada){ if (m.resumen) out.push(p(m.resumen, { size:23, color:C.ink2, italics:true, before:280, after:200, keepNext:true })); }
    else {
    const tit = [ new TextRun({ text:m.titulo, font:FUENTE_TIT, size:28, bold:true, color:C.ink }) ];
    if (m.pronto) tit.push(new TextRun({ text:"   PRÓXIMAMENTE", font:FUENTE, size:16, bold:true, color:C.hi, characterSpacing:20 }));
    out.push(new Paragraph({ keepNext:true, keepLines:true, spacing:{ before:320, after:60 }, children:tit }));
    const ruta = [area.titulo, m.seccion].filter(Boolean).join(" › ");
    out.push(p(ruta, { size:16, color:C.ink3, caps:true, esp:20, after:100, keepNext:true }));
    if (m.resumen) out.push(p(m.resumen, { size:22, color:C.ink2, italics:true, after:160, keepNext:!!(m.apartados || []).length }));
    }
    const ap = (m.apartados || []).concat(m.origen ? [{ t:"Origen de los datos", d:m.origen, origen:true }] : []);
    if (ap.length){
      const c1 = 2900, c2 = ANCHO - c1;
      out.push(new Table({ width:{ size:ANCHO, type:WidthType.DXA }, columnWidths:[c1, c2], layout:TableLayoutType.FIXED, borders:bordes(C.line, 4),
        rows:ap.map((a, i) => new TableRow({ cantSplit:true, children:[
          new TableCell({ width:{ size:c1, type:WidthType.DXA }, shading:{ type:ShadingType.CLEAR, color:"auto", fill:a.origen ? C.band : C.hiSoft }, margins:{ top:110, bottom:110, left:160, right:160 },
            children:[ p(a.t, { bold:true, size:20, after:0, color:a.origen ? C.hi : C.ink, keepNext:i < ap.length - 1 }) ] }),
          new TableCell({ width:{ size:c2, type:WidthType.DXA }, shading:a.origen ? { type:ShadingType.CLEAR, color:"auto", fill:"F7F5F2" } : undefined, margins:{ top:110, bottom:110, left:200, right:160 },
            children:[ p(a.d, { size:20, after:0, color:a.origen ? C.ink2 : C.ink, italics:!!a.origen, keepNext:i < ap.length - 1 }) ] }),
        ] })) }));
    }
    return out;
  };

  const cuerpo = [];
  areas.forEach((a, i) => {
    if (!opts.portada){ for (const m of a.modulos) cuerpo.push(...fichaModulo(m, a)); return; }
    cuerpo.push(new Paragraph({ pageBreakBefore:opts.portada && i > 0, keepNext:true, spacing:{ before:i === 0 && !opts.portada ? 200 : 0, after:80 },
      border:{ bottom:{ style:BorderStyle.SINGLE, size:12, color:C.hi, space:6 } },
      children:[ new TextRun({ text:a.titulo.toUpperCase(), font:FUENTE_TIT, size:36, bold:true, color:C.band, characterSpacing:30 }) ] }));
    if (a.intro && opts.portada) cuerpo.push(p(a.intro, { color:C.ink2, size:21, before:80, after:60 }));
    for (const m of a.modulos) cuerpo.push(...fichaModulo(m, a));
  });

  const cab = new Header({ children:[ new Paragraph({ tabStops:[{ type:TabStopType.RIGHT, position:ANCHO }], border:{ bottom:{ style:BorderStyle.SINGLE, size:4, color:C.line, space:4 } },
    children:[ new TextRun({ text:"APP B10", font:FUENTE, size:16, bold:true, color:C.band, characterSpacing:30 }), new TextRun({ text:"  ·  " + opts.titulo, font:FUENTE, size:16, color:C.ink3 }),
      new TextRun({ text:"\tbe bath, b10", font:FUENTE, size:16, italics:true, color:C.hi }) ] }) ] });
  const pie = new Footer({ children:[ new Paragraph({ tabStops:[{ type:TabStopType.RIGHT, position:ANCHO }],
    children:[ new TextRun({ text:[opts.fecha && ("Actualizado el " + opts.fecha), opts.version && ("versión " + opts.version)].filter(Boolean).join(" · "), font:FUENTE, size:16, color:C.ink3 }),
      new TextRun({ children:["\tPágina ", PageNumber.CURRENT, " de ", PageNumber.TOTAL_PAGES], font:FUENTE, size:16, color:C.ink3 }) ] }) ] });
  const pagina = { size:{ width:11906, height:16838 }, margin:{ top:1134, bottom:1134, left:1134, right:1134, header:567, footer:567 } };

  const secciones = [];
  if (opts.portada){
    const indice = [];
    for (const a of areas){
      indice.push(new Paragraph({ spacing:{ before:200, after:40 }, children:[ new TextRun({ text:a.titulo.toUpperCase(), font:FUENTE_TIT, size:22, bold:true, color:C.band, characterSpacing:20 }) ] }));
      indice.push(p(a.modulos.map(m => m.titulo + (m.pronto ? " (próximamente)" : "")).join("  ·  "), { size:19, color:C.ink2, after:40 }));
    }
    secciones.push({ properties:{ page:pagina }, children:[
      banda([
        p("APP B10  ·  GESTIÓN", { size:20, bold:true, color:C.hi, esp:40, after:400 }),
        p(opts.titulo, { font:FUENTE_TIT, size:64, bold:true, color:"FFFFFF", after:160, line:240 }),
        p(opts.subtitulo || "", { size:24, color:"CFCAC1", after:0 }),
      ], 4600),
      p([ new TextRun({ text:"be bath, b10", font:FUENTE_TIT, size:26, italics:true, color:C.hi }) ], { before:240, after:60 }),
      p([opts.fecha && ("Actualizado el " + opts.fecha), opts.version && ("versión de la app " + opts.version)].filter(Boolean).join("  ·  "), { size:18, color:C.ink3, after:500 }),
      p("CONTENIDO", { font:FUENTE_TIT, size:24, bold:true, color:C.band, esp:40, after:40 }),
      new Paragraph({ border:{ bottom:{ style:BorderStyle.SINGLE, size:8, color:C.hi, space:4 } }, spacing:{ after:80 }, children:[] }),
      ...indice,
    ]});
    secciones.push({ properties:{ page:pagina }, headers:{ default:cab }, footers:{ default:pie }, children:cuerpo });
  } else {
    secciones.push({ properties:{ page:pagina }, headers:{ default:cab }, footers:{ default:pie }, children:[
      banda([ p("QUÉ HACE ESTE MÓDULO" + (opts.ruta ? "  ·  " + opts.ruta.toUpperCase() : ""), { size:16, bold:true, color:C.hi, esp:40, after:120 }), p(opts.titulo, { font:FUENTE_TIT, size:40, bold:true, color:"FFFFFF", after:0, line:240 }) ]),
      ...cuerpo ] });
  }
  return new Document({ creator:"APP B10", title:opts.titulo, description:opts.subtitulo || opts.titulo,
    styles:{ default:{ document:{ run:{ font:FUENTE, size:21, color:C.ink } } } }, sections:secciones });
}

// ---------- PDF ----------
const RGB = h => [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
export function pdfAyuda(jsPDF, areas, opts){
  const doc = new jsPDF({ unit:"mm", format:"a4" }), W = 210, H = 297, M = 18, AN = W - 2 * M;
  const color = (h, que = "text") => { const [r,g,b] = RGB(h); if (que === "text") doc.setTextColor(r,g,b); else if (que === "fill") doc.setFillColor(r,g,b); else doc.setDrawColor(r,g,b); };
  const fuente = (estilo, tam, col) => { doc.setFont("helvetica", estilo); doc.setFontSize(tam); color(col || C.ink); };
  const alto = tam => tam * 0.3528 * 1.35;
  const TOP = 24, BOT = H - 18;
  let y = TOP;
  const sitio = h => { if (y + h > BOT){ doc.addPage(); y = TOP; } };
  const texto = (t, estilo, tam, col, sep = 2, x = M, ancho = AN) => {
    fuente(estilo, tam, col); const ls = doc.splitTextToSize(t, ancho);
    for (const l of ls){ sitio(alto(tam)); doc.text(l, x, y + alto(tam) * 0.75); y += alto(tam); }
    y += sep;
  };

  if (opts.portada){
    color(C.band, "fill"); doc.rect(0, 0, W, 118, "F"); color(C.hi, "fill"); doc.rect(0, 118, W, 2.2, "F");
    fuente("bold", 10, C.hi); doc.text("APP B10  ·  GESTIÓN", M, 30, { charSpace:0.8 });
    fuente("bold", 34, "FFFFFF"); doc.text(doc.splitTextToSize(opts.titulo, AN), M, 84);
    fuente("normal", 13, "CFCAC1"); doc.text(doc.splitTextToSize(opts.subtitulo || "", AN), M, 100);
    fuente("italic", 14, C.hi); doc.text("be bath, b10", M, 134);
    fuente("normal", 9, C.ink3); doc.text([opts.fecha && ("Actualizado el " + opts.fecha), opts.version && ("versión de la app " + opts.version)].filter(Boolean).join("  ·  "), M, 141);
    y = 158; fuente("bold", 12, C.band); doc.text("CONTENIDO", M, y, { charSpace:0.6 }); y += 3; color(C.hi, "draw"); doc.setLineWidth(0.5); doc.line(M, y, W - M, y); y += 5;
    for (const a of areas){
      texto(a.titulo.toUpperCase(), "bold", 10.5, C.band, 0.5);
      texto(a.modulos.map(m => m.titulo + (m.pronto ? " (próximamente)" : "")).join("  ·  "), "normal", 9.5, C.ink2, 3);
    }
  } else {
    color(C.band, "fill"); doc.rect(0, 0, W, 42, "F"); color(C.hi, "fill"); doc.rect(0, 42, W, 1.4, "F");
    fuente("bold", 8.5, C.hi); doc.text("QUÉ HACE ESTE MÓDULO" + (opts.ruta ? "  ·  " + opts.ruta.toUpperCase() : ""), M, 16, { charSpace:0.7 });
    fuente("bold", 22, "FFFFFF"); doc.text(doc.splitTextToSize(opts.titulo, AN)[0], M, 32);
    y = 52;
  }

  areas.forEach((a, i) => {
    if (opts.portada){ doc.addPage(); y = TOP; } else if (i > 0) y += 4;
    if (opts.portada){
      sitio(16); fuente("bold", 18, C.band); doc.text(a.titulo.toUpperCase(), M, y + 6, { charSpace:0.5 }); y += 9;
      color(C.hi, "draw"); doc.setLineWidth(0.6); doc.line(M, y, W - M, y); y += 4;
      if (a.intro) texto(a.intro, "normal", 10, C.ink2, 2);
    }
    for (const m of a.modulos){
      const filas = (m.apartados || []).map(x => [x.t, x.d]).concat(m.origen ? [["Origen de los datos", m.origen]] : []);
      const nAp = filas.length;
      // Si la ficha completa cabe en una página, no se parte: se pasa entera a la siguiente
      fuente("normal", 9.5); let est = 22 + (m.resumen ? doc.splitTextToSize(m.resumen, AN).length * alto(10.5) : 0);
      for (const x of filas.map(([t, d]) => ({ t, d }))) est += Math.max(doc.splitTextToSize(x.d, AN - 56.4).length, doc.splitTextToSize(x.t, 43.6).length) * alto(9.5) + 5;
      if (!opts.portada){ if (m.resumen) texto(m.resumen, "italic", 11.5, C.ink2, 4); }
      else {
      sitio(est < BOT - TOP - 20 ? est : 26 + (nAp ? 12 : 0)); y += 4;
      fuente("bold", 13.5, C.ink); doc.text(m.titulo, M, y + 4.5);
      if (m.pronto){ const w = doc.getTextWidth(m.titulo); fuente("bold", 7.5, C.hi); doc.text("PRÓXIMAMENTE", M + w + 4, y + 4.3, { charSpace:0.5 }); }
      y += 7;
      texto([a.titulo, m.seccion].filter(Boolean).join(" › ").toUpperCase(), "normal", 7.5, C.ink3, 1.5);
      if (m.resumen) texto(m.resumen, "italic", 10.5, C.ink2, 2.5);
      }
      if (nAp){
        doc.autoTable({ startY:y, margin:{ left:M, right:M, top:TOP, bottom:H - BOT }, theme:"plain",
          body:filas,
          styles:{ font:"helvetica", fontSize:9.5, textColor:RGB(C.ink), cellPadding:{ top:2.4, bottom:2.4, left:3.2, right:3.2 }, lineColor:RGB(C.line), lineWidth:{ top:0, bottom:0.2, left:0, right:0 }, valign:"top" },
          columnStyles:{ 0:{ cellWidth:50, fontStyle:"bold", fillColor:RGB(C.hiSoft) }, 1:{ cellWidth:AN - 50 } },
          rowPageBreak:"avoid",
          didParseCell:d => { if (m.origen && d.section === "body" && d.row.index === filas.length - 1){
            if (d.column.index === 0){ d.cell.styles.fillColor = RGB(C.band); d.cell.styles.textColor = RGB(C.hi); }
            else { d.cell.styles.fillColor = RGB("F7F5F2"); d.cell.styles.textColor = RGB(C.ink2); d.cell.styles.fontStyle = "italic"; } } } });
        y = doc.lastAutoTable.finalY + 2;
      }
    }
  });

  // Cabecera y pie en todas las páginas (salvo la portada)
  const n = doc.getNumberOfPages(), ini = opts.portada ? 2 : 1;
  for (let i = ini; i <= n; i++){
    doc.setPage(i);
    if (opts.portada || i > 1){
      fuente("bold", 7.5, C.band); doc.text("APP B10", M, 13, { charSpace:0.6 });
      fuente("normal", 7.5, C.ink3); doc.text("·  " + opts.titulo, M + 14, 13);
      fuente("italic", 7.5, C.hi); doc.text("be bath, b10", W - M, 13, { align:"right" });
      color(C.line, "draw"); doc.setLineWidth(0.25); doc.line(M, 15.5, W - M, 15.5);
    }
    fuente("normal", 7.5, C.ink3);
    doc.text([opts.fecha && ("Actualizado el " + opts.fecha), opts.version && ("versión " + opts.version)].filter(Boolean).join(" · "), M, H - 10);
    doc.text(`Página ${i - ini + 1} de ${n - ini + 1}`, W - M, H - 10, { align:"right" });
  }
  return doc;
}
