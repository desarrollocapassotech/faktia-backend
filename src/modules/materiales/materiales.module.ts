import { Module } from '@nestjs/common';
import { TenantsModule } from '../tenants';
import { CuentaProveedoresController } from './cuenta-proveedores.controller';
import { CuentaProveedoresService } from './cuenta-proveedores.service';
import { ListadosController, MaterialesController, ProveedoresController } from './materiales.controller';
import { MaterialesService } from './materiales.service';

@Module({
  imports: [TenantsModule],
  controllers: [ProveedoresController, MaterialesController, ListadosController, CuentaProveedoresController],
  providers: [MaterialesService, CuentaProveedoresService],
  exports: [MaterialesService, CuentaProveedoresService],
})
export class MaterialesModule {}
