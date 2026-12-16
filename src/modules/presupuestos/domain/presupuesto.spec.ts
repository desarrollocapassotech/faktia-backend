import { acordadoDesdePresupuesto, calcularTotales, estadoVigente, metrosCuadrados, numeroPresupuesto, puedePasar, vencimientoPorValidez, cantidadNumerica, importeRenglon, unitarioDesdeTotal } from './presupuesto';

const d = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

describe('presupuestos', () => {
  it('numeración P-0000001', () => {
    expect(numeroPresupuesto(1)).toBe('P-0000001');
    expect(numeroPresupuesto(1234)).toBe('P-0001234');
  });

  it('vence a los 15 días por defecto', () => {
    expect(vencimientoPorValidez('2026-11-26', 15)).toBe('2026-12-11');
  });

  it('por ítem (Diego Streck): suma los importes', () => {
    const t = calcularTotales({
      formaCotizar: 'POR_ITEM',
      items: [{ importe: '850000' }, { importe: '620000' }, { importe: '380000' }],
      ivaModo: 'NO_INCLUYE',
      alicuotaIva: '21',
    });
    expect([t.subtotal.toFixed(2), t.iva.toFixed(2), t.total.toFixed(2)]).toEqual(['1850000.00', '0.00', '1850000.00']);
  });

  it('por ítem, los que no tienen importe van incluidos', () => {
    const t = calcularTotales({ formaCotizar: 'POR_ITEM', items: [{ importe: '850000' }, { importe: null }, {}], ivaModo: 'SIN_IVA', alicuotaIva: '21' });
    expect(t.total.toFixed(2)).toBe('850000.00');
  });

  it('global (Municipalidad): un solo total, con IVA discriminado', () => {
    const t = calcularTotales({ formaCotizar: 'GLOBAL', items: [{}, {}, {}], importeGlobal: '4200000', ivaModo: 'DISCRIMINADO', alicuotaIva: '21' });
    expect([t.subtotal.toFixed(2), t.iva.toFixed(2), t.total.toFixed(2)]).toEqual(['4200000.00', '882000.00', '5082000.00']);
  });

  it('por superficie (La Agrícola Regional): m² × precio por m²', () => {
    const superficie = { ancho: '20', largo: '45', alturaLateral: '6', alturaCumbrera: '8' };
    expect(metrosCuadrados(superficie)?.toFixed(2)).toBe('900.00');
    const t = calcularTotales({ formaCotizar: 'SUPERFICIE', items: [], superficie: { ...superficie, precioMetroCuadrado: '19222.22' }, ivaModo: 'NO_INCLUYE', alicuotaIva: '21' });
    expect(t.subtotal.toFixed(2)).toBe('17299998.00');
  });

  it('alícuota elegible (10,5%)', () => {
    const t = calcularTotales({ formaCotizar: 'GLOBAL', items: [{}], importeGlobal: '1000000', ivaModo: 'DISCRIMINADO', alicuotaIva: '10.5' });
    expect(t.iva.toFixed(2)).toBe('105000.00');
  });

  it('errores claros', () => {
    expect(() => calcularTotales({ formaCotizar: 'POR_ITEM', items: [{ importe: null }], ivaModo: 'SIN_IVA', alicuotaIva: '21' })).toThrow(/algún ítem/);
    expect(() => calcularTotales({ formaCotizar: 'GLOBAL', items: [{}], ivaModo: 'SIN_IVA', alicuotaIva: '21' })).toThrow(/importe/);
    expect(() => calcularTotales({ formaCotizar: 'SUPERFICIE', items: [], ivaModo: 'SIN_IVA', alicuotaIva: '21' })).toThrow(/medidas/);
  });

  it('pasa solo a vencido si no se aceptó ni rechazó', () => {
    expect(estadoVigente('ENVIADO', d('2026-11-01'), d('2026-11-26'))).toBe('VENCIDO');
    expect(estadoVigente('ACEPTADO', d('2026-11-01'), d('2026-11-26'))).toBe('ACEPTADO');
    expect(estadoVigente('BORRADOR', d('2026-11-26'), d('2026-11-26'))).toBe('BORRADOR');
  });

  it('transiciones', () => {
    expect(puedePasar('BORRADOR', 'ENVIADO')).toBe(true);
    expect(puedePasar('RECHAZADO', 'ACEPTADO')).toBe(false);
    expect(puedePasar('ACEPTADO', 'VENCIDO')).toBe(false);
  });

  it('el acordado de la obra: neto si no incluye IVA; total si ya es precio final', () => {
    expect(acordadoDesdePresupuesto({ ivaModo: 'NO_INCLUYE', subtotal: '17300000', total: '17300000' })).toEqual({ montoAcordado: '17300000.00', modoIva: 'MAS_IVA' });
    expect(acordadoDesdePresupuesto({ ivaModo: 'DISCRIMINADO', subtotal: '100', total: '121' })).toEqual({ montoAcordado: '121.00', modoIva: 'ACORDADO_FINAL' });
  });
});

describe('importe unitario y cantidad', () => {
  it('lee el número con el que empieza la cantidad, en formato argentino', () => {
    const n = (c: string | null) => cantidadNumerica(c).toString();
    expect([n('4'), n('120 m²'), n('1.200,5 kg'), n('1.200'), n('2.5'), n('0,5'), n(' 3 un.')]).toEqual(['4', '120', '1200.5', '1200', '2.5', '0.5', '3']);
    expect([n(null), n(''), n('varios')]).toEqual(['1', '1', '1']);
  });
  it('multiplica las medidas', () => {
    const n = (c: string) => cantidadNumerica(c).toString();
    expect([n('10 x 12 m'), n('10x12'), n('10 m × 12,5 m'), n('10 mts. por 12 mts.'), n('3 x 10 x 12 m'), n('1.200 X 2')]).toEqual(['120', '120', '125', '120', '360', '2400']);
    expect([n('4 xilofones'), n('10 x'), n('120 m² x obra')]).toEqual(['4', '10', '120']);
  });
  it('total del renglón redondeado a centavos', () => {
    expect(importeRenglon('1500.50', '3 m')).toBe('4501.50');
    expect(importeRenglon('0.33', '0,5')).toBe('0.17');
    expect(() => importeRenglon('9999999999999', '10')).toThrow('demasiado grande');
  });
  it('deduce el unitario de un renglón viejo solo si da justo', () => {
    expect(unitarioDesdeTotal('4000.00', '4')).toBe('1000.00');
    expect(unitarioDesdeTotal('4000.00', null)).toBe('4000.00');
    expect(unitarioDesdeTotal('100.00', '3')).toBeNull();
    expect(unitarioDesdeTotal('100.00', '0')).toBeNull();
  });
});
