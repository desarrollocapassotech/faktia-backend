import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { MovimientoProveedor, Prisma } from '@prisma/client';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { calcularCuentaProveedor, sumarPorMoneda, type MovimientoCalculado } from './domain/cuenta-proveedor';
import type { MovimientoProveedorDto } from './dto/cuenta-proveedor.dto';

const DIAS_PROXIMOS = 15;
const aYmd = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const hoyAr = () => new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date())}T00:00:00.000Z`);

/** "2026-02-31" pasa el formato pero no existe. */
function deYmd(ymd: string, campo: string): Date {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || aYmd(d) !== ymd) throw new BadRequestException(`${campo} no es una fecha válida.`);
  return d;
}

const DESDE_CAJA = 'Este pago se cargó en la caja: cambialo o borralo desde ahí.';

/** Un pago a proveedor cargado en la caja, tal como pasa a la cuenta corriente. */
export interface PagoDeCaja {
  proveedorId: string;
  importe: string;
  fecha: Date;
  concepto: string | null;
  creadoPorId: string | null;
}

const ORDEN = [{ fecha: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];

/**
 * Cuenta corriente de proveedores: lo que la empresa les debe. Se carga a mano (compras y pagos) y no
 * se mezcla con la de clientes.
 */
@Injectable()
export class CuentaProveedoresService {
  constructor(private readonly prisma: PrismaService) {}

  /** Cada proveedor con su saldo por moneda, y el resumen de lo que hay para pagar. */
  async cuentas(tenantId: string) {
    const [proveedores, movimientos] = await Promise.all([
      this.prisma.proveedor.findMany({ where: { tenantId }, orderBy: { nombre: 'asc' } }),
      this.prisma.movimientoProveedor.findMany({ where: { tenantId }, orderBy: ORDEN }),
    ]);
    const hoy = hoyAr();
    const limite = new Date(hoy.getTime() + DIAS_PROXIMOS * 86_400_000);
    const porProveedor = new Map<string, MovimientoProveedor[]>();
    for (const m of movimientos) {
      const lista = porProveedor.get(m.proveedorId);
      if (lista) lista.push(m);
      else porProveedor.set(m.proveedorId, [m]);
    }

    const pendientes: Array<{ proveedor: string; c: MovimientoCalculado<MovimientoProveedor> }> = [];
    const saldosTotales: Parameters<typeof sumarPorMoneda>[0] = [];
    const cuentas = proveedores
      .filter((p) => p.activo || porProveedor.has(p.id))
      .map((p) => {
        const calculados = calcularCuentaProveedor(porProveedor.get(p.id) ?? [], hoy);
        const saldos = this.saldos(calculados);
        saldosTotales.push(...saldos.map((s) => ({ moneda: s.moneda, importe: s.total })));
        const aPagar = calculados.filter((c) => c.movimiento.tipo === 'COMPRA' && c.pendiente.gt(0) && c.movimiento.fechaVencimiento);
        pendientes.push(...aPagar.map((c) => ({ proveedor: p.nombre, c })));
        const proximo = aPagar.length ? new Date(Math.min(...aPagar.map((c) => c.movimiento.fechaVencimiento!.getTime()))) : null;
        return {
          proveedorId: p.id,
          nombre: p.nombre,
          cuit: p.cuit,
          activo: p.activo,
          saldos: saldos.map((s) => ({ moneda: s.moneda, saldo: s.total.toFixed(2) })),
          proximoVencimiento: aYmd(proximo),
          vencido: proximo !== null && proximo < hoy,
        };
      });

    pendientes.sort((a, b) => a.c.movimiento.fechaVencimiento!.getTime() - b.c.movimiento.fechaVencimiento!.getTime());
    const vencidos = pendientes.filter((x) => x.c.vencido);
    const proximos = pendientes.filter((x) => !x.c.vencido && x.c.movimiento.fechaVencimiento! <= limite);
    const total = (items: typeof pendientes) => this.totales(sumarPorMoneda(items.map((x) => ({ moneda: x.c.movimiento.moneda, importe: x.c.pendiente }))));
    const item = ({ proveedor, c }: (typeof pendientes)[number]) => ({
      id: c.movimiento.id,
      proveedorId: c.movimiento.proveedorId,
      proveedor,
      concepto: c.movimiento.concepto,
      numero: c.movimiento.numero,
      moneda: c.movimiento.moneda,
      pendiente: c.pendiente.toFixed(2),
      fechaVencimiento: aYmd(c.movimiento.fechaVencimiento),
    });
    return {
      cuentas,
      resumen: {
        diasProximos: DIAS_PROXIMOS,
        porPagar: this.totales(sumarPorMoneda(saldosTotales)),
        vencido: total(vencidos),
        proximo: total(proximos),
        vencidos: vencidos.map(item),
        proximos: proximos.map(item),
      },
    };
  }

  /** La cuenta de un proveedor con todos sus movimientos, el más nuevo primero. */
  async cuenta(tenantId: string, proveedorId: string) {
    const proveedor = await this.proveedor(tenantId, proveedorId);
    const movimientos = await this.prisma.movimientoProveedor.findMany({ where: { tenantId, proveedorId }, orderBy: ORDEN });
    const calculados = calcularCuentaProveedor(movimientos, hoyAr());
    return {
      proveedor,
      saldos: this.saldos(calculados).map((s) => ({ moneda: s.moneda, saldo: s.total.toFixed(2) })),
      movimientos: calculados
        .map(({ movimiento: m, pendiente, saldo, vencido }) => ({
          id: m.id,
          tipo: m.tipo,
          concepto: m.concepto,
          numero: m.numero,
          moneda: m.moneda,
          importe: m.importe.toFixed(2),
          fecha: aYmd(m.fecha),
          fechaVencimiento: aYmd(m.fechaVencimiento),
          observaciones: m.observaciones,
          desdeCaja: m.movimientoCajaId !== null,
          pendiente: pendiente.toFixed(2),
          saldo: saldo.toFixed(2),
          vencido,
        }))
        .reverse(),
    };
  }

  async crear(tenantId: string, proveedorId: string, usuarioId: string | undefined, dto: MovimientoProveedorDto) {
    await this.proveedor(tenantId, proveedorId);
    const { id } = await this.prisma.movimientoProveedor.create({ data: { tenantId, proveedorId, creadoPorId: usuarioId ?? null, ...this.datos(dto) } });
    return { id };
  }

  async actualizar(tenantId: string, id: string, dto: MovimientoProveedorDto) {
    await this.noDesdeCaja(tenantId, id);
    const { count } = await this.prisma.movimientoProveedor.updateMany({ where: { tenantId, id }, data: this.datos(dto) });
    if (!count) throw new NotFoundException('No encontramos ese movimiento.');
    return { id };
  }

  async eliminar(tenantId: string, id: string) {
    await this.noDesdeCaja(tenantId, id);
    const { count } = await this.prisma.movimientoProveedor.deleteMany({ where: { tenantId, id } });
    if (!count) throw new NotFoundException('No encontramos ese movimiento.');
    return { id };
  }

  /**
   * Deja la cuenta del proveedor igual a la caja: un pago a proveedor de la caja es un pago en su cuenta
   * (en pesos). Con `pago` null (el movimiento dejó de ser un pago a proveedor) lo saca. Lo llama la caja
   * dentro de su transacción; si se borra el movimiento de caja, la base borra el pago sola.
   */
  async sincronizarPagoDeCaja(tx: Prisma.TransactionClient, tenantId: string, movimientoCajaId: string, pago: PagoDeCaja | null) {
    if (!pago) {
      await tx.movimientoProveedor.deleteMany({ where: { tenantId, movimientoCajaId } });
      return;
    }
    const datos = { proveedorId: pago.proveedorId, importe: pago.importe, fecha: pago.fecha, concepto: pago.concepto?.trim() || 'Pago desde la caja' };
    const { count } = await tx.movimientoProveedor.updateMany({ where: { tenantId, movimientoCajaId }, data: datos });
    if (!count) await tx.movimientoProveedor.create({ data: { tenantId, tipo: 'PAGO', moneda: 'ARS', movimientoCajaId, creadoPorId: pago.creadoPorId, ...datos } });
  }

  private async noDesdeCaja(tenantId: string, id: string) {
    const m = await this.prisma.movimientoProveedor.findUnique({ where: { tenantId_id: { tenantId, id } }, select: { movimientoCajaId: true } });
    if (m?.movimientoCajaId) throw new BadRequestException(DESDE_CAJA);
  }

  private async proveedor(tenantId: string, id: string) {
    const p = await this.prisma.proveedor.findUnique({ where: { tenantId_id: { tenantId, id } } });
    if (!p) throw new NotFoundException('No encontramos ese proveedor.');
    return { id: p.id, nombre: p.nombre, cuit: p.cuit, telefono: p.telefono, activo: p.activo };
  }

  private datos(dto: MovimientoProveedorDto) {
    const fecha = deYmd(dto.fecha, 'La fecha');
    const vence = dto.tipo === 'COMPRA' && dto.fechaVencimiento ? deYmd(dto.fechaVencimiento, 'El vencimiento') : null;
    if (vence && vence < fecha) throw new BadRequestException('El vencimiento no puede ser anterior a la fecha de la compra.');
    return {
      tipo: dto.tipo,
      concepto: dto.concepto,
      numero: dto.numero ?? null,
      moneda: dto.moneda,
      importe: dto.importe,
      fecha,
      fechaVencimiento: vence,
      observaciones: dto.observaciones ?? null,
    };
  }

  private saldos(calculados: MovimientoCalculado<MovimientoProveedor>[]) {
    return sumarPorMoneda(calculados.map(({ movimiento: m, pendiente }) => ({ moneda: m.moneda, importe: m.tipo === 'COMPRA' ? pendiente : pendiente.negated() })));
  }

  private totales(items: ReturnType<typeof sumarPorMoneda>) {
    return items.map((t) => ({ moneda: t.moneda, total: t.total.toFixed(2) }));
  }
}
