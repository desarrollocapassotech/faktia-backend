import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { Consumo } from './claude.client';

export interface NuevaConsulta {
  tenantId: string;
  usuarioId?: string;
  pregunta: string;
  respuesta: string;
  herramienta?: string;
  tema?: string;
  error?: boolean;
  /** Qué modelo contestó y cuánto costó. */
  consumo?: Consumo;
}

const POR_PAGINA = 50;

/** Lo que preguntan las empresas al asistente. Se guarda para el panel de Faktia; las empresas no lo ven. */
@Injectable()
export class ConsultasAsistenteService {
  private readonly logger = new Logger(ConsultasAsistenteService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** No demora la respuesta: si no se puede guardar, queda solo el aviso en el log. */
  guardar(c: NuevaConsulta): void {
    const { consumo, ...datos } = c;
    this.prisma.consultaAsistente
      .create({ data: { ...datos, ...consumo, pregunta: c.pregunta.slice(0, 500), respuesta: c.respuesta.slice(0, 4000) } })
      .catch((e: Error) => this.logger.warn(`No se pudo guardar la consulta: ${e.message}`));
  }

  /** De la más nueva a la más vieja, de a 50. `antesDe`: la fecha de la última que ya se vio. */
  async listar(q: { tenantId?: string; antesDe?: string }) {
    const antesDe = q.antesDe ? new Date(q.antesDe) : null;
    const filas = await this.prisma.consultaAsistente.findMany({
      where: { ...(q.tenantId ? { tenantId: q.tenantId } : {}), ...(antesDe && !Number.isNaN(antesDe.getTime()) ? { createdAt: { lt: antesDe } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: POR_PAGINA + 1,
      include: { tenant: { select: { nombreFantasia: true } } },
    });
    return {
      consultas: filas.slice(0, POR_PAGINA).map(({ tenant, ...c }) => ({ ...c, empresa: tenant.nombreFantasia })),
      hayMas: filas.length > POR_PAGINA,
    };
  }
}
