import { equivalenciaDeCobro } from './recibos.service';

describe('equivalenciaDeCobro', () => {
  it('pesos por una deuda en dólares: divide por el tipo de cambio', () => {
    expect(equivalenciaDeCobro({ tipo: 'COBRO', moneda: 'ARS', total: '161250.00', monedaImputacion: 'USD', tipoCambio: '1612.5' })).toEqual({
      monedaImputacion: 'USD',
      importeImputacion: '100.00',
      tipoCambio: '1612.5',
    });
  });

  it('dólares por una deuda en pesos: multiplica', () => {
    expect(equivalenciaDeCobro({ tipo: 'COBRO', moneda: 'USD', total: '10', monedaImputacion: 'ARS', tipoCambio: '1612.5' })?.importeImputacion).toBe('16125.00');
  });

  it('redondea al centavo', () => {
    expect(equivalenciaDeCobro({ tipo: 'COBRO', moneda: 'ARS', total: '500', monedaImputacion: 'USD', tipoCambio: '1612.5' })?.importeImputacion).toBe('0.31');
  });

  it('misma moneda o sin moneda de la deuda: nada', () => {
    expect(equivalenciaDeCobro({ tipo: 'COBRO', moneda: 'ARS', total: '1', monedaImputacion: 'ARS', tipoCambio: '1' })).toBeUndefined();
    expect(equivalenciaDeCobro({ tipo: 'COBRO', moneda: 'ARS', total: '1' })).toBeUndefined();
    expect(equivalenciaDeCobro({ tipo: 'PAGO', moneda: 'ARS', total: '1', monedaImputacion: 'USD', tipoCambio: '1000' })).toBeUndefined();
  });

  it('sin tipo de cambio no se puede convertir', () => {
    expect(() => equivalenciaDeCobro({ tipo: 'COBRO', moneda: 'ARS', total: '1', monedaImputacion: 'USD' })).toThrow('tipo de cambio');
  });
});
