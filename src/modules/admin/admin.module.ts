import { Module } from '@nestjs/common';
import { AsistenteModule } from '../asistente';
import { AuthModule } from '../auth';
import { ComprobantesModule } from '../comprobantes';
import { TenantsModule } from '../tenants';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { ResumenPanelController } from './panel/resumen-panel.controller';
import { ResumenPanelService } from './panel/resumen-panel.service';

@Module({
  imports: [AsistenteModule, AuthModule, ComprobantesModule, TenantsModule],
  controllers: [ResumenPanelController, AdminController],
  providers: [AdminService, ResumenPanelService],
})
export class AdminModule {}
