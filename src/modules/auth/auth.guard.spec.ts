import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from './auth.guard';
import type { AuthService } from './auth.service';
import { ADMIN_KEY, API_KEY_SCOPES, EMPLEADO_KEY, IS_PUBLIC_KEY, MODULO_KEY } from './decorators';
import type { AdminAuthService } from './admin-auth.service';
import type { FirebaseFederacionService } from './firebase-federacion.service';
import type { IntegracionesService } from './integraciones.service';

function contexto(headers: Record<string, string>, request: Record<string, unknown> = {}) {
  Object.assign(request, { headers });
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

type Meta = { publica?: boolean; scopes?: string[]; modulo?: string | string[]; admin?: boolean; empleado?: boolean };

function reflector(meta: Meta) {
  return {
    getAllAndOverride: (key: string) =>
      key === IS_PUBLIC_KEY
        ? meta.publica
        : key === API_KEY_SCOPES
          ? meta.scopes
          : key === MODULO_KEY
            ? meta.modulo === undefined
              ? undefined
              : [meta.modulo].flat()
            : key === ADMIN_KEY
              ? meta.admin
              : key === EMPLEADO_KEY
                ? meta.empleado
                : undefined,
  } as unknown as Reflector;
}

describe('AuthGuard', () => {
  const authService = {
    validarSesion: jest.fn(async (token: string) => {
      if (token === 'empleado') return { tenantId: 't1', tipo: 'usuario', usuarioId: 'u2', scopes: [], modulos: ['caja'], perfil: 'EMPLEADO' };
      if (token !== 'ok') throw new UnauthorizedException();
      return { tenantId: 't1', tipo: 'usuario', usuarioId: 'u1', scopes: [], modulos: ['recibos', 'proyectos'], perfil: 'ADMINISTRADOR' };
    }),
  } as unknown as AuthService;
  const integraciones = {
    validarApiKey: jest.fn(async (clave: string) => {
      if (clave !== 'fct_buena') throw new UnauthorizedException();
      return { tenantId: 't1', tipo: 'integracion', integracionId: 'i1', scopes: ['acceso:emitir'], modulos: ['comprobantes'] };
    }),
  } as unknown as IntegracionesService;
  const federacion = {
    validar: jest.fn(async (token: string) =>
      token === 'firebase-ok'
        ? { tenantId: 't1', tipo: 'integracion', integracionId: 'i2', usuarioId: 'u9', scopes: ['comprobantes:read'] }
        : null,
    ),
  } as unknown as FirebaseFederacionService;
  const adminAuth = {
    validar: jest.fn(async (token: string) => {
      if (token !== 'admin-ok') throw new UnauthorizedException();
      return { administradorId: 'a1', email: 'admin@faktia.test' };
    }),
  } as unknown as AdminAuthService;
  const guard = (meta: Meta) =>
    new AuthGuard(reflector(meta), authService, integraciones, federacion, adminAuth);

  it('deja pasar rutas @Public() sin header', async () => {
    await expect(guard({ publica: true }).canActivate(contexto({}))).resolves.toBe(true);
  });

  it('exige Bearer en rutas protegidas', async () => {
    await expect(guard({}).canActivate(contexto({}))).rejects.toThrow(UnauthorizedException);
  });

  it('carga el AuthContext en la request', async () => {
    const request: Record<string, unknown> = {};
    await guard({}).canActivate(contexto({ authorization: 'Bearer ok' }, request));
    expect(request.auth).toMatchObject({ tenantId: 't1', usuarioId: 'u1' });
  });

  describe('panel de administración (@SoloAdministrador)', () => {
    it('acepta la sesión de un administrador y no arma AuthContext', async () => {
      const request: Record<string, unknown> = {};
      await guard({ admin: true }).canActivate(contexto({ authorization: 'Bearer admin-ok' }, request));
      expect(request.admin).toMatchObject({ administradorId: 'a1' });
      expect(request.auth).toBeUndefined();
    });
    it('rechaza la sesión de una empresa y la API key', async () => {
      await expect(guard({ admin: true }).canActivate(contexto({ authorization: 'Bearer ok' }))).rejects.toThrow(UnauthorizedException);
      await expect(guard({ admin: true }).canActivate(contexto({ 'x-api-key': 'fct_buena' }))).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('módulos por empresa (@Modulo)', () => {
    it('deja pasar si la empresa tiene el módulo', async () => {
      await expect(guard({ modulo: 'proyectos' }).canActivate(contexto({ authorization: 'Bearer ok' }))).resolves.toBe(true);
    });
    it('responde 403 si la empresa no lo tiene habilitado', async () => {
      await expect(guard({ modulo: 'importaciones' }).canActivate(contexto({ authorization: 'Bearer ok' }))).rejects.toThrow(ForbiddenException);
    });
    it('con varios módulos, alcanza con tener uno', async () => {
      await expect(guard({ modulo: ['materiales', 'proyectos'] }).canActivate(contexto({ authorization: 'Bearer ok' }))).resolves.toBe(true);
      await expect(guard({ modulo: ['materiales', 'caja'] }).canActivate(contexto({ authorization: 'Bearer ok' }))).rejects.toThrow(ForbiddenException);
    });
    it('también con API key (la API pública es el módulo integraciones)', async () => {
      await expect(
        guard({ scopes: ['acceso:emitir'], modulo: 'integraciones' }).canActivate(contexto({ 'x-api-key': 'fct_buena' })),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('perfil empleado', () => {
    it('solo entra a las rutas marcadas con @AccesoEmpleado', async () => {
      await expect(guard({ modulo: 'caja', empleado: true }).canActivate(contexto({ authorization: 'Bearer empleado' }))).resolves.toBe(true);
      await expect(guard({ modulo: 'caja' }).canActivate(contexto({ authorization: 'Bearer empleado' }))).rejects.toThrow(ForbiddenException);
      await expect(guard({}).canActivate(contexto({ authorization: 'Bearer empleado' }))).rejects.toThrow(ForbiddenException);
    });
    it('el administrador entra a todo, marcado o no', async () => {
      await expect(guard({}).canActivate(contexto({ authorization: 'Bearer ok' }))).resolves.toBe(true);
      await expect(guard({ empleado: true }).canActivate(contexto({ authorization: 'Bearer ok' }))).resolves.toBe(true);
    });
  });

  it('una API key no sirve en rutas de usuario', async () => {
    await expect(guard({}).canActivate(contexto({ 'x-api-key': 'fct_buena' }))).rejects.toThrow(UnauthorizedException);
  });

  describe('rutas @ApiKey', () => {
    it('aceptan la API key con los scopes pedidos', async () => {
      const request: Record<string, unknown> = {};
      await guard({ scopes: ['acceso:emitir'] }).canActivate(contexto({ 'x-api-key': 'fct_buena' }, request));
      expect(request.auth).toMatchObject({ tipo: 'integracion', integracionId: 'i1' });
    });

    it('rechazan la sesión de un usuario', async () => {
      await expect(guard({ scopes: ['acceso:emitir'] }).canActivate(contexto({ authorization: 'Bearer ok' }))).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rechazan una key sin el scope', async () => {
      await expect(guard({ scopes: ['items:write'] }).canActivate(contexto({ 'x-api-key': 'fct_buena' }))).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rechazan una key inválida', async () => {
      await expect(guard({ scopes: [] }).canActivate(contexto({ 'x-api-key': 'fct_mala' }))).rejects.toThrow(UnauthorizedException);
    });

    it('aceptan un token de Firebase federado con el scope', async () => {
      const request: Record<string, unknown> = {};
      await guard({ scopes: ['comprobantes:read'] }).canActivate(contexto({ authorization: 'Bearer firebase-ok' }, request));
      expect(request.auth).toMatchObject({ integracionId: 'i2', usuarioId: 'u9' });
    });

    it('rechazan un token de Firebase federado sin el scope', async () => {
      await expect(
        guard({ scopes: ['comprobantes:write'] }).canActivate(contexto({ authorization: 'Bearer firebase-ok' })),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
