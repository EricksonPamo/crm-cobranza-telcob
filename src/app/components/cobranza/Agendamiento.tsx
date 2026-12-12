import { useState, useMemo, useEffect, useCallback } from 'react';
import { toast } from '@/app/lib/mensajes';
import { bloquearFicha, getAgenda, type Agendamiento as AgendamientoApi } from '../../lib/db';
import { fechaLocal, mensajeError } from '../../lib/formato';
import { cargarPaginas } from '../../lib/listados';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Badge } from '../ui/badge';
import { ChevronLeft, ChevronRight, Calendar, Clock, User, FileText, MessageSquare } from 'lucide-react';

// Tipos de datos
interface Agendamiento {
  id: string;
  idcuenta: string;
  cuenta: string;
  producto: string | null;
  fecha: Date;
  hora: string;
  asesor: string;
  identificacionCliente: string;
  nombreCliente: string;
  motivo: 'seguimiento' | 'recordatorio_pago' | 'negociacion';
  observacion: string;
  estado: 'pendiente' | 'completado' | 'cancelado';
}

// Configuración de colores por motivo
const motivoConfig = {
  seguimiento: {
    label: 'Seguimiento',
    color: 'bg-blue-500',
    colorLight: 'bg-blue-100 text-blue-800',
    borderColor: 'border-blue-300',
  },
  recordatorio_pago: {
    label: 'Recordatorio Pago',
    color: 'bg-amber-500',
    colorLight: 'bg-amber-100 text-amber-800',
    borderColor: 'border-amber-300',
  },
  negociacion: {
    label: 'Negociación',
    color: 'bg-green-500',
    colorLight: 'bg-green-100 text-green-800',
    borderColor: 'border-green-300',
  },
};

/** Fila del API -> evento del calendario (fecha y hora locales). */
function aAgendamiento(a: AgendamientoApi): Agendamiento {
  const [y, m, d] = a.fechaagenda.slice(0, 10).split('-').map(Number);
  const [hh, mm] = a.horaagenda.split(':').map(Number);
  return {
    id: a.idagenda,
    idcuenta: a.idcuenta,
    cuenta: a.cuenta,
    producto: a.producto,
    fecha: new Date(y, m - 1, d, hh || 0, mm || 0),
    hora: a.horaagenda.slice(0, 5),
    asesor: a.asesor,
    identificacionCliente: a.identificacion,
    nombreCliente: a.nombrecompleto ?? '',
    motivo: a.motivo,
    observacion: a.observacion ?? '',
    estado: a.estadoagenda,
  };
}

export function Agendamiento() {
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [agendamientos, setAgendamientos] = useState<Agendamiento[]>([]);
  const [abriendoFicha, setAbriendoFicha] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedAgendamiento, setSelectedAgendamiento] = useState<Agendamiento | null>(null);
  const [modalDetalleAbierto, setModalDetalleAbierto] = useState(false);

  // Obtener el mes y año actual
  const currentMonth = currentDate.getMonth();
  const currentYear = currentDate.getFullYear();

  // Obtener días del mes
  const getDaysInMonth = (year: number, month: number) => {
    return new Date(year, month + 1, 0).getDate();
  };

  // Obtener el día de la semana del primer día del mes (0 = domingo)
  const getFirstDayOfMonth = (year: number, month: number) => {
    return new Date(year, month, 1).getDay();
  };

  // Agendamientos del mes visible (el Cobrador ve solo los suyos)
  const cargarMes = useCallback(async () => {
    const desde = fechaLocal(new Date(currentYear, currentMonth, 1));
    const hasta = fechaLocal(new Date(currentYear, currentMonth + 1, 0));
    try {
      const { datos } = await cargarPaginas((cursor) => getAgenda({ desde, hasta, limit: 500, cursor }), 5000);
      setAgendamientos(datos.map(aAgendamiento));
    } catch (e) {
      setAgendamientos([]);
      toast.error(mensajeError(e, 'No se pudieron cargar los agendamientos'));
    }
  }, [currentYear, currentMonth]);

  useEffect(() => {
    cargarMes();
  }, [cargarMes]);

  // Abre la ficha del cliente; la primera gestion completa el agendamiento.
  const gestionarAgendamiento = async (agendamiento: Agendamiento) => {
    setAbriendoFicha(true);
    try {
      await bloquearFicha(agendamiento.idcuenta);
      sessionStorage.setItem('fichaGestionAbierta', 'true');
      sessionStorage.setItem('clienteGestionId', agendamiento.idcuenta);
      const params = new URLSearchParams({ idcuenta: agendamiento.idcuenta });
      if (agendamiento.estado === 'pendiente') params.set('idagenda', agendamiento.id);
      const ventana = window.open(`/cobranza/ficha?${params.toString()}`, '_blank');
      if (!ventana) toast.error('No se pudo abrir la ficha. Permita ventanas emergentes en su navegador.');
      cerrarDetalle();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo abrir la ficha'));
    } finally {
      setAbriendoFicha(false);
    }
  };

  // Navegar al mes anterior
  const previousMonth = () => {
    setCurrentDate(new Date(currentYear, currentMonth - 1, 1));
  };

  // Navegar al mes siguiente
  const nextMonth = () => {
    setCurrentDate(new Date(currentYear, currentMonth + 1, 1));
  };

  // Filtrar agendamientos por fecha
  const getAgendamientosPorFecha = (fecha: Date) => {
    return agendamientos.filter(a => {
      const aDate = new Date(a.fecha);
      return aDate.toDateString() === fecha.toDateString();
    });
  };

  // Obtener agendamientos del día seleccionado
  const agendamientosDelDia = selectedDate ? getAgendamientosPorFecha(selectedDate) : [];

  // Agendamientos del mes actual (para el calendario)
  const agendamientosDelMes = useMemo(() => {
    return agendamientos.filter(a => {
      const aDate = new Date(a.fecha);
      return aDate.getMonth() === currentMonth && aDate.getFullYear() === currentYear;
    });
  }, [agendamientos, currentMonth, currentYear]);

  // Generar días del calendario
  const generateCalendarDays = () => {
    const daysInMonth = getDaysInMonth(currentYear, currentMonth);
    const firstDay = getFirstDayOfMonth(currentYear, currentMonth);
    const days: (number | null)[] = [];

    // Días vacíos antes del primer día del mes
    for (let i = 0; i < firstDay; i++) {
      days.push(null);
    }

    // Días del mes
    for (let i = 1; i <= daysInMonth; i++) {
      days.push(i);
    }

    return days;
  };

  // Verificar si un día tiene agendamientos
  const getAgendamientosForDay = (day: number) => {
    return agendamientosDelMes.filter(a => {
      const aDate = new Date(a.fecha);
      return aDate.getDate() === day;
    });
  };

  // Nombres de los meses
  const monthNames = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  // Nombres de los días
  const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  // Formatear hora
  const formatearHora = (hora: string) => {
    return hora;
  };

  // Abrir modal de detalle
  const abrirDetalle = (agendamiento: Agendamiento) => {
    setSelectedAgendamiento(agendamiento);
    setModalDetalleAbierto(true);
  };

  // Cerrar modal
  const cerrarDetalle = () => {
    setModalDetalleAbierto(false);
    setSelectedAgendamiento(null);
  };

  const calendarDays = generateCalendarDays();

  return (
    <div className="space-y-2">
      {/* Encabezado */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
            <Calendar className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <h2 className="text-xl font-semibold text-gray-900">Agendamiento</h2>
            <p className="text-sm text-gray-500">Gestión de citas y recordatorios</p>
          </div>
        </div>
      </div>

      {/* Leyenda de colores */}
      <Card className="border-2 border-sky-400">
        <CardContent className="py-1 px-2">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="text-xs font-medium text-gray-600">Motivos:</span>
            <div className="flex items-center gap-1">
              <div className="w-2 h-2 rounded-full bg-blue-500"></div>
              <span className="text-xs text-gray-700">Seguimiento</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-2 h-2 rounded-full bg-amber-500"></div>
              <span className="text-xs text-gray-700">Recordatorio Pago</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-2 h-2 rounded-full bg-green-500"></div>
              <span className="text-xs text-gray-700">Negociación</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-2">
        {/* Calendario */}
        <Card className="lg:col-span-3 border-2 border-sky-400">
          <CardHeader className="p-2 pb-1">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base">
                {monthNames[currentMonth]} {currentYear}
              </CardTitle>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={previousMonth}
                  className="h-6 w-6 p-0"
                >
                  <ChevronLeft className="w-3 h-3" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={nextMonth}
                  className="h-6 w-6 p-0"
                >
                  <ChevronRight className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {/* Encabezados de días */}
            <div className="grid grid-cols-7 gap-0.5 mb-0.5">
              {dayNames.map((day) => (
                <div
                  key={day}
                  className="text-center text-sm font-bold text-gray-700 py-0.5"
                >
                  {day}
                </div>
              ))}
            </div>

            {/* Días del calendario */}
            <div className="grid grid-cols-7 gap-0.5">
              {calendarDays.map((day, index) => {
                if (day === null) {
                  return <div key={`empty-${index}`} className="h-12" />;
                }

                const agendamientos = getAgendamientosForDay(day);
                const isSelected = selectedDate?.getDate() === day &&
                                   selectedDate?.getMonth() === currentMonth &&
                                   selectedDate?.getFullYear() === currentYear;
                const isToday = new Date().getDate() === day &&
                                new Date().getMonth() === currentMonth &&
                                new Date().getFullYear() === currentYear;

                return (
                  <button
                    key={day}
                    onClick={() => setSelectedDate(new Date(currentYear, currentMonth, day))}
                    className={`h-12 p-0.5 rounded border-2 transition-colors ${
                      isSelected
                        ? 'border-purple-600 bg-purple-50'
                        : isToday
                        ? 'border-purple-400 bg-purple-50/50'
                        : 'border-gray-300 hover:border-gray-400 hover:bg-gray-50'
                    }`}
                  >
                    <div className={`text-[12px] font-medium ${isToday ? 'text-purple-600' : 'text-gray-700'}`}>
                      {day}
                    </div>
                    <div className="flex flex-wrap gap-0.5 justify-center mt-0.5">
                      {agendamientos.slice(0, 3).map((a, i) => (
                        <div
                          key={i}
                          className={`w-1.5 h-1.5 rounded-full ${motivoConfig[a.motivo].color}`}
                        />
                      ))}
                      {agendamientos.length > 3 && (
                        <span className="text-[8px] text-gray-500">+{agendamientos.length - 3}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Panel de agendamientos del día */}
        <Card className="border-2 border-sky-400">
          <CardHeader className="p-2 pb-1">
            <CardTitle className="text-base">
              {selectedDate
                ? `Agendamientos del ${selectedDate.getDate()} de ${monthNames[selectedDate.getMonth()]}`
                : 'Seleccione un día'}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2 pt-0">
            {selectedDate ? (
              agendamientosDelDia.length > 0 ? (
                <div className="space-y-1">
                  {agendamientosDelDia
                    .sort((a, b) => a.hora.localeCompare(b.hora))
                    .map((agendamiento) => (
                      <div
                        key={agendamiento.id}
                        onClick={() => abrirDetalle(agendamiento)}
                        className={`p-1.5 rounded border cursor-pointer transition-colors hover:shadow-md ${
                          motivoConfig[agendamiento.motivo].borderColor
                        } ${
                          agendamiento.estado === 'completado'
                            ? 'bg-gray-50'
                            : agendamiento.estado === 'cancelado'
                            ? 'bg-red-50'
                            : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <div className={`w-2 h-2 rounded-full mt-1.5 ${motivoConfig[agendamiento.motivo].color}`} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className="text-xs font-semibold text-gray-900">
                                {agendamiento.hora}
                              </span>
                              <Badge className={`${motivoConfig[agendamiento.motivo].colorLight} text-[10px] px-1.5 py-0`}>
                                {motivoConfig[agendamiento.motivo].label}
                              </Badge>
                            </div>
                            <div className="text-xs text-gray-700 truncate">
                              {agendamiento.nombreCliente}
                            </div>
                            <div className="text-xs text-gray-500">
                              {agendamiento.asesor}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="text-center py-8 text-gray-500 text-sm">
                  No hay agendamientos para este día
                </div>
              )
            ) : (
              <div className="text-center py-8 text-gray-400 text-sm">
                <Calendar className="w-10 h-10 mx-auto mb-2 opacity-50" />
                Seleccione un día del calendario para ver los agendamientos
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Modal de detalle de agendamiento */}
      <Dialog open={modalDetalleAbierto} onOpenChange={setModalDetalleAbierto}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold">Detalle del Agendamiento</DialogTitle>
          </DialogHeader>
          {selectedAgendamiento && (
            <div className="space-y-3">
              {/* Fecha y hora */}
              <div className="flex items-center gap-3 p-2 bg-gray-50 rounded-lg">
                <Calendar className="w-5 h-5 text-gray-500" />
                <div>
                  <div className="text-sm font-medium text-gray-900">
                    {new Date(selectedAgendamiento.fecha).toLocaleDateString('es-ES', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </div>
                  <div className="text-xs text-gray-600 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {selectedAgendamiento.hora}
                  </div>
                </div>
              </div>

              {/* Motivo */}
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-gray-600">Motivo:</span>
                <Badge className={motivoConfig[selectedAgendamiento.motivo].colorLight}>
                  {motivoConfig[selectedAgendamiento.motivo].label}
                </Badge>
              </div>

              {/* Asesor */}
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-gray-500" />
                <div>
                  <span className="text-xs text-gray-500">Asesor:</span>
                  <span className="text-sm font-medium text-gray-900 ml-1">
                    {selectedAgendamiento.asesor}
                  </span>
                </div>
              </div>

              {/* Cliente */}
              <div className="p-2 bg-blue-50 rounded-lg border border-blue-200">
                <div className="text-xs text-blue-600 mb-1">Cliente</div>
                <div className="text-sm font-semibold text-gray-900">
                  {selectedAgendamiento.nombreCliente}
                </div>
                <div className="text-xs text-gray-600">
                  Identificación: {selectedAgendamiento.identificacionCliente}
                </div>
                <div className="text-xs text-gray-600">
                  Cuenta: {selectedAgendamiento.cuenta}{selectedAgendamiento.producto ? ` · ${selectedAgendamiento.producto}` : ''}
                </div>
              </div>

              {/* Observación */}
              <div className="p-2 bg-amber-50 rounded-lg border border-amber-200">
                <div className="flex items-center gap-1 mb-1">
                  <MessageSquare className="w-4 h-4 text-amber-600" />
                  <span className="text-xs text-amber-700 font-medium">Observación</span>
                </div>
                <div className="text-sm text-gray-700">
                  {selectedAgendamiento.observacion}
                </div>
              </div>

              {/* Botones de acción */}
              <div className="flex gap-2 pt-2">
                <Button
                  variant="outline"
                  className="flex-1 h-7 text-xs"
                  onClick={cerrarDetalle}
                >
                  Cerrar
                </Button>
                <Button
                  className="flex-1 h-7 text-xs bg-purple-600 hover:bg-purple-700"
                  disabled={abriendoFicha}
                  onClick={() => gestionarAgendamiento(selectedAgendamiento)}
                >
                  <FileText className="w-3 h-3 mr-1" />
                  Gestionar
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}