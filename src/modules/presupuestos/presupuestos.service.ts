import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, type EstadoPresupuesto, type ItemBiblioteca, type Moneda, type Presupuesto, type PresupuestoItem } from '@prisma/client';
import Decimal from 'decimal.js';
import type { AuthContext } from '../auth';
import { ClientesService } from '../clientes';
import { ProyectosService } from '../cuenta-corriente';
import { TenantsService } from '../tenants';
import { EMAIL_PORT, type EmailPort } from '../../shared/email/email';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { formatearCuit } from '../../shared/util/cuit';
import { ITEMS_INICIALES, OBSERVACIONES_INICIALES } from './biblioteca-inicial';
import { aumentarPrecio, cambiosBiblioteca, claveDescripcion, materialesDeItems, type ItemGuardado, type ItemUsado, type ParteReceta } from './domain/biblioteca';
import { asuntoPresupuesto, htmlPresupuesto, textoPresupuesto, type CorreoPresupuesto } from './domain/correo-presupuesto';
import { formatoEnLinea, sanearFormato, textoPlano } from './domain/formato';
import {
  acordadoDesdePresupuesto,
  calcularTotales,
  errorPlanPagos,
  estadoVigente,
  importeRenglon,
  importesPlanPagos,
  numeroPresupuesto,
  PresupuestoInvalidoError,
  puedePasar,
  unitarioDesdeTotal,
  vencimientoPorValidez,
  type PartePlanPagos,
  type Superficie,
} from './domain/presupuesto';
import type {
  AumentarPreciosDto,
  CrearProyectoDesdePresupuestoDto,
  EnviarPresupuestoEmailDto,
  GuardarPresupuestoDto,
  ItemBibliotecaDto,
  ListarPresupuestosQuery,
  ObservacionCatalogoDto,
} from './dto/presupuestos.dto';
import { generarPdfPresupuesto } from './pdf-presupuesto';

const ZONA = 'America/Argentina/Buenos_Aires';
const deYmd = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const aYmd = (d: Date) => d.toISOString().slice(0, 10);
const hoyAr = () => deYmd(new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date()));
const TX = { timeout: 20_000, maxWait: 10_000 } as const;

/** Copia de los datos del cliente que van en el presupuesto. */
export interface ClienteSnapshot {
  razonSocial: string;
  documento: string | null;
  domicilio: string | null;
  condicionIva: string;
}

/** Copia de los datos de la empresa que van en el encabezado. */
export interface EmisorSnapshot {
  nombre: string;
  cuit: string | null;
  domicilio: string | null;
  telefono: string | null;
  email: string | null;
  ingresosBrutos: string | null;
  inicioActividades: string | null;
  condicionIva: string | null;
}

type PresupuestoConItems = Presupuesto & { items: PresupuestoItem[] };

/**
 * Presupuestos: numeración automática por empresa (P-0000001), biblioteca de ítems y catálogo de
 * observaciones, tres formas de cotizar, IVA configurable, vencimiento automático, duplicar, estados,
 * PDF y crear el proyecto desde un presupuesto aceptado. No es comprobante fiscal: no va a ARCA ni
 * genera deuda.
 */
@Injectable()
export class PresupuestosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clientes: ClientesService,
    private readonly tenants: TenantsService,
    private readonly proyectos: ProyectosService,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
  ) {}

  // ───────────────────────────── Lectura ─────────────────────────────

  /** Pasa a vencido lo que llegó a su fecha sin aceptarse ni rechazarse. */
  // Una sola sentencia: con updateMany Prisma abre una transacción (BEGIN, UPDATE, COMMIT) y cada vuelta
  // a la base se nota en el listado.
  private async vencer(tenantId?: string) {
    await this.prisma.$executeRaw`
      UPDATE "presupuestos" SET "estado" = 'VENCIDO', "updatedAt" = now()
      WHERE ${tenantId ? Prisma.sql`"tenantId" = ${tenantId}` : Prisma.sql`TRUE`}
        AND "estado" IN ('BORRADOR', 'ENVIADO') AND "fechaVencimiento" < ${aYmd(hoyAr())}::date`;
  }

  /** Todos los días a la medianoche (además de al consultar). */
  @Cron('5 0 * * *', { name: 'presupuestos-vencidos', timeZone: ZONA })
  async vencerTodos() {
    await this.vencer();
  }

  async listar(tenantId: string, q: ListarPresupuestosQuery) {
    await this.vencer(tenantId);
    const texto = q.q?.trim();
    const numero = texto && /^(p-?)?\d+$/i.test(texto) ? Number(texto.replace(/\D/g, '')) : null;
    const filas = await this.prisma.presupuesto.findMany({
      where: {
        tenantId,
        ...(q.estado ? { estado: q.estado } : {}),
        ...(q.clienteId ? { clienteId: q.clienteId } : {}),
        ...(texto
          ? {
              OR: [
                ...(numero ? [{ numero }] : []),
                { titulo: { contains: texto, mode: 'insensitive' as const } },
                { lugar: { contains: texto, mode: 'insensitive' as const } },
                { cliente: { razonSocial: { contains: texto, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      include: { cliente: { select: { id: true, razonSocial: true } } },
      orderBy: { numero: 'desc' },
      take: 300,
    });
    return filas.map((p) => ({
      id: p.id,
      numero: numeroPresupuesto(p.numero),
      fecha: aYmd(p.fecha),
      fechaVencimiento: aYmd(p.fechaVencimiento),
      estado: p.estado,
      titulo: p.titulo,
      lugar: p.lugar,
      moneda: p.moneda,
      total: p.total.toFixed(2),
      cliente: p.cliente,
      proyectoId: p.proyectoId,
    }));
  }

  private async buscar(tenantId: string, id: string): Promise<PresupuestoConItems> {
    const p = await this.prisma.presupuesto.findUnique({ where: { tenantId_id: { tenantId, id } }, include: { items: { orderBy: { orden: 'asc' } } } });
    if (!p) throw new NotFoundException('No encontramos ese presupuesto.');
    const vigente = estadoVigente(p.estado, p.fechaVencimiento, hoyAr());
    if (vigente !== p.estado) {
      await this.prisma.presupuesto.update({ where: { tenantId_id: { tenantId, id } }, data: { estado: vigente } });
      p.estado = vigente;
    }
    return p;
  }

  private vista(p: PresupuestoConItems & { cliente?: { id: string; razonSocial: string } }) {
    return {
      id: p.id,
      numero: numeroPresupuesto(p.numero),
      fecha: aYmd(p.fecha),
      fechaVencimiento: aYmd(p.fechaVencimiento),
      estado: p.estado,
      clienteId: p.clienteId,
      titulo: p.titulo,
      lugar: p.lugar,
      moneda: p.moneda,
      formaCotizar: p.formaCotizar,
      superficie: p.superficie as Superficie | null,
      importeGlobal: p.importeGlobal?.toFixed(2) ?? null,
      ivaModo: p.ivaModo,
      alicuotaIva: p.alicuotaIva.toString(),
      subtotal: p.subtotal.toFixed(2),
      iva: p.iva.toFixed(2),
      total: p.total.toFixed(2),
      observaciones: p.observaciones as Array<{ texto: string; valor?: string }>,
      notas: p.notas,
      planPagos: p.planPagos as unknown as PartePlanPagos[],
      cliente: p.clienteSnapshot as unknown as ClienteSnapshot,
      emisor: p.emisorSnapshot as unknown as EmisorSnapshot,
      proyectoId: p.proyectoId,
      duplicadoDeId: p.duplicadoDeId,
      editable: p.estado === 'BORRADOR',
      items: p.items.map((i) => ({ id: i.id, orden: i.orden, cantidad: i.cantidad, descripcion: i.descripcion, importeUnitario: this.unitario(i), importe: i.importe?.toFixed(2) ?? null })),
      createdAt: p.createdAt,
    };
  }

  /** Importe unitario del renglón; en los presupuestos viejos se deduce del total (null si no da justo). */
  private unitario(i: PresupuestoItem): string | null {
    return i.importeUnitario?.toFixed(2) ?? (i.importe ? unitarioDesdeTotal(i.importe.toString(), i.cantidad) : null);
  }

  async obtener(tenantId: string, id: string) {
    return this.vista(await this.buscar(tenantId, id));
  }

  // ───────────────────────────── Escritura ─────────────────────────────

  private async snapshots(tenantId: string, clienteId: string): Promise<{ cliente: ClienteSnapshot; emisor: EmisorSnapshot }> {
    const [c, e] = await Promise.all([this.clientes.obtener(tenantId, clienteId), this.tenants.obtenerEmisor(tenantId)]);
    return {
      cliente: {
        razonSocial: c.razonSocial,
        documento:
          c.tipoDocumento === 'CONSUMIDOR_FINAL'
            ? null
            : `${c.tipoDocumento} ${c.tipoDocumento === 'CUIT' || c.tipoDocumento === 'CUIL' ? formatearCuit(c.numeroDocumento) : c.numeroDocumento}`,
        domicilio: c.domicilio,
        condicionIva: c.condicionIva,
      },
      emisor: {
        nombre: e.razonSocial ?? e.nombreFantasia,
        cuit: e.cuit,
        domicilio: e.domicilioFiscal,
        telefono: e.telefono,
        email: e.emailContacto,
        ingresosBrutos: e.ingresosBrutos,
        inicioActividades: e.inicioActividades ? aYmd(e.inicioActividades) : null,
        condicionIva: e.condicionIva,
      },
    };
  }

  /** Valida, sanea el formato y calcula los totales. */
  private async datos(tenantId: string, dto: GuardarPresupuestoDto) {
    const { diasValidezPresupuesto } = await this.tenants.obtenerPreferencias(tenantId);
    const fechaVencimiento = dto.fechaVencimiento ?? vencimientoPorValidez(dto.fecha, diasValidezPresupuesto);
    if (fechaVencimiento < dto.fecha) throw new BadRequestException('El vencimiento no puede ser anterior a la fecha.');
    const superficie = dto.formaCotizar === 'SUPERFICIE' ? (dto.superficie ?? null) : null;
    const porItem = dto.formaCotizar === 'POR_ITEM';
    let items;
    let totales;
    try {
      items = dto.items
        .map((i, n) => {
          const cantidad = i.cantidad?.trim() || null;
          const importeUnitario = porItem ? (i.importeUnitario ?? null) : null;
          const importe = importeUnitario !== null ? importeRenglon(importeUnitario, cantidad) : porItem ? (i.importe ?? null) : null;
          return { orden: n + 1, cantidad, descripcion: sanearFormato(i.descripcion), importeUnitario, importe };
        })
        .filter((i) => textoPlano(i.descripcion));
      totales = calcularTotales({
        formaCotizar: dto.formaCotizar,
        items,
        importeGlobal: dto.importeGlobal,
        superficie,
        ivaModo: dto.ivaModo,
        alicuotaIva: dto.alicuotaIva ?? '21',
      });
    } catch (err) {
      if (err instanceof PresupuestoInvalidoError) throw new BadRequestException(err.message);
      throw err;
    }
    const notas = dto.notas && textoPlano(dto.notas) ? sanearFormato(dto.notas) : null;
    const planPagos: PartePlanPagos[] = (dto.planPagos ?? []).map((pp) => ({ descripcion: pp.descripcion, porcentaje: new Decimal(pp.porcentaje).toString() }));
    const errorPlan = errorPlanPagos(planPagos);
    if (errorPlan) throw new BadRequestException(errorPlan);
    return {
      fecha: deYmd(dto.fecha),
      fechaVencimiento: deYmd(fechaVencimiento),
      clienteId: dto.clienteId,
      titulo: dto.titulo || null,
      lugar: dto.lugar || null,
      moneda: dto.moneda,
      formaCotizar: dto.formaCotizar,
      superficie: superficie ? ({ ...superficie } as Prisma.InputJsonValue) : Prisma.DbNull,
      importeGlobal: dto.formaCotizar === 'POR_ITEM' ? null : (dto.importeGlobal ?? null),
      ivaModo: dto.ivaModo,
      alicuotaIva: dto.alicuotaIva ?? '21',
      subtotal: totales.subtotal.toFixed(2),
      iva: totales.iva.toFixed(2),
      total: totales.total.toFixed(2),
      observaciones: (dto.observaciones ?? []).map((o) => {
        const valor = o.valor ? formatoEnLinea(o.valor) : '';
        return { texto: formatoEnLinea(o.texto), ...(valor ? { valor } : {}) };
      }),
      notas,
      planPagos,
      items,
    };
  }

  /** Número siguiente de la empresa (el lock evita que dos altas simultáneas tomen el mismo). */
  private async siguienteNumero(tx: Prisma.TransactionClient, tenantId: string): Promise<number> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`presupuestos:${tenantId}`}))`;
    const ultimo = await tx.presupuesto.aggregate({ where: { tenantId }, _max: { numero: true } });
    return (ultimo._max.numero ?? 0) + 1;
  }

  async crear(auth: AuthContext, dto: GuardarPresupuestoDto, duplicadoDeId?: string) {
    const tenantId = auth.tenantId;
    const { items, ...datos } = await this.datos(tenantId, dto);
    const snap = await this.snapshots(tenantId, dto.clienteId);
    const id = await this.prisma.$transaction(async (tx) => {
      const numero = await this.siguienteNumero(tx, tenantId);
      const p = await tx.presupuesto.create({
        data: {
          tenantId,
          numero,
          ...datos,
          clienteSnapshot: { ...snap.cliente },
          emisorSnapshot: { ...snap.emisor },
          duplicadoDeId: duplicadoDeId ?? null,
          creadoPorId: auth.usuarioId ?? null,
          items: { create: items },
        },
      });
      // Un duplicado no trae ítems nuevos: son los del original.
      if (!duplicadoDeId) await this.sumarABiblioteca(tx, tenantId, dto.moneda, items);
      return p.id;
    }, TX);
    return this.obtener(tenantId, id);
  }

  async actualizar(auth: AuthContext, id: string, dto: GuardarPresupuestoDto) {
    const tenantId = auth.tenantId;
    const actual = await this.buscar(tenantId, id);
    if (actual.estado !== 'BORRADOR') throw new ConflictException('Solo se edita un borrador. Para cambiarlo, duplicalo.');
    const { items, ...datos } = await this.datos(tenantId, dto);
    const snap = await this.snapshots(tenantId, dto.clienteId);
    await this.prisma.$transaction(async (tx) => {
      await tx.presupuestoItem.deleteMany({ where: { tenantId, presupuestoId: id } });
      await tx.presupuesto.update({
        where: { tenantId_id: { tenantId, id } },
        data: { ...datos, clienteSnapshot: { ...snap.cliente }, emisorSnapshot: { ...snap.emisor }, items: { create: items } },
      });
      // Solo lo que cambió en esta edición: lo que se quitó a mano de la biblioteca no vuelve al guardar otra vez.
      const anteriores = actual.items.map((i) => ({ descripcion: i.descripcion, importeUnitario: this.unitario(i) }));
      await this.sumarABiblioteca(tx, tenantId, dto.moneda, items, anteriores);
    }, TX);
    return this.obtener(tenantId, id);
  }

  async eliminar(tenantId: string, id: string) {
    const p = await this.buscar(tenantId, id);
    if (p.estado !== 'BORRADOR') throw new BadRequestException('Solo se elimina un borrador: los enviados quedan en el historial (se pueden rechazar).');
    await this.prisma.presupuesto.delete({ where: { tenantId_id: { tenantId, id } } });
    return { id };
  }

  /**
   * Al aceptarlo (con el módulo de proyectos), la obra nace sola: el total como acordado y un solo pago,
   * y se cobra desde la cuenta corriente del cliente. Si vuelve atrás, la obra se borra mientras no tenga
   * cobros ni movimientos; si los tiene, el presupuesto queda aceptado.
   */
  async cambiarEstado(auth: AuthContext, id: string, estado: Exclude<EstadoPresupuesto, 'VENCIDO'>) {
    const tenantId = auth.tenantId;
    const p = await this.buscar(tenantId, id);
    if (p.estado === estado) return this.vista(p);
    if (!puedePasar(p.estado, estado)) throw new BadRequestException(`Un presupuesto ${p.estado.toLowerCase()} no puede pasar a ${estado.toLowerCase()}.`);
    if (estado === 'BORRADOR' && p.fechaVencimiento < hoyAr()) throw new BadRequestException('Está vencido: duplicalo con fecha nueva.');
    if (estado === 'ACEPTADO' && !p.proyectoId && auth.modulos?.includes('proyectos')) {
      const proyectoId = await this.crearObra(auth, p, {}, true);
      await this.prisma.presupuesto.update({ where: { tenantId_id: { tenantId, id } }, data: { estado, proyectoId } });
      return this.obtener(tenantId, id);
    }
    if (p.proyectoId && estado !== 'ACEPTADO') await this.quitarObra(tenantId, id, p.proyectoId);
    await this.prisma.presupuesto.update({ where: { tenantId_id: { tenantId, id } }, data: { estado } });
    return this.obtener(tenantId, id);
  }

  /** Desvincula y borra la obra de un presupuesto que deja de estar aceptado. Con cobros o movimientos, no se toca. */
  private async quitarObra(tenantId: string, id: string, proyectoId: string) {
    const donde = { tenantId_id: { tenantId, id } };
    await this.prisma.presupuesto.update({ where: donde, data: { proyectoId: null } });
    try {
      await this.proyectos.eliminar(tenantId, proyectoId);
    } catch (err) {
      await this.prisma.presupuesto.update({ where: donde, data: { proyectoId } });
      if (err instanceof BadRequestException) throw new BadRequestException('Su trabajo ya tiene cobros o movimientos: el presupuesto queda aceptado.');
      throw err;
    }
  }

  /** Copia con número nuevo, fecha de hoy y vencimiento nuevo. Con `reemplaza`, el original queda rechazado. */
  async duplicar(auth: AuthContext, id: string, reemplaza = false) {
    const p = await this.buscar(auth.tenantId, id);
    const nuevo = await this.crear(
      auth,
      {
        clienteId: p.clienteId,
        fecha: aYmd(hoyAr()),
        titulo: p.titulo ?? undefined,
        lugar: p.lugar ?? undefined,
        moneda: p.moneda,
        formaCotizar: p.formaCotizar,
        superficie: (p.superficie as Superficie | null) ?? null,
        importeGlobal: p.importeGlobal?.toFixed(2) ?? null,
        ivaModo: p.ivaModo,
        alicuotaIva: p.alicuotaIva.toString(),
        items: p.items.map((i) => ({ cantidad: i.cantidad ?? undefined, descripcion: i.descripcion, importeUnitario: i.importeUnitario?.toFixed(2) ?? null, importe: i.importe?.toFixed(2) ?? null })),
        observaciones: p.observaciones as Array<{ texto: string; valor?: string }>,
        notas: p.notas ?? undefined,
        planPagos: p.planPagos as unknown as PartePlanPagos[],
      },
      p.id,
    );
    if (reemplaza && p.estado !== 'RECHAZADO' && !p.proyectoId) {
      await this.prisma.presupuesto.update({ where: { tenantId_id: { tenantId: auth.tenantId, id } }, data: { estado: 'RECHAZADO' } });
    }
    return nuevo;
  }

  /**
   * Proyecto desde un presupuesto aceptado (los aceptados antes de que la obra naciera sola): cliente,
   * nombre del trabajo, lugar, moneda y el total como monto acordado (el neto si "no incluye IVA").
   */
  async crearProyecto(auth: AuthContext, id: string, dto: CrearProyectoDesdePresupuestoDto) {
    const p = await this.buscar(auth.tenantId, id);
    if (p.estado !== 'ACEPTADO') throw new BadRequestException('Solo un presupuesto aceptado crea un proyecto.');
    if (p.proyectoId) throw new ConflictException('Este presupuesto ya tiene su proyecto.');
    const proyectoId = await this.crearObra(auth, p, dto, !dto.nombre);
    await this.prisma.presupuesto.update({ where: { tenantId_id: { tenantId: auth.tenantId, id } }, data: { proyectoId } });
    return { proyectoId };
  }

  /**
   * Crea el proyecto con los datos del presupuesto. Sin hitos, el acordado es un solo pago. Con
   * `nombreLibre`, si el cliente ya tiene uno con ese nombre se le agrega el número del presupuesto.
   */
  private async crearObra(auth: AuthContext, p: Presupuesto, dto: CrearProyectoDesdePresupuestoDto, nombreLibre: boolean): Promise<string> {
    const acordado = acordadoDesdePresupuesto({ ivaModo: p.ivaModo, subtotal: p.subtotal.toString(), total: p.total.toString() });
    // Un presupuesto en 0 (todo "incluido") queda sin acordado: las facturas suman su total.
    const montoAcordado = Number(acordado.montoAcordado) > 0 ? acordado.montoAcordado : null;
    const modoIva = acordado.modoIva;
    const numero = numeroPresupuesto(p.numero);
    // Sin plan elegido al crearla, la obra nace con la forma de pago del presupuesto.
    const plan = p.planPagos as unknown as PartePlanPagos[];
    const hitos = dto.hitos ?? (montoAcordado && plan.length ? importesPlanPagos(plan, montoAcordado).map(({ descripcion, importe }) => ({ descripcion, importe })) : []);
    const nombre = (dto.nombre || p.titulo || p.lugar || `Presupuesto ${numero}`).slice(0, 180);
    const crear = (n: string) =>
      this.proyectos.crear(auth, {
        clienteId: p.clienteId,
        nombre: n,
        ubicacion: p.lugar ?? undefined,
        moneda: p.moneda,
        modoIva,
        montoAcordado,
        hitos,
        observaciones: `Creado desde el presupuesto ${numero}.`,
      });
    try {
      return (await crear(nombre)).id;
    } catch (err) {
      if (!(nombreLibre && err instanceof ConflictException)) throw err;
      return (await crear(`${nombre} (${numero})`)).id;
    }
  }

  /**
   * PDF de lo que se está cargando, sin guardar nada. Con `presupuestoId` (al editar) lleva su número; uno
   * nuevo va sin número, porque se asigna al guardar.
   */
  async vistaPrevia(tenantId: string, dto: GuardarPresupuestoDto, presupuestoId?: string) {
    const actual = presupuestoId ? await this.buscar(tenantId, presupuestoId) : null;
    const [datos, snap, plantilla, { etiquetaProyecto }] = await Promise.all([
      this.datos(tenantId, dto),
      this.snapshots(tenantId, dto.clienteId),
      this.tenants.obtenerPlantilla(tenantId),
      this.tenants.obtenerPreferencias(tenantId),
    ]);
    return generarPdfPresupuesto(
      {
        ...datos,
        numero: actual ? numeroPresupuesto(actual.numero) : null,
        fecha: aYmd(datos.fecha),
        fechaVencimiento: aYmd(datos.fechaVencimiento),
        superficie: dto.formaCotizar === 'SUPERFICIE' ? (dto.superficie ?? null) : null,
        cliente: snap.cliente,
        emisor: snap.emisor,
      },
      { colorPrimario: plantilla.colorPrimario, logo: plantilla.logo, firmaTexto: plantilla.firmaTexto },
      etiquetaProyecto,
      true,
    );
  }

  async pdf(tenantId: string, id: string) {
    const { pdf, filename } = await this.armarPdf(tenantId, await this.buscar(tenantId, id));
    return { pdf, filename };
  }

  /**
   * Manda el presupuesto por email con el PDF adjunto y, si era un borrador, lo marca como enviado.
   * El texto lo genera el sistema (domain/correo-presupuesto.ts); las respuestas van al email de la empresa.
   * Sin SMTP configurado responde 503: no se finge un envío que solo quedaría en el log.
   */
  async enviarPorEmail(tenantId: string, id: string, dto: EnviarPresupuestoEmailDto) {
    const p = await this.buscar(tenantId, id);
    if (this.email.tipo !== 'smtp') {
      throw new ServiceUnavailableException('El envío de correos no está configurado en el servidor. Compartilo por WhatsApp o descargá el PDF.');
    }
    const { pdf, filename, colorPrimario, etiquetaProyecto } = await this.armarPdf(tenantId, p);
    const emisor = p.emisorSnapshot as unknown as EmisorSnapshot;
    const correo: CorreoPresupuesto = {
      numero: numeroPresupuesto(p.numero),
      titulo: p.titulo,
      lugar: p.lugar,
      etiquetaProyecto,
      fecha: aYmd(p.fecha),
      fechaVencimiento: aYmd(p.fechaVencimiento),
      moneda: p.moneda,
      total: p.total.toFixed(2),
      ivaModo: p.ivaModo,
      cliente: (p.clienteSnapshot as unknown as ClienteSnapshot).razonSocial,
      emisor: { nombre: emisor.nombre, cuit: emisor.cuit ? formatearCuit(emisor.cuit) : null, domicilio: emisor.domicilio, telefono: emisor.telefono, email: emisor.email },
      colorPrimario,
    };
    await this.email.enviar({
      para: dto.para,
      asunto: asuntoPresupuesto(correo),
      texto: textoPresupuesto(correo),
      html: htmlPresupuesto(correo),
      responderA: emisor.email ?? undefined,
      adjuntos: [{ nombre: filename, contenido: pdf, tipo: 'application/pdf' }],
    });
    // Mandarlo desde el sistema lo marca como enviado, solo si era un borrador (no toca otros estados).
    const { count } = await this.prisma.presupuesto.updateMany({ where: { tenantId, id, estado: 'BORRADOR' }, data: { estado: 'ENVIADO' } });
    return { enviado: true, para: dto.para, marcadoEnviado: count > 0 };
  }

  private async armarPdf(tenantId: string, p: PresupuestoConItems) {
    const [plantilla, { etiquetaProyecto }] = await Promise.all([this.tenants.obtenerPlantilla(tenantId), this.tenants.obtenerPreferencias(tenantId)]);
    const pdf = await generarPdfPresupuesto(this.vista(p), { colorPrimario: plantilla.colorPrimario, logo: plantilla.logo, firmaTexto: plantilla.firmaTexto }, etiquetaProyecto);
    const cliente = (p.clienteSnapshot as unknown as ClienteSnapshot).razonSocial;
    const slug = cliente.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    return { pdf, filename: `Presupuesto_${numeroPresupuesto(p.numero)}_${slug || 'cliente'}.pdf`, colorPrimario: plantilla.colorPrimario, etiquetaProyecto };
  }

  // ───────────────────────────── Biblioteca ─────────────────────────────

  private conflicto<T>(fn: () => Promise<T>, mensaje: string): Promise<T> {
    return fn().catch((err: unknown) => {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException(mensaje);
      throw err;
    });
  }

  private vistaItem(i: ItemBiblioteca & { receta?: Array<{ materialId: string; cantidad: Prisma.Decimal }> }) {
    return {
      id: i.id,
      descripcion: i.descripcion,
      importeUnitario: i.importeUnitario?.toFixed(2) ?? null,
      moneda: i.moneda,
      activo: i.activo,
      receta: (i.receta ?? []).map((r) => ({ materialId: r.materialId, cantidad: r.cantidad.toString() })),
    };
  }

  /** Reemplaza la receta de un ítem. Un material de otra empresa no pasa la FK compuesta. */
  private async guardarReceta(tx: Prisma.TransactionClient, tenantId: string, itemBibliotecaId: string, receta: ParteReceta[]) {
    const ids = receta.map((r) => r.materialId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Hay un material dos veces en la receta.');
    if (receta.some((r) => !new Decimal(r.cantidad).gt(0))) throw new BadRequestException('La cantidad de cada material tiene que ser mayor a 0.');
    await tx.recetaMaterial.deleteMany({ where: { tenantId, itemBibliotecaId } });
    if (receta.length) await tx.recetaMaterial.createMany({ data: receta.map((r, orden) => ({ tenantId, itemBibliotecaId, materialId: r.materialId, cantidad: r.cantidad, orden })) });
  }

  /** Errores de la base al guardar una receta: un material que no es de la empresa (o se borró). */
  private errorReceta(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw new BadRequestException('Hay un material de la receta que ya no existe.');
    throw err;
  }

  /** Materiales que lleva un presupuesto según las recetas de sus ítems frecuentes, juntos por material. */
  async materiales(tenantId: string, id: string) {
    const p = await this.buscar(tenantId, id);
    const frecuentes = await this.prisma.itemBiblioteca.findMany({ where: { tenantId, receta: { some: {} } }, include: { receta: { orderBy: { orden: 'asc' } } } });
    return materialesDeItems(
      p.items.map((i) => ({ cantidad: i.cantidad, descripcion: i.descripcion })),
      frecuentes.map((f) => ({ descripcion: f.descripcion, receta: f.receta.map((r) => ({ materialId: r.materialId, cantidad: r.cantidad.toString() })) })),
    );
  }

  /** Todos los ítems de la empresa, con la biblioteca bloqueada hasta el final de la transacción (dos guardados a la vez no repiten ítems). */
  private async itemsConLock(tx: Prisma.TransactionClient, tenantId: string): Promise<ItemGuardado[]> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`biblioteca:${tenantId}`}))`;
    const items = await tx.itemBiblioteca.findMany({ where: { tenantId }, select: { id: true, titulo: true, descripcion: true, importeUnitario: true, moneda: true } });
    return items.map((i) => ({ ...i, importeUnitario: i.importeUnitario?.toFixed(2) ?? null }));
  }

  /** Al guardar un presupuesto: suma los ítems nuevos y deja el último importe unitario (domain/biblioteca.ts). */
  private async sumarABiblioteca(tx: Prisma.TransactionClient, tenantId: string, moneda: Moneda, items: ItemUsado[], anteriores: ItemUsado[] = []) {
    const { nuevos, precios } = cambiosBiblioteca({ items, moneda, anteriores, existentes: await this.itemsConLock(tx, tenantId) });
    if (nuevos.length) await tx.itemBiblioteca.createMany({ data: nuevos.map((i) => ({ tenantId, moneda, ...i })) });
    for (const { id, importeUnitario } of precios) {
      await tx.itemBiblioteca.updateMany({ where: { tenantId, id }, data: { importeUnitario, moneda } });
    }
  }

  async listarItems(tenantId: string, incluirInactivos = false) {
    const items = await this.prisma.itemBiblioteca.findMany({ where: { tenantId, ...(incluirInactivos ? {} : { activo: true }) }, orderBy: { titulo: 'asc' }, include: { receta: { orderBy: { orden: 'asc' } } } });
    return items.map((i) => this.vistaItem(i));
  }

  /** A mano tampoco puede haber dos ítems con la misma descripción. */
  async crearItem(tenantId: string, dto: ItemBibliotecaDto) {
    const descripcion = sanearFormato(dto.descripcion);
    const moneda = dto.moneda ?? 'ARS';
    const creado = await this.prisma
      .$transaction(async (tx) => {
        const existentes = await this.itemsConLock(tx, tenantId);
        this.verificarDescripcion(descripcion, existentes);
        const [nuevo] = cambiosBiblioteca({ items: [{ descripcion, importeUnitario: dto.importeUnitario }], moneda, existentes }).nuevos;
        const item = await tx.itemBiblioteca.create({ data: { tenantId, moneda, activo: dto.activo ?? true, ...nuevo } });
        if (dto.receta?.length) await this.guardarReceta(tx, tenantId, item.id, dto.receta);
        return tx.itemBiblioteca.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id: item.id } }, include: { receta: { orderBy: { orden: 'asc' } } } });
      }, TX)
      .catch((err: unknown) => this.errorReceta(err));
    return this.vistaItem(creado);
  }

  async actualizarItem(tenantId: string, id: string, dto: Partial<ItemBibliotecaDto>) {
    const descripcion = dto.descripcion === undefined ? undefined : sanearFormato(dto.descripcion);
    const item = await this.prisma
      .$transaction(async (tx) => {
        const existentes = await this.itemsConLock(tx, tenantId);
        const actual = existentes.find((i) => i.id === id);
        if (!actual) throw new NotFoundException('No encontramos ese ítem.');
        if (descripcion !== undefined && claveDescripcion(descripcion) !== claveDescripcion(actual.descripcion)) this.verificarDescripcion(descripcion, existentes);
        await tx.itemBiblioteca.updateMany({ where: { tenantId, id }, data: { descripcion, importeUnitario: dto.importeUnitario, moneda: dto.moneda, activo: dto.activo } });
        if (dto.receta) await this.guardarReceta(tx, tenantId, id, dto.receta);
        return tx.itemBiblioteca.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id } }, include: { receta: { orderBy: { orden: 'asc' } } } });
      }, TX)
      .catch((err: unknown) => this.errorReceta(err));
    return this.vistaItem(item);
  }

  /** Todos los ítems frecuentes activos con precio, un porcentaje más (o menos). Devuelve cuántos cambiaron. */
  async aumentarPrecios(tenantId: string, dto: AumentarPreciosDto) {
    const porcentaje = new Decimal(dto.porcentaje);
    if (porcentaje.isZero()) throw new BadRequestException('Escribí un porcentaje distinto de 0.');
    if (porcentaje.lte(-100)) throw new BadRequestException('No se puede bajar 100% o más.');
    return this.prisma.$transaction(async (tx) => {
      await this.itemsConLock(tx, tenantId);
      const items = await tx.itemBiblioteca.findMany({ where: { tenantId, activo: true, importeUnitario: { not: null }, ...(dto.moneda ? { moneda: dto.moneda } : {}) }, select: { id: true, importeUnitario: true } });
      for (const i of items) {
        await tx.itemBiblioteca.updateMany({ where: { tenantId, id: i.id }, data: { importeUnitario: aumentarPrecio(i.importeUnitario!, porcentaje) } });
      }
      return { actualizados: items.length };
    }, TX);
  }

  private verificarDescripcion(descripcion: string, existentes: ItemGuardado[]) {
    const clave = claveDescripcion(descripcion);
    if (clave.length < 3) throw new BadRequestException('Escribí la descripción del ítem.');
    if (existentes.some((i) => claveDescripcion(i.descripcion) === clave)) throw new ConflictException('Ya hay un ítem con esa descripción.');
  }

  async eliminarItem(tenantId: string, id: string) {
    const { count } = await this.prisma.itemBiblioteca.deleteMany({ where: { tenantId, id } });
    if (!count) throw new NotFoundException('No encontramos ese ítem.');
    return { id };
  }

  listarObservaciones(tenantId: string, incluirInactivas = false) {
    return this.prisma.observacionCatalogo.findMany({
      where: { tenantId, ...(incluirInactivas ? {} : { activo: true }) },
      orderBy: [{ orden: 'asc' }, { createdAt: 'asc' }],
    });
  }

  crearObservacion(tenantId: string, dto: ObservacionCatalogoDto) {
    return this.conflicto(
      () =>
        this.prisma.observacionCatalogo.create({
          data: {
            tenantId,
            texto: formatoEnLinea(dto.texto),
            llevaValor: dto.llevaValor ?? dto.texto.includes('{valor}'),
            valorSugerido: dto.valorSugerido ? formatoEnLinea(dto.valorSugerido) : null,
            porDefecto: dto.porDefecto ?? false,
            orden: dto.orden ?? 0,
            activo: dto.activo ?? true,
          },
        }),
      'Ya hay una observación con ese texto.',
    );
  }

  async actualizarObservacion(tenantId: string, id: string, dto: Partial<ObservacionCatalogoDto>) {
    const { count } = await this.conflicto(
      () =>
        this.prisma.observacionCatalogo.updateMany({
          where: { tenantId, id },
          data: {
            texto: dto.texto === undefined ? undefined : formatoEnLinea(dto.texto),
            llevaValor: dto.llevaValor,
            valorSugerido: dto.valorSugerido === undefined ? undefined : dto.valorSugerido ? formatoEnLinea(dto.valorSugerido) : null,
            porDefecto: dto.porDefecto,
            orden: dto.orden,
            activo: dto.activo,
          },
        }),
      'Ya hay una observación con ese texto.',
    );
    if (!count) throw new NotFoundException('No encontramos esa observación.');
    return this.prisma.observacionCatalogo.findUniqueOrThrow({ where: { tenantId_id: { tenantId, id } } });
  }

  async eliminarObservacion(tenantId: string, id: string) {
    const { count } = await this.prisma.observacionCatalogo.deleteMany({ where: { tenantId, id } });
    if (!count) throw new NotFoundException('No encontramos esa observación.');
    return { id };
  }

  /**
   * Si hay algo de la biblioteca inicial cargado. Los ítems se reconocen por el título, que no cambia al
   * editarlos, y por la categoría, que no llevan los que se guardan solos (uno propio puede ser "Rejas").
   */
  async estadoBibliotecaInicial(tenantId: string) {
    const [item, observacion] = await Promise.all([
      this.prisma.itemBiblioteca.findFirst({ where: { tenantId, categoria: { not: null }, titulo: { in: ITEMS_INICIALES.map((i) => i.titulo) } }, select: { id: true } }),
      this.prisma.observacionCatalogo.findFirst({ where: { tenantId, texto: { in: OBSERVACIONES_INICIALES.map((o) => o.texto) } }, select: { id: true } }),
    ]);
    return { cargada: Boolean(item ?? observacion) };
  }

  /** Carga la biblioteca inicial de herrería sin pisar ni repetir lo que ya exista. */
  async cargarBibliotecaInicial(tenantId: string) {
    const claves = new Set((await this.prisma.itemBiblioteca.findMany({ where: { tenantId }, select: { descripcion: true } })).map((i) => claveDescripcion(i.descripcion)));
    const items = await this.prisma.itemBiblioteca.createMany({
      data: ITEMS_INICIALES.filter((i) => !claves.has(claveDescripcion(i.descripcion))).map((i) => ({ tenantId, ...i, descripcion: sanearFormato(i.descripcion) })),
      skipDuplicates: true,
    });
    const observaciones = await this.prisma.observacionCatalogo.createMany({
      data: OBSERVACIONES_INICIALES.map((o, n) => ({
        tenantId,
        texto: o.texto,
        llevaValor: o.llevaValor ?? false,
        valorSugerido: o.valorSugerido ?? null,
        porDefecto: o.porDefecto ?? false,
        orden: (n + 1) * 10,
      })),
      skipDuplicates: true,
    });
    return { items: items.count, observaciones: observaciones.count };
  }
}
