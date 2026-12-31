import { claveValida, inicioDelMesAr, peorNivel, versionDelDeploy } from './resumen-panel';

describe('resumen del panel general', () => {
  const clave = 'x'.repeat(40);

  it('acepta solo la clave configurada', () => {
    expect(claveValida(`Bearer ${clave}`, clave)).toBe(true);
    expect(claveValida(`Bearer ${clave}y`, clave)).toBe(false);
    expect(claveValida(clave, clave)).toBe(false);
    expect(claveValida(undefined, clave)).toBe(false);
  });

  it('sin clave configurada (o corta) no entra nadie', () => {
    expect(claveValida('Bearer ', undefined)).toBe(false);
    expect(claveValida('Bearer corta', 'corta')).toBe(false);
  });

  it('el nivel general es el peor', () => {
    expect(peorNivel([])).toBe('ok');
    expect(
      peorNivel([
        { id: 'a', nombre: 'A', nivel: 'ok' },
        { id: 'b', nombre: 'B', nivel: 'aviso' },
      ]),
    ).toBe('aviso');
    expect(
      peorNivel([
        { id: 'a', nombre: 'A', nivel: 'caido' },
        { id: 'b', nombre: 'B', nivel: 'aviso' },
      ]),
    ).toBe('caido');
  });

  it('el mes se cuenta en hora de Argentina', () => {
    // 1/1 a las 01:00 UTC todavía es 31/12 en Argentina.
    expect(inicioDelMesAr(new Date('2027-01-01T01:00:00Z')).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(inicioDelMesAr(new Date('2027-01-01T04:00:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z',
    );
  });

  it('toma la versión de las variables de Render', () => {
    const arranque = new Date('2026-12-31T10:00:00Z');
    expect(
      versionDelDeploy({ RENDER_GIT_COMMIT: 'abcdef1234567', RENDER_GIT_BRANCH: 'main' }, arranque),
    ).toEqual({
      commit: 'abcdef1',
      rama: 'main',
      desplegadoEn: '2026-12-31T10:00:00.000Z',
    });
    expect(versionDelDeploy({}, arranque).commit).toBeNull();
  });
});
