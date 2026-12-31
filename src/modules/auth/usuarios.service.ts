import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { PerfilUsuario } from './auth-context';
import { hashPassword, normalizarEmail } from './password';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Contraseña temporal para entregar una sola vez (16 caracteres, sin ambiguos como 0/O o l/1). */
export function passwordTemporal(): string {
  const alfabeto = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(16);
  return Array.from(bytes, (b) => alfabeto[b % alfabeto.length]).join('');
}

/** Lo que el panel de administración ve de un usuario (nunca el hash). */
export interface UsuarioAdmin {
  id: string;
  email: string;
  nombre: string | null;
  activo: boolean;
  perfil: PerfilUsuario;
  tienePassword: boolean;
  creadoPor: string;
  ultimoAcceso: Date | null;
  createdAt: Date;
}

const SELECT_ADMIN = { id: true, email: true, nombre: true, activo: true, perfil: true, passwordHash: true, creadoPor: true, ultimoAcceso: true, createdAt: true } as const;
const vistaAdmin = (u: Prisma.UsuarioGetPayload<{ select: typeof SELECT_ADMIN }>): UsuarioAdmin => ({
  id: u.id,
  email: u.email,
  nombre: u.nombre,
  activo: u.activo,
  perfil: u.perfil,
  tienePassword: u.passwordHash !== null,
  creadoPor: u.creadoPor,
  ultimoAcceso: u.ultimoAcceso,
  createdAt: u.createdAt,
});

/**
 * Lo que otros módulos pueden saber de los usuarios de una empresa, y las operaciones del panel de
 * administración sobre sus accesos. Las contraseñas nuevas las genera el servidor y se devuelven una
 * sola vez; no quedan guardadas en claro en ningún lado.
 */
@Injectable()
export class UsuariosService {
  constructor(private readonly prisma: PrismaService) {}

  /** Emails de los administradores activos de la empresa (destinatarios de los avisos; los empleados no). */
  async emailsActivos(tenantId: string): Promise<string[]> {
    const filas = await this.prisma.usuario.findMany({ where: { tenantId, activo: true, perfil: 'ADMINISTRADOR' }, select: { email: true }, orderBy: { createdAt: 'asc' } });
    return filas.map((f) => f.email);
  }

  /** Email de un usuario de la empresa (por ejemplo, quien pide un aviso de prueba). */
  async email(tenantId: string, usuarioId: string): Promise<string | null> {
    const u = await this.prisma.usuario.findUnique({ where: { tenantId_id: { tenantId, id: usuarioId } }, select: { email: true } });
    return u?.email ?? null;
  }

  /** Nombre visible (o email) de cada usuario de la empresa, para mostrar quién cargó algo. */
  async nombres(tenantId: string, ids: string[]): Promise<Map<string, string>> {
    const unicos = [...new Set(ids)];
    if (!unicos.length) return new Map();
    const filas = await this.prisma.usuario.findMany({ where: { tenantId, id: { in: unicos } }, select: { id: true, nombre: true, email: true } });
    return new Map(filas.map((u) => [u.id, u.nombre?.trim() || u.email]));
  }

  // ── Panel de administración ──────────────────────────────────────────────

  /** Cantidad de usuarios activos y último acceso de cada empresa (para el listado del panel). */
  /** Panel general de CapassoTech: usuarios activos que entraron desde esa fecha, entre todas las empresas. */
  contarActivosDesde(desde: Date): Promise<number> {
    return this.prisma.usuario.count({ where: { activo: true, ultimoAcceso: { gte: desde }, tenant: { activo: true } } });
  }

  async resumenPorEmpresa(tenantIds: string[]): Promise<Map<string, { usuarios: number; ultimoAcceso: Date | null }>> {
    if (!tenantIds.length) return new Map();
    const grupos = await this.prisma.usuario.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: tenantIds }, activo: true },
      _count: { _all: true },
      _max: { ultimoAcceso: true },
    });
    return new Map(grupos.map((g) => [g.tenantId, { usuarios: g._count._all, ultimoAcceso: g._max.ultimoAcceso }]));
  }

  async listarDeEmpresa(tenantId: string): Promise<UsuarioAdmin[]> {
    const filas = await this.prisma.usuario.findMany({ where: { tenantId }, select: SELECT_ADMIN, orderBy: [{ activo: 'desc' }, { createdAt: 'asc' }] });
    return filas.map(vistaAdmin);
  }

  private emailValido(crudo: string): string {
    const email = normalizarEmail(crudo);
    if (!EMAIL.test(email)) throw new BadRequestException('El email no es válido.');
    return email;
  }

  /** Alta de un usuario en una empresa existente, con una contraseña temporal que se muestra una vez. */
  async crearEnEmpresa(tenantId: string, datos: { email: string; nombre?: string | null; perfil?: PerfilUsuario }): Promise<{ usuario: UsuarioAdmin; password: string }> {
    const email = this.emailValido(datos.email);
    const password = passwordTemporal();
    try {
      const u = await this.prisma.usuario.create({
        data: { tenantId, email, nombre: datos.nombre?.trim() || null, perfil: datos.perfil ?? 'ADMINISTRADOR', passwordHash: await hashPassword(password), creadoPor: 'admin' },
        select: SELECT_ADMIN,
      });
      return { usuario: vistaAdmin(u), password };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Esa empresa ya tiene un usuario con ese email.');
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') throw new NotFoundException('No encontramos esa empresa.');
      throw err;
    }
  }

  /**
   * Alta de una empresa con su primer usuario en un solo INSERT anidado (como el registro: `auth` no
   * importa `tenants`). La empresa nace con los módulos y etiquetas indicados.
   */
  async crearEmpresaConUsuario(datos: {
    nombreFantasia: string;
    slug: string;
    modulos: string[];
    etiquetaProyecto?: string;
    etiquetaProyectoPlural?: string;
    email: string;
    nombre?: string | null;
  }): Promise<{ tenantId: string; usuario: UsuarioAdmin; password: string }> {
    const email = this.emailValido(datos.email);
    const password = passwordTemporal();
    try {
      const u = await this.prisma.usuario.create({
        data: {
          email,
          nombre: datos.nombre?.trim() || null,
          passwordHash: await hashPassword(password),
          creadoPor: 'admin',
          tenant: {
            create: {
              slug: datos.slug,
              nombreFantasia: datos.nombreFantasia,
              modulosHabilitados: datos.modulos,
              ...(datos.etiquetaProyecto ? { etiquetaProyecto: datos.etiquetaProyecto } : {}),
              ...(datos.etiquetaProyectoPlural ? { etiquetaProyectoPlural: datos.etiquetaProyectoPlural } : {}),
            },
          },
        },
        select: { ...SELECT_ADMIN, tenantId: true },
      });
      return { tenantId: u.tenantId, usuario: vistaAdmin(u), password };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('Ya hay una empresa con ese identificador (slug).');
      throw err;
    }
  }

  private async buscar(tenantId: string, usuarioId: string) {
    const u = await this.prisma.usuario.findUnique({ where: { tenantId_id: { tenantId, id: usuarioId } }, select: { id: true } });
    if (!u) throw new NotFoundException('No encontramos ese usuario en la empresa.');
  }

  /** Activar o desactivar (desactivar cierra sus sesiones) y cambiar el nombre. */
  async actualizarEnEmpresa(tenantId: string, usuarioId: string, datos: { activo?: boolean; nombre?: string | null; perfil?: PerfilUsuario }): Promise<UsuarioAdmin> {
    await this.buscar(tenantId, usuarioId);
    const u = await this.prisma.usuario.update({
      where: { tenantId_id: { tenantId, id: usuarioId } },
      data: {
        activo: datos.activo,
        perfil: datos.perfil,
        nombre: datos.nombre === undefined ? undefined : datos.nombre?.trim() || null,
        ...(datos.activo === false ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: SELECT_ADMIN,
    });
    return vistaAdmin(u);
  }

  /** Contraseña temporal nueva (se muestra una vez) y cierre de todas sus sesiones. */
  async restablecerPassword(tenantId: string, usuarioId: string): Promise<{ password: string }> {
    await this.buscar(tenantId, usuarioId);
    const password = passwordTemporal();
    await this.prisma.usuario.update({
      where: { tenantId_id: { tenantId, id: usuarioId } },
      data: { passwordHash: await hashPassword(password), tokenVersion: { increment: 1 } },
    });
    return { password };
  }

  /** Invalida todas las sesiones abiertas del usuario (tiene que volver a ingresar). */
  async cerrarSesiones(tenantId: string, usuarioId: string): Promise<void> {
    await this.buscar(tenantId, usuarioId);
    await this.prisma.usuario.update({ where: { tenantId_id: { tenantId, id: usuarioId } }, data: { tokenVersion: { increment: 1 } } });
  }
}
