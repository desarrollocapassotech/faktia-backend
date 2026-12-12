import Decimal from 'decimal.js';
import type { EstadoComprobante, Moneda, TipoComprobante, TipoDocumento } from '@prisma/client';
import { formatearCuit } from '../../shared/util/cuit';
import type { CrearReciboDto, ExtrasRecibo } from '../recibos';
import type { CobroPublicoDto, RegistrarCobroApiDto } from './dto/api-publica.dto';

// Cobros que registra un sistema integrado: quedan como recibos de cobro (sin número) imputados a
// las facturas que cancelan, y así la cuenta corriente de Faktia los toma igual que uno cargado a mano.

/** Lo que hace falta de cada comprobante que cancela el cobro. */
export interface ComprobanteParaCobro {
  id: string;
  tipo: TipoComprobante;
  numero: number | null;
  estado: EstadoComprobante;
  clienteId: string;
  moneda: Moneda;
  importeTotal: Decimal.Value | { toString(): string };
  puntoVenta: { numero: number };
  cliente: { razonSocial: string; tipoDocumento: TipoDocumento; numeroDocumento: string; domicilio: string | null };
}

/** El pedido no se puede registrar: el mensaje es para el integrador. */
export class CobroInvalidoError extends Error {}

const TIPO_TEXTO: Partial<Record<TipoComprobante, string>> = {
  FACTURA_A: 'Factura A',
  FACTURA_B: 'Factura B',
  FACTURA_C: 'Factura C',
  NOTA_DEBITO_A: 'Nota de débito A',
  NOTA_DEBITO_B: 'Nota de débito B',
  NOTA_DEBITO_C: 'Nota de débito C',
};

/** Cada integración tiene sus propios ids: la referencia se guarda junto a su origen. */
export const claveCobro = (origen: string, referencia: string) => `${origen}:${referencia}`;

export function referenciaDeClave(origen: string, clave: string | null): string {
  if (!clave) return '';
  return clave.startsWith(`${origen}:`) ? clave.slice(origen.length + 1) : clave;
}

export function descripcionComprobante(c: Pick<ComprobanteParaCobro, 'tipo' | 'numero' | 'puntoVenta'>): string {
  const numero = `${String(c.puntoVenta.numero).padStart(5, '0')}-${String(c.numero ?? 0).padStart(8, '0')}`;
  return `${TIPO_TEXTO[c.tipo] ?? 'Comprobante'} ${numero}`;
}

function documentoDe(c: ComprobanteParaCobro['cliente']): string | undefined {
  const n = c.numeroDocumento?.trim();
  if (!n || n === '0' || c.tipoDocumento === 'CONSUMIDOR_FINAL') return undefined;
  if (c.tipoDocumento === 'CUIT' || c.tipoDocumento === 'CUIL') return `${c.tipoDocumento} ${formatearCuit(n)}`;
  if (c.tipoDocumento === 'PASAPORTE') return `Pasaporte ${n}`;
  return `${c.tipoDocumento} ${n}`;
}

/**
 * Valida el cobro contra los comprobantes que cancela y arma el recibo. Los comprobantes tienen que
 * ser facturas o notas de débito emitidas, del mismo cliente y en la moneda que cancela el cobro
 * (la del cobro, o la de `imputacion` si se pagó en otra). Lo que no se aplica queda a favor del cliente.
 */
export function armarCobro(
  dto: RegistrarCobroApiDto,
  comprobantes: ComprobanteParaCobro[],
  clave: string,
): { recibo: CrearReciboDto; extras: ExtrasRecibo } {
  const ids = dto.comprobantes.map((c) => c.comprobanteId);
  if (new Set(ids).size !== ids.length) throw new CobroInvalidoError('Hay un comprobante repetido.');
  const porId = new Map(comprobantes.map((c) => [c.id, c]));

  if (dto.imputacion && dto.imputacion.moneda === dto.moneda) {
    throw new CobroInvalidoError('imputacion va solo si el cobro es en otra moneda que las facturas.');
  }
  const monedaDeuda = dto.imputacion?.moneda ?? dto.moneda;
  const tope = new Decimal(dto.imputacion?.importe ?? dto.total);

  let aplicado = new Decimal(0);
  let clienteId: string | null = null;
  const aplicados = dto.comprobantes.map((p) => {
    const c = porId.get(p.comprobanteId);
    if (!c) throw new CobroInvalidoError(`El comprobante ${p.comprobanteId} no existe.`);
    const nombre = descripcionComprobante(c);
    if (!TIPO_TEXTO[c.tipo]) throw new CobroInvalidoError(`${nombre}: un cobro solo cancela facturas o notas de débito.`);
    if (c.estado !== 'EMITIDO' || c.numero == null) throw new CobroInvalidoError(`${nombre}: no está emitido.`);
    if (clienteId && c.clienteId !== clienteId) throw new CobroInvalidoError('Los comprobantes tienen que ser del mismo cliente.');
    clienteId = c.clienteId;
    if (c.moneda !== monedaDeuda) {
      throw new CobroInvalidoError(`${nombre} está en ${c.moneda}: para cancelarlo con un cobro en ${dto.moneda}, mandá imputacion en ${c.moneda}.`);
    }
    const importe = new Decimal(p.importe);
    if (importe.lte(0)) throw new CobroInvalidoError(`${nombre}: el importe tiene que ser mayor a 0.`);
    if (importe.gt(new Decimal(c.importeTotal.toString()))) throw new CobroInvalidoError(`${nombre}: el importe supera el total del comprobante.`);
    aplicado = aplicado.plus(importe);
    return {
      descripcion: c.moneda === dto.moneda ? nombre : `${nombre} (en ${c.moneda})`,
      importe: importe.toFixed(2),
      comprobanteId: c.id,
    };
  });
  if (aplicado.gt(tope)) {
    throw new CobroInvalidoError(`Lo aplicado a los comprobantes (${aplicado.toFixed(2)}) supera lo que cancela el cobro (${tope.toFixed(2)}).`);
  }

  const primero = porId.get(ids[0])!;
  const concepto = aplicados.length === 1 ? `Cobro de ${aplicados[0].descripcion}` : `Cobro de ${aplicados.length} comprobantes`;
  const recibo: CrearReciboDto = {
    tipo: 'COBRO',
    fecha: dto.fecha,
    moneda: dto.moneda,
    total: new Decimal(dto.total).toFixed(2),
    clienteId: primero.clienteId,
    contraparte: { nombre: primero.cliente.razonSocial, documento: documentoDe(primero.cliente), domicilio: primero.cliente.domicilio ?? undefined },
    items: [{ descripcion: concepto, importe: new Decimal(dto.total).toFixed(2) }],
    comprobantesAplicados: aplicados,
    medioPago: dto.medioPago?.trim() || undefined,
    observaciones: dto.observaciones?.trim() || undefined,
  };
  const extras: ExtrasRecibo = {
    referenciaExterna: clave,
    ...(dto.imputacion
      ? { monedaImputacion: dto.imputacion.moneda, importeImputacion: new Decimal(dto.imputacion.importe).toFixed(2), tipoCambio: dto.imputacion.tipoCambio }
      : {}),
  };
  return { recibo, extras };
}

/** Lo que vuelve de un cobro: la referencia sin el origen. */
export function cobroPublico(
  origen: string,
  r: { id: string; referenciaExterna: string | null; numero: string | null; fecha: Date; moneda: Moneda; total: { toFixed(d: number): string }; clienteId: string | null; anuladoEn: Date | null },
): CobroPublicoDto {
  return {
    id: r.id,
    referenciaExterna: referenciaDeClave(origen, r.referenciaExterna),
    numero: r.numero,
    fecha: r.fecha.toISOString().slice(0, 10),
    moneda: r.moneda,
    total: r.total.toFixed(2),
    clienteId: r.clienteId,
    anulado: Boolean(r.anuladoEn),
    anuladoEn: r.anuladoEn ? r.anuladoEn.toISOString() : null,
  };
}
