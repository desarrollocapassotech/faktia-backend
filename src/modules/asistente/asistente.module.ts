import { Module } from '@nestjs/common';
import { ClientesModule } from '../clientes';
import { CuentaCorrienteModule } from '../cuenta-corriente';
import { MaterialesModule } from '../materiales';
import { PresupuestosModule } from '../presupuestos';
import { TenantsModule } from '../tenants';
import { AsistenteController } from './asistente.controller';
import { AsistenteService } from './asistente.service';
import { GeminiClient } from './gemini.client';

@Module({
  imports: [ClientesModule, CuentaCorrienteModule, MaterialesModule, PresupuestosModule, TenantsModule],
  controllers: [AsistenteController],
  providers: [AsistenteService, GeminiClient],
})
export class AsistenteModule {}
