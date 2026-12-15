export type UserRole =
  | 'admin'
  | 'supervisor'
  | 'asesor'
  | 'analista';

export interface User {
  id: string;
  nombre: string;
  email: string;
  telefono: string;
  rol: UserRole;
  estado: 'activo' | 'inactivo';
  fechaCreacion: string;
}

export const roleMapBDtoApp: Record<string, UserRole> = {
  'Administrador': 'admin',
  'Supervisor': 'supervisor',
  'Asesor': 'asesor',
  'Analista': 'analista',
};

export const roleMapAppToBD: Record<UserRole, string> = {
  'admin': 'Administrador',
  'supervisor': 'Supervisor',
  'asesor': 'Asesor',
  'analista': 'Analista',
};

export interface ModulePermission {
  id: string;
  nombre: string;
  descripcion: string;
  icono: string;
  ruta: string;
  rolesPermitidos: UserRole[];
}