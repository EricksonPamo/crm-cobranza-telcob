import { useAuth } from '../contexts/AuthContext';
import { modulesPermissions, roleLabels } from '../data/modules';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import {
  LayoutDashboard,
  Users,
  UserCircle,
  DollarSign,
  FileText,
  Calculator,
  Settings,
  BarChart3,
  ListTodo,
  Table2,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { useEffect, useState } from 'react';
import { getResumenDashboard, type ResumenDashboard } from '../lib/db';
import { formatearMoneda } from '../lib/formato';

const nf = new Intl.NumberFormat('es-PE');

/** Monto con su moneda si la cartera tiene una sola; si mezcla monedas, sin simbolo. */
function monto(valor: number, monedas: string[]) {
  return monedas.length === 1 ? formatearMoneda(valor, monedas[0]) : nf.format(Math.round(valor));
}

const iconMap: Record<string, any> = {
  LayoutDashboard,
  Users,
  UserCircle,
  DollarSign,
  FileText,
  Calculator,
  Settings,
  BarChart3,
  ListTodo,
  Table2,
};

export function Dashboard() {
  const { currentUser } = useAuth();
  const navigate = useNavigate();

  const [resumen, setResumen] = useState<ResumenDashboard | null>(null);

  useEffect(() => {
    getResumenDashboard().then(setResumen).catch(() => setResumen(null));
  }, []);

  const cartera = resumen?.cartera;
  const deuda = Number(cartera?.deuda_total ?? 0);
  const monedas = cartera?.monedas ?? [];
  const recuperado = resumen?.recupero.mes_actual ?? 0;
  // Tasa del mes sobre la deuda vigente; la del mes anterior, mismo tramo de dias.
  const tasa = deuda > 0 ? (recuperado / deuda) * 100 : 0;
  const tasaAnterior = deuda > 0 ? ((resumen?.recupero.mes_anterior ?? 0) / deuda) * 100 : 0;
  const variacion = tasa - tasaAnterior;

  const availableModules = modulesPermissions.filter((module) =>
    currentUser?.rol ? module.rolesPermitidos.includes(currentUser.rol) : false
  );

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold text-gray-900 mb-2">
          Bienvenido, {currentUser?.nombre}
        </h1>
        <p className="text-gray-600">
          Rol: <span className="font-medium">{currentUser?.rol ? roleLabels[currentUser.rol] : ''}</span>
        </p>
      </div>

      <div className="mb-8">
        <h2 className="text-xl font-semibold text-gray-900 mb-4">
          Módulos Disponibles
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {availableModules
            .filter((module) => module.id !== 'dashboard')
            .map((module) => {
              const Icon = iconMap[module.icono];
              return (
                <Card
                  key={module.id}
                  className="cursor-pointer hover:shadow-lg transition-shadow"
                  onClick={() => navigate(module.ruta)}
                >
                  <CardHeader>
                    <div className="w-12 h-12 bg-indigo-100 rounded-lg flex items-center justify-center mb-3">
                      <Icon className="w-6 h-6 text-indigo-600" />
                    </div>
                    <CardTitle>{module.nombre}</CardTitle>
                    <CardDescription>{module.descripcion}</CardDescription>
                  </CardHeader>
                </Card>
              );
            })}
        </div>
      </div>

      {/* Estadísticas rápidas */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-gray-600">
              Total Clientes
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold text-gray-900">{cartera ? nf.format(cartera.clientes) : '—'}</p>
            <p className="text-sm text-gray-600 mt-1">
              {cartera ? `${nf.format(cartera.cuentas)} cuentas activas · ${nf.format(cartera.sin_gestionar)} sin gestionar` : 'Cargando...'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-gray-600">
              Cobranzas Pendientes
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold text-gray-900">{cartera ? monto(deuda, monedas) : '—'}</p>
            <p className="text-sm text-gray-600 mt-1">
              {cartera ? `${nf.format(cartera.con_acuerdo)} casos con acuerdo vigente` : 'Cargando...'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-gray-600">
              Tasa de Recuperación
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-semibold text-gray-900">{resumen ? `${tasa.toFixed(1)}%` : '—'}</p>
            <p className={`text-sm mt-1 ${!resumen || variacion === 0 ? 'text-gray-600' : variacion > 0 ? 'text-green-600' : 'text-red-600'}`}>
              {resumen
                ? `${monto(recuperado, monedas)} este mes · ${variacion >= 0 ? '+' : ''}${variacion.toFixed(1)} pts vs mes anterior`
                : 'Cargando...'}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
