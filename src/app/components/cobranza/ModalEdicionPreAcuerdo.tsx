import { useState, useRef, useEffect, useCallback } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Textarea } from '../ui/textarea';
import { Calendar, Upload, User, CreditCard, TrendingUp, FileText, CheckCircle2, XCircle } from 'lucide-react';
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

/** Cambio de monto/fecha pendiente de guardar. */
interface Reprogramacion {
  idcuota: string;
  nroCuota: string;
  montoCuota: number;
  fechaCompromiso: string;
  montoAnterior: number;
  fechaAnterior: string;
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

  // Ajuste de una cuota (fecha y monto)
  const [cuotaReprogramando, setCuotaReprogramando] = useState<AcuerdoCuota | null>(null);
  const [reprogramacionesTmp, setReprogramacionesTmp] = useState<{ fecha: string; monto: string }[]>([{ fecha: '', monto: '' }]);
  const [montoCuotaOriginal, setMontoCuotaOriginal] = useState<number>(0);
  const [fechaMinReprog, setFechaMinReprog] = useState<string>('');
  const [fechaMaxReprog, setFechaMaxReprog] = useState<string>('');

  // Cambios pendientes de guardar, por cuota
  const [reprogramaciones, setReprogramaciones] = useState<Reprogramacion[]>([]);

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
      setCuotaReprogramando(null);
      setReprogramacionesTmp([{ fecha: '', monto: '' }]);
      setMontoCuotaOriginal(0);
      setReprogramaciones([]);
    }
  }, [open]);

  const a = detalle?.acuerdo;
  const moneda = a?.moneda || 'PEN';
  const cuotasApi = (detalle?.cuotas ?? []).filter((c) => !['Reprogramada', 'Anulada'].includes(c.estadocuota));

  const cuotas: Cuota[] = cuotasApi.map((c) => {
    const cambio = reprogramaciones.find((r) => r.idcuota === c.idcuota);
    return {
      idcuota: c.idcuota,
      nroCuota: c.nrocuota,
      montoCuota: cambio ? cambio.montoCuota : Number(c.montocuota),
      fechaCompromiso: cambio ? cambio.fechaCompromiso : c.fechacompromiso,
      pago: Number(c.montopagado),
      estado: c.estadocuota,
      editada: Boolean(cambio),
    };
  });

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

  const handleReprogramarCuota = (cuota: Cuota) => {
    const original = cuotasApi.find((c) => c.idcuota === cuota.idcuota);
    if (!original) return;
    setCuotaReprogramando(original);
    setReprogramacionesTmp([{ fecha: cuota.fechaCompromiso, monto: String(cuota.montoCuota) }]);
    setMontoCuotaOriginal(cuota.montoCuota);

    // La fecha queda entre la cuota anterior y la siguiente para mantener el orden.
    const indice = cuotas.findIndex((c) => c.idcuota === cuota.idcuota);
    const anterior = cuotas[indice - 1]?.fechaCompromiso;
    const siguiente = cuotas[indice + 1]?.fechaCompromiso;
    const hoy = fechaLocal();
    setFechaMinReprog(anterior && anterior > hoy ? anterior : hoy);
    setFechaMaxReprog(siguiente ?? '');
  };

  const actualizarReprogramacionTmp = (index: number, campo: 'fecha' | 'monto', valor: string) => {
    const nuevasReprogramaciones = [...reprogramacionesTmp];
    nuevasReprogramaciones[index][campo] = valor;
    setReprogramacionesTmp(nuevasReprogramaciones);
  };

  const confirmarReprogramacion = () => {
    if (!cuotaReprogramando) return;
    const { fecha, monto } = reprogramacionesTmp[0];
    const montoNum = Number(monto);
    if (!fecha || !(montoNum > 0)) {
      toast.error('Ingrese una fecha y un monto mayor que cero');
      return;
    }
    if (fecha < fechaMinReprog || (fechaMaxReprog && fecha > fechaMaxReprog)) {
      toast.error('La fecha debe quedar entre la cuota anterior y la siguiente, y no ser pasada');
      return;
    }

    setReprogramaciones((prev) => {
      const resto = prev.filter((r) => r.idcuota !== cuotaReprogramando.idcuota);
      const sinCambio =
        Math.abs(montoNum - Number(cuotaReprogramando.montocuota)) < 0.005 &&
        fecha === cuotaReprogramando.fechacompromiso;
      if (sinCambio) return resto;
      return [
        ...resto,
        {
          idcuota: cuotaReprogramando.idcuota,
          nroCuota: cuotaReprogramando.nrocuota,
          montoCuota: Math.round(montoNum * 100) / 100,
          fechaCompromiso: fecha,
          montoAnterior: Number(cuotaReprogramando.montocuota),
          fechaAnterior: cuotaReprogramando.fechacompromiso,
        },
      ];
    });

    toast.success(`Cuota ${cuotaReprogramando.nrocuota} ajustada. Guarde para aplicar los cambios.`);
    cancelarReprogramacion();
  };

  const cancelarReprogramacion = () => {
    setCuotaReprogramando(null);
    setReprogramacionesTmp([{ fecha: '', monto: '' }]);
    setMontoCuotaOriginal(0);
  };

  const estadoElegido = detalle?.estadosSiguientes.find((e) => e.estado === estadoAcuerdo);

  const handleGuardar = async () => {
    if (!detalle || !a) return;
    if (!comentario.trim()) {
      toast.error('El campo comentario es obligatorio');
      return;
    }
    if (reprogramaciones.length === 0 && !estadoAcuerdo) {
      toast.error('No hay cambios: ajuste alguna cuota o seleccione un estado');
      return;
    }
    if (reprogramaciones.length > 0 && Math.abs(calcularTotal() - Number(a.montonegociado)) > 0.009) {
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
      if (reprogramaciones.length > 0) {
        await editarCuotasPreAcuerdo(
          a.idacuerdo,
          reprogramaciones.map((r) => ({ idcuota: r.idcuota, montocuota: r.montoCuota, fechacompromiso: r.fechaCompromiso })),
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
        <DialogContent className="text-xs w-[910px] sm:max-w-[85vw]">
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
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="text-xs max-w-[85vw] w-[910px] max-h-[90vh] overflow-y-auto sm:max-w-[85vw] bg-gradient-to-br from-slate-50 to-white"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
          <DialogTitle className="text-lg font-bold text-slate-700">Editar Pre-Acuerdo</DialogTitle>
        </DialogHeader>

        <div className="space-y-2 px-1">
          {/* Información básica del cliente */}
          <div className="bg-sky-50 rounded-lg p-2 border-2 border-sky-300">
            <div className="flex items-center gap-2 mb-1">
              <User className="w-4 h-4 text-sky-500" />
              <h3 className="text-sm font-bold text-slate-600">Información del Cliente</h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Identificación</Label>
                <Input value={preAcuerdo.identificacion} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Nombre</Label>
                <Input value={preAcuerdo.nombre} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Producto</Label>
                <Input value={preAcuerdo.producto} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Moneda</Label>
                <Input value={preAcuerdo.moneda} readOnly className="bg-white border-slate-200 text-xs h-7 w-24 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Deuda Total</Label>
                <Input value={formatearMoneda(preAcuerdo.deudaTotal)} readOnly className="bg-emerald-50 border-emerald-200 text-xs h-7 w-32 font-semibold text-emerald-600" />
              </div>
            </div>
          </div>

          {/* Acuerdo(s) Vigente(s) */}
          <div className="bg-violet-50 rounded-lg p-2 border-2 border-violet-300">
            <div className="flex items-center gap-2 mb-1">
              <CreditCard className="w-4 h-4 text-violet-400" />
              <h3 className="text-sm font-bold text-slate-600">Acuerdo Vigente</h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Cuenta</Label>
                <Input value={preAcuerdo.cuenta} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Estado</Label>
                <Input value={preAcuerdo.estado} readOnly className="bg-white border-slate-200 text-xs h-7 w-32 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Tipificación</Label>
                <Input value={preAcuerdo.tipificacion} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Fecha Creación</Label>
                <Input value={formatearFecha(preAcuerdo.fechaCreacion)} readOnly className="bg-white border-slate-200 text-xs h-7 w-32 font-medium text-slate-600" />
              </div>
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
                      <th className="px-2 py-1 font-semibold text-right">Pago</th>
                      <th className="px-2 py-1 font-semibold text-center">Estado</th>
                      <th className="px-2 py-1 font-semibold text-center">Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cuotas.map((cuota, index) => {
                      const puedeReprogramar = puedeEditar && cuota.pago === 0 && cuota.estado !== 'Pagado';

                      return (
                        <tr key={cuota.idcuota} className={cuota.editada ? 'bg-amber-50 hover:bg-amber-100' : index % 2 === 0 ? 'bg-white hover:bg-violet-50' : 'bg-violet-50/50 hover:bg-violet-50'}>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            <span className="inline-flex items-center justify-center w-8 h-5 rounded-md bg-sky-100 text-sky-600 text-xs font-semibold">
                              {cuota.nroCuota}
                            </span>
                          </td>
                          <td className="border-t border-violet-100 px-2 py-1 text-right font-medium text-slate-600">{formatearMoneda(cuota.montoCuota)}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center text-slate-500">{formatearFecha(cuota.fechaCompromiso)}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-right font-medium text-emerald-500">{formatearMoneda(cuota.pago)}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                              cuota.estado === 'Pagado'
                                ? 'bg-emerald-100 text-emerald-600 border border-emerald-200'
                                : cuota.estado === 'Parcial'
                                  ? 'bg-amber-100 text-amber-600 border border-amber-200'
                                  : 'bg-rose-100 text-rose-500 border border-rose-200'
                            }`}>
                              {cuota.estado}
                            </span>
                          </td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            {puedeReprogramar ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleReprogramarCuota(cuota)}
                                title="Ajustar fecha y monto"
                                className="h-6 px-1.5 text-violet-400 hover:text-violet-500 hover:bg-violet-50"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-slate-50 font-bold">
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-right text-xs font-bold text-slate-600">Total</td>
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-right font-bold text-slate-700">{formatearMoneda(calcularTotal())}</td>
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-slate-500 font-medium" colSpan={4}>
                        Monto negociado: {formatearMoneda(Number(a.montonegociado))}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Modal inline para reprogramación */}
          {cuotaReprogramando && (
            <div className="p-2 bg-violet-50 border-2 border-violet-300 rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-600 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-violet-400" />
                  Ajustar Cuota {cuotaReprogramando.nrocuota} - Monto Actual:
                  <span className="text-violet-500">{formatearMoneda(montoCuotaOriginal)}</span>
                </h4>
              </div>

              {reprogramacionesTmp.map((reprog, index) => (
                <div key={index} className="flex items-center gap-2 p-2 bg-white rounded-lg border-2 border-violet-200">
                  <span className="text-xs font-medium text-violet-500 w-16 px-2 py-0.5 bg-violet-50 rounded">Nueva</span>
                  <Label className="text-xs font-medium shrink-0 text-slate-500">Fecha</Label>
                  <Input
                    type="date"
                    value={reprog.fecha}
                    onChange={(e) => actualizarReprogramacionTmp(index, 'fecha', e.target.value)}
                    className="w-32 h-7 text-xs border-slate-200 focus:border-violet-300"
                    min={fechaMinReprog}
                    max={fechaMaxReprog || undefined}
                  />
                  <Label className="text-xs font-medium shrink-0 text-slate-500">Monto</Label>
                  <Input
                    type="number"
                    value={reprog.monto}
                    onChange={(e) => actualizarReprogramacionTmp(index, 'monto', e.target.value)}
                    className="w-24 h-7 text-xs border-slate-200 focus:border-violet-300"
                    placeholder="0"
                  />
                </div>
              ))}

              <div className="flex items-center gap-2 pt-2 border-t border-violet-200">
                <span className="text-xs font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                  Total: {formatearMoneda(reprogramacionesTmp.reduce((sum, r) => sum + parseFloat(r.monto || '0'), 0))}
                </span>
                <div className="flex-1"></div>
                <Button size="sm" onClick={confirmarReprogramacion} className="h-7 px-4 bg-violet-100 hover:bg-violet-200 text-violet-600">
                  Confirmar
                </Button>
                <Button size="sm" variant="outline" onClick={cancelarReprogramacion} className="h-7 px-4 border-slate-200 text-slate-500">
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {/* Reprogramación Cuota(s) */}
          <div className="bg-slate-200 rounded-lg p-2 border-2 border-slate-400">
            <div className="flex items-center gap-1 mb-1">
              <TrendingUp className="w-3.5 h-3.5 text-slate-600" />
              <h3 className="text-xs font-bold text-slate-700">Ajuste de Cuota(s) pendiente(s) de guardar</h3>
            </div>
            <div className="bg-white rounded-lg border-2 border-slate-300 overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-300 text-slate-800">
                    <th className="px-2 py-1 font-medium text-center">Nro Cuota</th>
                    <th className="px-2 py-1 font-medium text-right">Monto Anterior</th>
                    <th className="px-2 py-1 font-medium text-right">Monto Nuevo</th>
                    <th className="px-2 py-1 font-medium text-center">Fecha Anterior</th>
                    <th className="px-2 py-1 font-medium text-center">Fecha Nueva</th>
                    <th className="px-2 py-1 font-medium text-center">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {reprogramaciones.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="h-8 text-xs border border-slate-200 px-2 py-2 text-center text-slate-500 bg-slate-100/30">
                        No hay ajustes pendientes
                      </td>
                    </tr>
                  ) : (
                    reprogramaciones.map((reprog, index) => (
                      <tr key={reprog.idcuota} className={index % 2 === 0 ? 'bg-white hover:bg-slate-100' : 'bg-slate-100/50 hover:bg-slate-100'}>
                        <td className="border-t border-slate-200 px-2 py-1 text-center">
                          <span className="inline-flex items-center justify-center w-8 h-5 rounded-md bg-sky-100 text-sky-600 text-xs font-medium">
                            {reprog.nroCuota}
                          </span>
                        </td>
                        <td className="border-t border-slate-200 px-2 py-1 text-right text-slate-400 line-through">{formatearMoneda(reprog.montoAnterior)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-right font-medium text-slate-600">{formatearMoneda(reprog.montoCuota)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center text-slate-400 line-through">{formatearFecha(reprog.fechaAnterior)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center text-slate-600">{formatearFecha(reprog.fechaCompromiso)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setReprogramaciones((prev) => prev.filter((r) => r.idcuota !== reprog.idcuota))}
                            className="h-6 px-1.5 text-rose-400 hover:text-rose-500 hover:bg-rose-50"
                            title="Descartar ajuste"
                          >
                            ✕
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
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
            <Button variant="outline" onClick={() => onOpenChange(false)} className="px-6 h-7 border-slate-200 text-slate-500 hover:bg-slate-50">
              CANCELAR
            </Button>
            <Button onClick={handleGuardar} disabled={guardando} className="px-6 h-7 bg-sky-100 hover:bg-sky-200 text-sky-600">
              {guardando ? 'GUARDANDO...' : 'GUARDAR'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}