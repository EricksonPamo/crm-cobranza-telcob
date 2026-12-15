import { useState } from 'react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import { Card, CardContent } from './ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { FileText, Search, AlertTriangle } from 'lucide-react';
import { toast as notificar } from 'sonner';
import { toast } from '@/app/lib/mensajes';
import {
  ApiError,
  bloquearFicha,
  buscarCuentas,
  liberarBloqueoFicha,
  type CuentaGestion,
  type FichaAbierta,
} from '../lib/db';
import { formatearFecha, formatearFechaHora, mensajeError } from '../lib/formato';

interface Deuda {
  cuenta: string;
  producto: string;
  moneda: string;
  deuda: number;
  fechaCastigo: string;
}

interface Acuerdo {
  cuenta: string;
  tipoAcuerdo: string;
  moneda: string;
  tipificacion: string;
  montoNegociado: number;
  cuotas: number;
  fechaCreacion: string;
}

interface ClienteProducto {
  id: string;
  idcuenta: string;
  producto: string;
  identificacion: string;
  cuenta: string;
  nombreCliente: string;
  deudas: Deuda[];
  acuerdos: Acuerdo[];
  mejorGestion: string;
  ultimaGestion: string;
  estado: 'activo' | 'inactivo';
}

/** Convierte una fila de GET /api/cuentas al formato de tarjeta (y de la Ficha). */
function aClienteProducto(c: CuentaGestion): ClienteProducto {
  const fecha = (v: string | null) => (v ? new Date(v).toLocaleDateString('es-PE') : '');
  const gestion = (f: string | null, r: string | null) =>
    f || r ? [fecha(f), r].filter(Boolean).join(' - ') : 'Sin gestiones';
  return {
    id: c.idcuenta,
    idcuenta: c.idcuenta,
    producto: c.producto,
    identificacion: c.identificacion,
    cuenta: c.cuenta,
    nombreCliente: c.nombrecompleto ?? '',
    deudas: [
      {
        cuenta: c.cuenta,
        producto: c.producto_nombre ?? c.producto,
        moneda: c.moneda ?? 'PEN',
        deuda: Number(c.deudatotal ?? 0),
        fechaCastigo: c.fechacastigo ? c.fechacastigo.slice(0, 10) : '',
      },
    ],
    acuerdos: (c.acuerdos ?? []).map((a) => ({
      cuenta: c.cuenta,
      tipoAcuerdo:
        (a.tipo_acuerdo ?? a.codtipotipificacion ?? '') +
        (a.tipo === 'pre-acuerdo' ? ' (Pre-acuerdo)' : '') +
        (a.vigente ? '' : ` · ${a.estadoacuerdo}`),
      tipificacion: a.tipificacion ?? '',
      moneda: a.moneda ?? c.moneda ?? 'PEN',
      montoNegociado: Number(a.montonegociado ?? 0),
      cuotas: a.cantidadcuotas ?? 0,
      fechaCreacion: formatearFecha(a.fechacreacion),
    })),
    mejorGestion: gestion(c.fecha_mejor_gestion, c.mejor_gestion),
    ultimaGestion: gestion(c.fecha_ultima_gestion, c.ultima_gestion),
    estado: c.estado === 'inactivo' ? 'inactivo' : 'activo',
  };
}

type BuscarPor = 'identificacion' | 'cuenta' | 'nombre' | 'telefono';

export function Clientes() {
  const [buscarPor, setBuscarPor] = useState<BuscarPor>('identificacion');
  const [valorBusqueda, setValorBusqueda] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState<'activo' | 'inactivo'>('activo');
  const [resultados, setResultados] = useState<ClienteProducto[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [cargando, setCargando] = useState(false);

  // Limite de fichas abiertas: el API rechaza abrir una nueva y devuelve las
  // que el usuario tiene tomadas, para que libere una.
  const [dialogoAbierto, setDialogoAbierto] = useState(false);
  const [dialogoMismoCliente, setDialogoMismoCliente] = useState(false);
  const [clientePendiente, setClientePendiente] = useState<ClienteProducto | null>(null);
  const [fichasAbiertas, setFichasAbiertas] = useState<FichaAbierta[]>([]);
  const [maximoFichas, setMaximoFichas] = useState(1);
  const [liberando, setLiberando] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState<string | null>(null);

  const handleBuscar = async () => {
    const valor = valorBusqueda.trim();
    if (!valor) {
      toast.error('Por favor ingrese un valor de búsqueda');
      return;
    }
    if (buscarPor === 'telefono' && !/^\d{9}$/.test(valor)) {
      toast.error('El teléfono debe tener 9 dígitos');
      return;
    }

    setCargando(true);
    try {
      const { datos } = await buscarCuentas({ [buscarPor]: valor, estado: estadoFiltro });
      const filtrados = datos.map(aClienteProducto);
      setResultados(filtrados);
      setHasSearched(true);

      if (filtrados.length === 0) {
        notificar.info('No se encontraron resultados para la búsqueda');
      } else {
        toast.success(`Se encontraron ${filtrados.length} resultado(s)`);
      }
    } catch (e) {
      setResultados([]);
      setHasSearched(true);
      toast.error(mensajeError(e, 'No se pudo realizar la búsqueda'));
    } finally {
      setCargando(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleBuscar();
    }
  };

  const formatCurrency = (value: number, moneda = 'PEN') => {
    try {
      return new Intl.NumberFormat('es-PE', {
        style: 'currency',
        currency: moneda,
        minimumFractionDigits: 2,
      }).format(value);
    } catch {
      return `${moneda} ${value.toFixed(2)}`;
    }
  };

  // La ficha escribe un latido en localStorage mientras esta abierta.
  const verificarFichaActiva = (): boolean => {
    const heartbeat = localStorage.getItem('fichaHeartbeat');
    if (!heartbeat) return false;
    return Date.now() - parseInt(heartbeat) < 3000;
  };

  const handleGestionar = async (cliente: ClienteProducto) => {
    // La misma ficha ya esta abierta en otra pestana de este navegador.
    if (verificarFichaActiva() && sessionStorage.getItem('clienteGestionId') === cliente.id) {
      setDialogoMismoCliente(true);
      return;
    }

    setAbriendo(cliente.id);
    try {
      // El bloqueo evita que dos agentes gestionen la misma cuenta y aplica
      // el maximo de fichas abiertas por usuario del producto.
      await bloquearFicha(cliente.idcuenta);
      abrirFichaGestion(cliente);
    } catch (e) {
      const detalle = e instanceof ApiError ? (e.detalle as { motivo?: string; maximo?: number; abiertas?: FichaAbierta[] }) : null;
      if (e instanceof ApiError && e.status === 409 && detalle?.motivo === 'limite_fichas') {
        setFichasAbiertas(detalle.abiertas ?? []);
        setMaximoFichas(detalle.maximo ?? 1);
        setClientePendiente(cliente);
        setDialogoAbierto(true);
      } else {
        toast.error(mensajeError(e, 'No se pudo abrir la ficha'));
      }
    } finally {
      setAbriendo(null);
    }
  };

  const abrirFichaGestion = (cliente: ClienteProducto) => {
    sessionStorage.setItem('fichaGestionAbierta', 'true');
    sessionStorage.setItem('clienteGestionId', cliente.id);
    // Respaldo por si la ficha se abre sin el parametro idcuenta.
    sessionStorage.setItem('clienteGestion', JSON.stringify(cliente));

    const newWindow = window.open(`/cobranza/ficha?idcuenta=${encodeURIComponent(cliente.idcuenta)}`, '_blank');
    if (!newWindow) {
      liberarBloqueoFicha(cliente.idcuenta).catch(() => undefined);
      toast.error('No se pudo abrir la ficha. Permita ventanas emergentes en su navegador.');
    }
  };

  const liberarFicha = async (ficha: FichaAbierta) => {
    setLiberando(ficha.idcuenta);
    try {
      await liberarBloqueoFicha(ficha.idcuenta);
      // Si esa ficha esta abierta en este navegador, se le pide que se cierre.
      if (sessionStorage.getItem('clienteGestionId') === ficha.idcuenta) {
        localStorage.setItem('cerrarFichaAnterior', Date.now().toString());
      }
      setFichasAbiertas((actuales) => actuales.filter((f) => f.idcuenta !== ficha.idcuenta));
      toast.success(`Ficha de la cuenta ${ficha.cuenta} liberada`);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo liberar la ficha'));
    } finally {
      setLiberando(null);
    }
  };

  const confirmarNuevaFicha = () => {
    const cliente = clientePendiente;
    setDialogoAbierto(false);
    setClientePendiente(null);
    if (cliente) handleGestionar(cliente);
  };

  const cancelarNuevaFicha = () => {
    setDialogoAbierto(false);
    setClientePendiente(null);
    toast.info('Operación cancelada');
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
          <FileText className="w-5 h-5 text-blue-600" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Clientes</h1>
          <p className="text-sm text-gray-600">Búsqueda y gestión de clientes</p>
        </div>
      </div>

      {/* Filtros de búsqueda */}
      <Card className="border-2 border-sky-400 bg-gray-50">
        <CardContent className="pt-6">
          <div className="flex gap-4 items-end">
            {/* Contenedor flex para campos izquierdos */}
            <div className="flex gap-4 items-end flex-1">
              {/* Buscar por */}
              <div className="w-48 space-y-2">
                <Label>Buscar por</Label>
                <Select
                  value={buscarPor}
                  onValueChange={(value: BuscarPor) => {
                    setBuscarPor(value);
                    setValorBusqueda('');
                  }}
                >
                  <SelectTrigger className="!h-7 !py-1 text-xs border-sky-500">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="identificacion">Identificación</SelectItem>
                    <SelectItem value="cuenta">Cuenta</SelectItem>
                    <SelectItem value="nombre">Nombre</SelectItem>
                    <SelectItem value="telefono">Teléfono</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Valor de búsqueda - Reducido 50% */}
              <div className="w-64 space-y-2">
                <Label>Valor</Label>
                <Input
                  value={valorBusqueda}
                  onChange={(e) =>
                    setValorBusqueda(buscarPor === 'telefono' ? e.target.value.replace(/\D/g, '').slice(0, 9) : e.target.value)
                  }
                  inputMode={buscarPor === 'telefono' ? 'numeric' : undefined}
                  onKeyPress={handleKeyPress}
                  placeholder={
                    buscarPor === 'identificacion' ? 'Ingrese identificación' :
                    buscarPor === 'cuenta' ? 'Ingrese número de cuenta' :
                    buscarPor === 'telefono' ? 'Ingrese teléfono (9 dígitos)' :
                    'Ingrese nombre del cliente'
                  }
                  className="h-7 text-xs border-sky-500"
                />
              </div>

              {/* Estado */}
              <div className="w-40 space-y-2">
                <Label>Estado</Label>
                <Select value={estadoFiltro} onValueChange={(value: any) => setEstadoFiltro(value)}>
                  <SelectTrigger className="!h-7 !py-1 text-xs border-sky-500">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="activo">Activo</SelectItem>
                    <SelectItem value="inactivo">Inactivo</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Botón Buscar - Fijo a la derecha */}
            <div className="w-40 shrink-0">
              <Button onClick={handleBuscar} disabled={cargando} className="w-full h-7 text-xs">
                <Search className="w-3 h-3 mr-1" />
                {cargando ? 'Buscando...' : 'Buscar'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Resultados */}
      {hasSearched && (
        <div className="space-y-4">
          {resultados.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-gray-500">
                No se encontraron clientes con los criterios especificados
              </CardContent>
            </Card>
          ) : (
            resultados.map((cliente, index) => (
              <Card key={cliente.id} className="border-2 border-sky-400 max-w-[60%]">
                <CardContent className="p-3">
                  {/* Encabezado de tarjeta */}
                  <div className="mb-2 pb-2 border-b-2 border-gray-300">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-gray-700">tarjeta #{index + 1}</h3>
                      <span className={`px-3 py-1 rounded text-xs font-semibold ${
                        cliente.estado === 'activo'
                          ? 'bg-green-100 text-green-700'
                          : 'bg-gray-100 text-gray-700'
                      }`}>
                        {cliente.estado.toUpperCase()}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Información básica - Columna izquierda */}
                    <div className="lg:col-span-3 space-y-1">
                      <div>
                        <Label className="text-xs font-semibold text-gray-600">Cargue - Producto</Label>
                        <div className="h-7 text-xs mt-1 px-3 py-2 bg-gray-50 border border-gray-300 rounded text-sm">
                          {cliente.producto}
                        </div>
                      </div>
                      <div>
                        <Label className="text-xs font-semibold text-gray-600">Identificación</Label>
                        <div className="h-7 text-xs mt-1 px-3 py-2 bg-gray-50 border border-gray-300 rounded text-sm">
                          {cliente.identificacion}
                        </div>
                      </div>
                      <div>
                        <Label className="text-xs font-semibold text-gray-600">Nombre</Label>
                        <div className="h-7 text-xs mt-1 px-3 py-2 bg-gray-50 border border-gray-300 rounded text-sm">
                          {cliente.nombreCliente}
                        </div>
                      </div>

                      {/* Mejor y última gestión */}
                      <div className="pt-2 space-y-1">
                        <div className="px-2 py-1 bg-blue-50 border border-blue-200 rounded">
                          <div className="text-xs font-semibold text-blue-900">MEJOR GESTIÓN</div>
                          <div className="text-xs text-blue-800">{cliente.mejorGestion}</div>
                        </div>
                        <div className="px-2 py-1 bg-amber-50 border border-amber-200 rounded">
                          <div className="text-xs font-semibold text-amber-900">ÚLTIMA GESTIÓN</div>
                          <div className="text-xs text-amber-800">{cliente.ultimaGestion}</div>
                        </div>
                      </div>
                    </div>

                    {/* Tablas - Columna derecha */}
                    <div className="lg:col-span-9 space-y-2">
                      {/* Tabla DEUDA */}
                      <div>
                        <div className="mb-1">
                          <h4 className="text-sm font-bold text-gray-700">DEUDA</h4>
                        </div>
                        <div className="border-2 border-gray-300 rounded overflow-hidden">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="bg-gray-100 border-b-2 border-gray-300">
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Cuenta</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Producto</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Moneda</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Deuda</th>
                                <th className="px-2 py-1 text-left text-sm font-normal">Fecha Castigo</th>
                              </tr>
                            </thead>
                            <tbody>
                              {cliente.deudas.length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="px-2 py-2 text-center text-gray-500">
                                    Sin deudas registradas
                                  </td>
                                </tr>
                              ) : (
                                cliente.deudas.map((deuda, idx) => (
                                  <tr key={idx} className="border-b border-gray-200 last:border-0">
                                    <td className="px-2 py-1 border-r border-gray-200">{deuda.cuenta}</td>
                                    <td className="px-2 py-1 border-r border-gray-200">{deuda.producto}</td>
                                    <td className="px-2 py-1 border-r border-gray-200">{deuda.moneda}</td>
                                    <td className="px-2 py-1 border-r border-gray-200 text-right font-semibold">{formatCurrency(deuda.deuda, deuda.moneda)}</td>
                                    <td className="px-2 py-1 text-right font-semibold">{deuda.fechaCastigo}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Tabla ACUERDOS */}
                      <div>
                        <div className="mb-1">
                          <h4 className="text-sm font-bold text-gray-700">ACUERDOS</h4>
                        </div>
                        <div className="border-2 border-gray-300 rounded overflow-hidden">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="bg-gray-100 border-b-2 border-gray-300">
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Cuenta</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Tipo Acuerdo</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Tipificación</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Monto Negociado</th>
                                <th className="px-2 py-1 text-left text-sm font-normal border-r border-gray-300">Cuotas</th>
                                <th className="px-2 py-1 text-left text-sm font-normal">Fecha Creación</th>
                              </tr>
                            </thead>
                            <tbody>
                              {cliente.acuerdos.length === 0 ? (
                                <tr>
                                  <td colSpan={6} className="px-2 py-2 text-center text-gray-500">
                                    Sin acuerdos registrados
                                  </td>
                                </tr>
                              ) : (
                                cliente.acuerdos.map((acuerdo, idx) => (
                                  <tr key={idx} className="border-b border-gray-200 last:border-0">
                                    <td className="px-2 py-1 border-r border-gray-200">{acuerdo.cuenta}</td>
                                    <td className="px-2 py-1 border-r border-gray-200">{acuerdo.tipoAcuerdo}</td>
                                    <td className="px-2 py-1 border-r border-gray-200">{acuerdo.tipificacion}</td>
                                    <td className="px-2 py-1 border-r border-gray-200 text-right font-semibold">
                                      {formatCurrency(acuerdo.montoNegociado, acuerdo.moneda)}
                                    </td>
                                    <td className="px-2 py-1 border-r border-gray-200 text-center">{acuerdo.cuotas}</td>
                                    <td className="px-2 py-1 text-center">{acuerdo.fechaCreacion}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Botón GESTIONAR */}
                      <div className="flex justify-end pt-2">
                        <Button
                          onClick={() => handleGestionar(cliente)}
                          disabled={abriendo === cliente.id}
                          className="bg-gray-700 hover:bg-gray-800 h-7 text-xs"
                        >
                          <FileText className="w-3 h-3 mr-1" />
                          {abriendo === cliente.id ? 'Abriendo...' : 'Gestionar'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Diálogo de confirmación para cerrar ficha existente */}
      <Dialog open={dialogoAbierto} onOpenChange={setDialogoAbierto}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="w-5 h-5" />
              Ficha de gestión abierta
            </DialogTitle>
            <DialogDescription className="pt-2">
              Alcanzó el máximo de {maximoFichas} ficha(s) abierta(s). Libere una para abrir la ficha
              {clientePendiente ? ` de ${clientePendiente.nombreCliente || clientePendiente.cuenta}` : ''}.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2 max-h-64 overflow-y-auto">
            {fichasAbiertas.length === 0 ? (
              <p className="text-sm text-gray-600">Ya puede abrir la nueva ficha.</p>
            ) : (
              fichasAbiertas.map((ficha) => (
                <div
                  key={ficha.idcuenta}
                  className="flex items-center justify-between gap-2 px-3 py-2 border border-amber-200 bg-amber-50 rounded"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-800 truncate">{ficha.nombrecompleto || ficha.identificacion}</p>
                    <p className="text-xs text-gray-600">
                      Cuenta {ficha.cuenta} · abierta {formatearFechaHora(ficha.fechacreacion)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs border-amber-400 text-amber-700 hover:bg-amber-100 shrink-0"
                    disabled={liberando === ficha.idcuenta}
                    onClick={() => liberarFicha(ficha)}
                  >
                    {liberando === ficha.idcuenta ? 'Liberando...' : 'Liberar'}
                  </Button>
                </div>
              ))
            )}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={cancelarNuevaFicha}>
              Cancelar
            </Button>
            <Button
              onClick={confirmarNuevaFicha}
              disabled={fichasAbiertas.length >= maximoFichas}
              className="bg-amber-600 hover:bg-amber-700"
            >
              Abrir nueva ficha
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diálogo cuando ya tiene la ficha del mismo cliente abierta */}
      <Dialog open={dialogoMismoCliente} onOpenChange={setDialogoMismoCliente}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-blue-600">
              <FileText className="w-5 h-5" />
              Ficha ya abierta
            </DialogTitle>
            <DialogDescription className="pt-2">
              Ya tiene abierta la ficha de este cliente. Cierre la ficha actual antes de abrirla nuevamente.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setDialogoMismoCliente(false)}>
              Entendido
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}