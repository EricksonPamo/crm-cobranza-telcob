import { useState, useMemo } from 'react';
import { toast as notificar } from 'sonner';
import { toast } from '@/app/lib/mensajes';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Search, ChevronLeft, ChevronRight, ChevronDown, Eye, FileText, Phone, CalendarClock, UserRound, HandCoins, Package, Database } from 'lucide-react';
import { getGestiones, type FiltrosGestiones, type Gestion as GestionApi } from '../../lib/db';
import { formatearFecha as formatearFechaBase, formatearMoneda as formatearMonedaBase, fechaLocal, mensajeError } from '../../lib/formato';
import { cargarPaginas, useProductosActivos, valoresUnicos } from '../../lib/listados';

// Tipos de datos
interface Gestion {
  id: string;
  moneda: string;
  hora: string;
  tipoRegistro: string;
  codtipo: string;
  base: string;
  producto: string;
  identificacion: string;
  cuenta: string;
  nombre: string;
  telefono: string;
  tipoContacto: string;
  tipificacion: string;
  montoAcuerdo: number;
  cuotas: number;
  observacion: string;
  fechaGestion: string;
  agente: string;
}

interface FiltrosColumna {
  producto: string[];
  identificacion: string;
  nombre: string;
  telefono: string;
  tipoContacto: string[];
  tipificacion: string[];
  fechaGestion: string[];
  agente: string[];
}

const ETIQUETA_REGISTRO: Record<string, string> = {
  gestion: '',
  acuerdo: 'Acuerdo',
  pago: 'Pago',
  reprogramacion: 'Reprogramación',
  cambio_estado: 'Cambio de estado',
};

/** Colores suaves del resultado de la gestion, por codigo de tipificacion. */
const COLOR_CODTIPO: Record<string, string> = {
  CD: 'bg-green-100 text-green-700 border-green-200',
  CI: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  NC: 'bg-red-100 text-red-700 border-red-200',
};
/** Tipificaciones de acuerdo (promesa, convenio, preacuerdo, pago): son por cuenta. */
const CODTIPO_POR_CUENTA = ['PP', 'CV', 'PA', 'PG'];
const COLOR_CODTIPO_OTRO = 'bg-indigo-100 text-indigo-700 border-indigo-200';

function iniciales(nombre: string): string {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
}

/** Fila del API -> fila de la tabla. */
function aGestion(g: GestionApi): Gestion {
  const fecha = new Date(g.fechagestion);
  return {
    id: g.idgestion,
    producto: g.producto,
    identificacion: g.identificacion,
    cuenta: g.cuenta ?? '',
    nombre: g.nombrecompleto ?? '',
    telefono: g.telefono ?? '',
    tipoContacto: g.tipo_contacto,
    tipificacion: [g.tipificacion, ETIQUETA_REGISTRO[g.tipo_registro]].filter(Boolean).join(' · '),
    montoAcuerdo: Number(g.monto_acuerdo ?? 0),
    cuotas: g.cuotas ?? 0,
    observacion: g.observacion ?? '',
    fechaGestion: fechaLocal(fecha),
    hora: fecha.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
    agente: g.agente,
    moneda: 'PEN',
    tipoRegistro: g.tipo_registro,
    codtipo: g.codtipotipificacion ?? '',
    base: g.base ?? '',
  };
}

export function Gestiones() {
  // Estados de búsqueda
  const [buscarPor, setBuscarPor] = useState('identificacion');
  const [valorBusqueda, setValorBusqueda] = useState('');
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [productosSeleccionados, setProductosSeleccionados] = useState<string[]>([]);
  const [mostrarResultados, setMostrarResultados] = useState(true);
  const [busquedaRealizada, setBusquedaRealizada] = useState(false);
  const [gestiones, setGestiones] = useState<Gestion[]>([]);
  const [buscando, setBuscando] = useState(false);
  const productosActivos = useProductosActivos();

  // Estados de filtros de columnas
  const FILTROS_COLUMNA_VACIOS: FiltrosColumna = {
    producto: [],
    identificacion: '',
    nombre: '',
    telefono: '',
    tipoContacto: [],
    tipificacion: [],
    fechaGestion: [],
    agente: [],
  };
  const [filtrosColumna, setFiltrosColumna] = useState<FiltrosColumna>(FILTROS_COLUMNA_VACIOS);

  // Estado de paginación
  const [paginaActual, setPaginaActual] = useState(1);
  const registrosPorPagina = 20;

  // Estado para el modal de detalle
  const [gestionSeleccionada, setGestionSeleccionada] = useState<Gestion | null>(null);
  const [modalDetalleAbierto, setModalDetalleAbierto] = useState(false);

  // Valores de los filtros de columna, sobre lo cargado
  const valoresUnicosProducto = useMemo(() => valoresUnicos(gestiones, (g) => g.producto), [gestiones]);
  const valoresUnicosTipoContacto = useMemo(() => valoresUnicos(gestiones, (g) => g.tipoContacto), [gestiones]);
  const valoresUnicosTipificacion = useMemo(() => valoresUnicos(gestiones, (g) => g.tipificacion), [gestiones]);
  const valoresUnicosFechaGestion = useMemo(() => valoresUnicos(gestiones, (g) => g.fechaGestion).reverse(), [gestiones]);
  const valoresUnicosAgente = useMemo(() => valoresUnicos(gestiones, (g) => g.agente), [gestiones]);

  // Manejar selección de productos (simular multi-select básico)
  const toggleProducto = (producto: string) => {
    setProductosSeleccionados(prev =>
      prev.includes(producto)
        ? prev.filter(p => p !== producto)
        : [...prev, producto]
    );
  };

  // Función de búsqueda: los criterios principales van al servidor
  const handleBuscar = async () => {
    const filtros: FiltrosGestiones = { limit: 500 };
    if (productosSeleccionados.length > 0) filtros.idproducto = productosSeleccionados;
    const valor = valorBusqueda.trim();
    if (buscarPor === 'fechaCreacion') {
      // Rango Desde/Hasta (ambos incluidos); con solo uno, el rango queda abierto.
      if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
        toast.error('La fecha desde no puede ser mayor que la fecha hasta');
        return;
      }
      if ((fechaDesde && fechaDesde > fechaLocal()) || (fechaHasta && fechaHasta > fechaLocal())) {
        toast.error('Las fechas no pueden ser posteriores a hoy');
        return;
      }
      if (fechaDesde) filtros.desde = fechaDesde;
      if (fechaHasta) filtros.hasta = fechaHasta;
    } else if (valor) {
      if (buscarPor === 'telefono' && !/^\d{9}$/.test(valor)) {
        toast.error('El teléfono debe tener 9 dígitos');
        return;
      }
      (filtros as Record<string, unknown>)[buscarPor] = valor;
    }
    if (Object.keys(filtros).length === 1) {
      toast.error('Ingrese un valor de búsqueda, un rango de fechas o seleccione productos');
      return;
    }

    setBuscando(true);
    try {
      const { datos, truncado } = await cargarPaginas((cursor) => getGestiones({ ...filtros, cursor } as FiltrosGestiones));
      setGestiones(datos.map(aGestion));
      if (truncado) notificar.info('Se muestran las gestiones más recientes; acote la búsqueda para ver el resto');
      else if (datos.length === 0) toast.info('No se encontraron gestiones');
    } catch (e) {
      setGestiones([]);
      toast.error(mensajeError(e, 'No se pudo realizar la búsqueda'));
    } finally {
      setBuscando(false);
    }
    setMostrarResultados(true);
    setBusquedaRealizada(true);
    setPaginaActual(1);
  };

  // Al cambiar el tipo de busqueda la tabla vuelve a su estado inicial.
  const cambiarBuscarPor = (valor: string) => {
    setBuscarPor(valor);
    setValorBusqueda('');
    setFechaDesde('');
    setFechaHasta('');
    setGestiones([]);
    setBusquedaRealizada(false);
    setFiltrosColumna(FILTROS_COLUMNA_VACIOS);
    setPaginaActual(1);
  };

  // Aplicar filtros de columna para selects
  const toggleFiltroColumna = (columna: keyof FiltrosColumna, valor: string) => {
    setFiltrosColumna(prev => {
      if (valor === '__todos__') {
        return {
          ...prev,
          [columna]: [],
        };
      }
      return {
        ...prev,
        [columna]: [valor],
      };
    });
    setPaginaActual(1);
  };

  // Manejar cambio en filtros de texto
  const handleFiltroTexto = (columna: 'identificacion' | 'nombre' | 'telefono', valor: string) => {
    setFiltrosColumna(prev => ({
      ...prev,
      [columna]: valor,
    }));
    setPaginaActual(1);
  };

  // Filtrar gestiones
  const gestionesFiltradas = useMemo(() => {
    // Si no se ha realizado búsqueda, retornar array vacío
    if (!busquedaRealizada) {
      return [];
    }

    let resultados = gestiones;

    // Aplicar filtros de columna (Select con arrays)
    if (filtrosColumna.producto.length > 0) {
      resultados = resultados.filter(g => filtrosColumna.producto.includes(g.producto));
    }
    if (filtrosColumna.tipoContacto.length > 0) {
      resultados = resultados.filter(g => filtrosColumna.tipoContacto.includes(g.tipoContacto));
    }
    if (filtrosColumna.tipificacion.length > 0) {
      resultados = resultados.filter(g => filtrosColumna.tipificacion.includes(g.tipificacion));
    }
    if (filtrosColumna.fechaGestion.length > 0) {
      resultados = resultados.filter(g => filtrosColumna.fechaGestion.includes(g.fechaGestion));
    }
    if (filtrosColumna.agente.length > 0) {
      resultados = resultados.filter(g => filtrosColumna.agente.includes(g.agente));
    }

    // Aplicar filtros de columna (Textbox con strings)
    if (filtrosColumna.identificacion) {
      const filtro = filtrosColumna.identificacion.toLowerCase();
      resultados = resultados.filter(g => g.identificacion.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.nombre) {
      const filtro = filtrosColumna.nombre.toLowerCase();
      resultados = resultados.filter(g => g.nombre.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.telefono) {
      const filtro = filtrosColumna.telefono.toLowerCase();
      resultados = resultados.filter(g => g.telefono.toLowerCase().includes(filtro));
    }

    return resultados;
  }, [busquedaRealizada, gestiones, filtrosColumna]);

  // Calcular paginación
  const totalPaginas = Math.ceil(gestionesFiltradas.length / registrosPorPagina);
  const indiceInicio = (paginaActual - 1) * registrosPorPagina;
  const indiceFin = indiceInicio + registrosPorPagina;
  const gestionesPaginadas = gestionesFiltradas.slice(indiceInicio, indiceFin);

  // Formatear moneda y fecha
  const formatearMoneda = (valor: number, moneda = 'PEN') => formatearMonedaBase(valor, moneda);
  const formatearFecha = (fecha: string) => formatearFechaBase(fecha);

  // Función para abrir el modal de detalle
  const abrirDetalleGestion = (gestion: Gestion) => {
    setGestionSeleccionada(gestion);
    setModalDetalleAbierto(true);
  };

  return (
    <div className="space-y-2">
      {/* Formulario de búsqueda */}
      <Card className="border-2 border-sky-400">
        <CardContent className="py-3">
          <div className="flex flex-wrap gap-2 items-end">
            {/* Buscar por */}
            <div className="w-48">
              <Label htmlFor="buscar-por">Buscar por</Label>
              <Select value={buscarPor} onValueChange={cambiarBuscarPor}>
                <SelectTrigger id="buscar-por" className="!h-7 !py-1 text-xs border-sky-500">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="identificacion">Identificación</SelectItem>
                  <SelectItem value="cuenta">Cuenta</SelectItem>
                  <SelectItem value="nombre">Nombre</SelectItem>
                  <SelectItem value="telefono">Teléfono</SelectItem>
                  <SelectItem value="fechaCreacion">Fecha Creación</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Valor: texto, o rango Desde/Hasta cuando se busca por fecha */}
            {buscarPor !== 'fechaCreacion' ? (
              <div className="w-60">
                <Label htmlFor="valor-busqueda">Valor</Label>
                <Input
                  id="valor-busqueda"
                  placeholder="Ingrese el valor a buscar..."
                  value={valorBusqueda}
                  onChange={(e) => setValorBusqueda(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleBuscar(); }}
                  className="h-7 text-xs border-sky-500"
                />
              </div>
            ) : (
              <>
                <div className="w-40">
                  <Label htmlFor="fecha-desde">Desde</Label>
                  <Input
                    id="fecha-desde"
                    type="date"
                    max={fechaHasta || fechaLocal()}
                    value={fechaDesde}
                    onChange={(e) => setFechaDesde(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleBuscar(); }}
                    className="h-7 text-xs border-sky-500"
                  />
                </div>
                <div className="w-40">
                  <Label htmlFor="fecha-hasta">Hasta</Label>
                  <Input
                    id="fecha-hasta"
                    type="date"
                    min={fechaDesde || undefined}
                    max={fechaLocal()}
                    value={fechaHasta}
                    onChange={(e) => setFechaHasta(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleBuscar(); }}
                    className="h-7 text-xs border-sky-500"
                  />
                </div>
              </>
            )}

            {/* Espaciador flexible */}
            <div className="flex-1"></div>

            {/* Producto (Multi-select) */}
            <div className="w-64">
              <Label>Producto</Label>
              <div className="relative">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="w-full justify-between font-normal h-7 text-xs border-sky-500">
                      {productosSeleccionados.length === 0
                        ? 'Seleccione productos...'
                        : `${productosSeleccionados.length} seleccionado(s)`}
                      <ChevronDown className="h-4 w-4 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-full p-0" align="start">
                    <div className="max-h-60 overflow-y-auto p-1">
                      {productosActivos.map(producto => (
                        <div
                          key={producto.idproducto}
                          className="flex items-center px-2 py-0.5.5 cursor-pointer hover:bg-gray-100 rounded-sm"
                          onClick={() => toggleProducto(producto.idproducto)}
                        >
                          <input
                            type="checkbox"
                            checked={productosSeleccionados.includes(producto.idproducto)}
                            onChange={() => {}}
                            className="mr-2"
                          />
                          <span className="text-sm">{producto.nombre}</span>
                        </div>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {/* Botón Buscar */}
            <div className="w-32">
              <Button size="sm" onClick={handleBuscar} disabled={buscando} className="w-full h-7 text-xs px-3">
                <Search className="w-3 h-3 mr-1" />
                {buscando ? 'Buscando...' : 'Buscar'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Tabla de resultados */}
      {mostrarResultados && (
        <Card className="border-2 border-sky-400 bg-gray-50">
          <CardContent className="py-2 px-3">
            <div className="flex justify-end items-center mb-1">
              <span className="text-sm text-gray-600">
                {gestionesFiltradas.length} registro(s) encontrado(s)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse table-fixed">
                <thead>
                  <tr className="bg-gray-200">
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-36">
                      <div className="space-y-1">
                        <div>Producto</div>
                        <Select
                          value={filtrosColumna.producto[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('producto', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosProducto.map(valor => (
                              <SelectItem key={valor} value={valor}>{valor}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-28">
                      <div className="space-y-1">
                        <div>Identificación</div>
                        <Input
                          value={filtrosColumna.identificacion}
                          onChange={(e) => handleFiltroTexto('identificacion', e.target.value)}
                          placeholder="Filtrar..."
                          className="h-7 text-xs bg-white px-2 py-0.5"
                        />
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-[130px]">
                      <div className="space-y-1">
                        <div>Nombre</div>
                        <Input
                          value={filtrosColumna.nombre}
                          onChange={(e) => handleFiltroTexto('nombre', e.target.value)}
                          placeholder="Filtrar..."
                          className="h-7 text-xs bg-white px-2 py-0.5"
                        />
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-28">
                      <div className="space-y-1">
                        <div>Teléfono</div>
                        <Input
                          value={filtrosColumna.telefono}
                          onChange={(e) => handleFiltroTexto('telefono', e.target.value)}
                          placeholder="Filtrar..."
                          className="h-7 text-xs bg-white px-2 py-0.5"
                        />
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-28">
                      <div className="space-y-1">
                        <div>Tipo Contacto</div>
                        <Select
                          value={filtrosColumna.tipoContacto[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('tipoContacto', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosTipoContacto.map(valor => (
                              <SelectItem key={valor} value={valor}>{valor}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-36">
                      <div className="space-y-1">
                        <div>Tipificación</div>
                        <Select
                          value={filtrosColumna.tipificacion[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('tipificacion', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosTipificacion.map(valor => (
                              <SelectItem key={valor} value={valor}>{valor}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-20">
                      Monto Acuerdo
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-[60px]">
                      Cuotas
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-[100px]">
                      Observación
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-40">
                      <div className="space-y-1">
                        <div>Fecha Gestión</div>
                        <Select
                          value={filtrosColumna.fechaGestion[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('fechaGestion', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosFechaGestion.map(valor => (
                              <SelectItem key={valor} value={valor}>{formatearFecha(valor)}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-32">
                      <div className="space-y-1">
                        <div>Agente</div>
                        <Select
                          value={filtrosColumna.agente[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('agente', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosAgente.map(valor => (
                              <SelectItem key={valor} value={valor}>{valor}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-20">
                      Acción
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {gestionesPaginadas.map((gestion, index) => (
                    <tr
                      key={gestion.id}
                      className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}
                    >
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {gestion.producto}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs">
                        <div className="truncate">
                          {gestion.identificacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs" title={gestion.nombre}>
                        <div className="truncate cursor-help">
                          {gestion.nombre}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs">
                        <div className="truncate">
                          {gestion.telefono}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs">
                        <div className="truncate">
                          {gestion.tipoContacto}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs">
                        <div className="truncate">
                          {gestion.tipificacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs text-right">
                        <div className="truncate">
                          {gestion.montoAcuerdo > 0 ? formatearMoneda(gestion.montoAcuerdo, gestion.moneda) : '-'}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs text-center">
                        <div className="truncate">
                          {gestion.cuotas > 0 ? gestion.cuotas : '-'}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs" title={gestion.observacion}>
                        <div className="truncate cursor-help">
                          {gestion.observacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs">
                        <div className="truncate">
                          {formatearFecha(gestion.fechaGestion)} {gestion.hora}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs">
                        <div className="truncate">
                          {gestion.agente}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-0.5 text-xs text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => abrirDetalleGestion(gestion)}
                          title="Ver detalle de la gestión"
                          className="h-8 w-8 p-0 bg-sky-100 text-sky-700 ring-sky-200 hover:bg-sky-200 hover:text-sky-800 hover:ring-sky-300"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {gestionesPaginadas.length === 0 && (
                <div className="text-center py-8 text-gray-500">
                  {!busquedaRealizada
                    ? 'Realice una búsqueda para ver resultados'
                    : 'No se encontraron gestiones con los criterios especificados'}
                </div>
              )}
            </div>

            {/* Paginación - Siempre visible */}
            <div className="flex justify-between items-center mt-2 pt-2 border-t">
              <div className="text-sm text-gray-600">
                Página {paginaActual} de {totalPaginas || 1} | Total: {gestionesFiltradas.length} registro(s)
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPaginaActual(prev => Math.max(1, prev - 1))}
                  disabled={paginaActual === 1 || totalPaginas === 0}
                  className="!h-7"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Anterior
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPaginaActual(prev => Math.min(totalPaginas || 1, prev + 1))}
                  disabled={paginaActual === totalPaginas || totalPaginas === 0}
                  className="!h-7"
                >
                  Siguiente
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Modal de detalle */}
      <Dialog open={modalDetalleAbierto} onOpenChange={setModalDetalleAbierto}>
        <DialogContent
          className="text-xs sm:max-w-3xl w-full max-h-[90vh] overflow-y-auto bg-gradient-to-br from-slate-50 to-white"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle className="text-lg font-bold text-slate-700">Detalle de Gestión</DialogTitle>
            <DialogDescription className="text-sm text-slate-500">
              Información completa de la gestión realizada
            </DialogDescription>
          </DialogHeader>
          <div>
            {gestionSeleccionada && (
              <div className="space-y-3 px-1">
                {/* Cliente */}
                <div className="flex items-center gap-3">
                  <div className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-sky-200 to-indigo-200 text-indigo-800 font-bold text-sm flex items-center justify-center">
                    {iniciales(gestionSeleccionada.nombre)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-slate-800 truncate" title={gestionSeleccionada.nombre}>{gestionSeleccionada.nombre || 'Sin nombre'}</p>
                    <p className="text-xs text-slate-500">ID {gestionSeleccionada.identificacion}</p>
                    {/* Solo los acuerdos son por cuenta; las demas gestiones son por todas las cuentas del cliente. */}
                    {CODTIPO_POR_CUENTA.includes(gestionSeleccionada.codtipo) && gestionSeleccionada.cuenta && (
                      <p className="text-xs text-slate-500">Cuenta {gestionSeleccionada.cuenta}</p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 min-w-0 max-w-[55%]">
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] max-w-full text-slate-600">
                      <Package className="w-3 h-3 shrink-0" />
                      <span className="text-slate-400 shrink-0">Producto:</span>
                      <span className="font-medium truncate" title={gestionSeleccionada.producto}>{gestionSeleccionada.producto}</span>
                    </span>
                    {gestionSeleccionada.base && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] max-w-full text-sky-700">
                        <Database className="w-3 h-3 shrink-0" />
                        <span className="text-sky-500 shrink-0">Base:</span>
                        <span className="font-medium truncate" title={gestionSeleccionada.base}>{gestionSeleccionada.base}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Resultado */}
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1.5">Resultado</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${COLOR_CODTIPO[gestionSeleccionada.codtipo] ?? COLOR_CODTIPO_OTRO}`}>
                      {gestionSeleccionada.tipoContacto}
                    </span>
                    <span className="text-sm font-medium text-slate-700">{gestionSeleccionada.tipificacion}</span>
                  </div>
                </div>

                {/* Datos */}
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { icono: Phone, titulo: 'Teléfono', valor: gestionSeleccionada.telefono || '-', color: 'text-sky-600 bg-sky-50' },
                    { icono: CalendarClock, titulo: 'Fecha de gestión', valor: `${formatearFecha(gestionSeleccionada.fechaGestion)} ${gestionSeleccionada.hora}`, color: 'text-violet-600 bg-violet-50' },
                    { icono: UserRound, titulo: 'Agente', valor: gestionSeleccionada.agente || '-', color: 'text-amber-600 bg-amber-50' },
                    {
                      icono: HandCoins,
                      titulo: 'Acuerdo',
                      valor: gestionSeleccionada.montoAcuerdo > 0
                        ? `${formatearMoneda(gestionSeleccionada.montoAcuerdo, gestionSeleccionada.moneda)}${gestionSeleccionada.cuotas > 0 ? ` · ${gestionSeleccionada.cuotas} cuota(s)` : ''}`
                        : 'Sin acuerdo',
                      color: 'text-emerald-600 bg-emerald-50',
                    },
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

                {/* Observación */}
                <div className="rounded-xl bg-slate-50 border-l-4 border-sky-300 px-3 py-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1 flex items-center gap-1">
                    <FileText className="w-3 h-3" />
                    Observación
                  </p>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                    {gestionSeleccionada.observacion || 'Sin observación'}
                  </p>
                </div>

                {/* Botón cerrar */}
                <div className="flex justify-end pt-2 border-t border-slate-200">
                  <Button onClick={() => setModalDetalleAbierto(false)} className="px-6 h-7 bg-black text-white hover:bg-gray-800">
                    CERRAR
                  </Button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}