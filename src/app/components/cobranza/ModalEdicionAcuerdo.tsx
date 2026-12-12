import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Textarea } from '../ui/textarea';
import { Calendar, Plus, DollarSign, FileText, User, CreditCard, ClipboardList, CheckCircle2, XCircle, Clock, TrendingUp, AlertTriangle, Paperclip } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import {
  getAcuerdo,
  leerAdjunto,
  registrarPagoCuota,
  reprogramarCuota,
  updateEstadoAcuerdo,
  urlAdjunto,
  type AcuerdoCuota,
  type AcuerdoDetalle,
  type DetallePago,
  type EstadoAcuerdo,
  type TipoDocumentoAdjunto,
} from '../../lib/db';
import { fechaLocal, formatearFecha, formatearFechaHora, mensajeError } from '../../lib/formato';

interface ModalEdicionAcuerdoProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Acuerdo a editar; el modal lo carga del API al abrirse. */
  idacuerdo: string | null;
  /** Se llama tras cada operacion que cambia el acuerdo (pago, reprogramacion, estado). */
  onActualizado?: () => void;
}

const TIPOS_DOCUMENTO: TipoDocumentoAdjunto[] = ['Correo', 'Documento', 'Chat-WhatsApp'];
const CERRADAS = ['Reprogramada', 'Anulada'];

const ICONO_ESTADO: Partial<Record<EstadoAcuerdo, JSX.Element>> = {
  Cumplido: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
  Cancelado: <CheckCircle2 className="w-3.5 h-3.5 text-sky-400" />,
  Incumplido: <XCircle className="w-3.5 h-3.5 text-rose-400" />,
  'No Aprobado': <XCircle className="w-3.5 h-3.5 text-rose-400" />,
  Eliminado: <XCircle className="w-3.5 h-3.5 text-slate-400" />,
};

export function ModalEdicionAcuerdo({ open, onOpenChange, idacuerdo, onActualizado }: ModalEdicionAcuerdoProps) {
  const [detalle, setDetalle] = useState<AcuerdoDetalle | null>(null);
  const [cargando, setCargando] = useState(false);
  const [procesando, setProcesando] = useState(false);

  const [estadoAcuerdo, setEstadoAcuerdo] = useState('');
  const [comentarioEstado, setComentarioEstado] = useState('');
  const [archivoEstado, setArchivoEstado] = useState<File | null>(null);
  const [tipoDocumento, setTipoDocumento] = useState<TipoDocumentoAdjunto>('Correo');

  // Estados para reprogramación
  const [cuotaReprogramando, setCuotaReprogramando] = useState<AcuerdoCuota | null>(null);
  const [reprogramacionesTmp, setReprogramacionesTmp] = useState<{ fecha: string; monto: string }[]>([{ fecha: '', monto: '' }]);
  const [fechaMaxReprog, setFechaMaxReprog] = useState<string>('');
  const [comentarioReprogramacion, setComentarioReprogramacion] = useState<string>('');

  // Estados para registro de pago
  const [cuotaPagando, setCuotaPagando] = useState<AcuerdoCuota | null>(null);
  const [montoPago, setMontoPago] = useState<string>('');
  const [fechaPago, setFechaPago] = useState<string>('');
  const [codigoOperacion, setCodigoOperacion] = useState<string>('');
  const [comentarioPago, setComentarioPago] = useState<string>('');

  // Estados para detalle de pagos
  const [cuotaDetallePago, setCuotaDetallePago] = useState<AcuerdoCuota | null>(null);

  // El padre suele pasar onOpenChange como funcion en linea (nueva en cada render);
  // se guarda en una ref para que la carga no se repita en cada render del padre.
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const cargar = useCallback(async () => {
    if (!idacuerdo) return;
    setCargando(true);
    try {
      setDetalle(await getAcuerdo(idacuerdo));
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar el acuerdo'));
      onOpenChangeRef.current(false);
    } finally {
      setCargando(false);
    }
  }, [idacuerdo]);

  useEffect(() => {
    if (open && idacuerdo) cargar();
  }, [open, idacuerdo, cargar]);

  // Resetear estados cuando el modal se cierra
  useEffect(() => {
    if (!open) {
      setDetalle(null);
      setEstadoAcuerdo('');
      setComentarioEstado('');
      setArchivoEstado(null);
      cancelarReprogramacion();
      cancelarPago();
      setCuotaDetallePago(null);
    }
  }, [open]);

  const acuerdo = detalle?.acuerdo ?? null;
  const cuotasApi = detalle?.cuotas ?? [];
  const moneda = acuerdo?.moneda || 'PEN';

  // Cuotas originales y partes reprogramadas, como las separa la pantalla.
  const cuotas = useMemo(() => cuotasApi.filter((c) => c.numeroreprogramacion === 0), [cuotasApi]);
  const reprogramaciones = useMemo(() => cuotasApi.filter((c) => c.numeroreprogramacion > 0), [cuotasApi]);
  // Secuencia de pago: cuotas vivas en orden (orden, suborden).
  const secuencia = useMemo(() => cuotasApi.filter((c) => !CERRADAS.includes(c.estadocuota)), [cuotasApi]);

  const formatearMoneda = (valor: number | string) =>
    new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(valor) || 0);

  const obtenerFechaActual = () => fechaLocal();

  const calcularTotal = () => cuotas.reduce((sum, cuota) => sum + Number(cuota.montocuota), 0);

  /** Regla secuencial: solo se opera una cuota si las anteriores estan pagadas. */
  const anterioresPagadas = (cuota: AcuerdoCuota) => {
    const i = secuencia.findIndex((c) => c.idcuota === cuota.idcuota);
    return i >= 0 && secuencia.slice(0, i).every((c) => c.estadocuota === 'Pagado');
  };

  /** Pago acumulado de una cuota original, incluidas sus reprogramaciones. */
  const pagoDeCuota = (cuota: AcuerdoCuota) =>
    cuotasApi
      .filter((c) => c.orden === cuota.orden && !CERRADAS.includes(c.estadocuota))
      .reduce((s, c) => s + Number(c.montopagado), 0);

  const puedePagar = (c: AcuerdoCuota) =>
    !!detalle?.permisos.registrar_pago && !CERRADAS.includes(c.estadocuota) && c.estadocuota !== 'Pagado' && anterioresPagadas(c);

  const puedeReprogramar = (c: AcuerdoCuota) =>
    !!detalle?.permisos.reprogramar &&
    ['Pendiente', 'Vencida'].includes(c.estadocuota) &&
    Number(c.montopagado) === 0 &&
    c.numeroreprogramacion < (detalle?.reglas.max_reprogramaciones ?? 2) &&
    anterioresPagadas(c);

  const motivoBloqueo = () => {
    if (!detalle) return '';
    if (!detalle.reglas.vigente) return 'El acuerdo ya no está vigente';
    if (acuerdo?.tipo === 'pre-acuerdo') return 'Los pagos y reprogramaciones se habilitan cuando el acuerdo es aprobado';
    return 'Debe pagar la cuota anterior primero';
  };

  // Manejar cambio de estado
  const handleEstadoChange = (value: string) => {
    setEstadoAcuerdo(value);
    setArchivoEstado(null);
  };

  const estadoElegido = detalle?.estadosSiguientes.find((e) => e.estado === estadoAcuerdo);

  // Funciones para reprogramación
  const handleReprogramarCuota = (cuota: AcuerdoCuota) => {
    cancelarPago();
    const siguiente = secuencia
      .filter((c) => c.orden > cuota.orden)
      .map((c) => c.fechacompromiso)
      .sort()[0];
    setCuotaReprogramando(cuota);
    setReprogramacionesTmp([{ fecha: '', monto: '' }]);
    setFechaMaxReprog(siguiente ?? '');
    setComentarioReprogramacion('');
  };

  const maxPartes = detalle?.reglas.max_cuotas_reprogramacion ?? 2;

  const agregarReprogramacion = () => {
    if (reprogramacionesTmp.length >= maxPartes) {
      toast.error(`Una cuota se puede reprogramar en como máximo ${maxPartes} cuota(s)`);
      return;
    }
    setReprogramacionesTmp([...reprogramacionesTmp, { fecha: '', monto: '' }]);
  };

  const actualizarReprogramacionTmp = (index: number, campo: 'fecha' | 'monto', valor: string) => {
    const nuevasReprogramaciones = [...reprogramacionesTmp];
    nuevasReprogramaciones[index] = { ...nuevasReprogramaciones[index], [campo]: valor };
    setReprogramacionesTmp(nuevasReprogramaciones);
  };

  const eliminarReprogramacionTmp = (index: number) => {
    if (reprogramacionesTmp.length === 1) {
      toast.error('Debe haber al menos una reprogramación');
      return;
    }
    setReprogramacionesTmp(reprogramacionesTmp.filter((_, i) => i !== index));
  };

  const confirmarReprogramacion = async () => {
    if (!cuotaReprogramando) return;

    if (!comentarioReprogramacion.trim()) {
      toast.error('El campo comentario es obligatorio para sustentar la reprogramación');
      return;
    }
    if (reprogramacionesTmp.some((r) => !r.fecha || !r.monto)) {
      toast.error('Todos los campos de fecha y monto son obligatorios');
      return;
    }
    const hoy = obtenerFechaActual();
    for (let i = 0; i < reprogramacionesTmp.length; i++) {
      const f = reprogramacionesTmp[i].fecha;
      if (f < hoy || (i > 0 && f < reprogramacionesTmp[i - 1].fecha)) {
        toast.error('Las fechas reprogramadas deben ser futuras y en orden');
        return;
      }
      if (fechaMaxReprog && f > fechaMaxReprog) {
        toast.error(`Las fechas no pueden superar la siguiente cuota (${formatearFecha(fechaMaxReprog)})`);
        return;
      }
    }
    const montoOriginal = Number(cuotaReprogramando.montocuota);
    const sumaMontos = reprogramacionesTmp.reduce((sum, r) => sum + parseFloat(r.monto || '0'), 0);
    if (Math.abs(sumaMontos - montoOriginal) > 0.009) {
      toast.error(`La suma de los montos (${formatearMoneda(sumaMontos)}) debe coincidir con el monto de la cuota original (${formatearMoneda(montoOriginal)})`);
      return;
    }

    setProcesando(true);
    try {
      const nuevas = await reprogramarCuota(
        cuotaReprogramando.idcuota,
        reprogramacionesTmp.map((r) => ({ montocuota: Number(r.monto), fechacompromiso: r.fecha })),
        comentarioReprogramacion.trim()
      );
      toast.success(`${nuevas.length} reprogramación(es) registrada(s) correctamente`);
      cancelarReprogramacion();
      await cargar();
      onActualizado?.();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo reprogramar la cuota'));
    } finally {
      setProcesando(false);
    }
  };

  function cancelarReprogramacion() {
    setCuotaReprogramando(null);
    setReprogramacionesTmp([{ fecha: '', monto: '' }]);
    setFechaMaxReprog('');
    setComentarioReprogramacion('');
  }

  // Funciones para registro de pago
  const handleRegistrarPago = (cuota: AcuerdoCuota) => {
    cancelarReprogramacion();
    setCuotaPagando(cuota);
    setMontoPago('');
    setFechaPago(obtenerFechaActual());
    setCodigoOperacion('');
    setComentarioPago('');
  };

  const confirmarPago = async () => {
    if (!cuotaPagando || !montoPago || !fechaPago) {
      toast.error('El monto y la fecha de pago son obligatorios');
      return;
    }
    if (!comentarioPago.trim()) {
      toast.error('El comentario es obligatorio para registrar el pago');
      return;
    }
    const montoNumerico = parseFloat(montoPago);
    const saldo = Number(cuotaPagando.saldo);
    if (!(montoNumerico > 0)) {
      toast.error('El monto del pago debe ser mayor a cero');
      return;
    }
    if (montoNumerico - saldo > 0.009) {
      toast.error(`El monto del pago (${formatearMoneda(montoNumerico)}) no puede ser superior al saldo de la cuota (${formatearMoneda(saldo)})`);
      return;
    }
    if (fechaPago > obtenerFechaActual()) {
      toast.error('La fecha de pago no puede ser futura');
      return;
    }

    setProcesando(true);
    try {
      const pago = await registrarPagoCuota(cuotaPagando.idcuota, {
        monto: montoNumerico,
        fechapago: fechaPago,
        comentario: comentarioPago.trim(),
        codigooperacion: codigoOperacion.trim() || undefined,
      });
      toast.success(pago.todas_pagadas
        ? 'Pago registrado. Todas las cuotas están pagadas: ya puede marcar el acuerdo como Cumplido'
        : 'Pago registrado correctamente');
      cancelarPago();
      await cargar();
      onActualizado?.();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo registrar el pago'));
    } finally {
      setProcesando(false);
    }
  };

  function cancelarPago() {
    setCuotaPagando(null);
    setMontoPago('');
    setFechaPago('');
    setCodigoOperacion('');
    setComentarioPago('');
  }

  const historialPagos: DetallePago[] = cuotaDetallePago?.pagos ?? [];

  const handleGuardar = async () => {
    if (!acuerdo || !estadoAcuerdo) return;
    if (!comentarioEstado.trim()) {
      toast.error('El comentario es obligatorio para cambiar el estado del acuerdo');
      return;
    }
    if (estadoElegido?.requiere_adjunto && !archivoEstado) {
      toast.error(`Pasar a "${estadoAcuerdo}" exige adjuntar el sustento (correo o documento)`);
      return;
    }
    setProcesando(true);
    try {
      const adjuntos = archivoEstado ? [await leerAdjunto(archivoEstado, tipoDocumento)] : undefined;
      const actualizado = await updateEstadoAcuerdo(acuerdo.idacuerdo, estadoAcuerdo as EstadoAcuerdo, comentarioEstado.trim(), adjuntos);
      toast.success(
        actualizado.tipo === 'acuerdo' && acuerdo.tipo === 'pre-acuerdo'
          ? `Pre-acuerdo aprobado: ahora es un acuerdo en estado ${actualizado.estadoacuerdo}`
          : `Acuerdo actualizado a ${actualizado.estadoacuerdo}`
      );
      onActualizado?.();
      onOpenChange(false);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cambiar el estado'));
    } finally {
      setProcesando(false);
    }
  };

  if (!idacuerdo) return null;

  const renderAcciones = (cuota: AcuerdoCuota) => {
    if (cuota.estadocuota === 'Pagado' || (cuota.pagos.length > 0 && !puedePagar(cuota))) {
      return (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setCuotaDetallePago(cuota)}
          className="h-6 px-1.5 text-sky-500 hover:text-sky-600 hover:bg-sky-50"
          title="Ver detalle de pagos"
        >
          <FileText className="w-3.5 h-3.5" />
        </Button>
      );
    }
    if (!puedePagar(cuota) && !puedeReprogramar(cuota)) {
      return (
        <span
          title={motivoBloqueo()}
          className="inline-flex items-center justify-center h-6 px-2 text-slate-300 cursor-not-allowed"
        >
          🔒
        </span>
      );
    }
    return (
      <>
        {puedeReprogramar(cuota) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleReprogramarCuota(cuota)}
            className="h-6 px-1.5 text-violet-400 hover:text-violet-500 hover:bg-violet-50"
            title="Reprogramar cuota"
          >
            <Calendar className="w-3.5 h-3.5" />
          </Button>
        )}
        {puedePagar(cuota) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => handleRegistrarPago(cuota)}
            className="h-6 px-1.5 text-emerald-400 hover:text-emerald-500 hover:bg-emerald-50"
            title="Registrar pago"
          >
            <DollarSign className="w-3.5 h-3.5" />
          </Button>
        )}
        {cuota.pagos.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCuotaDetallePago(cuota)}
            className="h-6 px-1.5 text-sky-500 hover:text-sky-600 hover:bg-sky-50"
            title="Ver detalle de pagos"
          >
            <FileText className="w-3.5 h-3.5" />
          </Button>
        )}
      </>
    );
  };

  const claseEstadoCuota = (estado: string) =>
    estado === 'Pagado'
      ? 'bg-emerald-100 text-emerald-600 border border-emerald-200'
      : estado === 'Parcial'
        ? 'bg-amber-100 text-amber-600 border border-amber-200'
        : estado === 'Reprogramada'
          ? 'bg-slate-100 text-slate-500 border border-slate-200'
          : 'bg-rose-100 text-rose-500 border border-rose-200';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="text-xs max-w-[90vw] w-[900px] max-h-[92vh] overflow-y-auto sm:max-w-[90vw] bg-gradient-to-br from-slate-50 to-white"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
          <DialogTitle className="text-lg font-bold text-slate-700 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-sky-600" />
            {acuerdo?.tipo === 'pre-acuerdo' ? 'Editar Pre-Acuerdo' : 'Editar Acuerdo'}
          </DialogTitle>
        </DialogHeader>

        {cargando || !acuerdo || !detalle ? (
          <div className="py-10 text-center text-slate-500 text-xs">Cargando acuerdo...</div>
        ) : (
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
                <Input value={acuerdo.identificacion} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Nombre</Label>
                <Input value={acuerdo.nombrecompleto ?? ''} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Producto</Label>
                <Input value={acuerdo.producto} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Moneda</Label>
                <Input value={moneda} readOnly className="bg-white border-slate-200 text-xs h-7 w-24 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Deuda Total</Label>
                <div className="flex-1 relative">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-emerald-500 font-medium text-xs">$</span>
                  <Input value={formatearMoneda(acuerdo.deudatotal ?? 0)} readOnly className="bg-emerald-50 border-emerald-200 text-xs h-7 pl-5 font-semibold text-emerald-600" />
                </div>
              </div>
            </div>
          </div>

          {/* Acuerdo Vigente */}
          <div className="bg-violet-50 rounded-lg p-2 border-2 border-violet-300">
            <div className="flex items-center gap-2 mb-1">
              <CreditCard className="w-4 h-4 text-violet-400" />
              <h3 className="text-sm font-bold text-slate-600">{detalle.reglas.vigente ? 'Acuerdo Vigente' : 'Acuerdo'}</h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1.5">
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Cuenta</Label>
                <Input value={acuerdo.cuenta} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-20 text-xs font-medium text-slate-500 shrink-0">Estado</Label>
                <div className="flex-1">
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-600 border border-emerald-200">
                    {acuerdo.estadoacuerdo}
                  </span>
                  {acuerdo.tipo === 'pre-acuerdo' && (
                    <span className="ml-1 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-600 border border-amber-200">
                      Pre-acuerdo
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Tipificación</Label>
                <Input value={acuerdo.tipificacion ?? ''} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
              </div>
              <div className="flex items-center gap-2">
                <Label className="w-24 text-xs font-medium text-slate-500 shrink-0">Fecha Creación</Label>
                <Input value={formatearFechaHora(acuerdo.fechacreacion)} readOnly className="bg-white border-slate-200 text-xs h-7 flex-1 font-medium text-slate-600" />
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
                      <th className="px-2 py-1 font-semibold text-right">Saldo</th>
                      <th className="px-2 py-1 font-semibold text-center">Estado</th>
                      <th className="px-2 py-1 font-semibold text-center">Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cuotas.map((cuota, index) => {
                      const tieneReprogramaciones = cuota.estadocuota === 'Reprogramada';
                      const pagoTotal = pagoDeCuota(cuota);
                      const saldo = Number(cuota.montocuota) - pagoTotal;
                      const estado = tieneReprogramaciones && saldo <= 0.009 ? 'Pagado' : cuota.estadocuota;

                      return (
                        <tr key={cuota.idcuota} className={index % 2 === 0 ? 'bg-white hover:bg-violet-50' : 'bg-violet-50/50 hover:bg-violet-50'}>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            <span className="inline-flex items-center justify-center w-8 h-5 rounded-md bg-sky-100 text-sky-600 text-xs font-semibold">
                              {cuota.nrocuota}
                            </span>
                          </td>
                          <td className="border-t border-violet-100 px-2 py-1 text-right font-medium text-slate-600">{formatearMoneda(cuota.montocuota)}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center text-slate-500">{formatearFecha(cuota.fechacompromiso)}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-right font-medium text-emerald-500">{formatearMoneda(pagoTotal)}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-right font-medium text-orange-400">{formatearMoneda(Math.max(saldo, 0))}</td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${claseEstadoCuota(estado)}`}>
                              {estado === 'Pagado' && <CheckCircle2 className="w-3 h-3 mr-1" />}
                              {estado === 'Parcial' && <Clock className="w-3 h-3 mr-1" />}
                              {(estado === 'Pendiente' || estado === 'Vencida') && <AlertTriangle className="w-3 h-3 mr-1" />}
                              {estado}
                            </span>
                          </td>
                          <td className="border-t border-violet-100 px-2 py-1 text-center">
                            {tieneReprogramaciones ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-600 border border-amber-200">
                                <Calendar className="w-3 h-3 mr-1" />
                                Reprogramado
                              </span>
                            ) : (
                              <div className="flex items-center justify-center gap-1">{renderAcciones(cuota)}</div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-slate-50 font-bold">
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-right text-xs font-bold text-slate-600" colSpan={1}>Total</td>
                      <td className="border-t-2 border-violet-200 px-2 py-1 text-right font-bold text-slate-700">{formatearMoneda(calcularTotal())}</td>
                      <td className="border-t-2 border-violet-200 px-2 py-1" colSpan={5}></td>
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
                  Reprogramar Cuota {cuotaReprogramando.nrocuota} - Monto Original:
                  <span className="text-violet-500">{formatearMoneda(cuotaReprogramando.montocuota)}</span>
                  {fechaMaxReprog && (
                    <span className="font-normal text-slate-500">(hasta {formatearFecha(fechaMaxReprog)})</span>
                  )}
                </h4>
                {reprogramacionesTmp.length < maxPartes && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={agregarReprogramacion}
                    className="h-6 gap-1 text-xs border-violet-200 text-violet-500 hover:bg-violet-100"
                  >
                    <Plus className="w-3 h-3" />
                    Agregar
                  </Button>
                )}
              </div>

              {reprogramacionesTmp.map((reprog, index) => (
                <div key={index} className="flex items-center gap-2 p-2 bg-white rounded-lg border-2 border-violet-200">
                  <span className="text-xs font-medium text-violet-500 w-16 px-2 py-0.5 bg-violet-50 rounded">Reprog. {index + 1}</span>
                  <Label className="text-xs font-medium shrink-0 text-slate-500">Fecha</Label>
                  <Input
                    type="date"
                    value={reprog.fecha}
                    onChange={(e) => actualizarReprogramacionTmp(index, 'fecha', e.target.value)}
                    className="w-32 h-7 text-xs border-slate-200 focus:border-violet-300"
                    min={obtenerFechaActual()}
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
                  {reprogramacionesTmp.length > 1 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => eliminarReprogramacionTmp(index)}
                      className="h-6 px-1.5 text-rose-400 hover:text-rose-500 hover:bg-rose-50"
                    >
                      ✕
                    </Button>
                  )}
                </div>
              ))}

              {/* Campo Comentario para sustentar la reprogramación */}
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Comentario (Obligatorio)</Label>
                <Textarea
                  value={comentarioReprogramacion}
                  onChange={(e) => setComentarioReprogramacion(e.target.value)}
                  placeholder="Ingrese un comentario para sustentar la reprogramación..."
                  className="min-h-[50px] text-xs bg-white border-slate-200 focus:border-violet-300"
                />
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-violet-200">
                <span className="text-xs font-medium text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                  Total: {formatearMoneda(reprogramacionesTmp.reduce((sum, r) => sum + parseFloat(r.monto || '0'), 0))}
                </span>
                <div className="flex-1"></div>
                <Button size="sm" onClick={confirmarReprogramacion} disabled={procesando} className="h-7 px-4 bg-violet-100 hover:bg-violet-200 text-violet-600">
                  Confirmar
                </Button>
                <Button size="sm" variant="outline" onClick={cancelarReprogramacion} className="h-7 px-4 border-slate-200 text-slate-500">
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {/* Modal inline para registro de pago */}
          {cuotaPagando && (
            <div className="p-2 bg-violet-50 border-2 border-violet-300 rounded-lg space-y-2">
              <h4 className="text-xs font-bold text-slate-600 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5 text-violet-400" />
                Registrar Pago - Cuota {cuotaPagando.nrocuota} {cuotaPagando.numeroreprogramacion > 0 && `(Reprog. ${cuotaPagando.numeroreprogramacion})`} - Saldo:
                <span className="text-violet-500">{formatearMoneda(cuotaPagando.saldo)}</span>
              </h4>

              <div className="flex items-center gap-2 p-2 bg-white rounded-lg border-2 border-violet-200">
                <Label className="text-xs font-medium shrink-0 text-slate-500">Monto Pago</Label>
                <div className="relative">
                  <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-violet-400 font-medium text-xs">$</span>
                  <Input
                    type="number"
                    value={montoPago}
                    onChange={(e) => setMontoPago(e.target.value)}
                    className="w-28 h-7 text-xs pl-4 border-slate-200 focus:border-violet-300"
                    placeholder="0"
                    max={Number(cuotaPagando.saldo)}
                  />
                </div>
                <Label className="text-xs font-medium shrink-0 text-slate-500">Fecha Pago</Label>
                <Input
                  type="date"
                  value={fechaPago}
                  onChange={(e) => setFechaPago(e.target.value)}
                  className="w-32 h-7 text-xs border-slate-200 focus:border-violet-300"
                  max={obtenerFechaActual()}
                />
                <Label className="text-xs font-medium shrink-0 text-slate-500">Cód. Operación</Label>
                <Input
                  value={codigoOperacion}
                  onChange={(e) => setCodigoOperacion(e.target.value)}
                  className="w-32 h-7 text-xs border-slate-200 focus:border-violet-300"
                  placeholder="Opcional"
                  maxLength={100}
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Comentario (Obligatorio)</Label>
                <Textarea
                  value={comentarioPago}
                  onChange={(e) => setComentarioPago(e.target.value)}
                  placeholder="Ingrese un comentario del pago..."
                  className="min-h-[40px] text-xs bg-white border-slate-200 focus:border-violet-300"
                />
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-violet-200">
                <div className="flex-1"></div>
                <Button size="sm" onClick={confirmarPago} disabled={procesando} className="h-7 px-4 bg-violet-100 hover:bg-violet-200 text-violet-600">
                  Confirmar Pago
                </Button>
                <Button size="sm" variant="outline" onClick={cancelarPago} className="h-7 px-4 border-slate-200 text-slate-500">
                  Cancelar
                </Button>
              </div>
            </div>
          )}

          {/* Modal inline para detalle de pagos */}
          {cuotaDetallePago && (
            <div className="p-2 bg-sky-50 border-2 border-sky-300 rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-600 flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5 text-sky-400" />
                  Detalle de Pagos - Cuota {cuotaDetallePago.nrocuota} {cuotaDetallePago.numeroreprogramacion > 0 && `(Reprog. ${cuotaDetallePago.numeroreprogramacion})`}
                </h4>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setCuotaDetallePago(null)}
                  className="h-6 px-1.5 text-rose-400 hover:text-rose-500 hover:bg-rose-50"
                >
                  ✕
                </Button>
              </div>

              <div className="bg-white rounded-lg border-2 border-sky-200 overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-sky-100">
                      <th className="border-b border-sky-100 px-2 py-1 font-medium text-center text-slate-600">Nro</th>
                      <th className="border-b border-sky-100 px-2 py-1 font-medium text-center text-slate-600">Fecha Pago</th>
                      <th className="border-b border-sky-100 px-2 py-1 font-medium text-right text-slate-600">Monto</th>
                      <th className="border-b border-sky-100 px-2 py-1 font-medium text-center text-slate-600">Cód. Operación</th>
                      <th className="border-b border-sky-100 px-2 py-1 font-medium text-center text-slate-600">Registrado por</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historialPagos.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="border-b border-sky-50 px-2 py-3 text-center text-slate-400 bg-sky-50/50">
                          No hay pagos registrados
                        </td>
                      </tr>
                    ) : (
                      historialPagos.map((pago, index) => (
                        <tr key={index} title={pago.comentario ?? ''} className={index % 2 === 0 ? 'bg-white hover:bg-sky-50' : 'bg-sky-50/50 hover:bg-sky-50'}>
                          <td className="border-b border-sky-50 px-2 py-1 text-center font-medium text-sky-500">{pago.nro}</td>
                          <td className="border-b border-sky-50 px-2 py-1 text-center text-slate-500">{formatearFecha(pago.fechapago)}</td>
                          <td className="border-b border-sky-50 px-2 py-1 text-right font-medium text-emerald-500">{formatearMoneda(pago.monto)}</td>
                          <td className="border-b border-sky-50 px-2 py-1 text-center text-slate-500">{pago.codigooperacion || '-'}</td>
                          <td className="border-b border-sky-50 px-2 py-1 text-center text-slate-500">{pago.usuario ?? '-'}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Reprogramación Cuota(s) */}
          <div className="bg-slate-200 rounded-lg p-2 border-2 border-slate-400">
            <div className="flex items-center gap-1 mb-1">
              <TrendingUp className="w-3.5 h-3.5 text-slate-600" />
              <h3 className="text-xs font-bold text-slate-700">Reprogramación Cuota(s)</h3>
            </div>
            <div className="bg-white rounded-lg border-2 border-slate-300 overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-300 text-slate-800">
                    <th className="px-2 py-1 font-medium text-center">Nro Cuota</th>
                    <th className="px-2 py-1 font-medium text-center">Nro Reprog</th>
                    <th className="px-2 py-1 font-medium text-right">Monto Cuota</th>
                    <th className="px-2 py-1 font-medium text-center">Fecha Compromiso</th>
                    <th className="px-2 py-1 font-medium text-right">Pago</th>
                    <th className="px-2 py-1 font-medium text-center">Estado</th>
                    <th className="px-2 py-1 font-medium text-center">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {reprogramaciones.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="h-8 text-xs border border-slate-200 px-2 py-2 text-center text-slate-500 bg-slate-100/30">
                        No hay reprogramaciones registradas
                      </td>
                    </tr>
                  ) : (
                    reprogramaciones.map((reprog, index) => (
                      <tr key={reprog.idcuota} className={index % 2 === 0 ? 'bg-white hover:bg-slate-100' : 'bg-slate-100/50 hover:bg-slate-100'}>
                        <td className="border-t border-slate-200 px-2 py-1 text-center">
                          <span className="inline-flex items-center justify-center w-8 h-5 rounded-md bg-sky-100 text-sky-600 text-xs font-medium">
                            {reprog.nrocuota}
                          </span>
                        </td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center font-medium text-slate-600">{reprog.numeroreprogramacion}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-right font-medium text-slate-600">{formatearMoneda(reprog.montocuota)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center text-slate-500">{formatearFecha(reprog.fechacompromiso)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-right font-medium text-emerald-500">{formatearMoneda(reprog.montopagado)}</td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${claseEstadoCuota(reprog.estadocuota)}`}>
                            {reprog.estadocuota}
                          </span>
                        </td>
                        <td className="border-t border-slate-200 px-2 py-1 text-center">
                          {reprog.estadocuota === 'Reprogramada' ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-600 border border-amber-200">
                              <Calendar className="w-3 h-3 mr-1" />
                              Reprogramado
                            </span>
                          ) : (
                            <div className="flex items-center justify-center gap-1">{renderAcciones(reprog)}</div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Adjuntos del acuerdo */}
          {detalle.adjuntos.length > 0 && (
            <div className="bg-white rounded-lg p-2 border-2 border-slate-300">
              <div className="flex items-center gap-1 mb-1">
                <Paperclip className="w-3.5 h-3.5 text-slate-600" />
                <h3 className="text-xs font-bold text-slate-700">Sustentos</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                {detalle.adjuntos.map((a) => (
                  <a
                    key={a.idadjunto}
                    href={urlAdjunto(a.idadjunto)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-sky-50 text-sky-600 border border-sky-200 hover:bg-sky-100"
                  >
                    <FileText className="w-3 h-3" />
                    {a.tipodocumento}: {a.nombrearchivo}
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* Estado */}
          {detalle.permisos.cambiar_estado && detalle.estadosSiguientes.length > 0 && (
          <div className="bg-slate-50 rounded-lg p-2 border-2 border-slate-300">
            <div className="flex items-center gap-2">
              <Label className="text-xs font-medium shrink-0 text-slate-600">Estado del Acuerdo</Label>
              <Select value={estadoAcuerdo} onValueChange={handleEstadoChange}>
                <SelectTrigger className="w-[30ch] !h-7 !py-0.5 text-xs bg-white border-slate-200 focus:border-sky-300">
                  <SelectValue placeholder="Seleccionar estado" />
                </SelectTrigger>
                <SelectContent>
                  {detalle.estadosSiguientes.map((e) => (
                    <SelectItem key={e.estado} value={e.estado}>
                      <span className="flex items-center gap-1">
                        {ICONO_ESTADO[e.estado] ?? <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400" />}
                        {e.estado}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!detalle.reglas.todas_pagadas && (
                <span className="text-[10px] text-slate-500">Cumplido y Cancelado se habilitan con todas las cuotas pagadas</span>
              )}
            </div>
          </div>
          )}

          {/* Comentario */}
          {estadoAcuerdo && (
            <div className="bg-white rounded-lg p-2 border-2 border-slate-300 space-y-1">
              <Label className="text-xs font-medium text-slate-600 flex items-center gap-1">
                {ICONO_ESTADO[estadoAcuerdo as EstadoAcuerdo] ?? <CheckCircle2 className="w-3.5 h-3.5 text-indigo-400" />}
                {estadoAcuerdo === 'Incumplido' ? 'Comentario de Incumplimiento' : 'Comentario'} (Obligatorio)
              </Label>
              <Textarea
                value={comentarioEstado}
                onChange={(e) => setComentarioEstado(e.target.value)}
                placeholder={estadoAcuerdo === 'Incumplido' ? 'Ingrese las razones del incumplimiento...' : 'Ingrese un comentario...'}
                className="min-h-[60px] text-xs border-slate-200 focus:border-sky-300"
              />
              {(estadoElegido?.requiere_adjunto || detalle.reglas.permite_adjunto) && (
                <div className="flex items-center gap-2 pt-1">
                  <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                  <Label className="text-xs font-medium text-slate-600 shrink-0">
                    Sustento{estadoElegido?.requiere_adjunto ? ' (obligatorio)' : ''}
                  </Label>
                  <Select value={tipoDocumento} onValueChange={(v) => setTipoDocumento(v as TipoDocumentoAdjunto)}>
                    <SelectTrigger className="!h-7 text-xs w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TIPOS_DOCUMENTO.map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.eml,.msg,.txt,.doc,.docx"
                    onChange={(e) => setArchivoEstado(e.target.files?.[0] ?? null)}
                    className="h-7 text-xs flex-1"
                  />
                </div>
              )}
            </div>
          )}

          {/* Botones de acción */}
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            {estadoAcuerdo ? (
              <>
                <Button variant="outline" onClick={() => { setEstadoAcuerdo(''); setComentarioEstado(''); setArchivoEstado(null); }} className="px-6 h-7 border-slate-200 text-slate-500 hover:bg-slate-50">
                  CANCELAR
                </Button>
                <Button onClick={handleGuardar} disabled={procesando} className="px-6 h-7 bg-sky-100 hover:bg-sky-200 text-sky-600">
                  {procesando ? 'GUARDANDO...' : 'GUARDAR'}
                </Button>
              </>
            ) : (
              <Button onClick={() => onOpenChange(false)} className="px-6 h-7 bg-black text-white hover:bg-gray-800">
                CERRAR
              </Button>
            )}
          </div>
        </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
