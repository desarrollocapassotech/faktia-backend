import { lookup as dnsLookup, type LookupAddress } from 'dns';
import { get as httpGet, type IncomingMessage } from 'http';
import { get as httpsGet } from 'https';
import { isIP } from 'net';

/** Lo que se acepta: fotos comunes. El frontend la achica a JPG antes de guardarla. */
export type MimeImagenWeb = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

const MAX_BYTES = 5 * 1024 * 1024;
const TIEMPO_MS = 10_000;
const MAX_REDIRECCIONES = 3;

export class ImagenWebError extends Error {}

/** PNG, JPG, WebP o GIF por la firma del archivo. */
export function mimeImagenWeb(b: Buffer): MimeImagenWeb | null {
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length > 6 && b.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  return null;
}

/** Direcciones que no son de internet (red local, loopback, nube): no se piden, para no exponer la red del servidor. */
export function esDireccionPrivada(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x.startsWith('::ffff:')) return esDireccionPrivada(x.slice(7));
    return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe8') || x.startsWith('fe9') || x.startsWith('fea') || x.startsWith('feb') || x.startsWith('ff');
  }
  return true;
}

/** Resuelve el nombre y rechaza las direcciones privadas en la misma conexión (sin hueco entre chequear y conectar). */
function lookupSeguro(host: string, opciones: object, cb: (err: Error | null, address: string | LookupAddress[], family?: number) => void) {
  dnsLookup(host, { ...opciones, all: true }, (err, direcciones) => {
    if (err) return cb(err, '');
    const lista = direcciones as LookupAddress[];
    if (!lista.length || lista.some((d) => esDireccionPrivada(d.address))) return cb(new ImagenWebError('Esa dirección no es de internet.'), '');
    const pideTodas = (opciones as { all?: boolean }).all;
    if (pideTodas) return cb(null, lista);
    cb(null, lista[0].address, lista[0].family);
  });
}

/**
 * Baja una imagen de una dirección web para la foto de un material: solo http/https, sin direcciones
 * privadas, hasta 5 MB y 10 segundos, y tiene que ser una imagen de verdad (por su firma).
 */
export async function traerImagen(direccion: string, redirecciones = 0): Promise<{ imagen: Buffer; mime: MimeImagenWeb }> {
  let url: URL;
  try {
    url = new URL(direccion);
  } catch {
    throw new ImagenWebError('La dirección no es válida.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ImagenWebError('La dirección tiene que empezar con http o https.');
  if (url.username || url.password) throw new ImagenWebError('La dirección no es válida.');
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) && esDireccionPrivada(url.hostname.replace(/^\[|\]$/g, ''))) throw new ImagenWebError('Esa dirección no es de internet.');

  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const get = url.protocol === 'https:' ? httpsGet : httpGet;
    const req = get(url, { lookup: lookupSeguro as never, timeout: TIEMPO_MS, headers: { 'User-Agent': 'Faktia/1.0 (fotos de materiales)', Accept: 'image/*' } }, resolve);
    req.on('timeout', () => req.destroy(new ImagenWebError('La página tardó demasiado en responder.')));
    req.on('error', reject);
  }).catch((err: unknown) => {
    throw err instanceof ImagenWebError ? err : new ImagenWebError('No pudimos abrir esa dirección.');
  });

  const status = res.statusCode ?? 0;
  if (status >= 300 && status < 400 && res.headers.location) {
    res.resume();
    if (redirecciones >= MAX_REDIRECCIONES) throw new ImagenWebError('La dirección redirige demasiadas veces.');
    return traerImagen(new URL(res.headers.location, url).toString(), redirecciones + 1);
  }
  if (status !== 200) {
    res.resume();
    throw new ImagenWebError(status === 404 ? 'No hay nada en esa dirección.' : 'No pudimos traer la imagen de esa dirección.');
  }
  const largo = Number(res.headers['content-length'] ?? 0);
  if (largo > MAX_BYTES) {
    res.destroy();
    throw new ImagenWebError('La imagen pesa más de 5 MB.');
  }
  const partes: Buffer[] = [];
  let total = 0;
  const imagen = await new Promise<Buffer>((resolve, reject) => {
    const reloj = setTimeout(() => res.destroy(new ImagenWebError('La imagen tardó demasiado en bajar.')), TIEMPO_MS);
    res.on('data', (b: Buffer) => {
      total += b.length;
      if (total > MAX_BYTES) res.destroy(new ImagenWebError('La imagen pesa más de 5 MB.'));
      else partes.push(b);
    });
    res.on('end', () => {
      clearTimeout(reloj);
      resolve(Buffer.concat(partes));
    });
    res.on('error', (err) => {
      clearTimeout(reloj);
      reject(err instanceof ImagenWebError ? err : new ImagenWebError('No pudimos traer la imagen de esa dirección.'));
    });
  });
  const mime = mimeImagenWeb(imagen);
  if (!mime) throw new ImagenWebError('Esa dirección no es una imagen. Copiá la dirección de la imagen (clic derecho, "Copiar dirección de la imagen").');
  return { imagen, mime };
}
