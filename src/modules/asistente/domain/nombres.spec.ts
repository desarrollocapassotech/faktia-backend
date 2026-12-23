import { contexto, herramientasDe, instrucciones, pantallaNombrada, pantallasDe, temaValido } from './herramientas';
import { coincide, mostrar, ocultar } from './nombres';
import { leerInteraccion } from '../gemini.client';

const NOMBRES = ['Juan Pérez', 'La Agrícola Regional Cooperativa Limitada', 'Hierros del Sur SA', 'Galpón Costa Doll'];

describe('ocultar', () => {
  const uno = (t: string) => ocultar([t], NOMBRES).textos[0];

  it('tapa los nombres cargados y deja el resto de la frase', () => {
    expect(uno('¿Cuánto me debe Juan Pérez?')).toBe('¿Cuánto me debe NOMBRE_1?');
    expect(uno('juan me dio 200 mil por el portón')).toBe('NOMBRE_1 me dio 200 mil por el portón');
    expect(uno('cuánto debe la agricola regional')).toBe('cuánto debe la NOMBRE_1');
    expect(uno('abrí el galpón costa doll')).toBe('abrí el galpón NOMBRE_1');
  });

  it('no confunde palabras comunes con nombres', () => {
    expect(uno('precio del hierro para el galpón')).toBe('precio del hierro para el galpón');
  });

  it('usa la misma marca para el mismo nombre en toda la charla y la deshace', () => {
    const { textos, marcas } = ocultar(['¿Cuánto debe Juan?', '¿y la regional?', 'abrí la de JUAN'], NOMBRES);
    expect(textos).toEqual(['¿Cuánto debe NOMBRE_1?', '¿y la NOMBRE_2?', 'abrí la de NOMBRE_1']);
    expect(mostrar('NOMBRE_2 y NOMBRE_1, NOMBRE_9', marcas)).toBe('regional y Juan, NOMBRE_9');
  });

  it('tapa CUIT, correos y teléfonos, pero no los importes', () => {
    expect(uno('cargá a Pedro, 20-12345678-6, pedro@ejemplo.com, 343 455 1234')).toBe('cargá a Pedro, [dato privado], [dato privado], [dato privado]');
    expect(uno('me pagaron 1.500.000 pesos')).toBe('me pagaron 1.500.000 pesos');
  });
});

describe('coincide', () => {
  it('busca por el comienzo de cada palabra, sin acentos', () => {
    expect(coincide('agri regional', NOMBRES[1])).toBe(true);
    expect(coincide('portón de Pérez', 'Porton corredizo', 'Juan Pérez')).toBe(true);
    expect(coincide('Gómez', 'Juan Pérez')).toBe(false);
    expect(coincide('la', NOMBRES[1])).toBe(false);
    expect(coincide('caño 40x40', 'Caño 40 x 40')).toBe(true);
    expect(coincide('caño 40 x 40', 'Caño 40x40x1,6')).toBe(true);
  });
});

describe('herramientas', () => {
  it('cada empresa tiene solo las de sus módulos', () => {
    expect(herramientasDe([]).map((h) => h.name)).toEqual(['buscar_cliente', 'abrir_pantalla']);
    expect(herramientasDe(['cuenta-corriente']).map((h) => h.name)).not.toContain('deudas_a_proveedores');
    expect(pantallasDe(['presupuestos'])).not.toContain('nueva_factura');
    expect(pantallasDe(['recibos'])).toContain('nuevo_recibo');
    expect(herramientasDe(['caja']).map((h) => h.name)).toContain('resumen_de_caja');
    expect(herramientasDe(['presupuestos']).map((h) => h.name)).not.toContain('resumen_de_caja');
    expect(pantallasDe(['caja'])).toEqual(expect.arrayContaining(['caja_del_dia', 'resumen_de_caja', 'cheques']));
    expect(pantallasDe([])).not.toContain('caja_del_dia');
    // Solo caja: no nombra ni ofrece partes que la empresa no tiene.
    const soloCaja = instrucciones(['caja'], 'Proyecto', 'Proyectos');
    expect(soloCaja).toContain('resumen_de_caja');
    expect(soloCaja).not.toMatch(/presupuesto|Proyecto|materiales|te deben/i);
    expect(pantallasDe(['recibos', 'proyectos'])).not.toContain('nuevo_recibo');
  });
});

describe('leerInteraccion', () => {
  it('lee la función pedida o el texto', () => {
    expect(leerInteraccion({ steps: [{ type: 'thought' }, { type: 'function_call', name: 'x', arguments: { a: 1 } }] })).toEqual({ texto: '', llamada: { nombre: 'x', argumentos: { a: 1 } } });
    expect(leerInteraccion({ steps: [{ type: 'model_output', content: [{ type: 'text', text: ' Hola ' }] }] })).toEqual({ texto: 'Hola', llamada: null });
    expect(leerInteraccion({})).toEqual({ texto: '', llamada: null });
  });
});

describe('leerInteraccion con lo que pensó el modelo', () => {
  it('se queda con el último párrafo si vienen muchos', () => {
    const text = 'Pienso que pide un ejemplo.\nDebo dar uno corto.\nVerificando reglas.\nPor ejemplo, para una reja anotás diez planchuelas.';
    expect(leerInteraccion({ steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] }).texto).toBe('Por ejemplo, para una reja anotás diez planchuelas.');
  });
});

describe('temas y contexto', () => {
  it('solo acepta funciones y pantallas que la empresa tiene', () => {
    expect(temaValido('catalogo_de_materiales', ['materiales'])).toBe(true);
    expect(temaValido('catalogo_de_materiales', [])).toBe(false);
    expect(temaValido('abrir_pantalla', ['materiales'])).toBe(false);
    expect(temaValido('Juan debe $ 100', ['materiales'])).toBe(false);
  });

  it('arma la charla con el tema y lo que escribió la IA', () => {
    const t = contexto(['materiales', 'cuánto me debe NOMBRE_1'], ['catalogo_de_materiales', 'deudas_de_clientes'], ['Sirve para tus precios.', ''], 'para qué sirve?');
    expect(t).toContain('Se le mostró: la pantalla catalogo de materiales ("Ver catálogo")');
    expect(t).toContain('Le contestaste: Sirve para tus precios.');
    expect(t).toContain('Se le mostró: deudas de clientes');
    expect(t.endsWith('Pregunta de ahora: para qué sirve?')).toBe(true);
    expect(contexto([], [], [], 'hola')).toBe('hola');
  });
});

describe('pantallaNombrada', () => {
  const M = ['cuenta-corriente', 'proyectos', 'presupuestos', 'materiales'];
  it('agrega el botón que la IA prometió', () => {
    expect(pantallaNombrada('dame el boton de la config', 'Acá tenés el botón para entrar a la configuración de tu empresa.', M)).toBe('configuracion');
    expect(pantallaNombrada('mandame un email de prueba', 'Eso lo hacés desde acá, en notificaciones.', M)).toBe('notificaciones');
    expect(pantallaNombrada('llevame a los listados', 'Dale.', M)).toBe('listados_de_materiales');
  });
  it('no inventa botones si nadie los pidió', () => {
    expect(pantallaNombrada('¿quién ganó el mundial?', 'No sé, solo ayudo con Faktia.', M)).toBeNull();
    expect(pantallaNombrada('dame el botón de las notificaciones', 'Tomá.', ['proyectos'])).toBeNull();
  });
});
