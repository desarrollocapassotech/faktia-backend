import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentAuth, Modulo, type AuthContext } from '../auth';
import { CuentaProveedoresService } from './cuenta-proveedores.service';
import { MovimientoProveedorDto } from './dto/cuenta-proveedor.dto';

/** Lo que la empresa les debe a sus proveedores. */
@Modulo('cuenta-corriente')
@Controller('cuenta-corriente/proveedores')
export class CuentaProveedoresController {
  constructor(private readonly cuentas: CuentaProveedoresService) {}

  /** Cada proveedor con su saldo, y el resumen de lo que hay para pagar. */
  @Get()
  listar(@CurrentAuth() auth: AuthContext) {
    return this.cuentas.cuentas(auth.tenantId);
  }

  @Get(':proveedorId')
  cuenta(@CurrentAuth() auth: AuthContext, @Param('proveedorId') proveedorId: string) {
    return this.cuentas.cuenta(auth.tenantId, proveedorId);
  }

  @Post(':proveedorId/movimientos')
  crear(@CurrentAuth() auth: AuthContext, @Param('proveedorId') proveedorId: string, @Body() dto: MovimientoProveedorDto) {
    return this.cuentas.crear(auth.tenantId, proveedorId, auth.usuarioId, dto);
  }

  @Patch('movimientos/:id')
  actualizar(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() dto: MovimientoProveedorDto) {
    return this.cuentas.actualizar(auth.tenantId, id, dto);
  }

  @Delete('movimientos/:id')
  eliminar(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.cuentas.eliminar(auth.tenantId, id);
  }
}
