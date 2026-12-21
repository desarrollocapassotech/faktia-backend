import type { EstadoComprobante, Moneda, Prisma, TipoComprobante } from '@prisma/client';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { TIPOS_COMPROBANTE } from './domain/codigos';

/** Lo que se usa de los snapshots que guarda la emisión (ver `EmisorSnapshot` y `ReceptorSnapshot`). */
interface EmisorGuardado {
  razonSocial?: string;
  cuit?: string;
  cuitArca?: string;
}
interface ReceptorGuardado {
  razonSocial?: string;
  tipoDocumento?: string;
  numeroDocumento?: string;
  condicionIva?: string;
}

/** Lo que se lee de cada comprobante para el Excel del contador. */
export const SELECT_EXPORTACION = {
  tipo: true,
  estado: true,
  numero: true,
  fechaEmision: true,
  moneda: true,
  cotizacion: true,
  importeNetoGravado: true,
  importeNoGravado: true,
  importeExento: true,
  importeIva: true,
  importeTributos: true,
  importeTotal: true,
  cae: true,
  caeVencimiento: true,
  emisorSnapshot: true,
  receptorSnapshot: true,
  puntoVenta: { select: { numero: true } },
  asociado: { select: { tipo: true, numero: true, puntoVenta: { select: { numero: true } } } },
} satisfies Prisma.ComprobanteSelect;

export type ComprobanteExportable = Prisma.ComprobanteGetPayload<{ select: typeof SELECT_EXPORTACION }>;

/** Lo más que se exporta de una vez: con más, hay que acotar las fechas. */
export const MAX_FILAS_EXPORTACION = 5000;

export interface FilaContable {
  fecha: string; // YYYY-MM-DD
  comprobante: string; // "Factura C"
  codigoArca: number;
  puntoVenta: number;
  numero: number;
  cuitEmisor: string;
  emisor: string;
  tipoDocReceptor: string;
  docReceptor: string;
  receptor: string;
  condicionIvaReceptor: string;
  moneda: Moneda;
  cotizacion: string;
  netoGravado: string;
  noGravado: string;
  exento: string;
  iva: string;
  tributos: string;
  total: string;
  /** Total × cotización, con signo: las notas de crédito restan. */
  totalPesosConSigno: string;
  cae: string;
  vencimientoCae: string;
  estado: string;
  asociado: string;
}

const NOMBRE_TIPO: Record<'FACTURA' | 'NOTA_DEBITO' | 'NOTA_CREDITO', string> = {
  FACTURA: 'Factura',
  NOTA_DEBITO: 'Nota de débito',
  NOTA_CREDITO: 'Nota de crédito',
};

const ESTADO_EXPORTADO: Partial<Record<EstadoComprobante, string>> = {
  EMITIDO: 'Emitido',
  ANULADO: 'Anulado con nota de crédito',
};

function nombreTipo(tipo: TipoComprobante): string {
  const t = TIPOS_COMPROBANTE[tipo];
  return `${NOMBRE_TIPO[t.clase]} ${t.letra}`;
}

/** "20-12345678-9"; si no tiene 11 dígitos, tal cual. */
export function formatearCuit(cuit: string): string {
  const d = cuit.replace(/\D/g, '');
  return d.length === 11 ? `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}` : cuit;
}

function numeroCompleto(pv: number, numero: number): string {
  return `${String(pv).padStart(5, '0')}-${String(numero).padStart(8, '0')}`;
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
const dos = (v: Prisma.Decimal) => new Decimal(v.toString()).toFixed(2);

/**
 * Una fila por comprobante autorizado. El CUIT emisor es el que se informó a ARCA (el de la empresa
 * al emitir), no el de hoy.
 */
export function filaContable(c: ComprobanteExportable): FilaContable {
  const emisor = (c.emisorSnapshot ?? {}) as EmisorGuardado;
  const receptor = (c.receptorSnapshot ?? {}) as ReceptorGuardado;
  const clase = TIPOS_COMPROBANTE[c.tipo].clase;
  const total = new Decimal(c.importeTotal.toString());
  const enPesos = total.times(c.cotizacion.toString()).toDecimalPlaces(2);
  return {
    fecha: ymd(c.fechaEmision),
    comprobante: nombreTipo(c.tipo),
    codigoArca: TIPOS_COMPROBANTE[c.tipo].codigo,
    puntoVenta: c.puntoVenta.numero,
    numero: c.numero ?? 0,
    cuitEmisor: formatearCuit(emisor.cuitArca ?? emisor.cuit ?? ''),
    emisor: emisor.razonSocial ?? '',
    tipoDocReceptor: receptor.tipoDocumento ?? '',
    docReceptor: receptor.numeroDocumento ?? '',
    receptor: receptor.razonSocial ?? '',
    condicionIvaReceptor: receptor.condicionIva ?? '',
    moneda: c.moneda,
    cotizacion: new Decimal(c.cotizacion.toString()).toString(),
    netoGravado: dos(c.importeNetoGravado),
    noGravado: dos(c.importeNoGravado),
    exento: dos(c.importeExento),
    iva: dos(c.importeIva),
    tributos: dos(c.importeTributos),
    total: total.toFixed(2),
    totalPesosConSigno: (clase === 'NOTA_CREDITO' ? enPesos.negated() : enPesos).toFixed(2),
    cae: c.cae ?? '',
    vencimientoCae: ymd(c.caeVencimiento),
    estado: ESTADO_EXPORTADO[c.estado] ?? c.estado,
    asociado:
      c.asociado && c.asociado.numero !== null
        ? `${nombreTipo(c.asociado.tipo)} ${numeroCompleto(c.asociado.puntoVenta.numero, c.asociado.numero)}`
        : '',
  };
}

type Columna = { titulo: string; clave: keyof FilaContable; ancho: number; tipo?: 'importe' | 'fecha' | 'entero' };

const COLUMNAS: Columna[] = [
  { titulo: 'Fecha', clave: 'fecha', ancho: 12, tipo: 'fecha' },
  { titulo: 'Comprobante', clave: 'comprobante', ancho: 18 },
  { titulo: 'Código ARCA', clave: 'codigoArca', ancho: 8, tipo: 'entero' },
  { titulo: 'Punto de venta', clave: 'puntoVenta', ancho: 9, tipo: 'entero' },
  { titulo: 'Número', clave: 'numero', ancho: 10, tipo: 'entero' },
  { titulo: 'CUIT emisor', clave: 'cuitEmisor', ancho: 15 },
  { titulo: 'Emisor', clave: 'emisor', ancho: 28 },
  { titulo: 'Tipo doc. receptor', clave: 'tipoDocReceptor', ancho: 10 },
  { titulo: 'Doc. receptor', clave: 'docReceptor', ancho: 14 },
  { titulo: 'Receptor', clave: 'receptor', ancho: 32 },
  { titulo: 'Condición IVA receptor', clave: 'condicionIvaReceptor', ancho: 24 },
  { titulo: 'Moneda', clave: 'moneda', ancho: 7 },
  { titulo: 'Cotización', clave: 'cotizacion', ancho: 10, tipo: 'importe' },
  { titulo: 'Neto gravado', clave: 'netoGravado', ancho: 14, tipo: 'importe' },
  { titulo: 'No gravado', clave: 'noGravado', ancho: 12, tipo: 'importe' },
  { titulo: 'Exento', clave: 'exento', ancho: 12, tipo: 'importe' },
  { titulo: 'IVA', clave: 'iva', ancho: 12, tipo: 'importe' },
  { titulo: 'Otros tributos', clave: 'tributos', ancho: 12, tipo: 'importe' },
  { titulo: 'Total', clave: 'total', ancho: 14, tipo: 'importe' },
  { titulo: 'Total en pesos (NC restan)', clave: 'totalPesosConSigno', ancho: 16, tipo: 'importe' },
  { titulo: 'CAE', clave: 'cae', ancho: 16 },
  { titulo: 'Vto. CAE', clave: 'vencimientoCae', ancho: 12, tipo: 'fecha' },
  { titulo: 'Estado en Faktia', clave: 'estado', ancho: 24 },
  { titulo: 'Comprobante asociado', clave: 'asociado', ancho: 26 },
];

/** Fecha sin hora para Excel: medianoche UTC, que Excel muestra como ese día. */
function fechaExcel(ymdTexto: string): Date | null {
  return ymdTexto ? new Date(`${ymdTexto}T00:00:00Z`) : null;
}

/**
 * Excel con los comprobantes autorizados por ARCA, para el contador. Los importes van como números
 * (para sumar en Excel); se calculan como texto decimal y se convierten recién al escribir la celda.
 */
export async function libroContable(filas: FilaContable[], titulo: string): Promise<Buffer> {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Faktia';
  const hoja = libro.addWorksheet('Comprobantes', { views: [{ state: 'frozen', ySplit: 1 }] });
  hoja.columns = COLUMNAS.map((c) => ({ header: c.titulo, key: c.clave, width: c.ancho }));
  hoja.getRow(1).font = { bold: true };
  for (const f of filas) {
    const valores: Record<string, unknown> = {};
    for (const c of COLUMNAS) {
      const v = f[c.clave];
      valores[c.clave] = c.tipo === 'importe' ? Number(v) : c.tipo === 'fecha' ? fechaExcel(String(v)) : v;
    }
    hoja.addRow(valores);
  }
  COLUMNAS.forEach((c, i) => {
    const col = hoja.getColumn(i + 1);
    if (c.tipo === 'importe') col.numFmt = c.clave === 'cotizacion' ? '#,##0.000000' : '#,##0.00';
    if (c.tipo === 'fecha') col.numFmt = 'dd/mm/yyyy';
  });
  if (filas.length > 0) hoja.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNAS.length } };
  libro.title = titulo;
  return Buffer.from(await libro.xlsx.writeBuffer());
}
