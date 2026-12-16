/** Límite mensual del padrón contra una base real (DATABASE_URL, ya migrada). Sin DATABASE_URL se saltea. No llama a ARCA. */
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { PadronService } from './padron.service';

const hayBase = Boolean(process.env.DATABASE_URL);

(hayBase ? describe : describe.skip)('Límite mensual del padrón', () => {
  const prisma = new PrismaService();
  const tenants: string[] = [];
  const empresa = async () => {
    const t = await prisma.tenant.create({ data: { slug: `e2e-padron-${randomUUID().slice(0, 8)}`, nombreFantasia: 'E2E Padrón' } });
    tenants.push(t.id);
    return t.id;
  };
  const servicio = (porEmpresa: number, total: number) =>
    new PadronService(new ConfigService({ PADRON_LIMITE_MENSUAL: String(porEmpresa), PADRON_LIMITE_MENSUAL_TOTAL: String(total) }), prisma);

  afterAll(async () => {
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });

  it('cada empresa tiene su límite, también con pedidos simultáneos', async () => {
    const [a, b] = [await empresa(), await empresa()];
    const s = servicio(3, 1_000_000);
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => s.registrarConsulta(a)));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
    await expect(s.registrarConsulta(a)).rejects.toMatchObject({ status: 429 });
    await expect(s.registrarConsulta(b)).resolves.toBeUndefined();
  });

  it('el mes siguiente arranca de cero', async () => {
    const a = await empresa();
    await prisma.consumoPadron.create({ data: { tenantId: a, mes: '2020-01', cantidad: 99 } });
    await expect(servicio(1, 1_000_000).registrarConsulta(a)).resolves.toBeUndefined();
  });

  it('el límite total corta a todas las empresas; 0 las desactiva', async () => {
    const [a, b] = [await empresa(), await empresa()];
    const s = servicio(50, 1_000_000);
    await s.registrarConsulta(a);
    await expect(servicio(50, 1).registrarConsulta(b)).rejects.toMatchObject({ status: 429 });
    await expect(servicio(0, 1_000_000).registrarConsulta(b)).rejects.toMatchObject({ status: 429 });
  });
});
