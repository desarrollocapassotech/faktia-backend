import type { ModuloFaktia } from '../../../shared/modulos/modulos';

/** Pantallas que el asistente puede abrir. `modulo`: solo si la empresa lo tiene. */
export const PANTALLAS: Record<string, { texto: string; ruta: string; modulo?: ModuloFaktia }> = {
  nuevo_presupuesto: { texto: 'Nuevo presupuesto', ruta: '/presupuestos/nuevo', modulo: 'presupuestos' },
  presupuestos: { texto: 'Ver presupuestos', ruta: '/presupuestos', modulo: 'presupuestos' },
  nueva_obra: { texto: 'Crear ahora', ruta: '/proyectos/nuevo', modulo: 'proyectos' },
  obras: { texto: 'Ver todo', ruta: '/proyectos', modulo: 'proyectos' },
  materiales: { texto: 'Ver catálogo', ruta: '/materiales?tab=catalogo', modulo: 'materiales' },
  nuevo_listado_de_materiales: { texto: 'Nuevo listado', ruta: '/materiales/listados/nuevo', modulo: 'materiales' },
  cuenta_de_clientes: { texto: 'Ver cuenta corriente', ruta: '/cuenta-corriente', modulo: 'cuenta-corriente' },
  proveedores: { texto: 'Ver proveedores', ruta: '/proveedores', modulo: 'materiales' },
  nuevo_proveedor: { texto: 'Nuevo proveedor', ruta: '/proveedores/nuevo', modulo: 'materiales' },
  nueva_factura: { texto: 'Nueva factura', ruta: '/comprobantes/nuevo?tipo=factura', modulo: 'comprobantes' },
  nuevo_recibo: { texto: 'Nuevo recibo', ruta: '/comprobantes/nuevo?tipo=recibo', modulo: 'recibos' },
  clientes: { texto: 'Ver clientes', ruta: '/clientes' },
  nuevo_cliente: { texto: 'Nuevo cliente', ruta: '/clientes/nuevo' },
  configuracion: { texto: 'Ir a Configuración', ruta: '/configuracion' },
};

export interface Herramienta {
  type: 'function';
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, { type: string; description?: string; enum?: string[] }>; required?: string[] };
}

const NOMBRE = { type: 'string', description: 'Nombre o parte del nombre, tal como está escrito (las marcas NOMBRE_1 se copian igual).' };
const VENCIDO = { type: 'boolean', description: 'true si pregunta por lo atrasado o vencido.' };

/** `modulos`: los que tiene que tener la empresa, todos. */
const TODAS: Array<{ modulos: ModuloFaktia[]; h: Omit<Herramienta, 'type'> }> = [
  {
    modulos: ['cuenta-corriente'],
    h: {
      name: 'deudas_de_clientes',
      description: 'Cuánto deben los clientes: el total, uno en particular o solo lo vencido.',
      parameters: { type: 'object', properties: { cliente: NOMBRE, solo_vencido: VENCIDO } },
    },
  },
  {
    modulos: ['cuenta-corriente', 'materiales'],
    h: {
      name: 'deudas_a_proveedores',
      description: 'Cuánto les debe la empresa a sus proveedores: el total, uno en particular o solo lo vencido.',
      parameters: { type: 'object', properties: { proveedor: NOMBRE, solo_vencido: VENCIDO } },
    },
  },
  {
    modulos: ['proyectos'],
    h: {
      name: 'buscar_obras',
      description: 'Obras o trabajos: cuáles hay en curso, de un cliente, y cuánto falta cobrar de cada una.',
      parameters: { type: 'object', properties: { cliente_u_obra: NOMBRE, terminadas: { type: 'boolean', description: 'true si pide las terminadas.' } } },
    },
  },
  {
    modulos: ['proyectos'],
    h: {
      name: 'registrar_entrega',
      description: 'Un cliente pagó o entregó plata, aunque no diga quién ni cuánto. Prepara el formulario; no lo guarda.',
      parameters: {
        type: 'object',
        properties: {
          cliente: NOMBRE,
          obra: { type: 'string', description: 'El trabajo, si lo dice. Por ejemplo: portón.' },
          importe: { type: 'number', description: 'Cuánto pagó, en número. "200 mil" es 200000; "un palo" es 1000000.' },
          moneda: { type: 'string', enum: ['ARS', 'USD'] },
        },
      },
    },
  },
  {
    modulos: ['presupuestos'],
    h: {
      name: 'buscar_presupuestos',
      description: 'Presupuestos hechos, de un cliente o por estado.',
      parameters: { type: 'object', properties: { cliente_o_titulo: NOMBRE, estado: { type: 'string', enum: ['BORRADOR', 'ENVIADO', 'ACEPTADO', 'RECHAZADO', 'VENCIDO'] } } },
    },
  },
  {
    modulos: ['materiales'],
    h: {
      name: 'buscar_materiales',
      description: 'Precio de un material del catálogo.',
      parameters: { type: 'object', properties: { material: { type: 'string', description: 'Qué material. Por ejemplo: caño 40x40.' } }, required: ['material'] },
    },
  },
  {
    modulos: [],
    h: {
      name: 'buscar_cliente',
      description: 'Los datos de un cliente: correo y dirección.',
      parameters: { type: 'object', properties: { cliente: NOMBRE }, required: ['cliente'] },
    },
  },
];

export function pantallasDe(modulos: string[]): string[] {
  return Object.entries(PANTALLAS)
    .filter(([, p]) => !p.modulo || modulos.includes(p.modulo))
    // Con obras, lo que paga un cliente se registra como entrega, y de ahí sale el recibo.
    .filter(([id]) => id !== 'nuevo_recibo' || !modulos.includes('proyectos'))
    .map(([id]) => id);
}

/** Las que puede usar una empresa según sus módulos. */
export function herramientasDe(modulos: string[]): Herramienta[] {
  return [
    ...TODAS.filter((t) => t.modulos.every((m) => modulos.includes(m))).map((t) => ({ type: 'function' as const, ...t.h })),
    {
      type: 'function',
      name: 'abrir_pantalla',
      description: 'Cuando quiere crear algo o ir a una parte del sistema.',
      parameters: { type: 'object', properties: { pantalla: { type: 'string', enum: pantallasDe(modulos) } }, required: ['pantalla'] },
    },
  ];
}

export function instrucciones(modulos: string[], etiqueta: string, etiquetaPlural: string): string {
  const tiene = (m: ModuloFaktia) => modulos.includes(m);
  return [
    'Sos el asistente de Faktia, un sistema de gestión para empresas chicas de Argentina. Lo usa gente que no está acostumbrada a los sistemas.',
    'Hablá en español rioplatense, con voseo, en una a tres frases cortas. Sin emojis, sin formato markdown y sin palabras técnicas.',
    `Los trabajos se llaman "${etiqueta}" y "${etiquetaPlural}".`,
    'Para datos de la empresa (deudas, trabajos, presupuestos, precios, clientes) o para hacer algo, llamá siempre a una función. Nunca inventes datos, nombres ni importes.',
    'Las palabras como NOMBRE_1 son nombres tapados por privacidad: copialas igual, sin comentarlas.',
    'Si pregunta cómo se hace algo, explicalo con estos datos y nada más:',
    tiene('presupuestos') ? '- Presupuesto: Inicio, "Nuevo presupuesto". Se elige el cliente, se cargan los ítems y queda un PDF para mandar.' : '',
    tiene('proyectos') ? '- Cuando un cliente paga, o cuando se le paga a un proveedor: Inicio, "Registrar pago", se elige de quién y se carga el importe.' : '',
    tiene('proyectos') ? `- Cuando se termina un trabajo: Inicio, "Finalizar ${etiqueta.toLowerCase()}", se elige y se confirma.` : '',
    tiene('materiales') ? '- Materiales: "Materiales", pestaña "Catálogo" para los precios y "Listados" para armar la lista de cada trabajo.' : '',
    tiene('cuenta-corriente') && tiene('materiales') ? '- Lo que se les debe a los proveedores: "Cuenta corriente", pestaña "Proveedores", se elige uno y se toca "Cargar compra" o "Registrar pago".' : '',
    tiene('cuenta-corriente') ? '- Avisos de vencimientos por correo: "Configuración", "Notificaciones".' : '',
    'Si no sabés o no tiene que ver con Faktia, decilo en una frase y contá en qué podés ayudar. No podés borrar, anular ni guardar nada.',
  ]
    .filter(Boolean)
    .join('\n');
}
