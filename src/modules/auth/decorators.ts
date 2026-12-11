import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { AdminContext, AuthContext } from './auth-context';
import type { Scope } from './claves';
import type { ModuloFaktia } from '../../shared/modulos/modulos';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const API_KEY_SCOPES = 'auth:apiKeyScopes';
export const MODULO_KEY = 'auth:modulo';
export const ADMIN_KEY = 'auth:soloAdministrador';

/** Marca una ruta como accesible sin sesión (el guard global la deja pasar). */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Ruta para sistemas integrados: exige `X-Api-Key` con TODOS los scopes indicados y
 * no acepta la sesión de un usuario (ARCHITECTURE.md §8.1).
 */
export const ApiKey = (...scopes: Scope[]) => SetMetadata(API_KEY_SCOPES, scopes);

/**
 * El controller (o la ruta) pertenece a un módulo que se habilita por empresa: si la empresa no lo
 * tiene, el guard responde 403 aunque la sesión o la API key sean válidas.
 */
export const Modulo = (modulo: ModuloFaktia) => SetMetadata(MODULO_KEY, modulo);

/** Inyecta el AuthContext armado por el guard. */
export const CurrentAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthContext =>
    ctx.switchToHttp().getRequest<{ auth: AuthContext }>().auth,
);

/**
 * Ruta del panel de administración de Faktia: exige la sesión de un administrador de plataforma
 * (no sirven la sesión de una empresa ni una API key).
 */
export const SoloAdministrador = () => SetMetadata(ADMIN_KEY, true);

/** Inyecta el AdminContext de una ruta @SoloAdministrador(). */
export const CurrentAdmin = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AdminContext => ctx.switchToHttp().getRequest<{ admin: AdminContext }>().admin,
);
