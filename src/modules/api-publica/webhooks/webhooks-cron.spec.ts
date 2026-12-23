import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../../shared/prisma/prisma.service';
import type { ComprobantesService } from '../../comprobantes';
import type { ImportacionesService, ItemsFacturablesService } from '../../importaciones';
import { WebhooksService } from './webhooks.service';

// El cron corre cada 30 segundos, pero sin entregas pendientes no puede consultar la base:
// si lo hace, Neon no la suspende nunca.
describe('cron de webhooks', () => {
  const t = Date.UTC(2026, 11, 23, 13, 10);
  const webhookEntrega = { findMany: jest.fn(), findFirst: jest.fn(), createMany: jest.fn() };
  const webhookSuscripcion = { findMany: jest.fn() };
  let servicio: WebhooksService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: t });
    webhookEntrega.findMany.mockResolvedValue([]);
    webhookEntrega.findFirst.mockResolvedValue(null);
    webhookEntrega.createMany.mockResolvedValue({ count: 1 });
    webhookSuscripcion.findMany.mockResolvedValue([{ id: 's1' }]);
    servicio = new WebhooksService(
      { webhookEntrega, webhookSuscripcion } as unknown as PrismaService,
      {} as ComprobantesService,
      {} as ImportacionesService,
      {} as ItemsFacturablesService,
      { get: () => 'test' } as unknown as ConfigService,
    );
  });
  afterEach(() => jest.useRealTimers());

  const correr = async (ms: number) => {
    jest.setSystemTime(t + ms);
    await servicio.procesarPendientes();
    return webhookEntrega.findMany.mock.calls.length;
  };

  it('sin pendientes consulta al arrancar y después una vez por hora', async () => {
    let consultas = 0;
    for (let ms = 0; ms < 2 * 3_600_000; ms += 30_000) consultas = await correr(ms);
    expect(consultas).toBe(3); // arranque, 14:00 y 15:00
  });

  it('un evento nuevo se procesa en la corrida siguiente', async () => {
    expect(await correr(0)).toBe(1);
    expect(await correr(30_000)).toBe(1);
    await servicio.encolar('t1', 'comprobante.emitido', 'evt_1', {});
    expect(await correr(60_000)).toBe(2);
  });

  it('un reintento agendado se respeta aunque falte menos de una hora', async () => {
    webhookEntrega.findFirst.mockResolvedValueOnce({ proximoIntento: new Date(t + 5 * 60_000) });
    await correr(0);
    expect(await correr(4 * 60_000)).toBe(1);
    expect(await correr(5 * 60_000)).toBe(2);
  });

  it('si la base falla, vuelve a probar al minuto', async () => {
    webhookEntrega.findMany.mockRejectedValueOnce(new Error('sin base'));
    await expect(servicio.procesarPendientes()).rejects.toThrow('sin base');
    expect(await correr(60_000)).toBe(2);
  });
});
