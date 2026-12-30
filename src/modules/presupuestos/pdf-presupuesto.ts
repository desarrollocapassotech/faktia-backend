import { DocumentoPdf, type EstiloDocumento, type ParrafoPdf } from '../../shared/pdf/documento-pdf';
import { parsearFormato } from './domain/formato';
import { acordadoDesdePresupuesto, importesPlanPagos, metrosCuadrados, type PartePlanPagos, type Superficie } from './domain/presupuesto';

/** Lo que el PDF necesita de un presupuesto (la vista del servicio). */
export interface PresupuestoParaPdf {
  /** null: vista previa de uno que todavía no se guardó (el número se asigna al guardar). */
  numero: string | null;
  fecha: string;
  fechaVencimiento: string;
  titulo: string | null;
  lugar: string | null;
  moneda: 'ARS' | 'USD';
  formaCotizar: 'POR_ITEM' | 'GLOBAL' | 'SUPERFICIE';
  superficie: Superficie | null;
  ivaModo: 'SIN_IVA' | 'NO_INCLUYE' | 'DISCRIMINADO';
  alicuotaIva: string;
  subtotal: string;
  iva: string;
  total: string;
  observaciones: Array<{ texto: string; valor?: string }>;
  notas: string | null;
  /** Forma de pago en porcentajes (vacía: no sale). */
  planPagos?: PartePlanPagos[];
  cliente: { razonSocial: string; documento: string | null; domicilio: string | null };
  emisor: {
    nombre: string;
    cuit: string | null;
    domicilio: string | null;
    telefono: string | null;
    email: string | null;
    ingresosBrutos: string | null;
    inicioActividades: string | null;
    condicionIva: string | null;
  };
  items: Array<{ cantidad: string | null; descripcion: string; importe: string | null }>;
}

const CONDICION_IVA: Record<string, string> = {
  RESPONSABLE_INSCRIPTO: 'IVA Responsable Inscripto',
  EXENTO: 'IVA Exento',
  MONOTRIBUTO: 'Responsable Monotributo',
};

const fechaAr = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
const numero = (v: string, decimales = 2) => new Intl.NumberFormat('es-AR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(Number(v));
const cuit = (c: string) => (/^\d{11}$/.test(c) ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : c);

/** Texto con formato del presupuesto → párrafos para el PDF (colores de la paleta). */
export function aParrafosPdf(html: string): ParrafoPdf[] {
  return parsearFormato(html).map((p) => p.map((t) => ({ texto: t.texto, negrita: t.negrita, cursiva: t.cursiva, subrayado: t.subrayado, colorHex: t.color })));
}

/** Observación del catálogo con su valor: "Plazo de obra: {valor}." + "120 días hábiles". */
export function textoObservacion(o: { texto: string; valor?: string }): string {
  if (o.texto.includes('{valor}')) return o.texto.replace('{valor}', o.valor?.trim() || '…');
  return o.valor ? `${o.texto} ${o.valor}` : o.texto;
}

const conEtiquetas = (t: string) => /<[a-z!/]/i.test(t);
const escaparHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Observación para el PDF: texto plano si ni el texto ni el valor tienen formato (como antes); si alguno
 * lo tiene, un párrafo con los tramos de los dos.
 */
export function observacionParaPdf(o: { texto: string; valor?: string }): string | ParrafoPdf[] {
  if (!conEtiquetas(o.texto) && !conEtiquetas(o.valor ?? '')) return textoObservacion(o);
  const html = (t: string) => (conEtiquetas(t) ? t : escaparHtml(t));
  return aParrafosPdf(textoObservacion({ texto: html(o.texto), valor: o.valor === undefined ? undefined : html(o.valor) }));
}

export async function generarPdfPresupuesto(p: PresupuestoParaPdf, estilo: Omit<EstiloDocumento, 'leyenda'>, etiquetaProyecto: string, vistaPrevia = false): Promise<Buffer> {
  // Importes sin ",00" cuando no hay centavos.
  const $ = (v: string) => `${p.moneda === 'USD' ? 'US$' : '$'} ${numero(v, Number(v) % 1 ? 2 : 0)}`;
  const doc = new DocumentoPdf(
    { ...estilo, leyenda: vistaPrevia ? 'Vista previa, sin guardar. No válido como factura.' : 'Presupuesto. No válido como factura.' },
    p.numero ? `Presupuesto ${p.numero}` : 'Vista previa del presupuesto',
  );
  const e = p.emisor;
  doc.encabezado(
    {
      nombre: e.nombre,
      lineas: [
        e.cuit ? `CUIT ${cuit(e.cuit)}` : '',
        e.domicilio ?? '',
        e.telefono ? `Tel. ${e.telefono}` : '',
        e.email ?? '',
        e.ingresosBrutos ? `Ingresos Brutos: ${e.ingresosBrutos}` : '',
        e.inicioActividades ? `Inicio de actividades: ${fechaAr(e.inicioActividades)}` : '',
        e.condicionIva ? (CONDICION_IVA[e.condicionIva] ?? '') : '',
      ].filter(Boolean),
    },
    'PRESUPUESTO',
    p.numero,
    [
      ['Fecha', fechaAr(p.fecha)],
      ['Válido hasta', fechaAr(p.fechaVencimiento)],
    ],
  );
  doc.datos([
    ['Cliente', p.cliente.razonSocial],
    ['Documento', p.cliente.documento ?? ''],
    ['Domicilio', p.cliente.domicilio ?? ''],
    [etiquetaProyecto, [p.titulo, p.lugar].filter(Boolean).join(' · ')],
  ]);

  const porItem = p.formaCotizar === 'POR_ITEM';
  if (p.items.length) {
    // Las medidas ("5 x 15 m = 75 m²") necesitan más lugar que un número suelto.
    const anchoCant = p.items.some((i) => (i.cantidad ?? '').length > 10) ? 0.2 : 0.1;
    doc.tabla(
      porItem
        ? [
            { titulo: 'Cant.', ancho: anchoCant, alinear: 'center', numero: true },
            { titulo: 'Descripción', ancho: 0.78 - anchoCant },
            { titulo: 'Importe', ancho: 0.22, alinear: 'right', numero: true },
          ]
        : [
            { titulo: 'Cant.', ancho: anchoCant, alinear: 'center', numero: true },
            { titulo: 'Descripción', ancho: 1 - anchoCant },
          ],
      p.items.map((i) => (porItem ? [i.cantidad ?? '', aParrafosPdf(i.descripcion), i.importe ? $(i.importe) : 'Incluido'] : [i.cantidad ?? '', aParrafosPdf(i.descripcion)])),
    );
  }

  if (p.formaCotizar === 'SUPERFICIE' && p.superficie) {
    const s = p.superficie;
    const m2 = metrosCuadrados(s);
    doc.subtitulo('Superficie');
    doc.datos([
      ['Ancho', s.ancho ? `${numero(s.ancho)} m` : ''],
      ['Largo', s.largo ? `${numero(s.largo)} m` : ''],
      ['Altura lateral', s.alturaLateral ? `${numero(s.alturaLateral)} m` : ''],
      ['Altura en cumbrera', s.alturaCumbrera ? `${numero(s.alturaCumbrera)} m` : ''],
      ['Metros cuadrados a cubrir', m2 ? `${numero(m2.toString())} m²` : ''],
      ['Precio por m²', s.precioMetroCuadrado ? $(s.precioMetroCuadrado) : ''],
    ]);
  }

  const filas: Array<[string, string]> = [];
  if (p.ivaModo === 'DISCRIMINADO') {
    filas.push(['Subtotal', $(p.subtotal)], [`IVA ${numero(p.alicuotaIva, p.alicuotaIva.includes('.') ? 1 : 0)}%`, $(p.iva)], ['Total con IVA', $(p.total)]);
  } else {
    filas.push([p.ivaModo === 'NO_INCLUYE' ? 'Total (no incluye IVA)' : 'Total', $(p.total)]);
  }
  doc.totales(filas);

  if (p.notas) doc.texto(aParrafosPdf(p.notas));
  if (p.planPagos?.length) {
    const base = acordadoDesdePresupuesto({ ivaModo: p.ivaModo, subtotal: p.subtotal, total: p.total }).montoAcordado;
    doc.subtitulo('Forma de pago');
    doc.lista(importesPlanPagos(p.planPagos, base).map((pp) => `${pp.descripcion}: ${numero(pp.porcentaje, Number.isInteger(Number(pp.porcentaje)) ? 0 : 2)}%${Number(base) > 0 ? ` (${$(pp.importe)})` : ''}`));
  }
  const observaciones = [...(p.ivaModo === 'NO_INCLUYE' ? ['Los precios no incluyen IVA.'] : []), ...p.observaciones.map(observacionParaPdf)];
  if (observaciones.length) {
    doc.subtitulo('Observaciones');
    doc.lista(observaciones);
  }
  doc.firma();
  return doc.terminar();
}
