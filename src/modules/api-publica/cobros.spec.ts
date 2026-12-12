import { armarCobro, claveCobro, CobroInvalidoError, cobroPublico, descripcionComprobante, referenciaDeClave, type ComprobanteParaCobro } from './cobros';
import type { RegistrarCobroApiDto } from './dto/api-publica.dto';

const factura = (o: Partial<ComprobanteParaCobro> = {}): ComprobanteParaCobro => ({
  id: 'f1',
  tipo: 'FACTURA_A',
  numero: 12,
  estado: 'EMITIDO',
  clienteId: 'c1',
  moneda: 'ARS',
  importeTotal: '1210.00',
  puntoVenta: { numero: 1 },
  cliente: { razonSocial: 'Cliente SA', tipoDocumento: 'CUIT', numeroDocumento: '30712345678', domicilio: 'Calle 1' },
  ...o,
});

const cobro = (o: Partial<RegistrarCobroApiDto> = {}): RegistrarCobroApiDto => ({
  referenciaExterna: 'cc-cobro-1',
  fecha: '2026-12-12',
  moneda: 'ARS',
  total: '1210',
  comprobantes: [{ comprobanteId: 'f1', importe: '1210' }],
  ...o,
});

const error = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CobroInvalidoError);
    return (e as Error).message;
  }
  throw new Error('no lanzó');
};

describe('armarCobro', () => {
  it('arma un recibo de cobro sin número, imputado a la factura y con los datos del cliente', () => {
    const { recibo, extras } = armarCobro(cobro({ medioPago: ' Transferencia ' }), [factura()], 'TRACKER:cc-cobro-1');
    expect(recibo).toEqual({
      tipo: 'COBRO',
      fecha: '2026-12-12',
      moneda: 'ARS',
      total: '1210.00',
      clienteId: 'c1',
      contraparte: { nombre: 'Cliente SA', documento: 'CUIT 30-71234567-8', domicilio: 'Calle 1' },
      items: [{ descripcion: 'Cobro de Factura A 00001-00000012', importe: '1210.00' }],
      comprobantesAplicados: [{ descripcion: 'Factura A 00001-00000012', importe: '1210.00', comprobanteId: 'f1' }],
      medioPago: 'Transferencia',
      observaciones: undefined,
    });
    expect(recibo.numero).toBeUndefined();
    expect(extras).toEqual({ referenciaExterna: 'TRACKER:cc-cobro-1' });
  });

  it('un cobro de varias facturas puede dejar un resto a favor del cliente', () => {
    const { recibo } = armarCobro(
      cobro({ total: '2000', comprobantes: [{ comprobanteId: 'f1', importe: '1210' }, { comprobanteId: 'f2', importe: '500' }] }),
      [factura(), factura({ id: 'f2', tipo: 'NOTA_DEBITO_A', numero: 3 })],
      'k',
    );
    expect(recibo.items).toEqual([{ descripcion: 'Cobro de 2 comprobantes', importe: '2000.00' }]);
    expect(recibo.comprobantesAplicados?.map((c) => c.descripcion)).toEqual(['Factura A 00001-00000012', 'Nota de débito A 00001-00000003']);
  });

  it('un cobro en dólares de facturas en pesos lleva lo que cancela en pesos', () => {
    const { recibo, extras } = armarCobro(
      cobro({ moneda: 'USD', total: '1', imputacion: { moneda: 'ARS', importe: '1210', tipoCambio: '1210' } }),
      [factura()],
      'k',
    );
    expect(recibo.moneda).toBe('USD');
    expect(recibo.comprobantesAplicados).toEqual([{ descripcion: 'Factura A 00001-00000012 (en ARS)', importe: '1210.00', comprobanteId: 'f1' }]);
    expect(extras).toEqual({ referenciaExterna: 'k', monedaImputacion: 'ARS', importeImputacion: '1210.00', tipoCambio: '1210' });
  });

  it('sin documento no pone documento', () => {
    const { recibo } = armarCobro(cobro(), [factura({ cliente: { razonSocial: 'X', tipoDocumento: 'CONSUMIDOR_FINAL', numeroDocumento: '0', domicilio: null } })], 'k');
    expect(recibo.contraparte).toEqual({ nombre: 'X', documento: undefined, domicilio: undefined });
  });

  it('rechaza comprobantes que no existen, no emitidos, repetidos o que no son facturas', () => {
    expect(error(() => armarCobro(cobro(), [], 'k'))).toContain('no existe');
    expect(error(() => armarCobro(cobro(), [factura({ estado: 'BORRADOR', numero: null })], 'k'))).toContain('no está emitido');
    expect(error(() => armarCobro(cobro(), [factura({ tipo: 'NOTA_CREDITO_A' })], 'k'))).toContain('facturas o notas de débito');
    expect(
      error(() => armarCobro(cobro({ comprobantes: [{ comprobanteId: 'f1', importe: '1' }, { comprobanteId: 'f1', importe: '1' }] }), [factura()], 'k')),
    ).toContain('repetido');
  });

  it('rechaza facturas de clientes distintos o en otra moneda sin imputacion', () => {
    const dos = cobro({ total: '2', comprobantes: [{ comprobanteId: 'f1', importe: '1' }, { comprobanteId: 'f2', importe: '1' }] });
    expect(error(() => armarCobro(dos, [factura(), factura({ id: 'f2', clienteId: 'c2' })], 'k'))).toContain('mismo cliente');
    expect(error(() => armarCobro(cobro({ moneda: 'USD' }), [factura()], 'k'))).toContain('mandá imputacion en ARS');
    expect(error(() => armarCobro(cobro({ imputacion: { moneda: 'ARS', importe: '1', tipoCambio: '1' } }), [factura()], 'k'))).toContain('otra moneda');
  });

  it('rechaza aplicar más de lo que entró o más que el total de la factura', () => {
    expect(error(() => armarCobro(cobro({ total: '100' }), [factura()], 'k'))).toContain('supera lo que cancela');
    expect(error(() => armarCobro(cobro({ total: '5000', comprobantes: [{ comprobanteId: 'f1', importe: '2000' }] }), [factura()], 'k'))).toContain(
      'supera el total del comprobante',
    );
    expect(error(() => armarCobro(cobro({ comprobantes: [{ comprobanteId: 'f1', importe: '0' }] }), [factura()], 'k'))).toContain('mayor a 0');
  });
});

describe('referencias de cobro', () => {
  it('se guardan con el origen y vuelven sin él', () => {
    expect(claveCobro('TRACKER', 'cc-cobro-1')).toBe('TRACKER:cc-cobro-1');
    expect(referenciaDeClave('TRACKER', 'TRACKER:cc-cobro-1')).toBe('cc-cobro-1');
    expect(referenciaDeClave('API', 'TRACKER:x')).toBe('TRACKER:x');
  });

  it('cobroPublico muestra el cobro con su referencia', () => {
    const r = {
      id: 'r1',
      referenciaExterna: 'TRACKER:cc-cobro-1',
      numero: null,
      fecha: new Date('2026-12-12T00:00:00Z'),
      moneda: 'ARS' as const,
      total: { toFixed: () => '1210.00' },
      clienteId: 'c1',
      anuladoEn: null,
    };
    expect(cobroPublico('TRACKER', r)).toEqual({
      id: 'r1',
      referenciaExterna: 'cc-cobro-1',
      numero: null,
      fecha: '2026-12-12',
      moneda: 'ARS',
      total: '1210.00',
      clienteId: 'c1',
      anulado: false,
      anuladoEn: null,
    });
  });

  it('describe el comprobante con punto de venta y número', () => {
    expect(descripcionComprobante({ tipo: 'FACTURA_C', numero: 7, puntoVenta: { numero: 3 } })).toBe('Factura C 00003-00000007');
  });
});
