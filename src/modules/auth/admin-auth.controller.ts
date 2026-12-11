import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsEmail, IsString, MaxLength } from 'class-validator';
import type { AdminContext } from './auth-context';
import { AdminAuthService } from './admin-auth.service';
import { CurrentAdmin, Public, SoloAdministrador } from './decorators';

export class LoginAdminDto {
  @IsEmail({}, { message: 'El email no es válido.' })
  email: string;

  @IsString()
  @MaxLength(200)
  password: string;
}

/** Ingreso al panel de administración de Faktia. */
@ApiExcludeController()
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly adminAuth: AdminAuthService) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginAdminDto) {
    return this.adminAuth.login(dto.email, dto.password);
  }

  @SoloAdministrador()
  @Get('me')
  me(@CurrentAdmin() admin: AdminContext) {
    return this.adminAuth.perfil(admin);
  }
}
