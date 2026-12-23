import { RevisionProgramada } from './revision-programada';

describe('RevisionProgramada', () => {
  const t = Date.UTC(2026, 11, 23, 13, 10);
  const enPunto = Date.UTC(2026, 11, 23, 14, 0);

  it('revisa al arrancar y después recién a la hora en punto', () => {
    const r = new RevisionProgramada();
    expect(r.empezar(t)).toBe(true);
    expect(r.empezar(t + 30_000)).toBe(false);
    expect(r.empezar(enPunto - 1)).toBe(false);
    expect(r.empezar(enPunto)).toBe(true);
    expect(r.empezar(enPunto + 30_000)).toBe(false);
  });

  it('un aviso adelanta la revisión, también si llega mientras se está revisando', () => {
    const r = new RevisionProgramada();
    r.empezar(t);
    r.avisar(t + 60_000);
    expect(r.empezar(t + 59_000)).toBe(false);
    expect(r.empezar(t + 60_000)).toBe(true);
  });

  it('un aviso más lejano no atrasa la revisión', () => {
    const r = new RevisionProgramada();
    r.empezar(t);
    r.avisar(t + 60_000);
    r.avisar(new Date(enPunto + 3_600_000));
    expect(r.empezar(t + 60_000)).toBe(true);
  });
});
