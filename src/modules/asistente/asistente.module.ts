import { Module } from '@nestjs/common';
import { CajaModule } from '../caja';
import { ClientesModule } from '../clientes';
import { CuentaCorrienteModule } from '../cuenta-corriente';
import { MaterialesModule } from '../materiales';
import { PresupuestosModule } from '../presupuestos';
import { TenantsModule } from '../tenants';
import { AsistenteController } from './asistente.controller';
import { AsistenteService } from './asistente.service';
import { ConsultasAsistenteService } from './consultas.service';
import { ClaudeClient } from './claude.client';
import { GeminiClient } from './gemini.client';
import { ModeloIaService } from './modelo-ia.service';

@Module({
  imports: [CajaModule, ClientesModule, CuentaCorrienteModule, MaterialesModule, PresupuestosModule, TenantsModule],
  controllers: [AsistenteController],
  providers: [AsistenteService, ConsultasAsistenteService, GeminiClient, ClaudeClient, ModeloIaService],
  exports: [ConsultasAsistenteService, ModeloIaService],
})
export class AsistenteModule {}
