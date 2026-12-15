import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { UsersRound, Plus, Pencil, History, Power, PowerOff, Search } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import {
  asignarSegmentoUsuario, createSegmento, getBasesByProducto, getHistorialSegmentoUsuario, getSegmentos, getUsuariosSegmento, updateSegmento,
  ROLES_SEGMENTO_POR_TIPO, type Base, type RolSegmento, type Segmento, type UsuarioSegmento, type UsuarioSegmentoHistorial,
} from '../../lib/db';
import { useProductosActivos } from '../../lib/listados';
import { IconoTipoUsuario } from '../ui/IconoTipoUsuario';
import { formatearFechaHora, mensajeError } from '../../lib/formato';

const SIN_SEGMENTO = '__ninguno__';
const COLOR_ROL: Record<RolSegmento, string> = {
  Asesor: 'bg-green-100 text-green-800',
  Apoyo: 'bg-teal-100 text-teal-800',
  Supervisor: 'bg-blue-100 text-blue-800',
  Jefatura: 'bg-amber-100 text-amber-800',
};
const FIN = { cambio: 'Cambio de segmento', retirado: 'Retirado', base_inactiva: 'Base inactivada' } as const;
const rolPorDefecto = (tipo: string): RolSegmento => (tipo === 'Supervisor' ? 'Supervisor' : 'Asesor');
function EtiquetaRol({ rol }: { rol: RolSegmento | null }) {
  if (!rol) return <span className="text-slate-400">-</span>;
  return <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${COLOR_ROL[rol]}`}>{rol}</span>;
}
const TODOS = '__todos__';

export function SegmentoUsuario() {
  // Filtro: los segmentos son de un producto y una base.
  const productos = useProductosActivos();
  const [idproducto, setIdproducto] = useState('');
  const [idbase, setIdbase] = useState('');
  const [bases, setBases] = useState<Base[]>([]);
  const [segmentos, setSegmentos] = useState<Segmento[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioSegmento[]>([]);
  const [busqueda, setBusqueda] = useState('');

  // Catalogo
  const [segForm, setSegForm] = useState<{ id: string | null; nombre: string; descripcion: string } | null>(null);
  // Asignacion
  const [asignando, setAsignando] = useState<UsuarioSegmento | null>(null);
  const [nuevoSegmento, setNuevoSegmento] = useState(SIN_SEGMENTO);
  const [motivo, setMotivo] = useState('');
  const [rolSegmento, setRolSegmento] = useState<RolSegmento>('Asesor');
  // Historial
  const [historialDe, setHistorialDe] = useState<UsuarioSegmento | null>(null);
  const [historial, setHistorial] = useState<UsuarioSegmentoHistorial[]>([]);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      // Sin producto y base elegidos no se muestra ningun segmento.
      const [s, u] = await Promise.all([
        idproducto && idbase ? getSegmentos(true, { idproducto, idbase }) : Promise.resolve([] as Segmento[]),
        getUsuariosSegmento(),
      ]);
      setSegmentos(s);
      setUsuarios(u);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudieron cargar los segmentos'));
    }
  }, [idproducto, idbase]);

  useEffect(() => {
    setIdbase('');
    setBases([]);
    if (idproducto) getBasesByProducto(idproducto).then((b) => setBases(b.filter((x) => x.estado === 'activo'))).catch(() => undefined);
  }, [idproducto]);

  const nombreProducto = productos.find((p) => p.idproducto === idproducto)?.nombre ?? '';
  const nombreBase = bases.find((b) => b.idbase === idbase)?.nombre ?? '';

  useEffect(() => {
    cargar();
  }, [cargar]);

  useEffect(() => {
    if (!historialDe) return;
    getHistorialSegmentoUsuario(historialDe.idusuario).then(setHistorial).catch((e) => toast.error(mensajeError(e, 'No se pudo cargar el historial')));
  }, [historialDe]);

  const activos = segmentos.filter((s) => s.estado === 'activo');
  const usuariosFiltrados = useMemo(() => {
    const b = busqueda.trim().toLowerCase();
    return b ? usuarios.filter((u) => [u.nombre_completo, u.username, u.segmento ?? '', u.tipo_usuario].some((x) => x.toLowerCase().includes(b))) : usuarios;
  }, [usuarios, busqueda]);

  const guardarSegmento = async () => {
    if (!segForm) return;
    if (!segForm.nombre.trim()) return toast.error('Ingrese el nombre del segmento');
    if (!segForm.id && (!idproducto || !idbase)) return toast.warning('Seleccione el producto y la base del segmento.');
    setGuardando(true);
    try {
      if (segForm.id) await updateSegmento(segForm.id, { nombre: segForm.nombre.trim(), descripcion: segForm.descripcion });
      else await createSegmento({ nombre: segForm.nombre.trim(), descripcion: segForm.descripcion.trim() || undefined, idproducto, idbase });
      toast.success(segForm.id ? 'Segmento actualizado' : 'Segmento creado');
      setSegForm(null);
      await cargar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo guardar el segmento'));
    } finally {
      setGuardando(false);
    }
  };

  const toggleSegmento = async (s: Segmento) => {
    try {
      await updateSegmento(s.idsegmento, { estado: s.estado === 'activo' ? 'inactivo' : 'activo' });
      await cargar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cambiar el estado del segmento'));
    }
  };

  const nuevoSegmentoForm = () => {
    if (!idproducto || !idbase) {
      toast.warning('Seleccione primero el producto y la base: el segmento nuevo queda asociado a ellos.', { titulo: 'Falta producto y base' });
      return;
    }
    setSegForm({ id: null, nombre: '', descripcion: '' });
  };

  const abrirAsignacion = (u: UsuarioSegmento) => {
    if (!idproducto || !idbase) {
      toast.warning('Seleccione primero el producto y la base para ver sus segmentos.', { titulo: 'Falta producto y base' });
      return;
    }
    setAsignando(u);
    // Solo se preselecciona el segmento actual si es de la base elegida.
    setNuevoSegmento(u.idsegmento && segmentos.some((s) => s.idsegmento === u.idsegmento) ? u.idsegmento : '');
    setRolSegmento(u.rolsegmento ?? rolPorDefecto(u.tipo_usuario));
    setMotivo('');
  };

  const asignar = async () => {
    if (!asignando) return;
    if (!nuevoSegmento) return toast.warning('Seleccione el nuevo segmento o "Sin segmento" para retirarlo.', { titulo: 'Falta el segmento' });
    const destino = nuevoSegmento === SIN_SEGMENTO ? null : nuevoSegmento;
    const rol = destino ? rolSegmento : null;
    if (destino === asignando.idsegmento && rol === asignando.rolsegmento) return toast.error('El usuario ya está en ese segmento con ese rol');
    if (!motivo.trim()) return toast.error('Indique el motivo del cambio');
    setGuardando(true);
    try {
      await asignarSegmentoUsuario(asignando.idusuario, { idsegmento: destino, rolsegmento: rol, motivo: motivo.trim() });
      toast.success(destino ? 'Segmento asignado' : 'Segmento retirado');
      setAsignando(null);
      await cargar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo asignar el segmento'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card className="border-2 border-sky-400 bg-gray-50 max-w-[90%] mx-auto">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
            <UsersRound className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <CardTitle>Segmento por Usuario</CardTitle>
            <CardDescription>Asesores y supervisores: un segmento por usuario, con el rol que desempeña en él; todo cambio queda en su historial</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Producto</Label>
            <Select value={idproducto || TODOS} onValueChange={(v) => setIdproducto(v === TODOS ? '' : v)}>
              <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue placeholder="Todos" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todos</SelectItem>
                {productos.map((p) => <SelectItem key={p.idproducto} value={p.idproducto}>{p.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Base</Label>
            <Select value={idbase || TODOS} onValueChange={(v) => setIdbase(v === TODOS ? '' : v)} disabled={!idproducto}>
              <SelectTrigger className="!h-7 text-xs border-sky-500 w-56"><SelectValue placeholder="Todas" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todas</SelectItem>
                {bases.map((b) => <SelectItem key={b.idbase} value={b.idbase}>{b.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
        {/* Catalogo */}
        <div className="p-3 border-2 border-slate-300 rounded-lg bg-white space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700">Segmentos</h3>
            <Button size="sm" className="h-7 text-xs" onClick={nuevoSegmentoForm}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Nuevo
            </Button>
          </div>
          <table className="w-full border-collapse">
            <thead><tr className="bg-slate-200">
              {['Segmento', 'Usuarios', 'Cartera', ''].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
            </tr></thead>
            <tbody>
              {segmentos.length === 0 ? (
                <tr><td colSpan={4} className="text-center py-4 text-slate-400">{idbase ? 'La base no tiene segmentos' : 'Seleccione el producto y la base'}</td></tr>
              ) : segmentos.map((s) => (
                <tr key={s.idsegmento} className={`border-b border-slate-200 ${s.estado !== 'activo' ? 'text-slate-400' : ''}`}>
                  <td className="px-2 py-1" title={s.descripcion ?? ''}>{s.nombre}{s.estado !== 'activo' && ' (inactivo)'}</td>
                  <td className="px-2 py-1 text-right">{s.usuarios}</td>
                  <td className="px-2 py-1 text-right">{s.identificaciones}</td>
                  <td className="px-2 py-1 text-right whitespace-nowrap">
                    <Button variant="ghost" size="icon" className="h-6 w-6" title="Editar" onClick={() => setSegForm({ id: s.idsegmento, nombre: s.nombre, descripcion: s.descripcion ?? '' })}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" title={s.estado === 'activo' ? 'Desactivar' : 'Activar'} onClick={() => toggleSegmento(s)}>
                      {s.estado === 'activo' ? <PowerOff className="w-3.5 h-3.5 text-red-600" /> : <Power className="w-3.5 h-3.5 text-green-600" />}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Usuarios */}
        <div className="xl:col-span-2 p-3 border-2 border-slate-300 rounded-lg bg-white space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-700">Usuarios</h3>
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar usuario o segmento" className="h-7 text-xs border-sky-500 w-56 pl-7" />
            </div>
          </div>
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full border-collapse">
              <thead className="sticky top-0"><tr className="bg-slate-200">
                {['Usuario', 'Perfil', 'Segmento vigente', 'Rol en segmento', 'Desde', 'Motivo', 'Cambios', 'Acción'].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
              </tr></thead>
              <tbody>
                {usuariosFiltrados.map((u) => (
                  <tr key={u.idusuario} className="border-b border-slate-200 hover:bg-sky-50">
                    <td className="px-2 py-1"><div className="flex items-center gap-2"><IconoTipoUsuario tipo={u.tipo_usuario} /><div><div className="font-medium">{u.nombre_completo}</div><div className="text-[10px] text-slate-400">{u.username}</div></div></div></td>
                    <td className="px-2 py-1">{u.tipo_usuario}</td>
                    <td className="px-2 py-1">{u.segmento ? <><span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">{u.segmento}</span>{u.segmento_base && <div className="text-[10px] text-slate-400 mt-0.5">{u.segmento_base}</div>}</> : <span className="text-slate-400">Sin segmento</span>}</td>
                    <td className="px-2 py-1"><EtiquetaRol rol={u.rolsegmento} /></td>
                    <td className="px-2 py-1 whitespace-nowrap">{u.fechainicio ? formatearFechaHora(u.fechainicio) : '-'}</td>
                    <td className="px-2 py-1 max-w-40 truncate" title={u.motivo ?? ''}>{u.motivo ?? '-'}</td>
                    <td className="px-2 py-1 text-right">{u.cambios}</td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      <Button variant="ghost" size="icon" className="h-6 w-6" title="Cambiar segmento o rol" onClick={() => abrirAsignacion(u)}><Pencil className="w-3.5 h-3.5 text-sky-600" /></Button>
                      <Button variant="ghost" size="icon" className="h-6 w-6" title="Historial" onClick={() => setHistorialDe(u)} disabled={u.cambios === 0}><History className="w-3.5 h-3.5 text-purple-600" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      </CardContent>

      {/* Crear / editar segmento */}
      <Dialog open={!!segForm} onOpenChange={(o) => { if (!o) setSegForm(null); }}>
        <DialogContent className="text-xs max-w-md">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>{segForm?.id ? 'Editar Segmento' : 'Nuevo Segmento'}</DialogTitle>
            <DialogDescription>Lo comparten la segmentación de cartera y la de usuarios de la base</DialogDescription>
          </DialogHeader>
          {segForm && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">Producto</Label>
                  <Input value={segForm.id ? (segmentos.find((s) => s.idsegmento === segForm.id)?.producto ?? '-') : nombreProducto} disabled className="h-7 text-xs" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Base</Label>
                  <Input value={segForm.id ? (segmentos.find((s) => s.idsegmento === segForm.id)?.base ?? '-') : nombreBase} disabled className="h-7 text-xs" />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Nombre *</Label>
                <Input value={segForm.nombre} maxLength={100} onChange={(e) => setSegForm({ ...segForm, nombre: e.target.value })} className="h-7 text-xs border-sky-500" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Descripción</Label>
                <Input value={segForm.descripcion} onChange={(e) => setSegForm({ ...segForm, descripcion: e.target.value })} className="h-7 text-xs border-sky-500" />
              </div>
              <div className="flex gap-3 pt-2">
                <Button className="flex-1 !h-7" onClick={guardarSegmento} disabled={guardando}>Guardar</Button>
                <Button className="flex-1 !h-7 bg-black hover:bg-gray-800 text-white" onClick={() => setSegForm(null)}>Cancelar</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Asignar segmento */}
      <Dialog open={!!asignando} onOpenChange={(o) => { if (!o) setAsignando(null); }}>
        <DialogContent className="text-xs sm:max-w-xl">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-1 border-b border-sky-200">
            <DialogTitle>Cambiar segmento o rol</DialogTitle>
            <DialogDescription className="sr-only">Asignar segmento y rol a {asignando?.nombre_completo}</DialogDescription>
          </DialogHeader>
          {asignando && (
            <div className="space-y-3">
              {/* Usuario */}
              <div className="flex items-center gap-3">
                <IconoTipoUsuario tipo={asignando.tipo_usuario} tamano="md" />
                <div>
                  <div className="text-sm font-semibold text-slate-800">{asignando.nombre_completo}</div>
                  <div className="text-slate-500">{asignando.tipo_usuario} · {asignando.username}</div>
                </div>
              </div>

              {/* Actual / Nuevo */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Actual</div>
                  <div className="space-y-0.5">
                    <div className="text-slate-500">Base</div>
                    <div className="font-medium">{asignando.segmento_base ?? '-'}</div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-slate-500">Segmento</div>
                    {asignando.segmento
                      ? <span className="inline-block px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">{asignando.segmento}</span>
                      : <span className="text-slate-400">Sin segmento</span>}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-slate-500">Rol</div>
                    <EtiquetaRol rol={asignando.rolsegmento} />
                  </div>
                </div>

                <div className="rounded-md border border-sky-300 bg-sky-50/50 p-3 space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">Nuevo</div>
                  <div className="space-y-0.5">
                    <div className="text-slate-500">Base</div>
                    {nombreBase ? <div className="font-medium">{nombreBase}</div> : <div className="text-amber-700">Seleccione el producto y la base</div>}
                  </div>
                  <div className="space-y-0.5">
                    <Label className="text-xs font-normal text-slate-500">Segmento</Label>
                    <Select value={nuevoSegmento} onValueChange={setNuevoSegmento} disabled={!idbase}>
                      <SelectTrigger className="!h-7 text-xs border-sky-500 bg-white"><SelectValue placeholder="Seleccione el segmento" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SIN_SEGMENTO}>Sin segmento (retirar)</SelectItem>
                        {activos.map((s) => <SelectItem key={s.idsegmento} value={s.idsegmento}>{s.nombre}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  {nuevoSegmento !== SIN_SEGMENTO && (
                    <div className="space-y-0.5">
                      <Label className="text-xs font-normal text-slate-500">Rol</Label>
                      <Select value={rolSegmento} onValueChange={(v) => setRolSegmento(v as RolSegmento)}>
                        <SelectTrigger className="!h-7 text-xs border-sky-500 bg-white"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {(ROLES_SEGMENTO_POR_TIPO[asignando.tipo_usuario] ?? []).map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Motivo del cambio (obligatorio)</Label>
                <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} className="min-h-[60px] text-xs border-sky-500" />
              </div>
              <div className="flex gap-3">
                <Button className="flex-1 !h-7" onClick={asignar} disabled={guardando}>Guardar</Button>
                <Button className="flex-1 !h-7 bg-black hover:bg-gray-800 text-white" onClick={() => setAsignando(null)}>Cancelar</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Historial */}
      <Dialog open={!!historialDe} onOpenChange={(o) => { if (!o) { setHistorialDe(null); setHistorial([]); } }}>
        <DialogContent className="text-xs w-[720px] sm:max-w-[92vw]">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>Historial de segmentos</DialogTitle>
            <DialogDescription>{historialDe?.nombre_completo}</DialogDescription>
          </DialogHeader>
          <table className="w-full border-collapse">
            <thead><tr className="bg-slate-200">
              {['Segmento', 'Base', 'Rol', 'Desde', 'Hasta', 'Motivo', 'Fin', 'Asignado por'].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
            </tr></thead>
            <tbody>
              {historial.map((h) => (
                <tr key={h.idusuariosegmento} className={`border-b border-slate-200 ${h.vigente ? 'bg-indigo-50 font-medium' : ''}`}>
                  <td className="px-2 py-1">{h.segmento}{h.vigente && ' (vigente)'}</td>
                  <td className="px-2 py-1">{h.segmento_base ?? '-'}{h.estadobase && h.estadobase !== 'activo' && <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px]">Inactiva</span>}</td>
                  <td className="px-2 py-1"><EtiquetaRol rol={h.rolsegmento} /></td>
                  <td className="px-2 py-1 whitespace-nowrap">{formatearFechaHora(h.fechainicio)}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{h.fechafin ? formatearFechaHora(h.fechafin) : '-'}</td>
                  <td className="px-2 py-1">{h.motivo ?? '-'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{h.motivofin ? FIN[h.motivofin] : '-'}</td>
                  <td className="px-2 py-1">{h.asignadopor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
