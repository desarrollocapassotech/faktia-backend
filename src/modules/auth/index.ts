// API pública del módulo auth: el resto del sistema solo importa desde acá.
export { AuthModule } from './auth.module';
export type { AdminContext, AuthContext, PerfilUsuario } from './auth-context';
export { AccesoEmpleado, ApiKey, CurrentAdmin, CurrentAuth, Modulo, Public, SoloAdministrador } from './decorators';
export type { Scope } from './claves';
export { UsuariosService, type UsuarioAdmin } from './usuarios.service';
export { slugDeNombre } from './auth.service';
