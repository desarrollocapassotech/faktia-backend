import { errorPlanPagos, importesPlanPagos } from './presupuesto';

describe('forma de pago del presupuesto', () => {
  it('tiene que sumar 100%', () => {
    expect(errorPlanPagos([])).toBeNull();
    expect(errorPlanPagos([{ descripcion: 'Anticipo', porcentaje: '15' }, { descripcion: 'Saldo', porcentaje: '85' }])).toBeNull();
    expect(errorPlanPagos([{ descripcion: 'Anticipo', porcentaje: '50' }])).toMatch(/suma 50%/);
    expect(errorPlanPagos([{ descripcion: 'A', porcentaje: '0' }, { descripcion: 'B', porcentaje: '100' }])).toMatch(/mayor a 0/);
  });

  it('reparte el acordado y la última parte absorbe el redondeo', () => {
    const r = importesPlanPagos(
      [
        { descripcion: 'A', porcentaje: '33.33' },
        { descripcion: 'B', porcentaje: '33.33' },
        { descripcion: 'C', porcentaje: '33.34' },
      ],
      '100.01',
    );
    expect(r.map((p) => p.importe)).toEqual(['33.33', '33.33', '33.35']);
    expect(importesPlanPagos([{ descripcion: 'Anticipo', porcentaje: '15' }, { descripcion: 'Avance', porcentaje: '70' }, { descripcion: 'Final', porcentaje: '15' }], '17300000').map((p) => p.importe)).toEqual([
      '2595000.00',
      '12110000.00',
      '2595000.00',
    ]);
  });
});
