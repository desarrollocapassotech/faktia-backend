import { PrismaClient } from '@prisma/client';
import { hashPassword, normalizarEmail, validarPassword } from '../src/modules/auth/password';
import { leerArgs, requerido } from './args';

const USO = `  NUEVA_PASSWORD='…' npm run crear-admin -- --email admin@capasso.tech [--nombre "Elías"]

  Crea un administrador del panel /admin de Faktia, o le cambia la contraseña si ya existe
  (y cierra sus sesiones). La contraseña va por la variable NUEVA_PASSWORD, nunca por argumento.`;

async function main() {
  const args = leerArgs();
  const email = normalizarEmail(requerido(args, 'email', USO));
  const password = process.env.NUEVA_PASSWORD ?? '';
  const error = validarPassword(password);
  if (error) throw new Error(`${error} (definila en NUEVA_PASSWORD)`);
  const prisma = new PrismaClient();
  try {
    const passwordHash = await hashPassword(password);
    const a = await prisma.administradorPlataforma.upsert({
      where: { email },
      create: { email, nombre: args.nombre ?? null, passwordHash },
      update: { passwordHash, activo: true, tokenVersion: { increment: 1 }, ...(args.nombre ? { nombre: args.nombre } : {}) },
    });
    console.log(`Administrador listo: ${a.email}. Entra en /admin.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message ?? err);
  process.exit(1);
});
