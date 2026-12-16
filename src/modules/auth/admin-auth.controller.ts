import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { IsEmail, IsString, MaxLength } from 'class-validator';
import type { AdminContext } from './auth-context';
import { AdminAuthService } from './admin-auth.service';
import { CurrentAdmin, Public, SoloAdministrador } from './decorators';
import { OlvidePasswordDto, RestablecerPasswordDto } from './dto/recuperar.dto';
import { RecuperarPasswordService } from './recuperar.service';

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
  constructor(
    private readonly adminAuth: AdminAuthService,
    private readonly recuperar: RecuperarPasswordService,
  ) {}

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @Post('olvide-password')
  @HttpCode(200)
  olvidePassword(@Body() dto: OlvidePasswordDto) {
    return this.recuperar.pedir('admin', dto.email);
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('restablecer-password')
  @HttpCode(200)
  restablecerPassword(@Body() dto: RestablecerPasswordDto) {
    return this.recuperar.restablecer('admin', dto.token, dto.password);
  }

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
