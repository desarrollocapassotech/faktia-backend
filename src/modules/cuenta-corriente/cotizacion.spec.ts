import type { ArcaGateway } from '../arca';
import type { CredencialesArcaProvider } from '../tenants';
import { CotizacionOficial } from './cotizacion';

const responder = (cuerpo: unknown, status = 200) => jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(cuerpo), { status }));

function armar(arca = jest.fn().mockResolvedValue('1600')) {
  const cotizacion = new CotizacionOficial({ cotizacionDolar: arca } as unknown as ArcaGateway, { obtener: jest.fn().mockResolvedValue({}) } as unknown as CredencialesArcaProvider);
  return { cotizacion, arca };
}

describe('CotizacionOficial', () => {
  afterEach(() => jest.restoreAllMocks());

  it('usa el dólar oficial al medio (compra + venta / 2) y lo guarda unos minutos', async () => {
    const red = responder({ compra: 1600, venta: 1625 });
    const { cotizacion, arca } = armar();
    await expect(cotizacion.cotizacionDolar('t1')).resolves.toEqual({ valor: '1612.5', fuente: 'OFICIAL' });
    await cotizacion.cotizacionDolar('t2');
    expect(red).toHaveBeenCalledTimes(1);
    expect(arca).not.toHaveBeenCalled();
  });

  it('sin compra en la respuesta, queda la venta', async () => {
    responder({ venta: 1645 });
    await expect(armar().cotizacion.cotizacionDolar('t1')).resolves.toEqual({ valor: '1645', fuente: 'OFICIAL' });
  });

  it('si el servicio falla o responde algo raro, usa la de ARCA', async () => {
    const { cotizacion } = armar();
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('sin red'));
    await expect(cotizacion.cotizacionDolar('t1')).resolves.toEqual({ valor: '1600', fuente: 'ARCA' });
    for (const [cuerpo, status] of [[{}, 200], [{ venta: 0 }, 200], [{ venta: '1645' }, 200], [{ venta: 1645 }, 500]] as const) {
      responder(cuerpo, status);
      await expect(cotizacion.cotizacionDolar('t1')).resolves.toMatchObject({ fuente: 'ARCA' });
    }
  });

  it('si no hay ninguna, pide cargarlo a mano', async () => {
    responder({}, 500);
    const { cotizacion } = armar(jest.fn().mockRejectedValue(new Error('ARCA caída')));
    await expect(cotizacion.cotizacionDolar('t1')).rejects.toThrow('Cargá el tipo de cambio a mano');
  });
});
