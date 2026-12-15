import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Plus, Eye, Upload, Ban, RotateCcw, Trash2, RefreshCw, Search, Pencil, FileText, ChevronLeft, ChevronRight, ChartColumn } from 'lucide-react';
import { toast, confirmar } from '@/app/lib/mensajes';
import { AsignadorUsuarios } from './AsignadorUsuarios';
import { IconoTipoUsuario } from '../ui/IconoTipoUsuario';
import { IndicadoresTarea } from './IndicadoresTarea';
import {
  agregarIdentificacionesTarea, createTarea, getBasesByProducto, getGestionesTarea, getTarea, getTareas, getUsuarios,
  quitarIdentificacionTarea, updateTarea,
  type Base, type PerfilUsuario, type Tarea, type TareaCarga, type TareaDetalleFila, type TareaGestion,
} from '../../lib/db';
import { formatearFechaHora, formatearMoneda, mensajeError } from '../../lib/formato';
import { useProductosActivos } from '../../lib/listados';
import { useAuth } from '../../contexts/AuthContext';

const TODOS = '__todos__';

/** Color suave del tipo de contacto de una gestion. */
const COLOR_CODTIPO: Record<string, string> = {
  CD: 'bg-green-100 text-green-800 border-green-200',
  CI: 'bg-yellow-100 text-yellow-800 border-yellow-200',
  NC: 'bg-red-100 text-red-700 border-red-200',
};

const COLOR_SITUACION: Record<string, string> = {
  'En curso': 'bg-green-100 text-green-800',
  Programada: 'bg-sky-100 text-sky-800',
  Finalizada: 'bg-red-100 text-red-700',
  Anulada: 'bg-red-100 text-red-700',
};

/** ISO -> valor de <input type="datetime-local"> en hora local. */
function aLocal(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Identificaciones desde texto libre: una por linea, coma o punto y coma. Ignora la cabecera. */
function leerIdentificaciones(texto: string) {
  return [...new Set(
    texto
      .split(/[\r\n,;\t]+/)
      .map((x) => x.trim().replace(/^"|"$/g, ''))
      .filter((x) => x && !/^identificaci/i.test(x))
  )];
}

function resumenCarga(r: TareaCarga) {
  const partes = [`${r.agregadas} identificación(es) agregada(s)`];
  if (r.repetidas) partes.push(`${r.repetidas} ya estaban en la tarea`);
  if (r.noEncontradas) partes.push(`${r.noEncontradas} no pertenecen a la base (${r.ejemplosNoEncontradas.slice(0, 5).join(', ')}${r.noEncontradas > 5 ? '…' : ''})`);
  return partes.join(' · ');
}

/** Entrada de identificaciones: texto o archivo CSV/TXT (primera columna). */
function EntradaIdentificaciones({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const cantidad = useMemo(() => leerIdentificaciones(valor).length, [valor]);
  const leerArchivo = (f: File | undefined) => {
    if (!f) return;
    const lector = new FileReader();
    lector.onload = () => {
      const filas = String(lector.result ?? '').replace(/^﻿/, '').split(/\r?\n/);
      onChange(filas.map((l) => l.split(/[;,\t]/)[0]).join('\n'));
    };
    lector.readAsText(f);
    if (ref.current) ref.current.value = '';
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium text-slate-600">Identificaciones ({cantidad})</Label>
        <Button type="button" size="sm" className="h-6 text-xs px-2" onClick={() => ref.current?.click()}>
          <Upload className="w-3 h-3 mr-1" /> Cargar archivo
        </Button>
        <input ref={ref} type="file" accept=".csv,.txt" className="hidden" onChange={(e) => leerArchivo(e.target.files?.[0])} />
      </div>
      <Textarea
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Una identificación por línea (o separadas por coma). El archivo usa la primera columna."
        className="min-h-[90px] text-xs border-sky-500 font-mono"
      />
    </div>
  );
}

export function Tareas() {
  const { currentUser } = useAuth();
  const gestor = currentUser?.rol === 'admin' || currentUser?.rol === 'supervisor';
  const productos = useProductosActivos();

  const [filtroProducto, setFiltroProducto] = useState(TODOS);
  const [verAnuladas, setVerAnuladas] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [tareas, setTareas] = useState<Tarea[]>([]);
  const [cargando, setCargando] = useState(false);
  const [usuarios, setUsuarios] = useState<PerfilUsuario[]>([]);

  // Nueva tarea
  const [nuevaAbierta, setNuevaAbierta] = useState(false);
  const [nProducto, setNProducto] = useState('');
  const [nBase, setNBase] = useState('');
  const [nBases, setNBases] = useState<Base[]>([]);
  const [nNombre, setNNombre] = useState('');
  const [nDescripcion, setNDescripcion] = useState('');
  const [nInicio, setNInicio] = useState('');
  const [nFin, setNFin] = useState('');
  const [nUsuarios, setNUsuarios] = useState<string[]>([]);
  const [nIdent, setNIdent] = useState('');
  const [guardando, setGuardando] = useState(false);

  // Detalle
  const [idDetalle, setIdDetalle] = useState<string | null>(null);
  const [idIndicadores, setIdIndicadores] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<{ tarea: Tarea; detalle: TareaDetalleFila[] } | null>(null);
  const [masIdent, setMasIdent] = useState('');
  const [edicion, setEdicion] = useState<{ nombre: string; descripcion: string; inicio: string; fin: string; usuarios: string[] } | null>(null);
  const [verGestion, setVerGestion] = useState<{ fila: TareaDetalleFila; gestiones: TareaGestion[] | null } | null>(null);
  const [filtroDetalle, setFiltroDetalle] = useState<'todas' | 'pendientes' | 'gestionadas'>('todas');

  const cargar = useCallback(async (silencioso = false) => {
    if (!silencioso) setCargando(true);
    try {
      setTareas(await getTareas({ idproducto: filtroProducto === TODOS ? undefined : filtroProducto, anuladas: verAnuladas }));
    } catch (e) {
      if (!silencioso) toast.error(mensajeError(e, 'No se pudieron cargar las tareas'));
    } finally {
      setCargando(false);
    }
  }, [filtroProducto, verAnuladas]);

  useEffect(() => {
    cargar();
    const t = setInterval(() => cargar(true), 60_000);
    return () => clearInterval(t);
  }, [cargar]);

  useEffect(() => {
    if (!gestor) return;
    getUsuarios().then((u) => setUsuarios(u.filter((x) => x.estado === 'activo'))).catch(() => undefined);
  }, [gestor]);

  useEffect(() => {
    setNBase('');
    setNBases([]);
    if (!nProducto) return;
    getBasesByProducto(nProducto).then((b) => setNBases(b.filter((x) => x.estado === 'activo'))).catch(() => undefined);
  }, [nProducto]);

  const cargarDetalle = useCallback(async (id: string) => {
    try {
      setDetalle(await getTarea(id));
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar la tarea'));
      setIdDetalle(null);
    }
  }, []);

  useEffect(() => {
    if (!idDetalle) {
      setDetalle(null);
      setEdicion(null);
      setMasIdent('');
      setFiltroDetalle('todas');
      return;
    }
    cargarDetalle(idDetalle);
  }, [idDetalle, cargarDetalle]);

  const abrirNueva = () => {
    const ahora = new Date();
    ahora.setSeconds(0, 0);
    const fin = new Date(ahora);
    fin.setHours(Math.max(ahora.getHours() + 1, 18), 0);
    setNProducto(filtroProducto === TODOS ? '' : filtroProducto);
    setNNombre('');
    setNDescripcion('');
    setNInicio(aLocal(ahora.toISOString()));
    setNFin(aLocal(fin.toISOString()));
    setNUsuarios([]);
    setNIdent('');
    setNuevaAbierta(true);
  };

  const crear = async () => {
    const identificaciones = leerIdentificaciones(nIdent);
    if (!nProducto || !nBase) return toast.error('Seleccione primero el producto y la base');
    if (!nNombre.trim()) return toast.error('Ingrese el nombre de la tarea');
    if (!nInicio || !nFin || new Date(nFin) <= new Date(nInicio)) return toast.error('La fecha y hora de fin debe ser posterior al inicio');
    if (nUsuarios.length === 0) return toast.error('Asigne al menos un usuario');
    if (identificaciones.length === 0) return toast.error('Cargue al menos una identificación');

    setGuardando(true);
    try {
      const r = await createTarea({
        idproducto: nProducto,
        idbase: nBase,
        nombre: nNombre.trim(),
        descripcion: nDescripcion.trim() || undefined,
        fechainicio: new Date(nInicio).toISOString(),
        fechafin: new Date(nFin).toISOString(),
        usuarios: nUsuarios,
        identificaciones,
      });
      toast.success(`Tarea creada: ${resumenCarga(r)}`);
      setNuevaAbierta(false);
      await cargar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo crear la tarea'));
    } finally {
      setGuardando(false);
    }
  };

  const agregar = async () => {
    if (!detalle) return;
    const identificaciones = leerIdentificaciones(masIdent);
    if (identificaciones.length === 0) return toast.error('Ingrese las identificaciones a agregar');
    setGuardando(true);
    try {
      const r = await agregarIdentificacionesTarea(detalle.tarea.idtarea, identificaciones);
      toast.success(resumenCarga(r));
      setMasIdent('');
      await Promise.all([cargarDetalle(detalle.tarea.idtarea), cargar(true)]);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudieron agregar las identificaciones'));
    } finally {
      setGuardando(false);
    }
  };

  const quitar = async (identificacion: string) => {
    if (!detalle || !(await confirmar(`¿Quitar la identificación ${identificacion} de la tarea?`))) return;
    try {
      await quitarIdentificacionTarea(detalle.tarea.idtarea, identificacion);
      await Promise.all([cargarDetalle(detalle.tarea.idtarea), cargar(true)]);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo quitar la identificación'));
    }
  };

  const guardarEdicion = async () => {
    if (!detalle || !edicion) return;
    if (!edicion.nombre.trim()) return toast.error('Ingrese el nombre de la tarea');
    if (new Date(edicion.fin) <= new Date(edicion.inicio)) return toast.error('La fecha y hora de fin debe ser posterior al inicio');
    if (edicion.usuarios.length === 0) return toast.error('Asigne al menos un usuario');
    setGuardando(true);
    try {
      await updateTarea(detalle.tarea.idtarea, {
        nombre: edicion.nombre.trim(),
        descripcion: edicion.descripcion.trim(),
        fechainicio: new Date(edicion.inicio).toISOString(),
        fechafin: new Date(edicion.fin).toISOString(),
        usuarios: edicion.usuarios,
      });
      toast.success('Tarea actualizada');
      setEdicion(null);
      await Promise.all([cargarDetalle(detalle.tarea.idtarea), cargar(true)]);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo actualizar la tarea'));
    } finally {
      setGuardando(false);
    }
  };

  const cambiarEstado = async (tarea: Tarea) => {
    const anular = tarea.estado === 'activo';
    if (anular && !(await confirmar(`¿Anular la tarea "${tarea.nombre}"? Los usuarios dejarán de verla.`))) return;
    try {
      await updateTarea(tarea.idtarea, { estado: anular ? 'inactivo' : 'activo' });
      toast.success(anular ? 'Tarea anulada' : 'Tarea reactivada');
      await cargar(true);
      if (detalle?.tarea.idtarea === tarea.idtarea) await cargarDetalle(tarea.idtarea);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cambiar el estado de la tarea'));
    }
  };

  const tareasFiltradas = useMemo(() => {
    const b = busqueda.trim().toLowerCase();
    if (!b) return tareas;
    return tareas.filter((t) => [t.nombre, t.base, t.producto, ...t.usuarios.map((u) => u.nombre)].some((x) => x.toLowerCase().includes(b)));
  }, [tareas, busqueda]);

  const filasDetalle = useMemo(() => {
    const filas = detalle?.detalle ?? [];
    if (filtroDetalle === 'pendientes') return filas.filter((f) => !f.ultima_gestion);
    if (filtroDetalle === 'gestionadas') return filas.filter((f) => f.ultima_gestion);
    return filas;
  }, [detalle, filtroDetalle]);

  // Paginacion de la tabla del detalle: 10 por pagina; vuelve a la 1 al cambiar de tarea o filtro.
  const POR_PAGINA = 10;
  const [paginaDetalle, setPaginaDetalle] = useState(1);
  useEffect(() => { setPaginaDetalle(1); }, [idDetalle, filtroDetalle]);
  const totalPaginasDetalle = Math.max(1, Math.ceil(filasDetalle.length / POR_PAGINA));
  const paginaVisible = Math.min(paginaDetalle, totalPaginasDetalle);
  const filasPagina = filasDetalle.slice((paginaVisible - 1) * POR_PAGINA, paginaVisible * POR_PAGINA);

  const t = detalle?.tarea;
  // Las finalizadas y las anuladas solo se consultan.
  const editable = t?.estado === 'activo' && t?.situacion !== 'Finalizada';

  const abrirGestion = async (fila: TareaDetalleFila) => {
    if (!idDetalle) return;
    setVerGestion({ fila, gestiones: null });
    try {
      setVerGestion({ fila, gestiones: await getGestionesTarea(idDetalle, fila.identificacion) });
    } catch (e) {
      setVerGestion(null);
      toast.error(mensajeError(e, 'No se pudo cargar la gestión'));
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-gray-600 text-xs">
        Cree tareas con listas de identificaciones, asígnelas a sus usuarios y defina su ventana de tiempo.
        Los usuarios asignados las gestionan desde el módulo Tareas.
      </p>

      <Card className="border-2 border-sky-400">
        <CardContent className="py-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Producto</Label>
              <Select value={filtroProducto} onValueChange={setFiltroProducto}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todos</SelectItem>
                  {productos.map((p) => <SelectItem key={p.idproducto} value={p.idproducto}>{p.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Buscar</Label>
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
                <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Tarea, base o usuario" className="h-7 text-xs border-sky-500 w-56 pl-7" />
              </div>
            </div>
            {gestor && (
              <label className="flex items-center gap-2 text-xs h-7">
                <Checkbox checked={verAnuladas} onCheckedChange={(v) => setVerAnuladas(!!v)} /> Ver anuladas
              </label>
            )}
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => cargar()} disabled={cargando}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1 ${cargando ? 'animate-spin' : ''}`} /> Actualizar
            </Button>
            {gestor && (
              <Button size="sm" className="h-7 text-xs ml-auto" onClick={abrirNueva}>
                <Plus className="w-3.5 h-3.5 mr-1" /> Nueva Tarea
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="border-2 border-sky-400 bg-gray-50">
        <CardContent className="py-2 px-3 overflow-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-gray-200 text-slate-700">
                {['Tarea', 'Producto', 'Base', 'Inicio', 'Fin', 'Usuarios', 'Avance', 'Situación', 'Acción'].map((h) => (
                  <th key={h} className="text-left px-2 py-1 font-semibold border-r border-gray-300 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tareasFiltradas.length === 0 ? (
                <tr><td colSpan={9} className="text-center py-8 text-gray-500">{cargando ? 'Cargando...' : 'No hay tareas'}</td></tr>
              ) : (
                tareasFiltradas.map((x) => {
                  const avance = x.identificaciones > 0 ? Math.round((x.gestionadas / x.identificaciones) * 100) : 0;
                  return (
                    <tr key={x.idtarea} className="bg-white border-b border-gray-200 hover:bg-sky-50">
                      <td className="px-2 py-1 font-medium">{x.nombre}</td>
                      <td className="px-2 py-1">{x.producto}</td>
                      <td className="px-2 py-1">{x.base}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{formatearFechaHora(x.fechainicio)}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{formatearFechaHora(x.fechafin)}</td>
                      <td className="px-2 py-1 max-w-48 truncate" title={x.usuarios.map((u) => u.nombre).join(', ')}>{x.usuarios.map((u) => u.nombre).join(', ')}</td>
                      <td className="px-2 py-1 min-w-36">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div className="h-full bg-sky-600 rounded-full" style={{ width: `${avance}%` }} />
                          </div>
                          <span className="whitespace-nowrap">{x.gestionadas}/{x.identificaciones}</span>
                        </div>
                      </td>
                      <td className="px-2 py-1"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${COLOR_SITUACION[x.situacion]}`}>{x.situacion}</span></td>
                      <td className="px-2 py-1">
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" className="h-6 w-6" title="Ver detalle" onClick={() => setIdDetalle(x.idtarea)}><Eye className="w-4 h-4 text-sky-600" /></Button>
                          <Button variant="ghost" size="icon" className="h-6 w-6" title="Indicadores" onClick={() => setIdIndicadores(x.idtarea)}><ChartColumn className="w-4 h-4 text-indigo-600" /></Button>
                          {gestor && new Date(x.fechafin) >= new Date() && (
                            <Button variant="ghost" size="icon" className="h-6 w-6" title={x.estado === 'activo' ? 'Anular' : 'Reactivar'} onClick={() => cambiarEstado(x)}>
                              {x.estado === 'activo' ? <Ban className="w-4 h-4 text-red-600" /> : <RotateCcw className="w-4 h-4 text-green-600" />}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Nueva tarea */}
      <Dialog open={nuevaAbierta} onOpenChange={setNuevaAbierta}>
        <DialogContent className="text-xs w-[720px] sm:max-w-[92vw] max-h-[90vh] overflow-y-auto">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>Nueva Tarea</DialogTitle>
            <DialogDescription>Elija primero el producto y la base donde se creará la tarea</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Producto *</Label>
                <Select value={nProducto} onValueChange={setNProducto}>
                  <SelectTrigger className="!h-7 text-xs border-sky-500"><SelectValue placeholder="Seleccione" /></SelectTrigger>
                  <SelectContent>{productos.map((p) => <SelectItem key={p.idproducto} value={p.idproducto}>{p.nombre}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Base *</Label>
                <Select value={nBase} onValueChange={setNBase} disabled={!nProducto}>
                  <SelectTrigger className="!h-7 text-xs border-sky-500"><SelectValue placeholder="Seleccione" /></SelectTrigger>
                  <SelectContent>{nBases.map((b) => <SelectItem key={b.idbase} value={b.idbase}>{b.nombre}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <fieldset disabled={!nBase} className="space-y-3 disabled:opacity-60">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Nombre *</Label>
                <Input value={nNombre} maxLength={200} onChange={(e) => setNNombre(e.target.value)} className="h-7 text-xs border-sky-500" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Descripción</Label>
                <Input value={nDescripcion} onChange={(e) => setNDescripcion(e.target.value)} className="h-7 text-xs border-sky-500" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs font-medium text-slate-600">Inicio (fecha y hora) *</Label>
                  <Input type="datetime-local" value={nInicio} onChange={(e) => setNInicio(e.target.value)} className="h-7 text-xs border-sky-500" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-medium text-slate-600">Fin (fecha y hora) *</Label>
                  <Input type="datetime-local" value={nFin} min={nInicio} onChange={(e) => setNFin(e.target.value)} className="h-7 text-xs border-sky-500" />
                </div>
              </div>
              <AsignadorUsuarios usuarios={usuarios} seleccion={nUsuarios} onChange={setNUsuarios} />
              <EntradaIdentificaciones valor={nIdent} onChange={setNIdent} />
            </fieldset>
            <div className="flex gap-3 pt-1">
              <Button className="flex-1 !h-7" onClick={crear} disabled={guardando || !nBase}>{guardando ? 'Creando...' : 'Crear Tarea'}</Button>
              <Button className="flex-1 !h-7 bg-black hover:bg-gray-800 text-white" onClick={() => setNuevaAbierta(false)}>Cancelar</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Detalle */}
      <Dialog open={!!idDetalle} onOpenChange={(o) => { if (!o) setIdDetalle(null); }}>
        <DialogContent className="text-xs w-[960px] sm:max-w-[94vw] max-h-[92vh] overflow-y-auto">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>{t?.nombre ?? 'Tarea'}</DialogTitle>
            <DialogDescription>{t ? `${t.producto} · ${t.base} · creada por ${t.creadopor}` : 'Cargando...'}</DialogDescription>
          </DialogHeader>
          {t && (
            <div className="space-y-3 min-w-0">
              {edicion ? (
                <div className="p-3 border-2 border-slate-300 rounded-lg space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Nombre</Label>
                      <Input value={edicion.nombre} onChange={(e) => setEdicion({ ...edicion, nombre: e.target.value })} className="h-7 text-xs border-sky-500" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Descripción</Label>
                      <Input value={edicion.descripcion} onChange={(e) => setEdicion({ ...edicion, descripcion: e.target.value })} className="h-7 text-xs border-sky-500" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Inicio</Label>
                      <Input type="datetime-local" value={edicion.inicio} onChange={(e) => setEdicion({ ...edicion, inicio: e.target.value })} className="h-7 text-xs border-sky-500" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Fin</Label>
                      <Input type="datetime-local" value={edicion.fin} onChange={(e) => setEdicion({ ...edicion, fin: e.target.value })} className="h-7 text-xs border-sky-500" />
                    </div>
                  </div>
                  <AsignadorUsuarios usuarios={usuarios} seleccion={edicion.usuarios} onChange={(u) => setEdicion({ ...edicion, usuarios: u })} />
                  <div className="flex gap-2">
                    <Button size="sm" className="h-7 text-xs" onClick={guardarEdicion} disabled={guardando}>Guardar cambios</Button>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEdicion(null)}>Cancelar</Button>
                  </div>
                </div>
              ) : (
                <div className="bg-sky-50 rounded-lg p-3 border-2 border-sky-500 space-y-3">
                  <div className="flex items-start gap-4">
                    <div className="grid grid-cols-4 gap-4 flex-1">
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Situación</div>
                        <span className={`inline-block px-2 py-0.5 rounded-full font-medium ${COLOR_SITUACION[t.situacion]}`}>{t.situacion}</span>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Inicio</div>
                        <div className="font-medium">{formatearFechaHora(t.fechainicio)}</div>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Fin</div>
                        <div className="font-medium">{formatearFechaHora(t.fechafin)}</div>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Avance</div>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 rounded-full bg-slate-200 overflow-hidden">
                            <div className="h-full rounded-full bg-sky-600" style={{ width: `${t.identificaciones ? Math.round((t.gestionadas / t.identificaciones) * 100) : 0}%` }} />
                          </div>
                          <span className="font-medium whitespace-nowrap">{t.gestionadas}/{t.identificaciones}</span>
                        </div>
                      </div>
                    </div>
                    {gestor && editable && (
                      <Button size="sm" className="h-7 text-xs shrink-0" onClick={() => setEdicion({
                        nombre: t.nombre, descripcion: t.descripcion ?? '', inicio: aLocal(t.fechainicio), fin: aLocal(t.fechafin), usuarios: t.usuarios.map((u) => u.id),
                      })}>
                        <Pencil className="w-3.5 h-3.5 mr-1" /> Editar
                      </Button>
                    )}
                  </div>
                  <div className="border-t border-sky-200 pt-2 space-y-1">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500">Usuarios asignados ({t.usuarios.length})</div>
                    <div className="flex flex-wrap gap-1.5">
                      {t.usuarios.length === 0 && <span className="text-slate-400">Sin usuarios</span>}
                      {t.usuarios.map((u) => (
                        <span key={u.id} className="inline-flex items-center gap-1.5 rounded-full bg-white border border-slate-200 pl-0.5 pr-2 py-0.5">
                          <IconoTipoUsuario tipo={usuarios.find((x) => x.id === u.id)?.tipo_usuario} tamano="xs" />
                          {u.nombre}
                        </span>
                      ))}
                    </div>
                  </div>
                  {t.descripcion && (
                    <div className="border-t border-sky-200 pt-2 space-y-1">
                      <div className="text-[10px] uppercase tracking-wide text-slate-500">Descripción</div>
                      <div>{t.descripcion}</div>
                    </div>
                  )}
                </div>
              )}

              {gestor && editable && (
                <div className="p-3 border-2 border-slate-300 rounded-lg space-y-2">
                  <EntradaIdentificaciones valor={masIdent} onChange={setMasIdent} />
                  <Button size="sm" className="h-7 text-xs" onClick={agregar} disabled={guardando}>
                    <Plus className="w-3.5 h-3.5 mr-1" /> Agregar identificaciones
                  </Button>
                </div>
              )}

              <div className="flex items-center gap-2">
                {(['todas', 'pendientes', 'gestionadas'] as const).map((f) => (
                  <Button key={f} size="sm" variant={filtroDetalle === f ? 'default' : 'outline'} className="h-6 text-xs capitalize" onClick={() => setFiltroDetalle(f)}>{f}</Button>
                ))}
                <span className="text-slate-500 ml-auto">Gestionada = gestionada por un usuario asignado dentro de la ventana de la tarea</span>
              </div>

              <div className="border-2 border-slate-300 rounded-lg overflow-auto">
                <table className="w-full text-xs border-collapse table-fixed">
                  {/* Anchos fijos: las columnas no se mueven al cambiar de filtro o de pagina. */}
                  <colgroup>
                    {[96, undefined, 60, 92, 72, 116, 86, 150, 56].map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}
                  </colgroup>
                  <thead className="sticky top-0">
                    <tr className="bg-slate-200 text-slate-700">
                      {['Identificación', 'Nombre', 'Cuentas', 'Deuda', 'Gestiones', 'Última gestión', 'Tipificación', 'Gestionado por', 'Acción'].map((h) => (
                        <th key={h} className="text-left px-2 py-1 font-semibold whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filasDetalle.length === 0 ? (
                      <tr className="h-9 border-b border-transparent"><td colSpan={9} className="text-center text-slate-400">Sin identificaciones</td></tr>
                    ) : filasPagina.map((f) => (
                      <tr key={f.identificacion} className="h-9 border-b border-slate-200 hover:bg-sky-50">
                        <td className="px-2 py-1 font-mono">{f.identificacion}</td>
                        <td className="px-2 py-1"><div className="truncate" title={f.nombrecompleto ?? undefined}>{f.nombrecompleto ?? '-'}</div></td>
                        <td className="px-2 py-1 text-right">{f.cuentas ?? 0}</td>
                        <td className="px-2 py-1 text-right">{formatearMoneda(Number(f.deudatotal ?? 0), 'PEN')}</td>
                        <td className="px-2 py-1 text-right">{f.gestiones}</td>
                        <td className="px-2 py-1 whitespace-nowrap">{f.ultima_gestion ? formatearFechaHora(f.ultima_gestion) : <span className="text-amber-600">Pendiente</span>}</td>
                        <td className="px-2 py-1">{f.ultima_tipificacion ? <span className={`px-2 py-0.5 rounded-md border font-semibold ${COLOR_CODTIPO[f.ultima_tipificacion] ?? 'bg-indigo-100 text-indigo-800 border-indigo-200'}`}>{f.ultima_tipificacion}</span> : '-'}</td>
                        <td className="px-2 py-1"><div className="truncate" title={f.gestionado_por ?? undefined}>{f.gestionado_por ?? '-'}</div></td>
                        <td className="px-2 py-1">
                          <div className="flex gap-1">
                            {f.ultima_gestion ? (
                              // Ya gestionada en la tarea: solo se consulta lo realizado.
                              <Button variant="ghost" size="icon" className="h-6 w-6" title="Detalle de la gestión" onClick={() => abrirGestion(f)}>
                                <FileText className="w-4 h-4 text-sky-700" />
                              </Button>
                            ) : (<>
                            {gestor && editable && (
                              <Button variant="ghost" size="icon" className="h-6 w-6" title="Quitar de la tarea" onClick={() => quitar(f.identificacion)}>
                                <Trash2 className="w-4 h-4 text-red-600" />
                              </Button>
                            )}
                            </>)}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {/* Filas vacias: la tabla siempre ocupa 10 filas y la ventana no cambia de alto. */}
                    {Array.from({ length: POR_PAGINA - Math.max(filasPagina.length, 1) }, (_, i) => (
                      <tr key={`vacia-${i}`} className="h-9 border-b border-transparent" aria-hidden="true"><td colSpan={9} /></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-between items-center">
                <div className="text-slate-600">
                  Página {paginaVisible} de {totalPaginasDetalle} | Total: {filasDetalle.length} registro(s)
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="!h-7 text-xs" disabled={paginaVisible === 1} onClick={() => setPaginaDetalle(paginaVisible - 1)}>
                    <ChevronLeft className="w-4 h-4" /> Anterior
                  </Button>
                  <Button variant="outline" size="sm" className="!h-7 text-xs" disabled={paginaVisible === totalPaginasDetalle} onClick={() => setPaginaDetalle(paginaVisible + 1)}>
                    Siguiente <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Detalle de la gestion realizada en la tarea */}
      <Dialog open={!!verGestion} onOpenChange={(o) => { if (!o) setVerGestion(null); }}>
        <DialogContent className="text-xs w-[720px] sm:max-w-[92vw] max-h-[85vh] overflow-y-auto">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>Gestión realizada en la tarea</DialogTitle>
            <DialogDescription className="sr-only">Gestiones de {verGestion?.fila.identificacion}</DialogDescription>
          </DialogHeader>
          {verGestion && (
            <div className="flex items-center gap-4 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Identificación</div>
                <div className="font-mono text-sm font-semibold">{verGestion.fila.identificacion}</div>
              </div>
              <div className="border-l border-slate-200 pl-4">
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Cliente</div>
                <div className="text-sm font-semibold">{verGestion.fila.nombrecompleto ?? '-'}</div>
              </div>
            </div>
          )}
          {verGestion && (verGestion.gestiones === null ? (
            <div className="py-6 text-center text-slate-500">Cargando...</div>
          ) : verGestion.gestiones.length === 0 ? (
            <div className="py-6 text-center text-slate-500">No hay gestiones dentro de la ventana de la tarea</div>
          ) : (
            <div className="space-y-2">
              <div className="text-slate-500">{verGestion.gestiones.length === 1 ? '1 gestión' : `${verGestion.gestiones.length} gestiones`} de los usuarios asignados dentro de la ventana de la tarea · de la más reciente a la más antigua</div>
              {verGestion.gestiones.map((g, i) => (
                <div key={g.idgestion} className={`rounded-lg border overflow-hidden ${i === 0 ? 'border-sky-400' : 'border-slate-200'}`}>
                  {/* Encabezado: resultado y fecha */}
                  <div className={`flex items-center justify-between gap-2 px-3 py-2 border-b ${i === 0 ? 'bg-sky-50 border-sky-200' : 'bg-slate-50 border-slate-200'}`}>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-md border font-semibold ${COLOR_CODTIPO[g.codtipotipificacion ?? ''] ?? 'bg-indigo-100 text-indigo-800 border-indigo-200'}`}>{g.codtipotipificacion ?? '-'}</span>
                      <span className="text-sm font-semibold text-slate-800">{g.tipificacion}</span>
                      {i === 0 && <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px]">Última</span>}
                    </div>
                    <span className="text-slate-600 whitespace-nowrap font-medium">{formatearFechaHora(g.fechagestion)}</span>
                  </div>

                  <div className="p-3 space-y-3 bg-white">
                    <div className="grid grid-cols-2 gap-x-6">
                      <dl className="grid grid-cols-[110px_1fr] gap-y-1.5">
                        <dt className="text-slate-500">Gestionado por</dt><dd className="font-medium">{g.agente}</dd>
                        <dt className="text-slate-500">Tipo de contacto</dt><dd>{g.tipo_contacto}</dd>
                        <dt className="text-slate-500">Canal</dt><dd>{g.canal}</dd>
                      </dl>
                      <dl className="grid grid-cols-[110px_1fr] gap-y-1.5">
                        <dt className="text-slate-500">Teléfono</dt><dd className="font-mono">{g.telefono ?? '-'}</dd>
                        {/* La gestion abarca todas las cuentas del cliente; la cuenta solo importa en acuerdos y pagos. */}
                        {(g.monto_acuerdo || g.tipo_registro === 'pago' || g.tipo_registro === 'acuerdo') && <><dt className="text-slate-500">Cuenta</dt><dd className="font-mono">{g.cuenta ?? '-'}</dd></>}
                        {g.razon_nopago && <><dt className="text-slate-500">Razón de no pago</dt><dd>{g.razon_nopago}</dd></>}
                      </dl>
                    </div>

                    {g.monto_acuerdo && (
                      <div className="flex items-center gap-6 rounded-md border border-green-200 bg-green-50 px-3 py-2">
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-green-700">Monto del acuerdo</div>
                          <div className="text-sm font-semibold text-green-900">{formatearMoneda(Number(g.monto_acuerdo), 'PEN')}</div>
                        </div>
                        {g.cuotas ? (
                          <div>
                            <div className="text-[10px] uppercase tracking-wide text-green-700">Cuotas</div>
                            <div className="text-sm font-semibold text-green-900">{g.cuotas}</div>
                          </div>
                        ) : null}
                      </div>
                    )}

                    {g.observacion && (
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Observación</div>
                        <div className="whitespace-pre-wrap rounded-md border-l-4 border-slate-300 bg-slate-50 px-3 py-2 text-slate-700">{g.observacion}</div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </DialogContent>
      </Dialog>

      <IndicadoresTarea idtarea={idIndicadores} onClose={() => setIdIndicadores(null)} />
    </div>
  );
}
