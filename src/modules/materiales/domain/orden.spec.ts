import { ordenarPorNombre } from './orden';

describe('ordenarPorNombre', () => {
  const nombres = (l: Array<{ nombre: string }>) => l.map((m) => m.nombre);

  it('ordena alfabéticamente sin importar mayúsculas ni acentos', () => {
    const lista = [{ nombre: 'tornillo' }, { nombre: 'Ángulo 1"' }, { nombre: 'bisagra' }, { nombre: 'Chapa' }];
    expect(nombres(ordenarPorNombre(lista))).toEqual(['Ángulo 1"', 'bisagra', 'Chapa', 'tornillo']);
  });

  it('compara los números por su valor', () => {
    expect(nombres(ordenarPorNombre([{ nombre: 'Caño 10' }, { nombre: 'Caño 2' }]))).toEqual(['Caño 2', 'Caño 10']);
  });

  it('no cambia la lista original', () => {
    const lista = [{ nombre: 'b' }, { nombre: 'a' }];
    ordenarPorNombre(lista);
    expect(nombres(lista)).toEqual(['b', 'a']);
  });
});
