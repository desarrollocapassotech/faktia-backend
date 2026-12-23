/**
 * Qué tan difícil es entender la pregunta. No mira los datos: solo decide cuánto tiene que pensar el
 * modelo (y, si está configurado, si conviene uno más capaz).
 *
 * - simple: una pregunta directa ("¿cuánto entró hoy?", "abrime clientes").
 * - compleja: varias cosas a la vez, comparaciones, el "por qué" de algo, o una repregunta que solo se
 *   entiende con lo que se habló antes ("¿y ayer?").
 */
export type Complejidad = 'simple' | 'compleja';

const LARGA = 140;
const SENALES = [
  /\bcompar/,
  /\bdiferencia/,
  /\bpor ?qu[eé](?![a-z])/,
  /\bc[oó]mo (hago|puedo|se hace|funciona)/,
  /\bexplic/,
  /\bconviene\b/,
  /\bm[aá]s que\b|\bmenos que\b/,
  /\by (tambi[eé]n|adem[aá]s)\b/,
  /\bentre\b.*\by\b/,
];
/** Repreguntas cortas que dependen de la anterior: "¿y ayer?", "¿y el mes pasado?", "¿y a él?". */
const REPREGUNTA = /^\s*¿?\s*(y|e|pero|entonces|tambi[eé]n)\b/;

export function complejidad(pregunta: string, hayAnteriores: boolean): Complejidad {
  const t = pregunta.toLowerCase();
  if (t.length > LARGA) return 'compleja';
  if ((t.match(/\?/g) ?? []).length > 1) return 'compleja';
  if (SENALES.some((r) => r.test(t))) return 'compleja';
  if (hayAnteriores && REPREGUNTA.test(t)) return 'compleja';
  return 'simple';
}
