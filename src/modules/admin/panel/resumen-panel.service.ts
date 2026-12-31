import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsuariosService } from '../../auth';
import { ComprobantesService } from '../../comprobantes';
import { TenantsService } from '../../tenants';
import {
  inicioDelMesAr,
  peorNivel,
  versionDelDeploy,
  type Chequeo,
  type ResumenPanel,
} from './resumen-panel';

const ARRANQUE = new Date();
const DIAS_30_MS = 30 * 86_400_000;

/**
 * Estado y números de Faktia para el panel general de CapassoTech. Lee por los servicios públicos de
 * cada módulo y solo devuelve conteos. `estado` y `version` no tocan la base: con `soloEstado` no se
 * consulta nada (sirve como chequeo liviano sin despertar Neon).
 */
@Injectable()
export class ResumenPanelService {
  private readonly log = new Logger(ResumenPanelService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly tenants: TenantsService,
    private readonly usuarios: UsuariosService,
    private readonly comprobantes: ComprobantesService,
  ) {}

  async resumen(soloEstado: boolean): Promise<ResumenPanel> {
    const chequeos: Chequeo[] = [{ id: 'servicio', nombre: 'Servicio', nivel: 'ok' }];
    const base: ResumenPanel = {
      contrato: '1',
      proyecto: { id: 'faktia', nombre: 'Faktia' },
      generadoEn: new Date().toISOString(),
      estado: { nivel: 'ok', detalle: null, chequeos },
      version: versionDelDeploy(process.env, ARRANQUE),
      enlaces: { admin: this.enlaceAdmin() },
    };
    if (soloEstado) return base;

    const inicio = Date.now();
    try {
      const desde = new Date(Date.now() - DIAS_30_MS);
      const mes = inicioDelMesAr();
      const [empresas, usuarios, comprobantes] = await Promise.all([
        this.tenants.contarParaPanel(),
        this.usuarios.contarActivosDesde(desde),
        this.comprobantes.contarEmitidosProduccionDesde(mes),
      ]);
      chequeos.push({
        id: 'base',
        nombre: 'Base de datos',
        nivel: 'ok',
        latenciaMs: Date.now() - inicio,
      });
      base.metricas = [
        {
          id: 'tenants_activos',
          nombre: 'Empresas activas',
          valor: empresas.activas,
          unidad: 'empresas',
          grupo: 'uso',
        },
        {
          id: 'usuarios_activos_30d',
          nombre: 'Usuarios activos (30 días)',
          valor: usuarios,
          unidad: 'usuarios',
          grupo: 'uso',
        },
        {
          id: 'comprobantes_mes',
          nombre: 'Comprobantes del mes',
          valor: comprobantes,
          unidad: 'comprobantes',
          grupo: 'negocio',
        },
        {
          id: 'empresas_produccion',
          nombre: 'Empresas facturando en ARCA',
          valor: empresas.enProduccion,
          unidad: 'empresas',
          grupo: 'negocio',
        },
      ];
    } catch (e) {
      this.log.warn(`Resumen del panel sin base: ${(e as Error).message}`);
      chequeos.push({
        id: 'base',
        nombre: 'Base de datos',
        nivel: 'caido',
        detalle: 'No respondió',
      });
    }
    base.estado.nivel = peorNivel(chequeos);
    base.estado.detalle = base.estado.nivel === 'ok' ? null : 'La base de datos no respondió';
    return base;
  }

  /** El panel de administración de Faktia (el frontend, en /admin). */
  private enlaceAdmin(): string | null {
    const front = this.config
      .get<string>('FRONTEND_URL')
      ?.split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .find((o) => o.startsWith('https://'));
    return front ? `${front}/admin` : null;
  }
}
