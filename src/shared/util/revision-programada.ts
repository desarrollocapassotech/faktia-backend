/**
 * Evita que un cron frecuente consulte la base cuando no hay nada para hacer.
 * Neon suspende la base tras 5 minutos sin consultas: un cron por minuto la deja prendida (y facturando) todo el día.
 *
 * El cron sigue corriendo igual de seguido, pero solo consulta si `empezar()` da true: cuando alguien avisó que hay
 * trabajo, al arrancar el proceso, o en la revisión de respaldo de cada hora en punto.
 */
export class RevisionProgramada {
  private proxima = 0; // al arrancar siempre se revisa: puede haber quedado trabajo del proceso anterior

  /** True si toca revisar. Deja agendado el respaldo; lo que se avise durante la revisión lo adelanta. */
  empezar(ahora: number = Date.now()): boolean {
    if (ahora < this.proxima) return false;
    this.proxima = siguienteHora(ahora);
    return true;
  }

  /** Hay trabajo para `cuando` (por defecto, ya). Nunca atrasa una revisión que estaba antes. */
  avisar(cuando: Date | number = Date.now()): void {
    this.proxima = Math.min(this.proxima, Number(cuando));
  }
}

/** En punto, para que todas las revisiones de respaldo despierten la base una sola vez. */
function siguienteHora(ahora: number): number {
  const HORA_MS = 3_600_000;
  return (Math.floor(ahora / HORA_MS) + 1) * HORA_MS;
}
