import { aHora, aMinutos, deYmd, hoyYmd, resumirCaja, sumarDias, turnoAhora, validarMovimiento, type MovimientoParaResumen } from './caja';

const mov = (m: Partial<MovimientoParaResumen> & Pick<MovimientoParaResumen, 'tipo' | 'categoria' | 'importe'>): MovimientoParaResumen => ({
  fecha: new Date('2026-12-21T00:00:00.000Z'),
  turno: 'MANANA',
  medio: 'EFECTIVO',
  ...m,
});

describe('resumirCaja', () => {
  it('suma ingresos y egresos por categoría, turno, medio y día', () => {
    const r = resumirCaja([
      mov({ tipo: 'INGRESO', categoria: 'MOSTRADOR', importe: '15000.50' }),
      mov({ tipo: 'INGRESO', categoria: 'MOSTRADOR', medio: 'TRANSFERENCIA', importe: '8000', turno: 'TARDE' }),
      mov({ tipo: 'INGRESO', categoria: 'REPARTO', importe: '12000', medio: 'CHEQUE' }),
      mov({ tipo: 'EGRESO', categoria: 'GASTO', importe: '2000.25', turno: 'TARDE' }),
      mov({ tipo: 'EGRESO', categoria: 'PAGO_PROVEEDOR', importe: '10000', medio: 'CHEQUE', fecha: new Date('2026-12-20T00:00:00.000Z') }),
    ]);
    expect(r.ingresos).toBe('35000.50');
    expect(r.egresos).toBe('12000.25');
    expect(r.saldo).toBe('23000.25');
    expect(r.ingresosPorCategoria).toEqual({ MOSTRADOR: '23000.50', REPARTO: '12000.00', OTRO: '0.00' });
    expect(r.ingresosPorMedio).toEqual({ EFECTIVO: '15000.50', TRANSFERENCIA: '8000.00', CHEQUE: '12000.00', OTRO: '0.00' });
    expect(r.egresosPorCategoria).toEqual({ GASTO: '2000.25', PAGO_PROVEEDOR: '10000.00' });
    expect(r.porTurno.MANANA).toEqual({ ingresos: '27000.50', egresos: '10000.00', saldo: '17000.50' });
    expect(r.porTurno.TARDE).toEqual({ ingresos: '8000.00', egresos: '2000.25', saldo: '5999.75' });
    expect(r.porMedio).toEqual({ EFECTIVO: '13000.25', TRANSFERENCIA: '8000.00', CHEQUE: '2000.00', OTRO: '0.00' });
    expect(r.porDia.map((d) => d.fecha)).toEqual(['2026-12-20', '2026-12-21']);
    expect(r.porDia[1]).toMatchObject({ ingresos: '35000.50', egresos: '2000.25', saldo: '33000.25' });
  });

  it('sin movimientos da todo en cero', () => {
    const r = resumirCaja([]);
    expect(r.saldo).toBe('0.00');
    expect(r.porDia).toEqual([]);
  });
});

describe('validarMovimiento', () => {
  it('ingresos y egresos llevan siempre el detalle', () => {
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'GASTO', medio: 'EFECTIVO', conCheque: false })).toMatch(/detalle/);
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'GASTO', medio: 'EFECTIVO', concepto: '   ', conCheque: false })).toMatch(/detalle/);
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'GASTO', medio: 'EFECTIVO', concepto: 'Lavandina', conCheque: false })).toBeNull();
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'MOSTRADOR', medio: 'EFECTIVO', conCheque: false })).toMatch(/detalle/);
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'MOSTRADOR', medio: 'EFECTIVO', concepto: 'Pan', conCheque: false })).toBeNull();
  });

  it('cada tipo tiene sus categorías', () => {
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'GASTO', medio: 'EFECTIVO', conCheque: false })).toMatch(/ingreso/);
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'REPARTO', medio: 'EFECTIVO', conCheque: false })).toMatch(/egreso/);
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'REPARTO', medio: 'EFECTIVO', clienteId: 'c', concepto: 'Pan', conCheque: false })).toBeNull();
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'OTRO', medio: 'EFECTIVO', concepto: 'Pan', conCheque: false })).toBeNull();
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'OTRO', medio: 'EFECTIVO', conCheque: false })).toMatch(/egreso/);
  });

  it('un pago a proveedor lleva proveedor y un ingreso no', () => {
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'MOSTRADOR', medio: 'TRANSFERENCIA', concepto: 'Pan', conCheque: false })).toBeNull();
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'PAGO_PROVEEDOR', medio: 'EFECTIVO', conCheque: false })).toMatch(/proveedor/);
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'MOSTRADOR', medio: 'EFECTIVO', proveedorId: 'p', conCheque: false })).toMatch(/proveedor/);
  });

  it('el medio cheque exige el cheque y al revés', () => {
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'GASTO', medio: 'CHEQUE', concepto: 'x', conCheque: false })).toMatch(/cheque/);
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'GASTO', medio: 'EFECTIVO', concepto: 'x', conCheque: true })).toMatch(/cheque/);
    expect(validarMovimiento({ tipo: 'EGRESO', categoria: 'PAGO_PROVEEDOR', medio: 'CHEQUE', proveedorId: 'p', concepto: 'Harina', conCheque: true })).toBeNull();
  });
});

describe('fechas', () => {
  it('hoy es el día de Argentina, no el de UTC', () => {
    // 02:00 UTC del 22 son las 23:00 del 21 en Argentina.
    expect(hoyYmd(new Date('2026-12-22T02:00:00.000Z'))).toBe('2026-12-21');
  });
  it('rechaza fechas que no existen y suma días', () => {
    expect(deYmd('2026-02-31')).toBeNull();
    expect(deYmd('2026-02-28')?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(sumarDias('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('turnoAhora', () => {
  it('usa la hora de Argentina: antes de las 14 es mañana', () => {
    expect(turnoAhora(new Date('2026-12-23T16:59:00.000Z'))).toBe('MANANA'); // 13:59 en Argentina
    expect(turnoAhora(new Date('2026-12-23T17:00:00.000Z'))).toBe('TARDE'); // 14:00
    expect(turnoAhora(new Date('2026-12-24T02:30:00.000Z'))).toBe('TARDE'); // 23:30 del 23
    expect(turnoAhora(new Date('2026-12-24T03:00:00.000Z'))).toBe('MANANA'); // 00:00 del 24
  });

  it('respeta la hora de corte de la empresa, con minutos', () => {
    const corte = aMinutos('13:30');
    expect(turnoAhora(new Date('2026-12-23T16:29:00.000Z'), corte)).toBe('MANANA'); // 13:29
    expect(turnoAhora(new Date('2026-12-23T16:30:00.000Z'), corte)).toBe('TARDE'); // 13:30
    expect(aHora(corte)).toBe('13:30');
    expect(aHora(aMinutos('09:05'))).toBe('09:05');
  });
});

describe('repartos', () => {
  it('un reparto lleva a quién se le entregó, y nada más lo lleva', () => {
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'REPARTO', medio: 'EFECTIVO', conCheque: false })).toMatch(/a quién/);
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'MOSTRADOR', medio: 'EFECTIVO', clienteId: 'c', conCheque: false })).toMatch(/repartos/);
    expect(validarMovimiento({ tipo: 'INGRESO', categoria: 'TRANSFERENCIA', medio: 'TRANSFERENCIA', conCheque: false })).toMatch(/ingreso/);
  });
});
