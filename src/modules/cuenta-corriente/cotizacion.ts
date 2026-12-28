import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ARCA_GATEWAY, type ArcaGateway } from '../arca';
import { CredencialesArcaProvider } from '../tenants';

/** Cotización del dólar (pesos por dólar) y de dónde salió. */
export interface CotizacionDolar {
  valor: string;
  fuente: 'OFICIAL' | 'ARCA';
}

/** Puerto de la cotización oficial del dólar. En los tests se reemplaza por un fake. */
export const PROVEEDOR_COTIZACION = Symbol('PROVEEDOR_COTIZACION');

export interface ProveedorCotizacion {
  /** Cotización del día. Lanza si no se puede obtener. */
  cotizacionDolar(tenantId: string): Promise<CotizacionDolar>;
}

/** Dólar oficial, el mismo que publica DolarHoy (que no tiene API). Es pública: no lleva clave ni datos de la empresa. */
const URL_DOLAR_OFICIAL = 'https://dolarapi.com/v1/dolares/oficial';
const ESPERA_MS = 5_000;
const VIGENCIA_MS = 10 * 60_000;

/**
 * Dólar oficial "al medio": el promedio entre compra y venta, como se acostumbra para pasar cobros de
 * una moneda a otra (siempre editable en pantalla). Si ese servicio no responde, la cotización de ARCA
 * (FEParamGetCotizacion vía AfipSDK) con las credenciales de la empresa. Es solo para cobros: las
 * facturas en dólares usan siempre la de ARCA (EmisionService).
 */
@Injectable()
export class CotizacionOficial implements ProveedorCotizacion {
  private guardada: { valor: string; hasta: number } | null = null;

  constructor(
    @Inject(ARCA_GATEWAY) private readonly arca: ArcaGateway,
    private readonly credenciales: CredencialesArcaProvider,
  ) {}

  async cotizacionDolar(tenantId: string): Promise<CotizacionDolar> {
    const oficial = await this.oficialAlMedio();
    if (oficial) return { valor: oficial, fuente: 'OFICIAL' };
    try {
      return { valor: await this.arca.cotizacionDolar(await this.credenciales.obtener(tenantId)), fuente: 'ARCA' };
    } catch {
      throw new ServiceUnavailableException('No se pudo obtener la cotización del dólar. Cargá el tipo de cambio a mano.');
    }
  }

  /** Se guarda unos minutos para no consultar en cada pantalla. null si el servicio falla o responde algo raro. */
  private async oficialAlMedio(): Promise<string | null> {
    if (this.guardada && this.guardada.hasta > Date.now()) return this.guardada.valor;
    try {
      const res = await fetch(URL_DOLAR_OFICIAL, { signal: AbortSignal.timeout(ESPERA_MS) });
      if (!res.ok) return null;
      const { compra, venta } = (await res.json()) as { compra?: unknown; venta?: unknown };
      const valido = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
      if (!valido(venta)) return null;
      // Sin compra (respuesta incompleta), queda la venta.
      const medio = valido(compra) ? new Prisma.Decimal(compra).plus(venta).div(2).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : new Prisma.Decimal(venta);
      this.guardada = { valor: medio.toString(), hasta: Date.now() + VIGENCIA_MS };
      return this.guardada.valor;
    } catch {
      return null;
    }
  }
}
