import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Herramienta } from './domain/herramientas';

const URL_INTERACCIONES = 'https://generativelanguage.googleapis.com/v1beta/interactions';
/** El que mejor entiende; si está saturado o se pasó del límite, contesta el de respaldo. */
const MODELO_POR_DEFECTO = 'gemini-4-hydrogen';
const RESPALDO_POR_DEFECTO = 'gemini-3.5-flash-lite';
/** El principal espera menos: si tarda, conviene pasar al de respaldo. */
const ESPERA_PRINCIPAL_MS = 10_000;
const ESPERA_RESPALDO_MS = 15_000;

export interface PedidoIa {
  instrucciones: string;
  texto: string;
  herramientas: Herramienta[];
}

export interface RespuestaIa {
  texto: string;
  llamada: { nombre: string; argumentos: Record<string, unknown> } | null;
}

export interface Interaccion {
  steps?: Array<{ type?: string; name?: string; arguments?: unknown; content?: Array<{ type?: string; text?: string }> }>;
}

/** Gemini por su API REST (Interactions), sin guardar la conversación en Google (`store: false`). */
@Injectable()
export class GeminiClient {
  private readonly logger = new Logger(GeminiClient.name);

  constructor(private readonly config: ConfigService) {}

  disponible(): boolean {
    return this.clave() !== '';
  }

  private clave(): string {
    return this.config.get<string>('GEMINI_API_KEY')?.trim() ?? '';
  }

  /** `modelo`: el que contestó, el principal o el de respaldo. */
  async consultar(p: PedidoIa): Promise<RespuestaIa & { modelo: string }> {
    const principal = this.config.get<string>('GEMINI_MODELO')?.trim() || MODELO_POR_DEFECTO;
    const respaldo = this.config.get<string>('GEMINI_MODELO_RESPALDO')?.trim() || RESPALDO_POR_DEFECTO;
    const primero = await this.intentar(principal, p, ESPERA_PRINCIPAL_MS);
    if ('respuesta' in primero) return { ...primero.respuesta, modelo: principal };
    if (respaldo === principal) throw primero.error;
    const segundo = await this.intentar(respaldo, p, ESPERA_RESPALDO_MS);
    if ('respuesta' in segundo) return { ...segundo.respuesta, modelo: respaldo };
    throw segundo.error;
  }

  private async intentar(modelo: string, p: PedidoIa, espera: number): Promise<{ respuesta: RespuestaIa } | { error: ServiceUnavailableException }> {
    let res: Response;
    let datos: unknown;
    try {
      res = await fetch(URL_INTERACCIONES, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.clave() },
        body: JSON.stringify({
          model: modelo,
          store: false,
          system_instruction: p.instrucciones,
          input: p.texto,
          tools: p.herramientas,
          generation_config: { thinking_level: 'low', max_output_tokens: 1024 },
        }),
        signal: AbortSignal.timeout(espera),
      });
      datos = await res.json();
    } catch (e) {
      this.logger.warn(`Gemini (${modelo}) no respondió: ${(e as Error).name}`);
      return { error: new ServiceUnavailableException('El asistente no responde. Probá de nuevo en un rato.') };
    }
    if (!res.ok) {
      // Solo el código y el motivo: nunca la pregunta.
      const cuerpo = (Array.isArray(datos) ? datos[0] : datos) as { error?: { status?: string; message?: string } } | null;
      this.logger.warn(`Gemini (${modelo}) respondió ${res.status} ${cuerpo?.error?.status ?? ''} ${(cuerpo?.error?.message ?? '').slice(0, 200)}`);
      return {
        error: new ServiceUnavailableException(
          res.status === 429 ? 'El asistente llegó a su límite de consultas gratis. Probá de nuevo más tarde.' : 'El asistente no está disponible en este momento. Probá más tarde.',
        ),
      };
    }
    return { respuesta: leerInteraccion(datos as Interaccion) };
  }
}

export function leerInteraccion(datos: Interaccion): RespuestaIa {
  const pasos = datos.steps ?? [];
  const funcion = pasos.find((s) => s.type === 'function_call' && s.name);
  const texto = pasos
    .filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content ?? [])
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('')
    .trim();
  // Pedimos un párrafo corto: si vienen varios, el modelo escribió lo que pensaba y la respuesta es el último.
  const parrafos = texto.split(/\n\s*\n|\n/).map((t) => t.trim()).filter(Boolean);
  const args = funcion?.arguments;
  return {
    texto: parrafos.length > 3 ? parrafos.at(-1)! : texto,
    llamada: funcion ? { nombre: funcion.name!, argumentos: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {} } : null,
  };
}
