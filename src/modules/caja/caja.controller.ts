import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AccesoEmpleado, CurrentAuth, Modulo, type AuthContext } from '../auth';
import { CajaService } from './caja.service';
import { ActualizarChequeDto, CrearChequeDto, DiaCajaQuery, ListarChequesQuery, MovimientoCajaDto, RangoCajaQuery, ResumenCajaQuery } from './dto/caja.dto';

/**
 * Caja por turno. Lo marcado con @AccesoEmpleado lo usa también el mostrador (perfil EMPLEADO), que
 * solo ve y toca lo que cargó hoy; el resto es de la oficina.
 */
@Modulo('caja')
@Controller('caja')
export class CajaController {
  constructor(private readonly caja: CajaService) {}

  /** Movimientos del día con los totales por turno. El empleado siempre ve hoy y solo lo suyo. */
  @AccesoEmpleado()
  @Get('dia')
  dia(@CurrentAuth() auth: AuthContext, @Query() q: DiaCajaQuery) {
    return this.caja.dia(auth, q.fecha);
  }

  @AccesoEmpleado()
  @Get('proveedores')
  proveedores(@CurrentAuth() auth: AuthContext) {
    return this.caja.proveedores(auth.tenantId);
  }

  @AccesoEmpleado()
  @Post('movimientos')
  crear(@CurrentAuth() auth: AuthContext, @Body() dto: MovimientoCajaDto) {
    return this.caja.crearMovimiento(auth, dto);
  }

  @AccesoEmpleado()
  @Patch('movimientos/:id')
  actualizar(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() dto: MovimientoCajaDto) {
    return this.caja.actualizarMovimiento(auth, id, dto);
  }

  @AccesoEmpleado()
  @Delete('movimientos/:id')
  eliminar(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.caja.eliminarMovimiento(auth, id);
  }

  /** Movimientos de un período (oficina). */
  @Get('movimientos')
  movimientos(@CurrentAuth() auth: AuthContext, @Query() q: RangoCajaQuery) {
    return this.caja.movimientos(auth, q);
  }

  /** Panel de resumen de entradas y salidas (oficina). */
  @Get('resumen')
  resumen(@CurrentAuth() auth: AuthContext, @Query() q: ResumenCajaQuery) {
    return this.caja.resumen(auth.tenantId, q);
  }

  @Get('cheques')
  cheques(@CurrentAuth() auth: AuthContext, @Query() q: ListarChequesQuery) {
    return this.caja.cheques(auth.tenantId, q);
  }

  @Post('cheques')
  crearCheque(@CurrentAuth() auth: AuthContext, @Body() dto: CrearChequeDto) {
    return this.caja.crearCheque(auth, dto);
  }

  @Patch('cheques/:id')
  actualizarCheque(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() dto: ActualizarChequeDto) {
    return this.caja.actualizarCheque(auth.tenantId, id, dto);
  }

  @Delete('cheques/:id')
  eliminarCheque(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.caja.eliminarCheque(auth.tenantId, id);
  }
}
