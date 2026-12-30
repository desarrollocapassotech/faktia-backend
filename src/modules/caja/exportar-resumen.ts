import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { DocumentoPdf, type EstiloDocumento, type ParteDocumento } from '../../shared/pdf/documento-pdf';
import type { Categoria, Medio, ResumenCaja, Turno } from './domain/caja';

/**
 * El resumen de la caja para llevárselo: Excel (para el contador o para hacer cuentas) y PDF (para
 * imprimir o mandar). Mismos números que la pantalla.
 */

export interface PorNombre {
  nombre: string;
  total: string;
  cantidad: number;
}

export interface ResumenExportable extends ResumenCaja {
  desde: string;
  hasta: string;
  pagosPorProveedor: PorNombre[];
  repartosPorCliente: PorNombre[];
}

/** Un renglón de la caja tal como sale en la hoja "Movimientos". */
export interface MovimientoExportable {
  fecha: string;
  turno: Turno;
  tipo: 'INGRESO' | 'EGRESO';
  categoria: Categoria;
  medio: Medio;
  importe: string;
  detalle: string;
  quien: string;
  cargadoPor: string;
}

/** Lo más que entra en una exportación: con más, hay que acotar las fechas. */
export const MAX_MOVIMIENTOS_EXPORTACION = 20000;

export const TEXTO_TURNO: Record<Turno, string> = { MANANA: 'Mañana', TARDE: 'Tarde' };
export const TEXTO_CATEGORIA: Record<Categoria, string> = {
  MOSTRADOR: 'Mostrador',
  TRANSFERENCIA: 'Transferencia',
  REPARTO: 'Reparto',
  OTRO: 'Otro',
  GASTO: 'Gasto',
  PAGO_PROVEEDOR: 'Pago a proveedor',
};
const PLURAL_INGRESO = { MOSTRADOR: 'Mostrador', REPARTO: 'Repartos', OTRO: 'Otros ingresos' } as const;
const PLURAL_EGRESO = { GASTO: 'Gastos', PAGO_PROVEEDOR: 'Pagos a proveedores' } as const;
export const TEXTO_MEDIO: Record<Medio, string> = { EFECTIVO: 'Efectivo', TRANSFERENCIA: 'Transferencia', CHEQUE: 'Cheque', OTRO: 'Otro' };
const PLURAL_MEDIO: Record<Medio, string> = { EFECTIVO: 'Efectivo', TRANSFERENCIA: 'Transferencias', CHEQUE: 'Cheques', OTRO: 'Otros medios' };

const fechaAr = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}/${ymd.slice(0, 4)}`;
const pesos = (v: string) => `$ ${new Intl.NumberFormat('es-AR', { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(Number(v))}`;
const neto = (t: { ingresos: string; egresos: string }) => new Decimal(t.ingresos).minus(t.egresos).toFixed(2);
export const periodoTexto = (desde: string, hasta: string) => (desde === hasta ? `El ${fechaAr(desde)}` : `Del ${fechaAr(desde)} al ${fechaAr(hasta)}`);
const conMovimientos = (medio: Medio, r: ResumenCaja) => medio !== 'OTRO' || Number(r.ingresosPorMedio.OTRO) > 0;

// ───────────────────────────── Excel ─────────────────────────────

const FORMATO_PESOS = '#,##0.00';
const fechaExcel = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

function hojaConTitulos(libro: ExcelJS.Workbook, nombre: string, columnas: Array<{ titulo: string; ancho: number; pesos?: boolean; fecha?: boolean }>) {
  const hoja = libro.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
  hoja.columns = columnas.map((c) => ({ header: c.titulo, width: c.ancho }));
  hoja.getRow(1).font = { bold: true };
  columnas.forEach((c, i) => {
    if (c.pesos) hoja.getColumn(i + 1).numFmt = FORMATO_PESOS;
    if (c.fecha) hoja.getColumn(i + 1).numFmt = 'dd/mm/yyyy';
  });
  return hoja;
}

export async function excelResumen(r: ResumenExportable, movimientos: MovimientoExportable[], empresa: string): Promise<Buffer> {
  const libro = new ExcelJS.Workbook();
  libro.creator = 'Faktia';

  // Resumen: los mismos bloques que la pantalla, uno debajo del otro.
  const resumen = libro.addWorksheet('Resumen');
  resumen.columns = [{ width: 32 }, { width: 18 }, { width: 12 }];
  const titulo = (texto: string) => {
    resumen.addRow([]);
    resumen.addRow([texto]).font = { bold: true };
  };
  const fila = (texto: string, valor: string, cantidad?: number) => {
    const f = resumen.addRow(cantidad === undefined ? [texto, Number(valor)] : [texto, Number(valor), cantidad]);
    f.getCell(2).numFmt = FORMATO_PESOS;
  };
  resumen.addRow([`Caja de ${empresa}`]).font = { bold: true, size: 14 };
  resumen.addRow([periodoTexto(r.desde, r.hasta)]);
  titulo('Totales');
  fila('Entró', r.ingresos);
  fila('Salió', r.egresos);
  fila('Quedó', r.saldo);
  titulo('De dónde entró');
  for (const [c, texto] of Object.entries(PLURAL_INGRESO)) fila(texto, r.ingresosPorCategoria[c as keyof typeof PLURAL_INGRESO]);
  titulo('Cómo entró');
  for (const m of Object.keys(PLURAL_MEDIO) as Medio[]) if (conMovimientos(m, r)) fila(PLURAL_MEDIO[m], r.ingresosPorMedio[m]);
  titulo('En qué se fue');
  for (const [c, texto] of Object.entries(PLURAL_EGRESO)) fila(texto, r.egresosPorCategoria[c as keyof typeof PLURAL_EGRESO]);
  titulo('Por turno (lo que quedó)');
  for (const t of ['MANANA', 'TARDE'] as Turno[]) fila(TEXTO_TURNO[t], r.porTurno[t].saldo);
  if (r.pagosPorProveedor.length) {
    titulo('Pagos a proveedores');
    for (const p of r.pagosPorProveedor) fila(p.nombre, p.total, p.cantidad);
  }
  if (r.repartosPorCliente.length) {
    titulo('Repartos por cliente');
    for (const c of r.repartosPorCliente) fila(c.nombre, c.total, c.cantidad);
  }

  const dias = hojaConTitulos(libro, 'Día por día', [
    { titulo: 'Día', ancho: 12, fecha: true },
    { titulo: 'Entró', ancho: 16, pesos: true },
    { titulo: 'Salió', ancho: 16, pesos: true },
    { titulo: 'Quedó mañana', ancho: 16, pesos: true },
    { titulo: 'Quedó tarde', ancho: 16, pesos: true },
    { titulo: 'Quedó', ancho: 16, pesos: true },
  ]);
  for (const d of r.porDia) dias.addRow([fechaExcel(d.fecha), Number(d.ingresos), Number(d.egresos), Number(neto(d.porTurno.MANANA)), Number(neto(d.porTurno.TARDE)), Number(d.saldo)]);

  const lista = hojaConTitulos(libro, 'Movimientos', [
    { titulo: 'Día', ancho: 12, fecha: true },
    { titulo: 'Turno', ancho: 10 },
    { titulo: 'Tipo', ancho: 10 },
    { titulo: 'Qué fue', ancho: 18 },
    { titulo: 'Cómo', ancho: 14 },
    { titulo: 'Importe', ancho: 16, pesos: true },
    { titulo: 'Detalle', ancho: 36 },
    { titulo: 'Proveedor o cliente', ancho: 28 },
    { titulo: 'Cargó', ancho: 20 },
  ]);
  for (const m of movimientos) {
    lista.addRow([
      fechaExcel(m.fecha),
      TEXTO_TURNO[m.turno],
      m.tipo === 'INGRESO' ? 'Ingreso' : 'Egreso',
      TEXTO_CATEGORIA[m.categoria],
      TEXTO_MEDIO[m.medio],
      // Los egresos en negativo: así la columna suma lo que quedó.
      Number(m.tipo === 'EGRESO' ? `-${m.importe}` : m.importe),
      m.detalle,
      m.quien,
      m.cargadoPor,
    ]);
  }

  return Buffer.from(await libro.xlsx.writeBuffer());
}

// ───────────────────────────── PDF ─────────────────────────────

export async function pdfResumen(r: ResumenExportable, emisor: ParteDocumento, estilo: Omit<EstiloDocumento, 'leyenda' | 'firmaTexto'>): Promise<Buffer> {
  const doc = new DocumentoPdf(estilo, 'Resumen de caja');
  doc.encabezado(emisor, 'RESUMEN DE CAJA', null, [['Período', periodoTexto(r.desde, r.hasta).replace(/^El /, '')]]);
  doc.totales(
    [
      ['Entró', pesos(r.ingresos)],
      ['Salió', pesos(r.egresos)],
      ['Quedó', pesos(r.saldo)],
    ],
    false,
  );

  const dosColumnas = (titulo: string, filas: Array<[string, string]>) => {
    doc.subtitulo(titulo);
    doc.tabla(
      [
        { titulo: 'Concepto', ancho: 0.7 },
        { titulo: 'Importe', ancho: 0.3, alinear: 'right', numero: true },
      ],
      filas,
    );
  };
  dosColumnas(
    'De dónde entró',
    Object.entries(PLURAL_INGRESO).map(([c, texto]) => [texto, pesos(r.ingresosPorCategoria[c as keyof typeof PLURAL_INGRESO])]),
  );
  dosColumnas(
    'Cómo entró',
    (Object.keys(PLURAL_MEDIO) as Medio[]).filter((m) => conMovimientos(m, r)).map((m) => [PLURAL_MEDIO[m], pesos(r.ingresosPorMedio[m])]),
  );
  dosColumnas(
    'En qué se fue',
    Object.entries(PLURAL_EGRESO).map(([c, texto]) => [texto, pesos(r.egresosPorCategoria[c as keyof typeof PLURAL_EGRESO])]),
  );
  dosColumnas(
    'Por turno (lo que quedó)',
    (['MANANA', 'TARDE'] as Turno[]).map((t) => [TEXTO_TURNO[t], pesos(r.porTurno[t].saldo)]),
  );

  const porNombre = (titulo: string, columna: string, filas: PorNombre[]) => {
    if (!filas.length) return;
    doc.subtitulo(titulo);
    doc.tabla(
      [
        { titulo: columna, ancho: 0.58 },
        { titulo: 'Cantidad', ancho: 0.14, alinear: 'right', numero: true },
        { titulo: 'Total', ancho: 0.28, alinear: 'right', numero: true },
      ],
      filas.map((f) => [f.nombre, String(f.cantidad), pesos(f.total)]),
    );
  };
  porNombre('Pagos a proveedores', 'Proveedor', r.pagosPorProveedor);
  porNombre('Repartos por cliente', 'Cliente', r.repartosPorCliente);

  if (r.porDia.length) {
    doc.subtitulo('Día por día');
    doc.tabla(
      [
        { titulo: 'Día', ancho: 0.15, numero: true },
        { titulo: 'Entró', ancho: 0.17, alinear: 'right', numero: true },
        { titulo: 'Salió', ancho: 0.17, alinear: 'right', numero: true },
        { titulo: 'Quedó mañana', ancho: 0.17, alinear: 'right', numero: true },
        { titulo: 'Quedó tarde', ancho: 0.17, alinear: 'right', numero: true },
        { titulo: 'Quedó', ancho: 0.17, alinear: 'right', numero: true },
      ],
      [...r.porDia]
        .reverse()
        .map((d) => [fechaAr(d.fecha), pesos(d.ingresos), pesos(d.egresos), pesos(neto(d.porTurno.MANANA)), pesos(neto(d.porTurno.TARDE)), pesos(d.saldo)]),
    );
  }
  return doc.terminar();
}
