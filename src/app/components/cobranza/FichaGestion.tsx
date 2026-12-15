import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '../ui/dialog';
import { Textarea } from '../ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Separator } from '../ui/separator';
import { ScrollArea } from '../ui/scroll-area';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '../ui/accordion';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import {
  Building2,
  Phone,
  Mail,
  MapPin,
  Briefcase,
  Calendar,
  FileText,
  History,
  DollarSign,
  CreditCard,
  User,
  Handshake,
  ArrowLeft,
  AlertCircle,
  Clock,
  AlertTriangle,
  UserCircle,
  Pencil,
  XCircle,
  ArrowRightFromLine,
  Tag,
  RotateCcw,
} from 'lucide-react';
import { esperarMensajes, toast } from '@/app/lib/mensajes';
import { roleLabels } from '../../data/modules';
import { useAuth } from '../../contexts/AuthContext';
import { ModalEdicionAcuerdo } from './ModalEdicionAcuerdo';
import { ModalNuevoAcuerdo } from './ModalNuevoAcuerdo';
import {
  ApiError,
  ESTADOS_VIGENTES,
  bloquearFicha,
  createGestion,
  getCatalogosFicha,
  getFicha,
  getGestionesPorCuenta,
  getTelefonosDeCuenta,
  getProgresoTarea,
  liberarBloqueoFicha,
  mensajeFinTarea,
  liberarBloqueoFichaAlSalir,
  reactivarAcuerdo,
  renovarBloqueoFicha,
  siguienteClienteTarea,
  type CatalogosFicha,
  type TareaProgreso,
  type Ficha,
  type FichaColumna,
  type Gestion,
  type MotivoAgenda,
  type TelefonoResumen,
  type TelefonoSinGestion,
  type TipificacionFicha,
} from '../../lib/db';
import {
  fechaLocal,
  formatearFecha as formatearFechaBase,
  formatearFechaHora,
  formatearMoneda as formatearMonedaBase,
  mensajeError,
} from '../../lib/formato';

// Tipos de datos
interface Cuenta {
  id: string;
  cuenta: string;
  producto: string;
  moneda: string;
  deudaTotal: number;
  diasMora: number;
  fechaCastigo: string;
  interesesGenerados: number;
  fechaUltimoPago: string;
  montoUltimoPago: number;
  datos: Record<string, unknown>;
}

interface Campana {
  id: string;
  cuenta: string;
  fechaInicio: string;
  fechaFin: string;
  porcentajeDescuento: number;
  montoCampana: number;
  detalle: string;
  datos: Record<string, unknown>;
}

interface AcuerdoVigente {
  id: string;
  producto: string;
  moneda: string;
  montoTotal: number;
  cuotas: number;
  cuotasPagadas: number;
  cuotasVencidas: number;
  proximaCuota: string;
  estado: string;
  tipo: 'pre-acuerdo' | 'acuerdo';
  tipificacion: string;
  fechaCreacion: string;
}

/** Datos de la cuenta que Clientes deja en sessionStorage al abrir la ficha. */
interface ClienteSesion {
  idcuenta?: string;
  id?: string;
  identificacion?: string;
  nombreCliente?: string;
}

type TipoFormulario = 'CD' | 'CI' | 'NC';

// Funciones auxiliares
const formatearMoneda = (valor: number, moneda?: string) => formatearMonedaBase(valor, moneda);

const formatearFecha = (fecha: string) => formatearFechaBase(fecha) || '-';

const getEstadoAcuerdoColor = (estado: string) => {
  switch (estado) {
    case 'Aprobado':
      return 'bg-green-100 text-green-800 border-green-300';
    case 'Aprobado por Excepcion':
      return 'bg-blue-100 text-blue-800 border-blue-300';
    case 'Aprobado Interno':
      return 'bg-purple-100 text-purple-800 border-purple-300';
    case 'Creado':
      return 'bg-amber-100 text-amber-800 border-amber-300';
    default:
      return 'bg-gray-100 text-gray-800 border-gray-300';
  }
};

/** Nombre del tipo de gestion como lo muestra la Ficha, a partir del codigo. */
const NOMBRE_TIPO: Record<string, string> = {
  CD: 'Contacto Directo',
  CI: 'Contacto Indirecto',
  NC: 'No Contacto',
  PP: 'Promesa de Pago',
  CV: 'Convenio de Pago',
  PA: 'Pre-Acuerdo',
  PG: 'Pago',
};

const ETIQUETA_REGISTRO: Record<string, string> = {
  pago: 'Pago de cuota',
  reprogramacion: 'Reprogramación',
  cambio_estado: 'Cambio de estado',
  acuerdo: 'Acuerdo',
};

/** Icono y color de cada grupo de Datos Personales (segun ficha_segmento). */
const ESTILO_GRUPO: Record<string, { icono: typeof Phone; caja: string; texto: string; abierto: string }> = {
  contacto: { icono: Phone, caja: 'bg-green-100', texto: 'text-green-600', abierto: 'data-[state=open]:bg-indigo-50' },
  ubicacion: { icono: MapPin, caja: 'bg-amber-100', texto: 'text-amber-600', abierto: 'data-[state=open]:bg-amber-50' },
  representante: { icono: User, caja: 'bg-violet-100', texto: 'text-violet-600', abierto: 'data-[state=open]:bg-violet-50' },
  laboral: { icono: Briefcase, caja: 'bg-cyan-100', texto: 'text-cyan-600', abierto: 'data-[state=open]:bg-cyan-50' },
};
const estiloGrupo = (grupo: string) =>
  ESTILO_GRUPO[grupo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()] ??
  { icono: FileText, caja: 'bg-slate-100', texto: 'text-slate-600', abierto: 'data-[state=open]:bg-slate-50' };

/** Valor de una columna configurada en la plantilla, listo para mostrar. */
function valorColumna(col: FichaColumna, datos: Record<string, unknown>, moneda?: string) {
  const v = datos?.[col.campo];
  if (v === null || v === undefined || v === '') return '-';
  const tipo = (col.tipodato ?? '').toLowerCase();
  if (/numeric|decimal|monto|money/.test(tipo) || /monto|deuda|saldo|interes|pago/i.test(col.campo)) {
    const n = Number(v);
    if (Number.isFinite(n)) return formatearMoneda(n, moneda);
  }
  if (/date|fecha/.test(tipo) || /^fecha/i.test(col.campo)) return formatearFecha(String(v));
  return String(v);
}

const SEGUNDOS_RENOVAR_BLOQUEO = 120;

export function FichaGestion() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [tabDerecho, setTabDerecho] = useState('gestiones');
  const [filtroOrigen, setFiltroOrigen] = useState<'todos' | 'Asignacion' | 'Search' | 'SBI'>('todos');
  const [tabInferiorIzquierdo, setTabInferiorIzquierdo] = useState('gestiones-destacadas');
  const [paginaGestiones, setPaginaGestiones] = useState(1);
  const registrosPorPagina = 10;

  // Estados para filtros de la tabla de gestiones
  const [filtroTipo, setFiltroTipo] = useState('');
  const [filtroTipificacion, setFiltroTipificacion] = useState('');
  const [filtroTelefono, setFiltroTelefono] = useState('');
  const [filtroFechaGestion, setFiltroFechaGestion] = useState('');
  const [filtroAgente, setFiltroAgente] = useState('');

  // Estados para filtros de la tabla de historial acuerdos
  const [filtroHaTipo, setFiltroHaTipo] = useState('');
  const [filtroHaTipificacion, setFiltroHaTipificacion] = useState('');
  const [filtroHaFecha, setFiltroHaFecha] = useState('');
  const [filtroHaAgente, setFiltroHaAgente] = useState('');
  const [filtroHaEstado, setFiltroHaEstado] = useState('');
  const [paginaHistorialAcuerdos, setPaginaHistorialAcuerdos] = useState(1);

  // Estados para el formulario de contacto directo (guardan ids)
  const [cdTelefono, setCdTelefono] = useState('');
  const [cdTipificacion, setCdTipificacion] = useState('');
  const [cdRazonNoPago, setCdRazonNoPago] = useState('');
  const [cdComentario, setCdComentario] = useState('');
  const [modalAgendamientoAbierto, setModalAgendamientoAbierto] = useState(false);

  // Estados para el formulario de contacto indirecto
  const [ciTelefono, setCiTelefono] = useState('');
  const [ciTipificacion, setCiTipificacion] = useState('');
  const [ciVinculoCliente, setCiVinculoCliente] = useState('');
  const [ciComentario, setCiComentario] = useState('');
  const [modalAgendamientoIndirectoAbierto, setModalAgendamientoIndirectoAbierto] = useState(false);

  // Estados para el formulario de no contacto
  const [ncTelefono, setNcTelefono] = useState('');
  const [ncTipificacion, setNcTipificacion] = useState('');
  const [ncComentario, setNcComentario] = useState('');

  // Estados para el formulario de agendamiento
  const [agFecha, setAgFecha] = useState('');
  const [agHora, setAgHora] = useState('');
  const [agMotivo, setAgMotivo] = useState<MotivoAgenda>('seguimiento');
  const [agObservacion, setAgObservacion] = useState('');
  // Agendamiento listo para enviarse junto con la gestion
  const [agendaPendiente, setAgendaPendiente] = useState<
    { fechaagenda: string; horaagenda: string; motivo: MotivoAgenda; observacion: string } | null
  >(null);

  // Datos del API
  const [idcuenta, setIdcuenta] = useState<string | null>(null);
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [catalogos, setCatalogos] = useState<CatalogosFicha | null>(null);
  const [gestiones, setGestiones] = useState<Gestion[]>([]);
  const [telefonos, setTelefonos] = useState<{ gestionados: TelefonoResumen[]; sinGestion: TelefonoSinGestion[] }>({
    gestionados: [],
    sinGestion: [],
  });
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [guardandoGestion, setGuardandoGestion] = useState(false);
  const [dialogoContinuar, setDialogoContinuar] = useState(false);
  const [acuerdoReactivar, setAcuerdoReactivar] = useState<{ id: string; cuenta: string; previo: string } | null>(null);
  const [comentarioReactivar, setComentarioReactivar] = useState('');
  const [modalSoloLectura, setModalSoloLectura] = useState(false);
  const fichaLiberada = useRef(false);
  // Agendamiento que origino la apertura (?idagenda=): se completa con la primera gestion.
  const idagendaOrigen = useRef<string | null>(new URLSearchParams(window.location.search).get('idagenda'));
  // Ficha abierta desde el modulo Tareas (?idtarea=): al guardar pasa al siguiente cliente.
  const idtarea = useRef<string | null>(new URLSearchParams(window.location.search).get('idtarea')).current;
  const [progresoTarea, setProgresoTarea] = useState<TareaProgreso | null>(null);
  const [pasandoSiguiente, setPasandoSiguiente] = useState(false);
  // La tarea ya no entrega clientes (tiempo terminado, anulada o sin pendientes).
  const [finTarea, setFinTarea] = useState<{ motivo: string; mensaje: string } | null>(null);

  useEffect(() => {
    if (!idtarea) return;
    getProgresoTarea(idtarea).then(setProgresoTarea).catch(() => setProgresoTarea(null));
  }, [idtarea]);

  // Resetear formularios al cambiar de pestaña
  useEffect(() => {
    limpiarFormularios();
  }, [tabInferiorIzquierdo]);

  function limpiarFormularios() {
    setCdTelefono('');
    setCdTipificacion('');
    setCdRazonNoPago('');
    setCdComentario('');
    setCiTelefono('');
    setCiTipificacion('');
    setCiVinculoCliente('');
    setCiComentario('');
    setNcTelefono('');
    setNcTipificacion('');
    setNcComentario('');
    setAgendaPendiente(null);
  }

  // ---------- Carga de la ficha ----------

  const cargarDatos = useCallback(async (id: string) => {
    const [f, c, g, t] = await Promise.all([
      getFicha(id),
      getCatalogosFicha(id),
      getGestionesPorCuenta(id, { limit: 200 }),
      getTelefonosDeCuenta(id),
    ]);
    setFicha(f);
    setCatalogos(c);
    setGestiones(g.datos);
    setTelefonos(t);
  }, []);

  const recargar = useCallback(async () => {
    if (!idcuenta) return;
    try {
      await cargarDatos(idcuenta);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo actualizar la ficha'));
    }
  }, [idcuenta, cargarDatos]);

  useEffect(() => {
    // La cuenta llega por ?idcuenta= o desde Clientes por sessionStorage.
    const porUrl = new URLSearchParams(window.location.search).get('idcuenta');
    let id = porUrl;
    if (!id) {
      try {
        const sesion: ClienteSesion | null = JSON.parse(sessionStorage.getItem('clienteGestion') || 'null');
        id = sesion?.idcuenta ?? sesion?.id ?? null;
      } catch {
        id = null;
      }
    }
    if (!id) {
      setCargando(false);
      return;
    }
    setIdcuenta(id);

    let cancelado = false;
    (async () => {
      try {
        // Re-tomar el bloqueo es idempotente para el mismo usuario y protege
        // la ficha si se abrio directamente por URL.
        await bloquearFicha(id!);
        await cargarDatos(id!);
      } catch (e) {
        if (!cancelado) {
          setErrorCarga(
            e instanceof ApiError && e.status === 409
              ? e.message
              : mensajeError(e, 'No se pudo cargar la ficha de gestión')
          );
        }
      } finally {
        if (!cancelado) setCargando(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [cargarDatos]);

  // Mantener vivo el bloqueo mientras la ficha este abierta.
  useEffect(() => {
    if (!idcuenta || errorCarga) return;
    const intervalo = setInterval(() => {
      renovarBloqueoFicha(idcuenta).catch((e) => {
        // 409: la ficha se libero desde Clientes (limite de fichas) o la tomo
        // otro agente tras caducar; seguir gestionando ya no es seguro.
        if (e instanceof ApiError && e.status === 409) {
          fichaLiberada.current = true;
          setErrorCarga('Esta ficha fue liberada y ya no está bloqueada para usted. Vuelva a abrirla desde Clientes.');
        }
      });
    }, SEGUNDOS_RENOVAR_BLOQUEO * 1000);
    return () => clearInterval(intervalo);
  }, [idcuenta, errorCarga]);

  const limpiarSesionFicha = () => {
    sessionStorage.removeItem('fichaGestionAbierta');
    sessionStorage.removeItem('clienteGestion');
    sessionStorage.removeItem('clienteGestionId');
    localStorage.removeItem('fichaHeartbeat');
  };

  useEffect(() => {
    // Escuchar señal de cierre desde otra pestaña
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'cerrarFichaAnterior') {
        if (idcuenta && !fichaLiberada.current) {
          fichaLiberada.current = true;
          liberarBloqueoFichaAlSalir(idcuenta);
        }
        limpiarSesionFicha();
        window.close();
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // Heartbeat: indica a Clientes que la ficha sigue abierta
    const heartbeatInterval = setInterval(() => {
      localStorage.setItem('fichaHeartbeat', Date.now().toString());
    }, 1000);

    // Liberar la ficha cuando se cierra la pestaña/ventana
    const handleBeforeUnload = () => {
      if (idcuenta && !fichaLiberada.current) {
        fichaLiberada.current = true;
        liberarBloqueoFichaAlSalir(idcuenta);
      }
      limpiarSesionFicha();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      clearInterval(heartbeatInterval);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      localStorage.removeItem('fichaHeartbeat');
    };
  }, [idcuenta]);

  // ---------- Catalogos de tipificacion ----------

  const tipificacionesDe = (codigo: string): TipificacionFicha[] => catalogos?.porTipo?.[codigo] ?? [];
  const nombreTip = (t: TipificacionFicha) => t.resultado || t.accion || t.tipo;

  const tipificacionesContactoDirecto = tipificacionesDe('CD').map((t) => ({
    id: t.idtipificacion,
    nombre: nombreTip(t),
    muestraRazones: t.razones.length > 0,
    razones: t.razones,
  }));

  const tipificacionesContactoIndirecto = tipificacionesDe('CI').map((t) => ({
    id: t.idtipificacion,
    nombre: nombreTip(t),
    muestraVinculos: t.mostrarvinculo || t.vinculos.length > 0,
    vinculos: t.vinculos,
  }));

  const tipificacionesNoContacto = tipificacionesDe('NC').map((t) => ({ id: t.idtipificacion, nombre: nombreTip(t) }));

  const tipCdSel = tipificacionesContactoDirecto.find((t) => t.id === cdTipificacion);
  const razonesNoPago = tipCdSel?.razones ?? [];
  const tipCiSel = tipificacionesContactoIndirecto.find((t) => t.id === ciTipificacion);
  const vinculosCliente = tipCiSel?.vinculos ?? [];

  // ---------- Gestiones ----------

  const gestionesVista = useMemo(
    () =>
      gestiones.map((g) => ({
        id: g.idgestion,
        tipo:
          g.tipo_registro && g.tipo_registro !== 'gestion'
            ? ETIQUETA_REGISTRO[g.tipo_registro] ?? g.tipo_contacto
            : NOMBRE_TIPO[g.codtipotipificacion] ?? g.tipo_contacto,
        tipificacion: g.tipificacion ?? '',
        telefono: g.telefono ?? '',
        observacion: g.observacion ?? '',
        fechaGestion: formatearFechaHora(g.fechagestion),
        agente: g.agente,
        destacado: g.destacado && g.tipo_registro === 'gestion',
      })),
    [gestiones]
  );

  const gestionesDestacadas = gestionesVista.filter((g) => g.destacado);

  // ---------- Telefonos ----------

  const telefonosCliente = telefonos.gestionados.map((t) => ({
    id: t.telefono,
    telefono: t.telefono,
    tipoOrigen: (t.origen_contacto ?? 'Asignacion') as 'Asignacion' | 'Search' | 'SBI',
    cd: t.cd,
    ci: t.ci,
    noc: t.noc,
    inv: t.inv,
    mejorGestion: { tipo: t.codtipo_mejor ?? '-', fecha: formatearFecha(t.fecha_mejor_gestion ?? '') },
    ultimaGestion: { tipo: t.codtipo_ultima ?? '-', fecha: formatearFecha(t.fecha_ultima_gestion ?? '') },
  }));

  const telefonosSinGestion = telefonos.sinGestion.map((t) => ({
    id: t.telefono,
    telefono: t.telefono,
    tipoOrigen: t.origen as 'Asignacion' | 'Search' | 'SBI',
    fechaCarga: t.fecha_carga,
  }));

  // ---------- Informacion adicional ----------

  const historialPagos = (ficha?.pagos ?? []).map((p) => ({
    id: p.idpago,
    cuenta: p.cuenta ?? '',
    fecha: formatearFecha(p.fechapago ?? ''),
    monto: Number(p.montopago ?? 0),
    moneda: p.moneda ?? undefined,
  }));

  const cancelaciones = (ficha?.cancelaciones ?? []).map((c) => {
    // Acuerdo que cerro la cuenta, si lo hay.
    const cierre = (ficha?.historialAcuerdos ?? []).find(
      (a) => a.idcuenta === c.idcuenta && ['Cumplido', 'Cancelado'].includes(a.estadoacuerdo)
    );
    return {
      id: c.idcuenta,
      cuenta: c.cuenta,
      tipoAcuerdo: cierre?.tipo_tipificacion ?? '-',
      tipificacion: cierre?.tipificacion ?? '-',
      estado: cierre?.estadoacuerdo ?? c.motivo,
    };
  });

  const retiros = (ficha?.retiros ?? []).map((r) => ({
    id: r.idretiro,
    tipoRetiro: r.tipo_retiro,
    valor: r.valor,
    fecha: formatearFechaHora(r.fechacreacion),
    motivo: r.motivo ?? '',
  }));

  const historialAcuerdos = (ficha?.historialAcuerdos ?? []).map((a) => ({
    id: a.idacuerdo,
    cuenta: a.cuenta,
    tipo: a.tipo_tipificacion,
    tipificacion: a.tipificacion ?? '',
    telefono: a.telefono ?? '',
    montoAcuerdo: Number(a.montonegociado),
    cantidadCuotas: a.cantidadcuotas,
    fechaCreacion: formatearFechaHora(a.fechacreacion),
    agente: a.agente,
    estado: a.estadoacuerdo as string,
    vigente: ESTADOS_VIGENTES.includes(a.estadoacuerdo),
    previo: a.estado_vigente_previo,
  }));

  const estadosHistorial = Array.from(new Set(historialAcuerdos.map((a) => a.estado)));
  const puedeReactivar = currentUser?.rol === 'admin' || currentUser?.rol === 'supervisor';

  // Función para obtener el color del tipo de gestión
  const getTipoGestionColor = (tipo: string) => {
    switch (tipo) {
      case 'Contacto Directo':
        return 'bg-green-100 text-green-800 border-green-300';
      case 'Contacto Indirecto':
        return 'bg-yellow-100 text-yellow-800 border-yellow-300';
      case 'No Contacto':
        return 'bg-red-100 text-red-800 border-red-300';
      case 'Promesa de Pago':
        return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'Convenio de Pago':
        return 'bg-purple-100 text-purple-800 border-purple-300';
      case 'Pago de cuota':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      default:
        return 'bg-gray-100 text-gray-800 border-gray-300';
    }
  };

  // Función para obtener el color del estado de acuerdo
  const getEstadoHistorialColor = (estado: string) => {
    switch (estado) {
      case 'Cumplido':
      case 'Cancelado':
        return 'bg-green-100 text-green-800 border-green-300';
      case 'Incumplido':
      case 'No Aprobado':
        return 'bg-red-100 text-red-800 border-red-300';
      default:
        return getEstadoAcuerdoColor(estado);
    }
  };

  // Filtrar gestiones
  const filtrarGestion = (gestion: (typeof gestionesVista)[number]) => {
    if (filtroTipo && gestion.tipo !== filtroTipo) return false;
    if (filtroTipificacion && !gestion.tipificacion.toLowerCase().includes(filtroTipificacion.toLowerCase())) return false;
    if (filtroTelefono && !gestion.telefono.includes(filtroTelefono)) return false;
    if (filtroFechaGestion && !gestion.fechaGestion.includes(filtroFechaGestion)) return false;
    if (filtroAgente && !gestion.agente.toLowerCase().includes(filtroAgente.toLowerCase())) return false;
    return true;
  };
  const gestionesFiltradas = gestionesDestacadas.filter(filtrarGestion);

  // Filtrar historial de acuerdos
  const historialAcuerdosFiltrados = historialAcuerdos.filter((acuerdo) => {
    if (filtroHaTipo && acuerdo.tipo !== filtroHaTipo) return false;
    if (filtroHaTipificacion && !acuerdo.tipificacion.toLowerCase().includes(filtroHaTipificacion.toLowerCase())) return false;
    if (filtroHaFecha && !acuerdo.fechaCreacion.includes(filtroHaFecha)) return false;
    if (filtroHaAgente && !acuerdo.agente.toLowerCase().includes(filtroHaAgente.toLowerCase())) return false;
    if (filtroHaEstado && acuerdo.estado !== filtroHaEstado) return false;
    return true;
  });

  // Paginación gestiones
  const totalPaginas = Math.ceil(gestionesFiltradas.length / registrosPorPagina);
  const gestionesPaginadas = gestionesFiltradas.slice(
    (paginaGestiones - 1) * registrosPorPagina,
    paginaGestiones * registrosPorPagina
  );

  // Paginación historial acuerdos
  const totalPaginasHa = Math.ceil(historialAcuerdosFiltrados.length / registrosPorPagina);
  const historialAcuerdosPaginados = historialAcuerdosFiltrados.slice(
    (paginaHistorialAcuerdos - 1) * registrosPorPagina,
    paginaHistorialAcuerdos * registrosPorPagina
  );

  // Reiniciar página cuando cambian los filtros
  useEffect(() => {
    setPaginaGestiones(1);
  }, [filtroTipo, filtroTipificacion, filtroTelefono, filtroFechaGestion, filtroAgente]);

  useEffect(() => {
    setPaginaHistorialAcuerdos(1);
  }, [filtroHaTipo, filtroHaTipificacion, filtroHaFecha, filtroHaAgente, filtroHaEstado]);
  const [accordionIzquierdo, setAccordionIzquierdo] = useState('Contacto');
  const [segundos, setSegundos] = useState(0);
  const [modalEdicionAcuerdoOpen, setModalEdicionAcuerdoOpen] = useState(false);
  const [acuerdoSeleccionado, setAcuerdoSeleccionado] = useState<string | null>(null);
  const [modalNuevoAcuerdoOpen, setModalNuevoAcuerdoOpen] = useState(false);
  const [cuentaSeleccionada, setCuentaSeleccionada] = useState<Cuenta | null>(null);

  // Función para abrir el modal de nuevo acuerdo
  const handleNuevoAcuerdo = (cuenta: Cuenta) => {
    const vigente = ficha?.acuerdosVigentes.find((a) => a.cuenta === cuenta.cuenta);
    if (vigente) {
      toast.error(`La cuenta ${cuenta.cuenta} ya tiene un acuerdo vigente (${vigente.estadoacuerdo}); no se puede crear otro`);
      return;
    }
    if (tipificacionesDe('PP').length + tipificacionesDe('CV').length === 0) {
      toast.error('El producto no tiene tipificaciones de Promesa o Convenio de Pago habilitadas');
      return;
    }
    setCuentaSeleccionada(cuenta);
    setModalNuevoAcuerdoOpen(true);
  };

  // Función para abrir el modal de edición de acuerdo
  const handleEditarAcuerdo = (acuerdo: AcuerdoVigente) => {
    setAcuerdoSeleccionado(acuerdo.id);
    setModalSoloLectura(false);
    setModalEdicionAcuerdoOpen(true);
  };

  const handleVerAcuerdo = (idacuerdo: string) => {
    setAcuerdoSeleccionado(idacuerdo);
    setModalSoloLectura(true);
    setModalEdicionAcuerdoOpen(true);
  };

  // ---------- Cronómetro de gestión (configurado por producto) ----------

  const tiempoGestion = ficha?.config.tiempo_gestion_seg ?? 180;
  const alertaGestion = ficha?.config.alerta_seg ?? 60;

  useEffect(() => {
    if (!ficha) return;
    const intervalo = setInterval(() => {
      setSegundos((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(intervalo);
  }, [ficha !== null]);

  const restante = tiempoGestion - segundos;
  const tiempoExcedido = restante < 0;

  // Formatear tiempo
  const formatearTiempo = (totalSegundos: number) => {
    const minutos = Math.floor(totalSegundos / 60);
    const segundosRestantes = totalSegundos % 60;
    return `${minutos.toString().padStart(2, '0')}:${segundosRestantes.toString().padStart(2, '0')}`;
  };

  // Verde mientras sobra tiempo, amarillo en el aviso final y rojo (contando
  // hacia arriba) cuando se excede el tiempo del producto.
  const getSemaforoColor = () => {
    if (restante > alertaGestion) {
      return {
        bg: 'bg-green-50',
        border: 'border-green-300',
        text: 'text-green-700',
        icon: 'text-green-500',
        label: 'Tiempo óptimo',
      };
    } else if (restante >= 0) {
      return {
        bg: 'bg-yellow-50',
        border: 'border-yellow-300',
        text: 'text-yellow-700',
        icon: 'text-yellow-500',
        label: 'Tiempo por agotarse',
      };
    } else {
      return {
        bg: 'bg-red-50',
        border: 'border-red-300',
        text: 'text-red-700',
        icon: 'text-red-500',
        label: 'Tiempo excedido',
      };
    }
  };

  const semaforo = getSemaforoColor();
  const tiempoMostrado = tiempoExcedido ? `+${formatearTiempo(-restante)}` : formatearTiempo(restante);

  const asesor = currentUser
    ? { nombre: currentUser.nombre, rol: currentUser.rol, dni: currentUser.id.slice(0, 8) }
    : null;

  // ---------- Datos del cliente ----------

  const persona = ficha?.persona;
  const datosCliente = {
    tipoDocumento: persona?.tipodocumento || ficha?.cuenta.tipodocumento || '-',
    identificacion: persona?.identificacion || ficha?.cuenta.identificacion || '',
    nombre: persona?.nombrecompleto || ficha?.cuenta.nombrecompleto || '',
  };

  // Datos personales agrupados segun la plantilla (homologacion). Sin
  // plantilla configurada se muestran los datos basicos del cargue.
  const gruposDatosPersonales = useMemo(() => {
    const grupos = new Map<string, { etiqueta: string; valor: string }[]>();
    const agregar = (grupo: string, etiqueta: string, valor: unknown) => {
      if (valor === null || valor === undefined || valor === '') return;
      if (!grupos.has(grupo)) grupos.set(grupo, []);
      grupos.get(grupo)!.push({ etiqueta, valor: String(valor) });
    };
    if (ficha && ficha.datosPersonales.length > 0) {
      for (const d of ficha.datosPersonales) agregar(d.grupo, d.etiqueta, d.valor);
    } else if (persona) {
      agregar('Contacto', 'Correo', persona.correo);
      agregar('Contacto', 'Fecha Nacimiento', persona.fechanacimiento ? formatearFecha(persona.fechanacimiento) : null);
      agregar('Contacto', 'Estado Civil', persona.estadocivil);
      agregar('Ubicacion', 'Direccion', persona.direccion);
      agregar('Ubicacion', 'Distrito', persona.distrito);
      agregar('Ubicacion', 'Provincia', persona.provincia);
      agregar('Ubicacion', 'Departamento', persona.departamento);
      agregar('Laboral', 'Profesion', persona.profesion);
    }
    if (!grupos.has('Contacto')) grupos.set('Contacto', []);
    // Contacto siempre primero: lleva documento, identificacion y nombre.
    return Array.from(grupos.entries()).sort(([a], [b]) => (a === 'Contacto' ? -1 : b === 'Contacto' ? 1 : 0));
  }, [ficha, persona]);

  // Cuentas del deudor en el producto
  const cuentasCliente: Cuenta[] = (ficha?.cuentasDelDeudor ?? []).map((c) => ({
    id: c.idcuenta,
    cuenta: c.cuenta,
    producto: c.subproducto || c.producto || '',
    moneda: c.moneda || 'PEN',
    deudaTotal: Number(c.deudatotal ?? 0),
    diasMora: c.diasmora ?? 0,
    fechaCastigo: c.fechacastigo ?? '',
    interesesGenerados: Number(c.interes ?? 0),
    fechaUltimoPago: c.fecha_ultimo_pago ?? '',
    montoUltimoPago: Number(c.monto_ultimo_pago ?? 0),
    datos: c.datos ?? {},
  }));
  const columnasCuenta = ficha?.columnasCuenta ?? [];

  // Campañas de cargues activos, relacionadas por cuenta
  const campanasCliente: Campana[] = (ficha?.campanas ?? []).map((c) => ({
    id: c.idcampana,
    cuenta: c.cuenta ?? '',
    fechaInicio: c.fecha_inicio ?? '',
    fechaFin: c.fecha_fin ?? '',
    porcentajeDescuento: Number(c.porcentaje ?? 0),
    montoCampana: Number(c.montocampana ?? 0),
    detalle: c.detalle ?? '',
    datos: c.datos ?? {},
  }));
  const columnasCampana = ficha?.columnasCampana ?? [];

  // Acuerdos vigentes (incluye pre-acuerdos pendientes de aprobacion)
  const acuerdosVigentes: AcuerdoVigente[] = (ficha?.acuerdosVigentes ?? []).map((a) => ({
    id: a.idacuerdo,
    producto: a.cuenta,
    moneda: a.moneda || 'PEN',
    montoTotal: Number(a.montonegociado),
    cuotas: a.cuotas_total || a.cantidadcuotas,
    cuotasPagadas: a.cuotas_pagadas,
    cuotasVencidas: a.cuotas_vencidas,
    proximaCuota: a.proxima_cuota ?? '',
    estado: a.estadoacuerdo,
    tipo: a.tipo,
    tipificacion: a.tipificacion ?? a.tipo_tipificacion,
    fechaCreacion: formatearFechaHora(a.fechacreacion),
  }));

  // Campaña de la cuenta elegida para el Nuevo Acuerdo
  const campanaSeleccionada = campanasCliente.find((c) => c.cuenta === cuentaSeleccionada?.cuenta);

  // ---------- Registro de gestiones ----------

  const soloDigitos = (v: string) => v.replace(/\D/g, '').slice(0, 9);

  /**
   * Tarea: libera esta ficha y abre la del siguiente cliente pendiente. Si la
   * tarea termino (sin pendientes o fuera de su ventana) avisa y cierra la ficha.
   */
  const pasarAlSiguienteCliente = async () => {
    if (!idtarea || !idcuenta) return;
    setPasandoSiguiente(true);
    try {
      const r = await siguienteClienteTarea(idtarea, idcuenta);
      // El servidor ya libero el bloqueo de esta cuenta.
      fichaLiberada.current = true;
      // Primero el usuario acepta el aviso de gestion (o acuerdo) registrado.
      await esperarMensajes();
      if (r.fin) {
        setPasandoSiguiente(false);
        setFinTarea({ motivo: r.motivo, mensaje: mensajeFinTarea(r) });
        return;
      }
      window.location.replace(`/cobranza/ficha?idcuenta=${r.idcuenta}&idtarea=${idtarea}`);
    } catch (e) {
      setPasandoSiguiente(false);
      toast.error(mensajeError(e, 'No se pudo pasar al siguiente cliente de la tarea'));
    }
  };

  const guardarGestion = async (tipo: TipoFormulario) => {
    const datos = {
      CD: { telefono: cdTelefono, idtipificacion: cdTipificacion, comentario: cdComentario },
      CI: { telefono: ciTelefono, idtipificacion: ciTipificacion, comentario: ciComentario },
      NC: { telefono: ncTelefono, idtipificacion: ncTipificacion, comentario: ncComentario },
    }[tipo];

    if (!/^\d{9}$/.test(datos.telefono)) {
      toast.error('El teléfono debe tener exactamente 9 dígitos numéricos');
      return;
    }
    if (!datos.idtipificacion) {
      toast.error('Seleccione una tipificación');
      return;
    }
    if (tipo === 'CD' && tipCdSel?.muestraRazones && !cdRazonNoPago) {
      toast.error('Seleccione la razón de no pago');
      return;
    }
    if (tipo === 'CI' && tipCiSel?.muestraVinculos && !ciVinculoCliente) {
      toast.error('Seleccione el vínculo del relacionado con el cliente');
      return;
    }
    if (!datos.comentario.trim()) {
      toast.error('Ingrese un comentario');
      return;
    }
    if (!idcuenta) return;

    setGuardandoGestion(true);
    try {
      const origen = telefonos.gestionados.find((t) => t.telefono === datos.telefono)?.origen_contacto;
      await createGestion({
        idcuenta,
        idtipificacion: datos.idtipificacion,
        telefono: datos.telefono,
        observacion: datos.comentario.trim(),
        origen_contacto: (origen as 'Asignacion' | 'Search' | 'SBI' | null) ?? 'Asignacion',
        idrazonnopago: tipo === 'CD' ? cdRazonNoPago || null : null,
        idvinculo: tipo === 'CI' ? ciVinculoCliente || null : null,
        agenda: tipo !== 'NC' ? agendaPendiente : null,
        // La ficha abierta desde Agendamiento cierra ese agendamiento.
        idagenda: idagendaOrigen.current ?? undefined,
      });
      idagendaOrigen.current = null;
      toast.success(
        agendaPendiente && tipo !== 'NC'
          ? 'Gestión y agendamiento registrados correctamente'
          : 'Gestión registrada correctamente'
      );
      limpiarFormularios();
      if (idtarea) {
        await pasarAlSiguienteCliente();
        return;
      }
      await recargar();
      setDialogoContinuar(true);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo registrar la gestión'));
    } finally {
      setGuardandoGestion(false);
    }
  };

  const limpiarAgendamiento = () => {
    setAgFecha('');
    setAgHora('');
    setAgMotivo('seguimiento');
    setAgObservacion('');
  };

  /** Deja listo el agendamiento; se registra junto con la gestión. */
  const prepararAgendamiento = (cerrar: () => void) => {
    if (!agFecha || !agHora) {
      toast.error('Complete fecha y hora');
      return;
    }
    const ahora = new Date();
    if (new Date(`${agFecha}T${agHora}`) <= ahora) {
      toast.error('El agendamiento debe ser en una fecha y hora futura');
      return;
    }
    setAgendaPendiente({ fechaagenda: agFecha, horaagenda: agHora, motivo: agMotivo, observacion: agObservacion.trim() });
    toast.success(`Agendamiento para el ${formatearFecha(agFecha)} ${agHora}: se registrará al guardar la gestión`);
    cerrar();
    limpiarAgendamiento();
  };

  const confirmarReactivacion = async () => {
    if (!acuerdoReactivar) return;
    if (!comentarioReactivar.trim()) {
      toast.error('El comentario es obligatorio para reactivar el acuerdo');
      return;
    }
    try {
      const reactivado = await reactivarAcuerdo(acuerdoReactivar.id, comentarioReactivar.trim());
      toast.success(`Acuerdo reactivado en estado ${reactivado.estadoacuerdo}`);
      setAcuerdoReactivar(null);
      setComentarioReactivar('');
      await recargar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo reactivar el acuerdo'));
    }
  };

  const handleCerrarFicha = async () => {
    if (idcuenta && !fichaLiberada.current) {
      fichaLiberada.current = true;
      await liberarBloqueoFicha(idcuenta).catch(() => undefined);
    }
    limpiarSesionFicha();
    // Intentar cerrar la pestaña; si el navegador no lo permite, volver a Clientes
    // (o a Tareas si la ficha se abrio desde una tarea).
    window.close();
    setTimeout(() => navigate(idtarea ? '/tareas' : '/clientes'), 150);
  };

  if (cargando) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center">
        <div className="flex items-center gap-2 text-slate-600 text-sm">
          <Clock className="w-4 h-4 animate-spin" />
          Cargando ficha de gestión...
        </div>
      </div>
    );
  }

  // Si no hay cliente, o la ficha no se pudo abrir, mostrar mensaje
  if (!idcuenta || errorCarga || !ficha) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex items-center justify-center">
        <Card className="max-w-md mx-4 shadow-lg">
          <CardContent className="pt-6 text-center">
            <AlertCircle className="w-16 h-16 text-amber-500 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-slate-800 mb-2">
              {errorCarga ? 'No se pudo abrir la ficha' : 'No hay cliente seleccionado'}
            </h2>
            <p className="text-slate-600 mb-4">
              {errorCarga ?? 'Debe seleccionar un cliente desde el módulo de Clientes para ver su ficha de gestión.'}
            </p>
            <Button onClick={() => { limpiarSesionFicha(); navigate('/clientes'); }}>
              Ir a Clientes
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-slate-100 flex flex-col">
      {/* Ficha abierta desde una tarea: avance y aviso de que al guardar pasa al siguiente */}
      {idtarea && (
        <div className="bg-indigo-700 text-white text-xs">
          <div className="max-w-[1920px] mx-auto px-3 py-1 flex flex-wrap items-center gap-x-4 gap-y-0.5">
            <span className="font-semibold">Tarea: {progresoTarea?.nombre ?? '…'}</span>
            {progresoTarea && (<>
              <span>Gestionados {progresoTarea.gestionadas} de {progresoTarea.total}</span>
              <span>Pendientes {progresoTarea.pendientes}</span>
              {progresoTarea.en_gestion > 0 && <span>En gestión por otros usuarios {progresoTarea.en_gestion}</span>}
              <span>Termina {formatearFechaHora(progresoTarea.fechafin)}</span>
            </>)}
            <span className="ml-auto text-indigo-100">
              {pasandoSiguiente ? 'Abriendo el siguiente cliente…' : 'Al guardar la gestión se abre el siguiente cliente de la tarea'}
            </span>
          </div>
        </div>
      )}
      {/* Cabecera Superior */}
      <div className="bg-white shadow-md border-b border-slate-200">
        <div className="max-w-[1920px] mx-auto px-2 py-1.5">
          <div className="flex items-center justify-between">
            {/* Logo y botón cerrar */}
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCerrarFicha}
                className="h-8 w-8 p-0 hover:bg-red-50 hover:text-red-600"
                title="Cerrar ficha"
              >
                <ArrowLeft className="w-4 h-4" />
              </Button>
              <div className="flex items-center justify-center w-9 h-9 bg-gradient-to-br from-indigo-600 to-indigo-700 rounded-lg shadow-md">
                <Building2 className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-base font-bold text-indigo-700 tracking-tight">TELCORB</h1>
                <p className="text-[10px] text-slate-500">Sistema de Gestion de Cobranza</p>
              </div>
            </div>

            {/* Cronómetro de gestión */}
            <div className={`flex items-center gap-2 px-3 py-1 rounded-lg border ${semaforo.bg} ${semaforo.border} ${semaforo.text} transition-all duration-300`}>
              <div className={`flex items-center gap-1.5 ${tiempoExcedido ? 'animate-pulse' : ''}`}>
                {tiempoExcedido ? (
                  <AlertTriangle className={`w-4 h-4 ${semaforo.icon}`} />
                ) : (
                  <Clock className={`w-4 h-4 ${semaforo.icon}`} />
                )}
                <div className="flex flex-col">
                  <span className="text-[10px] font-medium opacity-75">Tiempo de gestión</span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold font-mono">{tiempoMostrado}</span>
                    <span className="text-[10px] font-medium">{semaforo.label}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Datos del asesor */}
            <div className="flex items-center gap-3">
              <div className="text-right">
                <div className="flex items-center gap-1.5 justify-end mb-0.5">
                  <Badge className="bg-indigo-100 text-indigo-700 hover:bg-indigo-100 text-[10px]">
                    {asesor ? roleLabels[asesor.rol as keyof typeof roleLabels] : 'Sin rol'}
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5 justify-end">
                  <span className="text-[10px] text-slate-500">DNI:</span>
                  <span className="text-[10px] font-mono font-semibold text-slate-700">{asesor?.dni || '-'}</span>
                </div>
                <p className="text-xs font-semibold text-slate-800">{asesor?.nombre || 'Usuario no identificado'}</p>
              </div>
              <div className="h-9 w-9 rounded-full bg-gradient-to-br from-indigo-500 to-indigo-600 flex items-center justify-center shadow-md">
                <UserCircle className="w-5 h-5 text-white" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Contenido Principal */}
      <div className="w-full px-2 py-2 flex-1">
        <div className="flex gap-2 h-[calc(100vh-120px)]">
          {/* Panel Izquierdo - Datos Personales */}
          <div className="flex-none w-[250px] overflow-y-auto flex-shrink-0">
            <Card className="shadow-md border-2 border-sky-400 w-full h-full">
              <CardHeader className="bg-gradient-to-r from-indigo-50 to-slate-50 !pb-0.5 pt-1.5 px-2 border-b border-slate-200">
                <CardTitle className="text-base font-semibold text-indigo-700 flex items-center gap-1.5">
                  <User className="w-4 h-4" />
                  Datos Personales
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Accordion
                  type="single"
                  value={accordionIzquierdo}
                  onValueChange={setAccordionIzquierdo}
                  collapsible
                  className="w-full"
                >
                  {gruposDatosPersonales.map(([grupo, campos], gi) => {
                    const estilo = estiloGrupo(grupo);
                    const Icono = estilo.icono;
                    return (
                      <AccordionItem
                        key={grupo}
                        value={grupo}
                        className={gi === gruposDatosPersonales.length - 1 ? 'border-b-0' : 'border-b border-slate-200'}
                      >
                        <AccordionTrigger className={`px-2 py-1.5 hover:no-underline hover:bg-slate-50 ${estilo.abierto}`}>
                          <div className="flex items-center gap-1.5">
                            <div className={`w-5 h-5 rounded ${estilo.caja} flex items-center justify-center`}>
                              <Icono className={`w-3 h-3 ${estilo.texto}`} />
                            </div>
                            <span className="text-sm font-semibold text-slate-700">{grupo}</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent className="px-2 pb-2">
                          <div className="space-y-2">
                            {grupo === 'Contacto' && (
                              <>
                              <div className="flex items-start gap-2">
                                <div className="flex-shrink-0 w-6 h-6 rounded-lg bg-indigo-50 flex items-center justify-center">
                                  <CreditCard className="w-3 h-3 text-indigo-600" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[10px] text-slate-500 uppercase tracking-wide">Tipo Documento</p>
                                  <p className="text-xs font-medium text-slate-800 truncate">{datosCliente.tipoDocumento}</p>
                                </div>
                              </div>
                              <div className="flex items-start gap-2">
                                <div className="flex-shrink-0 w-6 h-6 rounded-lg bg-indigo-50 flex items-center justify-center">
                                  <CreditCard className="w-3 h-3 text-indigo-600" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[10px] text-slate-500 uppercase tracking-wide">Identificacion</p>
                                  <p className="text-xs font-medium text-slate-800 truncate">{datosCliente.identificacion}</p>
                                </div>
                              </div>
                              <div className="flex items-start gap-2">
                                <div className="flex-shrink-0 w-6 h-6 rounded-lg bg-blue-50 flex items-center justify-center">
                                  <User className="w-3 h-3 text-blue-600" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[10px] text-slate-500 uppercase tracking-wide">Nombre</p>
                                  <p className="text-xs font-medium text-slate-800 truncate">{datosCliente.nombre}</p>
                                </div>
                              </div>
                              </>
                            )}
                            {campos.map((campo) => (
                              <div key={campo.etiqueta} className="flex items-start gap-2">
                                <div className="flex-shrink-0 w-6 h-6 rounded-lg bg-slate-50 flex items-center justify-center">
                                  {/^correo|e-?mail/i.test(campo.etiqueta) ? (
                                    <Mail className="w-3 h-3 text-cyan-600" />
                                  ) : /fecha/i.test(campo.etiqueta) ? (
                                    <Calendar className="w-3 h-3 text-purple-600" />
                                  ) : (
                                    <Icono className={`w-3 h-3 ${estilo.texto}`} />
                                  )}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[10px] text-slate-500 uppercase tracking-wide">{campo.etiqueta}</p>
                                  <p className="text-xs font-medium text-slate-800 break-words">{campo.valor}</p>
                                </div>
                              </div>
                            ))}
                            {campos.length === 0 && grupo !== 'Contacto' && (
                              <p className="text-[10px] text-slate-400 italic">Sin datos registrados</p>
                            )}
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    );
                  })}
                </Accordion>
              </CardContent>
            </Card>
          </div>

          {/* Panel Central - Cuentas y Acuerdos */}
          <div className="flex-1 min-w-0 space-y-2 overflow-y-auto">
            {/* Tabla de Cuentas */}
            <Card className="shadow-md border-2 border-sky-400">
              <CardHeader className="bg-gradient-to-r from-indigo-50 to-slate-50 !pb-0.5 pt-2 px-3 border-b border-slate-200">
                <CardTitle className="text-base font-semibold text-indigo-700 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4" />
                  Cuentas del Cliente
                </CardTitle>
              </CardHeader>
              <CardContent className="px-2 py-0">
                <div className="overflow-x-auto border border-slate-300 rounded">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-200">
                        {columnasCuenta.length > 0 ? (
                          columnasCuenta.map((col) => (
                            <TableHead key={col.campo} className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">{col.etiqueta}</TableHead>
                          ))
                        ) : (
                          <>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Cuenta</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Producto</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Moneda</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Deuda Total</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Dias Mora</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">F. Castigo</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Intereses</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">F. Ult. Pago</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">M. Ult. Pago</TableHead>
                          </>
                        )}
                        <TableHead className="font-semibold text-slate-700 text-sm border border-slate-300 text-center w-12">Accion</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {cuentasCliente.map((cuenta, index) => (
                        <TableRow key={cuenta.id} className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}>
                          {columnasCuenta.length > 0 ? (
                            columnasCuenta.map((col) => (
                              <TableCell key={col.campo} className="text-xs border border-slate-300 text-right">
                                {valorColumna(col, { cuenta: cuenta.cuenta, ...cuenta.datos }, cuenta.moneda)}
                              </TableCell>
                            ))
                          ) : (
                            <>
                              <TableCell className="text-xs font-mono border border-slate-300 text-right">{cuenta.cuenta}</TableCell>
                              <TableCell className="text-xs font-medium border border-slate-300 text-right">{cuenta.producto}</TableCell>
                              <TableCell className="text-xs border border-slate-300 text-right">{cuenta.moneda}</TableCell>
                              <TableCell className="text-xs text-right font-semibold text-slate-800 border border-slate-300">
                                {formatearMoneda(cuenta.deudaTotal, cuenta.moneda)}
                              </TableCell>
                              <TableCell className="text-xs text-right border border-slate-300">
                                <span className="text-red-600 font-semibold">{cuenta.diasMora}</span>
                              </TableCell>
                              <TableCell className="text-xs border border-slate-300 text-right">{formatearFecha(cuenta.fechaCastigo)}</TableCell>
                              <TableCell className="text-xs text-right font-semibold text-orange-600 border border-slate-300">
                                {formatearMoneda(cuenta.interesesGenerados, cuenta.moneda)}
                              </TableCell>
                              <TableCell className="text-xs border border-slate-300 text-right">{formatearFecha(cuenta.fechaUltimoPago)}</TableCell>
                              <TableCell className="text-xs text-right font-semibold text-green-600 border border-slate-300">
                                {formatearMoneda(cuenta.montoUltimoPago, cuenta.moneda)}
                              </TableCell>
                            </>
                          )}
                          <TableCell className="border border-slate-300 text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 hover:bg-indigo-50 hover:text-indigo-600"
                              title="Crear acuerdo de pago"
                              onClick={() => handleNuevoAcuerdo(cuenta)}
                            >
                              <Handshake className="w-4 h-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            {/* Tabla de Campañas */}
            <Card className="shadow-md border-2 border-sky-400">
              <CardHeader className="bg-gradient-to-r from-amber-50 to-slate-50 !pb-0.5 pt-2 px-3 border-b border-slate-200">
                <CardTitle className="text-base font-semibold text-amber-700 flex items-center gap-1.5">
                  <Tag className="w-4 h-4" />
                  Campañas
                </CardTitle>
              </CardHeader>
              <CardContent className="px-2 py-0">
                <div className="overflow-x-auto border border-slate-300 rounded">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-200">
                        {columnasCampana.length > 0 ? (
                          columnasCampana.map((col) => (
                            <TableHead key={col.campo} className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">{col.etiqueta}</TableHead>
                          ))
                        ) : (
                          <>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Cuenta</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Fecha Inicio</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Fecha Fin</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">% Descuento</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-slate-300 text-center">Monto Campaña</TableHead>
                            <TableHead className="font-semibold text-slate-700 text-sm border border-slate-300 text-center">Detalle</TableHead>
                          </>
                        )}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {campanasCliente.length > 0 ? (
                        campanasCliente.map((campana, index) => (
                          <TableRow key={campana.id} className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}>
                            {columnasCampana.length > 0 ? (
                              columnasCampana.map((col) => (
                                <TableCell key={col.campo} className="text-xs border border-slate-300 text-center">
                                  {valorColumna(col, campana.datos)}
                                </TableCell>
                              ))
                            ) : (
                              <>
                                <TableCell className="text-xs font-mono border border-slate-300 text-right">{campana.cuenta}</TableCell>
                                <TableCell className="text-xs border border-slate-300 text-center">{formatearFecha(campana.fechaInicio)}</TableCell>
                                <TableCell className="text-xs border border-slate-300 text-center">{formatearFecha(campana.fechaFin)}</TableCell>
                                <TableCell className="text-xs text-center font-semibold text-amber-600 border border-slate-300">
                                  {campana.porcentajeDescuento}%
                                </TableCell>
                                <TableCell className="text-xs text-right font-semibold text-green-600 border border-slate-300">
                                  {formatearMoneda(campana.montoCampana)}
                                </TableCell>
                                <TableCell className="text-xs border border-slate-300">
                                  <span className="text-slate-700">{campana.detalle}</span>
                                </TableCell>
                              </>
                            )}
                          </TableRow>
                        ))
                      ) : (
                        <TableRow>
                          <TableCell colSpan={Math.max(columnasCampana.length, 6)} className="text-center text-slate-500 py-4 border border-slate-300">
                            No hay campañas activas para este cliente
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>

            {/* Acuerdos Vigentes */}
            <Card className="shadow-md border-2 border-sky-400">
              <CardHeader className="bg-gradient-to-r from-green-50 to-slate-50 !pb-0.5 pt-2 px-3 border-b border-slate-200">
                <CardTitle className="text-base font-semibold text-green-700 flex items-center gap-1.5">
                  <Handshake className="w-4 h-4" />
                  Acuerdos Vigentes
                </CardTitle>
              </CardHeader>
              <CardContent className="p-2">
                {acuerdosVigentes.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {acuerdosVigentes.map((acuerdo) => (
                      <div
                        key={acuerdo.id}
                        className="border-2 border-sky-400 rounded-lg p-2 bg-gradient-to-br from-white to-slate-50 hover:shadow-md transition-shadow w-[80%]"
                      >
                        <div className="flex items-start justify-between mb-1.5">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <p className="text-[10px] text-slate-500">Cuenta:</p>
                              <p className="text-xs font-bold text-slate-800">{acuerdo.producto}</p>
                            </div>
                            <div className="flex items-center gap-1">
                              <p className="text-[10px] text-slate-500">Tipificación:</p>
                              <p className="text-xs font-medium text-slate-700">{acuerdo.tipificacion}</p>
                            </div>
                            <div className="flex items-center gap-1">
                              <p className="text-[10px] text-slate-500">Fecha Creación:</p>
                              <p className="text-xs font-medium text-slate-700">{acuerdo.fechaCreacion}</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="flex items-center justify-end gap-1 mb-1">
                              <p className="text-xs font-bold text-slate-700">Monto Total</p>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0 hover:bg-indigo-50 hover:text-indigo-600"
                                title="Editar acuerdo"
                                onClick={() => handleEditarAcuerdo(acuerdo)}
                              >
                                <Pencil className="w-3 h-3" />
                              </Button>
                            </div>
                            <p className="text-sm font-bold text-green-600">{formatearMoneda(acuerdo.montoTotal, acuerdo.moneda)}</p>
                            <div className="flex items-center justify-end gap-1 mt-0.5">
                              <p className="text-[10px] text-slate-500">Estado:</p>
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${getEstadoAcuerdoColor(acuerdo.estado)}`}
                              >
                                {acuerdo.tipo === 'pre-acuerdo' ? `Pre-acuerdo · ${acuerdo.estado}` : acuerdo.estado}
                              </Badge>
                            </div>
                          </div>
                        </div>
                        <Separator className="my-1.5" />
                        <div className="grid grid-cols-4 gap-2 text-center">
                          <div>
                            <p className="text-sm text-slate-700 font-bold">Cuotas</p>
                            <p className="text-sm font-bold text-slate-800">{acuerdo.cuotas}</p>
                          </div>
                          <div>
                            <p className="text-sm text-slate-700 font-bold">Pagadas</p>
                            <p className="text-sm font-bold text-green-600">{acuerdo.cuotasPagadas}</p>
                          </div>
                          <div>
                            <p className="text-sm text-slate-700 font-bold">Vencidas</p>
                            <p className="text-sm font-bold text-red-600">{acuerdo.cuotasVencidas}</p>
                          </div>
                          <div>
                            <p className="text-sm text-slate-700 font-bold">Prox. Cuota</p>
                            <p className={`text-sm font-bold ${new Date(acuerdo.proximaCuota) >= new Date() ? 'text-green-600' : 'text-red-600'}`}>
                              {formatearFecha(acuerdo.proximaCuota)}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-4 text-slate-500">
                    <Handshake className="w-6 h-6 mx-auto mb-1 opacity-50" />
                    <p className="text-xs">No hay acuerdos vigentes</p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Panel Inferior - Pestañas de Gestión */}
            <Card className="shadow-md border-2 border-sky-400">
              <CardContent className="p-0">
                <div className="flex flex-col">
                  {/* Fila de pestañas superior */}
                  <div className="flex items-center gap-4 px-3 py-2 bg-slate-50 border-b">
                    {/* Pestañas izquierdas - Gestión */}
                    <div className="flex gap-2">
                      <button
                        onClick={() => setTabInferiorIzquierdo('gestiones-destacadas')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                          tabInferiorIzquierdo === 'gestiones-destacadas'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400 hover:text-indigo-600'
                        }`}
                      >
                        <History className="w-3.5 h-3.5" />
                        Gestiones Destacadas
                      </button>
                      <button
                        onClick={() => setTabInferiorIzquierdo('historial-acuerdos')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                          tabInferiorIzquierdo === 'historial-acuerdos'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400 hover:text-indigo-600'
                        }`}
                      >
                        <Handshake className="w-3.5 h-3.5" />
                        Historial Acuerdos
                      </button>
                    </div>

                    {/* Separador */}
                    <div className="flex-1" />

                    {/* Pestañas derechas - Contacto */}
                    <div className="flex gap-2">
                      <button
                        onClick={() => setTabInferiorIzquierdo('contacto-directo')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                          tabInferiorIzquierdo === 'contacto-directo'
                            ? 'bg-green-600 text-white border-green-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:border-green-400 hover:text-green-600'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Contacto Directo
                      </button>
                      <button
                        onClick={() => setTabInferiorIzquierdo('contacto-indirecto')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                          tabInferiorIzquierdo === 'contacto-indirecto'
                            ? 'bg-yellow-400 text-slate-900 border-yellow-500'
                            : 'bg-white text-slate-600 border-slate-300 hover:border-yellow-400 hover:text-yellow-600'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        Contacto Indirecto
                      </button>
                      <button
                        onClick={() => setTabInferiorIzquierdo('no-contacto')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                          tabInferiorIzquierdo === 'no-contacto'
                            ? 'bg-red-600 text-white border-red-600'
                            : 'bg-white text-slate-600 border-slate-300 hover:border-red-400 hover:text-red-600'
                        }`}
                      >
                        <Phone className="w-3.5 h-3.5" />
                        No Contacto
                      </button>
                    </div>
                  </div>

                  {/* Contenido de las pestañas */}
                  <div className="h-[528px] overflow-y-auto">
                    {/* Contenido pestañas izquierdas */}
                    {tabInferiorIzquierdo === 'gestiones-destacadas' && (
                      <div className="p-2">
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow className="bg-gray-200">
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center w-12 py-1">Nro.</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[140px] py-1">Tipo</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[150px] py-1">Tipificación</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[120px] py-1">Teléfono</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center py-1">Observación</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[130px] py-1">Fecha Gestión</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[130px] py-1">Agente</TableHead>
                              </TableRow>
                              {/* Fila de filtros */}
                              <TableRow className="bg-slate-50">
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <select
                                    value={filtroTipo}
                                    onChange={(e) => setFiltroTipo(e.target.value)}
                                    className="w-full h-6 text-xs border border-slate-300 rounded px-1 bg-white"
                                  >
                                    <option value="">Todos</option>
                                    <option value="Contacto Directo">Contacto Directo</option>
                                    <option value="Contacto Indirecto">Contacto Indirecto</option>
                                    <option value="No Contacto">No Contacto</option>
                                    <option value="Promesa de Pago">Promesa de Pago</option>
                                    <option value="Convenio de Pago">Convenio de Pago</option>
                                  </select>
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroTipificacion}
                                    onChange={(e) => setFiltroTipificacion(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroTelefono}
                                    onChange={(e) => setFiltroTelefono(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroFechaGestion}
                                    onChange={(e) => setFiltroFechaGestion(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroAgente}
                                    onChange={(e) => setFiltroAgente(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {gestionesPaginadas.length === 0 ? (
                                <TableRow>
                                  <TableCell colSpan={7} className="text-center py-4 text-slate-500 text-xs">
                                    No hay gestiones destacadas
                                  </TableCell>
                                </TableRow>
                              ) : (
                                gestionesPaginadas.map((gestion, index) => (
                                  <TableRow key={gestion.id} className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}>
                                    <TableCell className="text-xs font-medium border border-slate-300 text-center py-1">
                                      {(paginaGestiones - 1) * registrosPorPagina + index + 1}
                                    </TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${getTipoGestionColor(gestion.tipo)}`}>
                                        {gestion.tipo}
                                      </span>
                                    </TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{gestion.tipificacion}</TableCell>
                                    <TableCell className="text-xs font-mono border border-slate-300 text-center py-1">{gestion.telefono}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 py-1 max-w-[280px]">
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span className="block truncate cursor-help">{gestion.observacion}</span>
                                        </TooltipTrigger>
                                        <TooltipContent side="top" className="max-w-sm whitespace-pre-wrap text-xs">
                                          {gestion.observacion}
                                        </TooltipContent>
                                      </Tooltip>
                                    </TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{gestion.fechaGestion}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{gestion.agente}</TableCell>
                                  </TableRow>
                                ))
                              )}
                            </TableBody>
                          </Table>
                        </div>
                        {/* Paginación */}
                        {gestionesFiltradas.length > 0 && (
                          <div className="flex items-center justify-between mt-2 px-1">
                            <p className="text-xs text-slate-500">
                              Mostrando {(paginaGestiones - 1) * registrosPorPagina + 1} - {Math.min(paginaGestiones * registrosPorPagina, gestionesFiltradas.length)} de {gestionesFiltradas.length} registros
                            </p>
                            <div className="flex items-center gap-1">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                disabled={paginaGestiones === 1}
                                onClick={() => setPaginaGestiones(paginaGestiones - 1)}
                              >
                                Anterior
                              </Button>
                              <span className="text-xs text-slate-600 px-1">
                                Página {paginaGestiones} de {totalPaginas || 1}
                              </span>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                disabled={paginaGestiones === totalPaginas || totalPaginas === 0}
                                onClick={() => setPaginaGestiones(paginaGestiones + 1)}
                              >
                                Siguiente
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {tabInferiorIzquierdo === 'historial-acuerdos' && (
                      <div className="p-2">
                        <div className="overflow-x-auto">
                          <Table>
                            <TableHeader>
                              <TableRow className="bg-gray-200">
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center w-12 py-1">Nro.</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[120px] py-1">Cuenta</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[140px] py-1">Tipo</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[100px] py-1">Tipificación</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[110px] py-1">Teléfono</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[120px] py-1">Monto Acuerdo</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center w-20 py-1">Cuotas</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[130px] py-1">Fecha Creación</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[120px] py-1">Agente</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm whitespace-nowrap border border-sky-500 text-center min-w-[100px] py-1">Estado</TableHead>
                                <TableHead className="font-semibold text-slate-700 text-sm border border-sky-500 text-center w-12 py-1">Acción</TableHead>
                              </TableRow>
                              {/* Fila de filtros */}
                              <TableRow className="bg-slate-50">
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <select
                                    value={filtroHaTipo}
                                    onChange={(e) => setFiltroHaTipo(e.target.value)}
                                    className="w-full h-6 text-xs border border-slate-300 rounded px-1 bg-white"
                                  >
                                    <option value="">Todos</option>
                                    <option value="Promesa de Pago">Promesa de Pago</option>
                                    <option value="Convenio de Pago">Convenio de Pago</option>
                                  </select>
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroHaTipificacion}
                                    onChange={(e) => setFiltroHaTipificacion(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroHaFecha}
                                    onChange={(e) => setFiltroHaFecha(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <Input
                                    value={filtroHaAgente}
                                    onChange={(e) => setFiltroHaAgente(e.target.value)}
                                    placeholder="Filtrar..."
                                    className="h-6 text-xs"
                                  />
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5">
                                  <select
                                    value={filtroHaEstado}
                                    onChange={(e) => setFiltroHaEstado(e.target.value)}
                                    className="w-full h-6 text-xs border border-slate-300 rounded px-1 bg-white"
                                  >
                                    <option value="">Todos</option>
                                    {estadosHistorial.map((estado) => (
                                      <option key={estado} value={estado}>{estado}</option>
                                    ))}
                                  </select>
                                </TableCell>
                                <TableCell className="border border-slate-300 p-0.5"></TableCell>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {historialAcuerdosPaginados.length === 0 ? (
                                <TableRow>
                                  <TableCell colSpan={11} className="text-center py-4 text-slate-500 text-xs">
                                    No hay acuerdos en el historial
                                  </TableCell>
                                </TableRow>
                              ) : (
                                historialAcuerdosPaginados.map((acuerdo, index) => (
                                  <TableRow key={acuerdo.id} className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}>
                                    <TableCell className="text-xs font-medium border border-slate-300 text-center py-1">
                                      {(paginaHistorialAcuerdos - 1) * registrosPorPagina + index + 1}
                                    </TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{acuerdo.cuenta}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${getTipoGestionColor(acuerdo.tipo)}`}>
                                        {acuerdo.tipo}
                                      </span>
                                    </TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{acuerdo.tipificacion}</TableCell>
                                    <TableCell className="text-xs font-mono border border-slate-300 text-center py-1">{acuerdo.telefono}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center font-semibold py-1">{formatearMoneda(acuerdo.montoAcuerdo)}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{acuerdo.cantidadCuotas}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{acuerdo.fechaCreacion}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">{acuerdo.agente}</TableCell>
                                    <TableCell className="text-xs border border-slate-300 text-center py-1">
                                      <span className={`px-2 py-0.5 rounded text-[10px] font-medium border ${getEstadoHistorialColor(acuerdo.estado)}`}>
                                        {acuerdo.estado}
                                      </span>
                                    </TableCell>
                                    <TableCell className="border border-slate-300 text-center py-1">
                                      <div className="flex items-center justify-center gap-0.5">
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-6 w-6 p-0 hover:bg-indigo-50 hover:text-indigo-600"
                                          title="Ver detalle"
                                          onClick={() => handleVerAcuerdo(acuerdo.id)}
                                        >
                                          <FileText className="w-3.5 h-3.5" />
                                        </Button>
                                        {puedeReactivar && !acuerdo.vigente && acuerdo.previo && (
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-6 w-6 p-0 hover:bg-amber-50 hover:text-amber-600"
                                            title={`Reactivar a ${acuerdo.previo}`}
                                            onClick={() => {
                                              setAcuerdoReactivar({ id: acuerdo.id, cuenta: acuerdo.cuenta, previo: acuerdo.previo! });
                                              setComentarioReactivar('');
                                            }}
                                          >
                                            <RotateCcw className="w-3.5 h-3.5" />
                                          </Button>
                                        )}
                                      </div>
                                    </TableCell>
                                  </TableRow>
                                ))
                              )}
                            </TableBody>
                          </Table>
                        </div>
                        {/* Paginación */}
                        {historialAcuerdosFiltrados.length > 0 && (
                          <div className="flex items-center justify-between mt-2 px-1">
                            <p className="text-xs text-slate-500">
                              Mostrando {(paginaHistorialAcuerdos - 1) * registrosPorPagina + 1} - {Math.min(paginaHistorialAcuerdos * registrosPorPagina, historialAcuerdosFiltrados.length)} de {historialAcuerdosFiltrados.length} registros
                            </p>
                            <div className="flex items-center gap-1">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                disabled={paginaHistorialAcuerdos === 1}
                                onClick={() => setPaginaHistorialAcuerdos(paginaHistorialAcuerdos - 1)}
                              >
                                Anterior
                              </Button>
                              <span className="text-xs text-slate-600 px-1">
                                Página {paginaHistorialAcuerdos} de {totalPaginasHa || 1}
                              </span>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 px-2 text-xs"
                                disabled={paginaHistorialAcuerdos === totalPaginasHa || totalPaginasHa === 0}
                                onClick={() => setPaginaHistorialAcuerdos(paginaHistorialAcuerdos + 1)}
                              >
                                Siguiente
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Contenido pestañas de contacto */}
                    {tabInferiorIzquierdo === 'contacto-directo' && (
                      <div className="p-4">
                        <div className="space-y-4">
                          {/* Campo Teléfono */}
                          <div className="w-48">
                            <Label className="text-xs font-semibold text-slate-700">Teléfono</Label>
                            <Input
                              value={cdTelefono}
                              onChange={(e) => setCdTelefono(soloDigitos(e.target.value))}
                              placeholder="9 dígitos"
                              inputMode="numeric"
                              maxLength={9}
                              className="h-7 text-xs mt-1"
                            />
                          </div>

                          {/* Contenedor de Tipificaciones y Razones de No Pago */}
                          <div className="flex justify-between">
                            {/* Tipificaciones */}
                            <div className="w-[500px] border-2 border-slate-200 rounded-lg p-3 bg-slate-50">
                              <Label className="text-xs font-semibold text-slate-700 mb-2 block">Tipificación</Label>
                              <div className="space-y-1">
                                {tipificacionesContactoDirecto.length === 0 && (
                                  <span className="text-xs italic text-slate-400">Sin tipificaciones configuradas para el producto</span>
                                )}
                                {tipificacionesContactoDirecto.map((tip) => (
                                  <label
                                    key={tip.id}
                                    className={`flex items-center gap-2 px-3 py-1.5 rounded border cursor-pointer transition-all ${
                                      cdTipificacion === tip.id
                                        ? 'border-green-500 bg-green-50 text-green-700'
                                        : 'border-slate-200 bg-white hover:border-green-300 hover:bg-green-50/50'
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name="tipificacion"
                                      value={tip.id}
                                      checked={cdTipificacion === tip.id}
                                      onChange={() => {
                                        setCdTipificacion(tip.id);
                                        if (!tip.muestraRazones) {
                                          setCdRazonNoPago('');
                                        }
                                      }}
                                      className="w-3.5 h-3.5 text-green-600 focus:ring-green-500"
                                    />
                                    <span className="text-xs font-medium">{tip.nombre}</span>
                                  </label>
                                ))}
                              </div>
                            </div>

                            {/* Razones de No Pago */}
                            <div className={`w-80 border-2 rounded-lg p-3 transition-all flex flex-col h-[240px] ${
                              tipCdSel?.muestraRazones
                                ? 'border-red-300 bg-red-50'
                                : 'border-slate-200 bg-slate-50'
                            }`}>
                              <Label className="text-xs font-semibold text-slate-700 mb-2 block shrink-0">
                                Razón No Pago
                              </Label>
                              {tipCdSel?.muestraRazones ? (
                                <div className="space-y-1 overflow-y-auto flex-1 pr-1">
                                  {razonesNoPago.map((razon) => (
                                    <label
                                      key={razon.id}
                                      className={`flex items-center gap-2 px-3 py-1.5 rounded border cursor-pointer transition-all ${
                                        cdRazonNoPago === razon.id
                                          ? 'border-red-400 bg-red-100 text-red-800'
                                          : 'border-slate-200 bg-white hover:border-red-300 hover:bg-red-50/50'
                                      }`}
                                    >
                                      <input
                                        type="radio"
                                        name="razonNoPago"
                                        value={razon.id}
                                        checked={cdRazonNoPago === razon.id}
                                        onChange={() => setCdRazonNoPago(razon.id)}
                                        className="w-3.5 h-3.5 text-red-500 focus:ring-red-500"
                                      />
                                      <span className="text-xs font-medium">{razon.nombre}</span>
                                    </label>
                                  ))}
                                </div>
                              ) : (
                                <div className="flex items-center justify-center flex-1 text-slate-400">
                                  <span className="text-xs italic">Sin Razon de No Pago</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Comentario y Botón Agendamiento */}
                          <div className="grid grid-cols-12 gap-4 items-end">
                            <div className="col-span-10">
                              <Label className="text-xs font-semibold text-slate-700">Comentario</Label>
                              <Textarea
                                value={cdComentario}
                                onChange={(e) => setCdComentario(e.target.value)}
                                placeholder="Ingrese el comentario de la gestión realizada..."
                                className="text-xs mt-1 min-h-[80px] resize-none"
                              />
                            </div>
                            <div className="col-span-2 flex items-end">
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setModalAgendamientoAbierto(true)}
                                title={agendaPendiente ? `Agendado: ${formatearFecha(agendaPendiente.fechaagenda)} ${agendaPendiente.horaagenda}` : 'Agendamiento'}
                                className={`h-9 w-9 p-0 flex items-center justify-center border-purple-300 hover:border-purple-500 hover:bg-purple-50 ${agendaPendiente ? 'bg-purple-100 border-purple-500' : ''}`}
                              >
                                <Calendar className="w-4 h-4 text-purple-600" />
                              </Button>
                            </div>
                          </div>

                          {/* Botones Guardar y Cancelar */}
                          <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setCdTelefono('');
                                setCdTipificacion('');
                                setCdRazonNoPago('');
                                setCdComentario('');
                              }}
                              className="h-8 px-4 text-xs"
                            >
                              Cancelar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => guardarGestion('CD')}
                              disabled={guardandoGestion}
                              className="h-8 px-4 text-xs bg-green-600 hover:bg-green-700"
                            >
                              <FileText className="w-3 h-3 mr-1" />
                              Guardar Gestión
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Modal de Agendamiento */}
                    <Dialog open={modalAgendamientoAbierto} onOpenChange={setModalAgendamientoAbierto}>
                      <DialogContent className="max-w-md">
                        <DialogHeader>
                          <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-purple-600" />
                            Nuevo Agendamiento
                          </DialogTitle>
                          <DialogDescription className="text-xs">
                            Programe una nueva cita o recordatorio para el cliente
                          </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4 py-3">
                          {/* Fecha */}
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-slate-700">Fecha</Label>
                              <Input
                                type="date"
                                min={fechaLocal()}
                                value={agFecha}
                                onChange={(e) => setAgFecha(e.target.value)}
                                className="h-8 text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-slate-700">Hora</Label>
                              <Input
                                type="time"
                                value={agHora}
                                onChange={(e) => setAgHora(e.target.value)}
                                className="h-8 text-xs"
                              />
                            </div>
                          </div>

                          {/* Motivo */}
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-slate-700">Motivo</Label>
                            <Select value={agMotivo} onValueChange={(value: any) => setAgMotivo(value)}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="seguimiento">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-blue-500" />
                                    Seguimiento
                                  </div>
                                </SelectItem>
                                <SelectItem value="recordatorio_pago">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-amber-500" />
                                    Recordatorio Pago
                                  </div>
                                </SelectItem>
                                <SelectItem value="negociacion">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-green-500" />
                                    Negociación
                                  </div>
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          {/* Observación */}
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-slate-700">Observación</Label>
                            <Textarea
                              value={agObservacion}
                              onChange={(e) => setAgObservacion(e.target.value)}
                              placeholder="Ingrese detalles del agendamiento..."
                              className="text-xs min-h-[60px] resize-none"
                            />
                          </div>
                        </div>
                        <DialogFooter className="gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setModalAgendamientoAbierto(false);
                              setAgFecha('');
                              setAgHora('');
                              setAgMotivo('seguimiento');
                              setAgObservacion('');
                            }}
                            className="h-7 text-xs"
                          >
                            Cancelar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => prepararAgendamiento(() => setModalAgendamientoAbierto(false))}
                            className="h-7 text-xs bg-purple-600 hover:bg-purple-700"
                          >
                            <Calendar className="w-3 h-3 mr-1" />
                            Guardar Agendamiento
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>

                    {/* Modal de Agendamiento para Contacto Indirecto */}
                    <Dialog open={modalAgendamientoIndirectoAbierto} onOpenChange={setModalAgendamientoIndirectoAbierto}>
                      <DialogContent className="max-w-md">
                        <DialogHeader>
                          <DialogTitle className="text-base font-semibold flex items-center gap-2">
                            <Calendar className="w-4 h-4 text-purple-600" />
                            Nuevo Agendamiento - Contacto Indirecto
                          </DialogTitle>
                          <DialogDescription className="text-xs">
                            Programe una nueva cita o recordatorio para el contacto
                          </DialogDescription>
                        </DialogHeader>
                        <div className="space-y-4 py-3">
                          {/* Fecha */}
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-slate-700">Fecha</Label>
                              <Input
                                type="date"
                                min={fechaLocal()}
                                value={agFecha}
                                onChange={(e) => setAgFecha(e.target.value)}
                                className="h-8 text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-xs font-semibold text-slate-700">Hora</Label>
                              <Input
                                type="time"
                                value={agHora}
                                onChange={(e) => setAgHora(e.target.value)}
                                className="h-8 text-xs"
                              />
                            </div>
                          </div>

                          {/* Motivo */}
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-slate-700">Motivo</Label>
                            <Select value={agMotivo} onValueChange={(value: any) => setAgMotivo(value)}>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="seguimiento">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-blue-500" />
                                    Seguimiento
                                  </div>
                                </SelectItem>
                                <SelectItem value="recordatorio_pago">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-amber-500" />
                                    Recordatorio Pago
                                  </div>
                                </SelectItem>
                                <SelectItem value="negociacion">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-green-500" />
                                    Negociación
                                  </div>
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          {/* Observación */}
                          <div className="space-y-1">
                            <Label className="text-xs font-semibold text-slate-700">Observación</Label>
                            <Textarea
                              value={agObservacion}
                              onChange={(e) => setAgObservacion(e.target.value)}
                              placeholder="Ingrese detalles del agendamiento..."
                              className="text-xs min-h-[60px] resize-none"
                            />
                          </div>
                        </div>
                        <DialogFooter className="gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setModalAgendamientoIndirectoAbierto(false);
                              setAgFecha('');
                              setAgHora('');
                              setAgMotivo('seguimiento');
                              setAgObservacion('');
                            }}
                            className="h-7 text-xs"
                          >
                            Cancelar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => prepararAgendamiento(() => setModalAgendamientoIndirectoAbierto(false))}
                            className="h-7 text-xs bg-purple-600 hover:bg-purple-700"
                          >
                            <Calendar className="w-3 h-3 mr-1" />
                            Guardar Agendamiento
                          </Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>

                    {tabInferiorIzquierdo === 'contacto-indirecto' && (
                      <div className="p-4">
                        <div className="space-y-4">
                          {/* Campo Teléfono */}
                          <div className="w-48">
                            <Label className="text-xs font-semibold text-slate-700">Teléfono</Label>
                            <Input
                              value={ciTelefono}
                              onChange={(e) => setCiTelefono(soloDigitos(e.target.value))}
                              placeholder="9 dígitos"
                              inputMode="numeric"
                              maxLength={9}
                              className="h-7 text-xs mt-1"
                            />
                          </div>

                          {/* Contenedor de Tipificaciones y Vínculo con Cliente */}
                          <div className="flex justify-between">
                            {/* Tipificaciones */}
                            <div className="w-[500px] border-2 border-slate-200 rounded-lg p-3 bg-slate-50">
                              <Label className="text-xs font-semibold text-slate-700 mb-2 block">Tipificación</Label>
                              <div className="space-y-1">
                                {tipificacionesContactoIndirecto.length === 0 && (
                                  <span className="text-xs italic text-slate-400">Sin tipificaciones configuradas para el producto</span>
                                )}
                                {tipificacionesContactoIndirecto.map((tip) => (
                                  <label
                                    key={tip.id}
                                    className={`flex items-center gap-2 px-3 py-1.5 rounded border cursor-pointer transition-all ${
                                      ciTipificacion === tip.id
                                        ? 'border-yellow-500 bg-yellow-50 text-yellow-700'
                                        : 'border-slate-200 bg-white hover:border-yellow-300 hover:bg-yellow-50/50'
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name="tipificacionIndirecto"
                                      value={tip.id}
                                      checked={ciTipificacion === tip.id}
                                      onChange={() => {
                                        setCiTipificacion(tip.id);
                                        if (!tip.muestraVinculos) {
                                          setCiVinculoCliente('');
                                        }
                                      }}
                                      className="w-3.5 h-3.5 text-yellow-600 focus:ring-yellow-500"
                                    />
                                    <span className="text-xs font-medium">{tip.nombre}</span>
                                  </label>
                                ))}
                              </div>
                            </div>

                            {/* Vínculo con Cliente */}
                            <div className={`w-80 border-2 rounded-lg p-3 transition-all flex flex-col h-[240px] ${
                              tipCiSel?.muestraVinculos
                                ? 'border-amber-300 bg-amber-50'
                                : 'border-slate-200 bg-slate-50'
                            }`}>
                              <Label className="text-xs font-semibold text-slate-700 mb-2 block shrink-0">
                                Vínculo con Cliente
                              </Label>
                              {tipCiSel?.muestraVinculos ? (
                                <div className="space-y-1 overflow-y-auto flex-1 pr-1">
                                  {vinculosCliente.map((vinculo) => (
                                    <label
                                      key={vinculo.id}
                                      className={`flex items-center gap-2 px-3 py-1.5 rounded border cursor-pointer transition-all ${
                                        ciVinculoCliente === vinculo.id
                                          ? 'border-amber-400 bg-amber-100 text-amber-800'
                                          : 'border-slate-200 bg-white hover:border-amber-300 hover:bg-amber-50/50'
                                      }`}
                                    >
                                      <input
                                        type="radio"
                                        name="vinculoCliente"
                                        value={vinculo.id}
                                        checked={ciVinculoCliente === vinculo.id}
                                        onChange={() => setCiVinculoCliente(vinculo.id)}
                                        className="w-3.5 h-3.5 text-amber-500 focus:ring-amber-500"
                                      />
                                      <span className="text-xs font-medium">{vinculo.nombre}</span>
                                    </label>
                                  ))}
                                </div>
                              ) : (
                                <div className="flex items-center justify-center flex-1 text-slate-400">
                                  <span className="text-xs italic">Sin Vínculo con Cliente</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Comentario y Botón Agendamiento */}
                          <div className="grid grid-cols-12 gap-4 items-end">
                            <div className="col-span-10">
                              <Label className="text-xs font-semibold text-slate-700">Comentario</Label>
                              <Textarea
                                value={ciComentario}
                                onChange={(e) => setCiComentario(e.target.value)}
                                placeholder="Ingrese el comentario de la gestión realizada..."
                                className="text-xs mt-1 min-h-[80px] resize-none"
                              />
                            </div>
                            <div className="col-span-2 flex items-end">
                              <Button
                                type="button"
                                variant="outline"
                                onClick={() => setModalAgendamientoIndirectoAbierto(true)}
                                title={agendaPendiente ? `Agendado: ${formatearFecha(agendaPendiente.fechaagenda)} ${agendaPendiente.horaagenda}` : 'Agendamiento'}
                                className={`h-9 w-9 p-0 flex items-center justify-center border-purple-300 hover:border-purple-500 hover:bg-purple-50 ${agendaPendiente ? 'bg-purple-100 border-purple-500' : ''}`}
                              >
                                <Calendar className="w-4 h-4 text-purple-600" />
                              </Button>
                            </div>
                          </div>

                          {/* Botones Guardar y Cancelar */}
                          <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setCiTelefono('');
                                setCiTipificacion('');
                                setCiVinculoCliente('');
                                setCiComentario('');
                              }}
                              className="h-8 px-4 text-xs"
                            >
                              Cancelar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => guardarGestion('CI')}
                              disabled={guardandoGestion}
                              className="h-8 px-4 text-xs bg-yellow-600 hover:bg-yellow-700"
                            >
                              <FileText className="w-3 h-3 mr-1" />
                              Guardar Gestión
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {tabInferiorIzquierdo === 'no-contacto' && (
                      <div className="p-4">
                        <div className="space-y-4">
                          {/* Campo Teléfono */}
                          <div className="w-48">
                            <Label className="text-xs font-semibold text-slate-700">Teléfono</Label>
                            <Input
                              value={ncTelefono}
                              onChange={(e) => setNcTelefono(soloDigitos(e.target.value))}
                              placeholder="9 dígitos"
                              inputMode="numeric"
                              maxLength={9}
                              className="h-7 text-xs mt-1"
                            />
                          </div>

                          {/* Tipificaciones de No Contacto */}
                          <div className="w-[500px] border-2 border-slate-200 rounded-lg p-3 bg-slate-50">
                            <Label className="text-xs font-semibold text-slate-700 mb-2 block">Tipificación</Label>
                            <div className="grid grid-cols-2 gap-2">
                              {tipificacionesNoContacto.length === 0 && (
                                  <span className="text-xs italic text-slate-400">Sin tipificaciones configuradas para el producto</span>
                                )}
                                {tipificacionesNoContacto.map((tip) => (
                                <label
                                  key={tip.id}
                                  className={`flex items-center gap-2 px-3 py-1.5 rounded border cursor-pointer transition-all ${
                                    ncTipificacion === tip.id
                                      ? 'border-red-500 bg-red-50 text-red-700'
                                      : 'border-slate-200 bg-white hover:border-red-300 hover:bg-red-50/50'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name="tipificacionNoContacto"
                                    value={tip.id}
                                    checked={ncTipificacion === tip.id}
                                    onChange={() => setNcTipificacion(tip.id)}
                                    className="w-3.5 h-3.5 text-red-600 focus:ring-red-500"
                                  />
                                  <span className="text-xs font-medium">{tip.nombre}</span>
                                </label>
                              ))}
                            </div>
                          </div>

                          {/* Comentario */}
                          <div className="grid grid-cols-12 gap-4 items-end">
                            <div className="col-span-10">
                              <Label className="text-xs font-semibold text-slate-700">Comentario</Label>
                              <Textarea
                                value={ncComentario}
                                onChange={(e) => setNcComentario(e.target.value)}
                                placeholder="Ingrese el comentario de la gestión realizada..."
                                className="text-xs mt-1 min-h-[80px] resize-none"
                              />
                            </div>
                          </div>

                          {/* Botones Guardar y Cancelar */}
                          <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setNcTelefono('');
                                setNcTipificacion('');
                                setNcComentario('');
                              }}
                              className="h-8 px-4 text-xs"
                            >
                              Cancelar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => guardarGestion('NC')}
                              disabled={guardandoGestion}
                              className="h-8 px-4 text-xs bg-red-600 hover:bg-red-700"
                            >
                              <FileText className="w-3 h-3 mr-1" />
                              Guardar Gestión
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Panel Derecho - Tabs de Informacion */}
          <div className="flex-none w-[441px] overflow-y-auto flex-shrink-0">
            <Card className="shadow-md border-2 border-sky-400 w-full h-full">
              <CardHeader className="bg-gradient-to-r from-indigo-50 to-slate-50 !pb-0.5 pt-2 px-3 border-b border-slate-200">
                <CardTitle className="text-base font-semibold text-indigo-700 flex items-center gap-1.5">
                  <FileText className="w-4 h-4" />
                  Informacion Adicional
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 flex flex-col flex-1 overflow-hidden">
                {/* Botones de navegación estilo tabs */}
                <div className="flex flex-wrap gap-1.5 p-2 bg-slate-50 border-b border-slate-200 flex-shrink-0">
                  <button
                    onClick={() => setTabDerecho('gestiones')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      tabDerecho === 'gestiones'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-indigo-400 hover:text-indigo-600'
                    }`}
                  >
                    <History className="w-3.5 h-3.5" />
                    Gestiones
                  </button>
                  <button
                    onClick={() => setTabDerecho('telefonos')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      tabDerecho === 'telefonos'
                        ? 'bg-green-600 text-white border-green-600'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-green-400 hover:text-green-600'
                    }`}
                  >
                    <Phone className="w-3.5 h-3.5" />
                    Telefonos
                  </button>
                  <button
                    onClick={() => setTabDerecho('pagos')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      tabDerecho === 'pagos'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-blue-400 hover:text-blue-600'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    Pagos
                  </button>
                  <button
                    onClick={() => setTabDerecho('cancelacion')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      tabDerecho === 'cancelacion'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-red-400 hover:text-red-600'
                    }`}
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Cancelacion
                  </button>
                  <button
                    onClick={() => setTabDerecho('retiros')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                      tabDerecho === 'retiros'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-slate-600 border-slate-300 hover:border-amber-400 hover:text-amber-600'
                    }`}
                  >
                    <ArrowRightFromLine className="w-3.5 h-3.5" />
                    Retiros
                  </button>
                </div>

                {/* Contenido de las pestañas */}
                <div className="p-2 flex-1 overflow-hidden">
                  {tabDerecho === 'gestiones' && (
                    <ScrollArea className="h-full">
                      <div className="space-y-2">
                        {gestionesVista.map((gestion) => (
                          <div
                            key={gestion.id}
                            className="p-2.5 rounded-lg border-2 border-slate-400 bg-white shadow-sm hover:shadow-md transition-shadow"
                          >
                            {/* Primera fila: Tipo y Fecha */}
                            <div className="flex justify-between items-start mb-2">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[10px] text-slate-500 uppercase tracking-wide font-medium">
                                  Tipo Tipificacion
                                </span>
                                <Badge className={`${getTipoGestionColor(gestion.tipo)} text-[10px] font-medium`}>
                                  {gestion.tipo}
                                </Badge>
                              </div>
                              <div className="flex flex-col gap-0.5 items-end">
                                <span className="text-[10px] text-slate-500 uppercase tracking-wide font-medium">
                                  Fecha Gestion
                                </span>
                                <span className="text-xs font-semibold text-slate-700 font-mono">
                                  {gestion.fechaGestion}
                                </span>
                              </div>
                            </div>

                            {/* Segunda fila: Tipificación y Teléfono */}
                            <div className="grid grid-cols-2 gap-3 mb-2">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[10px] text-slate-500 uppercase tracking-wide font-medium">
                                  Tipificacion
                                </span>
                                <span className="text-xs text-slate-700 font-medium">
                                  {gestion.tipificacion}
                                </span>
                              </div>
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[10px] text-slate-500 uppercase tracking-wide font-medium">
                                  Telefono
                                </span>
                                <div className="flex items-center gap-1">
                                  <Phone className="w-3 h-3 text-indigo-500" />
                                  <span className="text-xs font-mono text-slate-700">
                                    {gestion.telefono}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Tercera fila: Comentario */}
                            <div className="flex flex-col gap-0.5 mb-2">
                              <span className="text-[10px] text-slate-500 uppercase tracking-wide font-medium">
                                Comentario
                              </span>
                              <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-1.5 rounded border border-slate-100">
                                {gestion.observacion}
                              </p>
                            </div>

                            {/* Cuarta fila: Asesor */}
                            <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-slate-100">
                              <UserCircle className="w-3.5 h-3.5 text-slate-400" />
                              <span className="text-[10px] text-slate-500 uppercase tracking-wide">Asesor:</span>
                              <span className="text-xs font-medium text-slate-700">
                                {gestion.agente}
                              </span>
                            </div>
                          </div>
                        ))}
                        {gestionesVista.length === 0 && (
                          <div className="text-center py-8 text-slate-500 text-sm">
                            No hay gestiones registradas
                          </div>
                        )}
                      </div>
                    </ScrollArea>
                  )}

                  {tabDerecho === 'telefonos' && (
                    <ScrollArea className="h-full">
                      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50">
                        <div className="flex items-center justify-between gap-3">
                          <h3 className="text-sm font-semibold text-slate-700">Telefonos Gestionados</h3>
                          <div className="flex items-center gap-2">
                            <label className="text-xs text-slate-600">Origen:</label>
                            <select
                              value={filtroOrigen}
                              onChange={(e) => setFiltroOrigen(e.target.value as 'todos' | 'Asignacion' | 'Search' | 'SBI')}
                              className="text-xs border border-slate-300 rounded px-2 py-1 bg-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            >
                              <option value="todos">Todos</option>
                              <option value="Asignacion">Asignacion</option>
                              <option value="Search">Search</option>
                              <option value="SBI">SBI</option>
                            </select>
                          </div>
                        </div>
                      </div>
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-slate-100 hover:bg-slate-100">
                            <TableHead className="text-xs font-semibold text-slate-600 text-center py-1.5 px-1 border border-slate-300">
                              Telefono
                            </TableHead>
                            <TableHead className="text-[10px] font-semibold text-slate-600 text-center py-1.5 px-1 border border-slate-300 w-10">
                              CD
                            </TableHead>
                            <TableHead className="text-[10px] font-semibold text-slate-600 text-center py-1.5 px-1 border border-slate-300 w-10">
                              CI
                            </TableHead>
                            <TableHead className="text-[10px] font-semibold text-slate-600 text-center py-1.5 px-1 border border-slate-300 w-10">
                              NC
                            </TableHead>
                            <TableHead className="text-xs font-semibold text-slate-600 text-center py-1.5 px-1 border border-slate-300">
                              Mejor Gestion
                            </TableHead>
                            <TableHead className="text-xs font-semibold text-slate-600 text-center py-1.5 px-1 border border-slate-300">
                              Ultima Gestion
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {telefonosCliente
                            .filter((tel) => filtroOrigen === 'todos' || tel.tipoOrigen === filtroOrigen)
                            .map((tel) => (
                            <TableRow key={tel.id} className="hover:bg-slate-50">
                              <TableCell className="text-xs text-center py-1.5 px-1 border border-slate-300">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    className="p-1 rounded bg-white shadow-sm ring-1 ring-inset ring-indigo-200 hover:bg-indigo-100 hover:ring-indigo-400 active:translate-y-px text-indigo-600 transition-colors cursor-pointer"
                                    title="Llamar"
                                    onClick={() => window.open(`tel:${tel.telefono}`, '_self')}
                                  >
                                    <Phone className="w-3.5 h-3.5" />
                                  </button>
                                  <span className="font-mono text-xs">{tel.telefono}</span>
                                </div>
                              </TableCell>
                              <TableCell className="text-xs text-center py-1.5 px-1 border border-slate-300">
                                <span className={`font-semibold ${tel.cd > 0 ? 'text-green-600' : 'text-slate-400'}`}>
                                  {tel.cd}
                                </span>
                              </TableCell>
                              <TableCell className="text-xs text-center py-1.5 px-1 border border-slate-300">
                                <span className={`font-semibold ${tel.ci > 0 ? 'text-amber-600' : 'text-slate-400'}`}>
                                  {tel.ci}
                                </span>
                              </TableCell>
                              <TableCell className="text-xs text-center py-1.5 px-1 border border-slate-300">
                                <span className={`font-semibold ${tel.noc > 0 ? 'text-red-600' : 'text-slate-400'}`}>
                                  {tel.noc}
                                </span>
                              </TableCell>
                              <TableCell className="text-xs text-center py-1.5 px-1 border border-slate-300">
                                <div className="flex flex-col items-center gap-0.5">
                                  <Badge className={`text-[10px] ${
                                    tel.mejorGestion.tipo === 'CD' ? 'bg-green-100 text-green-800 border-green-300' :
                                    tel.mejorGestion.tipo === 'CI' ? 'bg-amber-100 text-amber-800 border-amber-300' :
                                    tel.mejorGestion.tipo === 'NC' ? 'bg-red-100 text-red-800 border-red-300' :
                                    'bg-gray-100 text-gray-800 border-gray-300'
                                  }`}>
                                    {tel.mejorGestion.tipo}
                                  </Badge>
                                  <span className="text-[10px] text-slate-500">{tel.mejorGestion.fecha}</span>
                                </div>
                              </TableCell>
                              <TableCell className="text-xs text-center py-1.5 px-1 border border-slate-300">
                                <div className="flex flex-col items-center gap-0.5">
                                  <Badge className={`text-[10px] ${
                                    tel.ultimaGestion.tipo === 'CD' ? 'bg-green-100 text-green-800 border-green-300' :
                                    tel.ultimaGestion.tipo === 'CI' ? 'bg-amber-100 text-amber-800 border-amber-300' :
                                    tel.ultimaGestion.tipo === 'NC' ? 'bg-red-100 text-red-800 border-red-300' :
                                    'bg-gray-100 text-gray-800 border-gray-300'
                                  }`}>
                                    {tel.ultimaGestion.tipo}
                                  </Badge>
                                  <span className="text-[10px] text-slate-500">{tel.ultimaGestion.fecha}</span>
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>

                      {/* Telefonos sin Gestion */}
                      <div className="px-3 py-2 border-t-2 border-slate-300 bg-slate-100 mt-3">
                        <h3 className="text-sm font-semibold text-slate-700">Telefonos sin Gestion</h3>
                      </div>
                      <table className="w-auto">
                        <thead>
                          <tr className="bg-slate-100 hover:bg-slate-100">
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Telefono
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Fecha Carga
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {telefonosSinGestion
                            .filter((tel) => filtroOrigen === 'todos' || tel.tipoOrigen === filtroOrigen)
                            .map((tel) => (
                              <tr key={tel.id} className="hover:bg-slate-50">
                                <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      className="p-1 rounded bg-white shadow-sm ring-1 ring-inset ring-indigo-200 hover:bg-indigo-100 hover:ring-indigo-400 active:translate-y-px text-indigo-600 transition-colors cursor-pointer"
                                      title="Llamar"
                                      onClick={() => window.open(`tel:${tel.telefono}`, '_self')}
                                    >
                                      <Phone className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="font-mono text-xs">{tel.telefono}</span>
                                  </div>
                                </td>
                                <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                  {formatearFechaHora(tel.fechaCarga)}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </ScrollArea>
                  )}

                  {tabDerecho === 'pagos' && (
                    <ScrollArea className="h-full">
                      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50">
                        <h3 className="text-sm font-semibold text-slate-700">Historial de Pagos</h3>
                      </div>
                      <table className="w-full">
                        <thead>
                          <tr className="bg-slate-100 hover:bg-slate-100">
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Cuenta
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Fecha
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Monto
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {historialPagos.map((pago) => (
                            <tr key={pago.id} className="hover:bg-slate-50">
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {pago.cuenta}
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {pago.fecha}
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap font-semibold text-green-600">
                                {formatearMoneda(pago.monto, pago.moneda)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollArea>
                  )}

                  {tabDerecho === 'cancelacion' && (
                    <ScrollArea className="h-full">
                      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50">
                        <h3 className="text-sm font-semibold text-slate-700">Cancelaciones</h3>
                      </div>
                      <table className="w-full">
                        <thead>
                          <tr className="bg-slate-100 hover:bg-slate-100">
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Cuenta
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Tipo Acuerdo
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Tipificacion
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Estado
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {cancelaciones.map((cancelacion) => (
                            <tr key={cancelacion.id} className="hover:bg-slate-50">
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {cancelacion.cuenta}
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {cancelacion.tipoAcuerdo}
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {cancelacion.tipificacion}
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                <span className="text-red-600 font-semibold">{cancelacion.estado}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollArea>
                  )}

                  {tabDerecho === 'retiros' && (
                    <ScrollArea className="h-full">
                      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50">
                        <h3 className="text-sm font-semibold text-slate-700">Retiros</h3>
                      </div>
                      <table className="w-full">
                        <thead>
                          <tr className="bg-slate-100 hover:bg-slate-100">
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Tipo Retiro
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Valor
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Fecha
                            </th>
                            <th className="text-xs font-semibold text-slate-600 text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                              Motivo
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {retiros.map((retiro) => (
                            <tr key={retiro.id} className="hover:bg-slate-50">
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                <Badge className={`text-[10px] ${
                                  retiro.tipoRetiro === 'Cuenta' ? 'bg-blue-100 text-blue-800 border-blue-300' :
                                  retiro.tipoRetiro === 'Telefono' ? 'bg-green-100 text-green-800 border-green-300' :
                                  'bg-purple-100 text-purple-800 border-purple-300'
                                }`}>
                                  {retiro.tipoRetiro}
                                </Badge>
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {retiro.valor}
                              </td>
                              <td className="text-xs text-center py-1.5 px-2 border border-slate-300 whitespace-nowrap">
                                {retiro.fecha}
                              </td>
                              <td className="text-xs text-left py-1.5 px-2 border border-slate-300">
                                {retiro.motivo}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollArea>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {/* Modal de Edición de Acuerdo */}
      <ModalEdicionAcuerdo
        open={modalEdicionAcuerdoOpen}
        onOpenChange={(abierto) => {
          setModalEdicionAcuerdoOpen(abierto);
          if (!abierto) setAcuerdoSeleccionado(null);
        }}
        idacuerdo={acuerdoSeleccionado}
        onActualizado={recargar}
      />

      {/* Modal de Nuevo Acuerdo */}
      <ModalNuevoAcuerdo
        open={modalNuevoAcuerdoOpen}
        onOpenChange={setModalNuevoAcuerdoOpen}
        cliente={cuentaSeleccionada ? {
          idcuenta: cuentaSeleccionada.id,
          identificacion: datosCliente.identificacion,
          nombre: datosCliente.nombre,
          cuenta: cuentaSeleccionada.cuenta,
          producto: cuentaSeleccionada.producto,
          moneda: cuentaSeleccionada.moneda,
          montoDeuda: cuentaSeleccionada.deudaTotal,
          porcentajeDescuento: campanaSeleccionada?.porcentajeDescuento ?? 0,
          montoCampana: campanaSeleccionada?.montoCampana ?? 0,
        } : null}
        tipificaciones={[...tipificacionesDe('PP'), ...tipificacionesDe('CV')]}
        telefonoSugerido={cdTelefono}
        onSave={() => {
          setModalNuevoAcuerdoOpen(false);
          // En una tarea, registrar el acuerdo tambien completa al cliente.
          if (idtarea) pasarAlSiguienteCliente();
          else recargar();
        }}
      />

      {/* La tarea termino mientras se gestionaba: solo queda volver al modulo Tareas */}
      <Dialog open={!!finTarea}>
        <DialogContent
          className="sm:max-w-md [&>button:last-child]:hidden"
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className={`flex items-center gap-2 ${finTarea?.motivo === 'sin_pendientes' ? 'text-green-700' : 'text-red-700'}`}>
              <AlertCircle className="w-5 h-5" />
              {finTarea?.motivo === 'tiempo_terminado' ? 'Tarea deshabilitada'
                : finTarea?.motivo === 'sin_pendientes' ? 'Tarea terminada'
                : 'No hay más clientes'}
            </DialogTitle>
            <DialogDescription className="pt-2 space-y-1">
              <span className="block text-slate-800 font-medium">{finTarea?.mensaje}</span>
              <span className="block">La última gestión se guardó correctamente.</span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => { limpiarSesionFicha(); navigate('/tareas'); }}
              className="bg-indigo-600 hover:bg-indigo-700"
            >
              <ArrowLeft className="w-4 h-4" /> Regresar al módulo Tareas
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Continuar gestionando */}
      <Dialog open={dialogoContinuar} onOpenChange={setDialogoContinuar}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-indigo-700">
              <FileText className="w-5 h-5" />
              Gestión registrada
            </DialogTitle>
            <DialogDescription className="pt-2">
              ¿Desea continuar gestionando a este cliente?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => { setDialogoContinuar(false); handleCerrarFicha(); }}>
              No, cerrar ficha
            </Button>
            <Button onClick={() => setDialogoContinuar(false)} className="bg-indigo-600 hover:bg-indigo-700">
              Sí, continuar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reactivar acuerdo del historial */}
      <Dialog open={!!acuerdoReactivar} onOpenChange={(abierto) => { if (!abierto) setAcuerdoReactivar(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-600">
              <RotateCcw className="w-5 h-5" />
              Reactivar acuerdo
            </DialogTitle>
            <DialogDescription className="pt-2">
              El acuerdo de la cuenta {acuerdoReactivar?.cuenta} volverá al estado {acuerdoReactivar?.previo}.
              Solo es posible si la cuenta no tiene otro acuerdo vigente.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label className="text-xs font-semibold text-slate-700">Comentario</Label>
            <Textarea
              value={comentarioReactivar}
              onChange={(e) => setComentarioReactivar(e.target.value)}
              placeholder="Motivo de la reactivación..."
              className="text-xs min-h-[70px] resize-none"
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setAcuerdoReactivar(null)}>
              Cancelar
            </Button>
            <Button onClick={confirmarReactivacion} className="bg-amber-600 hover:bg-amber-700">
              Reactivar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}