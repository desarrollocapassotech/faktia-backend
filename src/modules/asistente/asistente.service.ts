import { HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthContext } from '../auth';
import { CajaService } from '../caja';
import { ClientesService } from '../clientes';
import { CuentaCorrienteService, ProyectosService } from '../cuenta-corriente';
import { CuentaProveedoresService, MaterialesService } from '../materiales';
import { PresupuestosService } from '../presupuestos';
import { TenantsService } from '../tenants';
import type { PreguntaDto } from './asistente.dto';
import { contexto, ENFOQUES_CAJA, herramientasDe, instrucciones, PANTALLAS, pantallaNombrada, PERIODOS_CAJA, temaValido } from './domain/herramientas';
import { coincide, mostrar, ocultar } from './domain/nombres';
import { ConsultasAsistenteService } from './consultas.service';
import { complejidad } from './domain/complejidad';
import { ModeloIaService } from './modelo-ia.service';
import type { Consumo } from './claude.client';

/** Consultas por día. Se cambian con ASISTENTE_LIMITE_DIARIO y ASISTENTE_LIMITE_DIARIO_TOTAL. */
const LIMITE_POR_EMPRESA = 30;
const LIMITE_TOTAL = 200;
const MAX_FILAS = 6;

export interface FilaAsistente {
  titulo: string;
  detalle?: string;
  valor?: string;
  alerta?: boolean;
  ruta?: string;
}

export interface RespuestaAsistente {
  texto: string;
  filas?: FilaAsistente[];
  acciones?: Array<{ texto: string; ruta: string }>;
  /** De qué se habló (una función o una pantalla), para entender la pregunta que sigue. */
  tema?: string;
  /** El texto lo escribió la IA y no lleva datos de la empresa: se puede volver a mandar como contexto. */
  escritaPorIa?: boolean;
}

type Saldos = Array<{ moneda: string; saldo: string }>;

const ESTADOS_PRESUPUESTO = { BORRADOR: 'Borrador', ENVIADO: 'Enviado', ACEPTADO: 'Aceptado', RECHAZADO: 'Rechazado', VENCIDO: 'Vencido' } as const;
type EstadoPresupuesto = keyof typeof ESTADOS_PRESUPUESTO;
const esEstado = (e: string): e is EstadoPresupuesto => e in ESTADOS_PRESUPUESTO;

const dinero = (v: string, moneda: string) =>
  `${moneda === 'USD' ? 'US$' : '$'} ${new Intl.NumberFormat('es-AR', { minimumFractionDigits: Number(v) % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(Number(v))}`;
const totales = (t: Array<{ moneda: string; total: string }>) => (t.length ? t.map((x) => dinero(x.total, x.moneda)).join(' y ') : dinero('0', 'ARS'));
const fecha = (ymd: string | null) => (ymd ? ymd.split('-').reverse().join('/') : '');
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
const cadena = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const debeAlgo = (c: { saldos: Saldos }) => c.saldos.some((s) => Number(s.saldo) > 0);
const mayorSaldo = (c: { saldos: Saldos }) => Math.max(...c.saldos.map((s) => Number(s.saldo)));

/** Desde y hasta de cada período de la caja, con la fecha de hoy en Argentina. La semana arranca el lunes. */
function rangoCaja(periodo: (typeof PERIODOS_CAJA)[number]): { desde: string; hasta: string; texto: string } {
  const h = hoy();
  const d = new Date(`${h}T00:00:00.000Z`);
  const ymd = (x: Date) => x.toISOString().slice(0, 10);
  const menos = (dias: number) => ymd(new Date(d.getTime() - dias * 86_400_000));
  switch (periodo) {
    case 'hoy':
      return { desde: h, hasta: h, texto: 'Hoy' };
    case 'ayer':
      return { desde: menos(1), hasta: menos(1), texto: 'Ayer' };
    case 'esta_semana':
      return { desde: menos((d.getUTCDay() + 6) % 7), hasta: h, texto: 'Esta semana' };
    case 'mes_pasado':
      return { desde: ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))), hasta: ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0))), texto: 'El mes pasado' };
    default:
      return { desde: `${h.slice(0, 7)}-01`, hasta: h, texto: 'Este mes' };
  }
}

/** La respuesta como se vio, en texto, para guardarla: el mensaje, las filas y los botones. */
function comoTexto(r: RespuestaAsistente): string {
  const filas = (r.filas ?? []).map((f) => `- ${[f.titulo, f.detalle, f.valor].filter(Boolean).join(' · ')}`);
  const botones = (r.acciones ?? []).map((a) => `[${a.texto}]`);
  return [r.texto, ...filas, botones.join(' ')].filter(Boolean).join('\n');
}

/**
 * La IA (Claude o Gemini, lo decide `ModeloIaService`) solo interpreta la pregunta, con los nombres
 * tapados, y elige qué consultar. Los datos los busca y los redacta Faktia: no se le mandan a la IA y
 * los importes nunca los escribe ella.
 */
@Injectable()
export class AsistenteService {
  /** Consultas de hoy. En memoria: si el servidor se reinicia, vuelve a cero. */
  private consumo = { dia: '', total: 0, porEmpresa: new Map<string, number>() };

  constructor(
    private readonly ia: ModeloIaService,
    private readonly consultas: ConsultasAsistenteService,
    private readonly config: ConfigService,
    private readonly clientes: ClientesService,
    private readonly cuentas: CuentaCorrienteService,
    private readonly proyectos: ProyectosService,
    private readonly presupuestos: PresupuestosService,
    private readonly materiales: MaterialesService,
    private readonly proveedores: CuentaProveedoresService,
    private readonly tenants: TenantsService,
    private readonly caja: CajaService,
  ) {}

  estado(tenantId: string) {
    const deEmpresa = this.limite('ASISTENTE_LIMITE_DIARIO', LIMITE_POR_EMPRESA) - this.usadas(tenantId);
    const deTodos = this.limite('ASISTENTE_LIMITE_DIARIO_TOTAL', LIMITE_TOTAL) - this.consumo.total;
    return { disponible: this.ia.disponible(), restantes: Math.max(0, Math.min(deEmpresa, deTodos)) };
  }

  async preguntar({ tenantId, usuarioId }: AuthContext, dto: PreguntaDto): Promise<RespuestaAsistente & { restantes: number }> {
    const { disponible, restantes } = this.estado(tenantId);
    if (!disponible) throw new ServiceUnavailableException('El asistente no está configurado.');
    if (restantes === 0) throw new HttpException('Se terminaron las consultas de hoy. Mañana podés seguir preguntando.', HttpStatus.TOO_MANY_REQUESTS);
    const { dia } = this.consumo;
    this.sumar(tenantId, 1);
    try {
      const { herramienta, consumo, ...respuesta } = await this.responder(tenantId, dto);
      this.consultas.guardar({ tenantId, usuarioId, pregunta: dto.pregunta, respuesta: comoTexto(respuesta), herramienta, tema: respuesta.tema, consumo });
      return { ...respuesta, restantes: this.estado(tenantId).restantes };
    } catch (e) {
      // Si no hubo respuesta, la consulta no se descuenta.
      if (dia === hoy()) this.sumar(tenantId, -1);
      this.consultas.guardar({ tenantId, usuarioId, pregunta: dto.pregunta, respuesta: (e as Error).message, error: true });
      throw e;
    }
  }

  private async responder(tenantId: string, dto: PreguntaDto): Promise<RespuestaAsistente & { herramienta?: string; consumo: Consumo }> {
    const [preferencias, nombres] = await Promise.all([this.tenants.obtenerPreferencias(tenantId), this.nombres(tenantId)]);
    const { modulos } = preferencias;
    const herramientas = herramientasDe(modulos);
    const anteriores = dto.anteriores ?? [];
    const respuestas = anteriores.map((_, i) => cadena(dto.respuestas?.[i]));
    const { textos, marcas } = ocultar([...anteriores, ...respuestas, dto.pregunta], nombres);
    const pregunta = textos.pop()!;
    const dichas = textos.splice(anteriores.length);
    const temas = anteriores.map((_, i) => cadena(dto.temas?.[i])).map((t) => (temaValido(t, modulos) ? t : ''));
    const pedido = {
      instrucciones: instrucciones(modulos, preferencias.etiquetaProyecto, preferencias.etiquetaProyectoPlural),
      texto: contexto(textos, temas, dichas, pregunta),
      herramientas,
    };
    const r = await this.ia.consultar(tenantId, pedido, complejidad(dto.pregunta, anteriores.length > 0));
    const { llamada, consumo } = r;
    if (llamada && herramientas.some((h) => h.name === llamada.nombre)) {
      const args = Object.fromEntries(Object.entries(llamada.argumentos).map(([k, v]) => [k, typeof v === 'string' ? mostrar(v, marcas) : v]));
      const respuesta = await this.ejecutar(tenantId, modulos, llamada.nombre, args);
      const tema = llamada.nombre === 'abrir_pantalla' ? cadena(args.pantalla) : llamada.nombre;
      const explico = llamada.nombre === 'abrir_pantalla' && cadena(args.explicacion) !== '';
      return { ...respuesta, consumo, herramienta: llamada.nombre, ...(temaValido(tema, modulos) ? { tema } : {}), ...(explico ? { escritaPorIa: true } : {}) };
    }
    if (!r.texto) return { texto: 'No te entendí. Probá escribirlo de otra forma.', consumo };
    const texto = mostrar(r.texto, marcas);
    const pantalla = pantallaNombrada(dto.pregunta, texto, modulos);
    if (!pantalla) return { texto, escritaPorIa: true, consumo };
    const p = PANTALLAS[pantalla];
    return { texto, escritaPorIa: true, consumo, tema: pantalla, acciones: [{ texto: p.texto, ruta: p.ruta }] };
  }

  // ── Límites ──────────────────────────────────────────────────────────────

  private limite(clave: string, porDefecto: number): number {
    const v = this.config.get<string>(clave)?.trim();
    const n = v ? Number(v) : NaN;
    return Number.isInteger(n) && n >= 0 ? n : porDefecto;
  }

  private usadas(tenantId: string): number {
    if (this.consumo.dia !== hoy()) this.consumo = { dia: hoy(), total: 0, porEmpresa: new Map() };
    return this.consumo.porEmpresa.get(tenantId) ?? 0;
  }

  private sumar(tenantId: string, n: number) {
    this.consumo.porEmpresa.set(tenantId, this.usadas(tenantId) + n);
    this.consumo.total += n;
  }

  // ── Consultas ────────────────────────────────────────────────────────────

  /** Lo que hay que tapar antes de mandar la pregunta, también de los inactivos. */
  private async nombres(tenantId: string): Promise<string[]> {
    const [clientes, proveedores, obras] = await Promise.all([
      this.clientes.todosParaCuentas(tenantId),
      this.materiales.listarProveedores(tenantId, { inactivos: 'true' }),
      this.proyectos.nombres(tenantId),
    ]);
    return [...clientes.map((c) => c.razonSocial), ...proveedores.flatMap((p) => [p.nombre, p.contacto ?? '']), ...obras];
  }

  private async ejecutar(tenantId: string, modulos: string[], nombre: string, a: Record<string, unknown>): Promise<RespuestaAsistente> {
    switch (nombre) {
      case 'deudas_de_clientes':
        return this.deudasDeClientes(tenantId, cadena(a.cliente), a.solo_vencido === true);
      case 'deudas_a_proveedores':
        return this.deudasAProveedores(tenantId, cadena(a.proveedor), a.solo_vencido === true);
      case 'buscar_obras':
        return this.obras(tenantId, cadena(a.cliente_u_obra), a.terminadas === true);
      case 'registrar_entrega':
        return this.entrega(tenantId, cadena(a.cliente), cadena(a.obra), Number(a.importe), cadena(a.moneda));
      case 'buscar_presupuestos':
        return this.buscarPresupuestos(tenantId, cadena(a.cliente_o_titulo), cadena(a.estado));
      case 'buscar_materiales':
        return this.buscarMateriales(tenantId, cadena(a.material));
      case 'buscar_cliente':
        return this.buscarCliente(tenantId, cadena(a.cliente));
      case 'resumen_de_caja':
        return this.resumenDeCaja(tenantId, cadena(a.periodo), cadena(a.enfoque));
      default: {
        const p = PANTALLAS[cadena(a.pantalla)];
        if (!p || (p.modulo && !modulos.includes(p.modulo))) return { texto: 'No encontré esa parte del sistema. Fijate en el menú.' };
        return { texto: cadena(a.explicacion) || 'Lo hacés desde acá:', acciones: [{ texto: p.texto, ruta: p.ruta }] };
      }
    }
  }

  private async deudasDeClientes(tenantId: string, cliente: string, soloVencido: boolean): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver cuenta corriente', ruta: '/cuenta-corriente' };
    const ruta = (id: string) => `/cuenta-corriente/${id}`;
    if (cliente) {
      const propias = (await this.cuentas.cuentas(tenantId)).filter((c) => coincide(cliente, c.razonSocial));
      if (!propias.length) return { texto: `No encontré un cliente que se llame "${cliente}".`, acciones: [{ texto: 'Ver clientes', ruta: '/clientes' }] };
      return this.conFilas(
        propias.length > 1 ? `Encontré ${propias.length} clientes:` : this.fraseSaldo(propias[0].razonSocial, propias[0].saldos),
        propias.map((c) => this.filaCuenta(c.razonSocial, c, ruta(c.clienteId))),
        ver,
      );
    }
    const r = await this.cuentas.resumen(tenantId);
    if (soloVencido) {
      if (!r.vencidos.length) return { texto: 'No hay nada vencido: están todos al día.' };
      return this.conFilas(
        `Tenés ${totales(r.vencido)} para cobrar que ya venció:`,
        r.vencidos.map((p) => ({ titulo: p.razonSocial, detalle: `${p.proyecto ?? p.concepto} · Venció el ${fecha(p.fechaVencimiento)}`, valor: dinero(p.pendiente, p.moneda), alerta: true, ruta: ruta(p.clienteId) })),
        ver,
      );
    }
    const conDeuda = (await this.cuentas.cuentas(tenantId)).filter(debeAlgo).sort((a, b) => mayorSaldo(b) - mayorSaldo(a));
    if (!conDeuda.length) return { texto: 'Nadie te debe plata.' };
    return this.conFilas(`En total te deben ${totales(r.porCobrar)}.`, conDeuda.map((c) => this.filaCuenta(c.razonSocial, c, ruta(c.clienteId))), ver);
  }

  private async deudasAProveedores(tenantId: string, proveedor: string, soloVencido: boolean): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver proveedores', ruta: '/cuenta-corriente?ver=proveedores' };
    const ruta = (id: string) => `/cuenta-corriente/proveedores/${id}`;
    const { cuentas, resumen } = await this.proveedores.cuentas(tenantId);
    if (proveedor) {
      const propias = cuentas.filter((c) => coincide(proveedor, c.nombre));
      if (!propias.length) return { texto: `No encontré un proveedor que se llame "${proveedor}".`, acciones: [ver] };
      return this.conFilas(
        propias.length > 1 ? `Encontré ${propias.length} proveedores:` : debeAlgo(propias[0]) ? `Esto le debés a ${propias[0].nombre}:` : `No le debés nada a ${propias[0].nombre}.`,
        propias.map((c) => this.filaCuenta(c.nombre, c, ruta(c.proveedorId))),
        ver,
      );
    }
    if (soloVencido) {
      if (!resumen.vencidos.length) return { texto: 'No tenés pagos vencidos con proveedores.' };
      return this.conFilas(
        `Tenés ${totales(resumen.vencido)} para pagar que ya venció:`,
        resumen.vencidos.map((p) => ({ titulo: p.proveedor, detalle: `${p.concepto} · Venció el ${fecha(p.fechaVencimiento)}`, valor: dinero(p.pendiente, p.moneda), alerta: true, ruta: ruta(p.proveedorId) })),
        ver,
      );
    }
    const conDeuda = cuentas.filter(debeAlgo).sort((a, b) => mayorSaldo(b) - mayorSaldo(a));
    if (!conDeuda.length) return { texto: 'No tenés deudas cargadas con proveedores.', acciones: [ver] };
    return this.conFilas(`En total les debés ${totales(resumen.porPagar)}.`, conDeuda.map((c) => this.filaCuenta(c.nombre, c, ruta(c.proveedorId))), ver);
  }

  private async obras(tenantId: string, buscado: string, terminadas: boolean): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver todo', ruta: '/proyectos' };
    const todas = await this.proyectos.listar(tenantId, terminadas ? { estado: 'FINALIZADO' } : buscado ? {} : { estado: 'EN_CURSO' });
    const obras = buscado ? todas.filter((p) => coincide(buscado, p.nombre, p.cliente.razonSocial, p.ubicacion)) : todas;
    if (!obras.length) return { texto: buscado ? `No encontré nada con "${buscado}".` : 'No hay nada para mostrar.', acciones: [ver] };
    return this.conFilas(
      `${obras.length === 1 ? 'Encontré esto' : `Encontré ${obras.length}`}, con lo que falta cobrar:`,
      obras.map((p) => ({ titulo: p.nombre, detalle: p.cliente.razonSocial, valor: dinero(p.saldos.saldo, p.moneda), ruta: `/proyectos/${p.id}` })),
      ver,
    );
  }

  /** Prepara el formulario con lo que dijo: la persona lo revisa y lo guarda. */
  private async entrega(tenantId: string, cliente: string, obra: string, importe: number, moneda: string): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver todo', ruta: '/proyectos' };
    let opciones = await this.proyectos.listar(tenantId, { estado: 'EN_CURSO' });
    if (!opciones.length) return { texto: 'No hay trabajos en curso para registrar una entrega.', acciones: [ver] };
    const faltan: string[] = [];
    for (const buscado of [cliente, obra].filter(Boolean)) {
      const r = opciones.filter((p) => coincide(buscado, p.nombre, p.cliente.razonSocial, p.ubicacion));
      if (r.length) opciones = r;
      else faltan.push(buscado);
    }
    const params = new URLSearchParams({ entrega: '1' });
    let cuanto = '';
    if (Number.isFinite(importe) && importe > 0 && importe < 1e13) {
      const m = moneda === 'USD' ? 'USD' : 'ARS';
      params.set('importe', importe.toFixed(2));
      params.set('moneda', m);
      cuanto = ` de ${dinero(importe.toFixed(2), m)}`;
    }
    const ruta = (id: string) => `/proyectos/${id}?${params.toString()}`;
    if (opciones.length === 1 && !faltan.length) {
      const [p] = opciones;
      return { texto: `Te preparo la entrega${cuanto}: ${p.cliente.razonSocial}, "${p.nombre}". Revisala antes de guardar.`, acciones: [{ texto: 'Revisar y guardar', ruta: ruta(p.id) }] };
    }
    const aviso = faltan.length ? `No encontré "${faltan.join('" ni "')}". ` : '';
    return this.conFilas(`${aviso}¿Para cuál es la entrega${cuanto}?`, opciones.map((p) => ({ titulo: p.nombre, detalle: p.cliente.razonSocial, ruta: ruta(p.id) })), ver);
  }

  private async buscarPresupuestos(tenantId: string, buscado: string, estado: string): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver presupuestos', ruta: '/presupuestos' };
    const todos = await this.presupuestos.listar(tenantId, esEstado(estado) ? { estado } : {});
    const r = buscado ? todos.filter((p) => coincide(buscado, p.cliente?.razonSocial, p.titulo, p.lugar, p.numero)) : todos;
    if (!r.length) return { texto: 'No encontré presupuestos así.', acciones: [ver] };
    return this.conFilas(
      r.length === 1 ? 'Encontré este presupuesto:' : `Encontré ${r.length} presupuestos:`,
      r.map((p) => ({
        titulo: [p.cliente?.razonSocial, p.numero].filter(Boolean).join(' · '),
        detalle: [p.titulo, fecha(p.fecha), ESTADOS_PRESUPUESTO[p.estado]].filter(Boolean).join(' · '),
        valor: dinero(p.total, p.moneda),
        ruta: `/presupuestos/${p.id}`,
      })),
      ver,
    );
  }

  private async buscarMateriales(tenantId: string, buscado: string): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver catálogo', ruta: '/materiales?tab=catalogo' };
    const r = (await this.materiales.listarMateriales(tenantId, {})).filter((m) => coincide(buscado, m.nombre, m.categoria));
    if (!r.length) return { texto: `No encontré "${buscado}" en el catálogo.`, acciones: [ver] };
    const precio = (v: { toString(): string } | null, moneda: string) => (v === null ? 'sin cargar' : dinero(v.toString(), moneda));
    return this.conFilas(
      r.length === 1 ? 'Encontré este material:' : `Encontré ${r.length} materiales:`,
      r.map((m) => ({ titulo: m.nombre, detalle: `${m.unidad} · Costo: ${precio(m.precioCosto, m.monedaCosto)} · Venta: ${precio(m.precioVenta, m.monedaVenta)}` })),
      ver,
    );
  }

  private async buscarCliente(tenantId: string, buscado: string): Promise<RespuestaAsistente> {
    const ver = { texto: 'Ver clientes', ruta: '/clientes' };
    const encontrados = (await this.clientes.todosParaCuentas(tenantId)).filter((c) => coincide(buscado, c.razonSocial));
    if (!encontrados.length) return { texto: `No encontré un cliente que se llame "${buscado}".`, acciones: [ver, { texto: 'Nuevo cliente', ruta: '/clientes/nuevo' }] };
    const visibles = await Promise.all(encontrados.slice(0, MAX_FILAS).map((c) => this.clientes.obtener(tenantId, c.id)));
    return {
      texto: encontrados.length === 1 ? 'Estos son sus datos:' : `Encontré ${encontrados.length} clientes:`,
      filas: visibles.map((c) => ({ titulo: c.razonSocial, detalle: [c.email, c.domicilio].filter(Boolean).join(' · ') || 'Sin correo ni domicilio cargados', ruta: `/clientes/${c.id}` })),
      acciones: encontrados.length > MAX_FILAS ? [ver] : undefined,
    };
  }

  // ── Armado ───────────────────────────────────────────────────────────────

  private fraseSaldo(nombre: string, saldos: Saldos): string {
    const debe = saldos.filter((s) => Number(s.saldo) > 0).map((s) => ({ moneda: s.moneda, total: s.saldo }));
    return debe.length ? `${nombre} te debe ${totales(debe)}.` : `${nombre} no te debe nada.`;
  }

  private filaCuenta(titulo: string, c: { saldos: Saldos; proximoVencimiento: string | null; vencido: boolean }, ruta: string): FilaAsistente {
    return {
      titulo,
      detalle: c.proximoVencimiento ? `${c.vencido ? 'Venció' : 'Vence'} el ${fecha(c.proximoVencimiento)}` : undefined,
      valor: totales(c.saldos.map((s) => ({ moneda: s.moneda, total: s.saldo }))),
      alerta: c.vencido,
      ruta,
    };
  }

  /** Muestra las primeras; el botón lleva al resto. */
  /** La caja de un período, armada acá: los importes y nombres no pasan por la IA. */
  private async resumenDeCaja(tenantId: string, periodoPedido: string, enfoquePedido: string): Promise<RespuestaAsistente> {
    const periodo = (PERIODOS_CAJA as readonly string[]).includes(periodoPedido) ? (periodoPedido as (typeof PERIODOS_CAJA)[number]) : 'este_mes';
    const enfoque = (ENFOQUES_CAJA as readonly string[]).includes(enfoquePedido) ? (enfoquePedido as (typeof ENFOQUES_CAJA)[number]) : 'todo';
    const { desde, hasta, texto: cuando } = rangoCaja(periodo);
    const r = await this.caja.resumen(tenantId, { desde, hasta });
    const ver = [{ texto: 'Ver resumen de caja', ruta: '/caja/resumen' }];
    const $ = (v: string) => dinero(v, 'ARS');
    if (Number(r.ingresos) === 0 && Number(r.egresos) === 0) return { texto: `${cuando} no hay nada cargado en la caja.`, acciones: ver };
    const ordenar = (filas: Array<{ titulo: string; v: string }>) =>
      filas.filter((f) => Number(f.v) > 0).sort((a, b) => Number(b.v) - Number(a.v)).map((f) => ({ titulo: f.titulo, valor: $(f.v) }));

    if (enfoque === 'en_que_se_fue' || enfoque === 'proveedores') {
      if (Number(r.egresos) === 0) return { texto: `${cuando} no salió plata de la caja.`, acciones: ver };
      const pagos = r.pagosPorProveedor.map((p) => ({ titulo: p.nombre, detalle: p.cantidad === 1 ? '1 pago' : `${p.cantidad} pagos`, valor: $(p.total) }));
      if (enfoque === 'proveedores') {
        if (!pagos.length) return { texto: `${cuando} no se le pagó a ningún proveedor desde la caja.`, acciones: ver };
        return { texto: `${cuando} se les pagó ${$(r.egresosPorCategoria.PAGO_PROVEEDOR)} a proveedores. A quién más:`, filas: pagos.slice(0, MAX_FILAS), acciones: ver };
      }
      const gastos = Number(r.egresosPorCategoria.GASTO);
      const aProveedores = Number(r.egresosPorCategoria.PAGO_PROVEEDOR);
      const mayor = gastos >= aProveedores ? `en gastos (${$(r.egresosPorCategoria.GASTO)})` : `en pagos a proveedores (${$(r.egresosPorCategoria.PAGO_PROVEEDOR)})`;
      const filas = [...ordenar([{ titulo: 'Gastos', v: r.egresosPorCategoria.GASTO }]), ...pagos];
      return { texto: `${cuando} salieron ${$(r.egresos)}. Lo que más se llevó fue ${mayor}.`, filas: filas.slice(0, MAX_FILAS), acciones: ver };
    }
    if (enfoque === 'repartos') {
      if (!r.repartosPorCliente.length) return { texto: `${cuando} no hubo repartos.`, acciones: ver };
      return {
        texto: `${cuando} entraron ${$(r.ingresosPorCategoria.REPARTO)} por repartos:`,
        filas: r.repartosPorCliente.slice(0, MAX_FILAS).map((c) => ({ titulo: c.nombre, detalle: c.cantidad === 1 ? '1 reparto' : `${c.cantidad} repartos`, valor: $(c.total) })),
        acciones: ver,
      };
    }
    const entradas = ordenar([
      { titulo: 'Mostrador', v: r.ingresosPorCategoria.MOSTRADOR },
      { titulo: 'Repartos', v: r.ingresosPorCategoria.REPARTO },
      { titulo: 'Otros ingresos', v: r.ingresosPorCategoria.OTRO },
    ]);
    if (enfoque === 'de_donde_entro') {
      if (Number(r.ingresos) === 0) return { texto: `${cuando} no entró plata a la caja.`, acciones: ver };
      return { texto: `${cuando} entraron ${$(r.ingresos)}:`, filas: entradas, acciones: ver };
    }
    const quedo = Number(r.saldo) < 0 ? `salió ${$(String(-Number(r.saldo)))} más de lo que entró` : `quedaron ${$(r.saldo)}`;
    return {
      texto: `${cuando} entraron ${$(r.ingresos)} y salieron ${$(r.egresos)}: ${quedo}.`,
      filas: [
        ...entradas,
        ...ordenar([
          { titulo: 'Gastos', v: r.egresosPorCategoria.GASTO },
          { titulo: 'Pagos a proveedores', v: r.egresosPorCategoria.PAGO_PROVEEDOR },
        ]).map((f) => ({ ...f, valor: `- ${f.valor}` })),
      ],
      acciones: ver,
    };
  }

  private conFilas(texto: string, filas: FilaAsistente[], resto: { texto: string; ruta: string }): RespuestaAsistente {
    return { texto, filas: filas.slice(0, MAX_FILAS), acciones: filas.length > MAX_FILAS ? [resto] : undefined };
  }
}
