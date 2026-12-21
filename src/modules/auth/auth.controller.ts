import { Body, Controller, Get, HttpCode, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { AuthContext } from './auth-context';
import { AuthService } from './auth.service';
import { AccesoEmpleado, CurrentAuth, Public } from './decorators';
import { LoginDto } from './dto/login.dto';
import { ActualizarPerfilDto, CambiarPasswordDto } from './dto/perfil.dto';
import { OlvidePasswordDto, RestablecerPasswordDto } from './dto/recuperar.dto';
import { RegistroDto } from './dto/registro.dto';
import { RecuperarPasswordService } from './recuperar.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly recuperar: RecuperarPasswordService,
  ) {}

  /** Manda el enlace para crear una contraseña nueva. Responde igual exista o no el correo. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @Post('olvide-password')
  @HttpCode(200)
  olvidePassword(@Body() dto: OlvidePasswordDto) {
    return this.recuperar.pedir('usuario', dto.email);
  }

  /** Cambia la contraseña con el enlace del correo y cierra las sesiones abiertas. */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('restablecer-password')
  @HttpCode(200)
  restablecerPassword(@Body() dto: RestablecerPasswordDto) {
    return this.recuperar.restablecer('usuario', dto.token, dto.password);
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('registro')
  @HttpCode(201)
  registro(@Body() dto: RegistroDto) {
    return this.authService.registrar(dto);
  }

  @AccesoEmpleado()
  @Get('me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.authService.perfil(auth);
  }

  @AccesoEmpleado()
  @Patch('me')
  actualizarPerfil(@CurrentAuth() auth: AuthContext, @Body() dto: ActualizarPerfilDto) {
    return this.authService.actualizarPerfil(auth, dto);
  }

  /** Devuelve una sesión nueva: cambiar la contraseña cierra todas las anteriores. */
  @AccesoEmpleado()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password')
  @HttpCode(200)
  cambiarPassword(@CurrentAuth() auth: AuthContext, @Body() dto: CambiarPasswordDto) {
    return this.authService.cambiarPassword(auth, dto);
  }
}
