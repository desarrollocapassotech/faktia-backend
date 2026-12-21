import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { filaContable, formatearCuit, libroContable, type ComprobanteExportable } from './exportacion-contable';

const d = (v: string) => new Prisma.Decimal(v);

function comprobante(extra: Partial<ComprobanteExportable> = {}): ComprobanteExportable {
  return {
    tipo: 'FACTURA_C',
    estado: 'EMITIDO',
    numero: 7,
    fechaEmision: new Date('2026-12-01T00:00:00Z'),
    moneda: 'ARS',
    cotizacion: d('1'),
    importeNetoGravado: d('0'),
    importeNoGravado: d('0'),
    importeExento: d('0'),
    importeIva: d('0'),
    importeTributos: d('0'),
    importeTotal: d('24450'),
    cae: '76123456789012',
    caeVencimiento: new Date('2026-12-11T00:00:00Z'),
    emisorSnapshot: { razonSocial: 'Empresa SA', cuit: '20111111112', cuitArca: '20111111112' },
    receptorSnapshot: { razonSocial: 'Cliente SRL', tipoDocumento: 'CUIT', numeroDocumento: '30668346908', condicionIva: 'IVA Responsable Inscripto' },
    puntoVenta: { numero: 2 },
    asociado: null,
    ...extra,
  };
}

describe('Excel para el contador', () => {
  it('formatea el CUIT con guiones', () => {
    expect(formatearCuit('20111111112')).toBe('20-11111111-2');
    expect(formatearCuit('123')).toBe('123');
  });

  it('una factura: CUIT emisor informado a ARCA, receptor, importes y CAE', () => {
    expect(filaContable(comprobante())).toMatchObject({
      fecha: '2026-12-01',
      comprobante: 'Factura C',
      codigoArca: 11,
      puntoVenta: 2,
      numero: 7,
      cuitEmisor: '20-11111111-2',
      emisor: 'Empresa SA',
      docReceptor: '30668346908',
      receptor: 'Cliente SRL',
      total: '24450.00',
      totalPesosConSigno: '24450.00',
      cae: '76123456789012',
      vencimientoCae: '2026-12-11',
      estado: 'Emitido',
      asociado: '',
    });
  });

  it('una nota de crédito resta y muestra la factura que compensa', () => {
    const nc = comprobante({
      tipo: 'NOTA_CREDITO_C',
      numero: 3,
      asociado: { tipo: 'FACTURA_C', numero: 7, puntoVenta: { numero: 2 } },
    });
    expect(filaContable(nc)).toMatchObject({ comprobante: 'Nota de crédito C', codigoArca: 13, totalPesosConSigno: '-24450.00', asociado: 'Factura C 00002-00000007' });
  });

  it('una factura anulada figura como emitida ante ARCA y compensada', () => {
    expect(filaContable(comprobante({ estado: 'ANULADO' })).estado).toBe('Anulado con nota de crédito');
  });

  it('en dólares, el total en pesos usa la cotización', () => {
    expect(filaContable(comprobante({ moneda: 'USD', cotizacion: d('1050.5'), importeTotal: d('100') })).totalPesosConSigno).toBe('105050.00');
  });

  it('arma un xlsx con encabezados y los importes como números', async () => {
    const buffer = await libroContable([filaContable(comprobante())], 'Prueba');
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(buffer as unknown as ArrayBuffer);
    const hoja = libro.getWorksheet('Comprobantes')!;
    expect(hoja.getRow(1).getCell(6).value).toBe('CUIT emisor');
    expect(hoja.getRow(2).getCell(6).value).toBe('20-11111111-2');
    expect(hoja.getRow(2).getCell(19).value).toBe(24450);
  });
});
