import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentAdmin, SoloAdministrador, type AdminContext } from '../auth';
import { MODULOS } from '../../shared/modulos/modulos';
import { ActualizarEmpresaDto, ActualizarUsuarioDto, CrearEmpresaDto, CrearUsuarioDto, ListarConsultasQuery, ListarEmpresasQuery } from './admin.dto';
import { AdminService } from './admin.service';

/** Panel de administración de Faktia (solo administradores de plataforma). */
@ApiExcludeController()
@SoloAdministrador()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  /** Lista oficial de módulos que se pueden contratar. */
  @Get('modulos')
  modulos() {
    return MODULOS;
  }

  /** Gasto del asistente en Claude este mes, contra el tope. */
  @Get('consumo-asistente')
  consumo() {
    return this.admin.consumoAsistente();
  }

  /** Lo que preguntan las empresas al asistente. */
  @Get('consultas-asistente')
  consultas(@Query() q: ListarConsultasQuery) {
    return this.admin.consultasAsistente(q);
  }

  @Get('empresas')
  listar(@Query() q: ListarEmpresasQuery) {
    return this.admin.listarEmpresas(q);
  }

  @Post('empresas')
  crear(@CurrentAdmin() a: AdminContext, @Body() dto: CrearEmpresaDto) {
    return this.admin.crearEmpresa(a, dto);
  }

  @Get('empresas/:id')
  obtener(@Param('id') id: string) {
    return this.admin.obtenerEmpresa(id);
  }

  @Patch('empresas/:id')
  actualizar(@CurrentAdmin() a: AdminContext, @Param('id') id: string, @Body() dto: ActualizarEmpresaDto) {
    return this.admin.actualizarEmpresa(a, id, dto);
  }

  @Post('empresas/:id/usuarios')
  crearUsuario(@CurrentAdmin() a: AdminContext, @Param('id') id: string, @Body() dto: CrearUsuarioDto) {
    return this.admin.crearUsuario(a, id, dto);
  }

  @Patch('empresas/:id/usuarios/:usuarioId')
  actualizarUsuario(@CurrentAdmin() a: AdminContext, @Param('id') id: string, @Param('usuarioId') usuarioId: string, @Body() dto: ActualizarUsuarioDto) {
    return this.admin.actualizarUsuario(a, id, usuarioId, dto);
  }

  /** Contraseña temporal nueva (se muestra una sola vez); cierra sus sesiones. */
  @Post('empresas/:id/usuarios/:usuarioId/restablecer-password')
  @HttpCode(200)
  restablecer(@CurrentAdmin() a: AdminContext, @Param('id') id: string, @Param('usuarioId') usuarioId: string) {
    return this.admin.restablecerPassword(a, id, usuarioId);
  }

  @Post('empresas/:id/usuarios/:usuarioId/cerrar-sesiones')
  @HttpCode(200)
  cerrarSesiones(@CurrentAdmin() a: AdminContext, @Param('id') id: string, @Param('usuarioId') usuarioId: string) {
    return this.admin.cerrarSesiones(a, id, usuarioId);
  }
}
