import { aumentarPrecio, cambiosBiblioteca, materialesDeItems, claveDescripcion, tituloDesdeDescripcion, type ItemGuardado } from './biblioteca';

const guardado = (x: Partial<ItemGuardado>): ItemGuardado => ({ id: 'a', titulo: 'Rejas', descripcion: '<p><b>Rejas</b> de hierro.</p>', importeUnitario: '1000.00', moneda: 'ARS', ...x });

describe('biblioteca: ítems que se guardan solos', () => {
  it('la comparación ignora formato, mayúsculas, acentos, puntuación y espacios', () => {
    expect(claveDescripcion('<p><b>Portón</b>  corredizo, de 4 x 2.</p>')).toBe(claveDescripcion('PORTON corredizo de 4 x 2'));
    expect(claveDescripcion('<p>Portón de 4 x 2</p>')).not.toBe(claveDescripcion('<p>Portón de 4 x 3</p>'));
  });

  it('no suma lo que ya está ni lo repetido dentro del mismo presupuesto', () => {
    const r = cambiosBiblioteca({
      moneda: 'ARS',
      existentes: [guardado({})],
      items: [{ descripcion: '<p>rejas de hierro</p>', importeUnitario: '1000' }, { descripcion: '<p>Escalera caracol</p>', importeUnitario: '50' }, { descripcion: '<p><b>Escalera</b> caracol.</p>' }],
    });
    expect(r).toEqual({ nuevos: [{ titulo: 'Escalera caracol', descripcion: '<p>Escalera caracol</p>', importeUnitario: '50' }], precios: [] });
  });

  it('si ya estaba y cambió el importe unitario o la moneda, queda el último; sin importe no se borra', () => {
    const con = (importeUnitario: string | null, moneda = 'ARS') => cambiosBiblioteca({ moneda, existentes: [guardado({})], items: [{ descripcion: 'Rejas de hierro', importeUnitario }] }).precios;
    expect(con('1200')).toEqual([{ id: 'a', importeUnitario: '1200' }]);
    expect(con('1000', 'USD')).toEqual([{ id: 'a', importeUnitario: '1000' }]);
    expect(con(null)).toEqual([]);
  });

  it('al editar, un renglón que no cambió no vuelve a la biblioteca', () => {
    const anteriores = [{ descripcion: 'Rejas de hierro', importeUnitario: '1000.00' }];
    expect(cambiosBiblioteca({ moneda: 'ARS', existentes: [], anteriores, items: [{ descripcion: 'Rejas de hierro', importeUnitario: '1000' }] }).nuevos).toEqual([]);
    expect(cambiosBiblioteca({ moneda: 'ARS', existentes: [], anteriores, items: [{ descripcion: 'Rejas de hierro', importeUnitario: '1500' }] }).nuevos).toEqual([]);
    expect(cambiosBiblioteca({ moneda: 'ARS', existentes: [], anteriores, items: [{ descripcion: 'Rejas de acero', importeUnitario: '1500' }] }).nuevos).toHaveLength(1);
  });

  it('mismo primer renglón con otra descripción: el nombre interno lleva un número', () => {
    const r = cambiosBiblioteca({ moneda: 'ARS', existentes: [guardado({ titulo: 'portón', descripcion: 'Portón corredizo' })], items: [{ descripcion: '<p>Portón</p><p>Con motor</p>' }, { descripcion: '<p>Portón</p><p>Sin motor</p>' }] });
    expect(r.nuevos.map((i) => i.titulo)).toEqual(['Portón (2)', 'Portón (3)']);
  });

  it('el nombre interno se corta en una palabra entera', () => {
    expect(tituloDesdeDescripcion('<p>Pintura:</p><p>dos manos</p>')).toBe('Pintura');
    expect(tituloDesdeDescripcion('Estructura metálica con columnas de perfil C y vigas reticuladas de hierro redondo')).toBe('Estructura metálica con columnas de perfil C y vigas…');
  });

  it('un texto vacío o de una o dos letras no se guarda', () => {
    expect(cambiosBiblioteca({ moneda: 'ARS', existentes: [], items: [{ descripcion: '<p>x</p>' }, { descripcion: '<p>--</p>' }] }).nuevos).toEqual([]);
  });
});

describe('aumentarPrecio', () => {
  it('sube o baja el porcentaje y respeta si el precio tenía centavos', () => {
    expect(aumentarPrecio('1000', '10')).toBe('1100.00');
    expect(aumentarPrecio('12345', '7.5')).toBe('13271.00');
    expect(aumentarPrecio('99.99', '10')).toBe('109.99');
    expect(aumentarPrecio('1000', '-5')).toBe('950.00');
  });
});

describe('materialesDeItems', () => {
  it('multiplica la receta por la cantidad del ítem y junta por material', () => {
    const frecuentes = [
      { descripcion: '<p>Reja de <b>hierro</b></p>', receta: [{ materialId: 'caño', cantidad: '2' }, { materialId: 'pintura', cantidad: '0.25' }] },
      { descripcion: 'Portón', receta: [{ materialId: 'caño', cantidad: '6' }] },
      { descripcion: 'Sin receta', receta: [] },
    ];
    const items = [
      { cantidad: '3', descripcion: 'Reja de hierro.' },
      { cantidad: null, descripcion: 'PORTÓN' },
      { cantidad: '2', descripcion: 'Sin receta' },
      { cantidad: '1', descripcion: 'Otra cosa' },
    ];
    expect(materialesDeItems(items, frecuentes)).toEqual([
      { materialId: 'caño', cantidad: '12' },
      { materialId: 'pintura', cantidad: '0.75' },
    ]);
  });
});
