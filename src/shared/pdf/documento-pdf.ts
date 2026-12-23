import { PNG } from 'pngjs';
import PDFDocument from 'pdfkit';
import { COLORES_PDF, dibujarGeneradoCon, FUENTE, registrarFuentes } from './marca-pdf';

/**
 * Layout común de los documentos que no van a ARCA (presupuestos, listados de materiales): encabezado
 * con el logo y los datos de la empresa, título con número y fechas, bloques de datos, tablas (con
 * texto con formato), totales, observaciones, firma y "Generado con faktia" al pie.
 */

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 40;
const CW = PAGE_W - M * 2;
const PIE = 28;
const LOGO = { ancho: 200, alto: 60 };
const HEX = /^#[0-9a-fA-F]{6}$/;
const NUM = { features: ['tnum'] as PDFKit.Mixins.OpenTypeFeatures[] };

/** Tramo de texto con formato (misma forma que el texto de presupuestos). */
export interface TramoPdf {
  texto: string;
  negrita?: boolean;
  cursiva?: boolean;
  subrayado?: boolean;
  /** Color ya resuelto (#RRGGBB). */
  colorHex?: string;
}
export type ParrafoPdf = TramoPdf[];
export type Celda = string | ParrafoPdf[];

export interface ColumnaPdf {
  titulo: string;
  ancho: number; // fracción del ancho útil (las columnas suman 1)
  alinear?: 'left' | 'right' | 'center';
  numero?: boolean;
}

export interface EstiloDocumento {
  colorPrimario?: string;
  logo?: Buffer | null;
  firmaTexto?: string | null;
  /** Texto chico arriba a la derecha bajo el título (ej. "Documento no válido como factura."). */
  leyenda?: string;
}

export interface ParteDocumento {
  nombre: string;
  lineas: string[];
}

export class DocumentoPdf {
  private readonly doc: PDFKit.PDFDocument;
  private readonly chunks: Buffer[] = [];
  private readonly fin: Promise<Buffer>;
  private readonly primario: string;
  y = M;

  constructor(
    private readonly estilo: EstiloDocumento,
    titulo: string,
  ) {
    this.doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: titulo, Producer: 'Faktia' } });
    registrarFuentes(this.doc);
    this.primario = estilo.colorPrimario && HEX.test(estilo.colorPrimario) ? estilo.colorPrimario : '#111827';
    this.fin = new Promise((resolve, reject) => {
      this.doc.on('data', (b: Buffer) => this.chunks.push(b));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
  }

  private get limite() {
    return PAGE_H - M - PIE;
  }

  private nuevaPagina() {
    this.doc.addPage();
    this.y = M;
  }

  /** Asegura `alto` puntos libres; si no entran, pasa de página. */
  espacio(alto: number) {
    if (this.y + alto > this.limite) this.nuevaPagina();
  }

  /** Dibuja el logo arriba a la izquierda y devuelve dónde termina (null si no hay o no se puede leer). */
  private logo(): number | null {
    if (!this.estilo.logo?.length) return null;
    try {
      // openImage no está en los tipos de pdfkit. Las fotos acostadas del celular (EXIF) se dibujan giradas.
      const imagen = (this.doc as unknown as { openImage(b: Buffer): { width: number; height: number; orientation?: number } }).openImage(this.estilo.logo);
      const girada = (imagen.orientation ?? 1) > 4;
      const [ancho, alto] = girada ? [imagen.height, imagen.width] : [imagen.width, imagen.height];
      // Muchos logos vienen con mucho margen vacío alrededor y salían chiquitos: se dibuja solo el dibujo.
      const r = girada ? null : recorteLogo(this.estilo.logo);
      if (!r) {
        this.doc.image(this.estilo.logo, M, this.y, { fit: [LOGO.ancho, LOGO.alto] });
        return this.y + alto * Math.min(LOGO.ancho / ancho, LOGO.alto / alto);
      }
      const escala = Math.min(LOGO.ancho / r.ancho, LOGO.alto / r.alto);
      this.doc.save();
      this.doc.rect(M, this.y, r.ancho * escala, r.alto * escala).clip();
      this.doc.image(this.estilo.logo, M - r.x * escala, this.y - r.y * escala, { width: ancho * escala, height: alto * escala });
      this.doc.restore();
      return this.y + r.alto * escala;
    } catch {
      return null; // logo ilegible: se omite
    }
  }

  /**
   * Título, número y fechas a la derecha. A la izquierda, sin logo, los datos de la empresa; con logo, el
   * logo y el nombre, y los datos van debajo en dos columnas a todo el ancho para no desperdiciar hoja.
   */
  encabezado(emisor: ParteDocumento, titulo: string, numero: string | null, datos: Array<[string, string]>) {
    const d = this.doc;
    const y0 = this.y;
    const mitad = M + CW * 0.56;
    const anchoIzq = mitad - M - 16;
    const finLogo = this.logo();
    d.font(FUENTE.seminegrita).fontSize(11).fillColor(this.primario).text(emisor.nombre, M, finLogo === null ? y0 : finLogo + 8, { width: anchoIzq });
    if (finLogo === null) {
      d.font(FUENTE.normal).fontSize(8).fillColor(COLORES_PDF.grafito);
      for (const l of emisor.lineas) d.text(l, { width: anchoIzq, ...NUM });
    }
    const finIzq = d.y;

    d.font(FUENTE.seminegrita).fontSize(18).fillColor(this.primario).text(titulo, mitad, y0, { width: M + CW - mitad, align: 'right' });
    let ry = d.y + 2;
    if (numero) {
      d.font(FUENTE.seminegrita).fontSize(11).fillColor(COLORES_PDF.grafito).text(`N° ${numero}`, mitad, ry, { width: M + CW - mitad, align: 'right', ...NUM });
      ry = d.y + 2;
    }
    d.font(FUENTE.normal).fontSize(8.5).fillColor(COLORES_PDF.grafito);
    for (const [k, v] of datos) {
      d.text(`${k}: ${v}`, mitad, ry, { width: M + CW - mitad, align: 'right', ...NUM });
      ry = d.y + 1;
    }
    if (this.estilo.leyenda) {
      d.font(FUENTE.normal).fontSize(7).fillColor(COLORES_PDF.grisTexto).text(this.estilo.leyenda, mitad, ry + 3, { width: M + CW - mitad, align: 'right' });
      ry = d.y;
    }
    this.y = Math.max(finIzq, ry);
    if (finLogo !== null) this.enDosColumnas(emisor.lineas);
    this.y += 10;
    d.moveTo(M, this.y).lineTo(M + CW, this.y).lineWidth(1).stroke(this.primario);
    this.y += 14;
  }

  /** Renglones chicos en dos columnas, completando primero la izquierda (mismas columnas que `datos`). */
  private enDosColumnas(todas: string[]) {
    const d = this.doc;
    d.font(FUENTE.normal).fontSize(8);
    const entra = (l: string) => d.widthOfString(l, NUM) <= CW / 2 - 12;
    const lineas = todas.filter(entra);
    const porColumna = Math.ceil(lineas.length / 2);
    this.y += 4;
    for (let i = 0; i < porColumna; i++) {
      let fin = this.y;
      [lineas[i], lineas[i + porColumna]].forEach((l, j) => {
        if (!l) return;
        d.font(FUENTE.normal).fontSize(8).fillColor(COLORES_PDF.grafito).text(l, M + j * (CW / 2), this.y, { width: CW / 2 - 12, ...NUM });
        fin = Math.max(fin, d.y);
      });
      this.y = fin + 1;
    }
    // Las que no entran en media hoja van debajo, a todo el ancho, en lugar de partirse.
    for (const l of todas.filter((x) => !entra(x))) {
      d.font(FUENTE.normal).fontSize(8).fillColor(COLORES_PDF.grafito).text(l, M, this.y, { width: CW, ...NUM });
      this.y = d.y + 1;
    }
  }

  /**
   * Datos en dos columnas de pares etiqueta / valor (cliente, lugar de la obra…). El que no entra en media
   * hoja usa todo el ancho: no se parte en dos renglones si no hace falta.
   */
  datos(pares: Array<[string, string]>) {
    const d = this.doc;
    const media = CW / 2 - 12;
    const entra = ([k, v]: [string, string]) =>
      d.font(FUENTE.seminegrita).fontSize(9).widthOfString(`${k}: `) + d.font(FUENTE.normal).widthOfString(v) <= media;
    const faltan = pares.filter(([, v]) => v);
    while (faltan.length) {
      const primero = faltan.shift()!;
      const renglon = [primero];
      // Al lado va el próximo que entre, para no dejar media hoja vacía.
      const pareja = entra(primero) ? faltan.findIndex(entra) : -1;
      if (pareja >= 0) renglon.push(...faltan.splice(pareja, 1));
      const ancho = entra(primero) ? media : CW;
      const alto = Math.max(...renglon.map(([k, v]) => d.font(FUENTE.seminegrita).fontSize(9).heightOfString(`${k}: ${v}`, { width: CW }))) + 4;
      this.espacio(alto);
      renglon.forEach(([k, v], j) => {
        d.font(FUENTE.seminegrita).fontSize(9).fillColor(COLORES_PDF.grafito).text(`${k}: `, M + j * (CW / 2), this.y, { continued: true, width: ancho })
          .font(FUENTE.normal).text(v);
      });
      this.y += alto;
    }
    this.y += 8;
  }

  /** Título de sección en el color principal. */
  subtitulo(texto: string) {
    this.espacio(30);
    this.doc.font(FUENTE.seminegrita).fontSize(8).fillColor(this.primario).text(texto.toUpperCase(), M, this.y, { characterSpacing: 0.6 });
    this.y = this.doc.y + 4;
  }

  private altoCelda(c: Celda, ancho: number): number {
    const d = this.doc;
    if (typeof c === 'string') return d.font(FUENTE.normal).fontSize(9).heightOfString(c || ' ', { width: ancho });
    // Con formato: se mide con la seminegrita (la más ancha) para no quedarse corto.
    return c.reduce((s, p) => s + d.font(FUENTE.seminegrita).fontSize(9).heightOfString(p.map((t) => t.texto).join('') || ' ', { width: ancho }) + 2, 0);
  }

  private dibujarParrafos(parrafos: ParrafoPdf[], x: number, y: number, ancho: number) {
    const d = this.doc;
    let yy = y;
    for (const p of parrafos) {
      if (!p.length) {
        yy += 6;
        continue;
      }
      p.forEach((t, i) => {
        const fuente = t.negrita ? FUENTE.seminegrita : t.cursiva ? FUENTE.italica : FUENTE.normal;
        d.font(fuente).fontSize(9).fillColor(t.colorHex ?? COLORES_PDF.grafito);
        const opciones = { width: ancho, continued: i < p.length - 1, underline: Boolean(t.subrayado), lineGap: 1 };
        if (i === 0) d.text(t.texto, x, yy, opciones);
        else d.text(t.texto, opciones);
      });
      yy = d.y + 2;
    }
    d.fillColor(COLORES_PDF.grafito);
  }

  /** Tabla con encabezado en el color principal; repite el encabezado al pasar de página. */
  tabla(columnas: ColumnaPdf[], filas: Celda[][]) {
    const d = this.doc;
    const anchos = columnas.map((c) => c.ancho * CW);
    const cabecera = () => {
      let x = M;
      columnas.forEach((c, i) => {
        d.font(FUENTE.seminegrita).fontSize(7).fillColor(this.primario).text(c.titulo.toUpperCase(), x + 4, this.y + 4, { width: anchos[i] - 8, align: c.alinear ?? 'left', characterSpacing: 0.5 });
        x += anchos[i];
      });
      this.y += 16;
      d.moveTo(M, this.y).lineTo(M + CW, this.y).lineWidth(0.75).stroke(this.primario);
    };
    this.espacio(40);
    cabecera();
    for (const fila of filas) {
      const alto = Math.max(20, ...fila.map((c, i) => this.altoCelda(c, anchos[i] - 8) + 10));
      if (this.y + alto > this.limite) {
        this.nuevaPagina();
        cabecera();
      }
      let x = M;
      fila.forEach((c, i) => {
        const col = columnas[i];
        if (typeof c === 'string') {
          d.font(FUENTE.normal).fontSize(9).fillColor(COLORES_PDF.grafito).text(c, x + 4, this.y + 5, { width: anchos[i] - 8, align: col.alinear ?? 'left', ...(col.numero ? NUM : {}) });
        } else {
          this.dibujarParrafos(c, x + 4, this.y + 5, anchos[i] - 8);
        }
        x += anchos[i];
      });
      this.y += alto;
      d.moveTo(M, this.y).lineTo(M + CW, this.y).lineWidth(0.5).stroke(COLORES_PDF.borde);
    }
    this.y += 8;
  }

  /** Renglones de totales alineados a la derecha; el último destacado (o todos, si son totales por moneda). */
  totales(filas: Array<[string, string]>, todosDestacados = false) {
    const d = this.doc;
    this.espacio(filas.length * 18 + 8);
    filas.forEach(([k, v], i) => {
      const ultimo = todosDestacados || i === filas.length - 1;
      d.font(ultimo ? FUENTE.seminegrita : FUENTE.normal).fontSize(ultimo ? 11 : 9).fillColor(ultimo ? this.primario : COLORES_PDF.grafito);
      d.text(k, M, this.y, { width: CW - 130, align: 'right' });
      d.text(v, M + CW - 125, this.y, { width: 125, align: 'right', ...NUM });
      this.y += ultimo ? 20 : 15;
    });
    this.y += 6;
  }

  /** Lista con viñetas (observaciones). Cada ítem es texto plano o párrafos con formato. */
  lista(items: Array<string | ParrafoPdf[]>) {
    const d = this.doc;
    for (const t of items) {
      const alto = typeof t === 'string' ? d.font(FUENTE.normal).fontSize(9).heightOfString(t, { width: CW - 14 }) + 4 : this.altoCelda(t, CW - 14) + 2;
      this.espacio(alto);
      d.font(FUENTE.normal).fontSize(9).fillColor(this.primario).text('•', M, this.y, { width: 10 });
      if (typeof t === 'string') d.fillColor(COLORES_PDF.grafito).text(t, M + 14, this.y, { width: CW - 14 });
      else this.dibujarParrafos(t, M + 14, this.y, CW - 14);
      this.y += alto;
    }
    this.y += 6;
  }

  /** Párrafos con formato a todo el ancho (notas). */
  texto(parrafos: ParrafoPdf[]) {
    const alto = this.altoCelda(parrafos, CW);
    this.espacio(alto + 6);
    this.dibujarParrafos(parrafos, M, this.y, CW);
    this.y += alto + 6;
  }

  /** Firma de la plantilla (ej. "ATTE. ALEXIS NAHUEL HERMAN"), a la derecha. */
  firma() {
    const f = this.estilo.firmaTexto?.trim();
    if (!f) return;
    this.espacio(50);
    this.y += 24;
    this.doc.font(FUENTE.seminegrita).fontSize(10).fillColor(COLORES_PDF.grafito).text(f, M + CW - 260, this.y, { width: 260, align: 'right' });
    this.y = this.doc.y + 8;
  }

  /** Cierra el documento: numera las páginas y pone la marca al pie de cada una. */
  async terminar(): Promise<Buffer> {
    const d = this.doc;
    const { start, count } = d.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      d.switchToPage(i);
      const y = PAGE_H - M + 6;
      dibujarGeneradoCon(d, M + CW, y);
      if (count > 1) d.font(FUENTE.normal).fontSize(7).fillColor(COLORES_PDF.grisTexto).text(`Página ${i - start + 1} de ${count}`, M, y + 2, { lineBreak: false });
    }
    d.end();
    return this.fin;
  }
}

/**
 * La parte con dibujo de un logo PNG, sin el margen transparente o blanco de alrededor. `null` si no es
 * PNG, no se puede leer o no tiene margen que valga la pena sacar.
 */
export function recorteLogo(logo: Buffer): { x: number; y: number; ancho: number; alto: number } | null {
  if (logo.length < 8 || logo.readUInt32BE(0) !== 0x89504e47) return null;
  let png: PNG;
  try {
    png = PNG.sync.read(logo);
  } catch {
    return null;
  }
  const { width, height, data } = png;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const vacio = data[i + 3] < 16 || (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245);
      if (vacio) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null; // todo vacío
  const ancho = x1 - x0 + 1;
  const alto = y1 - y0 + 1;
  // Si el margen es mínimo, se dibuja como está.
  if (ancho * alto > width * height * 0.9) return null;
  return { x: x0, y: y0, ancho, alto };
}
