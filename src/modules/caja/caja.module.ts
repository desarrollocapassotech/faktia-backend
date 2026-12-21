import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { MaterialesModule } from '../materiales';
import { CajaController } from './caja.controller';
import { CajaService } from './caja.service';

@Module({
  imports: [AuthModule, MaterialesModule],
  controllers: [CajaController],
  providers: [CajaService],
  exports: [CajaService],
})
export class CajaModule {}
