import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const INTENTOS = 5;
const ESPERA_INICIAL_MS = 2000;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  // Si Neon tarda o no responde justo al arrancar (P1001), reintenta antes de rendirse:
  // con un solo intento el proceso se cae y Render lo marca como caído.
  async onModuleInit() {
    for (let intento = 1; ; intento++) {
      try {
        await this.$connect();
        if (intento > 1) this.logger.log(`Conectado a la base en el intento ${intento}`);
        return;
      } catch (error) {
        if (intento >= INTENTOS) throw error;
        const espera = ESPERA_INICIAL_MS * 2 ** (intento - 1);
        this.logger.warn(
          `No se pudo conectar a la base (intento ${intento}/${INTENTOS}): ${(error as Error).message.split('\n')[0]}. Reintento en ${espera / 1000} s`,
        );
        await new Promise((resolve) => setTimeout(resolve, espera));
      }
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
