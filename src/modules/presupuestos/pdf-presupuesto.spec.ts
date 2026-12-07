import { observacionParaPdf } from './pdf-presupuesto';

describe('observaciones en el PDF del presupuesto', () => {
  it('sin formato: texto plano con el valor completado', () => {
    expect(observacionParaPdf({ texto: 'Plazo de obra: {valor}.', valor: '120 días hábiles' })).toBe('Plazo de obra: 120 días hábiles.');
  });

  it('con formato en el texto o en el valor: un párrafo con sus tramos', () => {
    expect(observacionParaPdf({ texto: 'La cotización adjunta <span class="c-rojo"><b>NO</b></span> incluye IVA 21% & materiales.' })).toEqual([
      [
        { texto: 'La cotización adjunta ' },
        { texto: 'NO', negrita: true, colorHex: '#a3352b' },
        { texto: ' incluye IVA 21% & materiales.' },
      ],
    ]);
    expect(observacionParaPdf({ texto: 'Plazo de obra: {valor} (una vez confirmado).', valor: '<b>120 días hábiles</b>' })).toEqual([
      [{ texto: 'Plazo de obra: ' }, { texto: '120 días hábiles', negrita: true }, { texto: ' (una vez confirmado).' }],
    ]);
  });
});
