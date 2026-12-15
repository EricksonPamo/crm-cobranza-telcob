import { useCallback, useEffect, useState } from 'react';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Headset, RefreshCw } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import { getMisTareas, mensajeFinTarea, siguienteClienteTarea, type Tarea } from '../../lib/db';
import { formatearFechaHora, mensajeError } from '../../lib/formato';

type MiTarea = Tarea & { mis_gestionadas: number };

const COLOR_SITUACION: Record<string, string> = {
  'En curso': 'bg-green-100 text-green-800',
  Programada: 'bg-sky-100 text-sky-800',
  Finalizada: 'bg-red-100 text-red-700',
};

/** Segundos entre actualizaciones automaticas del avance. */
const SEGUNDOS_ACTUALIZAR = 30;

/**
 * Modulo Tareas (ejecucion): el usuario ve solo las tareas activas a las que
 * fue asignado y las gestiona cliente por cliente desde la Ficha.
 * La creacion y administracion de tareas esta en Configuracion > Tareas.
 */
export function EjecucionTareas() {
  const [tareas, setTareas] = useState<MiTarea[]>([]);
  const [cargando, setCargando] = useState(false);
  const [abriendo, setAbriendo] = useState<string | null>(null);
  // Hora actual: el boton Gestionar se habilita y deshabilita justo al iniciar y terminar la tarea.
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const reloj = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(reloj);
  }, []);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      setTareas(await getMisTareas());
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudieron cargar sus tareas'));
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
    const intervalo = setInterval(cargar, SEGUNDOS_ACTUALIZAR * 1000);
    window.addEventListener('focus', cargar);
    return () => {
      clearInterval(intervalo);
      window.removeEventListener('focus', cargar);
    };
  }, [cargar]);

  /** Toma el siguiente cliente libre de la tarea y abre su Ficha en una pestana nueva. */
  const gestionar = async (t: MiTarea) => {
    // La pestana se abre en el mismo clic para que el navegador no la bloquee.
    const ventana = window.open('', '_blank');
    setAbriendo(t.idtarea);
    try {
      const r = await siguienteClienteTarea(t.idtarea);
      if (r.fin) {
        ventana?.close();
        toast.info(mensajeFinTarea(r));
        cargar();
        return;
      }
      const url = `/cobranza/ficha?idcuenta=${r.idcuenta}&idtarea=${t.idtarea}`;
      // Si el navegador bloqueo la pestana nueva, la ficha se abre en esta misma.
      if (ventana) ventana.location.href = url;
      else window.location.href = url;
    } catch (e) {
      ventana?.close();
      toast.error(mensajeError(e, 'No se pudo abrir la ficha de la tarea'));
    } finally {
      setAbriendo(null);
    }
  };

  return (
    <div className="p-6 space-y-3">
      <div>
        <h1 className="text-3xl font-semibold text-gray-900">Tareas</h1>
        <p className="text-gray-600 text-xs">
          Tareas asignadas a su usuario. Con Gestionar se abre la Ficha del siguiente cliente pendiente; al guardar la gestión pasa al siguiente.
        </p>
      </div>

      <Card className="border-2 border-sky-400">
        <CardContent className="py-3 space-y-2">
          <div className="flex justify-end">
            <Button variant="outline" size="sm" className="!h-7 text-xs" onClick={cargar} disabled={cargando}>
              <RefreshCw className={`w-4 h-4 ${cargando ? 'animate-spin' : ''}`} /> Actualizar
            </Button>
          </div>
          <div className="border-2 border-slate-300 rounded-lg overflow-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-200 text-slate-700">
                  {['Tarea', 'Producto', 'Base', 'Inicio', 'Fin', 'Avance de la tarea', 'Mis gestiones', 'Situación', 'Acción'].map((h) => (
                    <th key={h} className="text-left px-2 py-1.5 font-semibold whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tareas.length === 0 ? (
                  <tr><td colSpan={9} className="text-center py-8 text-slate-400">{cargando ? 'Cargando…' : 'No tiene tareas asignadas'}</td></tr>
                ) : tareas.map((t) => {
                  const pct = t.identificaciones ? Math.round((t.gestionadas / t.identificaciones) * 100) : 0;
                  const noInicia = ahora < new Date(t.fechainicio).getTime();
                  const termino = ahora > new Date(t.fechafin).getTime();
                  const enCurso = !noInicia && !termino;
                  const situacion = termino ? 'Finalizada' : noInicia ? 'Programada' : 'En curso';
                  const completa = t.identificaciones > 0 && t.gestionadas >= t.identificaciones;
                  return (
                    <tr key={t.idtarea} className="border-b border-slate-200 hover:bg-sky-50">
                      <td className="px-2 py-1.5">
                        <div className="font-semibold">{t.nombre}</div>
                        {t.descripcion && <div className="text-slate-500">{t.descripcion}</div>}
                      </td>
                      <td className="px-2 py-1.5">{t.producto}</td>
                      <td className="px-2 py-1.5">{t.base}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{formatearFechaHora(t.fechainicio)}</td>
                      <td className="px-2 py-1.5 whitespace-nowrap">{formatearFechaHora(t.fechafin)}</td>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-2 min-w-[150px]">
                          <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden">
                            <div className="h-full bg-sky-600" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="whitespace-nowrap">{t.gestionadas}/{t.identificaciones}</span>
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-center font-semibold">{t.mis_gestionadas}</td>
                      <td className="px-2 py-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${COLOR_SITUACION[situacion] ?? 'bg-slate-100 text-slate-700'}`}>
                          {completa && !termino ? 'Completada' : situacion}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <Button
                          size="sm"
                          className="!h-7 text-xs"
                          disabled={!enCurso || completa || abriendo === t.idtarea}
                          title={
                            completa ? 'Todos los clientes de la tarea ya fueron gestionados'
                              : enCurso ? 'Abrir la ficha del siguiente cliente pendiente'
                              : noInicia ? 'La tarea aún no inicia' : 'El tiempo asignado a la tarea terminó'
                          }
                          onClick={() => gestionar(t)}
                        >
                          <Headset className="w-4 h-4" /> Gestionar
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
