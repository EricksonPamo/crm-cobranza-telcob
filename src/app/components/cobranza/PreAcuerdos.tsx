import { useState, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { Search, ChevronLeft, ChevronRight, ChevronDown, Handshake } from 'lucide-react';
import { ModalEdicionPreAcuerdo } from './ModalEdicionPreAcuerdo';
import { toast as notificar } from 'sonner';
import { toast } from '@/app/lib/mensajes';
import { getPreAcuerdos, type Acuerdo as AcuerdoApi, type FiltrosAcuerdos } from '../../lib/db';
import { formatearFecha as formatearFechaBase, formatearMoneda as formatearMonedaBase, fechaLocal, mensajeError } from '../../lib/formato';
import { cargarPaginas, useProductosActivos, valoresUnicos } from '../../lib/listados';


// Tipos de datos
interface PreAcuerdo {
  id: string;
  producto: string;
  identificacion: string;
  nombre: string;
  cuenta: string;
  telefono: string;
  tipoContacto: string;
  tipificacion: string;
  montoAcuerdo: number;
  cuotas: number;
  fechaCreacion: string;
  horaCreacion: string;
  agente: string;
  estado: string;
  moneda?: string;
  deudaTotal?: number;
}

interface Cuota {
  nroCuota: string;
  montoCuota: number;
  fechaCompromiso: string;
  pago: number;
  estado: string;
}

interface Reprogramacion {
  nroCuota: string;
  montoCuota: number;
  fechaCompromiso: string;
  pago: number;
  estado: string;
}

interface FiltrosColumna {
  producto: string[];
  identificacion: string;
  nombre: string;
  cuenta: string;
  telefono: string;
  tipoContacto: string[];
  tipificacion: string[];
  fechaCreacion: string[];
  agente: string[];
  estado: string[];
}

/** Fila del API -> fila de la tabla. */
function aPreAcuerdo(a: AcuerdoApi): PreAcuerdo {
  return {
    id: a.idacuerdo,
    producto: a.producto,
    identificacion: a.identificacion,
    nombre: a.nombrecompleto ?? '',
    cuenta: a.cuenta,
    telefono: a.telefono ?? '',
    tipoContacto: a.tipo_contacto,
    tipificacion: a.tipificacion ?? '',
    montoAcuerdo: Number(a.montonegociado),
    cuotas: a.cantidadcuotas,
    fechaCreacion: fechaLocal(new Date(a.fechacreacion)),
    horaCreacion: new Date(a.fechacreacion).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }),
    agente: a.agente,
    estado: a.estadoacuerdo,
    moneda: a.moneda ?? 'PEN',
    deudaTotal: Number(a.deudatotal ?? 0),
  } as PreAcuerdo;
}

export function PreAcuerdos() {
  const [preAcuerdos, setPreAcuerdos] = useState<PreAcuerdo[]>([]);
  const [buscando, setBuscando] = useState(false);
  const productosActivos = useProductosActivos();

  // Estados del formulario de búsqueda (lo que el usuario está editando)
  const [buscarPor, setBuscarPor] = useState('identificacion');
  const [valorBusqueda, setValorBusqueda] = useState('');
  // Desde/Hasta empiezan vacios; la tabla no se llena hasta pulsar Buscar.
  const [fechaDesde, setFechaDesde] = useState('');
  const [fechaHasta, setFechaHasta] = useState('');
  const [productosSeleccionados, setProductosSeleccionados] = useState<string[]>([]);

  // Estados de búsqueda aplicados (lo que se usa para filtrar la tabla)
  const [buscarPorAplicado, setBuscarPorAplicado] = useState('identificacion');
  const [valorBusquedaAplicado, setValorBusquedaAplicado] = useState('');
  const [fechaDesdeAplicado, setFechaDesdeAplicado] = useState('');
  const [fechaHastaAplicado, setFechaHastaAplicado] = useState('');
  const [productosSeleccionadosAplicado, setProductosSeleccionadosAplicado] = useState<string[]>([]);
  const [mostrarResultados, setMostrarResultados] = useState(true); // Mostrar resultados por defecto

  // Estados de filtros de columnas
  const FILTROS_COLUMNA_VACIOS: FiltrosColumna = {
    producto: [],
    identificacion: '',
    nombre: '',
    cuenta: '',
    telefono: '',
    tipoContacto: [],
    tipificacion: [],
    fechaCreacion: [],
    agente: [],
    estado: [],
  };
  const [filtrosColumna, setFiltrosColumna] = useState<FiltrosColumna>(FILTROS_COLUMNA_VACIOS);
  const [busquedaRealizada, setBusquedaRealizada] = useState(false);

  // Estado de paginación
  const [paginaActual, setPaginaActual] = useState(1);
  const registrosPorPagina = 20;

  // Estado para el modal de edición
  const [preAcuerdoSeleccionado, setPreAcuerdoSeleccionado] = useState<PreAcuerdo | null>(null);
  const [modalEdicionAbierto, setModalEdicionAbierto] = useState(false);

  // NOTA: Cuando un pre-acuerdo cambia su estado de "Creado" a "Aprobado" o "Aprobado Excepción",
  // el registro se transfiere automáticamente al módulo de Acuerdos y desaparece de este módulo.

  // Valores de los filtros de columna, sobre lo cargado
  const valoresUnicosProducto = useMemo(() => valoresUnicos(preAcuerdos, (x) => x.producto), [preAcuerdos]);
  const valoresUnicosTipoContacto = useMemo(() => valoresUnicos(preAcuerdos, (x) => x.tipoContacto), [preAcuerdos]);
  const valoresUnicosTipificacion = useMemo(() => valoresUnicos(preAcuerdos, (x) => x.tipificacion), [preAcuerdos]);
  const valoresUnicosFechaCreacion = useMemo(() => valoresUnicos(preAcuerdos, (x) => x.fechaCreacion).reverse(), [preAcuerdos]);
  const valoresUnicosAgente = useMemo(() => valoresUnicos(preAcuerdos, (x) => x.agente), [preAcuerdos]);
  const valoresUnicosEstado = useMemo(() => valoresUnicos(preAcuerdos, (x) => x.estado), [preAcuerdos]);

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
    const filtros: FiltrosAcuerdos = { limit: 500 };
    if (productosSeleccionados.length > 0) filtros.idproducto = productosSeleccionados;
    const valor = valorBusqueda.trim();
    if (buscarPor === 'fechaCreacion') {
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

    setBuscando(true);
    try {
      const { datos, truncado } = await cargarPaginas((cursor) => getPreAcuerdos({ ...filtros, cursor }));
      setPreAcuerdos(datos.map(aPreAcuerdo));
      if (truncado) notificar.info('Se muestran los registros más recientes; acote la búsqueda para ver el resto');
    } catch (e) {
      setPreAcuerdos([]);
      toast.error(mensajeError(e, 'No se pudo realizar la búsqueda'));
    } finally {
      setBuscando(false);
    }
    setBuscarPorAplicado(buscarPor);
    setValorBusquedaAplicado(valorBusqueda);
    setFechaDesdeAplicado(fechaDesde);
    setFechaHastaAplicado(fechaHasta);
    setProductosSeleccionadosAplicado([...productosSeleccionados]);
    setMostrarResultados(true);
    setBusquedaRealizada(true);
    setPaginaActual(1);
  };

  // Al cambiar el tipo de busqueda la tabla vuelve a su estado inicial.
  const cambiarBuscarPor = (valor: string) => {
    setBuscarPor(valor);
    setValorBusqueda('');
    // Las fechas quedan vacias (dd/mm/aaaa) para que el usuario elija el rango.
    setFechaDesde('');
    setFechaHasta('');
    setPreAcuerdos([]);
    setBusquedaRealizada(false);
    setFiltrosColumna(FILTROS_COLUMNA_VACIOS);
    setPaginaActual(1);
  };

  // Al entrar se muestran los registros creados hoy.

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
  const handleFiltroTexto = (columna: 'identificacion' | 'nombre' | 'cuenta' | 'telefono', valor: string) => {
    setFiltrosColumna(prev => ({
      ...prev,
      [columna]: valor,
    }));
    setPaginaActual(1);
  };

  // Filtrar pre-acuerdos - Usa los estados APLICADOS (no los del formulario)
  const preAcuerdosFiltrados = useMemo(() => {
    let resultados = preAcuerdos;

    // Aplicar filtros de columna (Select con arrays)
    if (filtrosColumna.producto.length > 0) {
      resultados = resultados.filter(p => filtrosColumna.producto.includes(p.producto));
    }
    if (filtrosColumna.tipoContacto.length > 0) {
      resultados = resultados.filter(p => filtrosColumna.tipoContacto.includes(p.tipoContacto));
    }
    if (filtrosColumna.tipificacion.length > 0) {
      resultados = resultados.filter(p => filtrosColumna.tipificacion.includes(p.tipificacion));
    }
    if (filtrosColumna.fechaCreacion.length > 0) {
      resultados = resultados.filter(p => filtrosColumna.fechaCreacion.includes(p.fechaCreacion));
    }
    if (filtrosColumna.agente.length > 0) {
      resultados = resultados.filter(p => filtrosColumna.agente.includes(p.agente));
    }
    if (filtrosColumna.estado.length > 0) {
      resultados = resultados.filter(p => filtrosColumna.estado.includes(p.estado));
    }

    // Aplicar filtros de columna (Textbox con strings)
    if (filtrosColumna.identificacion) {
      const filtro = filtrosColumna.identificacion.toLowerCase();
      resultados = resultados.filter(p => p.identificacion.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.nombre) {
      const filtro = filtrosColumna.nombre.toLowerCase();
      resultados = resultados.filter(p => p.nombre.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.cuenta) {
      const filtro = filtrosColumna.cuenta.toLowerCase();
      resultados = resultados.filter(p => p.cuenta.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.telefono) {
      const filtro = filtrosColumna.telefono.toLowerCase();
      resultados = resultados.filter(p => p.telefono.toLowerCase().includes(filtro));
    }

    return resultados;
  }, [preAcuerdos, filtrosColumna]);

  // Calcular paginación
  const totalPaginas = Math.ceil(preAcuerdosFiltrados.length / registrosPorPagina);
  const indiceInicio = (paginaActual - 1) * registrosPorPagina;
  const indiceFin = indiceInicio + registrosPorPagina;
  const preAcuerdosPaginados = preAcuerdosFiltrados.slice(indiceInicio, indiceFin);

  // Formatear moneda y fecha
  const formatearMoneda = (valor: number, moneda = 'PEN') => formatearMonedaBase(valor, moneda);
  const formatearFecha = (fecha: string) => formatearFechaBase(fecha);

  // Función para abrir el modal de edición
  const abrirEdicionPreAcuerdo = (preAcuerdo: PreAcuerdo) => {
    setPreAcuerdoSeleccionado(preAcuerdo);
    setModalEdicionAbierto(true);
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

            {/* Valor - Solo mostrar cuando NO es fechaCreacion */}
            {buscarPor !== 'fechaCreacion' && (
              <div className="w-60">
                <Label htmlFor="valor-busqueda">Valor</Label>
                <Input
                  id="valor-busqueda"
                  placeholder="Ingrese el valor a buscar..."
                  value={valorBusqueda}
                  onChange={(e) => setValorBusqueda(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleBuscar();
                    }
                  }}
                  className="h-7 text-xs border-sky-500"
                />
              </div>
            )}

            {/* Fechas - Mostrar cuando es fechaCreacion */}
            {buscarPor === 'fechaCreacion' && (
              <>
                <div className="w-40">
                  <Label htmlFor="fecha-desde">Desde</Label>
                  <Input
                    id="fecha-desde"
                    type="date"
                    max={fechaHasta || fechaLocal()}
                    value={fechaDesde}
                    onChange={(e) => setFechaDesde(e.target.value)}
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
                {preAcuerdosFiltrados.length} registro(s) encontrado(s)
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
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-32">
                      <div className="space-y-1">
                        <div>Cuenta</div>
                        <Input
                          value={filtrosColumna.cuenta}
                          onChange={(e) => handleFiltroTexto('cuenta', e.target.value)}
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
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-40">
                      <div className="space-y-1">
                        <div>Fecha Creación</div>
                        <Select
                          value={filtrosColumna.fechaCreacion[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('fechaCreacion', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosFechaCreacion.map(valor => (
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
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-28">
                      <div className="space-y-1">
                        <div>Estado</div>
                        <Select
                          value={filtrosColumna.estado[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('estado', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosEstado.map(valor => (
                              <SelectItem key={valor} value={valor}>{valor}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-20">
                      Acciones
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preAcuerdosPaginados.map((preAcuerdo, index) => (
                    <tr
                      key={preAcuerdo.id}
                      className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}
                    >
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.producto}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.identificacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs" title={preAcuerdo.nombre}>
                        <div className="truncate cursor-help">
                          {preAcuerdo.nombre}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.cuenta}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.telefono}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.tipoContacto}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.tipificacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs text-right">
                        <div className="truncate">
                          {formatearMoneda(preAcuerdo.montoAcuerdo, preAcuerdo.moneda)}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs text-center">
                        <div className="truncate">
                          {preAcuerdo.cuotas}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {formatearFecha(preAcuerdo.fechaCreacion)} {preAcuerdo.horaCreacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.agente}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {preAcuerdo.estado}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => abrirEdicionPreAcuerdo(preAcuerdo)}
                          title="Gestionar pre-acuerdo"
                          className="h-8 w-8 p-0 bg-green-100 text-green-700 ring-green-200 hover:bg-green-200 hover:text-green-800 hover:ring-green-300"
                        >
                          <Handshake className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {preAcuerdosPaginados.length === 0 && (
                <div className="text-center py-8 text-gray-500">
                  {busquedaRealizada
                    ? 'No se encontraron pre-acuerdos con los criterios especificados'
                    : 'Realice una búsqueda para ver resultados'}
                </div>
              )}
            </div>

            {/* Paginación - Siempre visible */}
            <div className="flex justify-between items-center mt-2 pt-2 border-t">
              <div className="text-sm text-gray-600">
                Página {paginaActual} de {totalPaginas || 1} | Total: {preAcuerdosFiltrados.length} registro(s)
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

      {/* Modal de edición */}
      <ModalEdicionPreAcuerdo
        open={modalEdicionAbierto}
        onOpenChange={setModalEdicionAbierto}
        idacuerdo={preAcuerdoSeleccionado?.id ?? null}
        onActualizado={handleBuscar}
      />
    </div>
  );
}