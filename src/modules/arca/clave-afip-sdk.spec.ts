import { claveGlobalPermitida, FALTA_CLAVE_AFIP_SDK, resolverClaveAfipSdk } from './clave-afip-sdk';
import { ArcaError } from './arca.types';

const CUIT_ELIAS = '20111111112';
const OTRO = '30222222223';

describe('clave de AfipSDK', () => {
  it('usa la clave de la empresa antes que la del servidor', () => {
    expect(resolverClaveAfipSdk({ cuit: OTRO, usaCuitPrueba: false, afipSdkToken: 'propia' }, { clave: 'global' })).toEqual({
      token: 'propia',
      origen: 'EMPRESA',
    });
  });

  it('sin lista de CUITs, la del servidor sirve a cualquier empresa sin clave propia', () => {
    expect(resolverClaveAfipSdk({ cuit: OTRO, usaCuitPrueba: false }, { clave: 'global' })).toEqual({ token: 'global', origen: 'SERVIDOR' });
  });

  it('con lista de CUITs, la del servidor queda para esos CUITs y el de prueba', () => {
    const cfg = { clave: 'global', cuitsPermitidos: `${CUIT_ELIAS}, 20-33333333-4` };
    expect(claveGlobalPermitida(cfg, CUIT_ELIAS, false)).toBe(true);
    expect(claveGlobalPermitida(cfg, '20333333334', false)).toBe(true);
    expect(claveGlobalPermitida(cfg, OTRO, false)).toBe(false);
    expect(claveGlobalPermitida(cfg, OTRO, true)).toBe(true);
  });

  it('sin ninguna clave: error de configuración que dice dónde cargarla', () => {
    const intento = () => resolverClaveAfipSdk({ cuit: OTRO, usaCuitPrueba: false, afipSdkToken: null }, { clave: '' });
    expect(intento).toThrow(ArcaError);
    expect(intento).toThrow(FALTA_CLAVE_AFIP_SDK);
  });
});
