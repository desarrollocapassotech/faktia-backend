import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { ClientesModule } from '../clientes';
import { MaterialesModule } from '../materiales';
import { TenantsModule } from '../tenants';
import { CajaController } from './caja.controller';
import { CajaService } from './caja.service';

@Module({
  imports: [AuthModule, MaterialesModule, ClientesModule, TenantsModule],
  controllers: [CajaController],
  providers: [CajaService],
  exports: [CajaService],
})
export class CajaModule {}
