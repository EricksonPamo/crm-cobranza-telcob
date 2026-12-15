import { Headset, ShieldCheck, UserCog, ChartNoAxesCombined, User, type LucideIcon } from 'lucide-react';
import { roleMapBDtoApp, type UserRole } from '../../types/user';
import { roleLabels } from '../../data/modules';

/** Icono y colores de cada tipo de usuario (mismos tonos que la etiqueta de rol). */
const TIPOS: Record<UserRole, { icono: LucideIcon; clases: string }> = {
  admin: { icono: ShieldCheck, clases: 'bg-red-100 text-red-700' },
  supervisor: { icono: UserCog, clases: 'bg-blue-100 text-blue-700' },
  asesor: { icono: Headset, clases: 'bg-green-100 text-green-700' },
  analista: { icono: ChartNoAxesCombined, clases: 'bg-purple-100 text-purple-700' },
};

/** Acepta el rol de la app ('asesor') o el tipo de la base ('Asesor'). */
function aRol(tipo: string | null | undefined): UserRole | null {
  if (!tipo) return null;
  if (tipo in TIPOS) return tipo as UserRole;
  return roleMapBDtoApp[tipo] ?? null;
}

const TAMANOS = {
  xs: { caja: 'w-5 h-5', icono: 'w-3 h-3' },
  sm: { caja: 'w-7 h-7', icono: 'w-4 h-4' },
  md: { caja: 'w-9 h-9', icono: 'w-5 h-5' },
};

/** Circulo con el icono del tipo de usuario: asesor con auriculares, etc. */
export function IconoTipoUsuario({ tipo, tamano = 'sm', className = '' }: {
  tipo: string | null | undefined;
  tamano?: keyof typeof TAMANOS;
  className?: string;
}) {
  const rol = aRol(tipo);
  const t = rol ? TIPOS[rol] : { icono: User, clases: 'bg-slate-100 text-slate-600' };
  const Icono = t.icono;
  const etiqueta = rol ? roleLabels[rol] : 'Usuario';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${t.clases} ${TAMANOS[tamano].caja} ${className}`}
      title={etiqueta}
      aria-label={etiqueta}
      role="img"
    >
      <Icono className={TAMANOS[tamano].icono} />
    </span>
  );
}
