import { Controller, Get, Headers, Query, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Public } from '../../auth';
import { claveValida } from './resumen-panel';
import { ResumenPanelService } from './resumen-panel.service';

/**
 * Panel general de CapassoTech: el tracker interno pide acá el estado y los números de Faktia.
 * No usa la sesión de nadie: entra con `Authorization: Bearer <PANEL_RESUMEN_CLAVE>`, la clave
 * del panel (permiso resumen:leer). Sin la variable, responde 401 siempre.
 */
@ApiExcludeController()
@Public()
@Controller('admin/resumen')
export class ResumenPanelController {
  constructor(
    private readonly config: ConfigService,
    private readonly resumen: ResumenPanelService,
  ) {}

  @Get()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  obtener(@Headers('authorization') auth: string | undefined, @Query('solo') solo?: string) {
    if (!claveValida(auth, this.config.get<string>('PANEL_RESUMEN_CLAVE'))) {
      throw new UnauthorizedException('Clave del panel inválida.');
    }
    return this.resumen.resumen(solo === 'estado');
  }
}
