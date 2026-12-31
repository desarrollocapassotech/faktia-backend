import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, TipoComprobante, type AmbienteArca, type ConceptoArca, type EstadoComprobante, type Moneda } from '@prisma/client';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { AuthContext } from '../auth';
import { ClientesService } from '../clientes';
import { ItemsFacturablesService } from '../importaciones';
import { TenantsService } from '../tenants';
import { TIPOS_COMPROBANTE, tipoComprobante, type Letra } from './domain/codigos';
import { deYmdArca, hoyArgentina } from './domain/fechas';
import { sugerirLetra } from './domain/letra-sugerida';
import { MAX_FILAS_EXPORTACION, SELECT_EXPORTACION, type ComprobanteExportable } from './exportacion-contable';
import { calcularTotales, TotalesInvalidosError } from './domain/totales';
import {
  ActualizarBorradorDto,
  CrearBorradorDto,
  CrearNotaDto,
  GenerarBorradoresDto,
  LineaDto,
  ListarComprobantesQuery,
  type ClaseComprobante,
  type OrdenComprobantes,
} from './dto/comprobantes.dto';

const EDITABLES = ['BORRADOR', 'RECHAZADO'] as const;

const INCLUDE_DETALLE = {
  lineas: { orderBy: { orden: 'asc' } },
  alicuotas: { orderBy: { arcaId: 'asc' } },
  cliente: true,
  puntoVenta: true,
  asociado: { select: { id: true, tipo: true, numero: true, fechaEmision: true, importeTotal: true, puntoVenta: { select: { numero: true } } } },
  asociadosDesde: { select: { id: true, tipo: true, numero: true, estado: true, importeTotal: true } },
  // Los ítems quedan asociados aunque se editen las líneas: el integrador los usa para leer sus metadatos.
  items: { select: { referenciaExterna: true, metadatos: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ComprobanteInclude;

export type ComprobanteDetalle = Prisma.ComprobanteGetPayload<{ include: typeof INCLUDE_DETALLE }>;

const SELECT_CUENTA_CORRIENTE = {
  id: true,
  tipo: true,
  numero: true,
  clienteId: true,
  moneda: true,
  importeTotal: true,
  fechaEmision: true,
  fechaVtoPago: true,
  asociadoId: true,
  proyectoId: true,
  importeIva: true,
  importeTributos: true,
  puntoVenta: { select: { numero: true } },
  cliente: { select: { diasVencimiento: true } },
} satisfies Prisma.ComprobanteSelect;

export type ComprobanteParaCuentaCorriente = Prisma.ComprobanteGetPayload<{ select: typeof SELECT_CUENTA_CORRIENTE }>;

interface DatosBorrador {
  concepto: ConceptoArca;
  fechaServicioDesde: string | null;
  fechaServicioHasta: string | null;
  fechaVtoPago: string | null;
}

function fecha(v: string | null | undefined): Date | null {
  return v ? deYmdArca(v) : null;
}

/** "YYYY-MM" → comprobantes cuyo período de servicio se superpone con ese mes. */
export function filtroPeriodo(periodo: string): Prisma.ComprobanteWhereInput {
  const [anio, mes] = periodo.split('-').map(Number);
  return {
    fechaServicioDesde: { lte: new Date(Date.UTC(anio, mes, 0)) },
    fechaServicioHasta: { gte: new Date(Date.UTC(anio, mes - 1, 1)) },
  };
}

/** "00002-00000015" o "2-15" → ese punto de venta y número; "15" → ese número en cualquier punto de venta. */
export function filtroNumero(texto: string): Prisma.ComprobanteWhereInput {
  const partes = texto.split('-').map((p) => Number(p.trim()));
  return partes.length === 2 ? { puntoVenta: { numero: partes[0] }, numero: partes[1] } : { numero: partes[0] };
}

/** FACTURA → FACTURA_A, FACTURA_B, FACTURA_C (y lo mismo con las notas). RECIBO → ninguno. */
export function tiposDeClase(clase: ClaseComprobante | 'RECIBO'): TipoComprobante[] {
  return Object.values(TipoComprobante).filter((t) => t.replace(/_[ABC]$/, '') === clase);
}

/**
 * Orden del listado por columna. Los borradores (sin número) van al final en los dos sentidos;
 * el estado ordena como el enum (borrador → emitido → anulado). Desempata por creación, más nuevo primero.
 */
export function ordenListado(
  por: OrdenComprobantes | undefined,
  dir: 'asc' | 'desc',
): Prisma.ComprobanteOrderByWithRelationInput[] {
  const desempate: Prisma.ComprobanteOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'desc' }];
  switch (por) {
    case 'comprobante':
      return [{ tipo: dir }, ...desempate];
    case 'numero':
      return [{ puntoVenta: { numero: dir } }, { numero: { sort: dir, nulls: 'last' } }, ...desempate];
    case 'fecha':
      return [{ fechaEmision: dir }, ...desempate];
    case 'cliente':
      return [{ cliente: { razonSocial: dir } }, ...desempate];
    case 'total':
      return [{ importeTotal: dir }, ...desempate];
    case 'estado':
      return [{ estado: dir }, ...desempate];
    default:
      return desempate;
  }
}

/** Filtros del listado. La clase RECIBO no tiene tipos de comprobante: no trae ninguno. */
/** Estados de un comprobante autorizado por ARCA: la anulación es de Faktia (la NC lo compensa), no de ARCA. */
export const ESTADOS_FISCALES = ['EMITIDO', 'ANULADO'] as const satisfies readonly EstadoComprobante[];

/** Con `fiscales`, solo los autorizados en producción; el estado, si viene, se cruza con eso. */
export function filtroEstado(q: Pick<ListarComprobantesQuery, 'estado' | 'fiscales'>): Prisma.ComprobanteWhereInput {
  if (!q.fiscales) return q.estado ? { estado: q.estado } : {};
  const estados = q.estado ? ESTADOS_FISCALES.filter((e) => e === q.estado) : [...ESTADOS_FISCALES];
  return { estado: { in: estados }, ambiente: 'PRODUCCION', cae: { not: null } };
}

function whereListado(tenantId: string, q: ListarComprobantesQuery): Prisma.ComprobanteWhereInput {
  return {
    tenantId,
    ...filtroEstado(q),
    ...(q.clienteId ? { clienteId: q.clienteId } : {}),
    ...(q.periodo ? filtroPeriodo(q.periodo) : {}),
    ...(q.numero ? filtroNumero(q.numero) : {}),
    ...(q.clase ? { tipo: { in: tiposDeClase(q.clase) } } : {}),
    ...(q.fechaDesde || q.fechaHasta
      ? {
          fechaEmision: {
            ...(q.fechaDesde ? { gte: deYmdArca(q.fechaDesde) } : {}),
            ...(q.fechaHasta ? { lte: deYmdArca(q.fechaHasta) } : {}),
          },
        }
      : {}),
  };
}

const SELECT_LISTADO = {
  id: true,
  tipo: true,
  estado: true,
  ambiente: true,
  numero: true,
  fechaEmision: true,
  moneda: true,
  importeTotal: true,
  cae: true,
  errorMensaje: true,
  createdAt: true,
  cliente: { select: { id: true, razonSocial: true } },
  puntoVenta: { select: { numero: true } },
} satisfies Prisma.ComprobanteSelect;

export type ComprobanteListado = Prisma.ComprobanteGetPayload<{ select: typeof SELECT_LISTADO }>;

function aYmd(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** Servicios exigen período y vencimiento (ARCA 10049). Se valida al guardar si vienen completos, y al emitir siempre. */
export function validarFechasServicio(d: DatosBorrador, exigir: boolean): void {
  if (d.concepto === 'PRODUCTOS') return;
  const faltan = !d.fechaServicioDesde || !d.fechaServicioHasta || !d.fechaVtoPago;
  if (faltan) {
    if (exigir) {
      throw new BadRequestException('Para servicios hay que indicar período facturado (desde / hasta) y vencimiento de pago.');
    }
    return;
  }
  if (d.fechaServicioDesde! > d.fechaServicioHasta!) {
    throw new BadRequestException('La fecha "desde" del período no puede ser posterior a "hasta".');
  }
}

type ItemParaBorrador = Awaited<ReturnType<ItemsFacturablesService['paraBorradores']>>[number];

interface GrupoItems {
  clienteId: string;
  moneda: Moneda;
  items: ItemParaBorrador[];
}

/** Un borrador por (cliente, moneda) o por (cliente, moneda, mes del período). */
export function agruparItems(items: ItemParaBorrador[], agrupacion: 'cliente' | 'cliente-periodo'): GrupoItems[] {
  const grupos = new Map<string, GrupoItems>();
  for (const i of items) {
    const mes = aYmd(i.periodoDesde ?? i.fecha)?.slice(0, 7) ?? 'sin-fecha';
    const clave = [i.clienteId, i.moneda, agrupacion === 'cliente-periodo' ? mes : ''].join('|');
    const g = grupos.get(clave) ?? { clienteId: i.clienteId as string, moneda: i.moneda, items: [] };
    g.items.push(i);
    grupos.set(clave, g);
  }
  return [...grupos.values()];
}

/** Concepto y fechas de servicio del borrador a partir de sus ítems (ARCA exige período para servicios). */
export function fechasDeGrupo(
  items: Array<Pick<ItemParaBorrador, 'unidad' | 'fecha' | 'periodoDesde' | 'periodoHasta'>>,
  fechaEmision: string,
  diasVencimiento: number | null,
): { concepto: ConceptoArca; desde: string | null; hasta: string | null; vtoPago: string | null } {
  const productos = items.filter((i) => i.unidad === 'UNIDAD').length;
  const concepto: ConceptoArca = productos === items.length ? 'PRODUCTOS' : productos === 0 ? 'SERVICIOS' : 'PRODUCTOS_Y_SERVICIOS';
  if (concepto === 'PRODUCTOS') return { concepto, desde: null, hasta: null, vtoPago: null };
  const desdes = items.map((i) => aYmd(i.periodoDesde ?? i.fecha)).filter((x): x is string => Boolean(x)).sort();
  const hastas = items.map((i) => aYmd(i.periodoHasta ?? i.fecha)).filter((x): x is string => Boolean(x)).sort();
  const vto = deYmdArca(fechaEmision);
  vto.setUTCDate(vto.getUTCDate() + (diasVencimiento ?? 10));
  return { concepto, desde: desdes[0] ?? null, hasta: hastas[hastas.length - 1] ?? null, vtoPago: vto.toISOString().slice(0, 10) };
}

@Injectable()
export class ComprobantesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientes: ClientesService,
    private readonly tenants: TenantsService,
    private readonly items: ItemsFacturablesService,
  ) {}

  // ── Consultas ────────────────────────────────────────────────────────────

  async listar(tenantId: string, q: ListarComprobantesQuery) {
    const porPagina = q.porPagina ?? 25;
    const pagina = q.pagina ?? 1;
    const where = whereListado(tenantId, q);
    const [total, items] = await Promise.all([
      this.prisma.comprobante.count({ where }),
      this.prisma.comprobante.findMany({
        where,
        orderBy: ordenListado(q.ordenarPor, q.dir ?? 'asc'),
        skip: (pagina - 1) * porPagina,
        take: porPagina,
        select: SELECT_LISTADO,
      }),
    ]);
    return { total, pagina, porPagina, items };
  }

  /**
   * Los primeros `limite` comprobantes del listado (sin saltear) y el total que cumple los filtros.
   * Para mezclarlos con los recibos antes de paginar (ver `listado-unificado.ts`).
   */
  async ventanaListado(tenantId: string, q: ListarComprobantesQuery, limite: number) {
    const where = whereListado(tenantId, q);
    const [total, items] = await Promise.all([
      this.prisma.comprobante.count({ where }),
      this.prisma.comprobante.findMany({ where, orderBy: ordenListado(q.ordenarPor, q.dir ?? 'asc'), take: limite, select: SELECT_LISTADO }),
    ]);
    return { total, items };
  }

  /**
   * Comprobantes autorizados por ARCA en producción (emitidos y anulados) con los mismos filtros del
   * listado, para el Excel del contador. Recibos no: no son comprobantes fiscales.
   */
  async paraExportar(tenantId: string, q: ListarComprobantesQuery): Promise<ComprobanteExportable[]> {
    if (q.clase === 'RECIBO') return [];
    const where = whereListado(tenantId, { ...q, fiscales: true });
    const filas = await this.prisma.comprobante.findMany({
      where,
      orderBy: [{ fechaEmision: 'asc' }, { puntoVenta: { numero: 'asc' } }, { tipo: 'asc' }, { numero: 'asc' }],
      take: MAX_FILAS_EXPORTACION + 1,
      select: SELECT_EXPORTACION,
    });
    if (filas.length > MAX_FILAS_EXPORTACION) {
      throw new BadRequestException(`Hay más de ${MAX_FILAS_EXPORTACION} comprobantes con esos filtros. Acotá las fechas y volvé a descargar.`);
    }
    return filas;
  }

  async obtener(tenantId: string, id: string) {
    const c = await this.buscar(tenantId, id);
    const emisor = await this.tenants.obtenerEmisorCompleto(tenantId);
    const letraSugerida = sugerirLetra(emisor.condicionIva, c.cliente.condicionIva);
    const letra = TIPOS_COMPROBANTE[c.tipo].letra;
    return {
      ...c,
      letraSugerida,
      advertenciaLetra:
        !c.asociadoId && letra !== letraSugerida
          ? `Para un emisor ${emisor.condicionIva.replace(/_/g, ' ').toLowerCase()} y un cliente ${c.cliente.condicionIva
              .replace(/_/g, ' ')
              .toLowerCase()} lo habitual es Factura ${letraSugerida}. Si ARCA no acepta la letra elegida, va a rechazar el comprobante.`
          : null,
    };
  }

  async buscar(tenantId: string, id: string): Promise<ComprobanteDetalle> {
    const c = await this.prisma.comprobante.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: INCLUDE_DETALLE,
    });
    if (!c) throw new NotFoundException('Comprobante no encontrado.');
    return c;
  }

  /** Panel general de CapassoTech: comprobantes con CAE de producción emitidos desde esa fecha, entre todas las empresas. */
  contarEmitidosProduccionDesde(desde: Date): Promise<number> {
    return this.prisma.comprobante.count({ where: { estado: { in: ['EMITIDO', 'ANULADO'] }, ambiente: 'PRODUCCION', fechaEmision: { gte: desde } } });
  }

  // ── Para la cuenta corriente ─────────────────────────────────────────────

  /** Ids de los comprobantes con CAE (emitidos o anulados) de un ambiente. */
  async idsConCae(tenantId: string, ambiente: AmbienteArca): Promise<string[]> {
    const filas = await this.prisma.comprobante.findMany({
      where: { tenantId, ambiente, estado: { in: ['EMITIDO', 'ANULADO'] }, numero: { not: null } },
      select: { id: true },
    });
    return filas.map((f) => f.id);
  }

  /** Lo que la cuenta corriente necesita de cada comprobante: importe, fechas, número y factura asociada (NC/ND). */
  paraCuentaCorriente(tenantId: string, ids: string[]): Promise<ComprobanteParaCuentaCorriente[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.prisma.comprobante.findMany({
      where: { tenantId, id: { in: ids }, estado: { in: ['EMITIDO', 'ANULADO'] }, numero: { not: null } },
      select: SELECT_CUENTA_CORRIENTE,
      orderBy: [{ fechaEmision: 'asc' }, { createdAt: 'asc' }],
    });
  }

  // ── Borradores ───────────────────────────────────────────────────────────

  /**
   * El proyecto (obra) lo administra la cuenta corriente: este módulo no lee su tabla. La FK compuesta
   * (tenantId, proyectoId) rechaza uno inexistente o de otra empresa; acá se traduce a un 400.
   */
  private async conProyectoValido<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003' && String(err.meta?.field_name ?? '').includes('proyecto')) {
        throw new BadRequestException('El proyecto no existe.');
      }
      throw err;
    }
  }

  async crearBorrador(auth: AuthContext, dto: CrearBorradorDto) {
    const emisor = await this.tenants.obtenerEmisorCompleto(auth.tenantId);
    const cliente = await this.clientes.obtener(auth.tenantId, dto.clienteId);
    const pv = await this.puntoVentaValido(auth.tenantId, dto.puntoVentaId, emisor.ambienteArca);
    const tipo = dto.tipo ?? tipoComprobante(sugerirLetra(emisor.condicionIva, cliente.condicionIva), 'FACTURA');

    const datos = {
      concepto: dto.concepto,
      fechaServicioDesde: dto.fechaServicioDesde ?? null,
      fechaServicioHasta: dto.fechaServicioHasta ?? null,
      fechaVtoPago: dto.fechaVtoPago ?? null,
    };
    validarFechasServicio(datos, false);
    const calculo = this.calcular(dto.lineas, TIPOS_COMPROBANTE[tipo].letra);

    const creado = await this.conProyectoValido(() => this.prisma.comprobante.create({
      data: {
        tenantId: auth.tenantId,
        tipo,
        ambiente: emisor.ambienteArca,
        clienteId: cliente.id,
        puntoVentaId: pv.id,
        fechaEmision: deYmdArca(dto.fechaEmision),
        concepto: dto.concepto,
        fechaServicioDesde: fecha(datos.fechaServicioDesde),
        fechaServicioHasta: fecha(datos.fechaServicioHasta),
        fechaVtoPago: fecha(datos.fechaVtoPago),
        moneda: dto.moneda ?? cliente.monedaPreferida,
        cancelaMismaMoneda: dto.cancelaMismaMoneda ?? false,
        observaciones: dto.observaciones?.trim() || null,
        proyectoId: dto.proyectoId || null,
        creadoPorId: auth.usuarioId ?? null,
        ...calculo.totales,
        // tenantId de líneas y alícuotas sale de la FK compuesta con el comprobante.
        lineas: { create: calculo.lineas },
        alicuotas: { create: calculo.alicuotas },
      },
    }));
    return this.obtener(auth.tenantId, creado.id);
  }

  async actualizarBorrador(auth: AuthContext, id: string, dto: ActualizarBorradorDto) {
    const actual = await this.buscar(auth.tenantId, id);
    if (!EDITABLES.includes(actual.estado as (typeof EDITABLES)[number])) {
      throw new ConflictException('Solo se pueden editar borradores o comprobantes rechazados.');
    }
    if (actual.version !== dto.version) {
      throw new ConflictException('El comprobante cambió mientras lo editabas. Recargalo y volvé a intentar.');
    }

    const emisor = await this.tenants.obtenerEmisorCompleto(auth.tenantId);
    const clienteId = dto.clienteId ?? actual.clienteId;
    if (actual.asociadoId && dto.clienteId && dto.clienteId !== actual.clienteId) {
      throw new BadRequestException('Una nota de crédito o débito tiene que ser para el mismo cliente que la factura.');
    }
    const cliente = await this.clientes.obtener(auth.tenantId, clienteId);
    const pv = dto.puntoVentaId
      ? await this.puntoVentaValido(auth.tenantId, dto.puntoVentaId, emisor.ambienteArca)
      : actual.puntoVenta;

    let tipo: TipoComprobante = dto.tipo ?? actual.tipo;
    if (dto.tipo && dto.tipo !== actual.tipo) {
      const nuevo = TIPOS_COMPROBANTE[dto.tipo];
      const viejo = TIPOS_COMPROBANTE[actual.tipo];
      if (actual.asociadoId) {
        throw new BadRequestException('La letra de una nota la define la factura asociada.');
      }
      if (nuevo.clase !== viejo.clase) {
        throw new BadRequestException('No se puede convertir una factura en nota (ni al revés).');
      }
      tipo = dto.tipo;
    }

    const datos = {
      concepto: dto.concepto ?? actual.concepto,
      fechaServicioDesde: dto.fechaServicioDesde !== undefined ? dto.fechaServicioDesde : aYmd(actual.fechaServicioDesde),
      fechaServicioHasta: dto.fechaServicioHasta !== undefined ? dto.fechaServicioHasta : aYmd(actual.fechaServicioHasta),
      fechaVtoPago: dto.fechaVtoPago !== undefined ? dto.fechaVtoPago : aYmd(actual.fechaVtoPago),
    };
    validarFechasServicio(datos, false);

    // Si no cambian las líneas, conservan el vínculo con el ítem importado que las originó.
    const itemDeLinea = dto.lineas ? [] : actual.lineas.map((l) => l.itemFacturableId);
    const lineas: LineaDto[] =
      dto.lineas ??
      actual.lineas.map((l) => ({
        descripcion: l.descripcion,
        cantidad: l.cantidad.toString(),
        unidad: l.unidad,
        precioUnitario: l.precioUnitario.toString(),
        bonificacionPct: l.bonificacionPct.toString(),
        alicuotaIva: l.alicuotaIva.toString(),
      }));
    const calculo = this.calcular(lineas, TIPOS_COMPROBANTE[tipo].letra);

    await this.conProyectoValido(() => this.prisma.$transaction(async (tx) => {
      const { count } = await tx.comprobante.updateMany({
        where: { tenantId: auth.tenantId, id, version: dto.version, estado: { in: [...EDITABLES] } },
        data: {
          tipo,
          clienteId: cliente.id,
          puntoVentaId: pv.id,
          fechaEmision: dto.fechaEmision ? deYmdArca(dto.fechaEmision) : undefined,
          concepto: datos.concepto,
          fechaServicioDesde: fecha(datos.fechaServicioDesde),
          fechaServicioHasta: fecha(datos.fechaServicioHasta),
          fechaVtoPago: fecha(datos.fechaVtoPago),
          moneda: dto.moneda,
          cancelaMismaMoneda: dto.cancelaMismaMoneda,
          observaciones: dto.observaciones === undefined ? undefined : dto.observaciones?.trim() || null,
          motivo: dto.motivo === undefined ? undefined : dto.motivo?.trim() || null,
          proyectoId: dto.proyectoId === undefined ? undefined : dto.proyectoId || null,
          version: { increment: 1 },
          ...calculo.totales,
        },
      });
      if (!count) {
        throw new ConflictException('El comprobante cambió mientras lo editabas. Recargalo y volvé a intentar.');
      }
      await tx.comprobanteLinea.deleteMany({ where: { tenantId: auth.tenantId, comprobanteId: id } });
      await tx.comprobanteAlicuota.deleteMany({ where: { tenantId: auth.tenantId, comprobanteId: id } });
      await tx.comprobanteLinea.createMany({
        data: calculo.lineas.map((l, n) => ({
          ...l,
          tenantId: auth.tenantId,
          comprobanteId: id,
          itemFacturableId: itemDeLinea[n] ?? null,
        })),
      });
      if (calculo.alicuotas.length) {
        await tx.comprobanteAlicuota.createMany({
          data: calculo.alicuotas.map((a) => ({ ...a, tenantId: auth.tenantId, comprobanteId: id })),
        });
      }
    }));
    return this.obtener(auth.tenantId, id);
  }

  async eliminar(tenantId: string, id: string) {
    const c = await this.buscar(tenantId, id);
    if (!EDITABLES.includes(c.estado as (typeof EDITABLES)[number]) || c.numero !== null || c.numeroReservado !== null) {
      throw new ConflictException('Solo se pueden eliminar borradores que nunca fueron autorizados.');
    }
    const intentos = await this.prisma.arcaLog.count({ where: { tenantId, comprobanteId: id } });
    if (intentos > 0) {
      throw new ConflictException('Este comprobante tiene intentos de emisión registrados en ARCA: no se puede eliminar.');
    }
    // Los ítems importados que lo formaban vuelven a estar disponibles.
    await this.prisma.$transaction(async (tx) => {
      await this.items.liberar(tx, tenantId, id);
      await tx.comprobante.delete({ where: { tenantId_id: { tenantId, id } } });
    });
  }

  // ── Borradores desde ítems importados (ARCHITECTURE.md §8.2 paso 4) ──────

  async generarDesdeItems(auth: AuthContext, dto: GenerarBorradoresDto) {
    if (!dto.itemIds?.length && !dto.importacionId) throw new BadRequestException('Indicá los ítems o la importación a facturar.');
    const items = await this.items.paraBorradores(auth.tenantId, { itemIds: dto.itemIds, importacionId: dto.importacionId });
    if (dto.itemIds?.length && items.length !== new Set(dto.itemIds).size) {
      throw new ConflictException(
        'Algunos ítems no se pueden facturar: tienen errores, ya están en un borrador o su importación no está confirmada.',
      );
    }
    if (!items.length) throw new BadRequestException('No hay ítems válidos para facturar (¿confirmaste la importación?).');

    const emisor = await this.tenants.obtenerEmisorCompleto(auth.tenantId);
    if (!dto.puntoVentaId) await this.tenants.asegurarPuntoVentaHomologacion(auth.tenantId, emisor.ambienteArca);
    const pv = dto.puntoVentaId
      ? await this.puntoVentaValido(auth.tenantId, dto.puntoVentaId, emisor.ambienteArca)
      : await this.prisma.puntoVenta.findFirst({
          where: { tenantId: auth.tenantId, ambiente: emisor.ambienteArca, activo: true },
          orderBy: { numero: 'asc' },
        });
    if (!pv) throw new BadRequestException('No hay un punto de venta activo para el ambiente actual. Cargalo en Configuración.');
    const fechaEmision = dto.fechaEmision ?? hoyArgentina();

    const grupos = agruparItems(items, dto.agrupacion ?? 'cliente');
    const clientes = new Map<string, Awaited<ReturnType<ClientesService['obtener']>>>();
    for (const g of grupos) {
      if (!clientes.has(g.clienteId)) clientes.set(g.clienteId, await this.clientes.obtener(auth.tenantId, g.clienteId));
      if (g.items.length > 200) {
        throw new BadRequestException(
          `El cliente ${clientes.get(g.clienteId)?.razonSocial} tiene ${g.items.length} ítems: el máximo por comprobante es 200. Agrupá por período o elegí menos ítems.`,
        );
      }
    }

    const creados = await this.prisma.$transaction(
      async (tx) => {
        const ids: string[] = [];
        for (const g of grupos) {
          const cliente = clientes.get(g.clienteId)!;
          const tipo = tipoComprobante(sugerirLetra(emisor.condicionIva, cliente.condicionIva), 'FACTURA');
          const lineas: LineaDto[] = g.items.map((i) => ({
            descripcion: i.descripcion,
            cantidad: i.cantidad.toString(),
            unidad: i.unidad,
            precioUnitario: i.precioUnitario.toString(),
            bonificacionPct: '0',
            alicuotaIva: i.alicuotaIva.toString(),
          }));
          const calculo = this.calcular(lineas, TIPOS_COMPROBANTE[tipo].letra);
          const fechas = fechasDeGrupo(g.items, fechaEmision, cliente.diasVencimiento);
          const comprobante = await tx.comprobante.create({
            data: {
              tenantId: auth.tenantId,
              tipo,
              ambiente: emisor.ambienteArca,
              clienteId: cliente.id,
              puntoVentaId: pv.id,
              fechaEmision: deYmdArca(fechaEmision),
              concepto: fechas.concepto,
              fechaServicioDesde: fecha(fechas.desde),
              fechaServicioHasta: fecha(fechas.hasta),
              fechaVtoPago: fecha(fechas.vtoPago),
              moneda: g.moneda,
              creadoPorId: auth.usuarioId ?? null,
              ...calculo.totales,
            },
          });
          await tx.comprobanteLinea.createMany({
            data: calculo.lineas.map((l, n) => ({
              ...l,
              tenantId: auth.tenantId,
              comprobanteId: comprobante.id,
              itemFacturableId: g.items[n].id,
            })),
          });
          if (calculo.alicuotas.length) {
            await tx.comprobanteAlicuota.createMany({
              data: calculo.alicuotas.map((a) => ({ ...a, tenantId: auth.tenantId, comprobanteId: comprobante.id })),
            });
          }
          await this.items.asignarABorrador(tx, auth.tenantId, g.items.map((i) => i.id), comprobante.id);
          ids.push(comprobante.id);
        }
        return ids;
      },
      { timeout: 60_000 },
    );

    const resumen = await this.prisma.comprobante.findMany({
      where: { tenantId: auth.tenantId, id: { in: creados } },
      select: { id: true, tipo: true, moneda: true, importeTotal: true, cliente: { select: { id: true, razonSocial: true } }, _count: { select: { lineas: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return { creados: resumen.length, items: items.length, comprobantes: resumen };
  }

  // ── Notas de crédito / débito ────────────────────────────────────────────

  async crearNota(auth: AuthContext, facturaId: string, dto: CrearNotaDto) {
    const factura = await this.buscar(auth.tenantId, facturaId);
    if (TIPOS_COMPROBANTE[factura.tipo].clase !== 'FACTURA') {
      throw new BadRequestException('Las notas se emiten asociadas a una factura.');
    }
    if (factura.estado !== 'EMITIDO') {
      throw new BadRequestException('Solo se pueden hacer notas sobre facturas emitidas y no anuladas.');
    }
    const letra = TIPOS_COMPROBANTE[factura.tipo].letra;
    const tipo = tipoComprobante(letra, dto.clase);
    const lineas = factura.lineas.map((l) => ({
      orden: l.orden,
      descripcion: l.descripcion,
      cantidad: l.cantidad,
      unidad: l.unidad,
      precioUnitario: l.precioUnitario,
      bonificacionPct: l.bonificacionPct,
      alicuotaIva: l.alicuotaIva,
      importeNeto: l.importeNeto,
      importeIva: l.importeIva,
      importeTotal: l.importeTotal,
    }));

    const nota = await this.prisma.comprobante.create({
      data: {
        tenantId: auth.tenantId,
        tipo,
        ambiente: factura.ambiente,
        clienteId: factura.clienteId,
        puntoVentaId: factura.puntoVentaId,
        fechaEmision: deYmdArca(hoyArgentina()),
        concepto: factura.concepto,
        fechaServicioDesde: factura.fechaServicioDesde,
        fechaServicioHasta: factura.fechaServicioHasta,
        fechaVtoPago: factura.fechaVtoPago,
        moneda: factura.moneda,
        cancelaMismaMoneda: factura.cancelaMismaMoneda,
        importeNetoGravado: factura.importeNetoGravado,
        importeNoGravado: factura.importeNoGravado,
        importeExento: factura.importeExento,
        importeIva: factura.importeIva,
        importeTributos: factura.importeTributos,
        importeTotal: factura.importeTotal,
        asociadoId: factura.id,
        // La nota es del mismo proyecto que su factura (la cuenta corriente aplica el mismo modo de IVA).
        proyectoId: factura.proyectoId,
        motivo: dto.motivo.trim(),
        creadoPorId: auth.usuarioId ?? null,
        lineas: { create: lineas },
        alicuotas: {
          create: factura.alicuotas.map((a) => ({
            arcaId: a.arcaId,
            baseImponible: a.baseImponible,
            importe: a.importe,
          })),
        },
      },
    });
    return this.obtener(auth.tenantId, nota.id);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private async puntoVentaValido(tenantId: string, id: string, ambiente: 'HOMOLOGACION' | 'PRODUCCION') {
    const pv = await this.prisma.puntoVenta.findUnique({ where: { tenantId_id: { tenantId, id } } });
    if (!pv) throw new BadRequestException('El punto de venta no existe.');
    if (!pv.activo) throw new BadRequestException(`El punto de venta ${pv.numero} está desactivado.`);
    if (pv.ambiente !== ambiente) {
      throw new BadRequestException(
        `El punto de venta ${pv.numero} es de ${pv.ambiente.toLowerCase()} y la empresa está en ${ambiente.toLowerCase()}.`,
      );
    }
    return pv;
  }

  private calcular(lineas: LineaDto[], letra: Letra) {
    try {
      const t = calcularTotales(lineas, letra);
      return {
        totales: {
          importeNetoGravado: t.importeNetoGravado.toFixed(2),
          importeNoGravado: t.importeNoGravado.toFixed(2),
          importeExento: t.importeExento.toFixed(2),
          importeIva: t.importeIva.toFixed(2),
          importeTributos: t.importeTributos.toFixed(2),
          importeTotal: t.importeTotal.toFixed(2),
        },
        lineas: lineas.map((l, i) => ({
          orden: i + 1,
          descripcion: l.descripcion.trim(),
          cantidad: l.cantidad,
          unidad: l.unidad,
          precioUnitario: l.precioUnitario,
          bonificacionPct: l.bonificacionPct ?? '0',
          alicuotaIva: l.alicuotaIva,
          importeNeto: t.lineas[i].importeNeto.toFixed(2),
          importeIva: t.lineas[i].importeIva.toFixed(2),
          importeTotal: t.lineas[i].importeTotal.toFixed(2),
        })),
        alicuotas: t.alicuotas.map((a) => ({
          arcaId: a.arcaId,
          baseImponible: a.baseImponible.toFixed(2),
          importe: a.importe.toFixed(2),
        })),
      };
    } catch (err) {
      if (err instanceof TotalesInvalidosError) throw new UnprocessableEntityException(err.message);
      throw err;
    }
  }
}
