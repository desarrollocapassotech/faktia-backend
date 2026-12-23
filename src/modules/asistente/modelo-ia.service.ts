import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Decimal from 'decimal.js';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { ClaudeClient, type Consumo, type Esfuerzo } from './claude.client';
import type { Complejidad } from './domain/complejidad';
import { GeminiClient, type PedidoIa, type RespuestaIa } from './gemini.client';

/** Lo que se puede gastar en Claude por mes entre todas las empresas. Después contesta Gemini (gratis). */
const TOPE_MENSUAL_USD = '5';

/** Cuánto piensa Claude según la pregunta: lo simple sale rápido y barato. */
const ESFUERZO: Record<Complejidad, Esfuerzo> = { simple: 'low', compleja: 'medium' };

/** Lo que se lleva gastado en Claude este mes, para el panel de Faktia. Importes en dólares, como texto. */
export interface ConsumoDelMes {
  /** Hay clave de Anthropic: si no, contesta siempre Gemini. */
  claudeConfigurado: boolean;
  modelo: string;
  tope: string;
  gastado: string;
  restante: string;
  /** Llegó al tope: contesta Gemini hasta el mes que viene. */
  enGratis: boolean;
  consultas: { claude: number; gemini: number };
  /** Cuántas consultas más entran antes del tope, con el costo promedio del mes (null si todavía no hubo). */
  consultasRestantes: number | null;
  /** Cuándo vuelve a contestar Claude si se llegó al tope: el 1° del mes que viene. */
  reinicio: string;
}

/** Cómo se va a contestar una consulta. */
export interface Eleccion {
  proveedor: 'claude' | 'gemini';
  esfuerzo: Esfuerzo;
  /** Solo Claude: el modelo a usar (puede ser uno más capaz para lo complejo). */
  modelo?: string;
}

/**
 * Elige qué IA contesta cada consulta y registra lo que costó.
 *
 * Hoy: Claude mientras el gasto del mes no llegue al tope (`ASISTENTE_TOPE_MENSUAL_USD`); después, o si
 * Claude falla o no está configurado, Gemini gratis. La empresa no se entera: solo cambia quién contesta.
 *
 * Pensado para más adelante: cada empresa va a elegir entre el plan gratis y uno pago con saldo
 * prepagado. Eso se decide en `elegir()` (plan de la empresa y su saldo) y el costo de cada consulta ya
 * queda guardado por empresa en `consultas_asistente.costoUsd`, para descontarlo del saldo.
 */
@Injectable()
export class ModeloIaService {
  private readonly logger = new Logger(ModeloIaService.name);

  constructor(
    private readonly claude: ClaudeClient,
    private readonly gemini: GeminiClient,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  disponible(): boolean {
    return this.claude.disponible() || this.gemini.disponible();
  }

  async consultar(tenantId: string, pedido: PedidoIa, c: Complejidad): Promise<RespuestaIa & { consumo: Consumo }> {
    const eleccion = await this.elegir(tenantId, c);
    if (eleccion.proveedor === 'claude') {
      try {
        return await this.claude.consultar(pedido, eleccion.esfuerzo, eleccion.modelo);
      } catch (e) {
        if (!this.gemini.disponible()) throw e;
        this.logger.warn('Claude no contestó: contesta Gemini.');
      }
    }
    const r = await this.gemini.consultar(pedido);
    return { texto: r.texto, llamada: r.llamada, consumo: { proveedor: 'gemini', modelo: r.modelo, tokensEntrada: 0, tokensSalida: 0, costoUsd: '0' } };
  }

  /** El único lugar que decide. Acá va a entrar el plan de cada empresa (gratis o pago con saldo). */
  async elegir(_tenantId: string, c: Complejidad): Promise<Eleccion> {
    const esfuerzo = ESFUERZO[c];
    if (!this.claude.disponible()) return { proveedor: 'gemini', esfuerzo };
    if (!this.gemini.disponible()) return { proveedor: 'claude', esfuerzo, modelo: this.claude.modelo(c) };
    const gastado = await this.gastoDelMes();
    if (gastado === null || gastado.gte(this.tope())) return { proveedor: 'gemini', esfuerzo };
    return { proveedor: 'claude', esfuerzo, modelo: this.claude.modelo(c) };
  }

  async consumoDelMes(): Promise<ConsumoDelMes> {
    const desde = inicioDelMes();
    const [claude, gemini] = await Promise.all([
      this.prisma.consultaAsistente.aggregate({ _sum: { costoUsd: true }, _count: true, where: { proveedor: 'claude', createdAt: { gte: desde } } }),
      this.prisma.consultaAsistente.count({ where: { proveedor: 'gemini', createdAt: { gte: desde } } }),
    ]);
    const tope = this.tope();
    const gastado = new Decimal(claude._sum.costoUsd?.toString() ?? '0');
    const restante = Decimal.max(tope.minus(gastado), 0);
    const promedio = claude._count > 0 ? gastado.div(claude._count) : null;
    return {
      claudeConfigurado: this.claude.disponible(),
      modelo: this.claude.modelo(),
      tope: tope.toFixed(2),
      gastado: gastado.toFixed(4),
      restante: restante.toFixed(4),
      enGratis: gastado.gte(tope),
      consultas: { claude: claude._count, gemini },
      consultasRestantes: promedio && promedio.gt(0) ? restante.div(promedio).floor().toNumber() : null,
      reinicio: inicioDelMes(new Date(desde.getTime() + 32 * 86_400_000)).toISOString(),
    };
  }

  /** Lo gastado en Claude este mes (hora argentina). Si no se puede saber, `null`: no se arriesga y usa Gemini. */
  async gastoDelMes(): Promise<Decimal | null> {
    try {
      const r = await this.prisma.consultaAsistente.aggregate({
        _sum: { costoUsd: true },
        where: { proveedor: 'claude', createdAt: { gte: inicioDelMes() } },
      });
      return new Decimal(r._sum.costoUsd?.toString() ?? '0');
    } catch (e) {
      this.logger.warn(`No se pudo calcular el gasto del mes: ${(e as Error).message.slice(0, 200)}`);
      return null;
    }
  }

  private tope(): Decimal {
    const v = this.config.get<string>('ASISTENTE_TOPE_MENSUAL_USD')?.trim();
    try {
      const d = new Decimal(v || TOPE_MENSUAL_USD);
      return d.isNegative() ? new Decimal(TOPE_MENSUAL_USD) : d;
    } catch {
      return new Decimal(TOPE_MENSUAL_USD);
    }
  }
}

/** Primer día del mes a las 00:00 en Argentina (UTC−3, sin horario de verano). */
export function inicioDelMes(ahora = new Date()): Date {
  const ar = new Date(ahora.getTime() - 3 * 3600_000);
  return new Date(Date.UTC(ar.getUTCFullYear(), ar.getUTCMonth(), 1, 3));
}
