/**
 * Fase Ale Herrería 4 (e2e): presupuestos con los casos del doc (Diego Streck por ítem, Municipalidad
 * global, La Agrícola Regional por superficie), numeración, estados, vencimiento, duplicar, PDF,
 * biblioteca y crear la obra desde un presupuesto aceptado.
 * Corre contra una base real (DATABASE_URL ya migrada); sin DATABASE_URL se saltea.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import { AppModule } from './app.module';
import { hashPassword } from './modules/auth/password';
import { PrismaService } from './shared/prisma/prisma.service';
import { cuitDePrueba } from './shared/testing/datos';

const PASSWORD = 'clave-de-prueba-e2e-1';
const hayBase = Boolean(process.env.DATABASE_URL);
// Fechas relativas a hoy: con fechas fijas, los presupuestos de la prueba terminan vencidos.
const enDias = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(Date.now() + n * 86_400_000));
const HOY = enDias(0);
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(hayBase ? describe : describe.skip)('Ale Herrería: presupuestos (e2e)', () => {
  jest.setTimeout(90_000);
  let app: INestApplication;
  let base: string;
  let token: string;
  let tenantId: string;
  const prisma = new PrismaService();
  const ids: Record<string, string> = {};

  async function http(metodo: string, ruta: string, body?: unknown): Promise<{ status: number; body: Json; crudo: Buffer }> {
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const crudo = Buffer.from(await res.arrayBuffer());
    let datos: Json = {};
    try {
      datos = JSON.parse(crudo.toString('utf8')) as Json;
    } catch {
      datos = {};
    }
    return { status: res.status, body: datos, crudo };
  }
  async function ok(metodo: string, ruta: string, body?: unknown): Promise<Json> {
    const r = await http(metodo, ruta, body);
    if (r.status >= 400) throw new Error(`${metodo} ${ruta} → ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;
    const t = await prisma.tenant.create({
      data: {
        slug: `e2e-presu-${randomUUID().slice(0, 8)}`,
        nombreFantasia: 'E2E Ale Herrería',
        razonSocial: 'E2E HERMAN ALEXIS NAHUEL',
        cuit: cuitDePrueba(),
        condicionIva: 'RESPONSABLE_INSCRIPTO',
        domicilioFiscal: 'General Ramírez',
        etiquetaProyecto: 'Obra',
      },
    });
    tenantId = t.id;
    await prisma.usuario.create({ data: { tenantId, email: `ale@${t.slug}.test`, passwordHash: await hashPassword(PASSWORD) } });
    const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `ale@${t.slug}.test`, password: PASSWORD }) });
    token = ((await login.json()) as { accessToken: string }).accessToken;
    ids.diego = (await ok('POST', '/clientes', { razonSocial: 'Diego Streck', tipoDocumento: 'CONSUMIDOR_FINAL', numeroDocumento: '', condicionIva: 'CONSUMIDOR_FINAL' })).id;
    ids.muni = (await ok('POST', '/clientes', { razonSocial: 'Municipalidad de General Ramírez', tipoDocumento: 'CONSUMIDOR_FINAL', numeroDocumento: '', condicionIva: 'EXENTO' })).id;
    ids.lar = (await ok('POST', '/clientes', { razonSocial: 'La Agrícola Regional', tipoDocumento: 'CUIT', numeroDocumento: '30668346908', condicionIva: 'RESPONSABLE_INSCRIPTO' })).id;
  });

  afterAll(async () => {
    await app?.close();
    await prisma.presupuesto.deleteMany({ where: { tenantId } });
    await prisma.movimientoCuentaCorriente.deleteMany({ where: { tenantId } });
    await prisma.proyecto.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it('la biblioteca inicial se carga una vez y no se duplica', async () => {
    const propio = await ok('POST', '/presupuestos/biblioteca/items', { descripcion: 'Rejas' });
    expect(await ok('GET', '/presupuestos/biblioteca/inicial')).toEqual({ cargada: false });
    await ok('DELETE', `/presupuestos/biblioteca/items/${propio.id}`);
    const r = await ok('POST', '/presupuestos/biblioteca/cargar-inicial');
    expect(r.items).toBeGreaterThan(10);
    expect(await ok('POST', '/presupuestos/biblioteca/cargar-inicial')).toEqual({ items: 0, observaciones: 0 });
    expect(await ok('GET', '/presupuestos/biblioteca/inicial')).toEqual({ cargada: true });
    const obs = await ok('GET', '/presupuestos/biblioteca/observaciones');
    expect(obs.some((o: Json) => o.texto === 'Plazo de obra: {valor}.' && o.llevaValor)).toBe(true);
  });

  it('Diego Streck, por ítem: P-0000001, vence a los 15 días, el formato se sanea', async () => {
    const p = await ok('POST', '/presupuestos', {
      clienteId: ids.diego,
      fecha: HOY,
      titulo: 'Portón y rejas',
      lugar: 'General Ramírez',
      moneda: 'ARS',
      formaCotizar: 'POR_ITEM',
      ivaModo: 'NO_INCLUYE',
      items: [
        { cantidad: '1', descripcion: '<b>Portón corredizo</b> de caño <script>x</script>estructural', importe: '850000' },
        { cantidad: '4', descripcion: 'Rejas de <span style="color:#ff0000">hierro macizo</span>', importe: '620000' },
        { cantidad: '1', descripcion: 'Pintura', importe: '380000' },
      ],
      observaciones: [{ texto: 'Plazo de obra: {valor}.', valor: '20 días hábiles' }],
    });
    ids.diegoP = p.id;
    expect(p).toMatchObject({ numero: 'P-0000001', fechaVencimiento: enDias(15), estado: 'BORRADOR', subtotal: '1850000.00', total: '1850000.00' });
    expect(p.items[0].descripcion).toBe('<p><b>Portón corredizo</b> de caño estructural</p>');
    expect(p.items[1].descripcion).toContain('<span style="color:#ff0000">hierro macizo</span>');
    expect(p.cliente).toMatchObject({ razonSocial: 'Diego Streck', documento: null });
    const pdf = await http('GET', `/presupuestos/${p.id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.crudo.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('Municipalidad, total global con IVA discriminado al 21%', async () => {
    const p = await ok('POST', '/presupuestos', {
      clienteId: ids.muni,
      fecha: HOY,
      titulo: 'Reparación de techos del corralón',
      moneda: 'ARS',
      formaCotizar: 'GLOBAL',
      importeGlobal: '4200000',
      ivaModo: 'DISCRIMINADO',
      alicuotaIva: '21',
      items: [{ descripcion: 'Desmontaje de chapas dañadas' }, { descripcion: 'Techado con chapa trapezoidal' }, { descripcion: 'Canaletas y bajadas' }],
    });
    expect(p).toMatchObject({ numero: 'P-0000002', subtotal: '4200000.00', iva: '882000.00', total: '5082000.00' });
  });

  it('LAR por superficie; aceptado crea la obra sola y vuelve atrás mientras no tenga cobros', async () => {
    const p = await ok('POST', '/presupuestos', {
      clienteId: ids.lar,
      fecha: HOY,
      fechaVencimiento: enDias(60),
      titulo: 'Galpón sucursal Costa Doll',
      lugar: 'Costa Doll',
      moneda: 'ARS',
      formaCotizar: 'SUPERFICIE',
      superficie: { ancho: '20', largo: '45', alturaLateral: '6', alturaCumbrera: '8' },
      importeGlobal: '17300000',
      ivaModo: 'NO_INCLUYE',
      items: [{ descripcion: 'Estructura metálica con columnas de perfil C y vigas reticuladas' }],
    });
    expect(p).toMatchObject({ numero: 'P-0000003', subtotal: '17300000.00' });
    expect((await http('POST', `/presupuestos/${p.id}/proyecto`, {})).status).toBe(400); // todavía no está aceptado
    await ok('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'ENVIADO' });
    const cambio = { clienteId: ids.lar, fecha: HOY, moneda: 'ARS', formaCotizar: 'GLOBAL', importeGlobal: '1', ivaModo: 'SIN_IVA', items: [{ descripcion: 'x' }] };
    expect((await http('PUT', `/presupuestos/${p.id}`, cambio)).status).toBe(409); // enviado no se edita
    // Al aceptarlo, la obra nace sola: el acordado es el neto (no incluye IVA) en un solo pago.
    const aceptado = await ok('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'ACEPTADO' });
    expect(aceptado.proyectoId).toBeTruthy();
    let obra = await ok('GET', `/proyectos/${aceptado.proyectoId}`);
    expect(obra).toMatchObject({ nombre: 'Galpón sucursal Costa Doll', ubicacion: 'Costa Doll', montoAcordado: '17300000.00', modoIva: 'MAS_IVA' });
    expect(obra.hitos).toHaveLength(1);
    expect((await http('POST', `/presupuestos/${p.id}/proyecto`, {})).status).toBe(409);

    // Vuelve atrás sin cobros: la obra se borra. Aceptado de nuevo, nace otra.
    expect((await ok('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'ENVIADO' })).proyectoId).toBeNull();
    expect((await http('GET', `/proyectos/${aceptado.proyectoId}`)).status).toBe(404);
    const otraVez = await ok('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'ACEPTADO' });
    expect(otraVez.proyectoId).toBeTruthy();

    // El plan se arma después, en la obra.
    await ok('PUT', `/proyectos/${otraVez.proyectoId}/plan`, {
      montoAcordado: '17300000',
      hitos: [
        { descripcion: 'Anticipo', importe: '2595000' },
        { descripcion: 'Según avance de obra', importe: '13385000', porCertificacion: true },
        { descripcion: 'Al terminar', importe: '1320000' },
      ],
    });
    obra = await ok('GET', `/proyectos/${otraVez.proyectoId}`);
    expect(obra.hitos).toHaveLength(3);

    // Con un cobro, ya no vuelve atrás.
    await ok('POST', `/proyectos/${otraVez.proyectoId}/entregas`, { fecha: HOY, moneda: 'ARS', importe: '2595000', conRecibo: false });
    expect((await http('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'RECHAZADO' })).status).toBe(400);
    expect(await ok('GET', `/presupuestos/${p.id}`)).toMatchObject({ estado: 'ACEPTADO', proyectoId: otraVez.proyectoId });
  });

  it('duplicar con reemplazo: número nuevo y el original queda rechazado', async () => {
    const dup = await ok('POST', `/presupuestos/${ids.diegoP}/duplicar`, { reemplaza: true });
    expect(dup).toMatchObject({ numero: 'P-0000004', estado: 'BORRADOR', total: '1850000.00', duplicadoDeId: ids.diegoP });
    expect((await ok('GET', `/presupuestos/${ids.diegoP}`)).estado).toBe('RECHAZADO');
  });

  it('pasa solo a vencido; uno vencido se duplica con fecha nueva', async () => {
    const p = await ok('POST', '/presupuestos', {
      clienteId: ids.diego,
      fecha: '2026-01-01',
      moneda: 'USD',
      formaCotizar: 'GLOBAL',
      importeGlobal: '1000',
      ivaModo: 'SIN_IVA',
      items: [{ descripcion: 'Escalera caracol' }],
    });
    expect((await ok('GET', `/presupuestos/${p.id}`)).estado).toBe('VENCIDO');
    const lista = await ok('GET', '/presupuestos?estado=VENCIDO');
    expect(lista.map((x: Json) => x.id)).toContain(p.id);
    expect((await http('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'BORRADOR' })).status).toBe(400);
    const dup = await ok('POST', `/presupuestos/${p.id}/duplicar`, {});
    expect(dup.estado).toBe('BORRADOR');
  });

  it('los ítems nuevos se guardan en la biblioteca con su importe unitario, sin repetidos', async () => {
    const biblioteca = async () => ((await ok('GET', '/presupuestos/biblioteca/items')) as unknown as Json[]).filter((i) => /baranda/i.test(i.descripcion));
    const datos = (descripcion: string, importeUnitario: string, cantidad = '3 m') => ({ clienteId: ids.diego, fecha: HOY, moneda: 'ARS', formaCotizar: 'POR_ITEM', ivaModo: 'SIN_IVA', items: [{ descripcion, importeUnitario, cantidad }] });
    const p = await ok('POST', '/presupuestos', datos('<p>Baranda de acero</p>', '1500.50'));
    expect(p.total).toBe('4501.50'); // 3 × 1500,50: lo calcula el servidor
    expect(p.items[0]).toMatchObject({ importeUnitario: '1500.50', importe: '4501.50' });
    expect(await biblioteca()).toEqual([expect.objectContaining({ descripcion: '<p>Baranda de acero</p>', importeUnitario: '1500.50', moneda: 'ARS' })]);
    // Mismo texto con otro formato e importe: no se repite, queda el último importe.
    await ok('POST', '/presupuestos', datos('<p><b>BARANDA</b> de acero.</p>', '1800'));
    const [item, ...otros] = await biblioteca();
    expect(otros).toHaveLength(0);
    expect(item.importeUnitario).toBe('1800.00');
    expect((await http('POST', '/presupuestos/biblioteca/items', { descripcion: 'baranda de acero' })).status).toBe(409);
    expect((await ok('PUT', `/presupuestos/biblioteca/items/${item.id}`, { descripcion: item.descripcion, importeUnitario: '1900' })).importeUnitario).toBe('1900.00');
    // Dos guardados a la vez no lo repiten, y duplicar no agrega nada.
    await Promise.all([1, 2, 3].map(() => ok('POST', '/presupuestos', datos('<p>Baranda de vidrio</p>', '10'))));
    expect(await biblioteca()).toHaveLength(2);
    // Lo que se quitó a mano no vuelve al guardar de nuevo el mismo presupuesto ni al duplicarlo.
    await ok('DELETE', `/presupuestos/biblioteca/items/${item.id}`);
    await ok('PUT', `/presupuestos/${p.id}`, datos('<p>Baranda de acero</p>', '1500.50'));
    expect((await ok('POST', `/presupuestos/${p.id}/duplicar`, {})).total).toBe('4501.50');
    expect(await biblioteca()).toHaveLength(1);
  });

  it('medidas en la cantidad e ítems incluidos: suma solo los que tienen importe', async () => {
    const p = await ok('POST', '/presupuestos', {
      clienteId: ids.diego,
      fecha: HOY,
      moneda: 'ARS',
      formaCotizar: 'POR_ITEM',
      ivaModo: 'SIN_IVA',
      items: [{ descripcion: 'Cubierta de chapa', cantidad: '10 x 12 m', importeUnitario: '45000' }, { descripcion: 'Retiro de escombros' }],
    });
    expect(p.total).toBe('5400000.00');
    expect(p.items[0]).toMatchObject({ cantidad: '10 x 12 m', importe: '5400000.00' });
    expect(p.items[1]).toMatchObject({ importeUnitario: null, importe: null });
    expect((await http('GET', `/presupuestos/${p.id}/pdf`)).status).toBe(200);
  });

  it('la vista previa arma el PDF sin guardar nada', async () => {
    const cuantos = async () => ((await ok('GET', '/presupuestos')) as unknown as Json[]).length;
    const datos = { clienteId: ids.diego, fecha: HOY, moneda: 'ARS', formaCotizar: 'POR_ITEM', ivaModo: 'SIN_IVA', items: [{ descripcion: 'Tranquera de prueba', importeUnitario: '100' }] };
    const antes = await cuantos();
    const pdf = await http('POST', '/presupuestos/vista-previa', datos);
    expect(pdf.status).toBe(200);
    expect(pdf.crudo.subarray(0, 4).toString()).toBe('%PDF');
    expect(await cuantos()).toBe(antes);
    expect(((await ok('GET', '/presupuestos/biblioteca/items')) as unknown as Json[]).some((i) => /tranquera de prueba/i.test(i.descripcion))).toBe(false);
    // Editando uno que ya existe: lleva su número y tampoco lo cambia.
    const p = await ok('POST', '/presupuestos', { ...datos, items: [{ descripcion: 'Escalera', importeUnitario: '50' }] });
    expect((await http('POST', `/presupuestos/vista-previa?presupuestoId=${p.id}`, datos)).status).toBe(200);
    expect((await ok('GET', `/presupuestos/${p.id}`)).total).toBe('50.00');
    expect((await http('POST', '/presupuestos/vista-previa', { ...datos, items: [{ descripcion: 'x' }] })).status).toBe(400);
  });

  it('errores de validación claros y solo se borra un borrador', async () => {
    const r = await http('POST', '/presupuestos', { clienteId: ids.diego, fecha: HOY, moneda: 'ARS', formaCotizar: 'POR_ITEM', ivaModo: 'SIN_IVA', items: [{ descripcion: 'Sin importe' }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/algún ítem/);
    expect((await http('DELETE', `/presupuestos/${ids.diegoP}`)).status).toBe(400);
  });

  it('aceptado con un nombre que el cliente ya usa: la obra lleva el número del presupuesto', async () => {
    const p = await ok('POST', '/presupuestos', {
      clienteId: ids.lar,
      fecha: HOY,
      titulo: 'Galpón sucursal Costa Doll',
      moneda: 'ARS',
      formaCotizar: 'POR_ITEM',
      ivaModo: 'SIN_IVA',
      items: [{ descripcion: 'Revisión de la cubierta', importeUnitario: '50000' }],
    });
    const aceptado = await ok('PATCH', `/presupuestos/${p.id}/estado`, { estado: 'ACEPTADO' });
    const obra = await ok('GET', `/proyectos/${aceptado.proyectoId}`);
    expect(obra).toMatchObject({ nombre: `Galpón sucursal Costa Doll (${p.numero})`, montoAcordado: '50000.00', modoIva: 'ACORDADO_FINAL' });
  });
});
