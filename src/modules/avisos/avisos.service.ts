import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { UsuariosService } from '../auth';
import { ClientesService } from '../clientes';
import { CuentaCorrienteService } from '../cuenta-corriente';
import { TenantsService } from '../tenants';
import { EMAIL_PORT, type EmailPort } from '../../shared/email/email';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { asuntoAviso, htmlAviso, resumenDelDia, textoAviso, tocaAvisarVencidos, type ItemAviso, type ResumenAviso } from './domain/correo';

const ZONA = 'America/Argentina/Buenos_Aires';
const deYmd = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const hoyAr = () => deYmd(new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date()));
const aYmd = (d: Date) => d.toISOString().slice(0, 10);

export type ResultadoAviso = { enviado: false; motivo: 'sin-vencimientos' | 'sin-destinatarios' | 'ya-enviado' } | { enviado: true; destinatarios: string[]; transporte: 'smtp' | 'log' };

/**
 * Aviso por email a los correos elegidos o, si no hay, a todos los usuarios de la empresa. Lo que está por vencer, todos los días desde
 * `Tenant.diasAvisoVencimiento` días antes hasta el vencimiento; lo vencido, cada lunes. Trabaja
 * sobre lo exigible: lo que falta certificar de una obra no vence ni se avisa. Uno por empresa y día (`AvisoEmail`), aunque el servidor se reinicie.
 */
@Injectable()
export class AvisosService {
  private readonly logger = new Logger(AvisosService.name);
  /** Empresas ya revisadas, con el día: en las pasadas siguientes quedan solo las que fallaron. */
  private readonly revisadas = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cc: CuentaCorrienteService,
    private readonly clientes: ClientesService,
    private readonly tenants: TenantsService,
    private readonly usuarios: UsuariosService,
    private readonly config: ConfigService,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
  ) {}

  /** Para la pantalla: todo lo que hay para avisar, y si lo vencido se avisa hoy. */
  async vistaPrevia(tenantId: string, hoy = hoyAr()) {
    return { ...(await this.armar(tenantId, hoy)), avisaVencidosHoy: tocaAvisarVencidos(hoy) };
  }

  /** Los correos elegidos en Configuración o, si no se eligió ninguno, todos los usuarios de la empresa. */
  private async destinatarios(tenantId: string): Promise<string[]> {
    const { emailsAvisos } = await this.tenants.obtenerPreferencias(tenantId);
    return emailsAvisos.length ? emailsAvisos : this.usuarios.emailsActivos(tenantId);
  }

  /** Lo vencido y lo que está por vencer. */
  private async armar(tenantId: string, hoy: Date): Promise<ResumenAviso> {
    const [emisor, preferencias, clientes] = await Promise.all([
      this.tenants.obtenerEmisor(tenantId),
      this.tenants.obtenerPreferencias(tenantId),
      this.clientes.todosParaCuentas(tenantId),
    ]);
    await this.cc.sincronizar(tenantId);
    const abiertos = await this.cc.debesAbiertos(tenantId, new Map(clientes.map((c) => [c.id, c.razonSocial])));
    const limite = new Date(hoy.getTime() + preferencias.diasAvisoVencimiento * 86_400_000);
    const item = (d: (typeof abiertos)[number]): ItemAviso => ({
      cliente: d.razonSocial,
      proyecto: d.proyecto,
      concepto: d.concepto,
      numero: d.numero,
      moneda: d.moneda,
      pendiente: d.pendiente.toFixed(2),
      fechaVencimiento: aYmd(d.fechaVencimiento!),
    });
    const conVto = abiertos.filter((d) => d.fechaVencimiento).sort((a, b) => a.fechaVencimiento!.getTime() - b.fechaVencimiento!.getTime());
    const front = (this.config.get<string>('FRONTEND_URL') ?? '').split(',')[0].trim().replace(/\/+$/, '');
    return {
      empresa: emisor.nombreFantasia,
      etiquetaProyecto: preferencias.etiquetaProyecto,
      dias: preferencias.diasAvisoVencimiento,
      vencidos: conVto.filter((d) => d.fechaVencimiento! < hoy).map(item),
      proximos: conVto.filter((d) => d.fechaVencimiento! >= hoy && d.fechaVencimiento! <= limite).map(item),
      url: `${front}/cuenta-corriente`,
    };
  }

  /**
   * Manda el aviso de hoy de una empresa. `para`: destinatarios puntuales (prueba desde la pantalla,
   * lleva también lo vencido y no cuenta como el envío del día); sin esto, a los `destinatarios` y una sola vez por día.
   */
  async enviar(tenantId: string, para?: string[], hoy = hoyAr()): Promise<ResultadoAviso> {
    const prueba = Boolean(para);
    if (!prueba && (await this.prisma.avisoEmail.findUnique({ where: { tenantId_fecha: { tenantId, fecha: hoy } } }))) {
      return { enviado: false, motivo: 'ya-enviado' };
    }
    const todo = await this.armar(tenantId, hoy);
    const resumen = prueba ? todo : resumenDelDia(todo, hoy);
    if (!prueba && resumen.vencidos.length + resumen.proximos.length === 0) return { enviado: false, motivo: 'sin-vencimientos' };
    const destinatarios = para ?? (await this.destinatarios(tenantId));
    if (destinatarios.length === 0) return { enviado: false, motivo: 'sin-destinatarios' };

    if (!prueba) {
      // Primero se reserva el día: si dos instancias corren el job a la vez, solo una manda.
      try {
        await this.prisma.avisoEmail.create({
          data: { tenantId, fecha: hoy, destinatarios, vencidos: resumen.vencidos.length, proximos: resumen.proximos.length, transporte: this.email.tipo },
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return { enviado: false, motivo: 'ya-enviado' };
        throw err;
      }
    }
    try {
      await this.email.enviar({ para: destinatarios, asunto: asuntoAviso(resumen), html: htmlAviso(resumen), texto: textoAviso(resumen) });
    } catch (err) {
      // Si falló el envío, se libera el día para reintentar.
      if (!prueba) await this.prisma.avisoEmail.deleteMany({ where: { tenantId, fecha: hoy } });
      throw err;
    }
    return { enviado: true, destinatarios, transporte: this.email.tipo };
  }

  /**
   * A las 8 (hora de Argentina), el aviso de cada empresa que los tenga activos. Se repite cada hora
   * hasta las 12 para las que fallaron (o si el servidor se estaba reiniciando): es uno por día.
   */
  @Cron('0 8-12 * * *', { name: 'avisos-vencimientos', timeZone: ZONA, waitForCompletion: true })
  async enviarATodas(): Promise<void> {
    // Sin SMTP no hay nada que mandar, y anotarlo como enviado taparía el aviso real.
    if (this.email.tipo === 'log') return;
    const hoy = aYmd(hoyAr());
    for (const t of await this.tenants.empresasConAvisos()) {
      if (this.revisadas.get(t.id) === hoy) continue;
      try {
        const r = await this.enviar(t.id);
        this.revisadas.set(t.id, hoy);
        if (r.enviado) this.logger.log(`Aviso de vencimientos de ${t.nombre}: ${r.destinatarios.length} destinatario(s) (${r.transporte}).`);
      } catch (err) {
        this.logger.error(`No se pudo mandar el aviso de ${t.nombre}: ${(err as Error).message}`);
      }
    }
  }

  /** Quién recibe los avisos y los últimos envíos de la empresa (para mostrar en Configuración). */
  async historial(tenantId: string) {
    const filas = await this.prisma.avisoEmail.findMany({ where: { tenantId }, orderBy: { fecha: 'desc' }, take: 10 });
    return { transporte: this.email.tipo, destinatarios: await this.destinatarios(tenantId), envios: filas.map((f) => ({ fecha: aYmd(f.fecha), destinatarios: f.destinatarios, vencidos: f.vencidos, proximos: f.proximos, transporte: f.transporte })) };
  }
}
