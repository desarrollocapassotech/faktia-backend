/**
 * El plan gratuito de Gemini usa lo que recibe para mejorar sus productos y lo pueden leer personas.
 * Por eso, antes de mandar una pregunta, los nombres de clientes, proveedores y obras de la empresa se
 * cambian por marcas (NOMBRE_1) y se tapan CUIT, correos y teléfonos. La respuesta vuelve con las
 * marcas y acá se deshacen. Un nombre que no está cargado en la empresa no se puede reconocer.
 */
export interface TextoOculto {
  textos: string[];
  /** Marca → lo que había escrito la persona. */
  marcas: Map<string, string>;
}

const normalizar = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Las palabras; las medidas se separan para que "40x40" encuentre "40 x 40". */
const separar = (t: string) => normalizar(t).replace(/(\d)x(?=\d)/g, '$1 x ').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Palabras de todos los días y del sistema: si están en un nombre ("Obra Portón de Juan"), no lo identifican. */
const COMUNES = new Set(
  (
    'de del la las los el lo al un una unos unas y e o a en con sin por para que se su sus mi mis me te le les es son hay no si ' +
    'cuanto cuanta cuantos cuantas cual cuales quien quienes como donde cuando esta este estos estas tengo tiene debe deben debo dio dieron pago pagaron pague plata mil millon millones pesos dolares ' +
    'cliente clientes proveedor proveedores obra obras proyecto proyectos trabajo trabajos presupuesto presupuestos material materiales cuenta corriente entrega entregas recibo recibos factura facturas ' +
    'nuevo nueva nuevos nuevas abrir ver mostrar mostrame registrar cargar crear hacer buscar vencido vencida vencidos vencidas pendiente pendientes total saldo precio precios costo hoy ayer mes semana ano ' +
    'casa galpon galpones techo techos techado porton portones reja rejas puerta puertas ventana ventanas escalera escaleras estructura estructuras metalica metalicas tinglado baranda barandas cerco quincho local oficina deposito taller herreria hierro hierros acero chapa chapas cano canos perfil perfiles ' +
    'sa srl sas sociedad anonima empresa cooperativa limitada ltda hnos hermanos hijos'
  ).split(' '),
);
/** Van adentro de un nombre, pero no lo empiezan ni lo terminan. */
const ENLACES = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);
/** No sirven para buscar: están en cualquier nombre. */
const SIN_PESO = new Set([...ENLACES, 'el', 'un', 'una', 'al', 'en', 'sa', 'srl']);

const esPropia = (p: string) => p.length >= 3 && !COMUNES.has(p) && !/^\d+$/.test(p);

/** Si todas las palabras buscadas están en alguno de los textos (por el comienzo: "herr" encuentra "Herrería"). */
export function coincide(buscado: string, ...textos: Array<string | null | undefined>): boolean {
  const palabras = separar(buscado).filter((p) => p.length >= 2 && !SIN_PESO.has(p));
  if (!palabras.length) return false;
  const propias = separar(textos.filter(Boolean).join(' '));
  return palabras.every((b) => propias.some((p) => p.startsWith(b)));
}

const PRIVADOS = [
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, // correos
  /\b\d{2}[-\s.]?\d{8}[-\s.]?\d\b/g, // CUIT
  /\+?\(?\d{2,5}\)?(?:[\s-]\d{2,5}){2,4}\b/g, // teléfonos con separadores
];

export function ocultar(textos: string[], nombres: string[]): TextoOculto {
  const propias = new Set(nombres.flatMap(separar).filter(esPropia));
  const marcas = new Map<string, string>();
  const porTexto = new Map<string, string>();
  const marcar = (original: string) => {
    const clave = normalizar(original);
    let marca = porTexto.get(clave);
    if (!marca) {
      marca = `NOMBRE_${marcas.size + 1}`;
      porTexto.set(clave, marca);
      marcas.set(marca, original);
    }
    return marca;
  };
  const uno = (texto: string) => {
    let limpio = texto;
    for (const re of PRIVADOS) limpio = limpio.replace(re, '[dato privado]');
    // Palabras (impares) y separadores (pares): un nombre es una seguidilla de palabras propias, con enlaces en el medio.
    const partes = limpio.split(/([\p{L}\p{N}\p{M}]+)/u);
    let salida = '';
    for (let i = 0; i < partes.length; i++) {
      if (i % 2 === 0 || !propias.has(normalizar(partes[i]))) {
        salida += partes[i];
        continue;
      }
      let fin = i;
      for (let j = i + 2; j < partes.length && /^[ .]+$/.test(partes[j - 1]); j += 2) {
        const p = normalizar(partes[j]);
        if (propias.has(p)) fin = j;
        else if (!ENLACES.has(p)) break;
      }
      salida += marcar(partes.slice(i, fin + 1).join(''));
      i = fin;
    }
    return salida;
  };
  return { textos: textos.map(uno), marcas };
}

export function mostrar(texto: string, marcas: Map<string, string>): string {
  return texto.replace(/NOMBRE_\d+/g, (m) => marcas.get(m) ?? m);
}
