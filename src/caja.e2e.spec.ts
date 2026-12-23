/**
 * Caja por turno (La Esperanza, e2e): perfiles administrador y empleado, ingresos y egresos con cheques
 * y el resumen. Corre contra una base real (DATABASE_URL ya migrada); sin DATABASE_URL se saltea.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import type { AddressInfo } from 'net';
import { AppModule } from './app.module';
import { hoyYmd, turnoAhora } from './modules/caja/domain/caja';
import { hashPassword } from './modules/auth/password';
import { PrismaService } from './shared/prisma/prisma.service';

const PASSWORD = 'clave-de-prueba-e2e-1';
const hayBase = Boolean(process.env.DATABASE_URL);

type Cuerpo = Record<string, unknown> & { message?: string };

(hayBase ? describe : describe.skip)('Caja por turno (e2e)', () => {
  jest.setTimeout(60_000);
  let app: INestApplication;
  let base: string;
  const tokens: Record<'admin' | 'empleado' | 'otra', string> = { admin: '', empleado: '', otra: '' };
  const tenantIds: string[] = [];
  let proveedorId: string;
  let escuelaId: string;
  const prisma = new PrismaService();
  const hoy = hoyYmd();

  async function http(quien: keyof typeof tokens, metodo: string, ruta: string, body?: unknown) {
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[quien]}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const texto = await res.text();
    return { status: res.status, body: (texto ? JSON.parse(texto) : null) as Cuerpo };
  }

  async function empresa(nombre: string, modulos: string[]) {
    const t = await prisma.tenant.create({ data: { slug: `e2e-caja-${randomUUID().slice(0, 8)}`, nombreFantasia: `E2E ${nombre}`, modulosHabilitados: modulos } });
    tenantIds.push(t.id);
    return t;
  }

  async function login(tenantId: string, email: string, perfil: 'ADMINISTRADOR' | 'EMPLEADO') {
    await prisma.usuario.create({ data: { tenantId, email, perfil, nombre: perfil === 'EMPLEADO' ? 'Mostrador' : 'Oficina', passwordHash: await hashPassword(PASSWORD) } });
    const res = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
    return ((await res.json()) as { accessToken: string }).accessToken;
  }

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;

    const t = await empresa('La Esperanza', ['comprobantes', 'caja', 'cuenta-corriente']);
    tokens.admin = await login(t.id, `oficina@${t.slug}.test`, 'ADMINISTRADOR');
    tokens.empleado = await login(t.id, `mostrador@${t.slug}.test`, 'EMPLEADO');
    proveedorId = (await prisma.proveedor.create({ data: { tenantId: t.id, nombre: 'Molino Harinero' } })).id;
    const otra = await empresa('Sin caja', ['comprobantes']);
    tokens.otra = await login(otra.id, `admin@${otra.slug}.test`, 'ADMINISTRADOR');
  });

  afterAll(async () => {
    await app?.close();
    for (const id of tenantIds) {
      await prisma.movimientoCaja.deleteMany({ where: { tenantId: id } });
      await prisma.cheque.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it('una empresa sin el módulo no tiene caja', async () => {
    expect((await http('otra', 'GET', '/caja/dia')).status).toBe(403);
  });

  it('el empleado ve su perfil y la caja, y nada más', async () => {
    const me = await http('empleado', 'GET', '/auth/me');
    expect(me.status).toBe(200);
    expect((me.body.usuario as Cuerpo).perfil).toBe('EMPLEADO');
    expect((await http('empleado', 'GET', '/caja/dia')).status).toBe(200);
    expect((await http('empleado', 'GET', '/caja/proveedores')).body).toEqual([{ id: proveedorId, nombre: 'Molino Harinero' }]);
    for (const ruta of ['/clientes/padron/20111111112', '/comprobantes', '/configuracion/emisor', '/caja/cheques', `/caja/resumen?desde=${hoy}&hasta=${hoy}`, `/caja/movimientos?desde=${hoy}&hasta=${hoy}`, '/cuenta-corriente/proveedores']) {
      expect([ruta, (await http('empleado', 'GET', ruta)).status]).toEqual([ruta, 403]);
    }
    expect((await http('empleado', 'POST', '/caja/cheques', { tipo: 'TERCERO', banco: 'x', numero: '1', fechaPago: hoy, importe: '1' })).status).toBe(403);
  });

  let ingresoConCheque: string;
  let chequeEnCartera: string;
  let deLaOficina: string;

  it('el empleado carga ingresos y gastos del día, siempre con la fecha de hoy', async () => {
    const mostrador = await http('empleado', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', fecha: '2026-01-01', turno: 'MANANA', categoria: 'MOSTRADOR', medio: 'EFECTIVO', importe: '45000' });
    expect(mostrador.status).toBe(201);
    // El reparto va a un cliente; el mostrador lo da de alta con solo el nombre.
    expect((await http('empleado', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', categoria: 'REPARTO', medio: 'EFECTIVO', importe: '1' })).status).toBe(400);
    const escuela = await http('empleado', 'POST', '/caja/clientes', { nombre: 'Escuela N° 12' });
    expect(escuela.status).toBe(201);
    escuelaId = escuela.body.id as string;
    expect(await prisma.cliente.findUniqueOrThrow({ where: { id: escuelaId } })).toMatchObject({ razonSocial: 'Escuela N° 12', condicionIva: 'CONSUMIDOR_FINAL' });
    expect((await http('empleado', 'GET', '/caja/clientes')).body).toEqual([{ id: escuelaId, nombre: 'Escuela N° 12' }]);
    // El mostrador también gestiona los clientes.
    expect((await http('empleado', 'GET', '/clientes')).body).toEqual([expect.objectContaining({ id: escuelaId, razonSocial: 'Escuela N° 12' })]);
    expect((await http('empleado', 'GET', `/clientes/${escuelaId}`)).status).toBe(200);
    expect((await http('empleado', 'PATCH', `/clientes/${escuelaId}`, { domicilio: 'Av. Siempre Viva 742' })).status).toBe(200);
    const otraEscuela = await http('empleado', 'POST', '/clientes', { razonSocial: 'Escuela N° 40', tipoDocumento: 'CONSUMIDOR_FINAL', numeroDocumento: '0', condicionIva: 'CONSUMIDOR_FINAL' });
    expect(otraEscuela.status).toBe(201);
    await prisma.cliente.delete({ where: { id: otraEscuela.body.id as string } });
    const reparto = await http('empleado', 'POST', '/caja/movimientos', {
      tipo: 'INGRESO',
      turno: 'MANANA',
      categoria: 'REPARTO',
      medio: 'CHEQUE',
      importe: '30000',
      clienteId: escuelaId,
      concepto: 'Pedido de la semana',
      cheque: { banco: 'Banco Entre Ríos', numero: '00012345', librador: 'Cooperadora Escuela 12', cuitLibrador: '30-71234567-1', fechaPago: '2027-01-15' },
    });
    expect(reparto.status).toBe(201);
    ingresoConCheque = reparto.body.id as string;
    const gasto = await http('empleado', 'POST', '/caja/movimientos', { tipo: 'EGRESO', turno: 'TARDE', categoria: 'GASTO', medio: 'EFECTIVO', importe: '2500.50', concepto: 'Lavandina' });
    expect(gasto.status).toBe(201);
    // Pagar con cheque es de la oficina.
    const conCheque = await http('empleado', 'POST', '/caja/movimientos', {
      tipo: 'EGRESO',
      turno: 'TARDE',
      categoria: 'PAGO_PROVEEDOR',
      medio: 'CHEQUE',
      importe: '1000',
      proveedorId,
      concepto: 'Harina',
      cheque: { banco: 'x', numero: '1', fechaPago: hoy },
    });
    expect(conCheque.status).toBe(403);
    // Reglas del renglón.
    expect((await http('empleado', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', turno: 'MANANA', categoria: 'GASTO', medio: 'EFECTIVO', importe: '1' })).status).toBe(400);
    expect((await http('empleado', 'POST', '/caja/movimientos', { tipo: 'EGRESO', turno: 'MANANA', categoria: 'PAGO_PROVEEDOR', medio: 'EFECTIVO', importe: '1' })).status).toBe(400);
    expect((await http('empleado', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', turno: 'MANANA', categoria: 'MOSTRADOR', medio: 'EFECTIVO', importe: '0' })).status).toBe(400);
    // La categoría transferencia ya no existe: es mostrador con medio transferencia.
    expect((await http('empleado', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', categoria: 'TRANSFERENCIA', medio: 'TRANSFERENCIA', importe: '1' })).status).toBe(400);

    const guardado = await prisma.movimientoCaja.findUniqueOrThrow({ where: { id: mostrador.body.id as string } });
    expect(guardado.fecha.toISOString().slice(0, 10)).toBe(hoy);
    const cheque = await prisma.cheque.findFirstOrThrow({ where: { movimientos: { some: { id: ingresoConCheque } } } });
    expect(cheque).toMatchObject({ tipo: 'TERCERO', estado: 'EN_CARTERA', cuitLibrador: '30712345671' });
    chequeEnCartera = cheque.id;
  });

  it('el empleado ve solo lo suyo y no toca lo de la oficina', async () => {
    const oficina = await http('admin', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', turno: 'TARDE', categoria: 'MOSTRADOR', medio: 'TRANSFERENCIA', importe: '12000' });
    expect(oficina.status).toBe(201);
    deLaOficina = oficina.body.id as string;

    const dia = await http('empleado', 'GET', '/caja/dia?fecha=2026-01-01');
    expect(dia.body).toMatchObject({ fecha: hoy, soloLoMio: true });
    const movimientos = dia.body.movimientos as Cuerpo[];
    expect(movimientos).toHaveLength(3);
    expect(movimientos.every((m) => m.puedeEditar === true)).toBe(true);
    // El turno que mandó el empleado se ignora: todo cae en el de la hora actual.
    const turno = turnoAhora();
    expect(dia.body.turnoActual).toBe(turno);
    expect(movimientos.every((m) => m.turno === turno)).toBe(true);
    expect(movimientos.find((m) => m.categoria === 'REPARTO')?.cliente).toEqual({ id: escuelaId, nombre: 'Escuela N° 12' });
    // El mostrador ve solo la lista: los totales son de la oficina.
    expect(dia.body).toMatchObject({ turnos: null, total: null });

    const editar = { tipo: 'INGRESO', concepto: 'Pan', turno: 'MANANA', categoria: 'MOSTRADOR', medio: 'TRANSFERENCIA', importe: '1' };
    expect((await http('empleado', 'PATCH', `/caja/movimientos/${deLaOficina}`, editar)).status).toBe(403);
    expect((await http('empleado', 'DELETE', `/caja/movimientos/${deLaOficina}`)).status).toBe(403);

    const deTodos = await http('admin', 'GET', '/caja/dia');
    expect(deTodos.body.soloLoMio).toBe(false);
    expect(deTodos.body.total).toMatchObject({ ingresos: '87000.00', egresos: '2500.50' });
    expect(deTodos.body.movimientos as Cuerpo[]).toHaveLength(4);
    expect(((deTodos.body.movimientos as Cuerpo[])[0].creadoPor as Cuerpo).nombre).toBe('Mostrador');
  });

  it('la oficina paga con un cheque de la cartera y, si borra el pago, el cheque vuelve', async () => {
    const pago = { tipo: 'EGRESO', turno: 'TARDE', categoria: 'PAGO_PROVEEDOR', medio: 'CHEQUE', importe: '30000', proveedorId, concepto: 'Harina', chequeId: chequeEnCartera };
    expect((await http('admin', 'POST', '/caja/movimientos', { ...pago, importe: '29999' })).status).toBe(400);
    const r = await http('admin', 'POST', '/caja/movimientos', pago);
    expect(r.status).toBe(201);
    expect(await prisma.cheque.findUniqueOrThrow({ where: { id: chequeEnCartera } })).toMatchObject({ estado: 'ENTREGADO', proveedorId });
    // Ya no está en cartera: no se puede volver a usar, ni borrar el ingreso que lo trajo.
    expect((await http('admin', 'POST', '/caja/movimientos', pago)).status).toBe(400);
    expect((await http('admin', 'DELETE', `/caja/movimientos/${ingresoConCheque}`)).status).toBe(400);
    expect((await http('admin', 'PATCH', `/caja/cheques/${chequeEnCartera}`, { estado: 'EN_CARTERA' })).status).toBe(400);

    const cheques = await http('admin', 'GET', '/caja/cheques?estado=ENTREGADO');
    expect((cheques.body as unknown as Cuerpo[]).map((c) => (c.proveedor as Cuerpo).nombre)).toEqual(['Molino Harinero']);

    expect((await http('admin', 'DELETE', `/caja/movimientos/${r.body.id as string}`)).status).toBe(200);
    expect(await prisma.cheque.findUniqueOrThrow({ where: { id: chequeEnCartera } })).toMatchObject({ estado: 'EN_CARTERA', proveedorId: null });
  });

  it('un pago con cheque propio crea el cheque y borrar el pago lo borra', async () => {
    const r = await http('admin', 'POST', '/caja/movimientos', {
      tipo: 'EGRESO',
      turno: 'MANANA',
      categoria: 'PAGO_PROVEEDOR',
      medio: 'CHEQUE',
      importe: '80000',
      proveedorId,
      concepto: 'Harina',
      cheque: { banco: 'Banco Nación', numero: '777', fechaPago: '2027-01-05' },
    });
    expect(r.status).toBe(201);
    const m = await prisma.movimientoCaja.findUniqueOrThrow({ where: { id: r.body.id as string }, include: { cheque: true } });
    expect(m.cheque).toMatchObject({ tipo: 'PROPIO', estado: 'ENTREGADO', proveedorId });
    // Con cheque no se cambia el importe: se borra y se carga de nuevo.
    expect((await http('admin', 'PATCH', `/caja/movimientos/${m.id}`, { tipo: 'EGRESO', turno: 'MANANA', categoria: 'PAGO_PROVEEDOR', medio: 'CHEQUE', importe: '1', proveedorId })).status).toBe(400);
    expect((await http('admin', 'PATCH', `/caja/movimientos/${m.id}`, { tipo: 'EGRESO', turno: 'TARDE', categoria: 'PAGO_PROVEEDOR', medio: 'CHEQUE', importe: '80000', proveedorId, concepto: 'Harina' })).status).toBe(200);

    // Para llevárselo: Excel con cada movimiento y PDF. Es de la oficina.
    const excel = await fetch(`${base}/caja/resumen/excel?desde=${hoy}&hasta=${hoy}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
    expect(excel.status).toBe(200);
    expect(excel.headers.get('content-disposition')).toContain(`caja_${hoy}.xlsx`);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(await excel.arrayBuffer());
    expect(libro.worksheets.map((h) => h.name)).toEqual(['Resumen', 'Día por día', 'Movimientos']);
    const filas = libro.getWorksheet('Movimientos')!.getSheetValues().slice(2) as unknown[][];
    expect(filas.some((f) => f.includes('Escuela N° 12') && f.includes('Reparto'))).toBe(true);
    const pdf = await fetch(`${base}/caja/resumen/pdf?desde=${hoy}&hasta=${hoy}`, { headers: { Authorization: `Bearer ${tokens.admin}` } });
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
    expect((await fetch(`${base}/caja/resumen/pdf?desde=${hoy}&hasta=${hoy}`, { headers: { Authorization: `Bearer ${tokens.empleado}` } })).status).toBe(403);

    const resumen = await http('admin', 'GET', `/caja/resumen?desde=${hoy}&hasta=${hoy}`);
    expect(resumen.status).toBe(200);
    expect(resumen.body).toMatchObject({
      ingresos: '87000.00',
      egresos: '82500.50',
      saldo: '4499.50',
      ingresosPorCategoria: { MOSTRADOR: '57000.00', REPARTO: '30000.00', OTRO: '0.00' },
      ingresosPorMedio: { EFECTIVO: '45000.00', TRANSFERENCIA: '12000.00', CHEQUE: '30000.00' },
      egresosPorCategoria: { GASTO: '2500.50', PAGO_PROVEEDOR: '80000.00' },
      pagosPorProveedor: [{ proveedorId, nombre: 'Molino Harinero', total: '80000.00', cantidad: 1 }],
      repartosPorCliente: [{ clienteId: escuelaId, nombre: 'Escuela N° 12', total: '30000.00', cantidad: 1 }],
    });
    expect((resumen.body.cheques as Cuerpo).enCartera).toEqual({ cantidad: 1, total: '30000.00' });

    // Con pagos en la caja, el proveedor no se borra (se desactiva).
    expect((await http('admin', 'DELETE', `/proveedores/${proveedorId}`)).status).toBe(400);

    expect((await http('admin', 'DELETE', `/caja/movimientos/${m.id}`)).status).toBe(200);
    expect(await prisma.cheque.count({ where: { id: m.chequeId! } })).toBe(0);
  });

  it('el empleado borra lo suyo y el ingreso con cheque se lleva el cheque', async () => {
    expect((await http('empleado', 'DELETE', `/caja/movimientos/${ingresoConCheque}`)).status).toBe(200);
    expect(await prisma.cheque.count({ where: { id: chequeEnCartera } })).toBe(0);
  });

  it('el empleado gestiona proveedores y su pago queda en la cuenta corriente del proveedor', async () => {
    const alta = await http('empleado', 'POST', '/proveedores', { nombre: 'Panificadora Sur' });
    expect(alta.status).toBe(201);
    const nuevo = alta.body.id as string;
    expect((await http('empleado', 'POST', '/proveedores', { nombre: 'Panificadora Sur' })).status).toBeGreaterThanOrEqual(400);
    expect((await http('empleado', 'PATCH', `/proveedores/${nuevo}`, { nombre: 'Panificadora del Sur', telefono: '343 555 0000' })).status).toBe(200);
    expect((await http('empleado', 'GET', '/proveedores')).status).toBe(200);

    const pago = { tipo: 'EGRESO', categoria: 'PAGO_PROVEEDOR', medio: 'EFECTIVO', importe: '5000', proveedorId: nuevo, concepto: 'Levadura' };
    const r = await http('empleado', 'POST', '/caja/movimientos', pago);
    expect(r.status).toBe(201);
    const id = r.body.id as string;
    const enCuenta = () => prisma.movimientoProveedor.findUnique({ where: { movimientoCajaId: id } });
    expect(await enCuenta()).toMatchObject({ tipo: 'PAGO', moneda: 'ARS', concepto: 'Levadura', proveedorId: nuevo });
    expect((await enCuenta())!.importe.toFixed(2)).toBe('5000.00');

    // En la cuenta corriente se ve, pero se cambia solo desde la caja.
    const cuenta = await http('admin', 'GET', `/cuenta-corriente/proveedores/${nuevo}`);
    expect(cuenta.body.saldos).toEqual([{ moneda: 'ARS', saldo: '-5000.00' }]);
    expect((cuenta.body.movimientos as Cuerpo[])[0]).toMatchObject({ tipo: 'PAGO', desdeCaja: true });
    const cc = (await enCuenta())!.id;
    expect((await http('admin', 'PATCH', `/cuenta-corriente/proveedores/movimientos/${cc}`, { tipo: 'PAGO', concepto: 'x', fecha: hoy, moneda: 'ARS', importe: '1' })).status).toBe(400);
    expect((await http('admin', 'DELETE', `/cuenta-corriente/proveedores/movimientos/${cc}`)).status).toBe(400);

    // Si deja de ser un pago a proveedor, sale de la cuenta; si vuelve a serlo, vuelve con el importe nuevo.
    expect((await http('empleado', 'PATCH', `/caja/movimientos/${id}`, { ...pago, categoria: 'GASTO', proveedorId: null })).status).toBe(200);
    expect(await enCuenta()).toBeNull();
    expect((await http('empleado', 'PATCH', `/caja/movimientos/${id}`, { ...pago, importe: '6000' })).status).toBe(200);
    expect((await enCuenta())!.importe.toFixed(2)).toBe('6000.00');

    // Borrar el pago de la caja lo saca de la cuenta.
    expect((await http('empleado', 'DELETE', `/caja/movimientos/${id}`)).status).toBe(200);
    expect(await enCuenta()).toBeNull();
  });

  it('la oficina configura desde qué hora es turno tarde', async () => {
    expect((await http('admin', 'GET', '/caja/configuracion')).body).toEqual({ horaTurnoTarde: '14:00' });
    expect((await http('empleado', 'PUT', '/caja/configuracion', { horaTurnoTarde: '00:00' })).status).toBe(403);
    expect((await http('admin', 'PUT', '/caja/configuracion', { horaTurnoTarde: '25:00' })).status).toBe(400);
    // Con el corte a las 00:00, todo el día es turno tarde.
    expect((await http('admin', 'PUT', '/caja/configuracion', { horaTurnoTarde: '00:00' })).body).toEqual({ horaTurnoTarde: '00:00' });
    expect((await http('empleado', 'GET', '/caja/dia')).body.turnoActual).toBe('TARDE');
    const r = await http('empleado', 'POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', categoria: 'MOSTRADOR', medio: 'EFECTIVO', importe: '10' });
    expect((await prisma.movimientoCaja.findUniqueOrThrow({ where: { id: r.body.id as string } })).turno).toBe('TARDE');
    expect((await http('empleado', 'DELETE', `/caja/movimientos/${r.body.id as string}`)).status).toBe(200);
    expect((await http('admin', 'PUT', '/caja/configuracion', { horaTurnoTarde: '14:00' })).status).toBe(200);
  });
});
