/**
 * Orden alfabético en castellano: sin distinguir mayúsculas ni acentos, y con
 * los números por su valor ("Caño 2" antes que "Caño 10").
 */
const COLLATOR = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

export function ordenarPorNombre<T extends { nombre: string }>(lista: T[]): T[] {
  return [...lista].sort((a, b) => COLLATOR.compare(a.nombre, b.nombre));
}
