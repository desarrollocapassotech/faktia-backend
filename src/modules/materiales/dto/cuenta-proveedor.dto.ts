import { Moneda, TipoMovimientoProveedor } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const vacioANull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const MONTO = /^(?!0+(\.0+)?$)\d{1,13}(\.\d{1,2})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Una compra (lo que se le debe) o un pago. Para editar se manda completo. */
export class MovimientoProveedorDto {
  @IsEnum(TipoMovimientoProveedor, { message: 'Elegí si es una compra o un pago.' })
  tipo: TipoMovimientoProveedor;

  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el concepto.' })
  @MaxLength(120)
  concepto: string;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(40)
  numero?: string | null;

  @Matches(FECHA, { message: 'La fecha no es válida.' })
  fecha: string;

  /** Solo compras. */
  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @Matches(FECHA, { message: 'El vencimiento no es válido.' })
  fechaVencimiento?: string | null;

  @IsEnum(Moneda)
  moneda: Moneda;

  @Matches(MONTO, { message: 'El importe tiene que ser mayor a 0, con hasta 2 decimales.' })
  importe: string;

  @IsOptional()
  @Transform(vacioANull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  observaciones?: string | null;
}
