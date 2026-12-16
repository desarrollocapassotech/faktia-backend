import Decimal from 'decimal.js';

// La cuenta de un proveedor, pura: sin base. Las compras suman a lo que se le debe y los pagos restan.
// No hay que decir qué compra cancela cada pago: se cubren solas, de la más vieja a la más nueva.

export interface MovimientoDeProveedor {
  id: string;
  tipo: 'COMPRA' | 'PAGO';
  moneda: 'ARS' | 'USD';
  importe: Decimal.Value;
  fecha: Date;
  fechaVencimiento: Date | null;
}

export interface MovimientoCalculado<T> {
  movimiento: T;
  /** Compra: lo que falta pagar. Pago: lo que sobra (a favor de la empresa). */
  pendiente: Decimal;
  /** Lo que se le debía en esa moneda después de este movimiento. */
  saldo: Decimal;
  vencido: boolean;
}

/** `movimientos`: del más viejo al más nuevo. Devuelve el mismo orden. Las monedas no se mezclan. */
export function calcularCuentaProveedor<T extends MovimientoDeProveedor>(movimientos: T[], hoy: Date): MovimientoCalculado<T>[] {
  const pendientes = new Map<string, Decimal>();
  for (const moneda of new Set(movimientos.map((m) => m.moneda))) {
    const propios = movimientos.filter((m) => m.moneda === moneda);
    const compras = propios.filter((m) => m.tipo === 'COMPRA').map((m) => ({ id: m.id, resta: new Decimal(m.importe) }));
    const pagos = propios.filter((m) => m.tipo === 'PAGO').map((m) => ({ id: m.id, resta: new Decimal(m.importe) }));
    let i = 0;
    for (const pago of pagos) {
      while (pago.resta.gt(0) && i < compras.length) {
        const cubre = Decimal.min(pago.resta, compras[i].resta);
        pago.resta = pago.resta.minus(cubre);
        compras[i].resta = compras[i].resta.minus(cubre);
        if (compras[i].resta.isZero()) i++;
      }
    }
    for (const m of [...compras, ...pagos]) pendientes.set(m.id, m.resta);
  }

  const saldos = new Map<string, Decimal>();
  return movimientos.map((m) => {
    const previo = saldos.get(m.moneda) ?? new Decimal(0);
    const saldo = m.tipo === 'COMPRA' ? previo.plus(m.importe) : previo.minus(m.importe);
    saldos.set(m.moneda, saldo);
    const pendiente = pendientes.get(m.id)!;
    return { movimiento: m, pendiente, saldo, vencido: m.tipo === 'COMPRA' && pendiente.gt(0) && m.fechaVencimiento !== null && m.fechaVencimiento < hoy };
  });
}

/** Total por moneda, pesos primero. Sin las monedas que no aparecen. */
export function sumarPorMoneda(items: Array<{ moneda: string; importe: Decimal }>): Array<{ moneda: string; total: Decimal }> {
  const m = new Map<string, Decimal>();
  for (const i of items) m.set(i.moneda, (m.get(i.moneda) ?? new Decimal(0)).plus(i.importe));
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moneda, total]) => ({ moneda, total }));
}
