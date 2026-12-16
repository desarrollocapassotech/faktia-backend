import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class PreguntaDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Escribí tu pregunta.' })
  @MaxLength(500, { message: 'La pregunta es muy larga: hasta 500 letras.' })
  pregunta: string;

  /** Las preguntas de recién, para entender "¿y el de Ana?". */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  anteriores?: string[];

  /** De qué se habló en cada una de `anteriores`, en el mismo orden (vacío si no hubo tema). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  temas?: string[];

  /** Lo que contestó el asistente a cada una de `anteriores`, solo si lo escribió la IA (sin datos de la empresa). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  respuestas?: string[];
}
