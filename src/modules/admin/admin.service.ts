import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ConsultasAsistenteService, inicioDelMes, ModeloIaService } from '../asistente';
import { slugDeNombre, UsuariosService, type AdminContext } from '../auth';
import { TenantsService } from '../tenants';
import { MODULOS } from '../../shared/modulos/modulos';
import { PrismaService } from '../../shared/prisma/prisma.service';
import type { ActualizarEmpresaDto, ActualizarUsuarioDto, CrearEmpresaDto, CrearUsuarioDto, ListarConsultasQuery, ListarEmpresasQuery } from './admin.dto';

/** Orden estable de los módulos (el de la lista oficial), sin repetidos. */
const ordenarModulos = (m: string[]) => MODULOS.filter((x) => m.includes(x));

/**
 * Panel de administración de Faktia: empresas, módulos contratados y accesos de sus usuarios. Lee y
 * cambia los datos por los servicios públicos de `tenants` y `auth`; acá solo vive el registro de
 * acciones (`acciones_admin`), para saber quién cambió qué.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenants: TenantsService,
    private readonly usuarios: UsuariosService,
    private readonly consultas: ConsultasAsistenteService,
    private readonly ia: ModeloIaService,
  ) {}

  /** El mes del asistente: cuánto se gastó en Claude contra el tope y cómo se usó (por día, empresa y tema). */
  async consumoAsistente() {
    const [gasto, uso] = await Promise.all([this.ia.consumoDelMes(), this.consultas.uso(inicioDelMes())]);
    return { gasto, uso };
  }

  consultasAsistente(q: ListarConsultasQuery) {
    return this.consultas.listar({ tenantId: q.empresa, antesDe: q.antesDe });
  }

  private registrar(admin: AdminContext, tenantId: string | null, accion: string, detalle?: Prisma.InputJsonValue) {
    return this.prisma.accionAdmin.create({ data: { administradorId: admin.administradorId, tenantId, accion, detalle } });
  }

  async listarEmpresas(q: ListarEmpresasQuery) {
    const empresas = await this.tenants.listarEmpresas(q);
    const resumen = await this.usuarios.resumenPorEmpresa(empresas.map((e) => e.id));
    return empresas.map((e) => ({ ...e, usuarios: resumen.get(e.id)?.usuarios ?? 0, ultimoAcceso: resumen.get(e.id)?.ultimoAcceso ?? null }));
  }

  async obtenerEmpresa(id: string) {
    const [empresa, usuarios, acciones] = await Promise.all([
      this.tenants.obtenerEmpresa(id),
      this.usuarios.listarDeEmpresa(id),
      this.prisma.accionAdmin.findMany({
        where: { tenantId: id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { administrador: { select: { email: true, nombre: true } } },
      }),
    ]);
    return {
      ...empresa,
      usuarios,
      acciones: acciones.map((a) => ({ id: a.id, accion: a.accion, detalle: a.detalle, createdAt: a.createdAt, administrador: a.administrador.nombre ?? a.administrador.email })),
    };
  }

  /** Empresa nueva con su primer usuario; la contraseña temporal se devuelve una sola vez. */
  async crearEmpresa(admin: AdminContext, dto: CrearEmpresaDto) {
    const r = await this.usuarios.crearEmpresaConUsuario({
      nombreFantasia: dto.nombreFantasia,
      slug: dto.slug || slugDeNombre(dto.nombreFantasia),
      modulos: ordenarModulos(dto.modulos),
      etiquetaProyecto: dto.etiquetaProyecto,
      etiquetaProyectoPlural: dto.etiquetaProyectoPlural,
      email: dto.email,
      nombre: dto.nombre,
    });
    await this.registrar(admin, r.tenantId, 'empresa.crear', { nombre: dto.nombreFantasia, modulos: ordenarModulos(dto.modulos), usuario: r.usuario.email });
    return { empresa: await this.obtenerEmpresa(r.tenantId), usuario: r.usuario, password: r.password };
  }

  async actualizarEmpresa(admin: AdminContext, id: string, dto: ActualizarEmpresaDto) {
    const antes = await this.tenants.obtenerEmpresa(id);
    const modulos = dto.modulos ? ordenarModulos(dto.modulos) : undefined;
    const despues = await this.tenants.actualizarEmpresa(id, { ...dto, modulos });
    // Solo lo que cambió, con el antes y el después.
    const cambios: Record<string, { antes: unknown; despues: unknown }> = {};
    for (const k of ['nombreFantasia', 'activo', 'etiquetaProyecto', 'etiquetaProyectoPlural'] as const) {
      if (dto[k] !== undefined && antes[k] !== despues[k]) cambios[k] = { antes: antes[k], despues: despues[k] };
    }
    if (modulos && antes.modulos.join() !== despues.modulos.join()) cambios.modulos = { antes: antes.modulos, despues: despues.modulos };
    if (Object.keys(cambios).length) {
      const accion = 'activo' in cambios ? (despues.activo ? 'empresa.reactivar' : 'empresa.suspender') : 'empresa.actualizar';
      await this.registrar(admin, id, accion, cambios as Prisma.InputJsonValue);
    }
    return this.obtenerEmpresa(id);
  }

  async crearUsuario(admin: AdminContext, tenantId: string, dto: CrearUsuarioDto) {
    await this.tenants.obtenerEmpresa(tenantId);
    const r = await this.usuarios.crearEnEmpresa(tenantId, dto);
    await this.registrar(admin, tenantId, 'usuario.crear', { email: r.usuario.email });
    return r;
  }

  async actualizarUsuario(admin: AdminContext, tenantId: string, usuarioId: string, dto: ActualizarUsuarioDto) {
    const u = await this.usuarios.actualizarEnEmpresa(tenantId, usuarioId, dto);
    const accion = dto.activo === undefined ? 'usuario.actualizar' : dto.activo ? 'usuario.activar' : 'usuario.desactivar';
    await this.registrar(admin, tenantId, accion, { email: u.email, ...dto });
    return u;
  }

  async restablecerPassword(admin: AdminContext, tenantId: string, usuarioId: string) {
    const r = await this.usuarios.restablecerPassword(tenantId, usuarioId);
    const email = await this.usuarios.email(tenantId, usuarioId);
    await this.registrar(admin, tenantId, 'usuario.restablecer-password', { email });
    return r;
  }

  async cerrarSesiones(admin: AdminContext, tenantId: string, usuarioId: string) {
    await this.usuarios.cerrarSesiones(tenantId, usuarioId);
    await this.registrar(admin, tenantId, 'usuario.cerrar-sesiones', { email: await this.usuarios.email(tenantId, usuarioId) });
    return { ok: true };
  }
}
