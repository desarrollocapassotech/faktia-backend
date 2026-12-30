// Qué ítems de un presupuesto se suman solos a la biblioteca, sin repetir lo que ya está.
import Decimal from 'decimal.js';
import { textoPlano } from './formato';
import { cantidadNumerica } from './presupuesto';

/**
 * Precio subido (o bajado) un porcentaje. Un precio sin centavos queda sin centavos, para que los
 * presupuestos no se llenen de importes como $ 12.345,67.
 */
export function aumentarPrecio(importe: Decimal.Value, porcentaje: Decimal.Value): string {
  const actual = new Decimal(importe);
  const nuevo = actual.times(new Decimal(100).plus(porcentaje)).div(100);
  return nuevo.toDecimalPlaces(actual.isInteger() ? 0 : 2, Decimal.ROUND_HALF_UP).toFixed(2);
}

const LARGO_TITULO = 60;

export interface ItemUsado {
  descripcion: string;
  importeUnitario?: string | null;
}
export interface ItemGuardado {
  id: string;
  titulo: string;
  descripcion: string;
  importeUnitario: string | null;
  moneda: string;
}

/** Para comparar descripciones: sin formato, mayúsculas, acentos, puntuación ni espacios de más. */
export function claveDescripcion(html: string): string {
  return claveTexto(textoPlano(html));
}

function claveTexto(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Nombre interno (único por empresa, no se muestra): el primer renglón, cortado en una palabra entera. */
export function tituloDesdeDescripcion(html: string): string {
  const renglon = (textoPlano(html).split('\n')[0] ?? '').replace(/\s+/g, ' ').trim();
  if (renglon.length <= LARGO_TITULO) return renglon.replace(/[\s.,;:]+$/, '');
  const corte = renglon.slice(0, LARGO_TITULO);
  const espacio = corte.lastIndexOf(' ');
  return `${(espacio > 20 ? corte.slice(0, espacio) : corte).replace(/[\s.,;:]+$/, '')}…`;
}

const mismoImporte = (a: string | null | undefined, b: string | null | undefined) => (a == null || b == null ? a == b : new Decimal(a).eq(b));

/**
 * Qué cambia en la biblioteca al guardar un presupuesto:
 * - `nuevos`: descripciones que no estaban (ni se repiten entre sí);
 * - `precios`: ítems que ya estaban y ahora se cotizaron con otro importe unitario (queda el último).
 * `anteriores` son los renglones que ya tenía el presupuesto: los que siguen igual no tocan nada, así lo
 * que se quitó a mano de la biblioteca no vuelve al guardar de nuevo.
 */
export function cambiosBiblioteca(p: { items: ItemUsado[]; moneda: string; existentes: ItemGuardado[]; anteriores?: ItemUsado[] }): {
  nuevos: Array<{ titulo: string; descripcion: string; importeUnitario: string | null }>;
  precios: Array<{ id: string; importeUnitario: string }>;
} {
  const guardados = new Map(p.existentes.map((e) => [claveDescripcion(e.descripcion), e]));
  const previos = new Map((p.anteriores ?? []).map((a) => [claveDescripcion(a.descripcion), a]));
  const titulos = new Set(p.existentes.map((e) => claveTexto(e.titulo)));
  const vistos = new Set<string>();
  const nuevos: Array<{ titulo: string; descripcion: string; importeUnitario: string | null }> = [];
  const precios: Array<{ id: string; importeUnitario: string }> = [];
  for (const { descripcion, importeUnitario = null } of p.items) {
    const clave = claveDescripcion(descripcion);
    if (clave.length < 3 || vistos.has(clave)) continue;
    vistos.add(clave);
    const previo = previos.get(clave);
    if (previo && mismoImporte(previo.importeUnitario, importeUnitario)) continue;
    const guardado = guardados.get(clave);
    if (guardado) {
      if (importeUnitario != null && (guardado.moneda !== p.moneda || !mismoImporte(guardado.importeUnitario, importeUnitario))) precios.push({ id: guardado.id, importeUnitario });
      continue;
    }
    if (previo) continue;
    const base = tituloDesdeDescripcion(descripcion);
    let titulo = base;
    for (let n = 2; titulos.has(claveTexto(titulo)); n++) titulo = `${base} (${n})`;
    titulos.add(claveTexto(titulo));
    nuevos.push({ titulo, descripcion, importeUnitario });
  }
  return { nuevos, precios };
}

/** Material de la receta de un ítem frecuente: cuánto lleva cada unidad del ítem. */
export interface ParteReceta {
  materialId: string;
  cantidad: string;
}

/**
 * Materiales de un presupuesto: cada ítem que coincide con un frecuente con receta suma su receta por su
 * cantidad ("2 x 3,5" son 7). Se juntan por material, en el orden en que aparecen.
 */
export function materialesDeItems(items: Array<{ cantidad: string | null; descripcion: string }>, frecuentes: Array<{ descripcion: string; receta: ParteReceta[] }>): ParteReceta[] {
  const recetas = new Map(frecuentes.filter((f) => f.receta.length).map((f) => [claveDescripcion(f.descripcion), f.receta]));
  const total = new Map<string, Decimal>();
  for (const item of items) {
    const receta = recetas.get(claveDescripcion(item.descripcion));
    if (!receta) continue;
    const veces = cantidadNumerica(item.cantidad);
    for (const r of receta) total.set(r.materialId, (total.get(r.materialId) ?? new Decimal(0)).plus(new Decimal(r.cantidad).times(veces)));
  }
  return [...total].map(([materialId, cantidad]) => ({ materialId, cantidad: cantidad.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toString() }));
}
