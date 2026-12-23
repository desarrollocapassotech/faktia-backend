import Decimal from 'decimal.js';

export type Turno = 'MANANA' | 'TARDE';
export type TipoMovimiento = 'INGRESO' | 'EGRESO';
/** TRANSFERENCIA está en desuso (es MOSTRADOR con medio TRANSFERENCIA): sigue en la base pero no se acepta. */
export type Categoria = 'MOSTRADOR' | 'TRANSFERENCIA' | 'REPARTO' | 'OTRO' | 'GASTO' | 'PAGO_PROVEEDOR';
export type Medio = 'EFECTIVO' | 'TRANSFERENCIA' | 'CHEQUE' | 'OTRO';

export const TURNOS: Turno[] = ['MANANA', 'TARDE'];
export const CATEGORIAS_INGRESO: Categoria[] = ['MOSTRADOR', 'REPARTO', 'OTRO'];
export const CATEGORIAS_EGRESO: Categoria[] = ['GASTO', 'PAGO_PROVEEDOR'];
export const MEDIOS: Medio[] = ['EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'OTRO'];

/** Días hacia adelante que el resumen mira para cheques a cobrar o a debitar. */
export const DIAS_CHEQUES_PROXIMOS = 15;
/** Rango máximo del resumen y del listado de movimientos. */
export const DIAS_MAXIMOS_RANGO = 366;

const ZONA = 'America/Argentina/Buenos_Aires';

/** Fecha de hoy en Argentina como YYYY-MM-DD (la caja se carga por día local, no UTC). */
export function hoyYmd(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(ahora);
}

/** Minutos desde las 0 (hora de Argentina) en que arranca el turno tarde, si la empresa no configuró otro: las 14. */
export const INICIO_TURNO_TARDE = 14 * 60;

/** Turno que corresponde a este momento en Argentina: antes del inicio del turno tarde, mañana. */
export function turnoAhora(ahora: Date = new Date(), inicioTarde: number = INICIO_TURNO_TARDE): Turno {
  const partes = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ahora);
  const valor = (tipo: 'hour' | 'minute') => Number(partes.find((p) => p.type === tipo)?.value ?? 0);
  return valor('hour') * 60 + valor('minute') < inicioTarde ? 'MANANA' : 'TARDE';
}

/** "14:30" ↔ 870 minutos. */
export const aMinutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const aHora = (minutos: number) => `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;

export const aYmd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** "2026-02-31" pasa el formato pero no existe: devuelve null. */
export function deYmd(ymd: string): Date | null {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || aYmd(d) !== ymd) return null;
  return d;
}

export function sumarDias(ymd: string, dias: number): string {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  return aYmd(new Date(d.getTime() + dias * 86_400_000))!;
}

/** Lo que un movimiento tiene que cumplir según su tipo, categoría y medio. Devuelve el error o null. */
export function validarMovimiento(m: { tipo: TipoMovimiento; categoria: Categoria; medio: Medio; proveedorId?: string | null; clienteId?: string | null; concepto?: string | null; conCheque: boolean }): string | null {
  const categorias = m.tipo === 'INGRESO' ? CATEGORIAS_INGRESO : CATEGORIAS_EGRESO;
  if (!categorias.includes(m.categoria)) {
    return m.tipo === 'INGRESO' ? 'Un ingreso es de mostrador, de reparto u otro.' : 'Un egreso es un gasto o un pago a proveedor.';
  }
  if (m.categoria === 'PAGO_PROVEEDOR' && !m.proveedorId) return 'Elegí a qué proveedor se le pagó.';
  if (m.tipo === 'INGRESO' && m.proveedorId) return 'Un ingreso no lleva proveedor.';
  if (m.categoria === 'REPARTO' && !m.clienteId) return 'Elegí a quién se le entregó.';
  if (m.categoria !== 'REPARTO' && m.clienteId) return 'Solo los repartos llevan a quién se le entregó.';
  if (m.medio === 'CHEQUE' && !m.conCheque) return 'Faltan los datos del cheque.';
  if (m.medio !== 'CHEQUE' && m.conCheque) return 'Solo los movimientos con medio cheque llevan cheque.';
  if (!m.concepto?.trim()) return m.tipo === 'INGRESO' ? 'Escribí el detalle: qué se vendió o de qué es la plata.' : 'Escribí el detalle: en qué se fue la plata.';
  return null;
}

export interface MovimientoParaResumen {
  tipo: TipoMovimiento;
  fecha: Date;
  turno: Turno;
  categoria: Categoria;
  medio: Medio;
  importe: Decimal.Value;
}

type PorClave<K extends string> = Record<K, string>;

export interface ResumenCaja {
  ingresos: string;
  egresos: string;
  saldo: string;
  ingresosPorCategoria: PorClave<'MOSTRADOR' | 'REPARTO' | 'OTRO'>;
  /** Cómo entró lo que entró (solo ingresos): efectivo, transferencias, cheques… */
  ingresosPorMedio: PorClave<Medio>;
  egresosPorCategoria: PorClave<'GASTO' | 'PAGO_PROVEEDOR'>;
  porTurno: Record<Turno, { ingresos: string; egresos: string; saldo: string }>;
  /** Neto por medio (ingresos menos egresos): lo que tendría que haber en efectivo, en cheques, etc. */
  porMedio: PorClave<Medio>;
  porDia: Array<{ fecha: string; ingresos: string; egresos: string; saldo: string; porTurno: Record<Turno, { ingresos: string; egresos: string }> }>;
}

const cero = () => new Decimal(0);
const fijo = (d: Decimal) => d.toFixed(2);

/** Totales de un conjunto de movimientos de caja (el día, un turno, un mes…). */
export function resumirCaja(movimientos: MovimientoParaResumen[]): ResumenCaja {
  let ingresos = cero();
  let egresos = cero();
  const ingCat = { MOSTRADOR: cero(), REPARTO: cero(), OTRO: cero() };
  const ingMedio = { EFECTIVO: cero(), TRANSFERENCIA: cero(), CHEQUE: cero(), OTRO: cero() };
  const egrCat = { GASTO: cero(), PAGO_PROVEEDOR: cero() };
  const turnos = { MANANA: { ingresos: cero(), egresos: cero() }, TARDE: { ingresos: cero(), egresos: cero() } };
  const medios = { EFECTIVO: cero(), TRANSFERENCIA: cero(), CHEQUE: cero(), OTRO: cero() };
  const dias = new Map<string, { ingresos: Decimal; egresos: Decimal; porTurno: typeof turnos }>();

  for (const m of movimientos) {
    const importe = new Decimal(m.importe);
    const fecha = aYmd(m.fecha)!;
    let dia = dias.get(fecha);
    if (!dia) {
      dia = { ingresos: cero(), egresos: cero(), porTurno: { MANANA: { ingresos: cero(), egresos: cero() }, TARDE: { ingresos: cero(), egresos: cero() } } };
      dias.set(fecha, dia);
    }
    if (m.tipo === 'INGRESO') {
      ingresos = ingresos.plus(importe);
      if (m.categoria in ingCat) ingCat[m.categoria as keyof typeof ingCat] = ingCat[m.categoria as keyof typeof ingCat].plus(importe);
      turnos[m.turno].ingresos = turnos[m.turno].ingresos.plus(importe);
      medios[m.medio] = medios[m.medio].plus(importe);
      ingMedio[m.medio] = ingMedio[m.medio].plus(importe);
      dia.ingresos = dia.ingresos.plus(importe);
      dia.porTurno[m.turno].ingresos = dia.porTurno[m.turno].ingresos.plus(importe);
    } else {
      egresos = egresos.plus(importe);
      if (m.categoria in egrCat) egrCat[m.categoria as keyof typeof egrCat] = egrCat[m.categoria as keyof typeof egrCat].plus(importe);
      turnos[m.turno].egresos = turnos[m.turno].egresos.plus(importe);
      medios[m.medio] = medios[m.medio].minus(importe);
      dia.egresos = dia.egresos.plus(importe);
      dia.porTurno[m.turno].egresos = dia.porTurno[m.turno].egresos.plus(importe);
    }
  }

  const turno = (t: { ingresos: Decimal; egresos: Decimal }) => ({ ingresos: fijo(t.ingresos), egresos: fijo(t.egresos) });
  return {
    ingresos: fijo(ingresos),
    egresos: fijo(egresos),
    saldo: fijo(ingresos.minus(egresos)),
    ingresosPorCategoria: { MOSTRADOR: fijo(ingCat.MOSTRADOR), REPARTO: fijo(ingCat.REPARTO), OTRO: fijo(ingCat.OTRO) },
    ingresosPorMedio: { EFECTIVO: fijo(ingMedio.EFECTIVO), TRANSFERENCIA: fijo(ingMedio.TRANSFERENCIA), CHEQUE: fijo(ingMedio.CHEQUE), OTRO: fijo(ingMedio.OTRO) },
    egresosPorCategoria: { GASTO: fijo(egrCat.GASTO), PAGO_PROVEEDOR: fijo(egrCat.PAGO_PROVEEDOR) },
    porTurno: {
      MANANA: { ...turno(turnos.MANANA), saldo: fijo(turnos.MANANA.ingresos.minus(turnos.MANANA.egresos)) },
      TARDE: { ...turno(turnos.TARDE), saldo: fijo(turnos.TARDE.ingresos.minus(turnos.TARDE.egresos)) },
    },
    porMedio: { EFECTIVO: fijo(medios.EFECTIVO), TRANSFERENCIA: fijo(medios.TRANSFERENCIA), CHEQUE: fijo(medios.CHEQUE), OTRO: fijo(medios.OTRO) },
    porDia: [...dias.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fecha, d]) => ({
        fecha,
        ingresos: fijo(d.ingresos),
        egresos: fijo(d.egresos),
        saldo: fijo(d.ingresos.minus(d.egresos)),
        porTurno: { MANANA: turno(d.porTurno.MANANA), TARDE: turno(d.porTurno.TARDE) },
      })),
  };
}
