import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { CurrentAuth, type AuthContext } from '../auth';
import { PreguntaDto } from './asistente.dto';
import { AsistenteService } from './asistente.service';

/** Chat del Inicio: responde con datos de la empresa y prepara pantallas. Nunca guarda nada. */
@Controller('asistente')
export class AsistenteController {
  constructor(private readonly asistente: AsistenteService) {}

  @Get()
  estado(@CurrentAuth() auth: AuthContext) {
    return this.asistente.estado(auth.tenantId);
  }

  @Post('preguntar')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  preguntar(@CurrentAuth() auth: AuthContext, @Body() dto: PreguntaDto) {
    return this.asistente.preguntar(auth, dto);
  }
}
