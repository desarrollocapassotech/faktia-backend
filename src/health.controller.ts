import { Controller, Get } from '@nestjs/common';
import { Public } from './modules/auth';

@Controller('health')
export class HealthController {
  /** No consulta la base a propósito: Render llama cada pocos segundos y Neon no se suspendería nunca. */
  @Public()
  @Get()
  check() {
    return { status: 'ok' };
  }
}
