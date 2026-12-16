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
}
