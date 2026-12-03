import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { UsersRound, Plus, Pencil, History, Power, PowerOff, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  asignarSegmentoUsuario, createSegmento, getHistorialSegmentoUsuario, getSegmentos, getUsuariosSegmento, updateSegmento,
  type Segmento, type UsuarioSegmento, type UsuarioSegmentoHistorial,
} from '../../lib/db';
import { formatearFechaHora, mensajeError } from '../../lib/formato';

const SIN_SEGMENTO = '__ninguno__';

export function SegmentoUsuario() {
  const [segmentos, setSegmentos] = useState<Segmento[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioSegmento[]>([]);
  const [busqueda, setBusqueda] = useState('');

  // Catalogo
  const [segForm, setSegForm] = useState<{ id: string | null; nombre: string; descripcion: string } | null>(null);
  // Asignacion
  const [asignando, setAsignando] = useState<UsuarioSegmento | null>(null);
  const [nuevoSegmento, setNuevoSegmento] = useState(SIN_SEGMENTO);
  const [motivo, setMotivo] = useState('');
  // Historial
  const [historialDe, setHistorialDe] = useState<UsuarioSegmento | null>(null);
  const [historial, setHistorial] = useState<UsuarioSegmentoHistorial[]>([]);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const [s, u] = await Promise.all([getSegmentos(true), getUsuariosSegmento()]);
      setSegmentos(s);
      setUsuarios(u);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudieron cargar los segmentos'));
    }
  }, []);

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
    setGuardando(true);
    try {
      if (segForm.id) await updateSegmento(segForm.id, { nombre: segForm.nombre.trim(), descripcion: segForm.descripcion });
      else await createSegmento({ nombre: segForm.nombre.trim(), descripcion: segForm.descripcion.trim() || undefined });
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

  const abrirAsignacion = (u: UsuarioSegmento) => {
    setAsignando(u);
    setNuevoSegmento(u.idsegmento ?? SIN_SEGMENTO);
    setMotivo('');
  };

  const asignar = async () => {
    if (!asignando) return;
    const destino = nuevoSegmento === SIN_SEGMENTO ? null : nuevoSegmento;
    if (destino === asignando.idsegmento) return toast.error('El usuario ya está en ese segmento');
    if (!motivo.trim()) return toast.error('Indique el motivo del cambio');
    setGuardando(true);
    try {
      await asignarSegmentoUsuario(asignando.idusuario, { idsegmento: destino, motivo: motivo.trim() });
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
    <Card className="border-2 border-sky-400 bg-gray-50">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
            <UsersRound className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <CardTitle>Segmento por Usuario</CardTitle>
            <CardDescription>Cada usuario pertenece a un solo segmento; todo cambio queda en su historial</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="grid grid-cols-1 xl:grid-cols-3 gap-3 text-xs">
        {/* Catalogo */}
        <div className="p-3 border-2 border-slate-300 rounded-lg bg-white space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-700">Segmentos</h3>
            <Button size="sm" className="h-7 text-xs" onClick={() => setSegForm({ id: null, nombre: '', descripcion: '' })}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Nuevo
            </Button>
          </div>
          <table className="w-full border-collapse">
            <thead><tr className="bg-slate-200">
              {['Segmento', 'Usuarios', 'Cartera', ''].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
            </tr></thead>
            <tbody>
              {segmentos.length === 0 ? (
                <tr><td colSpan={4} className="text-center py-4 text-slate-400">Sin segmentos</td></tr>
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
                {['Usuario', 'Perfil', 'Segmento vigente', 'Desde', 'Motivo', 'Cambios', 'Acción'].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
              </tr></thead>
              <tbody>
                {usuariosFiltrados.map((u) => (
                  <tr key={u.idusuario} className="border-b border-slate-200 hover:bg-sky-50">
                    <td className="px-2 py-1"><div className="font-medium">{u.nombre_completo}</div><div className="text-[10px] text-slate-400">{u.username}</div></td>
                    <td className="px-2 py-1">{u.tipo_usuario}</td>
                    <td className="px-2 py-1">{u.segmento ? <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">{u.segmento}</span> : <span className="text-slate-400">Sin segmento</span>}</td>
                    <td className="px-2 py-1 whitespace-nowrap">{u.fechainicio ? formatearFechaHora(u.fechainicio) : '-'}</td>
                    <td className="px-2 py-1 max-w-40 truncate" title={u.motivo ?? ''}>{u.motivo ?? '-'}</td>
                    <td className="px-2 py-1 text-right">{u.cambios}</td>
                    <td className="px-2 py-1 whitespace-nowrap">
                      <Button variant="ghost" size="icon" className="h-6 w-6" title="Cambiar segmento" onClick={() => abrirAsignacion(u)}><Pencil className="w-3.5 h-3.5 text-sky-600" /></Button>
                      <Button variant="ghost" size="icon" className="h-6 w-6" title="Historial" onClick={() => setHistorialDe(u)} disabled={u.cambios === 0}><History className="w-3.5 h-3.5 text-purple-600" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </CardContent>

      {/* Crear / editar segmento */}
      <Dialog open={!!segForm} onOpenChange={(o) => { if (!o) setSegForm(null); }}>
        <DialogContent className="text-xs max-w-md">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>{segForm?.id ? 'Editar Segmento' : 'Nuevo Segmento'}</DialogTitle>
            <DialogDescription>Lo comparten la segmentación de cartera y la de usuarios</DialogDescription>
          </DialogHeader>
          {segForm && (
            <div className="space-y-2">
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
        <DialogContent className="text-xs max-w-md">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>Cambiar segmento</DialogTitle>
            <DialogDescription>{asignando?.nombre_completo} · actual: {asignando?.segmento ?? 'Sin segmento'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <div className="space-y-1">
              <Label className="text-xs">Nuevo segmento</Label>
              <Select value={nuevoSegmento} onValueChange={setNuevoSegmento}>
                <SelectTrigger className="!h-7 text-xs border-sky-500"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={SIN_SEGMENTO}>Sin segmento (retirar)</SelectItem>
                  {activos.map((s) => <SelectItem key={s.idsegmento} value={s.idsegmento}>{s.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Motivo (obligatorio)</Label>
              <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} className="min-h-[60px] text-xs border-sky-500" />
            </div>
            <div className="flex gap-3 pt-2">
              <Button className="flex-1 !h-7" onClick={asignar} disabled={guardando}>Guardar</Button>
              <Button className="flex-1 !h-7 bg-black hover:bg-gray-800 text-white" onClick={() => setAsignando(null)}>Cancelar</Button>
            </div>
          </div>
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
              {['Segmento', 'Desde', 'Hasta', 'Motivo', 'Asignado por'].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
            </tr></thead>
            <tbody>
              {historial.map((h) => (
                <tr key={h.idusuariosegmento} className={`border-b border-slate-200 ${h.vigente ? 'bg-indigo-50 font-medium' : ''}`}>
                  <td className="px-2 py-1">{h.segmento}{h.vigente && ' (vigente)'}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{formatearFechaHora(h.fechainicio)}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{h.fechafin ? formatearFechaHora(h.fechafin) : '-'}</td>
                  <td className="px-2 py-1">{h.motivo ?? '-'}</td>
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
