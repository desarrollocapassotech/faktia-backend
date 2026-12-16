import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class OlvidePasswordDto {
  @IsEmail({}, { message: 'El correo electrónico no es válido.' })
  @MaxLength(254)
  email: string;
}

export class RestablecerPasswordDto {
  @IsString()
  @IsNotEmpty({ message: 'Falta el enlace. Abrilo de nuevo desde el correo.' })
  @MaxLength(2000)
  token: string;

  /** Las reglas (largo y demás) las revisa `validarPassword`, igual que al registrarse. */
  @IsString()
  @MaxLength(72, { message: 'La contraseña no puede superar 72 caracteres.' })
  password: string;
}
