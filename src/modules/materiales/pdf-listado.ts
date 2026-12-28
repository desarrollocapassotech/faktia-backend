import PDFDocument from 'pdfkit';
import { COLORES_PDF, dibujarGeneradoCon, FUENTE, registrarFuentes } from '../../shared/pdf/marca-pdf';

/** Lo que el PDF necesita del listado (la vista del servicio). */
export interface ListadoParaPdf {
  titulo: string;
  fecha: string;
  proyecto: { nombre: string } | null;
  presupuesto: { numero: string } | null;
  cliente: { razonSocial: string } | null;
  proveedor: { nombre: string; telefono: string | null; email: string | null } | null;
  destino: string | null;
  observaciones: string | null;
  precios: 'NINGUNO' | 'COSTO' | 'VENTA';
  /** Fotos de los materiales (las completa el servicio). */
  fotosEnPdf?: boolean;
  renglones: Array<{
    materialId?: string | null;
    cantidad: string;
    nombre: string;
    unidad: string;
    precioCosto: string | null;
    monedaCosto: 'ARS' | 'USD' | null;
    precioVenta: string | null;
    monedaVenta: 'ARS' | 'USD' | null;
    subtotal: string | null;
    /** Foto ilustrativa del material (PNG o JPG). */
    foto?: Buffer | null;
  }>;
  totales: Array<{ moneda: 'ARS' | 'USD'; total: string }>;
}

/** Datos de la empresa para el encabezado. Los vacíos no se muestran. */
export interface EmpresaListado {
  nombre: string;
  domicilio: string | null;
  telefono: string | null;
  email: string | null;
  cuit: string | null;
}

export interface EstiloListado {
  colorPrimario?: string;
  logo?: Buffer | null;
  firmaTexto?: string | null;
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 48;
const CW = PAGE_W - M * 2;
const LIMITE = PAGE_H - M - 24;
const FOTO = 40;
const HEX = /^#[0-9a-fA-F]{6}$/;
const NUM = { features: ['tnum'] as PDFKit.Mixins.OpenTypeFeatures[] };
const LINEA = '#C9D2D8'; // líneas de la tabla, un poco más marcadas que los divisores
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const fechaLarga = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MESES[Number(ymd.slice(5, 7)) - 1] ?? ''} ${ymd.slice(0, 4)}`;
const formato = (v: string, max: number) => {
  const n = Number(v);
  const min = Number.isInteger(n) ? 0 : Math.min(2, max);
  return new Intl.NumberFormat('es-AR', { minimumFractionDigits: min, maximumFractionDigits: max }).format(n);
};
const $ = (v: string, m: 'ARS' | 'USD') => `${m === 'USD' ? 'US$' : '$'} ${formato(v, 2)}`;
const cuitConGuiones = (c: string) => (c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : c);

/**
 * PDF del listado de materiales, estilo cotización: empresa con íconos de contacto, datos del listado
 * en renglones etiqueta / valor, tabla de productos (con foto si la hay) y total grande. Sin precios
 * sirve para pedir cotización; con los de costo o venta, totaliza por moneda.
 */
export async function generarPdfListado(l: ListadoParaPdf, empresa: EmpresaListado, estilo: EstiloListado, etiquetaProyecto: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: l.titulo, Producer: 'Faktia' } });
  registrarFuentes(doc);
  const chunks: Buffer[] = [];
  const fin = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (b: Buffer) => chunks.push(b));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const primario = estilo.colorPrimario && HEX.test(estilo.colorPrimario) ? estilo.colorPrimario : '#111827';
  let y = M;

  // ── Encabezado: fecha arriba a la derecha, logo, nombre y contacto con íconos ──
  doc.font(FUENTE.normal).fontSize(9).fillColor(COLORES_PDF.grisTexto).text(fechaLarga(l.fecha), M, y, { width: CW, align: 'right', ...NUM });
  y += 16;
  const finLogo = dibujarLogo(doc, estilo.logo, M, y);
  if (finLogo !== null) y = finLogo + 10;
  doc.font(FUENTE.seminegrita).fontSize(16).fillColor(primario).text(empresa.nombre, M, y, { width: CW });
  y = doc.y + 8;

  const contacto: Array<[Icono, string]> = [];
  if (empresa.telefono) contacto.push(['telefono', empresa.telefono]);
  if (empresa.email) contacto.push(['email', empresa.email]);
  if (empresa.cuit) contacto.push(['cuit', `CUIT ${cuitConGuiones(empresa.cuit)}`]);
  doc.font(FUENTE.normal).fontSize(9).fillColor(COLORES_PDF.grafito);
  if (empresa.domicilio) {
    dibujarIcono(doc, 'domicilio', M, y);
    doc.text(empresa.domicilio, M + 16, y, { width: CW - 16 });
    y = doc.y + 5;
  }
  if (contacto.length) {
    let x = M;
    for (const [icono, texto] of contacto) {
      const ancho = doc.font(FUENTE.normal).fontSize(9).widthOfString(texto, NUM);
      if (x > M && x + 16 + ancho > M + CW) {
        x = M;
        y += 15;
      }
      dibujarIcono(doc, icono, x, y);
      doc.fillColor(COLORES_PDF.grafito).text(texto, x + 16, y, { lineBreak: false, ...NUM });
      x += 16 + ancho + 18;
    }
    y += 15;
  }
  y += 10;
  doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.75).stroke(COLORES_PDF.borde);
  y += 18;

  // ── Datos del listado: etiqueta a la izquierda, valor en negrita a la derecha ──
  const datos: Array<[string, string]> = [
    ['Listado', l.titulo],
    ['Cliente', l.cliente?.razonSocial ?? ''],
    [etiquetaProyecto, l.proyecto?.nombre ?? ''],
    ['Presupuesto', l.presupuesto?.numero ?? ''],
    ['Proveedor', l.proveedor ? [l.proveedor.nombre, l.proveedor.telefono].filter(Boolean).join(' · ') : ''],
    ['Entrega en', l.destino ?? ''],
  ];
  for (const [k, v] of datos.filter(([, valor]) => valor.trim())) {
    const anchoValor = CW * 0.68;
    const alto = doc.font(FUENTE.seminegrita).fontSize(9.5).heightOfString(v, { width: anchoValor });
    doc.font(FUENTE.normal).fontSize(9.5).fillColor(COLORES_PDF.grafito).text(k, M, y, { width: CW - anchoValor - 10 });
    doc.font(FUENTE.seminegrita).fontSize(9.5).fillColor(COLORES_PDF.grafito).text(v, M + CW - anchoValor, y, { width: anchoValor, align: 'right' });
    y += alto + 8;
  }
  y += 4;

  // ── Tabla de productos ──
  const conPrecios = l.precios !== 'NINGUNO';
  const conFotos = l.renglones.some((r) => r.foto?.length);
  const columnas = conPrecios
    ? [
        { titulo: 'Productos', ancho: CW * 0.49, alinear: 'left' as const },
        { titulo: 'Cantidad', ancho: CW * 0.13, alinear: 'right' as const },
        { titulo: 'Precio unitario', ancho: CW * 0.19, alinear: 'right' as const },
        { titulo: 'Valor', ancho: CW * 0.19, alinear: 'right' as const },
      ]
    : [
        { titulo: 'Productos', ancho: CW * 0.78, alinear: 'left' as const },
        { titulo: 'Cantidad', ancho: CW * 0.22, alinear: 'right' as const },
      ];
  const cabecera = () => {
    doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.75).stroke(LINEA);
    let x = M;
    for (const c of columnas) {
      doc.font(FUENTE.seminegrita).fontSize(9.5).fillColor(primario).text(c.titulo, x, y + 8, { width: c.ancho, align: c.alinear });
      x += c.ancho;
    }
    y += 26;
    doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.75).stroke(LINEA);
    y += 6;
  };
  if (y + 90 > LIMITE) y = nuevaPagina(doc);
  cabecera();

  const xNombre = M + (conFotos ? FOTO + 12 : 0);
  const anchoNombre = columnas[0].ancho - (xNombre - M) - 12;
  for (const r of l.renglones) {
    const altoNombre = doc.font(FUENTE.seminegrita).fontSize(9.5).heightOfString(r.nombre, { width: anchoNombre });
    const alto = Math.max(conFotos ? FOTO : 0, altoNombre, 24) + (conFotos ? 12 : 10);
    if (y + alto > LIMITE) {
      y = nuevaPagina(doc);
      cabecera();
    }
    const medio = y + alto / 2;
    if (conFotos && r.foto?.length) dibujarFoto(doc, r.foto, M, medio - FOTO / 2);
    doc.font(FUENTE.seminegrita).fontSize(9.5).fillColor(COLORES_PDF.grafito).text(r.nombre, xNombre, medio - altoNombre / 2, { width: anchoNombre });

    // Cantidad con la unidad debajo, en gris.
    let x = M + columnas[0].ancho;
    const anchoCant = columnas[1].ancho;
    doc.font(FUENTE.normal).fontSize(9.5).fillColor(COLORES_PDF.grafito).text(formato(r.cantidad, 3), x, medio - (r.unidad ? 9 : 5), { width: anchoCant, align: 'right', ...NUM });
    if (r.unidad) doc.font(FUENTE.normal).fontSize(7.5).fillColor(COLORES_PDF.grisTexto).text(r.unidad, x, medio + 2, { width: anchoCant, align: 'right', lineBreak: false });
    x += anchoCant;

    if (conPrecios) {
      const precio = l.precios === 'COSTO' ? r.precioCosto : r.precioVenta;
      const moneda = (l.precios === 'COSTO' ? r.monedaCosto : r.monedaVenta) ?? 'ARS';
      doc.font(FUENTE.normal).fontSize(9.5).fillColor(COLORES_PDF.grafito);
      doc.text(precio ? $(precio, moneda) : '—', x, medio - 5, { width: columnas[2].ancho, align: 'right', ...NUM });
      x += columnas[2].ancho;
      doc.text(r.subtotal ? $(r.subtotal, moneda) : '—', x, medio - 5, { width: columnas[3].ancho, align: 'right', ...NUM });
    }
    y += alto;
  }
  y += 4;
  doc.moveTo(M, y).lineTo(M + CW, y).lineWidth(0.75).stroke(COLORES_PDF.borde);
  y += 24;

  // ── Total grande (uno por moneda) ──
  if (conPrecios && l.totales.length) {
    const varias = l.totales.length > 1;
    if (y + l.totales.length * 30 > LIMITE) y = nuevaPagina(doc);
    for (const t of l.totales) {
      const etiqueta = varias ? `Total en ${t.moneda === 'USD' ? 'dólares' : 'pesos'}:` : 'Total:';
      doc.font(FUENTE.seminegrita).fontSize(20).fillColor(primario).text(etiqueta, M, y, { width: CW / 2 });
      doc.text($(t.total, t.moneda), M + CW / 2, y, { width: CW / 2, align: 'right', ...NUM });
      y += 32;
    }
    y += 4;
  }

  // ── Observaciones ──
  const observaciones = (l.observaciones ?? '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (observaciones.length) {
    if (y + 40 > LIMITE) y = nuevaPagina(doc);
    doc.font(FUENTE.seminegrita).fontSize(9.5).fillColor(primario).text('Observaciones', M, y);
    y = doc.y + 4;
    for (const o of observaciones) {
      const alto = doc.font(FUENTE.normal).fontSize(9).heightOfString(o, { width: CW - 12 }) + 3;
      if (y + alto > LIMITE) y = nuevaPagina(doc);
      doc.font(FUENTE.normal).fontSize(9).fillColor(COLORES_PDF.grisTexto).text('•', M, y, { width: 10 });
      doc.fillColor(COLORES_PDF.grafito).text(o, M + 12, y, { width: CW - 12 });
      y += alto;
    }
    y += 8;
  }

  // ── Firma y leyenda ──
  const firma = estilo.firmaTexto?.trim();
  if (firma) {
    if (y + 40 > LIMITE) y = nuevaPagina(doc);
    y += 14;
    doc.font(FUENTE.seminegrita).fontSize(10).fillColor(COLORES_PDF.grafito).text(firma, M + CW - 260, y, { width: 260, align: 'right' });
    y = doc.y + 10;
  }
  if (conPrecios) {
    if (y + 20 > LIMITE) y = nuevaPagina(doc);
    doc.font(FUENTE.normal).fontSize(7.5).fillColor(COLORES_PDF.grisTexto).text('Precios sujetos a modificación.', M, y + 4, { width: CW, align: 'center' });
  }

  // ── Pie: "Generado con faktia" y número de página ──
  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    const yPie = PAGE_H - M + 10;
    dibujarGeneradoCon(doc, M + CW, yPie);
    if (count > 1) doc.font(FUENTE.normal).fontSize(7).fillColor(COLORES_PDF.grisTexto).text(`Página ${i - start + 1} de ${count}`, M, yPie + 2, { lineBreak: false });
  }
  doc.end();
  return fin;
}

function nuevaPagina(doc: PDFKit.PDFDocument): number {
  doc.addPage();
  return M;
}

/** Logo arriba a la izquierda; devuelve dónde termina, o null si no hay o no se puede leer. */
function dibujarLogo(doc: PDFKit.PDFDocument, logo: Buffer | null | undefined, x: number, y: number): number | null {
  if (!logo?.length) return null;
  try {
    // openImage no está en los tipos de pdfkit.
    const img = (doc as unknown as { openImage(b: Buffer): { width: number; height: number } }).openImage(logo);
    const escala = Math.min(170 / img.width, 50 / img.height);
    doc.image(logo, x, y, { fit: [170, 50] });
    return y + img.height * escala;
  } catch {
    return null;
  }
}

/** Foto del material centrada en un cuadrado; si no se puede leer, queda el lugar vacío. */
function dibujarFoto(doc: PDFKit.PDFDocument, foto: Buffer, x: number, y: number) {
  try {
    doc.image(foto, x, y, { fit: [FOTO, FOTO], align: 'center', valign: 'center' });
  } catch {
    // foto ilegible: se omite
  }
}

type Icono = 'domicilio' | 'telefono' | 'email' | 'cuit';

/** Íconos de línea de 11 pt, en gris, con la parte de arriba en `y` (alineados con texto de 9 pt). */
function dibujarIcono(doc: PDFKit.PDFDocument, icono: Icono, x: number, y: number) {
  doc.save();
  doc.translate(x, y).lineWidth(1).lineCap('round').lineJoin('round').strokeColor(COLORES_PDF.grisTexto);
  switch (icono) {
    case 'domicilio':
      doc.path('M5.5 11 C5.5 11 1.5 7 1.5 4.5 A4 4 0 0 1 9.5 4.5 C9.5 7 5.5 11 5.5 11 Z').stroke();
      doc.circle(5.5, 4.5, 1.4).stroke();
      break;
    case 'telefono':
      doc.roundedRect(2.5, 0, 6, 11, 1.2).stroke();
      doc.moveTo(4.8, 9).lineTo(6.2, 9).stroke();
      break;
    case 'email':
      doc.roundedRect(0.5, 1.5, 10, 8, 1).stroke();
      doc.moveTo(1, 2.2).lineTo(5.5, 6).lineTo(10, 2.2).stroke();
      break;
    case 'cuit':
      doc.roundedRect(0.5, 1.5, 10, 8, 1).stroke();
      doc.circle(3.5, 5, 1.3).stroke();
      doc.moveTo(6, 4).lineTo(8.8, 4).moveTo(6, 6.3).lineTo(8.8, 6.3).stroke();
      break;
  }
  doc.restore();
}
