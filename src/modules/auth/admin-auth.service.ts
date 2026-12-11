import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { AdminContext } from './auth-context';
import { hashPassword, normalizarEmail, verificarPassword } from './password';

const CREDENCIALES_INVALIDAS = 'Email o contraseña incorrectos.';
const SESION_INVALIDA = 'La sesión de administrador expiró o no es válida.';

interface AdminJwtPayload {
  sub: string;
  tv: number;
  adm: 1;
}

/**
 * Sesión de los administradores de Faktia (panel /admin). El JWT se firma con una clave derivada
 * de JWT_SECRET distinta de la de las empresas: un token de empresa no sirve en el panel y un token
 * de administrador no sirve en la app de una empresa.
 */
@Injectable()
export class AdminAuthService {
  private hashRelleno?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private get secreto(): string {
    return `${this.config.getOrThrow<string>('JWT_SECRET')}:administracion-faktia`;
  }

  async login(emailCrudo: string, password: string) {
    const email = normalizarEmail(emailCrudo);
    const admin = await this.prisma.administradorPlataforma.findUnique({ where: { email } });
    if (!admin || !admin.activo) {
      // Se compara igual, para no revelar por tiempo qué emails existen.
      this.hashRelleno ??= hashPassword('relleno-que-nunca-coincide');
      await verificarPassword(password, await this.hashRelleno);
      throw new UnauthorizedException(CREDENCIALES_INVALIDAS);
    }
    if (!(await verificarPassword(password, admin.passwordHash))) throw new UnauthorizedException(CREDENCIALES_INVALIDAS);
    await this.prisma.administradorPlataforma.update({ where: { id: admin.id }, data: { ultimoAcceso: new Date() } });
    const payload: AdminJwtPayload = { sub: admin.id, tv: admin.tokenVersion, adm: 1 };
    return {
      accessToken: await this.jwt.signAsync(payload, { secret: this.secreto, expiresIn: '8h' }),
      administrador: { id: admin.id, email: admin.email, nombre: admin.nombre },
    };
  }

  async validar(token: string): Promise<AdminContext> {
    let payload: AdminJwtPayload;
    try {
      payload = await this.jwt.verifyAsync<AdminJwtPayload>(token, { secret: this.secreto, algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException(SESION_INVALIDA);
    }
    if (payload.adm !== 1) throw new UnauthorizedException(SESION_INVALIDA);
    const admin = await this.prisma.administradorPlataforma.findUnique({ where: { id: payload.sub }, select: { id: true, email: true, activo: true, tokenVersion: true } });
    if (!admin || !admin.activo || admin.tokenVersion !== payload.tv) throw new UnauthorizedException(SESION_INVALIDA);
    return { administradorId: admin.id, email: admin.email };
  }

  async perfil(ctx: AdminContext) {
    const a = await this.prisma.administradorPlataforma.findUniqueOrThrow({ where: { id: ctx.administradorId }, select: { id: true, email: true, nombre: true } });
    return { administrador: a };
  }
}
