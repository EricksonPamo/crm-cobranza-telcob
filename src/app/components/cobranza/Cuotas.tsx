import { useState, useMemo, useEffect } from 'react';

// Obtener fecha actual en formato YYYY-MM-DD
const obtenerFechaActual = () => {
  const hoy = new Date();
  const year = hoy.getFullYear();
  const month = String(hoy.getMonth() + 1).padStart(2, '0');
  const day = String(hoy.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';
import { Search, ChevronLeft, ChevronRight, ChevronDown, Pencil } from 'lucide-react';
import { ModalEdicionCuota } from './ModalEdicionCuota';
import { toast as notificar } from 'sonner';
import { toast } from '@/app/lib/mensajes';
import { getCuotas, type Cuota as CuotaApi } from '../../lib/db';
import { formatearFecha as formatearFechaBase, formatearMoneda as formatearMonedaBase, mensajeError } from '../../lib/formato';
import { cargarPaginas, useProductosActivos, valoresUnicos } from '../../lib/listados';

// Tipos de datos
interface Cuota {
  id: string;
  idacuerdo: string;
  producto: string;
  identificacion: string;
  nombre: string;
  cuenta: string;
  tipoContacto: string;
  tipificacion: string;
  cuota: string;
  monto: number;
  fechaVencimiento: string;
  agente: string;
  estado: string;
  // Datos adicionales del acuerdo
  moneda?: string;
  deudaTotal?: number;
  fechaCreacion?: string;
  montoAcuerdo?: number;
  totalCuotas?: number;
}

interface FiltrosColumna {
  producto: string[];
  identificacion: string;
  nombre: string;
  cuenta: string;
  tipoContacto: string[];
  tipificacion: string[];
  fechaVencimiento: string[];
  agente: string[];
  estado: string[];
}

/** Fila del API -> fila de la tabla. */
function aCuota(c: CuotaApi): Cuota {
  return {
    id: c.idcuota,
    idacuerdo: c.idacuerdo,
    producto: c.producto,
    identificacion: c.identificacion,
    nombre: c.nombrecompleto ?? '',
    cuenta: c.cuenta,
    tipoContacto: c.tipo_contacto,
    tipificacion: c.tipificacion ?? '',
    cuota: c.nrocuota,
    monto: Number(c.montocuota),
    fechaVencimiento: c.fechacompromiso,
    agente: c.agente,
    estado: c.estadocuota,
    moneda: c.moneda ?? 'PEN',
    deudaTotal: Number(c.deudatotal ?? 0),
    fechaCreacion: c.fechacreacion,
    montoAcuerdo: Number(c.montonegociado),
    totalCuotas: c.cantidadcuotas,
  };
}

export function Cuotas() {
  const [cuotas, setCuotas] = useState<Cuota[]>([]);
  const [buscando, setBuscando] = useState(false);
  const productosActivos = useProductosActivos();

  // Estados del formulario de búsqueda (lo que el usuario está editando)
  const fechaActual = obtenerFechaActual();
  const [fechaDesde, setFechaDesde] = useState(fechaActual);
  const [fechaHasta, setFechaHasta] = useState(fechaActual);
  const [productosSeleccionados, setProductosSeleccionados] = useState<string[]>([]);

  // Estados de búsqueda aplicados (lo que se usa para filtrar la tabla)
  const [fechaDesdeAplicado, setFechaDesdeAplicado] = useState(fechaActual);
  const [fechaHastaAplicado, setFechaHastaAplicado] = useState(fechaActual);
  const [productosSeleccionadosAplicado, setProductosSeleccionadosAplicado] = useState<string[]>([]);
  const [mostrarResultados, setMostrarResultados] = useState(true); // Mostrar resultados por defecto

  // Estados de filtros de columnas
  const [filtrosColumna, setFiltrosColumna] = useState<FiltrosColumna>({
    producto: [],
    identificacion: '',
    nombre: '',
    cuenta: '',
    tipoContacto: [],
    tipificacion: [],
    fechaVencimiento: [],
    agente: [],
    estado: [],
  });

  // Estado de paginación
  const [paginaActual, setPaginaActual] = useState(1);
  const registrosPorPagina = 20;

  // Estado para el modal de edición
  const [cuotaSeleccionada, setCuotaSeleccionada] = useState<Cuota | null>(null);
  const [modalEdicionAbierto, setModalEdicionAbierto] = useState(false);

  // NOTA: Este módulo muestra las cuotas de los acuerdos aprobados.
  // Los registros se generan automáticamente según el número de cuotas definido en cada acuerdo.

  // Valores de los filtros de columna, sobre lo cargado
  const valoresUnicosProducto = useMemo(() => valoresUnicos(cuotas, (c) => c.producto), [cuotas]);
  const valoresUnicosTipoContacto = useMemo(() => valoresUnicos(cuotas, (c) => c.tipoContacto), [cuotas]);
  const valoresUnicosTipificacion = useMemo(() => valoresUnicos(cuotas, (c) => c.tipificacion), [cuotas]);
  const valoresUnicosFechaVencimiento = useMemo(() => valoresUnicos(cuotas, (c) => c.fechaVencimiento), [cuotas]);
  const valoresUnicosAgente = useMemo(() => valoresUnicos(cuotas, (c) => c.agente), [cuotas]);
  const valoresUnicosEstado = useMemo(() => valoresUnicos(cuotas, (c) => c.estado), [cuotas]);

  // Manejar selección de productos (simular multi-select básico)
  const toggleProducto = (producto: string) => {
    setProductosSeleccionados(prev =>
      prev.includes(producto)
        ? prev.filter(p => p !== producto)
        : [...prev, producto]
    );
  };

  // Función de búsqueda: cuotas de acuerdos por fecha de vencimiento y producto
  const handleBuscar = async () => {
    if (!fechaDesde && !fechaHasta && productosSeleccionados.length === 0) {
      toast.error('Indique un rango de fechas o seleccione productos');
      return;
    }
    if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
      toast.error('La fecha desde no puede ser mayor que la fecha hasta');
      return;
    }

    setBuscando(true);
    try {
      const { datos, truncado } = await cargarPaginas((cursor) =>
        getCuotas({
          tipo: 'acuerdo',
          desde: fechaDesde || undefined,
          hasta: fechaHasta || undefined,
          idproducto: productosSeleccionados.length > 0 ? productosSeleccionados : undefined,
          limit: 500,
          cursor,
        })
      );
      setCuotas(datos.map(aCuota));
      if (truncado) notificar.info('Se muestran las primeras cuotas por vencimiento; acote la búsqueda para ver el resto');
    } catch (e) {
      setCuotas([]);
      toast.error(mensajeError(e, 'No se pudo realizar la búsqueda'));
    } finally {
      setBuscando(false);
    }
    setFechaDesdeAplicado(fechaDesde);
    setFechaHastaAplicado(fechaHasta);
    setProductosSeleccionadosAplicado([...productosSeleccionados]);
    setMostrarResultados(true);
    setPaginaActual(1);
  };

  // Al entrar se muestran las cuotas que vencen hoy.
  useEffect(() => {
    handleBuscar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
  const handleFiltroTexto = (columna: 'identificacion' | 'nombre' | 'cuenta', valor: string) => {
    setFiltrosColumna(prev => ({
      ...prev,
      [columna]: valor,
    }));
    setPaginaActual(1);
  };

  // Filtrar cuotas - Usa los estados APLICADOS (no los del formulario)
  const cuotasFiltradas = useMemo(() => {
    let resultados = cuotas;

    // Aplicar filtros de columna (Select con arrays)
    if (filtrosColumna.producto.length > 0) {
      resultados = resultados.filter(c => filtrosColumna.producto.includes(c.producto));
    }
    if (filtrosColumna.tipoContacto.length > 0) {
      resultados = resultados.filter(c => filtrosColumna.tipoContacto.includes(c.tipoContacto));
    }
    if (filtrosColumna.tipificacion.length > 0) {
      resultados = resultados.filter(c => filtrosColumna.tipificacion.includes(c.tipificacion));
    }
    if (filtrosColumna.fechaVencimiento.length > 0) {
      resultados = resultados.filter(c => filtrosColumna.fechaVencimiento.includes(c.fechaVencimiento));
    }
    if (filtrosColumna.agente.length > 0) {
      resultados = resultados.filter(c => filtrosColumna.agente.includes(c.agente));
    }
    if (filtrosColumna.estado.length > 0) {
      resultados = resultados.filter(c => filtrosColumna.estado.includes(c.estado));
    }

    // Aplicar filtros de columna (Textbox con strings)
    if (filtrosColumna.identificacion) {
      const filtro = filtrosColumna.identificacion.toLowerCase();
      resultados = resultados.filter(c => c.identificacion.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.nombre) {
      const filtro = filtrosColumna.nombre.toLowerCase();
      resultados = resultados.filter(c => c.nombre.toLowerCase().includes(filtro));
    }
    if (filtrosColumna.cuenta) {
      const filtro = filtrosColumna.cuenta.toLowerCase();
      resultados = resultados.filter(c => c.cuenta.toLowerCase().includes(filtro));
    }

    return resultados;
  }, [cuotas, filtrosColumna]);

  // Calcular paginación
  const totalPaginas = Math.ceil(cuotasFiltradas.length / registrosPorPagina);
  const indiceInicio = (paginaActual - 1) * registrosPorPagina;
  const indiceFin = indiceInicio + registrosPorPagina;
  const cuotasPaginadas = cuotasFiltradas.slice(indiceInicio, indiceFin);

  // Formatear moneda y fecha
  const formatearMoneda = (valor: number, moneda = 'PEN') => formatearMonedaBase(valor, moneda);
  const formatearFecha = (fecha: string) => formatearFechaBase(fecha);

  // Función para abrir el modal de edición
  const abrirEdicionCuota = (cuota: Cuota) => {
    setCuotaSeleccionada(cuota);
    setModalEdicionAbierto(true);
  };

  return (
    <div className="space-y-2">
      {/* Formulario de búsqueda */}
      <Card className="border-2 border-sky-400">
        <CardContent className="py-3">
          <div className="flex flex-wrap gap-2 items-end">
            {/* Buscar por (fijo en Fecha Vencimiento) */}
            <div className="w-48">
              <Label htmlFor="buscar-por">Buscar por</Label>
              <Input
                id="buscar-por"
                value="Fecha Vencimiento"
                readOnly
                className="bg-gray-50 h-7 text-xs border-sky-500"
              />
            </div>

            {/* Rango de fechas */}
            <div className="w-40">
              <Label htmlFor="fecha-desde">Desde</Label>
              <Input
                id="fecha-desde"
                type="date"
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
                value={fechaHasta}
                onChange={(e) => setFechaHasta(e.target.value)}
                className="h-7 text-xs border-sky-500"
              />
            </div>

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
                {cuotasFiltradas.length} registro(s) encontrado(s)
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
                      Cuota
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-20">
                      Monto
                    </th>
                    <th className="border border-sky-500 px-2 py-1.5 text-center text-sm font-bold text-slate-700 w-32">
                      <div className="space-y-1">
                        <div>Fecha Vencimiento</div>
                        <Select
                          value={filtrosColumna.fechaVencimiento[0] || '__todos__'}
                          onValueChange={(valor) => toggleFiltroColumna('fechaVencimiento', valor)}
                        >
                          <SelectTrigger className="!h-7 !py-1 text-xs bg-white">
                            <SelectValue placeholder="Filtrar..." />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__todos__">Todos</SelectItem>
                            {valoresUnicosFechaVencimiento.map(valor => (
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
                      Acción
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cuotasPaginadas.map((cuota, index) => (
                    <tr
                      key={cuota.id}
                      className={`${index % 2 === 0 ? 'bg-white' : 'bg-gray-100'} hover:bg-gray-200 transition-colors`}
                    >
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {cuota.producto}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {cuota.identificacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs" title={cuota.nombre}>
                        <div className="truncate cursor-help">
                          {cuota.nombre}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {cuota.cuenta}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {cuota.tipoContacto}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {cuota.tipificacion}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs text-center">
                        <div className="truncate">
                          {cuota.cuota}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs text-right">
                        <div className="truncate">
                          {formatearMoneda(cuota.monto, cuota.moneda)}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {formatearFecha(cuota.fechaVencimiento)}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          {cuota.agente}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs">
                        <div className="truncate">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                            cuota.estado === 'Pagado'
                              ? 'bg-green-100 text-green-800 border border-green-200'
                              : cuota.estado === 'Parcial'
                                ? 'bg-yellow-100 text-yellow-800 border border-yellow-200'
                                : 'bg-red-100 text-red-800 border border-red-200'
                          }`}>
                            {cuota.estado}
                          </span>
                        </div>
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-xs text-center">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => abrirEdicionCuota(cuota)}
                          className="h-8 w-8 p-0"
                        >
                          <Pencil className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {cuotasPaginadas.length === 0 && (
                <div className="text-center py-8 text-gray-500">
                  No se encontraron cuotas con los criterios especificados
                </div>
              )}
            </div>

            {/* Paginación - Siempre visible */}
            <div className="flex justify-between items-center mt-2 pt-2 border-t">
              <div className="text-sm text-gray-600">
                Página {paginaActual} de {totalPaginas || 1} | Total: {cuotasFiltradas.length} registro(s)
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
      <ModalEdicionCuota
        open={modalEdicionAbierto}
        onOpenChange={setModalEdicionAbierto}
        idacuerdo={cuotaSeleccionada?.idacuerdo ?? null}
        idcuota={cuotaSeleccionada?.id ?? null}
        onActualizado={handleBuscar}
      />
    </div>
  );
}