import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { IconoTipoUsuario } from '../ui/IconoTipoUsuario';
import { getIndicadoresTarea, type TareaIndicadores, type TareaIndicadoresFila } from '../../lib/db';
import { formatearFechaHora, formatearMoneda, mensajeError } from '../../lib/formato';

/** Porcentaje de una parte sobre las gestiones; '-' si no hay gestiones. */
function pct(parte: number, gestiones: number) {
  if (!gestiones) return '-';
  return `${((parte / gestiones) * 100).toFixed(1)}%`;
}

/** Contactos = gestiones con el cliente o un tercero (todo lo que no es NC). */
const contactos = (f: TareaIndicadoresFila) => f.gestiones - f.nc;

const TARJETAS: { clave: 'cd' | 'ci' | 'nc'; titulo: string; clases: string }[] = [
  { clave: 'cd', titulo: 'Contacto directo (CD)', clases: 'bg-green-50 border-green-200 text-green-800' },
  { clave: 'ci', titulo: 'Contacto indirecto (CI)', clases: 'bg-yellow-50 border-yellow-200 text-yellow-800' },
  { clave: 'nc', titulo: 'No contacto (NC)', clases: 'bg-red-50 border-red-200 text-red-700' },
];

const COLUMNAS = [
  'Usuario', 'Clientes', 'Gestiones', 'CD', 'PA', 'PG', 'CI', 'NC', '% Contacto', '% CEF',
  'Promesas', 'Monto promesas', 'Convenios', 'Monto convenios',
];

/** Ventana con los indicadores de gestion de una tarea: tarjetas y tabla por usuario. */
export function IndicadoresTarea({ idtarea, onClose }: { idtarea: string | null; onClose: () => void }) {
  const [datos, setDatos] = useState<TareaIndicadores | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!idtarea) return;
    setDatos(null);
    setError(null);
    getIndicadoresTarea(idtarea).then(setDatos).catch((e) => setError(mensajeError(e)));
  }, [idtarea]);

  const t = datos?.tarea;
  const total = datos?.total;

  return (
    <Dialog open={!!idtarea} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="text-xs w-max min-w-[720px] sm:max-w-[96vw] max-h-[90vh] overflow-y-auto">
        <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
          <DialogTitle>Indicadores{t ? `: ${t.nombre}` : ''}</DialogTitle>
          <DialogDescription>
            {t ? `${t.producto} · ${t.base} · ${formatearFechaHora(t.fechainicio)} al ${formatearFechaHora(t.fechafin)}` : 'Indicadores de gestión de la tarea'}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <div className="py-8 text-center text-red-600">{error}</div>
        ) : !datos || !total ? (
          <div className="py-8 text-center text-slate-400">Cargando indicadores…</div>
        ) : (
          <div className="space-y-3 min-w-0">
            <div className="text-slate-600">
              {total.gestiones} gestión(es) sobre {total.clientes} de {total.identificaciones} clientes de la tarea, hechas por los usuarios asignados dentro de su ventana.
            </div>

            {/* Tarjetas de totales */}
            <div className="grid grid-cols-5 gap-3">
              {TARJETAS.map((c) => (
                <div key={c.clave} className={`rounded-lg border-2 px-3 py-2 ${c.clases}`}>
                  <div className="text-[11px] font-medium">{c.titulo}</div>
                  <div className="text-2xl font-bold leading-tight">{total[c.clave]}</div>
                  <div className="text-[11px] opacity-80">{pct(total[c.clave], total.gestiones)} de las gestiones</div>
                </div>
              ))}
              <div className="rounded-lg border-2 px-3 py-2 bg-indigo-50 border-indigo-200 text-indigo-800">
                <div className="text-[11px] font-medium">Promesas de pago (PP)</div>
                <div className="text-2xl font-bold leading-tight">{total.promesas}</div>
                <div className="text-[11px] font-semibold">{formatearMoneda(total.monto_promesas, 'PEN')}</div>
              </div>
              <div className="rounded-lg border-2 px-3 py-2 bg-sky-50 border-sky-200 text-sky-800">
                <div className="text-[11px] font-medium">Convenios de pago (CV)</div>
                <div className="text-2xl font-bold leading-tight">{total.convenios}</div>
                <div className="text-[11px] font-semibold">{formatearMoneda(total.monto_convenios, 'PEN')}</div>
              </div>
            </div>

            {/* Tabla por usuario */}
            <div className="border-2 border-slate-300 rounded-lg overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-200 text-slate-700">
                    {COLUMNAS.map((h, i) => (
                      <th key={h} className={`px-2 py-1.5 font-semibold whitespace-nowrap ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {datos.usuarios.length === 0 ? (
                    <tr><td colSpan={COLUMNAS.length} className="text-center py-6 text-slate-400">La tarea no tiene usuarios asignados</td></tr>
                  ) : datos.usuarios.map((u) => (
                    <tr key={u.idusuario} className="border-b border-slate-200 hover:bg-sky-50">
                      <td className="px-2 py-1.5">
                        <div className="flex items-center gap-2 whitespace-nowrap">
                          <IconoTipoUsuario tipo={u.tipo_usuario} tamano="xs" />
                          <span className="font-medium">{u.nombre}</span>
                        </div>
                      </td>
                      <FilaNumeros f={u} />
                    </tr>
                  ))}
                </tbody>
                {datos.usuarios.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100 font-semibold border-t-2 border-slate-300">
                      <td className="px-2 py-1.5">Total</td>
                      <FilaNumeros f={total} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <div className="text-slate-500 w-0 min-w-full">
              % Contacto = gestiones con el titular o un tercero (todo lo que no es NC) sobre el total de gestiones.
              % CEF = contacto efectivo (CD, PP, CV, PA o PG) sobre el total de gestiones.
              CD + PA (preacuerdos) + PG (pagos) + CI + NC + Promesas + Convenios = Gestiones. En el total, Clientes cuenta cada cliente una sola vez aunque lo hayan gestionado varios usuarios.
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Celdas numericas compartidas por las filas de usuario y el total. */
function FilaNumeros({ f }: { f: TareaIndicadoresFila }) {
  const celda = 'px-2 py-1.5 text-right whitespace-nowrap';
  return (
    <>
      <td className={celda}>{f.clientes}</td>
      <td className={celda}>{f.gestiones}</td>
      <td className={`${celda} text-green-700`}>{f.cd}</td>
      <td className={celda} title="Preacuerdos de pago">{f.pa}</td>
      <td className={celda} title="Pagos">{f.pg}</td>
      <td className={`${celda} text-yellow-700`}>{f.ci}</td>
      <td className={`${celda} text-red-600`}>{f.nc}</td>
      <td className={celda}>{pct(contactos(f), f.gestiones)}</td>
      <td className={celda}>{pct(f.cef, f.gestiones)}</td>
      <td className={celda}>{f.promesas}</td>
      <td className={celda}>{formatearMoneda(f.monto_promesas, 'PEN')}</td>
      <td className={celda}>{f.convenios}</td>
      <td className={celda}>{formatearMoneda(f.monto_convenios, 'PEN')}</td>
    </>
  );
}
