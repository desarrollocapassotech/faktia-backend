import { calcularCuentaProveedor, type MovimientoDeProveedor } from './cuenta-proveedor';

const d = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const mov = (id: string, tipo: 'COMPRA' | 'PAGO', importe: string, fecha: string, vence?: string, moneda: 'ARS' | 'USD' = 'ARS'): MovimientoDeProveedor => ({
  id,
  tipo,
  importe,
  moneda,
  fecha: d(fecha),
  fechaVencimiento: vence ? d(vence) : null,
});
const ver = (movs: MovimientoDeProveedor[], hoy = '2026-12-16') =>
  calcularCuentaProveedor(movs, d(hoy)).map((x) => `${x.movimiento.id} ${x.pendiente.toFixed(2)} ${x.saldo.toFixed(2)}${x.vencido ? ' vencido' : ''}`);

describe('cuenta de un proveedor', () => {
  it('los pagos cubren las compras de la más vieja a la más nueva', () => {
    expect(ver([mov('a', 'COMPRA', '100', '2026-12-01', '2026-12-10'), mov('b', 'COMPRA', '50.10', '2026-12-02', '2026-12-12'), mov('p', 'PAGO', '120', '2026-12-05')])).toEqual([
      'a 0.00 100.00',
      'b 30.10 150.10 vencido',
      'p 0.00 30.10',
    ]);
  });

  it('un pago adelantado queda a favor y cubre la compra que viene después', () => {
    expect(ver([mov('p', 'PAGO', '80', '2026-12-01'), mov('a', 'COMPRA', '50', '2026-12-02')])).toEqual(['p 30.00 -80.00', 'a 0.00 -30.00']);
  });

  it('no mezcla monedas, y lo que vence hoy no está vencido', () => {
    expect(ver([mov('a', 'COMPRA', '10', '2026-12-01', '2026-12-16', 'USD'), mov('p', 'PAGO', '10', '2026-12-02')])).toEqual(['a 10.00 10.00', 'p 10.00 -10.00']);
  });
});
