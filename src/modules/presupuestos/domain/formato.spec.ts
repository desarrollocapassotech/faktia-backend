import { formatoEnLinea, normalizarColor, parsearFormato, sanearFormato, textoPlano } from './formato';

describe('texto con formato limitado', () => {
  it('conserva negrita, cursiva, subrayado y colores de la paleta', () => {
    const html = '<div><b>Columnas</b> de <i>perfil C</i> <u>galvanizado</u> <span style="color: rgb(163, 53, 43);">no incluye pintura</span></div>';
    expect(sanearFormato(html)).toBe('<p><b>Columnas</b> de <i>perfil C</i> <u>galvanizado</u> <span class="c-rojo">no incluye pintura</span></p>');
  });
  it('descarta lo peligroso y lo no permitido, pero conserva el texto', () => {
    const html = '<p onclick="x()">Hola <script>alert(1)</script><a href="javascript:x">link</a> <img src=x onerror=y> <font color="#0000ff">azul</font></p>';
    expect(sanearFormato(html)).toBe('<p>Hola link  <span style="color:#0000ff">azul</span></p>');
  });
  it('los saltos (div, br) son párrafos y se escapan los caracteres', () => {
    expect(sanearFormato('Desmontaje de techo<br>Retiro de chapas &amp; <tirantes>')).toBe('<p>Desmontaje de techo</p><p>Retiro de chapas &amp; </p>');
    expect(parsearFormato('Línea 1\nLínea 2')).toEqual([[{ texto: 'Línea 1' }], [{ texto: 'Línea 2' }]]);
  });
  it('es idempotente', () => {
    const una = sanearFormato('<b>Viga <i>reticulada</i></b> de 12 m');
    expect(sanearFormato(una)).toBe(una);
  });
  it('normaliza cualquier color a #rrggbb; negro y el grafito del texto son texto normal', () => {
    expect(normalizarColor('#000000')).toBeUndefined();
    expect(normalizarColor('rgb(27, 38, 45)')).toBeUndefined();
    expect(normalizarColor('#777')).toBe('#777777');
    expect(normalizarColor('#FF0000')).toBe('#ff0000');
    expect(normalizarColor('rgb(10, 200, 30)')).toBe('#0ac81e');
    expect(normalizarColor('green')).toBe('#23423a');
    expect(normalizarColor('url(x)')).toBeUndefined();
  });
  it('los colores de la paleta se guardan como clase; los demás, como color en línea', () => {
    expect(sanearFormato('<span style="color: rgb(163, 53, 43);">rojo</span> <span style="color: rgb(0, 128, 255);">celeste</span>')).toBe(
      '<p><span class="c-rojo">rojo</span> <span style="color:#0080ff">celeste</span></p>',
    );
    const una = sanearFormato('<span style="color:#0080ff">celeste</span>');
    expect(sanearFormato(una)).toBe(una);
  });
  it('volver a "Normal" dentro de un texto con color le saca el color', () => {
    expect(sanearFormato('<span class="c-rojo">Actualización <span style="color: rgb(27, 38, 45);">de textos</span></span>')).toBe(
      '<p><span class="c-rojo">Actualización </span>de textos</p>',
    );
    expect(sanearFormato('<span style="color:#0080ff"><span style="color: #1b262d;">todo normal</span></span>')).toBe('<p>todo normal</p>');
  });
  it('el color en línea manda sobre la clase del mismo span (recolorear un texto entero)', () => {
    expect(sanearFormato('<span class="c-rojo" style="color: rgb(27, 38, 45);">Actualización de textos</span>')).toBe('<p>Actualización de textos</p>');
    expect(sanearFormato('<span class="c-rojo" style="color: rgb(30, 58, 76);">ahora azul</span>')).toBe('<p><span class="c-azul">ahora azul</span></p>');
    expect(sanearFormato('<span class="c-rojo" style="color: rgb(0, 128, 255);">celeste</span>')).toBe('<p><span style="color:#0080ff">celeste</span></p>');
  });
  it('no deja pasar nada raro dentro del style', () => {
    expect(sanearFormato('<span style="color: red; background: url(javascript:x)">a</span>')).toBe('<p><span class="c-rojo">a</span></p>');
    expect(sanearFormato('<span style="color: #fff&quot;onmouseover=x">a</span>')).toBe('<p>a</p>');
  });
  it('texto plano para listados', () => {
    expect(textoPlano('<p><b>Techado</b> con chapa</p><p>Incluye canaletas</p>')).toBe('Techado con chapa\nIncluye canaletas');
  });
});

describe('formato en una línea (observaciones)', () => {
  it('sin formato queda texto plano, como antes', () => {
    expect(formatoEnLinea('  Plazo de obra: {valor}.  ')).toBe('Plazo de obra: {valor}.');
    expect(formatoEnLinea('<div>Materiales incluidos.</div>')).toBe('Materiales incluidos.');
  });

  it('con formato: HTML saneado sin <p> y con los renglones unidos', () => {
    expect(formatoEnLinea('<div>La cotización adjunta <b><span style="color:#a3352b">NO</span></b> incluye</div><div>IVA 21%.</div><script>x</script>')).toBe(
      'La cotización adjunta <span class="c-rojo"><b>NO</b></span> incluye IVA 21%.',
    );
  });
});
