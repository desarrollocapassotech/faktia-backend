import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EMAIL_PORT, type EmailPort } from '../../shared/email/email';
import { PrismaService } from '../../shared/prisma/prisma.service';
import { sha256Hex } from './claves';
import { hashPassword, normalizarEmail, validarPassword } from './password';

const VIGENCIA = '1h';
const ENLACE_INVALIDO = 'El enlace venció o ya se usó. Pedí uno nuevo.';

type Quien = 'usuario' | 'admin';

interface PayloadRecuperar {
  sub: string;
  /** La empresa del usuario (los administradores no tienen). */
  tid?: string;
  /** Huella de la contraseña y la versión de sesión: si cualquiera cambia, el enlace deja de valer. */
  h: string;
  rec: Quien;
}

const huella = (passwordHash: string | null, tokenVersion: number) => sha256Hex(`${passwordHash ?? ''}:${tokenVersion}`).slice(0, 24);

const escapar = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * "Olvidé mi contraseña", para los usuarios de las empresas y para los administradores de Faktia.
 * El enlace va firmado (sin tabla): vence en una hora y sirve una sola vez, porque deja de coincidir
 * en cuanto cambia la contraseña. Nunca se dice si el correo existe.
 */
@Injectable()
export class RecuperarPasswordService {
  private readonly logger = new Logger(RecuperarPasswordService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Inject(EMAIL_PORT) private readonly email: EmailPort,
  ) {}

  private secreto(quien: Quien): string {
    return `${this.config.getOrThrow<string>('JWT_SECRET')}:recuperar-${quien}`;
  }

  private front(): string {
    return (this.config.getOrThrow<string>('FRONTEND_URL').split(',')[0] ?? '').trim().replace(/\/+$/, '');
  }

  /** Responde igual exista o no el correo, y sin esperar el envío (para no delatarlo por el tiempo). */
  pedir(quien: Quien, emailCrudo: string): { mensaje: string } {
    const email = normalizarEmail(emailCrudo);
    void this.enviar(quien, email).catch((e: Error) => this.logger.warn(`No se pudo mandar el enlace para cambiar la contraseña: ${e.message}`));
    return { mensaje: 'Si ese correo tiene cuenta, te llega un enlace para crear una contraseña nueva. Fijate también en correo no deseado.' };
  }

  private async enviar(quien: Quien, email: string): Promise<void> {
    const ruta = quien === 'admin' ? '/admin/restablecer' : '/restablecer';
    const enlace = async (id: string, passwordHash: string | null, tokenVersion: number, tenantId?: string) => {
      const payload: PayloadRecuperar = { sub: id, ...(tenantId ? { tid: tenantId } : {}), h: huella(passwordHash, tokenVersion), rec: quien };
      const token = await this.jwt.signAsync(payload, { secret: this.secreto(quien), expiresIn: VIGENCIA });
      return `${this.front()}${ruta}?token=${encodeURIComponent(token)}`;
    };

    let enlaces: Array<{ empresa?: string; url: string }>;
    if (quien === 'admin') {
      const a = await this.prisma.administradorPlataforma.findUnique({ where: { email }, select: { id: true, activo: true, passwordHash: true, tokenVersion: true } });
      if (!a?.activo) return;
      enlaces = [{ url: await enlace(a.id, a.passwordHash, a.tokenVersion) }];
    } else {
      // El mismo correo puede tener cuenta en más de una empresa: un enlace por cada una.
      const usuarios = await this.prisma.usuario.findMany({
        where: { email, activo: true, tenant: { activo: true } },
        select: { id: true, tenantId: true, passwordHash: true, tokenVersion: true, tenant: { select: { nombreFantasia: true } } },
        orderBy: { createdAt: 'asc' },
      });
      if (!usuarios.length) return;
      enlaces = await Promise.all(usuarios.map(async (u) => ({ empresa: u.tenant.nombreFantasia, url: await enlace(u.id, u.passwordHash, u.tokenVersion, u.tenantId) })));
    }

    const varias = enlaces.length > 1;
    const intro = varias ? 'Tu correo tiene cuenta en más de una empresa. Tocá el enlace de la que quieras cambiar:' : 'Tocá el botón para crear una contraseña nueva:';
    const cierre = 'El enlace vale por una hora y sirve una sola vez. Si no lo pediste vos, ignorá este correo: tu contraseña sigue igual.';
    const boton = (url: string, texto: string) =>
      `<p><a href="${escapar(url)}" style="display:inline-block;background:#1E3A4C;color:#F2F1EC;padding:12px 20px;border-radius:4px;text-decoration:none;font-weight:600">${escapar(texto)}</a></p>`;
    await this.email.enviar({
      para: [email],
      asunto: quien === 'admin' ? 'Cambiá tu contraseña del panel de Faktia' : 'Cambiá tu contraseña de Faktia',
      html: [
        `<div style="font-family:Arial,sans-serif;color:#1B262D;font-size:15px;line-height:1.5">`,
        `<p>Hola. Pediste cambiar tu contraseña de Faktia.</p>`,
        `<p>${intro}</p>`,
        ...enlaces.map((e) => boton(e.url, e.empresa ? `Cambiar la de ${e.empresa}` : 'Crear contraseña nueva')),
        `<p style="color:#4A5258;font-size:13px">${cierre}</p>`,
        `</div>`,
      ].join(''),
      texto: ['Hola. Pediste cambiar tu contraseña de Faktia.', intro, ...enlaces.map((e) => (e.empresa ? `${e.empresa}: ${e.url}` : e.url)), cierre].join('\n\n'),
    });
  }

  /** Cambia la contraseña y cierra todas las sesiones abiertas de esa cuenta. */
  async restablecer(quien: Quien, token: string, password: string): Promise<{ mensaje: string }> {
    const error = validarPassword(password);
    if (error) throw new BadRequestException(error);
    let p: PayloadRecuperar;
    try {
      p = await this.jwt.verifyAsync<PayloadRecuperar>(token, { secret: this.secreto(quien), algorithms: ['HS256'] });
    } catch {
      throw new BadRequestException(ENLACE_INVALIDO);
    }
    if (p.rec !== quien || typeof p.sub !== 'string') throw new BadRequestException(ENLACE_INVALIDO);
    const passwordHash = await hashPassword(password);

    if (quien === 'admin') {
      const a = await this.prisma.administradorPlataforma.findUnique({ where: { id: p.sub }, select: { activo: true, passwordHash: true, tokenVersion: true } });
      if (!a?.activo || huella(a.passwordHash, a.tokenVersion) !== p.h) throw new BadRequestException(ENLACE_INVALIDO);
      // Solo si nadie la cambió mientras tanto: dos usos al mismo tiempo no pasan los dos.
      const { count } = await this.prisma.administradorPlataforma.updateMany({
        where: { id: p.sub, tokenVersion: a.tokenVersion },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      });
      if (!count) throw new BadRequestException(ENLACE_INVALIDO);
    } else {
      if (typeof p.tid !== 'string') throw new BadRequestException(ENLACE_INVALIDO);
      const u = await this.prisma.usuario.findUnique({
        where: { tenantId_id: { tenantId: p.tid, id: p.sub } },
        select: { activo: true, passwordHash: true, tokenVersion: true, tenant: { select: { activo: true } } },
      });
      if (!u?.activo || !u.tenant.activo || huella(u.passwordHash, u.tokenVersion) !== p.h) throw new BadRequestException(ENLACE_INVALIDO);
      const { count } = await this.prisma.usuario.updateMany({
        where: { tenantId: p.tid, id: p.sub, tokenVersion: u.tokenVersion },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      });
      if (!count) throw new BadRequestException(ENLACE_INVALIDO);
    }
    return { mensaje: 'Listo: ya podés entrar con tu contraseña nueva.' };
  }
}
