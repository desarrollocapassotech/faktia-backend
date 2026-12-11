import { Module } from '@nestjs/common';
import { AuthModule } from '../auth';
import { TenantsModule } from '../tenants';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AuthModule, TenantsModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
