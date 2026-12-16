import { HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Afip from '@afipsdk/afip.js';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { esCuitValido, normalizarCuit } from '../../shared/util/cuit';
import { mapearPadron, normalizarPem } from './afip-sdk.gateway';
import { esPersonaInexistente } from './arca-errores';
import type { DatosPadron } from './arca.types';

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Límites de consultas reales por mes (los aciertos de caché no cuentan). Se cambian con PADRON_LIMITE_MENSUAL y PADRON_LIMITE_MENSUAL_TOTAL. */
const LIMITE_MENSUAL_POR_EMPRESA = 50;
const LIMITE_MENSUAL_TOTAL = 500;

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** ARCA devuelve algunos textos con entidades HTML ("PE&#209;A" en vez de "PEÑA"). */
function decodificarEntidades(texto: string): string {
  if (!texto.includes('&')) return texto;
  return texto.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, ent: string) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return ENTIDADES[ent.toLowerCase()] ?? match;
  });
}

/**
 * Padrón de ARCA (ws_sr_constancia_inscripcion) con el certificado de plataforma (`PADRON_*`),
 * no con el de cada empresa: así validan todas, aunque estén en homologación (cuyo padrón es
 * ficticio). Igual que Vialto (core/padron): cuenta de AfipSDK propia para no gastar la cuota de
 * facturación, caché de 7 días por CUIT, límite mensual por empresa y total, y nunca bloquea la carga
 * (sin configurar o caído → 503 y se completa a mano).
 */
@Injectable()
export class PadronService {
  private readonly logger = new Logger(PadronService.name);
  // En memoria a propósito: una sola instancia. Si se escala a varias, pasar a la base.
  private readonly cache = new Map<string, { datos: DatosPadron | null; vence: number }>();
  private afip: Afip | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  configurado(): boolean {
    return ['PADRON_AFIP_SDK_API_KEY', 'PADRON_CUIT', 'PADRON_CERT', 'PADRON_KEY'].every((n) => Boolean(this.config.get<string>(n)));
  }

  /** null = el CUIT no está en el padrón. 503 si no está configurado o ARCA no responde; 429 por el límite mensual. */
  async consultar(cuitCrudo: string, tenantId: string): Promise<DatosPadron | null> {
    const cuit = normalizarCuit(cuitCrudo);
    if (!esCuitValido(cuit)) throw new HttpException('El CUIT no es válido (revisá el dígito verificador).', HttpStatus.BAD_REQUEST);

    const enCache = this.cache.get(cuit);
    if (enCache && enCache.vence > Date.now()) return enCache.datos;

    const afip = this.cliente();
    await this.registrarConsulta(tenantId);

    let datos: DatosPadron | null;
    try {
      const r = (await afip.RegisterInscriptionProof.getTaxpayerDetails(Number(cuit))) as Record<string, unknown> | null;
      datos = r ? mapearPadron(cuit, r) : null;
    } catch (err) {
      if (esPersonaInexistente(err)) {
        datos = null;
      } else {
        const detalle = (err as { data?: unknown })?.data ?? (err as Error)?.message ?? err;
        this.logger.error(`Padrón ARCA falló para CUIT ${cuit}: ${typeof detalle === 'string' ? detalle : JSON.stringify(detalle)}`);
        throw new ServiceUnavailableException('No se pudo consultar ARCA en este momento. Podés completar los datos a mano.');
      }
    }
    if (datos) {
      datos = {
        ...datos,
        razonSocial: decodificarEntidades(datos.razonSocial),
        domicilio: datos.domicilio ? decodificarEntidades(datos.domicilio) : null,
      };
    }
    this.cache.set(cuit, { datos, vence: Date.now() + CACHE_TTL_MS });
    return datos;
  }

  private cliente(): Afip {
    if (this.afip) return this.afip;
    if (!this.configurado()) {
      throw new ServiceUnavailableException('La validación con ARCA no está configurada en el servidor. Podés completar los datos a mano.');
    }
    this.afip = new Afip({
      CUIT: Number(normalizarCuit(this.config.get<string>('PADRON_CUIT') as string)),
      access_token: this.config.get<string>('PADRON_AFIP_SDK_API_KEY') as string,
      production: true,
      cert: normalizarPem(this.config.get<string>('PADRON_CERT') as string),
      key: normalizarPem(this.config.get<string>('PADRON_KEY') as string),
    });
    return this.afip;
  }

  /**
   * Suma una consulta real al mes en curso, o 429 si se llegó al límite de la empresa o al de todo Faktia.
   * En una sola sentencia: dos pedidos a la vez de la misma empresa no pueden pasarse.
   */
  async registrarConsulta(tenantId: string): Promise<void> {
    const mes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date()).slice(0, 7);
    const porEmpresa = this.limite('PADRON_LIMITE_MENSUAL', LIMITE_MENSUAL_POR_EMPRESA);
    const total = this.limite('PADRON_LIMITE_MENSUAL_TOTAL', LIMITE_MENSUAL_TOTAL);
    const sumadas = await this.prisma.$executeRaw`
      INSERT INTO "consumos_padron" ("tenantId", "mes", "cantidad")
      SELECT ${tenantId}, ${mes}, 1
      WHERE ${porEmpresa}::int > 0
        AND (SELECT COALESCE(SUM("cantidad"), 0) FROM "consumos_padron" WHERE "mes" = ${mes}) < ${total}::int
      ON CONFLICT ("tenantId", "mes") DO UPDATE SET "cantidad" = "consumos_padron"."cantidad" + 1
      WHERE "consumos_padron"."cantidad" < ${porEmpresa}::int`;
    if (sumadas === 0) {
      this.logger.warn(`Límite mensual del padrón alcanzado (tenant ${tenantId}, ${mes}).`);
      throw new HttpException('Se alcanzó el límite de búsquedas en ARCA de este mes. Podés completar los datos a mano.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private limite(variable: string, porDefecto: number): number {
    const valor = this.config.get<string>(variable)?.trim();
    return valor && /^\d{1,9}$/.test(valor) ? Number(valor) : porDefecto;
  }
}
