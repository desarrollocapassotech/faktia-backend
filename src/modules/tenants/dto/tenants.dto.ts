import { AmbienteArca, CondicionIva } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ActualizarEmisorDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  nombreFantasia?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  razonSocial?: string;

  /** Se carga una sola vez (las empresas registradas por autoservicio nacen sin CUIT). */
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}-?\d{8}-?\d$/, { message: 'El CUIT tiene que tener 11 dígitos (con o sin guiones).' })
  cuit?: string;

  @IsOptional()
  @IsEnum(CondicionIva)
  condicionIva?: CondicionIva;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  domicilioFiscal?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  ingresosBrutos?: string | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'inicioActividades debe tener formato YYYY-MM-DD.' })
  inicioActividades?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  telefono?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  emailContacto?: string | null;
}

export class ActualizarPreferenciasDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'La etiqueta no puede quedar vacía.' })
  @MaxLength(40)
  etiquetaProyecto?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'La etiqueta no puede quedar vacía.' })
  @MaxLength(40)
  etiquetaProyectoPlural?: string;

  /** Avisos por email: lo que vence pronto (todos los días) y lo vencido (los lunes). */
  @IsOptional()
  @IsBoolean()
  avisosEmail?: boolean;

  /** Correos que reciben los avisos. Vacío: todos los usuarios de la empresa. */
  @IsOptional()
  @Transform(({ value }) => (Array.isArray(value) ? value.map((v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : v)) : value))
  @IsArray()
  @ArrayMaxSize(10, { message: 'Podés cargar hasta 10 correos electrónicos.' })
  @IsEmail({}, { each: true, message: 'Revisá los correos electrónicos: hay uno mal escrito.' })
  emailsAvisos?: string[];

  /** Cuántos días antes del vencimiento entra en el aviso. */
  @IsOptional()
  @IsInt()
  @Min(0, { message: 'La anticipación tiene que ser de 0 a 30 días.' })
  @Max(30, { message: 'La anticipación tiene que ser de 0 a 30 días.' })
  diasAvisoVencimiento?: number;

  /** Validez por defecto de un presupuesto nuevo, en días. */
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'La validez tiene que ser de 1 a 365 días.' })
  @Max(365, { message: 'La validez tiene que ser de 1 a 365 días.' })
  diasValidezPresupuesto?: number;
}

export class CrearPuntoVentaDto {
  @IsInt()
  @Min(1)
  @Max(99998)
  numero: number;

  @IsEnum(AmbienteArca)
  ambiente: AmbienteArca;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  descripcion?: string;
}

export class ActualizarPuntoVentaDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  descripcion?: string;

  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}

export class CargarCertificadoDto {
  @IsEnum(AmbienteArca)
  ambiente: AmbienteArca;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  certificadoPem: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  clavePrivadaPem: string;
}

export class GuardarClaveAfipSdkDto {
  /** Access token de la cuenta de AfipSDK de la empresa (app.afipsdk.com). */
  @IsString()
  @Matches(/^\s*\S{16,500}\s*$/, { message: 'La clave de AfipSDK no parece válida: copiala completa, sin espacios.' })
  clave: string;
}

export class ActualizarPlantillaPdfDto {
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'colorPrimario debe ser un color hex (#RRGGBB).' })
  colorPrimario?: string;

  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'colorSecundario debe ser un color hex (#RRGGBB).' })
  colorSecundario?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  textoPie?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  firmaTexto?: string | null;

  @IsOptional()
  @IsBoolean()
  mostrarDuplicado?: boolean;
}
