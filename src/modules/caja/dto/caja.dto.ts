import { CategoriaCaja, EstadoCheque, MedioPagoCaja, TipoCheque, TipoMovimientoCaja, TurnoCaja } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const vacioANull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const MONTO = /^(?!0+(\.0+)?$)\d{1,13}(\.\d{1,2})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MENSAJE_MONTO = 'El importe tiene que ser mayor a 0, con hasta 2 decimales.';

/** Datos de un cheque. En un movimiento, el importe es el del movimiento. */
export class DatosChequeDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el banco del cheque.' })
  @MaxLength(80)
  banco: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el número del cheque.' })
  @MaxLength(40)
  numero: string;

  /** Quién lo firmó (de terceros). */
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  librador?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^\d{2}-?\d{8}-?\d$/, { message: 'El CUIT del librador no es válido.' })
  cuitLibrador?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @Matches(FECHA, { message: 'La fecha de emisión no es válida.' })
  fechaEmision?: string | null;

  /** Desde cuándo se puede cobrar (diferido). */
  @Matches(FECHA, { message: 'La fecha de pago del cheque no es válida.' })
  fechaPago: string;
}

/** Un renglón de la caja. Para editar se manda completo. */
export class MovimientoCajaDto {
  @IsEnum(TipoMovimientoCaja, { message: 'Elegí si es un ingreso o un egreso.' })
  tipo: TipoMovimientoCaja;

  /** Sin fecha: hoy. El empleado siempre carga en el día de hoy. */
  @IsOptional()
  @Matches(FECHA, { message: 'La fecha no es válida.' })
  fecha?: string;

  /** Sin turno: el de la hora actual. El empleado no lo elige (se toma de la hora). */
  @IsOptional()
  @IsEnum(TurnoCaja, { message: 'Elegí el turno (mañana o tarde).' })
  turno?: TurnoCaja;

  @IsEnum(CategoriaCaja, { message: 'Elegí la categoría.' })
  categoria: CategoriaCaja;

  @IsEnum(MedioPagoCaja, { message: 'Elegí el medio de pago.' })
  medio: MedioPagoCaja;

  @Matches(MONTO, { message: MENSAJE_MONTO })
  importe: string;

  /** Detalle libre (en repartos, a quién). */
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(160)
  concepto?: string | null;

  /** Obligatorio en pagos a proveedores. */
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  proveedorId?: string | null;

  /** Obligatorio en repartos: el cliente al que se le entregó. */
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  clienteId?: string | null;

  /** Cheque nuevo: en un ingreso, de terceros que queda en cartera; en un egreso, propio. */
  @IsOptional()
  @ValidateNested()
  @Type(() => DatosChequeDto)
  cheque?: DatosChequeDto;

  /** Egreso con un cheque de terceros que está en cartera (se entrega endosado). */
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  chequeId?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  observaciones?: string | null;
}

export class DiaCajaQuery {
  @IsOptional()
  @Matches(FECHA, { message: 'La fecha no es válida.' })
  fecha?: string;
}

export class RangoCajaQuery {
  @Matches(FECHA, { message: 'La fecha desde no es válida.' })
  desde: string;

  @Matches(FECHA, { message: 'La fecha hasta no es válida.' })
  hasta: string;

  @IsOptional()
  @IsEnum(TipoMovimientoCaja)
  tipo?: TipoMovimientoCaja;

  @IsOptional()
  @IsEnum(CategoriaCaja)
  categoria?: CategoriaCaja;
}

export class ResumenCajaQuery {
  @Matches(FECHA, { message: 'La fecha desde no es válida.' })
  desde: string;

  @Matches(FECHA, { message: 'La fecha hasta no es válida.' })
  hasta: string;
}

export class ListarChequesQuery {
  @IsOptional()
  @IsEnum(EstadoCheque)
  estado?: EstadoCheque;

  @IsOptional()
  @IsEnum(TipoCheque)
  tipo?: TipoCheque;
}

/** Alta de un cheque suelto (por ejemplo, los que ya estaban en cartera al empezar). */
export class CrearChequeDto extends DatosChequeDto {
  @IsEnum(TipoCheque, { message: 'Elegí si el cheque es propio o de terceros.' })
  tipo: TipoCheque;

  /** Sin estado: de terceros queda en cartera; propio, entregado. */
  @IsOptional()
  @IsEnum(EstadoCheque, { message: 'El estado no es válido.' })
  estado?: EstadoCheque;

  @Matches(MONTO, { message: MENSAJE_MONTO })
  importe: string;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  proveedorId?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  observaciones?: string | null;
}

/** Cambios de un cheque: datos, estado o importe (este último, solo si no tiene movimientos). */
export class ActualizarChequeDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el banco del cheque.' })
  @MaxLength(80)
  banco?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el número del cheque.' })
  @MaxLength(40)
  numero?: string;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  librador?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^\d{2}-?\d{8}-?\d$/, { message: 'El CUIT del librador no es válido.' })
  cuitLibrador?: string | null;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @Matches(FECHA, { message: 'La fecha de emisión no es válida.' })
  fechaEmision?: string | null;

  @IsOptional()
  @Matches(FECHA, { message: 'La fecha de pago del cheque no es válida.' })
  fechaPago?: string;

  @IsOptional()
  @Matches(MONTO, { message: MENSAJE_MONTO })
  importe?: string;

  @IsOptional()
  @IsEnum(EstadoCheque, { message: 'El estado no es válido.' })
  estado?: EstadoCheque;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  observaciones?: string | null;
}

/** Alta rápida de un cliente desde un reparto: solo el nombre (queda como consumidor final). */
export class ClienteRapidoDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el nombre.' })
  @MaxLength(200)
  nombre: string;
}

/** Configuración de la caja de la empresa. */
export class ConfiguracionCajaDto {
  /** Desde qué hora (de Argentina) es turno tarde, "HH:MM". */
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'La hora no es válida (por ejemplo, 14:00).' })
  horaTurnoTarde: string;
}
