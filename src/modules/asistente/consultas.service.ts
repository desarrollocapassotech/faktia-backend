import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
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

/** Uso del asistente en un período, para el panel de Faktia. Costos en dólares, como texto. */
export interface UsoAsistente {
  total: number;
  errores: number;
  /** Empresas que preguntaron algo. */
  empresas: number;
  porDia: Array<{ fecha: string; claude: number; gemini: number; errores: number; costoUsd: string }>;
  porEmpresa: Array<{ tenantId: string; empresa: string; consultas: number; claude: number; gemini: number; errores: number; costoUsd: string }>;
  porTema: Array<{ tema: string; consultas: number }>;
}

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

  /** Lo que se preguntó desde `desde`: por día (hora argentina), por empresa y por tema. */
  async uso(desde: Date): Promise<UsoAsistente> {
    const filas = await this.prisma.consultaAsistente.findMany({
      where: { createdAt: { gte: desde } },
      select: { tenantId: true, proveedor: true, costoUsd: true, herramienta: true, tema: true, error: true, createdAt: true, tenant: { select: { nombreFantasia: true } } },
    });
    const dias = new Map<string, { claude: number; gemini: number; errores: number; costo: Decimal }>();
    const empresas = new Map<string, { empresa: string; consultas: number; claude: number; gemini: number; errores: number; costo: Decimal }>();
    const temas = new Map<string, number>();
    for (const f of filas) {
      const costo = new Decimal(f.costoUsd?.toString() ?? '0');
      const fecha = new Date(f.createdAt.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
      const d = dias.get(fecha) ?? { claude: 0, gemini: 0, errores: 0, costo: new Decimal(0) };
      const e = empresas.get(f.tenantId) ?? { empresa: f.tenant.nombreFantasia, consultas: 0, claude: 0, gemini: 0, errores: 0, costo: new Decimal(0) };
      e.consultas++;
      if (f.error) {
        d.errores++;
        e.errores++;
      } else if (f.proveedor === 'claude') {
        d.claude++;
        e.claude++;
      } else {
        d.gemini++;
        e.gemini++;
      }
      d.costo = d.costo.plus(costo);
      e.costo = e.costo.plus(costo);
      dias.set(fecha, d);
      empresas.set(f.tenantId, e);
      const tema = f.error ? null : (f.tema ?? f.herramienta ?? 'charla');
      if (tema) temas.set(tema, (temas.get(tema) ?? 0) + 1);
    }
    return {
      total: filas.length,
      errores: filas.filter((f) => f.error).length,
      empresas: empresas.size,
      porDia: [...dias.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([fecha, d]) => ({ fecha, claude: d.claude, gemini: d.gemini, errores: d.errores, costoUsd: d.costo.toFixed(4) })),
      porEmpresa: [...empresas.entries()]
        .map(([tenantId, e]) => ({ tenantId, empresa: e.empresa, consultas: e.consultas, claude: e.claude, gemini: e.gemini, errores: e.errores, costoUsd: e.costo.toFixed(4) }))
        .sort((a, b) => b.consultas - a.consultas),
      porTema: [...temas.entries()].map(([tema, consultas]) => ({ tema, consultas })).sort((a, b) => b.consultas - a.consultas),
    };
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
