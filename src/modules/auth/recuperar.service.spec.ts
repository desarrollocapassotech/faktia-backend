import { JwtService } from '@nestjs/jwt';
import { EmailLog } from '../../shared/email/email';
import { RecuperarPasswordService } from './recuperar.service';
import { verificarPassword } from './password';

interface Cuenta {
  id: string;
  tenantId?: string;
  email: string;
  activo: boolean;
  passwordHash: string | null;
  tokenVersion: number;
  tenant?: { activo: boolean; nombreFantasia: string };
}

/** Prisma de mentira: solo lo que usa el servicio. */
function armar() {
  const usuarios: Cuenta[] = [
    { id: 'u1', tenantId: 't1', email: 'ana@ejemplo.com', activo: true, passwordHash: 'viejo', tokenVersion: 0, tenant: { activo: true, nombreFantasia: 'Herrería Uno' } },
    { id: 'u2', tenantId: 't2', email: 'ana@ejemplo.com', activo: true, passwordHash: 'viejo', tokenVersion: 3, tenant: { activo: true, nombreFantasia: 'Herrería Dos' } },
  ];
  const admins: Cuenta[] = [{ id: 'a1', email: 'admin@ejemplo.com', activo: true, passwordHash: 'viejo', tokenVersion: 0 }];
  const actualizar = (lista: Cuenta[]) => async ({ where, data }: { where: Partial<Cuenta>; data: { passwordHash: string } }) => {
    const c = lista.find((x) => x.id === where.id && x.tokenVersion === where.tokenVersion && (!where.tenantId || x.tenantId === where.tenantId));
    if (!c) return { count: 0 };
    c.passwordHash = data.passwordHash;
    c.tokenVersion += 1;
    return { count: 1 };
  };
  const prisma = {
    usuario: {
      findMany: async ({ where }: { where: { email: string } }) => usuarios.filter((u) => u.email === where.email && u.activo),
      findUnique: async ({ where }: { where: { tenantId_id: { tenantId: string; id: string } } }) =>
        usuarios.find((u) => u.id === where.tenantId_id.id && u.tenantId === where.tenantId_id.tenantId) ?? null,
      updateMany: actualizar(usuarios),
    },
    administradorPlataforma: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) => admins.find((a) => a.email === where.email || a.id === where.id) ?? null,
      updateMany: actualizar(admins),
    },
  };
  const config = { getOrThrow: (k: string) => (k === 'JWT_SECRET' ? 'secreto-de-prueba' : 'https://app.ejemplo.com') };
  const email = new EmailLog();
  const servicio = new RecuperarPasswordService(prisma as never, new JwtService({}), config as never, email);
  const esperar = () => new Promise((r) => setTimeout(r, 30));
  const tokens = () => email.enviados.flatMap((e) => [...e.texto.matchAll(/token=([^\s]+)/g)].map((m) => decodeURIComponent(m[1])));
  return { servicio, email, usuarios, admins, esperar, tokens };
}

describe('RecuperarPasswordService', () => {
  it('responde lo mismo exista o no el correo, y solo manda si existe', async () => {
    const { servicio, email, esperar } = armar();
    const a = servicio.pedir('usuario', 'nadie@ejemplo.com');
    const b = servicio.pedir('usuario', 'ANA@ejemplo.com');
    await esperar();
    expect(a).toEqual(b);
    expect(email.enviados).toHaveLength(1);
    expect(email.enviados[0].para).toEqual(['ana@ejemplo.com']);
  });

  it('con cuenta en dos empresas manda un enlace por cada una', async () => {
    const { servicio, email, esperar, tokens } = armar();
    servicio.pedir('usuario', 'ana@ejemplo.com');
    await esperar();
    expect(tokens()).toHaveLength(2);
    expect(email.enviados[0].texto).toContain('Herrería Uno');
    expect(email.enviados[0].texto).toContain('Herrería Dos');
    expect(email.enviados[0].texto).toContain('https://app.ejemplo.com/restablecer?token=');
  });

  it('cambia la contraseña, cierra las sesiones y el enlace no sirve dos veces', async () => {
    const { servicio, usuarios, esperar, tokens } = armar();
    servicio.pedir('usuario', 'ana@ejemplo.com');
    await esperar();
    const [deUno] = tokens();
    await servicio.restablecer('usuario', deUno, 'una-contraseña-nueva');
    expect(await verificarPassword('una-contraseña-nueva', usuarios[0].passwordHash!)).toBe(true);
    expect(usuarios[0].tokenVersion).toBe(1);
    expect(usuarios[1].passwordHash).toBe('viejo');
    await expect(servicio.restablecer('usuario', deUno, 'otra-contraseña-más')).rejects.toThrow('El enlace venció o ya se usó');
  });

  it('pide una contraseña de al menos 10 letras', async () => {
    const { servicio, esperar, tokens } = armar();
    servicio.pedir('usuario', 'ana@ejemplo.com');
    await esperar();
    await expect(servicio.restablecer('usuario', tokens()[0], 'corta')).rejects.toThrow('al menos 10');
  });

  it('el enlace de un administrador no sirve para una empresa, ni al revés', async () => {
    const { servicio, admins, esperar, tokens } = armar();
    servicio.pedir('admin', 'admin@ejemplo.com');
    servicio.pedir('usuario', 'ana@ejemplo.com');
    await esperar();
    const [deAdmin, deUsuario] = tokens();
    await expect(servicio.restablecer('usuario', deAdmin, 'una-contraseña-nueva')).rejects.toThrow('El enlace venció');
    await expect(servicio.restablecer('admin', deUsuario, 'una-contraseña-nueva')).rejects.toThrow('El enlace venció');
    await servicio.restablecer('admin', deAdmin, 'una-contraseña-nueva');
    expect(admins[0].tokenVersion).toBe(1);
  });

  it('rechaza un enlace inventado o tocado', async () => {
    const { servicio } = armar();
    await expect(servicio.restablecer('usuario', 'cualquier.cosa.inventada', 'una-contraseña-nueva')).rejects.toThrow('El enlace venció');
  });
});
