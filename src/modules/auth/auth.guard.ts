import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AdminContext, AuthContext } from './auth-context';
import { AuthService } from './auth.service';
import type { Scope } from './claves';
import { ADMIN_KEY, API_KEY_SCOPES, EMPLEADO_KEY, IS_PUBLIC_KEY, MODULO_KEY } from './decorators';
import { AdminAuthService } from './admin-auth.service';
import { MODULO_DESHABILITADO, type ModuloFaktia } from '../../shared/modulos/modulos';

export const SOLO_ADMINISTRADOR = 'Tu usuario no tiene permiso para entrar acá. Pedíselo a quien administra la cuenta.';
import { FirebaseFederacionService } from './firebase-federacion.service';
import { IntegracionesService } from './integraciones.service';

/**
 * Guard global: toda ruta requiere sesión salvo las marcadas con @Public().
 * Las rutas @ApiKey(...) son solo para integraciones: exigen `X-Api-Key` con los scopes
 * pedidos y rechazan la sesión de usuario (opcional `X-Usuario-Email`: quién actúa, para
 * la auditoría). En el resto, `X-Api-Key` no sirve.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
    private readonly integraciones: IntegracionesService,
    private readonly federacion: FirebaseFederacionService,
    private readonly adminAuth: AdminAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets);
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<Request & { auth?: AuthContext; admin?: AdminContext }>();

    // Panel de administración: solo la sesión de un administrador de Faktia.
    if (this.reflector.getAllAndOverride<boolean>(ADMIN_KEY, targets) === true) {
      const bearer = request.headers.authorization;
      if (!bearer?.startsWith('Bearer ')) throw new UnauthorizedException('Falta la sesión de administrador.');
      request.admin = await this.adminAuth.validar(bearer.slice('Bearer '.length).trim());
      return true;
    }
    const scopes = this.reflector.getAllAndOverride<Scope[] | undefined>(API_KEY_SCOPES, targets);

    if (Array.isArray(scopes)) {
      const clave = request.headers['x-api-key'];
      if (typeof clave !== 'string' || !clave) {
        // Sin API key: integraciones sin backend pueden usar su sesión de Firebase (federación).
        const bearer = request.headers.authorization;
        const federado = bearer?.startsWith('Bearer ')
          ? await this.federacion.validar(bearer.slice('Bearer '.length).trim())
          : null;
        if (!federado) throw new UnauthorizedException('Falta el header X-Api-Key.');
        this.exigirScopes(federado, scopes);
        request.auth = federado;
        this.exigirModulo(federado, targets);
        return true;
      }
      const auth = await this.integraciones.validarApiKey(clave);
      this.exigirScopes(auth, scopes);
      const email = request.headers['x-usuario-email'];
      this.exigirModulo(auth, targets);
      request.auth = typeof email === 'string' && email.trim() ? await this.integraciones.actuarComo(auth, email) : auth;
      return true;
    }

    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Falta la sesión.');
    }

    request.auth = await this.authService.validarSesion(header.slice('Bearer '.length).trim());
    this.exigirModulo(request.auth, targets);
    this.exigirPerfil(request.auth, targets);
    return true;
  }

  /** Rutas de un módulo que la empresa no tiene habilitado: 403 (el frontend ya no las muestra). */
  private exigirModulo(auth: AuthContext, targets: Parameters<Reflector['getAllAndOverride']>[1]) {
    const modulos = this.reflector.getAllAndOverride<ModuloFaktia[] | undefined>(MODULO_KEY, targets);
    if (modulos?.length && !modulos.some((m) => (auth.modulos ?? []).includes(m))) throw new ForbiddenException(MODULO_DESHABILITADO);
  }

  /** El empleado solo entra a lo marcado con @AccesoEmpleado(): todo lo demás le da 403. */
  private exigirPerfil(auth: AuthContext, targets: Parameters<Reflector['getAllAndOverride']>[1]) {
    if (auth.perfil !== 'EMPLEADO') return;
    if (this.reflector.getAllAndOverride<boolean>(EMPLEADO_KEY, targets) !== true) throw new ForbiddenException(SOLO_ADMINISTRADOR);
  }

  private exigirScopes(auth: AuthContext, scopes: Scope[]) {
    const faltan = scopes.filter((s) => !auth.scopes.includes(s));
    if (faltan.length) throw new ForbiddenException(`La API key no tiene permiso para: ${faltan.join(', ')}.`);
  }
}
