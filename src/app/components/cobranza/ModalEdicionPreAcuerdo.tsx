import { useState, useRef, useEffect, useCallback } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Textarea } from '../ui/textarea';
import { Upload, CreditCard, RotateCcw, Pencil, FileText, CheckCircle2, XCircle, Package, Coins, Hash, Tag, CalendarClock } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import {
  editarCuotasPreAcuerdo,
  getAcuerdo,
  leerAdjunto,
  updateEstadoAcuerdo,
  urlAdjunto,
  type AcuerdoCuota,
  type AcuerdoDetalle,
  type EstadoAcuerdo,
  type TipoDocumentoAdjunto,
} from '../../lib/db';
import { fechaLocal, formatearFecha as formatearFechaBase, mensajeError } from '../../lib/formato';

/** Cuota del pre-acuerdo con la edicion pendiente aplicada. */
interface Cuota {
  idcuota: string;
  nroCuota: string;
  montoCuota: number;
  fechaCompromiso: string;
  pago: number;
  estado: string;
  editada: boolean;
}

/** Valores editados de una cuota (texto tal como se escribe). */
interface EdicionCuota {
  monto: string;
  fecha: string;
}

interface ModalEdicionPreAcuerdoProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  idacuerdo: string | null;
  onActualizado?: () => void;
}

const ICONO_ESTADO: Record<string, JSX.Element> = {
  Aprobado: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
  'Aprobado por Excepcion': <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" />,
  'No Aprobado': <XCircle className="w-3.5 h-3.5 text-rose-400" />,
  Eliminado: <XCircle className="w-3.5 h-3.5 text-slate-400" />,
};

export function ModalEdicionPreAcuerdo({ open, onOpenChange, idacuerdo, onActualizado }: ModalEdicionPreAcuerdoProps) {
  const [detalle, setDetalle] = useState<AcuerdoDetalle | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumentoAdjunto>('Correo');
  const [estadoAcuerdo, setEstadoAcuerdo] = useState('');
  const [comentario, setComentario] = useState('');
  const [archivoAdjunto, setArchivoAdjunto] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Ediciones de monto y fecha hechas en la tabla de cuotas, por idcuota.
  const [ediciones, setEdiciones] = useState<Record<string, EdicionCuota>>({});
  // Modo edicion de la tabla de cuotas (se activa con el lapiz).
  const [editandoCuotas, setEditandoCuotas] = useState(false);

  // El padre puede pasar onOpenChange en linea: se guarda en una ref para no
  // recargar el pre-acuerdo en cada render del padre.
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const cargar = useCallback(async () => {
    if (!idacuerdo) return;
    try {
      setDetalle(await getAcuerdo(idacuerdo));
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar el pre-acuerdo'));
      onOpenChangeRef.current(false);
    }
  }, [idacuerdo]);

  useEffect(() => {
    if (open && idacuerdo) cargar();
  }, [open, idacuerdo, cargar]);

  // Resetear estados cuando el modal se cierra
  useEffect(() => {
    if (!open) {
      setDetalle(null);
      setTipoDocumento('Correo');
      setEstadoAcuerdo('');
      setComentario('');
      setArchivoAdjunto(null);
      setEdiciones({});
      setEditandoCuotas(false);
    }
  }, [open]);

  const a = detalle?.acuerdo;
  const moneda = a?.moneda || 'PEN';
  const cuotasApi = (detalle?.cuotas ?? []).filter((c) => !['Reprogramada', 'Anulada'].includes(c.estadocuota));

  const cuotas: Cuota[] = cuotasApi.map((c) => {
    const edicion = ediciones[c.idcuota];
    const montoCuota = edicion ? Number(edicion.monto) || 0 : Number(c.montocuota);
    const fechaCompromiso = edicion ? edicion.fecha : c.fechacompromiso;
    return {
      idcuota: c.idcuota,
      nroCuota: c.nrocuota,
      montoCuota,
      fechaCompromiso,
      pago: Number(c.montopagado),
      estado: c.estadocuota,
      editada: Boolean(edicion) && (Math.abs(montoCuota - Number(c.montocuota)) >= 0.005 || fechaCompromiso !== c.fechacompromiso),
    };
  });
  const cuotasEditadas = cuotas.filter((c) => c.editada);

  const formatearMoneda = (valor: number) =>
    new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valor);

  const formatearFecha = (fecha: string) => formatearFechaBase(fecha);

  const calcularTotal = () => cuotas.reduce((sum, cuota) => sum + cuota.montoCuota, 0);

  const handleAdjuntarArchivo = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setArchivoAdjunto(file);
      toast.success(`Archivo "${file.name}" adjuntado correctamente`);
    }
  };

  const puedeEditar = Boolean(detalle?.permisos.editar_cuotas);

  /** Una cuota se puede ajustar si no tiene pagos. */
  const puedeAjustar = (cuota: Cuota) => puedeEditar && cuota.pago === 0 && cuota.estado !== 'Pagado';

  /** La fecha queda entre la cuota anterior y la siguiente, y no puede ser pasada. */
  const rangoFecha = (indice: number) => {
    const hoy = fechaLocal();
    const anterior = cuotas[indice - 1]?.fechaCompromiso;
    const siguiente = cuotas[indice + 1]?.fechaCompromiso;
    // Sin cuota siguiente el tope es 9999-12-31: sin max el navegador reserva espacio
    // para un año de 6 digitos y el icono del calendario queda cortado.
    return { min: anterior && anterior > hoy ? anterior : hoy, max: siguiente || '9999-12-31' };
  };

  const editarCuota = (cuota: Cuota, campo: keyof EdicionCuota, valor: string) => {
    setEdiciones((prev) => {
      const actual = prev[cuota.idcuota] ?? { monto: String(cuota.montoCuota), fecha: cuota.fechaCompromiso };
      return { ...prev, [cuota.idcuota]: { ...actual, [campo]: valor } };
    });
  };

  /** Sale del modo edicion y descarta todos los cambios de las cuotas. */
  const deshacerEdicion = () => {
    setEdiciones({});
    setEditandoCuotas(false);
  };

  const estadoElegido = detalle?.estadosSiguientes.find((e) => e.estado === estadoAcuerdo);

  const handleGuardar = async () => {
    if (!detalle || !a) return;
    if (!comentario.trim()) {
      toast.error('El campo comentario es obligatorio');
      return;
    }
    if (cuotasEditadas.length === 0 && !estadoAcuerdo) {
      toast.error('No hay cambios: ajuste alguna cuota o seleccione un estado');
      return;
    }
    for (const [indice, cuota] of cuotas.entries()) {
      if (!cuota.editada) continue;
      const { min, max } = rangoFecha(indice);
      if (!(cuota.montoCuota > 0)) {
        toast.error(`La cuota ${cuota.nroCuota} debe tener un monto mayor que cero`);
        return;
      }
      // La fecha solo se valida si se cambio (una cuota vencida puede ajustar solo su monto).
      const fechaCambiada = cuota.fechaCompromiso !== cuotasApi[indice].fechacompromiso;
      if (fechaCambiada && (!cuota.fechaCompromiso || cuota.fechaCompromiso < min || (max && cuota.fechaCompromiso > max))) {
        toast.error(`La fecha de la cuota ${cuota.nroCuota} debe quedar entre la cuota anterior y la siguiente, y no ser pasada`);
        return;
      }
    }
    if (cuotasEditadas.length > 0 && Math.abs(calcularTotal() - Number(a.montonegociado)) > 0.009) {
      toast.error(
        `La suma de las cuotas (${formatearMoneda(calcularTotal())}) debe ser igual al monto negociado (${formatearMoneda(Number(a.montonegociado))})`
      );
      return;
    }
    if (estadoElegido?.requiere_adjunto && !archivoAdjunto) {
      toast.error(`Debe adjuntar un documento para el estado "${estadoAcuerdo}"`);
      return;
    }

    setGuardando(true);
    try {
      if (cuotasEditadas.length > 0) {
        await editarCuotasPreAcuerdo(
          a.idacuerdo,
          cuotasEditadas.map((c) => ({ idcuota: c.idcuota, montocuota: Math.round(c.montoCuota * 100) / 100, fechacompromiso: c.fechaCompromiso })),
          comentario.trim()
        );
      }
      if (estadoAcuerdo) {
        const adjuntos = archivoAdjunto ? [await leerAdjunto(archivoAdjunto, tipoDocumento)] : undefined;
        await updateEstadoAcuerdo(a.idacuerdo, estadoAcuerdo as EstadoAcuerdo, comentario.trim(), adjuntos);
      }

      if (estadoElegido?.convierte_acuerdo) {
        toast.success(`Pre-acuerdo ${estadoAcuerdo.toLowerCase()}: pasó al módulo de Acuerdos.`, { duration: 5000 });
      } else {
        toast.success('Pre-acuerdo guardado exitosamente');
      }
      onActualizado?.();
      onOpenChange(false);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo guardar el pre-acuerdo'));
    } finally {
      setGuardando(false);
    }
  };

  if (!idacuerdo) return null;

  if (!detalle || !a) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="text-xs w-[819px] sm:max-w-[85vw]">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-700">Editar Pre-Acuerdo</DialogTitle>
          </DialogHeader>
          <div className="py-10 text-center text-slate-500">Cargando pre-acuerdo...</div>
        </DialogContent>
      </Dialog>
    );
  }

  const preAcuerdo = {
    identificacion: a.identificacion,
    nombre: a.nombrecompleto ?? '',
    producto: a.producto,
    moneda,
    deudaTotal: Number(a.deudatotal ?? 0),
    cuenta: a.cuenta,
    estado: a.estadoacuerdo,
    tipificacion: a.tipificacion ?? '',
    fechaCreacion: fechaLocal(new Date(a.fechacreacion)),
    horaCreacion: new Date(a.fechacreacion).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
  };
  const iniciales = preAcuerdo.nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="text-xs max-w-[85vw] w-[819px] max-h-[90vh] overflow-y-auto sm:max-w-[85vw] bg-gradient-to-br from-slate-50 to-white"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
          <DialogTitle className="text-lg font-bold text-slate-700">Editar Pre-Acuerdo</DialogTitle>
        </DialogHeader>

        <div className="space-y-2 px-1">
          {/* Cliente */}
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
            <div className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-sky-200 to-indigo-200 text-indigo-800 font-bold text-sm flex items-center justify-center">
              {iniciales}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-800 truncate" title={preAcuerdo.nombre}>{preAcuerdo.nombre || 'Sin nombre'}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-slate-500">ID {preAcuerdo.identificacion}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600">
                  <Package className="w-3 h-3" />
                  <span className="text-slate-400">Producto:</span>
                  <span className="font-medium">{preAcuerdo.producto}</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600">
                  <Coins className="w-3 h-3" />
                  <span className="text-slate-400">Moneda:</span>
                  <span className="font-medium">{preAcuerdo.moneda}</span>
                </span>
              </div>
            </div>
            <div className="shrink-0 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-600/80">Deuda total</p>
              <p className="text-base font-bold text-emerald-700">{formatearMoneda(preAcuerdo.deudaTotal)}</p>
            </div>
          </div>

          {/* Acuerdo vigente */}
          <div className="bg-violet-50/60 rounded-xl p-3 border border-violet-200">
            <div className="flex items-center gap-2 mb-2">
              <CreditCard className="w-4 h-4 text-violet-500" />
              <h3 className="text-sm font-bold text-slate-700">Acuerdo Vigente</h3>
              <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-100 px-2.5 py-0.5 text-xs text-violet-700">
                <span className="text-violet-500">Estado:</span>
                <span className="font-semibold">{preAcuerdo.estado}</span>
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {[
                { icono: Hash, titulo: 'Cuenta', valor: preAcuerdo.cuenta || '-', color: 'text-sky-600 bg-sky-50' },
                { icono: Tag, titulo: 'Tipificación', valor: preAcuerdo.tipificacion || '-', color: 'text-indigo-600 bg-indigo-50' },
                { icono: CalendarClock, titulo: 'Fecha de creación', valor: `${formatearFecha(preAcuerdo.fechaCreacion)} ${preAcuerdo.horaCreacion}`, color: 'text-amber-600 bg-amber-50' },
              ].map(({ icono: Icono, titulo, valor, color }) => (
                <div key={titulo} className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className={`h-8 w-8 shrink-0 rounded-lg flex items-center justify-center ${color}`}>
                    <Icono className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{titulo}</p>
                    <p className="text-xs font-semibold text-slate-700 truncate" title={valor}>{valor}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Tabla de cuotas */}
            <div className="mt-2">
              <div className="bg-white rounded-lg border-2 border-violet-300 overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-violet-100 text-violet-700">
                      <th className="px-2 py-1 font-semibold text-center">Nro Cuota</th>
                      <th className="px-2 py-1 font-semibold text-right">Monto Cuota</th>
                      <th className="px-2 py-1 font-semibold text-center">Fecha Compromiso</th>
                      <th className="px-2 py-1 font-semibold text-center w-14">
                        {puedeEditar && cuotas.some(puedeAjustar) && (
                          editandoCuotas ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={deshacerEdicion}
                              title="Deshacer los cambios y terminar la edición"
                              className="h-6 w-6 p-0 text-slate-500"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditandoCuotas(true)}
                              title="Modificar montos y fechas de compromiso de las cuotas"
                              className="h-6 w-6 p-0 bg-violet-100 text-violet-700 ring-violet-200 hover:bg-violet-200 hover:text-violet-800 hover:ring-violet-300"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                          )
                        )}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {cuotas.map((cuota, index) => {
                      const editable = editandoCuotas && puedeAjustar(cuota);
                      const { min, max } = rangoFecha(index);
                      const original = cuotasApi[index];
                      const montoCambiado = Math.abs(cuota.montoCuota - Number(original.montocuota)) >= 0.005;
                      const fechaCambiada = cuota.fechaCompromiso !== original.fechacompromiso;
                      const edicion = ediciones[cuota.idcuota];

                      return (
                        <tr key={cuota.idcuota} className={cuota.editada ? 'bg-amber-50' : index % 2 === 0 ? 'bg-white hover:bg-violet-50' : 'bg-violet-50/50 hover:bg-violet-50'}>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            <span className="inline-flex items-center justify-center w-8 h-5 rounded-md bg-sky-100 text-sky-600 text-xs font-semibold">
                              {cuota.nroCuota}
                            </span>
                          </td>
                          <td className="border-t border-violet-100 px-2 py-1 text-right font-medium text-slate-600">
                            {editable ? (
                              <div className="flex flex-col items-end">
                                <Input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={edicion ? edicion.monto : String(cuota.montoCuota)}
                                  onChange={(e) => editarCuota(cuota, 'monto', e.target.value)}
                                  className={`h-6 w-28 text-xs text-right ${montoCambiado ? 'border-amber-400 bg-amber-50 font-semibold' : 'border-slate-200'}`}
                                  aria-label={`Monto de la cuota ${cuota.nroCuota}`}
                                />
                                {montoCambiado && (
                                  <span className="text-[10px] text-slate-400 line-through">{formatearMoneda(Number(original.montocuota))}</span>
                                )}
                              </div>
                            ) : (
                              formatearMoneda(cuota.montoCuota)
                            )}
                          </td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center text-slate-500">
                            {editable ? (
                              <div className="flex flex-col items-center">
                                <Input
                                  type="date"
                                  min={min}
                                  max={max}
                                  value={cuota.fechaCompromiso}
                                  onChange={(e) => editarCuota(cuota, 'fecha', e.target.value)}
                                  className={`h-6 w-32 text-xs ${fechaCambiada ? 'border-amber-400 bg-amber-50 font-semibold' : 'border-slate-200'}`}
                                  aria-label={`Fecha de compromiso de la cuota ${cuota.nroCuota}`}
                                />
                                {fechaCambiada && (
                                  <span className="text-[10px] text-slate-400 line-through">{formatearFecha(original.fechacompromiso)}</span>
                                )}
                              </div>
                            ) : (
                              formatearFecha(cuota.fechaCompromiso)
                            )}
                          </td>
                          <td className="border-t border-violet-100" />
                        </tr>
                      );
                    })}
                    <tr className="bg-slate-50 font-bold">
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-right text-xs font-bold text-slate-600">Total</td>
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-right font-bold text-slate-700">{formatearMoneda(calcularTotal())}</td>
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-slate-500 font-medium" colSpan={2}>
                        Monto negociado: {formatearMoneda(Number(a.montonegociado))}
                        {cuotasEditadas.length > 0 && Math.abs(calcularTotal() - Number(a.montonegociado)) > 0.009 && (
                          <span className="ml-2 text-rose-600">
                            (diferencia {formatearMoneda(calcularTotal() - Number(a.montonegociado))}: la suma debe ser igual al monto negociado)
                          </span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Adjuntar Documento(s) */}
          <div className="bg-white rounded-lg p-2 border-2 border-slate-300 space-y-1">
            <Label className="text-xs font-medium text-slate-600 flex items-center gap-1">
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              Adjuntar Documento(s)
            </Label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-1.5">
              <div className="flex items-center gap-2">
                <Label className="w-28 text-xs font-medium text-slate-500 shrink-0">Tipo Documento</Label>
                <Select value={tipoDocumento} onValueChange={(v) => setTipoDocumento(v as TipoDocumentoAdjunto)}>
                  <SelectTrigger className="!h-7 !py-0.5 text-xs w-44 bg-white border-slate-200 focus:border-sky-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Correo">Correo</SelectItem>
                    <SelectItem value="Documento">Documento</SelectItem>
                    <SelectItem value="Chat-WhatsApp">Chat-WhatsApp</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-16 text-xs font-medium text-slate-500 shrink-0">Adjunto</Label>
                <input
                  ref={fileInputRef}
                  type="file"
                  onChange={handleFileChange}
                  className="h-7 text-xs hidden"
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleAdjuntarArchivo}
                  className="h-7 gap-2 border-slate-200 text-slate-600 hover:bg-slate-50"
                >
                  <Upload className="w-4 h-4" />
                  {archivoAdjunto ? archivoAdjunto.name : 'Adjuntar Archivo'}
                </Button>
              </div>
            </div>
            {detalle.adjuntos.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {detalle.adjuntos.map((adj) => (
                  <a
                    key={adj.idadjunto}
                    href={urlAdjunto(adj.idadjunto)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-sky-600 hover:underline"
                  >
                    {adj.tipodocumento}: {adj.nombrearchivo}
                  </a>
                ))}
              </div>
            )}
          </div>

          {/* Comentario */}
          <div className="bg-white rounded-lg p-2 border-2 border-slate-300 space-y-1">
            <Label className="text-xs font-medium text-slate-600">Comentario</Label>
            <Textarea
              value={comentario}
              onChange={(e) => setComentario(e.target.value)}
              placeholder="Ingrese un comentario (obligatorio)..."
              className="min-h-[60px] text-xs border-slate-200 focus:border-sky-300"
            />
          </div>

          {/* Estado */}
          <div className="bg-slate-50 rounded-lg p-2 border-2 border-slate-300">
            <div className="flex items-center gap-2">
              <Label className="text-xs font-medium shrink-0 text-slate-600">Estado</Label>
              <Select value={estadoAcuerdo} onValueChange={setEstadoAcuerdo} disabled={!detalle.permisos.cambiar_estado}>
                <SelectTrigger className="w-56 !h-7 !py-0.5 text-xs bg-white border-slate-200 focus:border-sky-300">
                  <SelectValue placeholder="Seleccionar estado" />
                </SelectTrigger>
                <SelectContent>
                  {detalle.estadosSiguientes.map((e) => (
                    <SelectItem key={e.estado} value={e.estado}>
                      <span className="flex items-center gap-1">
                        {ICONO_ESTADO[e.estado] ?? <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400" />}
                        {e.estado}
                        {e.requiere_adjunto ? ' (requiere sustento)' : ''}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Botones de acción */}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button onClick={() => onOpenChange(false)} className="!h-7 bg-black hover:bg-gray-800 text-white px-8 text-xs">
              Cancelar
            </Button>
            <Button onClick={handleGuardar} disabled={guardando} className="!h-7 bg-black hover:bg-gray-800 text-white px-8 text-xs">
              {guardando ? 'Guardando...' : 'Guardar'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}