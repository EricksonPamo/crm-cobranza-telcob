import { ModulePermission } from '../types/user';

export const modulesPermissions: ModulePermission[] = [
  {
    id: 'dashboard',
    nombre: 'Dashboard',
    descripcion: 'Vista general del sistema',
    icono: 'LayoutDashboard',
    ruta: '/dashboard',
    rolesPermitidos: ['admin', 'supervisor', 'asesor', 'analista'],
  },
  {
    id: 'usuarios',
    nombre: 'Usuarios',
    descripcion: 'Gestión de usuarios del sistema',
    icono: 'Users',
    ruta: '/usuarios',
    rolesPermitidos: ['admin', 'supervisor'],
  },
  {
    id: 'clientes',
    nombre: 'Clientes',
    descripcion: 'Gestión de clientes y deudores',
    icono: 'UserCircle',
    ruta: '/clientes',
    rolesPermitidos: ['admin', 'supervisor', 'asesor', 'analista'],
  },
  {
    id: 'cobranza',
    nombre: 'Cobranza',
    descripcion: 'Gestión de cobranzas y pagos',
    icono: 'DollarSign',
    ruta: '/cobranza',
    rolesPermitidos: ['admin', 'supervisor', 'asesor'],
  },
  {
    id: 'indicadores',
    nombre: 'Indicadores',
    descripcion: 'Desempeño de gestión en tiempo real',
    icono: 'BarChart3',
    ruta: '/indicadores',
    rolesPermitidos: ['admin', 'supervisor', 'asesor', 'analista'],
  },
  {
    id: 'tareas',
    nombre: 'Tareas',
    descripcion: 'Tareas asignadas al usuario para gestionar',
    icono: 'ListTodo',
    ruta: '/tareas',
    rolesPermitidos: ['admin', 'supervisor', 'asesor'],
  },
  {
    id: 'resultados',
    nombre: 'Resultados',
    descripcion: 'Indicadores de gestión por base',
    icono: 'Table2',
    ruta: '/resultados',
    rolesPermitidos: ['admin', 'supervisor', 'analista'],
  },
  {
    id: 'reportes',
    nombre: 'Reportes',
    descripcion: 'Reportes y estadísticas',
    icono: 'FileText',
    ruta: '/reportes',
    // Todos los perfiles: cada usuario ve solo los reportes que tiene asignados.
    rolesPermitidos: ['admin', 'supervisor', 'asesor', 'analista'],
  },
  {
    id: 'contabilidad',
    nombre: 'Contabilidad',
    descripcion: 'Módulo contable y financiero',
    icono: 'Calculator',
    ruta: '/contabilidad',
    rolesPermitidos: ['admin'],
  },
  {
    id: 'configuracion',
    nombre: 'Configuración',
    descripcion: 'Configuración del sistema',
    icono: 'Settings',
    ruta: '/configuracion',
    // El Supervisor solo ve la pestana Tareas (creacion y administracion de tareas).
    rolesPermitidos: ['admin', 'supervisor'],
  },
];

export const roleLabels: Record<string, string> = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  asesor: 'Asesor',
  analista: 'Analista',
};

export const roleColors: Record<string, string> = {
  admin: 'bg-red-100 text-red-800',
  supervisor: 'bg-blue-100 text-blue-800',
  asesor: 'bg-green-100 text-green-800',
  analista: 'bg-purple-100 text-purple-800',
};
