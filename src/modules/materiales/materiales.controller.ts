import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AccesoEmpleado, CurrentAuth, Modulo, type AuthContext } from '../auth';
import { FotoDesdeUrlDto, ListadoDto, ListarListadosQuery, ListarQuery, MaterialDto, ProveedorDto } from './dto/materiales.dto';
import { ImagenWebError, traerImagen } from './traer-imagen';
import { MaterialesService } from './materiales.service';

// Los proveedores los usan materiales y la caja (pagos a proveedores). El mostrador también los gestiona.
@Modulo('materiales', 'caja')
@AccesoEmpleado()
@Controller('proveedores')
export class ProveedoresController {
  constructor(private readonly materiales: MaterialesService) {}

  @Get()
  listar(@CurrentAuth() auth: AuthContext, @Query() q: ListarQuery) {
    return this.materiales.listarProveedores(auth.tenantId, q);
  }

  @Post()
  crear(@CurrentAuth() auth: AuthContext, @Body() dto: ProveedorDto) {
    return this.materiales.crearProveedor(auth.tenantId, dto);
  }

  @Patch(':id')
  actualizar(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() dto: ProveedorDto) {
    return this.materiales.actualizarProveedor(auth.tenantId, id, dto);
  }

  @Delete(':id')
  eliminar(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.eliminarProveedor(auth.tenantId, id);
  }
}

@Modulo('materiales')
@Controller('materiales')
export class MaterialesController {
  constructor(private readonly materiales: MaterialesService) {}

  @Get()
  listar(@CurrentAuth() auth: AuthContext, @Query() q: ListarQuery) {
    return this.materiales.listarMateriales(auth.tenantId, q);
  }

  @Post()
  crear(@CurrentAuth() auth: AuthContext, @Body() dto: MaterialDto) {
    return this.materiales.crearMaterial(auth.tenantId, dto);
  }

  @Patch(':id')
  actualizar(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() dto: MaterialDto) {
    return this.materiales.actualizarMaterial(auth.tenantId, id, dto);
  }

  @Delete(':id')
  eliminar(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.eliminarMaterial(auth.tenantId, id);
  }

  /**
   * Trae la imagen de una dirección web para verla antes de usarla como foto (no guarda nada). El
   * frontend la achica y la sube con `PUT :id/foto`: se guarda la imagen, no la dirección.
   */
  @Post('foto-desde-url')
  @HttpCode(200)
  async fotoDesdeUrl(@Body() dto: FotoDesdeUrlDto, @Res() res: Response) {
    try {
      const { imagen, mime } = await traerImagen(dto.url);
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(imagen);
    } catch (err) {
      if (err instanceof ImagenWebError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  /** Foto ilustrativa (multipart, campo `foto`, PNG o JPG de hasta 200 KB). */
  @Put(':id/foto')
  @UseInterceptors(FileInterceptor('foto', { limits: { fileSize: 210 * 1024, files: 1 } }))
  subirFoto(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @UploadedFile() archivo?: Express.Multer.File) {
    return this.materiales.guardarFoto(auth.tenantId, id, archivo?.buffer);
  }

  @Delete(':id/foto')
  borrarFoto(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.borrarFoto(auth.tenantId, id);
  }

  @Get(':id/foto')
  async foto(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const { imagen, mime } = await this.materiales.foto(auth.tenantId, id);
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(imagen);
  }
}

@Modulo('materiales')
@Controller('listados-materiales')
export class ListadosController {
  constructor(private readonly materiales: MaterialesService) {}

  @Get()
  listar(@CurrentAuth() auth: AuthContext, @Query() q: ListarListadosQuery) {
    return this.materiales.listarListados(auth.tenantId, q);
  }

  @Post()
  crear(@CurrentAuth() auth: AuthContext, @Body() dto: ListadoDto) {
    return this.materiales.crearListado(auth, dto);
  }

  /** PDF de lo que se está cargando, sin guardarlo (al editar, con el id para que conserve los precios copiados). */
  @Post('vista-previa')
  @HttpCode(200)
  async vistaPrevia(@CurrentAuth() auth: AuthContext, @Body() dto: ListadoDto, @Res() res: Response, @Query('listadoId') listadoId?: string) {
    const pdf = await this.materiales.vistaPrevia(auth.tenantId, dto, listadoId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="Vista_previa.pdf"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  }

  @Get(':id')
  obtener(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.obtenerListado(auth.tenantId, id);
  }

  @Put(':id')
  actualizar(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Body() dto: ListadoDto) {
    return this.materiales.actualizarListado(auth.tenantId, id, dto);
  }

  @Delete(':id')
  eliminar(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.eliminarListado(auth.tenantId, id);
  }

  /** Copia los precios vigentes del catálogo (los guardados no cambian solos). */
  @Post(':id/actualizar-precios')
  @HttpCode(200)
  actualizarPrecios(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.actualizarPrecios(auth.tenantId, id);
  }

  @Post(':id/duplicar')
  duplicar(@CurrentAuth() auth: AuthContext, @Param('id') id: string) {
    return this.materiales.duplicarListado(auth, id);
  }

  @Get(':id/pdf')
  async pdf(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const { pdf, filename } = await this.materiales.pdf(auth.tenantId, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  }
}
