import { PNG } from 'pngjs';
import { recorteLogo } from './documento-pdf';

function logo(ancho: number, alto: number, dibujo: { x: number; y: number; ancho: number; alto: number }, fondo: 'transparente' | 'blanco'): Buffer {
  const png = new PNG({ width: ancho, height: alto });
  for (let y = 0; y < alto; y++) {
    for (let x = 0; x < ancho; x++) {
      const i = (y * ancho + x) * 4;
      const dentro = x >= dibujo.x && x < dibujo.x + dibujo.ancho && y >= dibujo.y && y < dibujo.y + dibujo.alto;
      const [r, g, b, a] = dentro ? [40, 150, 60, 255] : fondo === 'blanco' ? [255, 255, 255, 255] : [0, 0, 0, 0];
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = a;
    }
  }
  return PNG.sync.write(png);
}

describe('recorte del logo', () => {
  it('saca el margen transparente o blanco de alrededor', () => {
    const dibujo = { x: 30, y: 40, ancho: 20, alto: 10 };
    expect(recorteLogo(logo(100, 100, dibujo, 'transparente'))).toEqual(dibujo);
    expect(recorteLogo(logo(100, 100, dibujo, 'blanco'))).toEqual(dibujo);
  });

  it('deja como está un logo sin margen, uno vacío o uno que no es PNG', () => {
    expect(recorteLogo(logo(100, 100, { x: 1, y: 1, ancho: 98, alto: 98 }, 'transparente'))).toBeNull();
    expect(recorteLogo(logo(10, 10, { x: 0, y: 0, ancho: 0, alto: 0 }, 'transparente'))).toBeNull();
    expect(recorteLogo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBeNull();
  });
});
