import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Cheque, type EstadoCheque, type MovimientoCaja, type TipoCheque } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { UsuariosService, type AuthContext } from '../auth';
import { ClientesService } from '../clientes';
import { CuentaProveedoresService, MaterialesService } from '../materiales';
import { TenantsService } from '../tenants';
import { aHora, aMinutos, aYmd, DIAS_CHEQUES_PROXIMOS, DIAS_MAXIMOS_RANGO, deYmd, hoyYmd, INICIO_TURNO_TARDE, resumirCaja, sumarDias, TURNOS, turnoAhora, validarMovimiento } from './domain/caja';
import { excelResumen, MAX_MOVIMIENTOS_EXPORTACION, pdfResumen } from './exportar-resumen';
import type { ActualizarChequeDto, ClienteRapidoDto, ConfiguracionCajaDto, CrearChequeDto, DatosChequeDto, ListarChequesQuery, MovimientoCajaDto, RangoCajaQuery, ResumenCajaQuery } from './dto/caja.dto';

type Tx = Prisma.TransactionClient;

const INCLUDE_MOVIMIENTO = {
  proveedor: { select: { id: true, nombre: true } },
  cliente: { select: { id: true, razonSocial: true } },
  cheque: { select: { id: true, tipo: true, estado: true, banco: true, numero: true, fechaPago: true } },
} as const;
type MovimientoConRelaciones = Prisma.MovimientoCajaGetPayload<{ include: typeof INCLUDE_MOVIMIENTO }>;

const INCLUDE_CHEQUE = {
  proveedor: { select: { id: true, nombre: true } },
  movimientos: { select: { id: true, tipo: true, fecha: true, categoria: true }, orderBy: { fecha: 'asc' as const } },
} as const;
type ChequeConRelaciones = Prisma.ChequeGetPayload<{ include: typeof INCLUDE_CHEQUE }>;

/** Estados que puede tener cada tipo de cheque. */
const ESTADOS_POR_TIPO: Record<TipoCheque, EstadoCheque[]> = {
  PROPIO: ['ENTREGADO', 'RECHAZADO', 'ANULADO'],
  TERCERO: ['EN_CARTERA', 'ENTREGADO', 'DEPOSITADO', 'RECHAZADO'],
};

const SOLO_LO_TUYO = 'Solo podés cambiar o borrar lo que cargaste hoy.';
const CHEQUES_OFICINA = 'Los pagos con cheque los carga la oficina.';

const esEmpleado = (auth: AuthContext) => auth.perfil === 'EMPLEADO';
const cuit = (v: string | null | undefined) => (v ? v.replace(/-/g, '') : null);

function fecha(ymd: string, campo: string): Date {
  const d = deYmd(ymd);
  if (!d) throw new BadRequestException(`${campo} no es una fecha válida.`);
  return d;
}

/**
 * Caja de comercios con mostrador: lo que entra y sale en cada turno, los cheques y el resumen.
 * Perfil EMPLEADO: carga y ve solo lo suyo del día; el resto (otros días, cheques, resumen) es de la oficina.
 */
@Injectable()
export class CajaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usuarios: UsuariosService,
    private readonly materiales: MaterialesService,
    private readonly cuentaProveedores: CuentaProveedoresService,
    private readonly clientes: ClientesService,
    private readonly tenants: TenantsService,
  ) {}

  // ───────────────────────────── Caja del día ─────────────────────────────

  /** Los movimientos de un día con los totales por turno. El empleado ve solo lo que cargó hoy. */
  async dia(auth: AuthContext, fechaPedida?: string) {
    const hoy = hoyYmd();
    const ymd = esEmpleado(auth) ? hoy : (fechaPedida ?? hoy);
    const dia = fecha(ymd, 'La fecha');
    const movimientos = await this.prisma.movimientoCaja.findMany({
      where: { tenantId: auth.tenantId, fecha: dia, ...(esEmpleado(auth) ? { creadoPorId: auth.usuarioId ?? '-' } : {}) },
      include: INCLUDE_MOVIMIENTO,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const turnos = Object.fromEntries(
      TURNOS.map((t) => {
        const r = resumirCaja(movimientos.filter((m) => m.turno === t));
        return [t, { ingresos: r.ingresos, egresos: r.egresos, saldo: r.saldo, ingresosPorCategoria: r.ingresosPorCategoria, egresosPorCategoria: r.egresosPorCategoria, porMedio: r.porMedio }];
      }),
    );
    const total = resumirCaja(movimientos);
    return {
      fecha: ymd,
      hoy,
      turnoActual: turnoAhora(new Date(), await this.inicioTurnoTarde(auth.tenantId)),
      soloLoMio: esEmpleado(auth),
      // El mostrador ve solo la lista de lo que cargó: los totales son de la oficina.
      turnos: esEmpleado(auth) ? null : turnos,
      total: esEmpleado(auth) ? null : { ingresos: total.ingresos, egresos: total.egresos, saldo: total.saldo, porMedio: total.porMedio },
      movimientos: await this.vistas(auth, movimientos),
    };
  }

  /** Proveedores activos para elegir en un pago. */
  async proveedores(tenantId: string) {
    const lista = await this.materiales.listarProveedores(tenantId, {});
    return lista.map((p) => ({ id: p.id, nombre: p.nombre }));
  }

  /** Clientes activos para elegir en un reparto (a quién se le entregó). */
  async clientesParaReparto(tenantId: string) {
    const lista = await this.clientes.todosParaCuentas(tenantId);
    return lista.filter((c) => c.activo).map((c) => ({ id: c.id, nombre: c.razonSocial }));
  }

  /** Alta rápida desde un reparto: solo el nombre, como consumidor final. La oficina completa los datos después. */
  async crearClienteRapido(tenantId: string, dto: ClienteRapidoDto) {
    const c = await this.clientes.crear(tenantId, { razonSocial: dto.nombre, tipoDocumento: 'CONSUMIDOR_FINAL', numeroDocumento: '0', condicionIva: 'CONSUMIDOR_FINAL' });
    return { id: c.id, nombre: c.razonSocial };
  }

  // ───────────────────────────── Configuración ─────────────────────────────

  async configuracion(tenantId: string) {
    return { horaTurnoTarde: aHora(await this.inicioTurnoTarde(tenantId)) };
  }

  async guardarConfiguracion(tenantId: string, dto: ConfiguracionCajaDto) {
    const inicioTurnoTarde = aMinutos(dto.horaTurnoTarde);
    await this.prisma.configuracionCaja.upsert({ where: { tenantId }, create: { tenantId, inicioTurnoTarde }, update: { inicioTurnoTarde } });
    return this.configuracion(tenantId);
  }

  /** Desde qué minuto del día es turno tarde en la empresa (sin configurar: las 14). */
  private async inicioTurnoTarde(tenantId: string) {
    const c = await this.prisma.configuracionCaja.findUnique({ where: { tenantId } });
    return c?.inicioTurnoTarde ?? INICIO_TURNO_TARDE;
  }

  async crearMovimiento(auth: AuthContext, dto: MovimientoCajaDto) {
    const ymd = esEmpleado(auth) ? hoyYmd() : (dto.fecha ?? hoyYmd());
    const dia = this.fechaHastaHoy(ymd);
    if (esEmpleado(auth) && dto.tipo === 'EGRESO' && dto.medio === 'CHEQUE') throw new ForbiddenException(CHEQUES_OFICINA);
    if (dto.cheque && dto.chequeId) throw new BadRequestException('Cargá un cheque nuevo o elegí uno de la cartera, no los dos.');
    if (dto.tipo === 'INGRESO' && dto.chequeId) throw new BadRequestException('Un cheque que entra se carga con sus datos.');
    const proveedorId = dto.proveedorId ?? null;
    const clienteId = dto.clienteId ?? null;
    const error = validarMovimiento({ tipo: dto.tipo, categoria: dto.categoria, medio: dto.medio, proveedorId, clienteId, concepto: dto.concepto, conCheque: Boolean(dto.cheque || dto.chequeId) });
    if (error) throw new BadRequestException(error);
    const turnoDeAhora = turnoAhora(new Date(), await this.inicioTurnoTarde(auth.tenantId));

    const id = await this.conErroresDeFk(() =>
      this.prisma.$transaction(async (tx) => {
        let chequeId: string | null = null;
        if (dto.cheque) chequeId = await this.crearChequeDeMovimiento(tx, auth, dto.tipo, dto.cheque, dto.importe, proveedorId);
        else if (dto.chequeId) chequeId = await this.entregarDeCartera(tx, auth.tenantId, dto.chequeId, dto.importe, proveedorId);
        const m = await tx.movimientoCaja.create({
          data: {
            tenantId: auth.tenantId,
            tipo: dto.tipo,
            fecha: dia,
            // El mostrador no elige el turno: sale de la hora en que carga.
            turno: esEmpleado(auth) ? turnoDeAhora : (dto.turno ?? turnoDeAhora),
            categoria: dto.categoria,
            medio: dto.medio,
            importe: dto.importe,
            concepto: dto.concepto ?? null,
            proveedorId,
            clienteId,
            chequeId,
            observaciones: dto.observaciones ?? null,
            creadoPorId: auth.usuarioId ?? null,
          },
        });
        await this.sincronizarCuentaProveedor(tx, auth.tenantId, m);
        return m.id;
      }),
    );
    return { id };
  }

  async actualizarMovimiento(auth: AuthContext, id: string, dto: MovimientoCajaDto) {
    const actual = await this.movimientoEditable(auth, id);
    const dia = esEmpleado(auth) ? actual.fecha : this.fechaHastaHoy(dto.fecha ?? aYmd(actual.fecha)!);
    const proveedorId = dto.proveedorId ?? null;

    if (actual.chequeId) {
      if (dto.tipo !== actual.tipo || dto.medio !== 'CHEQUE' || !new Decimal(dto.importe).eq(actual.importe.toString())) {
        throw new BadRequestException('Este movimiento tiene un cheque: para cambiar el tipo, el medio o el importe, borralo y cargalo de nuevo.');
      }
    } else if (dto.medio === 'CHEQUE') {
      throw new BadRequestException('Para cobrar o pagar con cheque, cargá un movimiento nuevo.');
    }
    const clienteId = dto.clienteId ?? null;
    const error = validarMovimiento({ tipo: dto.tipo, categoria: dto.categoria, medio: dto.medio, proveedorId, clienteId, concepto: dto.concepto, conCheque: Boolean(actual.chequeId) });
    if (error) throw new BadRequestException(error);

    await this.conErroresDeFk(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.movimientoCaja.updateMany({
          where: { tenantId: auth.tenantId, id },
          data: {
            tipo: dto.tipo,
            fecha: dia,
            turno: esEmpleado(auth) ? actual.turno : (dto.turno ?? actual.turno),
            categoria: dto.categoria,
            medio: dto.medio,
            importe: dto.importe,
            concepto: dto.concepto ?? null,
            proveedorId,
            clienteId,
            observaciones: dto.observaciones ?? null,
          },
        });
        await this.sincronizarCuentaProveedor(tx, auth.tenantId, { id, categoria: dto.categoria, proveedorId, importe: dto.importe, fecha: dia, concepto: dto.concepto ?? null, creadoPorId: actual.creadoPorId });
        // El cheque entregado sigue al proveedor del pago.
        if (actual.chequeId && actual.tipo === 'EGRESO') {
          await tx.cheque.updateMany({ where: { tenantId: auth.tenantId, id: actual.chequeId }, data: { proveedorId } });
        }
      }),
    );
    return { id };
  }

  /**
   * Borra un movimiento y deshace lo que hizo con su cheque: el que entró se borra (si sigue en cartera),
   * el propio entregado se borra y el de terceros entregado vuelve a la cartera.
   */
  async eliminarMovimiento(auth: AuthContext, id: string) {
    const actual = await this.movimientoEditable(auth, id);
    await this.prisma.$transaction(async (tx) => {
      const cheque = actual.chequeId ? await tx.cheque.findUnique({ where: { tenantId_id: { tenantId: auth.tenantId, id: actual.chequeId } } }) : null;
      if (cheque && actual.tipo === 'INGRESO' && cheque.estado !== 'EN_CARTERA') {
        throw new BadRequestException('El cheque de este ingreso ya se usó o se depositó: no se puede borrar.');
      }
      await tx.movimientoCaja.deleteMany({ where: { tenantId: auth.tenantId, id } });
      if (!cheque) return;
      const otros = await tx.movimientoCaja.count({ where: { tenantId: auth.tenantId, chequeId: cheque.id } });
      if (actual.tipo === 'EGRESO' && cheque.tipo === 'TERCERO') {
        await tx.cheque.updateMany({ where: { tenantId: auth.tenantId, id: cheque.id }, data: { estado: 'EN_CARTERA', proveedorId: null } });
      } else if (!otros) {
        await tx.cheque.deleteMany({ where: { tenantId: auth.tenantId, id: cheque.id } });
      }
    });
    return { id };
  }

  /** Un pago a proveedor de la caja queda también en la cuenta corriente del proveedor (y se saca si deja de serlo). */
  private sincronizarCuentaProveedor(
    tx: Tx,
    tenantId: string,
    m: Pick<MovimientoCaja, 'id' | 'categoria' | 'proveedorId' | 'fecha' | 'concepto' | 'creadoPorId'> & { importe: Decimal.Value | Prisma.Decimal },
  ) {
    const pago = m.categoria === 'PAGO_PROVEEDOR' && m.proveedorId ? { proveedorId: m.proveedorId, importe: m.importe.toString(), fecha: m.fecha, concepto: m.concepto, creadoPorId: m.creadoPorId } : null;
    return this.cuentaProveedores.sincronizarPagoDeCaja(tx, tenantId, m.id, pago);
  }

  // ───────────────────────────── Oficina ─────────────────────────────

  /** Movimientos de un rango, el más nuevo primero (para revisar egresos, repartos, etc.). */
  async movimientos(auth: AuthContext, q: RangoCajaQuery) {
    const { desde, hasta } = this.rango(q.desde, q.hasta);
    const movimientos = await this.prisma.movimientoCaja.findMany({
      where: { tenantId: auth.tenantId, fecha: { gte: desde, lte: hasta }, ...(q.tipo ? { tipo: q.tipo } : {}), ...(q.categoria ? { categoria: q.categoria } : {}) },
      include: INCLUDE_MOVIMIENTO,
      orderBy: [{ fecha: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 1000,
    });
    return this.vistas(auth, movimientos);
  }

  /** Entradas y salidas de un período, pagos por proveedor y los cheques que hay que mirar. */
  async resumen(tenantId: string, q: ResumenCajaQuery) {
    const { desde, hasta } = this.rango(q.desde, q.hasta);
    const hoy = hoyYmd();
    const limite = fecha(sumarDias(hoy, DIAS_CHEQUES_PROXIMOS), 'El límite');
    const [movimientos, cartera, propios] = await Promise.all([
      this.prisma.movimientoCaja.findMany({
        where: { tenantId, fecha: { gte: desde, lte: hasta } },
        select: { tipo: true, fecha: true, turno: true, categoria: true, medio: true, importe: true, proveedorId: true, proveedor: { select: { nombre: true } }, clienteId: true, cliente: { select: { razonSocial: true } } },
      }),
      this.prisma.cheque.findMany({ where: { tenantId, tipo: 'TERCERO', estado: 'EN_CARTERA' }, orderBy: [{ fechaPago: 'asc' }, { id: 'asc' }] }),
      this.prisma.cheque.findMany({
        where: { tenantId, tipo: 'PROPIO', estado: 'ENTREGADO', fechaPago: { gte: fecha(hoy, 'Hoy'), lte: limite } },
        include: { proveedor: { select: { nombre: true } } },
        orderBy: [{ fechaPago: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const pagos = new Map<string, { proveedorId: string; nombre: string; total: Decimal; cantidad: number }>();
    for (const m of movimientos) {
      if (m.tipo !== 'EGRESO' || !m.proveedorId) continue;
      const p = pagos.get(m.proveedorId) ?? { proveedorId: m.proveedorId, nombre: m.proveedor?.nombre ?? '', total: new Decimal(0), cantidad: 0 };
      p.total = p.total.plus(m.importe.toString());
      p.cantidad += 1;
      pagos.set(m.proveedorId, p);
    }
    // Lo que entró por repartos, por cliente (base de la liquidación mensual de cada uno).
    const repartos = new Map<string, { clienteId: string; nombre: string; total: Decimal; cantidad: number }>();
    for (const m of movimientos) {
      if (m.categoria !== 'REPARTO' || !m.clienteId) continue;
      const r = repartos.get(m.clienteId) ?? { clienteId: m.clienteId, nombre: m.cliente?.razonSocial ?? '', total: new Decimal(0), cantidad: 0 };
      r.total = r.total.plus(m.importe.toString());
      r.cantidad += 1;
      repartos.set(m.clienteId, r);
    }
    const suma = (cs: Cheque[]) => cs.reduce((t, c) => t.plus(c.importe.toString()), new Decimal(0)).toFixed(2);
    const corto = (c: Cheque & { proveedor?: { nombre: string } | null }) => ({
      id: c.id,
      banco: c.banco,
      numero: c.numero,
      librador: c.librador,
      proveedor: c.proveedor?.nombre ?? null,
      fechaPago: aYmd(c.fechaPago),
      importe: c.importe.toFixed(2),
      vencido: aYmd(c.fechaPago)! < hoy,
    });
    const carteraProxima = cartera.filter((c) => c.fechaPago <= limite);

    return {
      desde: q.desde,
      hasta: q.hasta,
      ...resumirCaja(movimientos.map((m) => ({ ...m, importe: m.importe.toString() }))),
      pagosPorProveedor: [...pagos.values()]
        .sort((a, b) => b.total.comparedTo(a.total))
        .map((p) => ({ proveedorId: p.proveedorId, nombre: p.nombre, total: p.total.toFixed(2), cantidad: p.cantidad })),
      repartosPorCliente: [...repartos.values()]
        .sort((a, b) => b.total.comparedTo(a.total))
        .map((r) => ({ clienteId: r.clienteId, nombre: r.nombre, total: r.total.toFixed(2), cantidad: r.cantidad })),
      cheques: {
        diasProximos: DIAS_CHEQUES_PROXIMOS,
        enCartera: { cantidad: cartera.length, total: suma(cartera) },
        aCobrar: carteraProxima.map(corto),
        propiosADebitar: { cantidad: propios.length, total: suma(propios), cheques: propios.map(corto) },
      },
    };
  }

  /** El resumen del período en Excel (con día por día y cada movimiento) o en PDF. */
  async exportarResumen(tenantId: string, q: ResumenCajaQuery, formato: 'excel' | 'pdf'): Promise<{ archivo: Buffer; nombre: string }> {
    const [r, emisor] = await Promise.all([this.resumen(tenantId, q), this.tenants.obtenerEmisor(tenantId)]);
    const nombre = `caja_${q.desde}${q.desde === q.hasta ? '' : `_${q.hasta}`}`;
    if (formato === 'pdf') {
      const plantilla = await this.tenants.obtenerPlantilla(tenantId);
      const lineas = [emisor.razonSocial && emisor.razonSocial !== emisor.nombreFantasia ? emisor.razonSocial : '', emisor.domicilioFiscal ?? '', emisor.telefono ? `Tel. ${emisor.telefono}` : ''].filter(Boolean);
      const archivo = await pdfResumen(r, { nombre: emisor.nombreFantasia, lineas }, { colorPrimario: plantilla.colorPrimario, logo: plantilla.logo });
      return { archivo, nombre: `${nombre}.pdf` };
    }
    const { desde, hasta } = this.rango(q.desde, q.hasta);
    const movimientos = await this.prisma.movimientoCaja.findMany({
      where: { tenantId, fecha: { gte: desde, lte: hasta } },
      include: INCLUDE_MOVIMIENTO,
      orderBy: [{ fecha: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_MOVIMIENTOS_EXPORTACION + 1,
    });
    if (movimientos.length > MAX_MOVIMIENTOS_EXPORTACION) throw new BadRequestException('Hay demasiados movimientos para exportar de una vez: acortá el período.');
    const nombres = await this.usuarios.nombres(
      tenantId,
      movimientos.map((m) => m.creadoPorId).filter((x): x is string => Boolean(x)),
    );
    const filas = movimientos.map((m) => ({
      fecha: aYmd(m.fecha)!,
      turno: m.turno,
      tipo: m.tipo,
      categoria: m.categoria,
      medio: m.medio,
      importe: m.importe.toFixed(2),
      detalle: [m.concepto, m.observaciones].filter(Boolean).join(' · '),
      quien: m.proveedor?.nombre ?? m.cliente?.razonSocial ?? '',
      cargadoPor: (m.creadoPorId && nombres.get(m.creadoPorId)) || '',
    }));
    return { archivo: await excelResumen(r, filas, emisor.nombreFantasia), nombre: `${nombre}.xlsx` };
  }

  // ───────────────────────────── Cheques ─────────────────────────────

  async cheques(tenantId: string, q: ListarChequesQuery) {
    const lista = await this.prisma.cheque.findMany({
      where: { tenantId, ...(q.estado ? { estado: q.estado } : {}), ...(q.tipo ? { tipo: q.tipo } : {}) },
      include: INCLUDE_CHEQUE,
      orderBy: [{ fechaPago: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: 1000,
    });
    return lista.map((c) => this.vistaCheque(c));
  }

  async crearCheque(auth: AuthContext, dto: CrearChequeDto) {
    const estado = dto.estado ?? (dto.tipo === 'TERCERO' ? 'EN_CARTERA' : 'ENTREGADO');
    if (!ESTADOS_POR_TIPO[dto.tipo].includes(estado)) throw new BadRequestException(this.estadoInvalido(dto.tipo));
    const c = await this.conErroresDeFk(() =>
      this.prisma.cheque.create({
        data: { tenantId: auth.tenantId, tipo: dto.tipo, estado, importe: dto.importe, proveedorId: dto.proveedorId ?? null, observaciones: dto.observaciones ?? null, creadoPorId: auth.usuarioId ?? null, ...this.datosCheque(dto) },
      }),
    );
    return { id: c.id };
  }

  async actualizarCheque(tenantId: string, id: string, dto: ActualizarChequeDto) {
    const c = await this.prisma.cheque.findUnique({ where: { tenantId_id: { tenantId, id } }, include: INCLUDE_CHEQUE });
    if (!c) throw new NotFoundException('No encontramos ese cheque.');
    if (dto.estado && !ESTADOS_POR_TIPO[c.tipo].includes(dto.estado)) throw new BadRequestException(this.estadoInvalido(c.tipo));
    const entregadoEnCaja = c.movimientos.some((m) => m.tipo === 'EGRESO');
    if (dto.estado === 'EN_CARTERA' && entregadoEnCaja) throw new BadRequestException('Ese cheque se entregó en un pago de la caja: para que vuelva a la cartera, borrá ese pago.');
    if (dto.importe && c.movimientos.length && !new Decimal(dto.importe).eq(c.importe.toString())) {
      throw new BadRequestException('El importe de un cheque que está en la caja se cambia borrando el movimiento y cargándolo de nuevo.');
    }
    const fechaPago = dto.fechaPago ? fecha(dto.fechaPago, 'La fecha de pago') : undefined;
    const fechaEmision = dto.fechaEmision === undefined ? undefined : dto.fechaEmision === null ? null : fecha(dto.fechaEmision, 'La fecha de emisión');
    if ((fechaEmision ?? c.fechaEmision) && (fechaPago ?? c.fechaPago) < (fechaEmision ?? c.fechaEmision)!) {
      throw new BadRequestException('La fecha de pago no puede ser anterior a la de emisión.');
    }
    await this.prisma.cheque.updateMany({
      where: { tenantId, id },
      data: {
        banco: dto.banco,
        numero: dto.numero,
        librador: dto.librador,
        cuitLibrador: dto.cuitLibrador === undefined ? undefined : cuit(dto.cuitLibrador),
        fechaEmision,
        fechaPago,
        importe: dto.importe,
        estado: dto.estado,
        observaciones: dto.observaciones,
      },
    });
    return { id };
  }

  async eliminarCheque(tenantId: string, id: string) {
    const usado = await this.prisma.movimientoCaja.count({ where: { tenantId, chequeId: id } });
    if (usado) throw new BadRequestException('Ese cheque está en la caja: borrá el movimiento y se va con él.');
    const { count } = await this.prisma.cheque.deleteMany({ where: { tenantId, id } });
    if (!count) throw new NotFoundException('No encontramos ese cheque.');
    return { id };
  }

  // ───────────────────────────── Internos ─────────────────────────────

  private async crearChequeDeMovimiento(tx: Tx, auth: AuthContext, tipo: 'INGRESO' | 'EGRESO', datos: DatosChequeDto, importe: string, proveedorId: string | null) {
    const c = await tx.cheque.create({
      data: {
        tenantId: auth.tenantId,
        // Entra: de un cliente, queda en cartera. Sale: lo libra la empresa y se entrega.
        tipo: tipo === 'INGRESO' ? 'TERCERO' : 'PROPIO',
        estado: tipo === 'INGRESO' ? 'EN_CARTERA' : 'ENTREGADO',
        importe,
        proveedorId: tipo === 'EGRESO' ? proveedorId : null,
        creadoPorId: auth.usuarioId ?? null,
        ...this.datosCheque(datos),
      },
    });
    return c.id;
  }

  /** Endosa un cheque de terceros de la cartera: tiene que seguir en cartera y valer lo mismo que el pago. */
  private async entregarDeCartera(tx: Tx, tenantId: string, chequeId: string, importe: string, proveedorId: string | null) {
    const c = await tx.cheque.findUnique({ where: { tenantId_id: { tenantId, id: chequeId } } });
    if (!c) throw new NotFoundException('No encontramos ese cheque.');
    if (c.tipo !== 'TERCERO' || c.estado !== 'EN_CARTERA') throw new BadRequestException('Ese cheque ya no está en la cartera.');
    if (!new Decimal(importe).eq(c.importe.toString())) throw new BadRequestException(`El importe tiene que ser el del cheque ($${c.importe.toFixed(2)}).`);
    const { count } = await tx.cheque.updateMany({ where: { tenantId, id: chequeId, estado: 'EN_CARTERA' }, data: { estado: 'ENTREGADO', proveedorId } });
    if (!count) throw new BadRequestException('Ese cheque ya no está en la cartera.');
    return chequeId;
  }

  private datosCheque(d: DatosChequeDto) {
    const fechaPago = fecha(d.fechaPago, 'La fecha de pago del cheque');
    const fechaEmision = d.fechaEmision ? fecha(d.fechaEmision, 'La fecha de emisión') : null;
    if (fechaEmision && fechaPago < fechaEmision) throw new BadRequestException('La fecha de pago no puede ser anterior a la de emisión.');
    return { banco: d.banco, numero: d.numero, librador: d.librador ?? null, cuitLibrador: cuit(d.cuitLibrador), fechaEmision, fechaPago };
  }

  /** El movimiento existe y quien pide lo puede tocar (el empleado: solo lo suyo de hoy). */
  private async movimientoEditable(auth: AuthContext, id: string): Promise<MovimientoCaja> {
    const m = await this.prisma.movimientoCaja.findUnique({ where: { tenantId_id: { tenantId: auth.tenantId, id } } });
    if (!m) throw new NotFoundException('No encontramos ese movimiento.');
    if (esEmpleado(auth) && (m.creadoPorId !== auth.usuarioId || aYmd(m.fecha) !== hoyYmd())) throw new ForbiddenException(SOLO_LO_TUYO);
    return m;
  }

  private fechaHastaHoy(ymd: string): Date {
    const d = fecha(ymd, 'La fecha');
    if (ymd > hoyYmd()) throw new BadRequestException('La fecha no puede ser posterior a hoy.');
    return d;
  }

  private rango(desdeYmd: string, hastaYmd: string) {
    const desde = fecha(desdeYmd, 'La fecha desde');
    const hasta = fecha(hastaYmd, 'La fecha hasta');
    if (hasta < desde) throw new BadRequestException('La fecha hasta no puede ser anterior a la fecha desde.');
    if (hasta.getTime() - desde.getTime() > DIAS_MAXIMOS_RANGO * 86_400_000) throw new BadRequestException('Elegí un período de hasta un año.');
    return { desde, hasta };
  }

  private estadoInvalido(tipo: TipoCheque) {
    return tipo === 'PROPIO' ? 'Un cheque propio puede estar entregado, rechazado o anulado.' : 'Un cheque de terceros puede estar en cartera, entregado, depositado o rechazado.';
  }

  /** Un proveedor o cheque de otra empresa (o inexistente) choca con la FK compuesta. */
  private async conErroresDeFk<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
        const campo = String(err.meta?.field_name ?? '');
        throw new BadRequestException(campo.includes('cheque') ? 'No encontramos ese cheque.' : campo.includes('cliente') ? 'No encontramos ese cliente.' : 'No encontramos ese proveedor.');
      }
      throw err;
    }
  }

  private async vistas(auth: AuthContext, movimientos: MovimientoConRelaciones[]) {
    const nombres = await this.usuarios.nombres(
      auth.tenantId,
      movimientos.map((m) => m.creadoPorId).filter((x): x is string => Boolean(x)),
    );
    const hoy = hoyYmd();
    return movimientos.map((m) => ({
      id: m.id,
      tipo: m.tipo,
      fecha: aYmd(m.fecha),
      turno: m.turno,
      categoria: m.categoria,
      medio: m.medio,
      importe: m.importe.toFixed(2),
      concepto: m.concepto,
      proveedor: m.proveedor,
      cliente: m.cliente ? { id: m.cliente.id, nombre: m.cliente.razonSocial } : null,
      cheque: m.cheque ? { ...m.cheque, fechaPago: aYmd(m.cheque.fechaPago) } : null,
      observaciones: m.observaciones,
      creadoPor: m.creadoPorId ? { id: m.creadoPorId, nombre: nombres.get(m.creadoPorId) ?? null } : null,
      puedeEditar: !esEmpleado(auth) || (m.creadoPorId === auth.usuarioId && aYmd(m.fecha) === hoy),
      createdAt: m.createdAt,
    }));
  }

  private vistaCheque(c: ChequeConRelaciones) {
    return {
      id: c.id,
      tipo: c.tipo,
      estado: c.estado,
      banco: c.banco,
      numero: c.numero,
      librador: c.librador,
      cuitLibrador: c.cuitLibrador,
      fechaEmision: aYmd(c.fechaEmision),
      fechaPago: aYmd(c.fechaPago),
      importe: c.importe.toFixed(2),
      proveedor: c.proveedor,
      observaciones: c.observaciones,
      movimientos: c.movimientos.map((m) => ({ ...m, fecha: aYmd(m.fecha) })),
      vencido: aYmd(c.fechaPago)! < hoyYmd(),
    };
  }
}
