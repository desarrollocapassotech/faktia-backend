import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Herramienta } from './domain/herramientas';

const URL_INTERACCIONES = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const MODELO_POR_DEFECTO = 'gemini-3.5-flash-lite';
const ESPERA_MS = 20_000;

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

  async consultar(p: PedidoIa): Promise<RespuestaIa> {
    let res: Response;
    let datos: unknown;
    try {
      res = await fetch(URL_INTERACCIONES, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.clave() },
        body: JSON.stringify({
          model: this.config.get<string>('GEMINI_MODELO')?.trim() || MODELO_POR_DEFECTO,
          store: false,
          system_instruction: p.instrucciones,
          input: p.texto,
          tools: p.herramientas,
          generation_config: { thinking_level: 'low', max_output_tokens: 1024 },
        }),
        signal: AbortSignal.timeout(ESPERA_MS),
      });
      datos = await res.json();
    } catch (e) {
      this.logger.warn(`Gemini no respondió: ${(e as Error).name}`);
      throw new ServiceUnavailableException('El asistente no responde. Probá de nuevo en un rato.');
    }
    if (!res.ok) {
      // Solo el código y el motivo: nunca la pregunta.
      const cuerpo = (Array.isArray(datos) ? datos[0] : datos) as { error?: { status?: string; message?: string } } | null;
      this.logger.warn(`Gemini respondió ${res.status} ${cuerpo?.error?.status ?? ''} ${(cuerpo?.error?.message ?? '').slice(0, 200)}`);
      throw new ServiceUnavailableException(
        res.status === 429 ? 'El asistente llegó a su límite de consultas gratis. Probá de nuevo más tarde.' : 'El asistente no está disponible en este momento. Probá más tarde.',
      );
    }
    return leerInteraccion(datos as Interaccion);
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
  const args = funcion?.arguments;
  return {
    texto,
    llamada: funcion ? { nombre: funcion.name!, argumentos: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {} } : null,
  };
}
