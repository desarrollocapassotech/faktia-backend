import type { ModuloFaktia } from '../../../shared/modulos/modulos';

/** Pantallas que el asistente puede abrir. `modulo`: solo si la empresa lo tiene. */
export const PANTALLAS: Record<string, { texto: string; ruta: string; modulo?: ModuloFaktia }> = {
  nuevo_presupuesto: { texto: 'Nuevo presupuesto', ruta: '/presupuestos/nuevo', modulo: 'presupuestos' },
  presupuestos: { texto: 'Ver presupuestos', ruta: '/presupuestos', modulo: 'presupuestos' },
  biblioteca: { texto: 'Ver biblioteca', ruta: '/presupuestos/biblioteca', modulo: 'presupuestos' },
  nueva_obra: { texto: 'Crear ahora', ruta: '/proyectos/nuevo', modulo: 'proyectos' },
  obras: { texto: 'Ver todo', ruta: '/proyectos', modulo: 'proyectos' },
  catalogo_de_materiales: { texto: 'Ver catálogo', ruta: '/materiales?tab=catalogo', modulo: 'materiales' },
  listados_de_materiales: { texto: 'Ver listados', ruta: '/materiales', modulo: 'materiales' },
  nuevo_listado_de_materiales: { texto: 'Nuevo listado', ruta: '/materiales/listados/nuevo', modulo: 'materiales' },
  cuenta_de_clientes: { texto: 'Ver cuenta corriente', ruta: '/cuenta-corriente', modulo: 'cuenta-corriente' },
  cuenta_de_proveedores: { texto: 'Ver lo que debés', ruta: '/cuenta-corriente?ver=proveedores', modulo: 'materiales' },
  proveedores: { texto: 'Ver proveedores', ruta: '/proveedores', modulo: 'materiales' },
  nuevo_proveedor: { texto: 'Nuevo proveedor', ruta: '/proveedores/nuevo', modulo: 'materiales' },
  nueva_factura: { texto: 'Nueva factura', ruta: '/comprobantes/nuevo?tipo=factura', modulo: 'comprobantes' },
  nuevo_recibo: { texto: 'Nuevo recibo', ruta: '/comprobantes/nuevo?tipo=recibo', modulo: 'recibos' },
  clientes: { texto: 'Ver clientes', ruta: '/clientes' },
  nuevo_cliente: { texto: 'Nuevo cliente', ruta: '/clientes/nuevo' },
  caja_del_dia: { texto: 'Ir a la caja', ruta: '/caja', modulo: 'caja' },
  resumen_de_caja: { texto: 'Ver resumen de caja', ruta: '/caja/resumen', modulo: 'caja' },
  cheques: { texto: 'Ver cheques', ruta: '/caja/cheques', modulo: 'caja' },
  configuracion: { texto: 'Ir a Configuración', ruta: '/configuracion' },
  notificaciones: { texto: 'Ver notificaciones', ruta: '/configuracion?tab=notificaciones', modulo: 'cuenta-corriente' },
};

export interface Herramienta {
  type: 'function';
  name: string;
  description: string;
  parameters: { type: 'object'; properties: Record<string, { type: string; description?: string; enum?: string[] }>; required?: string[] };
}

export const PERIODOS_CAJA = ['hoy', 'ayer', 'esta_semana', 'este_mes', 'mes_pasado'] as const;
export const ENFOQUES_CAJA = ['todo', 'en_que_se_fue', 'de_donde_entro', 'proveedores', 'repartos'] as const;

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
    modulos: ['caja'],
    h: {
      name: 'resumen_de_caja',
      description:
        'La plata de la caja en un período: cuánto entró y salió, en qué se va, se gasta o se pierde más plata (gastos, pagos a proveedores), de dónde entró (mostrador, repartos), a qué proveedor se le pagó más o qué se le entregó a cada cliente de reparto.',
      parameters: {
        type: 'object',
        properties: {
          periodo: { type: 'string', enum: [...PERIODOS_CAJA], description: 'Si no dice, este_mes.' },
          enfoque: {
            type: 'string',
            enum: [...ENFOQUES_CAJA],
            description: 'en_que_se_fue: salidas o gastos; de_donde_entro: entradas o ventas; proveedores: pagos a proveedores; repartos: lo entregado por cliente; todo: el resto.',
          },
        },
      },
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
    .filter(([id]) => id !== 'cuenta_de_proveedores' || modulos.includes('cuenta-corriente'))
    .map(([id]) => id);
}

/** Las que puede usar una empresa según sus módulos. */
export function herramientasDe(modulos: string[]): Herramienta[] {
  return [
    ...TODAS.filter((t) => t.modulos.every((m) => modulos.includes(m))).map((t) => ({ type: 'function' as const, ...t.h })),
    {
      type: 'function',
      name: 'abrir_pantalla',
      description: 'Cuando quiere crear algo, ir a una parte del sistema, o pregunta qué es o para qué sirve una parte.',
      parameters: {
        type: 'object',
        properties: {
          pantalla: { type: 'string', enum: pantallasDe(modulos) },
          explicacion: { type: 'string', description: 'Si preguntó qué es, para qué sirve o cómo se hace: la explicación, en una a tres frases cortas con voseo. Si solo quiere ir, vacío.' },
        },
        required: ['pantalla'],
      },
    },
  ];
}

/** Temas que el navegador puede devolver: funciones y pantallas. Nunca datos. */
export function temaValido(tema: string, modulos: string[]): boolean {
  return pantallasDe(modulos).includes(tema) || herramientasDe(modulos).some((h) => h.name === tema && h.name !== 'abrir_pantalla');
}

/** Cómo se le cuenta a la IA de qué se habló, sin datos de la empresa. */
export function describirTema(tema: string): string {
  const p = PANTALLAS[tema];
  return p ? `la pantalla ${tema.replaceAll('_', ' ')} ("${p.texto}")` : tema.replaceAll('_', ' ');
}

/**
 * La pregunta con la charla de recién: cada pregunta, de qué se habló y lo que contestó la IA.
 * Las respuestas con datos de la empresa no vuelven: de esas va solo el tema.
 */
export function contexto(anteriores: string[], temas: string[], respuestas: string[], pregunta: string): string {
  if (!anteriores.length) return pregunta;
  const lineas = anteriores.map((t, i) =>
    [`- Preguntó: ${t}`, temas[i] ? `  Se le mostró: ${describirTema(temas[i])}` : '', respuestas[i] ? `  Le contestaste: ${respuestas[i]}` : ''].filter(Boolean).join('\n'),
  );
  return `Charla de recién, de lo más viejo a lo más nuevo, solo como contexto:\n${lineas.join('\n')}\n\nPregunta de ahora: ${pregunta}`;
}

/** Palabras con que se nombra cada pantalla, de la más puntual a la más general. */
const PALABRAS: Array<[string, RegExp]> = [
  ['notificaciones', /notificaci|correo de prueba|email de prueba|mail de prueba|vencimientos por correo/i],
  ['configuracion', /configuraci|\bconfig\b|ajustes|logo/i],
  ['biblioteca', /biblioteca/i],
  ['nuevo_presupuesto', /(nuevo|hacer|armar) (un )?presupuesto/i],
  ['presupuestos', /presupuesto/i],
  ['nuevo_listado_de_materiales', /(nuevo|hacer|armar) (un )?listado/i],
  ['listados_de_materiales', /listado/i],
  ['catalogo_de_materiales', /cat[aá]logo|materiales/i],
  ['cuenta_de_proveedores', /(le |les )?deb[oé]s? a (los |mis )?proveedor|cuenta.*proveedor/i],
  ['nuevo_proveedor', /(nuevo|cargar|agregar) (un )?proveedor/i],
  ['proveedores', /proveedor/i],
  ['cuenta_de_clientes', /cuenta corriente/i],
  ['nuevo_cliente', /(nuevo|cargar|agregar) (un )?cliente/i],
  ['clientes', /cliente/i],
  ['resumen_de_caja', /resumen de (la )?caja/i],
  ['cheques', /cheque/i],
  ['caja_del_dia', /\bcaja\b/i],
  ['nueva_obra', /(nueva|crear|cargar) (una )?(obra|trabajo|proyecto)/i],
  ['obras', /\bobras?\b|\bproyectos?\b|trabajos/i],
];

/**
 * Red de seguridad: si la IA contestó solo con texto pero promete un botón o la persona pidió ir a
 * algún lado, la pantalla que se nombra (primero en la respuesta, después en la pregunta).
 */
export function pantallaNombrada(pregunta: string, respuesta: string, modulos: string[]): string | null {
  const pide = /bot[oó]n|link|enlace|llev[aá]me|\bir a\b|abr[ií](me)?\b|ac[aá] ten[eé]s|desde ac[aá]|entrar a|and[aá] a/i;
  if (!pide.test(pregunta) && !pide.test(respuesta)) return null;
  const disponibles = pantallasDe(modulos);
  for (const texto of [respuesta, pregunta]) {
    const hallada = PALABRAS.find(([id, re]) => disponibles.includes(id) && re.test(texto));
    if (hallada) return hallada[0];
  }
  return null;
}

/** Con qué datos puede ayudar, según los módulos: lo que se nombra en las instrucciones y lo que se ofrece. */
/** Los módulos que arman PDF o documentos. */
const DOCUMENTOS: ModuloFaktia[] = ['comprobantes', 'recibos', 'recibos-pago', 'presupuestos', 'materiales'];

function datosDisponibles(tiene: (m: ModuloFaktia) => boolean, plural: string): string[] {
  return [
    tiene('caja') ? 'la plata de la caja (lo que entró, lo que salió y en qué se fue)' : '',
    tiene('cuenta-corriente') ? 'lo que te deben' : '',
    tiene('cuenta-corriente') && tiene('materiales') ? 'lo que les debés a los proveedores' : '',
    tiene('proyectos') ? `las ${plural.toLowerCase()}` : '',
    tiene('presupuestos') ? 'los presupuestos' : '',
    tiene('materiales') ? 'los precios de los materiales' : '',
    'los datos de tus clientes',
  ].filter(Boolean);
}

/** Qué es cada parte, sacado de las guías, para explicarla cuando preguntan "para qué sirve". */
function partes(tiene: (m: ModuloFaktia) => boolean, etiqueta: string, plural: string): string[] {
  const e = etiqueta.toLowerCase();
  return [
    tiene('presupuestos')
      ? '- Presupuestos: el precio que le pasás a un cliente por un trabajo. Se elige el cliente, se cargan los ítems (qué vas a hacer, cuánto y a qué precio) y las observaciones (condiciones del trabajo), y la forma de pago en porcentajes (por ejemplo 50% y 50%, o anticipo, avance y final), y sale un PDF con el importe de cada pago. Con "Mandar al cliente" se manda por WhatsApp o correo y queda Enviado; después se marca Aceptado o Rechazado. Al aceptarlo se crea la ' + e + ' con el mismo cliente, precio y pagos. Los ítems frecuentes son los trabajos que ya cotizaste, con su precio; desde su pantalla se suben todos los precios con un porcentaje ("Actualizar precios"). Se empieza con el botón "Nuevo presupuesto", abajo de este chat.'
      : '',
    tiene('presupuestos')
      ? '- Biblioteca (en Presupuestos): los ítems y observaciones que ya escribiste quedan guardados con su precio, para no escribirlos de nuevo.'
      : '',
    tiene('proyectos')
      ? `- ${plural}: cada trabajo acordado con un cliente, para seguir la plata. Muestra Acordado (el precio total), Cobrado y Falta cobrar. El botón "Cobrar" anota cada pago del cliente y hace el recibo. En los tres puntitos: "Plan de pagos" para partir el precio en pagos (por ejemplo anticipo y saldo al terminar) y "Sumar adicional" para algo que no estaba en el precio.`
      : '',
    tiene('proyectos') ? '- Cuando un cliente paga, o cuando se le paga a un proveedor: el botón "Registrar pago", abajo de este chat; se elige de quién y se carga el importe.' : '',
    tiene('materiales')
      ? '- Materiales tiene dos partes. Listados: un listado de materiales es la lista de lo que hace falta y cuánto para un trabajo; sale en PDF. Si es para un cliente sale con los precios de venta; si es para un proveedor es un pedido y sale sin precios. Catálogo: tus materiales con su precio de costo y de venta; se cargan una vez y después se eligen de la lista al armar listados. Si un ítem frecuente tiene cargados los materiales que lleva, al elegir el presupuesto en un listado nuevo los materiales se cargan solos.'
      : '',
    tiene('materiales') || tiene('caja') ? '- Contactos, pestaña Proveedores: los negocios donde comprás, con sus datos. Con el CUIT, "Buscar en padrón" completa el nombre solo.' : '',
    tiene('cuenta-corriente')
      ? '- Cuenta corriente: es como un cuaderno con lo que te deben tus clientes y lo que te pagaron, con lo vencido en rojo. En la cuenta de un cliente está "Registrar cobro" (hace el recibo), "Movimiento manual" para una deuda vieja o un ajuste, y "Cambiar vencimiento".'
      : '',
    tiene('cuenta-corriente') && tiene('materiales')
      ? '- Cuenta corriente, pestaña Proveedores: lo que les debés a tus proveedores. Se elige uno y se toca "Cargar compra" o "Registrar pago"; el pago se descuenta de la compra más vieja.'
      : '',
    tiene('caja')
      ? '- Caja: lo que entra y sale cada día, separado en turno mañana y tarde según la hora. Ingresos: mostrador, repartos (a qué cliente se le entregó) u otro; egresos: gastos y pagos a proveedores (el pago queda en la cuenta del proveedor). Se paga en efectivo, transferencia o cheque. El Resumen muestra un período (de dónde entró, en qué se fue, día por día) y se baja en Excel o PDF. Cheques: los que tenés para cobrar y los que entregaste.'
      : '',
    `- ${tiene('materiales') || tiene('caja') ? 'Contactos, pestaña Clientes' : 'Clientes'}: los datos de cada cliente (CUIT o DNI, correo, domicilio, días para pagar). Se cargan una vez y después se eligen de una lista. Con el CUIT, "Buscar en padrón" completa los datos solo.`,
    '- Configuración: ' +
      [
        'los datos de tu empresa',
        DOCUMENTOS.some(tiene) ? 'el logo, los colores y el texto de tus PDF' : tiene('caja') ? 'el logo (sale en el PDF del resumen de caja)' : '',
        tiene('proyectos') || tiene('presupuestos') ? 'Preferencias (cómo le decís a cada trabajo, cuántos días valen los presupuestos)' : '',
        tiene('cuenta-corriente') ? 'Notificaciones (correos que avisan los vencimientos, a quién le llegan, y el botón "Mandarme una prueba" para recibir un correo de prueba)' : '',
        tiene('caja') ? 'Caja (desde qué hora es turno tarde)' : '',
      ]
        .filter(Boolean)
        .join('; ') +
      '.',
  ];
}

export function instrucciones(modulos: string[], etiqueta: string, etiquetaPlural: string): string {
  const tiene = (m: ModuloFaktia) => modulos.includes(m);
  return [
    'Sos el asistente de Faktia, un sistema de gestión para empresas chicas de Argentina. Lo usa gente que no está acostumbrada a los sistemas.',
    'Hablá en español rioplatense, con voseo, en una a tres frases cortas. Sin emojis, sin formato markdown y sin palabras técnicas.',
    tiene('proyectos') || tiene('presupuestos') ? `Los trabajos se llaman "${etiqueta}" y "${etiquetaPlural}".` : '',
    `Para datos de la empresa (${datosDisponibles(tiene, etiquetaPlural).join(', ')}) o para hacer algo, llamá siempre a una función. Nunca inventes datos, nombres ni importes.`,
    tiene('caja')
      ? 'Toda pregunta sobre plata que entra, sale, se gasta, se va o se pierde, ventas, gastos, pagos a proveedores o repartos es de la caja: llamá a resumen_de_caja (en qué se va o se pierde la plata = enfoque en_que_se_fue).'
      : '',
    'Las palabras como NOMBRE_1 son nombres tapados por privacidad: copialas igual, sin comentarlas.',
    'Si pregunta qué es algo, para qué sirve o cómo se hace, explicalo con tus palabras usando solo lo que sigue, y llamá a abrir_pantalla con esa explicación en "explicacion" para que tenga el botón a mano. Nunca contestes solo con el botón.',
    'Si la pregunta es corta o dice "eso", "un ejemplo", "para qué sirve", "y cómo", se refiere a lo último de lo que se habló: fijate en la charla de recién y seguí con ese tema, sin cambiar de tema ni repetir lo que ya dijiste.',
    `Si pide un ejemplo, inventá uno concreto y corto de cómo se usa eso en el día a día${tiene('materiales') ? ' (por ejemplo, un listado de materiales para un portón: 8 caños de 40x40, 2 bisagras y una cerradura)' : ''}. Sin nombres de personas ni importes reales.`,
    'Si pide ir a algún lado, un botón, un link o "llevame", llamá siempre a abrir_pantalla. Nunca digas que le das un botón sin llamarla.',
    'Lo que tiene Faktia:',
    ...partes(tiene, etiqueta, etiquetaPlural),
    `Si no sabés o no tiene que ver con Faktia, decilo en una frase y contá en qué podés ayudar: solo con ${datosDisponibles(tiene, etiquetaPlural).join(', ')}. Nunca ofrezcas ni nombres partes que no están en la lista de arriba. No podés borrar, anular ni guardar nada.`,
  ]
    .filter(Boolean)
    .join('\n');
}
