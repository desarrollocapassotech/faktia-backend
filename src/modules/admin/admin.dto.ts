import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { MODULOS } from '../../shared/modulos/modulos';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ListarConsultasQuery {
  /** Id de la empresa; sin él, de todas. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  empresa?: string;

  /** Para seguir: la fecha de la última consulta que ya se vio. */
  @IsOptional()
  @IsISO8601()
  antesDe?: string;
}

export class ListarEmpresasQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(['activas', 'suspendidas'])
  estado?: 'activas' | 'suspendidas';
}

export class CrearEmpresaDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Falta el nombre de la empresa.' })
  @MaxLength(120)
  nombreFantasia: string;

  /** Identificador para el login con varias empresas; sin esto, sale del nombre. */
  @IsOptional()
  @Transform(trim)
  @Matches(/^[a-z0-9-]{2,60}$/, { message: 'El identificador solo admite minúsculas, números y guiones (2 a 60).' })
  slug?: string;

  @IsArray()
  @ArrayMaxSize(MODULOS.length)
  @IsIn([...MODULOS], { each: true, message: 'Hay un módulo que no existe.' })
  modulos: string[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  etiquetaProyecto?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  etiquetaProyectoPlural?: string;

  /** Primer usuario: recibe una contraseña temporal que se muestra una sola vez. */
  @Transform(trim)
  @IsEmail({}, { message: 'El email del primer usuario no es válido.' })
  email: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  nombre?: string;
}

export class ActualizarEmpresaDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'El nombre no puede quedar vacío.' })
  @MaxLength(120)
  nombreFantasia?: string;

  /** false: suspendida (nadie entra, ni por sesión ni por API key). */
  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MODULOS.length)
  @IsIn([...MODULOS], { each: true, message: 'Hay un módulo que no existe.' })
  modulos?: string[];

  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  etiquetaProyecto?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  etiquetaProyectoPlural?: string;
}

export class CrearUsuarioDto {
  @Transform(trim)
  @IsEmail({}, { message: 'El email no es válido.' })
  email: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  nombre?: string;

  /** ADMINISTRADOR (por defecto) ve todo; EMPLEADO solo la caja del día. */
  @IsOptional()
  @IsIn(['ADMINISTRADOR', 'EMPLEADO'], { message: 'El perfil tiene que ser Administrador o Empleado.' })
  perfil?: 'ADMINISTRADOR' | 'EMPLEADO';
}

export class ActualizarUsuarioDto {
  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  nombre?: string | null;

  /** ADMINISTRADOR ve todo; EMPLEADO solo la caja del día. */
  @IsOptional()
  @IsIn(['ADMINISTRADOR', 'EMPLEADO'], { message: 'El perfil tiene que ser Administrador o Empleado.' })
  perfil?: 'ADMINISTRADOR' | 'EMPLEADO';
}
