import { ArcaError, type CredencialesArca } from './arca.types';

/**
 * De qué cuenta de AfipSDK sale la clave con la que se habla con ARCA.
 * - EMPRESA: la empresa abrió su propia cuenta y cargó la clave en Configuración.
 * - SERVIDOR: la cuenta de Faktia (AFIP_SDK_API_KEY), de respaldo.
 */
export type OrigenClaveAfipSdk = 'EMPRESA' | 'SERVIDOR';

export interface ConfigClaveGlobal {
  /** AFIP_SDK_API_KEY */
  clave?: string | null;
  /**
   * AFIP_SDK_CUITS_CLAVE_GLOBAL: CUITs separados por coma que pueden usar la clave del servidor. Vacío o
   * sin definir: cualquier empresa sin clave propia la usa. El plan gratis de AfipSDK admite un solo CUIT,
   * así que conviene limitarla para que otra empresa no ocupe ese lugar.
   */
  cuitsPermitidos?: string | null;
}

export const FALTA_CLAVE_AFIP_SDK =
  'Falta la clave de AfipSDK de la empresa. Cargala en Configuración → Activar facturación para poder hablar con ARCA.';

function listaCuits(raw?: string | null): string[] {
  return (raw ?? '')
    .split(/[,;\s]+/)
    .map((c) => c.replace(/\D/g, ''))
    .filter((c) => c.length === 11);
}

/**
 * Si la clave del servidor sirve para este CUIT. El CUIT de prueba de AfipSDK (homologación sin
 * certificado) siempre puede usarla: no ocupa el cupo de CUITs del plan.
 */
export function claveGlobalPermitida(cfg: ConfigClaveGlobal, cuit: string | null, usaCuitPrueba: boolean): boolean {
  if (!cfg.clave) return false;
  if (usaCuitPrueba) return true;
  const permitidos = listaCuits(cfg.cuitsPermitidos);
  return permitidos.length === 0 || (cuit != null && permitidos.includes(cuit));
}

/** Clave de AfipSDK para una llamada: primero la de la empresa; si no tiene, la del servidor cuando aplica. */
export function resolverClaveAfipSdk(
  c: Pick<CredencialesArca, 'cuit' | 'usaCuitPrueba' | 'afipSdkToken'>,
  cfg: ConfigClaveGlobal,
): { token: string; origen: OrigenClaveAfipSdk } {
  if (c.afipSdkToken) return { token: c.afipSdkToken, origen: 'EMPRESA' };
  if (claveGlobalPermitida(cfg, c.cuit, c.usaCuitPrueba)) return { token: cfg.clave as string, origen: 'SERVIDOR' };
  throw new ArcaError('CONFIGURACION', FALTA_CLAVE_AFIP_SDK);
}
