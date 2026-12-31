/**
 * Resumen para el panel general de CapassoTech (e2e): solo entra con la clave del panel, devuelve el
 * contrato 1 con conteos y, con ?solo=estado, no trae métricas. Sin DATABASE_URL se saltea.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AddressInfo } from 'net';
import { AppModule } from './app.module';

const hayBase = Boolean(process.env.DATABASE_URL);
const CLAVE = 'clave-del-panel-e2e-con-mas-de-32-caracteres';
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(hayBase ? describe : describe.skip)('Resumen del panel general (e2e)', () => {
  jest.setTimeout(60_000);
  let app: INestApplication;
  let base: string;

  async function pedir(ruta: string, clave?: string): Promise<{ status: number; body: Json }> {
    const res = await fetch(`${base}${ruta}`, {
      headers: clave ? { Authorization: `Bearer ${clave}` } : {},
    });
    const t = await res.text();
    return { status: res.status, body: t ? (JSON.parse(t) as Json) : {} };
  }

  beforeAll(async () => {
    process.env.PANEL_RESUMEN_CLAVE = CLAVE;
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
  });

  afterAll(async () => {
    delete process.env.PANEL_RESUMEN_CLAVE;
    await app?.close();
  });

  it('sin la clave del panel, 401', async () => {
    expect((await pedir('/admin/resumen')).status).toBe(401);
    expect((await pedir('/admin/resumen', 'otra-clave-que-no-es-la-del-panel-xx')).status).toBe(
      401,
    );
  });

  it('con la clave, el contrato 1 con conteos', async () => {
    const r = await pedir('/admin/resumen', CLAVE);
    expect(r.status).toBe(200);
    expect(r.body.contrato).toBe('1');
    expect(r.body.proyecto).toEqual({ id: 'faktia', nombre: 'Faktia' });
    expect(r.body.estado.nivel).toBe('ok');
    const ids = (r.body.metricas as Json[]).map((m) => m.id);
    expect(ids).toEqual(
      expect.arrayContaining(['tenants_activos', 'usuarios_activos_30d', 'comprobantes_mes']),
    );
    for (const m of r.body.metricas as Json[]) expect(typeof m.valor).toBe('number');
  });

  it('con ?solo=estado, sin métricas', async () => {
    const r = await pedir('/admin/resumen?solo=estado', CLAVE);
    expect(r.status).toBe(200);
    expect(r.body.metricas).toBeUndefined();
    expect(r.body.estado.chequeos.map((c: Json) => c.id)).toEqual(['servicio']);
  });

  it('la sesión de administrador no cambia nada: el resto de /admin sigue pidiéndola', async () => {
    expect((await pedir('/admin/empresas', CLAVE)).status).toBe(401);
  });
});
