/**
 * Aislamiento entre tenants (ARCHITECTURE.md §9, punto 4): levanta la app completa y, con la
 * sesión (o la API key) de la empresa B, intenta leer, modificar y borrar recursos de la empresa A
 * en cada endpoint con id. Todo tiene que fallar y los datos de A no pueden cambiar.
 * Corre contra una base real (DATABASE_URL ya migrada); sin DATABASE_URL se saltea.
 */
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import type { AddressInfo } from 'net';
import { AppModule } from './app.module';
import { ClaudeClient } from './modules/asistente/claude.client';
import { GeminiClient } from './modules/asistente/gemini.client';
import { ComprobantesService } from './modules/comprobantes';
import { hashPassword } from './modules/auth/password';
import { sha256Hex } from './modules/auth/claves';
import { PadronEmisorService } from './modules/tenants/padron-emisor.service';
import { cifrar, descifrar, firmar } from './shared/crypto/cifrado';
import { EMAIL_PORT, type Email, type EmailPort } from './shared/email/email';
import { PrismaService } from './shared/prisma/prisma.service';
import { cuitDePrueba } from './shared/testing/datos';
import { MODULOS } from './shared/modulos/modulos';
import { esCuitValido } from './shared/util/cuit';
import { hoyYmd } from './modules/caja/domain/caja';

const PASSWORD = 'clave-de-prueba-e2e-1';

/** CUIT aleatorio con dígito verificador correcto (PATCH /configuracion/emisor lo valida). */
function cuitValidoDePrueba(): string {
  // Algunas bases no tienen dígito válido (el verificador daría 10): se prueba con otra.
  for (;;) {
    const base = cuitDePrueba().slice(0, 10);
    for (let d = 0; d <= 9; d++) if (esCuitValido(`${base}${d}`)) return `${base}${d}`;
  }
}

const hayBase = Boolean(process.env.DATABASE_URL);
(hayBase ? describe : describe.skip)('Aislamiento entre tenants (e2e)', () => {
  jest.setTimeout(120_000);
  let app: INestApplication;
  let base: string;
  const prisma = new PrismaService();
  const tenants: string[] = [];
  let tokenB: string;
  let keyB: string;
  const a: Record<string, string> = {};

  async function crearTenant(nombre: string) {
    const t = await prisma.tenant.create({
      data: {
        slug: `e2e-${nombre}-${randomUUID().slice(0, 8)}`,
        nombreFantasia: `E2E ${nombre}`,
        razonSocial: `E2E ${nombre} SA`,
        cuit: cuitDePrueba(),
        condicionIva: 'RESPONSABLE_INSCRIPTO',
        domicilioFiscal: 'Calle 1',
        inicioActividades: new Date('2020-01-01'),
        // Todos los módulos (también la caja, que no viene por defecto): un 403 por módulo no prueba nada.
        modulosHabilitados: [...MODULOS],
      },
    });
    tenants.push(t.id);
    await prisma.usuario.create({ data: { tenantId: t.id, email: `usuario@${t.slug}.test`, passwordHash: await hashPassword(PASSWORD) } });
    return t;
  }

  async function http(metodo: string, ruta: string, opciones: { token?: string; key?: string; body?: unknown } = {}) {
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        ...(opciones.token ? { Authorization: `Bearer ${opciones.token}` } : {}),
        ...(opciones.key ? { 'X-Api-Key': opciones.key } : {}),
        ...(metodo === 'POST' ? { 'Idempotency-Key': `e2e-${randomUUID()}` } : {}),
      },
      body: opciones.body === undefined ? undefined : JSON.stringify(opciones.body),
    });
    const texto = await res.text();
    return { status: res.status, body: texto };
  }

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    // Los CUIT de prueba son inventados: no consultar el padrón real de ARCA al guardarlos.
    jest.spyOn(app.get(PadronEmisorService), 'datosParaAlta').mockResolvedValue(undefined);
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;

    // Empresa A con un recurso de cada tipo.
    const ta = await crearTenant('a');
    const t = ta.id;
    a.cliente = (await prisma.cliente.create({ data: { tenantId: t, razonSocial: 'Cliente A', tipoDocumento: 'CUIT', numeroDocumento: '30668346908', condicionIva: 'RESPONSABLE_INSCRIPTO' } })).id;
    a.puntoVenta = (await prisma.puntoVenta.create({ data: { tenantId: t, numero: 7, ambiente: 'HOMOLOGACION' } })).id;
    a.comprobante = (
      await prisma.comprobante.create({
        data: { tenantId: t, tipo: 'FACTURA_A', ambiente: 'HOMOLOGACION', clienteId: a.cliente, puntoVentaId: a.puntoVenta, fechaEmision: new Date('2026-09-29'), concepto: 'PRODUCTOS', importeTotal: '100' },
      })
    ).id;
    a.importacion = (await prisma.importacion.create({ data: { tenantId: t, origen: 'MANUAL' } })).id;
    a.item = (
      await prisma.itemFacturable.create({
        data: {
          tenantId: t,
          importacionId: a.importacion,
          origen: 'MANUAL',
          referenciaExterna: 'ref-a',
          descripcion: 'Item A',
          cantidad: '1',
          unidad: 'UNIDAD',
          precioUnitario: '100',
          alicuotaIva: '21',
          hashContenido: 'h',
        },
      })
    ).id;
    a.tarifa = (
      await prisma.tarifa.create({
        data: { tenantId: t, clienteId: a.cliente, unidad: 'HORA', precioUnitario: '10', moneda: 'ARS', alicuotaIva: '21', vigenteDesde: new Date('2026-01-01') },
      })
    ).id;
    a.plantilla = (await prisma.plantillaMapeo.create({ data: { tenantId: t, nombre: 'P', formato: 'csv', config: {} } })).id;
    a.integracion = (await prisma.integracion.create({ data: { tenantId: t, nombre: 'I', keyPrefijo: `fct_${randomUUID().slice(0, 8)}`, keyHash: 'x', scopes: [] } })).id;
    a.webhook = (await prisma.webhookSuscripcion.create({ data: { tenantId: t, url: 'https://a.example.com/h', eventos: ['comprobante.emitido'], secretoCifrado: 'v1:x:x:x' } })).id;
    a.entrega = (await prisma.webhookEntrega.create({ data: { tenantId: t, suscripcionId: a.webhook, eventoId: 'evt_a', evento: 'comprobante.emitido', payload: {} } })).id;
    a.recibo = (
      await prisma.recibo.create({
        data: {
          tenantId: t,
          tipo: 'COBRO',
          numero: '0001-00000001',
          fecha: new Date('2026-09-29'),
          total: '100',
          clienteId: a.cliente,
          contraparteNombre: 'Cliente A',
          contraparte: { nombre: 'Cliente A' },
          items: [{ descripcion: 'x', cantidad: '1', importe: '100' }],
          // La misma referencia que usaría la API key de B (origen API): igual no la ve ni la toca.
          referenciaExterna: 'API:cobro-a',
        },
      })
    ).id;
    const movimiento = { tenantId: t, clienteId: a.cliente, origen: 'MANUAL' as const, moneda: 'ARS' as const, importe: '100', fecha: new Date('2026-09-29') };
    a.movimientoDebe = (await prisma.movimientoCuentaCorriente.create({ data: { ...movimiento, tipo: 'DEBE', concepto: 'Saldo inicial' } })).id;
    a.movimientoHaber = (await prisma.movimientoCuentaCorriente.create({ data: { ...movimiento, tipo: 'HABER', concepto: 'Cobro' } })).id;
    a.imputacion = (await prisma.imputacionCuentaCorriente.create({ data: { tenantId: t, haberId: a.movimientoHaber, debeId: a.movimientoDebe, importe: '40' } })).id;
    a.proyecto = (await prisma.proyecto.create({ data: { tenantId: t, clienteId: a.cliente, nombre: 'Obra A', montoAcordado: '1000' } })).id;
    a.hito = (
      await prisma.movimientoCuentaCorriente.create({
        data: { ...movimiento, tipo: 'DEBE', origen: 'ACUERDO', concepto: 'Según avance', importe: '1000', proyectoId: a.proyecto, orden: 1, porCertificacion: true },
      })
    ).id;
    a.presupuesto = (
      await prisma.presupuesto.create({
        data: { tenantId: t, numero: 1, fecha: new Date('2026-09-29'), fechaVencimiento: new Date('2099-01-01'), clienteId: a.cliente, clienteSnapshot: {}, emisorSnapshot: {}, estado: 'ACEPTADO' },
      })
    ).id;
    a.itemBiblioteca = (await prisma.itemBiblioteca.create({ data: { tenantId: t, titulo: 'Columnas', descripcion: '<p>Columnas</p>', importeUnitario: '1000' } })).id;
    a.observacion = (await prisma.observacionCatalogo.create({ data: { tenantId: t, texto: 'Materiales incluidos.' } })).id;
    a.proveedor = (await prisma.proveedor.create({ data: { tenantId: t, nombre: 'Proveedor A' } })).id;
    a.movimientoProveedor = (await prisma.movimientoProveedor.create({ data: { tenantId: t, proveedorId: a.proveedor, tipo: 'COMPRA', concepto: 'Compra', moneda: 'ARS', importe: '10', fecha: new Date('2026-09-29') } })).id;
    a.material = (await prisma.material.create({ data: { tenantId: t, nombre: 'Perfil A', unidad: 'barras', precioVenta: '100' } })).id;
    a.listado = (
      await prisma.listadoMateriales.create({
        data: { tenantId: t, titulo: 'Listado A', fecha: new Date('2026-09-29'), renglones: { create: [{ orden: 1, cantidad: '1', nombre: 'Perfil A', unidad: 'barras', materialId: a.material }] } },
      })
    ).id;
    a.cheque = (
      await prisma.cheque.create({ data: { tenantId: t, tipo: 'TERCERO', estado: 'EN_CARTERA', banco: 'Banco A', numero: '111', fechaPago: new Date('2026-12-31'), importe: '500' } })
    ).id;
    a.movimientoCaja = (
      await prisma.movimientoCaja.create({
        data: { tenantId: t, tipo: 'INGRESO', fecha: new Date(`${hoyYmd()}T00:00:00.000Z`), turno: 'MANANA', categoria: 'REPARTO', medio: 'CHEQUE', importe: '500', chequeId: a.cheque },
      })
    ).id;
    a.certificacion = (await prisma.certificacionHito.create({ data: { tenantId: t, hitoId: a.hito, fecha: new Date('2026-09-29'), descripcion: 'Avance', importe: '100' } })).id;

    // Empresa B: sesión de usuario y API key con todos los permisos.
    const tb = await crearTenant('b');
    const login = await http('POST', '/auth/login', { body: { email: `usuario@${tb.slug}.test`, password: PASSWORD } });
    tokenB = (JSON.parse(login.body) as { accessToken: string }).accessToken;
    keyB = `fct_${randomUUID().replace(/-/g, '').slice(0, 8)}_${randomUUID().replace(/-/g, '')}`;
    await prisma.integracion.create({
      data: {
        tenantId: tb.id,
        nombre: 'B',
        keyPrefijo: keyB.slice(0, 12),
        keyHash: sha256Hex(keyB),
        scopes: ['items:write', 'comprobantes:write', 'comprobantes:read', 'acceso:emitir'],
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    for (const id of tenants) {
      await prisma.movimientoCuentaCorriente.deleteMany({ where: { tenantId: id } });
      await prisma.webhookEntrega.deleteMany({ where: { tenantId: id } });
      await prisma.itemFacturable.deleteMany({ where: { tenantId: id } });
      await prisma.comprobante.deleteMany({ where: { tenantId: id } });
      await prisma.recibo.deleteMany({ where: { tenantId: id } });
      await prisma.importacion.deleteMany({ where: { tenantId: id } });
      await prisma.presupuesto.deleteMany({ where: { tenantId: id } });
      await prisma.listadoMateriales.deleteMany({ where: { tenantId: id } });
      await prisma.material.deleteMany({ where: { tenantId: id } });
      await prisma.movimientoProveedor.deleteMany({ where: { tenantId: id } });
      await prisma.movimientoCaja.deleteMany({ where: { tenantId: id } });
      await prisma.cheque.deleteMany({ where: { tenantId: id } });
      await prisma.proyecto.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.delete({ where: { id } });
    }
    await prisma.$disconnect();
  });

  // [método, ruta, body] con la sesión de B sobre recursos de A.
  const conSesion = (): Array<[string, string, unknown?]> => [
    ['GET', `/clientes/${a.cliente}`],
    ['PATCH', `/clientes/${a.cliente}`, { razonSocial: 'Hackeado' }],
    ['GET', `/comprobantes/${a.comprobante}`],
    ['PATCH', `/comprobantes/${a.comprobante}`, { version: 0, observaciones: 'x' }],
    ['DELETE', `/comprobantes/${a.comprobante}`],
    ['POST', `/comprobantes/${a.comprobante}/emitir`, { version: 0 }],
    ['POST', `/comprobantes/${a.comprobante}/verificar`],
    ['POST', `/comprobantes/${a.comprobante}/notas`, { clase: 'NOTA_CREDITO', motivo: 'x' }],
    ['GET', `/comprobantes/${a.comprobante}/pdf`],
    ['POST', '/comprobantes/generar', { itemIds: [a.item] }],
    ['POST', '/comprobantes', { clienteId: a.cliente, puntoVentaId: a.puntoVenta, fechaEmision: '2026-09-29', concepto: 'PRODUCTOS', lineas: [{ descripcion: 'x', cantidad: '1', unidad: 'UNIDAD', precioUnitario: '1', alicuotaIva: '21' }] }],
    ['PATCH', `/configuracion/puntos-venta/${a.puntoVenta}`, { activo: false }],
    ['GET', `/importaciones/${a.importacion}`],
    ['POST', `/importaciones/${a.importacion}/confirmar`],
    ['POST', `/importaciones/${a.importacion}/descartar`],
    ['PATCH', `/importaciones/items/${a.item}`, { descripcion: 'Hackeado' }],
    ['POST', `/importaciones/items/${a.item}/descartar`],
    ['POST', `/importaciones/items/${a.item}/restaurar`],
    ['PATCH', `/configuracion/tarifas/${a.tarifa}`, { precioUnitario: '1' }],
    ['DELETE', `/configuracion/tarifas/${a.tarifa}`],
    ['POST', '/configuracion/tarifas', { clienteId: a.cliente, unidad: 'HORA', precioUnitario: '1', moneda: 'ARS', alicuotaIva: '21', vigenteDesde: '2026-01-01' }],
    ['PATCH', `/configuracion/plantillas-mapeo/${a.plantilla}`, { nombre: 'Hackeada' }],
    ['DELETE', `/integraciones/${a.integracion}`],
    ['PATCH', `/configuracion/webhooks/${a.webhook}`, { activa: false }],
    ['DELETE', `/configuracion/webhooks/${a.webhook}`],
    ['POST', `/configuracion/webhooks/${a.webhook}/rotar-secreto`],
    ['POST', `/configuracion/webhooks/${a.webhook}/probar`],
    ['POST', `/configuracion/webhooks/entregas/${a.entrega}/reenviar`],
    ['GET', `/recibos/${a.recibo}`],
    ['GET', `/recibos/${a.recibo}/pdf`],
    // La verificación pública exige la firma del QR: con otra, nada.
    ['GET', `/recibos/verificar/${a.recibo}?c=AAAAAAAAAAAAAAAAAAAAAA`],
    // Un recibo de B no puede apuntar a un cliente de A (FK compuesta).
    ['POST', '/recibos', { tipo: 'COBRO', fecha: '2026-09-29', moneda: 'ARS', clienteId: a.cliente, contraparte: { nombre: 'x' }, items: [{ descripcion: 'x', importe: '1' }], total: '1' }],
    ['GET', `/cuenta-corriente/cuentas/${a.cliente}`],
    ['POST', '/cuenta-corriente/movimientos', { clienteId: a.cliente, tipo: 'DEBE', concepto: 'x', fecha: '2026-09-29', moneda: 'ARS', importe: '1' }],
    ['PATCH', `/cuenta-corriente/movimientos/${a.movimientoDebe}`, { concepto: 'Hackeado' }],
    ['DELETE', `/cuenta-corriente/movimientos/${a.movimientoDebe}`],
    ['POST', '/cuenta-corriente/imputaciones', { haberId: a.movimientoHaber, debeId: a.movimientoDebe }],
    ['DELETE', `/cuenta-corriente/imputaciones/${a.imputacion}`],
    ['POST', `/recibos/${a.recibo}/anular`, { motivo: 'x' }],
    ['GET', `/proyectos/${a.proyecto}`],
    ['PATCH', `/proyectos/${a.proyecto}`, { nombre: 'Hackeada' }],
    ['DELETE', `/proyectos/${a.proyecto}`],
    ['PUT', `/proyectos/${a.proyecto}/plan`, { montoAcordado: null, hitos: [] }],
    ['POST', `/proyectos/${a.proyecto}/hitos/${a.hito}/certificaciones`, { fecha: '2026-09-29', descripcion: 'x', importe: '1' }],
    ['DELETE', `/proyectos/${a.proyecto}/certificaciones/${a.certificacion}`],
    ['POST', `/proyectos/${a.proyecto}/adicionales`, { fecha: '2026-09-29', concepto: 'x', importe: '1' }],
    ['POST', `/proyectos/${a.proyecto}/entregas`, { fecha: '2026-09-29', moneda: 'ARS', importe: '1', conRecibo: false }],
    ['GET', `/proyectos/cotizacion-dolar?proyectoId=${a.proyecto}`],
    ['GET', `/presupuestos/${a.presupuesto}`],
    ['PUT', `/presupuestos/${a.presupuesto}`, { clienteId: a.cliente, fecha: '2026-09-29', moneda: 'ARS', formaCotizar: 'GLOBAL', importeGlobal: '1', ivaModo: 'SIN_IVA', items: [{ descripcion: 'x' }] }],
    ['DELETE', `/presupuestos/${a.presupuesto}`],
    ['PATCH', `/presupuestos/${a.presupuesto}/estado`, { estado: 'RECHAZADO' }],
    ['POST', `/presupuestos/${a.presupuesto}/duplicar`, {}],
    ['POST', `/presupuestos/${a.presupuesto}/proyecto`, {}],
    ['GET', `/presupuestos/${a.presupuesto}/pdf`],
    ['GET', `/presupuestos/${a.presupuesto}/materiales`],
    ['POST', `/presupuestos/${a.presupuesto}/enviar-email`, { para: ['intruso@ejemplo.com'] }],
    ['PUT', `/presupuestos/biblioteca/items/${a.itemBiblioteca}`, { descripcion: 'Hackeado' }],
    ['DELETE', `/presupuestos/biblioteca/items/${a.itemBiblioteca}`],
    ['PUT', `/presupuestos/biblioteca/observaciones/${a.observacion}`, { texto: 'Hackeado' }],
    ['DELETE', `/presupuestos/biblioteca/observaciones/${a.observacion}`],
    ['POST', '/presupuestos', { clienteId: a.cliente, fecha: '2026-09-29', moneda: 'ARS', formaCotizar: 'GLOBAL', importeGlobal: '1', ivaModo: 'SIN_IVA', items: [{ descripcion: 'x' }] }],
    ['POST', '/presupuestos/vista-previa', { clienteId: a.cliente, fecha: '2026-09-29', moneda: 'ARS', formaCotizar: 'GLOBAL', importeGlobal: '1', ivaModo: 'SIN_IVA', items: [{ descripcion: 'x' }] }],
    ['POST', `/presupuestos/vista-previa?presupuestoId=${a.presupuesto}`, { clienteId: a.cliente, fecha: '2026-09-29', moneda: 'ARS', formaCotizar: 'GLOBAL', importeGlobal: '1', ivaModo: 'SIN_IVA', items: [{ descripcion: 'x' }] }],
    ['PATCH', `/proveedores/${a.proveedor}`, { nombre: 'Hackeado' }],
    ['DELETE', `/proveedores/${a.proveedor}`],
    ['GET', `/cuenta-corriente/proveedores/${a.proveedor}`],
    ['POST', `/cuenta-corriente/proveedores/${a.proveedor}/movimientos`, { tipo: 'PAGO', concepto: 'x', fecha: '2026-09-29', moneda: 'ARS', importe: '1' }],
    ['PATCH', `/cuenta-corriente/proveedores/movimientos/${a.movimientoProveedor}`, { tipo: 'PAGO', concepto: 'x', fecha: '2026-09-29', moneda: 'ARS', importe: '1' }],
    ['DELETE', `/cuenta-corriente/proveedores/movimientos/${a.movimientoProveedor}`],
    ['PATCH', `/materiales/${a.material}`, { nombre: 'Hackeado', unidad: 'x' }],
    ['DELETE', `/materiales/${a.material}`],
    ['GET', `/materiales/${a.material}/foto`],
    ['PUT', `/materiales/${a.material}/foto`],
    ['DELETE', `/materiales/${a.material}/foto`],
    ['GET', `/listados-materiales/${a.listado}`],
    ['PUT', `/listados-materiales/${a.listado}`, { titulo: 'x', fecha: '2026-09-29', precios: 'NINGUNO', renglones: [] }],
    ['DELETE', `/listados-materiales/${a.listado}`],
    ['POST', `/listados-materiales/${a.listado}/actualizar-precios`],
    ['POST', `/listados-materiales/${a.listado}/duplicar`],
    ['GET', `/listados-materiales/${a.listado}/pdf`],
    // Un listado de B no puede usar materiales, proveedores ni obras de A.
    ['POST', '/listados-materiales', { titulo: 'x', fecha: '2026-09-29', precios: 'VENTA', renglones: [{ cantidad: '1', materialId: a.material }] }],
    ['POST', '/listados-materiales', { titulo: 'x', fecha: '2026-09-29', precios: 'NINGUNO', proveedorId: a.proveedor, renglones: [] }],
    ['POST', '/listados-materiales', { titulo: 'x', fecha: '2026-09-29', precios: 'NINGUNO', proyectoId: a.proyecto, renglones: [] }],
    ['POST', '/materiales', { nombre: 'x', unidad: 'x', proveedorId: a.proveedor }],
    // Caja: ni movimientos ni cheques de A; un movimiento o cheque de B no puede usar proveedores ni cheques de A.
    ['PATCH', `/caja/movimientos/${a.movimientoCaja}`, { tipo: 'INGRESO', concepto: 'Pan', turno: 'TARDE', categoria: 'REPARTO', medio: 'CHEQUE', importe: '500', clienteId: a.cliente }],
    // Un reparto de B no puede ir a un cliente de A.
    ['POST', '/caja/movimientos', { tipo: 'INGRESO', concepto: 'Pan', turno: 'MANANA', categoria: 'REPARTO', medio: 'EFECTIVO', importe: '1', clienteId: a.cliente }],
    ['DELETE', `/caja/movimientos/${a.movimientoCaja}`],
    ['PATCH', `/caja/cheques/${a.cheque}`, { estado: 'DEPOSITADO' }],
    ['DELETE', `/caja/cheques/${a.cheque}`],
    ['POST', '/caja/movimientos', { tipo: 'EGRESO', turno: 'MANANA', categoria: 'PAGO_PROVEEDOR', medio: 'EFECTIVO', importe: '1', concepto: 'x', proveedorId: a.proveedor }],
    ['POST', '/caja/movimientos', { tipo: 'EGRESO', turno: 'MANANA', categoria: 'GASTO', medio: 'CHEQUE', importe: '500', concepto: 'x', chequeId: a.cheque }],
    ['POST', '/caja/cheques', { tipo: 'PROPIO', banco: 'x', numero: '1', fechaPago: '2026-12-31', importe: '1', proveedorId: a.proveedor }],
    // El panel de administración no acepta la sesión de una empresa.
    ['GET', '/admin/empresas'],
    ['GET', '/admin/consultas-asistente'],
    ['GET', '/admin/consumo-asistente'],
    ['GET', `/admin/empresas/${tenants[0]}`],
    ['PATCH', `/admin/empresas/${tenants[0]}`, { activo: false }],
    ['POST', `/admin/empresas/${tenants[0]}/usuarios`, { email: 'intruso@e2e.test' }],
    ['POST', '/admin/empresas', { nombreFantasia: 'x', modulos: [], email: 'x@e2e.test' }],
    // Un proyecto de B no puede ser de un cliente de A; ni un comprobante o movimiento de B, de un proyecto de A.
    ['POST', '/proyectos', { clienteId: a.cliente, nombre: 'x' }],
    ['POST', '/cuenta-corriente/movimientos', { clienteId: a.cliente, proyectoId: a.proyecto, tipo: 'HABER', concepto: 'x', fecha: '2026-09-29', moneda: 'ARS', importe: '1' }],
  ];

  it('con la sesión de otra empresa, ningún endpoint con id toca recursos ajenos', async () => {
    const pasaron: string[] = [];
    for (const [metodo, ruta, body] of conSesion()) {
      const r = await http(metodo, ruta, { token: tokenB, body });
      if (r.status < 400) pasaron.push(`${metodo} ${ruta} → ${r.status}`);
    }
    expect(pasaron).toEqual([]);
    // Subir los precios desde B solo toca los ítems de B.
    expect((await http('POST', '/presupuestos/biblioteca/items/aumentar', { token: tokenB, body: { porcentaje: '10' } })).status).toBe(200);
    expect((await prisma.itemBiblioteca.findUniqueOrThrow({ where: { id: a.itemBiblioteca } })).importeUnitario?.toString()).toBe('1000');
  });

  it('con la API key de otra empresa, tampoco', async () => {
    const intentos: Array<[string, string, unknown?]> = [
      ['GET', `/v1/comprobantes/${a.comprobante}`],
      ['POST', `/v1/comprobantes/${a.comprobante}/emitir`, {}],
      ['GET', `/v1/comprobantes/${a.comprobante}/pdf`],
      ['GET', `/v1/importaciones/${a.importacion}`],
      ['POST', `/v1/importaciones/${a.importacion}/confirmar`],
      ['POST', '/v1/comprobantes/borradores', { itemIds: [a.item] }],
      ['POST', '/v1/comprobantes/borradores', { referencias: ['ref-a'] }],
      ['PATCH', `/v1/comprobantes/${a.comprobante}`, { version: 0, observaciones: 'x' }],
      ['DELETE', `/v1/comprobantes/${a.comprobante}`],
      ['POST', `/v1/comprobantes/${a.comprobante}/notas`, { clase: 'NOTA_CREDITO', motivo: 'x' }],
      ['POST', `/v1/comprobantes/${a.comprobante}/verificar`],
      ['POST', '/v1/comprobantes', { clienteId: a.cliente, puntoVentaId: a.puntoVenta, fechaEmision: '2026-09-29', concepto: 'PRODUCTOS', lineas: [{ descripcion: 'x', cantidad: '1', unidad: 'UNIDAD', precioUnitario: '1', alicuotaIva: '21' }] }],
      ['GET', `/v1/clientes/${a.cliente}`],
      ['POST', `/v1/clientes/${a.cliente}/referencias`, { referenciaExterna: 'robada' }],
      ['PATCH', `/v1/clientes/${a.cliente}`, { razonSocial: 'Hackeado' }],
      ['POST', '/v1/recibos/cobros', { referenciaExterna: 'cobro-b', fecha: '2026-09-29', moneda: 'ARS', total: '1', comprobantes: [{ comprobanteId: a.comprobante, importe: '1' }] }],
      ['POST', '/v1/recibos/cobros/anular', { referenciaExterna: 'cobro-a', motivo: 'x' }],
    ];
    const pasaron: string[] = [];
    for (const [metodo, ruta, body] of intentos) {
      const r = await http(metodo, ruta, { key: keyB, body });
      if (r.status < 400) pasaron.push(`${metodo} ${ruta} → ${r.status}`);
    }
    expect(pasaron).toEqual([]);
  });

  it('el QR de un recibo se verifica sin sesión, solo con su firma, y muestra lo mínimo', async () => {
    const ok = await http('GET', `/recibos/verificar/${a.recibo}?c=${firmar('recibo.verificar', a.recibo)}`);
    expect(ok.status).toBe(200);
    const datos = JSON.parse(ok.body) as Record<string, unknown>;
    expect(datos).toMatchObject({ valido: true, emisor: 'E2E a SA', tipo: 'COBRO', numero: '0001-00000001', total: '100.00', contraparte: 'Cliente A' });
    expect(Object.keys(datos).sort()).toEqual(['contraparte', 'creadoEn', 'emisor', 'fecha', 'moneda', 'numero', 'tipo', 'total', 'valido']);
    // La firma de un recibo no sirve para otro id.
    expect((await http('GET', `/recibos/verificar/${a.comprobante}?c=${firmar('recibo.verificar', a.recibo)}`)).status).toBe(404);
  });

  it('la clave de AfipSDK de A no se ve ni se pisa desde B, y nunca vuelve completa', async () => {
    const claveA = `clave-afip-sdk-de-a-${randomUUID()}`;
    await prisma.tenant.update({ where: { id: tenants[0] }, data: { afipSdkClaveCifrada: cifrar(claveA), afipSdkClaveFinal: claveA.slice(-4) } });

    const verB = await http('GET', '/configuracion/afip-sdk', { token: tokenB });
    expect(verB.status).toBe(200);
    expect(JSON.parse(verB.body)).toMatchObject({ cargada: false, final: null });

    const claveB = `clave-afip-sdk-de-b-${randomUUID()}`;
    const guardada = await http('PUT', '/configuracion/afip-sdk', { token: tokenB, body: { clave: claveB } });
    expect(guardada.status).toBe(200);
    expect(guardada.body).not.toContain(claveB);
    expect(JSON.parse(guardada.body)).toMatchObject({ cargada: true, final: claveB.slice(-4) });
    for (const ruta of ['/configuracion/afip-sdk', '/configuracion/arca', '/configuracion/emisor', '/configuracion/produccion']) {
      const r = await http('GET', ruta, { token: tokenB });
      expect(r.body).not.toContain(claveB);
      expect(r.body).not.toContain(claveA);
    }
    expect((await http('DELETE', '/configuracion/afip-sdk', { token: tokenB })).status).toBe(200);

    const enA = await prisma.tenant.findUniqueOrThrow({ where: { id: tenants[0] } });
    expect(descifrar(enA.afipSdkClaveCifrada as string)).toBe(claveA);
  });

  it('los listados de B no muestran nada de A', async () => {
    const rutas = ['/clientes', '/comprobantes', '/comprobantes?incluirRecibos=true', '/comprobantes?fiscales=true', '/recibos/siguiente-numero?tipo=COBRO', '/importaciones', '/importaciones/items', '/configuracion/tarifas', '/configuracion/plantillas-mapeo', '/integraciones', '/configuracion/webhooks', '/configuracion/puntos-venta', '/cuenta-corriente/cuentas', '/cuenta-corriente/resumen', '/cuenta-corriente/cotizacion-dolar', '/cuenta-corriente/proveedores', '/proyectos', '/avisos/vista-previa', '/avisos/historial', '/presupuestos', '/presupuestos/biblioteca/items', '/presupuestos/biblioteca/observaciones', '/proveedores', '/materiales', '/listados-materiales', '/caja/dia', '/caja/proveedores', '/caja/clientes', '/caja/configuracion', '/caja/cheques', `/caja/movimientos?desde=2026-01-01&hasta=${hoyYmd()}`, `/caja/resumen?desde=2026-01-01&hasta=${hoyYmd()}`];
    const idsA = Object.values(a);
    const filtrados: string[] = [];
    for (const ruta of rutas) {
      const r = await http('GET', ruta, { token: tokenB });
      expect(r.status).toBe(200);
      if (idsA.some((id) => r.body.includes(id))) filtrados.push(ruta);
    }
    for (const ruta of ['/v1/items?referencia=ref-a', '/v1/clientes', '/v1/comprobantes', '/v1/configuracion', '/v1/recibos/cobros?referencia=cobro-a']) {
      const v1 = await http('GET', ruta, { key: keyB });
      expect(v1.status).toBe(200);
      if (idsA.some((id) => v1.body.includes(id))) filtrados.push(ruta);
    }
    expect(filtrados).toEqual([]);
  });

  it('el Excel para el contador de B no trae comprobantes de A', async () => {
    const { tenantId } = await prisma.comprobante.findUniqueOrThrow({ where: { id: a.comprobante }, select: { tenantId: true } });
    const pv = await prisma.puntoVenta.create({ data: { tenantId, numero: 8, ambiente: 'PRODUCCION' } });
    await prisma.comprobante.create({
      data: {
        tenantId,
        tipo: 'FACTURA_A',
        estado: 'EMITIDO',
        ambiente: 'PRODUCCION',
        clienteId: a.cliente,
        puntoVentaId: pv.id,
        numero: 1,
        cae: '70000000000001',
        fechaEmision: new Date('2026-09-29'),
        concepto: 'PRODUCTOS',
        importeTotal: '100',
        emisorSnapshot: { razonSocial: 'E2E a SA', cuitArca: '20111111112' },
        receptorSnapshot: { razonSocial: 'Receptor exportado de A' },
      },
    });
    // A sí lo ve: el filtro trae el comprobante autorizado.
    expect((await app.get(ComprobantesService).paraExportar(tenantId, {})).map((c) => (c.receptorSnapshot as { razonSocial: string }).razonSocial)).toEqual(['Receptor exportado de A']);

    const res = await fetch(`${base}/comprobantes/exportar`, { headers: { Authorization: `Bearer ${tokenB}` } });
    expect(res.status).toBe(200);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(await res.arrayBuffer());
    const valores = libro.getWorksheet('Comprobantes')!.getSheetValues().flat().map(String);
    expect(valores.some((v) => v.includes('exportado de A') || v.includes('70000000000001'))).toBe(false);
  });

  it('el resumen de caja de B, en Excel o PDF, no trae movimientos de A', async () => {
    const rango = `desde=${hoyYmd()}&hasta=${hoyYmd()}`;
    const res = await fetch(`${base}/caja/resumen/excel?${rango}`, { headers: { Authorization: `Bearer ${tokenB}` } });
    expect(res.status).toBe(200);
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(await res.arrayBuffer());
    // A tiene un reparto de hoy; B no cargó nada: solo la fila de títulos.
    expect(libro.getWorksheet('Movimientos')!.actualRowCount).toBe(1);
    expect(libro.getWorksheet('Día por día')!.actualRowCount).toBe(1);
    expect((await fetch(`${base}/caja/resumen/pdf?${rango}`, { headers: { Authorization: `Bearer ${tokenB}` } })).status).toBe(200);
  });

  it('el asistente solo contesta con datos de la propia empresa y no manda nombres a la IA', async () => {
    const gemini = app.get(GeminiClient);
    jest.spyOn(gemini, 'disponible').mockReturnValue(true);
    // Sin Claude: así contesta siempre el Gemini simulado (y no se gasta nada en los tests).
    jest.spyOn(app.get(ClaudeClient), 'disponible').mockReturnValue(false);
    const consultar = jest.spyOn(gemini, 'consultar');
    const llamadas: Array<[string, Record<string, unknown>]> = [
      ['deudas_de_clientes', { cliente: 'Cliente A' }],
      ['deudas_de_clientes', {}],
      ['deudas_de_clientes', { solo_vencido: true }],
      ['deudas_a_proveedores', { proveedor: 'Proveedor A' }],
      ['deudas_a_proveedores', {}],
      ['buscar_obras', {}],
      ['registrar_entrega', { cliente: 'Cliente A', importe: 100 }],
      ['buscar_presupuestos', {}],
      ['buscar_materiales', { material: 'Perfil A' }],
      ['buscar_cliente', { cliente: 'Cliente A' }],
      ['resumen_de_caja', { periodo: 'hoy' }],
      ['abrir_pantalla', { pantalla: 'clientes' }],
    ];
    const idsA = Object.values(a);
    for (const [nombre, argumentos] of llamadas) {
      consultar.mockResolvedValueOnce({ texto: '', llamada: { nombre, argumentos }, modelo: 'gemini-prueba' });
      const r = await http('POST', '/asistente/preguntar', { token: tokenB, body: { pregunta: 'hola' } });
      // Pasadas las 10 por minuto corta el límite de pedidos.
      if (r.status === 429) continue;
      expect([nombre, r.status]).toEqual([nombre, 200]);
      expect([nombre, idsA.some((id) => r.body.includes(id))]).toEqual([nombre, false]);
    }
    expect((await http('POST', '/asistente/preguntar', { key: keyB, body: { pregunta: 'hola' } })).status).toBe(401);
    expect(JSON.parse((await http('GET', '/asistente', { token: tokenB })).body)).toMatchObject({ disponible: true, restantes: expect.any(Number) });
    jest.restoreAllMocks();
  });

  it('una empresa recién registrada por /auth/registro no ve ni toca nada de A', async () => {
    const email = `registro-${randomUUID().slice(0, 8)}@e2e.test`;
    const reg = await http('POST', '/auth/registro', { body: { nombreEmpresa: 'E2E Registro', email, password: PASSWORD } });
    expect(reg.status).toBe(201);
    const sesion = JSON.parse(reg.body) as { accessToken: string; tenant: { id: string } };
    tenants.push(sesion.tenant.id);
    const token = sesion.accessToken;

    // Mismo email otra vez: no crea una segunda empresa.
    expect((await http('POST', '/auth/registro', { body: { nombreEmpresa: 'Otra', email, password: PASSWORD } })).status).toBe(409);
    // Puede volver a entrar con su contraseña.
    expect((await http('POST', '/auth/login', { body: { email, password: PASSWORD } })).status).toBe(200);

    const me = JSON.parse((await http('GET', '/auth/me', { token })).body) as { tenant: { datosFiscalesCompletos: boolean } };
    expect(me.tenant.datosFiscalesCompletos).toBe(false);

    const pasaron: string[] = [];
    for (const [metodo, ruta, body] of conSesion()) {
      const r = await http(metodo, ruta, { token, body });
      if (r.status < 400) pasaron.push(`${metodo} ${ruta} → ${r.status}`);
    }
    expect(pasaron).toEqual([]);

    const idsA = Object.values(a);
    for (const ruta of ['/clientes', '/comprobantes', '/importaciones', '/configuracion/puntos-venta', '/configuracion/emisor']) {
      const r = await http('GET', ruta, { token });
      expect(r.status).toBe(200);
      expect(idsA.some((id) => r.body.includes(id))).toBe(false);
    }

    // Completa los datos fiscales en Configuración (paso posterior al registro).
    const emisor = await http('PATCH', '/configuracion/emisor', {
      token,
      body: { razonSocial: 'E2E Registro SA', cuit: cuitValidoDePrueba(), condicionIva: 'MONOTRIBUTO', domicilioFiscal: 'Calle 2' },
    });
    expect(emisor.status).toBe(200);
    expect(JSON.parse(emisor.body)).toMatchObject({ datosFiscalesCompletos: true });
  });

  it('los datos de A quedaron intactos', async () => {
    const [cliente, comprobante, item, tarifa, integracion, webhook, pv, imp] = await Promise.all([
      prisma.cliente.findUniqueOrThrow({ where: { id: a.cliente } }),
      prisma.comprobante.findUniqueOrThrow({ where: { id: a.comprobante } }),
      prisma.itemFacturable.findUniqueOrThrow({ where: { id: a.item } }),
      prisma.tarifa.findUniqueOrThrow({ where: { id: a.tarifa } }),
      prisma.integracion.findUniqueOrThrow({ where: { id: a.integracion } }),
      prisma.webhookSuscripcion.findUniqueOrThrow({ where: { id: a.webhook } }),
      prisma.puntoVenta.findUniqueOrThrow({ where: { id: a.puntoVenta } }),
      prisma.importacion.findUniqueOrThrow({ where: { id: a.importacion } }),
    ]);
    expect(cliente.razonSocial).toBe('Cliente A');
    expect(comprobante).toMatchObject({ estado: 'BORRADOR', version: 0, observaciones: null });
    expect(item).toMatchObject({ descripcion: 'Item A', estado: 'VALIDO' });
    expect(tarifa.precioUnitario.toString()).toBe('10');
    expect(integracion.revocadaEn).toBeNull();
    expect(webhook).toMatchObject({ activa: true, secretoCifrado: 'v1:x:x:x' });
    expect(pv.activo).toBe(true);
    expect(imp.estado).toBe('EN_STAGING');
    const [debe, imputacion] = await Promise.all([
      prisma.movimientoCuentaCorriente.findUniqueOrThrow({ where: { id: a.movimientoDebe } }),
      prisma.imputacionCuentaCorriente.findUniqueOrThrow({ where: { id: a.imputacion } }),
    ]);
    expect(debe.concepto).toBe('Saldo inicial');
    expect(imputacion.importe.toString()).toBe('40');
    const [proyecto, certificacion] = await Promise.all([
      prisma.proyecto.findUniqueOrThrow({ where: { id: a.proyecto } }),
      prisma.certificacionHito.findUniqueOrThrow({ where: { id: a.certificacion } }),
    ]);
    expect(proyecto).toMatchObject({ nombre: 'Obra A', estado: 'EN_CURSO' });
    expect(await prisma.presupuesto.findUniqueOrThrow({ where: { id: a.presupuesto } })).toMatchObject({ estado: 'ACEPTADO', proyectoId: null });
    expect((await prisma.itemBiblioteca.findUniqueOrThrow({ where: { id: a.itemBiblioteca } })).titulo).toBe('Columnas');
    expect((await prisma.listadoMateriales.findUniqueOrThrow({ where: { id: a.listado } })).titulo).toBe('Listado A');
    expect((await prisma.material.findUniqueOrThrow({ where: { id: a.material } })).nombre).toBe('Perfil A');
    expect((await prisma.proveedor.findUniqueOrThrow({ where: { id: a.proveedor } })).nombre).toBe('Proveedor A');
    expect(await prisma.cheque.findUniqueOrThrow({ where: { id: a.cheque } })).toMatchObject({ estado: 'EN_CARTERA', proveedorId: null });
    expect(await prisma.movimientoCaja.findUniqueOrThrow({ where: { id: a.movimientoCaja } })).toMatchObject({ turno: 'MANANA', chequeId: a.cheque });
    expect((await prisma.observacionCatalogo.findUniqueOrThrow({ where: { id: a.observacion } })).texto).toBe('Materiales incluidos.');
    expect(certificacion.importe.toString()).toBe('100');
    expect((await prisma.recibo.findUniqueOrThrow({ where: { id: a.recibo } })).anuladoEn).toBeNull();
    expect(await prisma.movimientoCuentaCorriente.count({ where: { tenantId: { in: tenants.slice(1) } } })).toBe(0);
    expect(await prisma.comprobante.count({ where: { tenantId: { in: tenants.slice(1) } } })).toBe(0);
  });

  // Va último: cambiar la contraseña invalida tokenB.
  it('perfil y contraseña solo tocan al usuario de la sesión', async () => {
    const usuarioA = await prisma.usuario.findFirstOrThrow({ where: { tenantId: tenants[0] } });

    // La API key no sirve para estas rutas.
    expect((await http('PATCH', '/auth/me', { key: keyB, body: { nombre: 'X' } })).status).toBe(401);

    const perfil = await http('PATCH', '/auth/me', { token: tokenB, body: { nombre: 'Usuario B' } });
    expect(perfil.status).toBe(200);
    expect(JSON.parse(perfil.body)).toMatchObject({ usuario: { nombre: 'Usuario B', tienePassword: true } });

    const cambio = await http('POST', '/auth/password', { token: tokenB, body: { passwordActual: PASSWORD, passwordNueva: 'otra-clave-e2e-123' } });
    expect(cambio.status).toBe(200);
    // La sesión vieja quedó revocada; la nueva funciona.
    expect((await http('GET', '/auth/me', { token: tokenB })).status).toBe(401);
    const nuevo = (JSON.parse(cambio.body) as { accessToken: string }).accessToken;
    expect((await http('GET', '/auth/me', { token: nuevo })).status).toBe(200);

    const usuarioADespues = await prisma.usuario.findUniqueOrThrow({ where: { id: usuarioA.id } });
    expect(usuarioADespues).toMatchObject({ nombre: usuarioA.nombre, passwordHash: usuarioA.passwordHash, tokenVersion: usuarioA.tokenVersion });
  });

  // Después del cambio de contraseña: también cierra las sesiones de B.
  it('el enlace de "olvidé mi contraseña" de B solo cambia la de B', async () => {
    const usuarioA = await prisma.usuario.findFirstOrThrow({ where: { tenantId: tenants[0] } });
    const usuarioB = await prisma.usuario.findFirstOrThrow({ where: { tenantId: tenants[1] } });
    // Sin mandar nada de verdad: se guarda lo que se iba a mandar.
    const enviados: Email[] = [];
    const envio = jest.spyOn(app.get<EmailPort>(EMAIL_PORT), 'enviar').mockImplementation(async (e) => void enviados.push(e));

    expect((await http('POST', '/auth/olvide-password', { body: { email: 'nadie@e2e.test' } })).status).toBe(200);
    expect((await http('POST', '/auth/olvide-password', { body: { email: usuarioB.email } })).status).toBe(200);
    for (let i = 0; i < 50 && !enviados.length; i++) await new Promise((r) => setTimeout(r, 50));
    expect(enviados).toHaveLength(1);
    const token = decodeURIComponent(/token=([^\s]+)/.exec(enviados[0].texto)![1]);

    // No sirve en el panel de Faktia, ni con una contraseña corta.
    expect((await http('POST', '/admin/auth/restablecer-password', { body: { token, password: 'clave-nueva-e2e-1' } })).status).toBe(400);
    expect((await http('POST', '/auth/restablecer-password', { body: { token, password: 'corta' } })).status).toBe(400);
    expect((await http('POST', '/auth/restablecer-password', { body: { token, password: 'clave-nueva-e2e-1' } })).status).toBe(200);
    expect((await http('POST', '/auth/restablecer-password', { body: { token, password: 'clave-nueva-e2e-2' } })).status).toBe(400);
    expect((await http('POST', '/auth/login', { body: { email: usuarioB.email, password: 'clave-nueva-e2e-1' } })).status).toBe(200);

    const usuarioADespues = await prisma.usuario.findUniqueOrThrow({ where: { id: usuarioA.id } });
    expect(usuarioADespues).toMatchObject({ passwordHash: usuarioA.passwordHash, tokenVersion: usuarioA.tokenVersion });
    envio.mockRestore();
  });
});
