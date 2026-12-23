import { leerConsumo } from '../claude.client';
import { inicioDelMes } from '../modelo-ia.service';
import { complejidad } from './complejidad';

describe('complejidad de la pregunta', () => {
  it('lo directo es simple', () => {
    expect(complejidad('¿Cuánto entró hoy?', false)).toBe('simple');
    expect(complejidad('abrime clientes', false)).toBe('simple');
  });

  it('comparaciones, varias preguntas o el por qué son complejas', () => {
    expect(complejidad('Compará lo que entró esta semana con la pasada', false)).toBe('compleja');
    expect(complejidad('¿Cuánto entró hoy? ¿Y en qué se fue?', false)).toBe('compleja');
    expect(complejidad('¿Por qué me da distinto el turno tarde?', false)).toBe('compleja');
    expect(complejidad('a'.repeat(200), false)).toBe('compleja');
  });

  it('una repregunta corta es compleja solo si hay conversación antes', () => {
    expect(complejidad('¿y ayer?', true)).toBe('compleja');
    expect(complejidad('¿y ayer?', false)).toBe('simple');
  });
});

describe('costo de una consulta a Claude', () => {
  it('cuenta entrada, salida y caché con el precio del modelo', () => {
    // 1000 de entrada + 10000 leídos de caché (= 1000) → 2000 × 0,10 / 1M = 0,0002; 200 de salida × 0,50 / 1M = 0,0001.
    const c = leerConsumo('claude-haiku-5-5', { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 10000 });
    expect(c).toEqual({ proveedor: 'claude', modelo: 'claude-haiku-5-5', tokensEntrada: 11000, tokensSalida: 200, costoUsd: '0.000300' });
  });
});

describe('inicio del mes en hora argentina', () => {
  it('el 1° a la madrugada todavía es el mes anterior en UTC', () => {
    expect(inicioDelMes(new Date('2027-01-01T02:00:00Z')).toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(inicioDelMes(new Date('2027-01-01T04:00:00Z')).toISOString()).toBe('2027-01-01T03:00:00.000Z');
  });
});
