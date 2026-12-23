import Anthropic from '@anthropic-ai/sdk';
import Decimal from 'decimal.js';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Complejidad } from './domain/complejidad';
import type { PedidoIa, RespuestaIa } from './gemini.client';

const MODELO_POR_DEFECTO = 'claude-haiku-5-5';
/** Si tarda más, contesta Gemini: el usuario no espera de más. */
const ESPERA_MS = 12_000;
/** Contesta en un párrafo o elige una herramienta: no hace falta más. */
const MAX_TOKENS = 1024;

/** Dólares por millón de tokens (prompts de hasta 100K). Si se cambia el modelo, actualizar acá. */
const PRECIOS: Record<string, { entrada: string; salida: string }> = {
  'claude-haiku-5-5': { entrada: '0.10', salida: '0.50' },
  'claude-sonnet-5-5': { entrada: '2', salida: '10' },
};

/** Qué tanto piensa antes de contestar: más esfuerzo entiende mejor, pero tarda y cuesta más. */
export type Esfuerzo = 'low' | 'medium' | 'high';

export interface Consumo {
  proveedor: 'claude' | 'gemini';
  modelo: string;
  tokensEntrada: number;
  tokensSalida: number;
  /** En dólares, con 6 decimales. Gratis: '0'. */
  costoUsd: string;
}

/** Claude por la API de Anthropic. Recibe lo mismo que Gemini: la pregunta con los nombres tapados. */
@Injectable()
export class ClaudeClient {
  private readonly logger = new Logger(ClaudeClient.name);
  private cliente: Anthropic | null = null;

  constructor(private readonly config: ConfigService) {}

  disponible(): boolean {
    return !!this.config.get<string>('ANTHROPIC_API_KEY')?.trim();
  }

  /** Para lo complejo se puede configurar uno más capaz (`ASISTENTE_CLAUDE_MODELO_COMPLEJO`); si no, el mismo. */
  modelo(c: Complejidad = 'simple'): string {
    const base = this.config.get<string>('ASISTENTE_CLAUDE_MODELO')?.trim() || MODELO_POR_DEFECTO;
    return (c === 'compleja' && this.config.get<string>('ASISTENTE_CLAUDE_MODELO_COMPLEJO')?.trim()) || base;
  }

  async consultar(p: PedidoIa, esfuerzo: Esfuerzo, modelo = this.modelo()): Promise<RespuestaIa & { consumo: Consumo }> {
    let r: Anthropic.Message;
    try {
      r = await this.api().messages.create(
        {
          model: modelo,
          max_tokens: MAX_TOKENS,
          // Las instrucciones y las herramientas son iguales en cada consulta de la empresa: se cachean.
          system: [{ type: 'text', text: p.instrucciones, cache_control: { type: 'ephemeral' } }],
          tools: p.herramientas.map((h) => ({ name: h.name, description: h.description, input_schema: h.parameters as Anthropic.Tool.InputSchema })),
          messages: [{ role: 'user', content: p.texto }],
          output_config: { effort: esfuerzo },
        },
        { timeout: ESPERA_MS, maxRetries: 1 },
      );
    } catch (e) {
      this.logger.warn(`Claude (${modelo}) no respondió: ${(e as Error).name} ${(e as Error).message.slice(0, 200)}`);
      throw new ServiceUnavailableException('El asistente no responde. Probá de nuevo en un rato.');
    }
    if (r.stop_reason === 'refusal') {
      this.logger.warn(`Claude (${modelo}) no quiso responder`);
      throw new ServiceUnavailableException('El asistente no pudo responder esa pregunta.');
    }
    const uso = leerConsumo(modelo, r.usage);
    const herramienta = r.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    const texto = r.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim();
    return {
      texto,
      llamada: herramienta ? { nombre: herramienta.name, argumentos: (herramienta.input ?? {}) as Record<string, unknown> } : null,
      consumo: uso,
    };
  }

  private api(): Anthropic {
    this.cliente ??= new Anthropic({ apiKey: this.config.get<string>('ANTHROPIC_API_KEY')!.trim() });
    return this.cliente;
  }
}

/** Lo que costó la consulta. La lectura de caché sale 0,1× la entrada; escribirla, 1,25×. */
export function leerConsumo(
  modelo: string,
  u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null },
): Consumo {
  const precio = PRECIOS[modelo] ?? PRECIOS[MODELO_POR_DEFECTO];
  const leido = u.cache_read_input_tokens ?? 0;
  const escrito = u.cache_creation_input_tokens ?? 0;
  const entrada = new Decimal(u.input_tokens).plus(new Decimal(leido).times('0.1')).plus(new Decimal(escrito).times('1.25'));
  const costo = entrada.times(precio.entrada).plus(new Decimal(u.output_tokens).times(precio.salida)).div(1_000_000);
  return {
    proveedor: 'claude',
    modelo,
    tokensEntrada: u.input_tokens + leido + escrito,
    tokensSalida: u.output_tokens,
    costoUsd: costo.toFixed(6),
  };
}
