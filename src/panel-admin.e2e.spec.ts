/**
 * Panel de administración de Faktia (e2e): sesión separada de la de las empresas, alta de empresas
 * con su primer usuario, módulos, suspensión y accesos (alta, baja, contraseña temporal, cierre de
 * sesiones). Corre contra una base real; sin DATABASE_URL se saltea.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import { AppModule } from './app.module';
import { hashPassword } from './modules/auth/password';
import { PrismaService } from './shared/prisma/prisma.service';

const PASSWORD = 'clave-de-prueba-e2e-1';
const hayBase = Boolean(process.env.DATABASE_URL);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(hayBase ? describe : describe.skip)('Panel de administración (e2e)', () => {
  jest.setTimeout(60_000);
  let app: INestApplication;
  let base: string;
  let tokenAdmin: string;
  const prisma = new PrismaService();
  const sufijo = randomUUID().slice(0, 8);
  const emailAdmin = `admin-${sufijo}@faktia.test`;
  const tenants: string[] = [];
  const ids: Record<string, string> = {};

  async function http(metodo: string, ruta: string, token?: string, body?: unknown): Promise<{ status: number; body: Json }> {
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const t = await res.text();
    return { status: res.status, body: t ? (JSON.parse(t) as Json) : {} };
  }
  const login = async (email: string, password: string) => (await http('POST', '/auth/login', undefined, { email, password })).body.accessToken as string | undefined;

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
    await prisma.administradorPlataforma.create({ data: { email: emailAdmin, passwordHash: await hashPassword(PASSWORD) } });
  });

  afterAll(async () => {
    await app?.close();
    for (const id of tenants) await prisma.tenant.delete({ where: { id } }).catch(() => undefined);
    const a = await prisma.administradorPlataforma.findUnique({ where: { email: emailAdmin } });
    if (a) {
      await prisma.accionAdmin.deleteMany({ where: { administradorId: a.id } });
      await prisma.administradorPlataforma.delete({ where: { id: a.id } });
    }
    await prisma.$disconnect();
  });

  it('el administrador entra con su login; con contraseña mala, no', async () => {
    expect((await http('POST', '/admin/auth/login', undefined, { email: emailAdmin, password: 'otra-clave-mala' })).status).toBe(401);
    const r = await http('POST', '/admin/auth/login', undefined, { email: emailAdmin.toUpperCase(), password: PASSWORD });
    expect(r.status).toBe(200);
    tokenAdmin = r.body.accessToken as string;
    expect((await http('GET', '/admin/auth/me', tokenAdmin)).body.administrador.email).toBe(emailAdmin);
  });

  it('crea una empresa con módulos y su primer usuario, que entra con la contraseña temporal', async () => {
    const r = await http('POST', '/admin/empresas', tokenAdmin, {
      nombreFantasia: `E2E Panel ${sufijo}`,
      modulos: ['proyectos', 'recibos', 'cuenta-corriente'],
      etiquetaProyecto: 'Obra',
      etiquetaProyectoPlural: 'Obras',
      email: `rocio-${sufijo}@e2e.test`,
      nombre: 'Rocío',
    });
    expect(r.status).toBe(201);
    ids.empresa = r.body.empresa.id as string;
    tenants.push(ids.empresa);
    expect(r.body.empresa).toMatchObject({ modulos: ['recibos', 'cuenta-corriente', 'proyectos'], etiquetaProyecto: 'Obra', activo: true });
    expect(r.body.password).toHaveLength(16);
    ids.usuario = r.body.usuario.id as string;
    const token = await login(`rocio-${sufijo}@e2e.test`, r.body.password as string);
    expect(token).toBeTruthy();
    ids.tokenEmpresa = token!;
    expect((await http('GET', '/importaciones', token)).status).toBe(403); // módulo no contratado
  });

  it('las sesiones no se cruzan: la de una empresa no sirve en el panel y la del panel no sirve en la app', async () => {
    expect((await http('GET', '/admin/empresas', ids.tokenEmpresa)).status).toBe(401);
    expect((await http('PATCH', `/admin/empresas/${ids.empresa}`, ids.tokenEmpresa, { activo: false })).status).toBe(401);
    expect((await http('GET', '/admin/empresas')).status).toBe(401);
    expect((await http('GET', '/clientes', tokenAdmin)).status).toBe(401);
    expect((await http('GET', '/auth/me', tokenAdmin)).status).toBe(401);
  });

  it('lista las empresas con sus usuarios y cambia los módulos contratados', async () => {
    const lista = await http('GET', `/admin/empresas?q=${sufijo}`, tokenAdmin);
    expect(lista.body.map((e: Json) => [e.id, e.usuarios])).toEqual([[ids.empresa, 1]]);
    const r = await http('PATCH', `/admin/empresas/${ids.empresa}`, tokenAdmin, { modulos: ['importaciones', 'proyectos', 'recibos'] });
    expect(r.body.modulos).toEqual(['recibos', 'proyectos', 'importaciones']);
    expect((await http('GET', '/importaciones', ids.tokenEmpresa)).status).toBe(200);
    expect((await http('PATCH', `/admin/empresas/${ids.empresa}`, tokenAdmin, { modulos: ['inventado'] })).status).toBe(400);
    expect(r.body.acciones[0]).toMatchObject({ accion: 'empresa.actualizar', administrador: emailAdmin });
  });

  it('suspender la empresa corta el acceso; reactivarla lo devuelve', async () => {
    await http('PATCH', `/admin/empresas/${ids.empresa}`, tokenAdmin, { activo: false });
    expect((await http('GET', '/clientes', ids.tokenEmpresa)).status).toBe(401);
    const r = await http('PATCH', `/admin/empresas/${ids.empresa}`, tokenAdmin, { activo: true });
    expect(r.body.acciones.map((a: Json) => a.accion).slice(0, 2)).toEqual(['empresa.reactivar', 'empresa.suspender']);
    expect((await http('GET', '/clientes', ids.tokenEmpresa)).status).toBe(200);
  });

  it('accesos: alta de usuario, contraseña temporal nueva (cierra sesiones) y baja', async () => {
    const nuevo = await http('POST', `/admin/empresas/${ids.empresa}/usuarios`, tokenAdmin, { email: `ale-${sufijo}@e2e.test`, nombre: 'Ale' });
    expect(nuevo.status).toBe(201);
    expect((await http('POST', `/admin/empresas/${ids.empresa}/usuarios`, tokenAdmin, { email: `ale-${sufijo}@e2e.test` })).status).toBe(409);

    const r = await http('POST', `/admin/empresas/${ids.empresa}/usuarios/${ids.usuario}/restablecer-password`, tokenAdmin);
    expect((await http('GET', '/clientes', ids.tokenEmpresa)).status).toBe(401); // la sesión vieja quedó cerrada
    const token = await login(`rocio-${sufijo}@e2e.test`, r.body.password as string);
    expect(token).toBeTruthy();

    await http('POST', `/admin/empresas/${ids.empresa}/usuarios/${ids.usuario}/cerrar-sesiones`, tokenAdmin);
    expect((await http('GET', '/clientes', token)).status).toBe(401);

    const baja = await http('PATCH', `/admin/empresas/${ids.empresa}/usuarios/${nuevo.body.usuario.id}`, tokenAdmin, { activo: false });
    expect(baja.body.activo).toBe(false);
    expect(await login(`ale-${sufijo}@e2e.test`, nuevo.body.password as string)).toBeUndefined();
  });

  it('un usuario de otra empresa no se toca desde la ruta de esta empresa', async () => {
    const otra = await prisma.tenant.create({ data: { slug: `e2e-otra-${sufijo}`, nombreFantasia: 'E2E Otra' } });
    tenants.push(otra.id);
    const u = await prisma.usuario.create({ data: { tenantId: otra.id, email: `x-${sufijo}@e2e.test` } });
    expect((await http('POST', `/admin/empresas/${ids.empresa}/usuarios/${u.id}/restablecer-password`, tokenAdmin)).status).toBe(404);
    expect((await http('PATCH', `/admin/empresas/${ids.empresa}/usuarios/${u.id}`, tokenAdmin, { activo: false })).status).toBe(404);
  });
});
