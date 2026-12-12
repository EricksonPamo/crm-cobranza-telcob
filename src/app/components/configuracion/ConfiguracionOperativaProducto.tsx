import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Checkbox } from '../ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table';
import { Loader2 } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import {
  getProductoConfig,
  saveProductoConfig,
  type PermisoProducto,
  type ProductoConfig,
  type ProductoConfigPermiso,
  type ProductoConfigValores,
} from '../../lib/db';
import { mensajeError } from '../../lib/formato';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  producto: { idproducto: string; nombre: string } | null;
}

const PERMISOS: { id: PermisoProducto; nombre: string; descripcion: string }[] = [
  { id: 'editar_preacuerdo', nombre: 'Editar pre-acuerdo', descripcion: 'Ajustar fechas y montos de cuotas de un pre-acuerdo' },
  { id: 'cambiar_estado_acuerdo', nombre: 'Cambiar estado', descripcion: 'Aprobar, rechazar o cerrar acuerdos' },
  { id: 'reactivar_acuerdo', nombre: 'Reactivar acuerdo', descripcion: 'Volver a gestionar un acuerdo cerrado' },
];

// El Administrador siempre tiene todos los permisos: no se configura.
const PERFILES = ['Supervisor', 'Cobrador', 'Analista', 'Contador'];

const CAMPOS_FICHA: { campo: keyof ProductoConfigValores; etiqueta: string; min: number; max: number; ayuda: string }[] = [
  { campo: 'tiempo_gestion_seg', etiqueta: 'Tiempo de gestión (seg)', min: 10, max: 7200, ayuda: 'Cronómetro de la Ficha' },
  { campo: 'alerta_seg', etiqueta: 'Aviso antes del cierre (seg)', min: 0, max: 7200, ayuda: 'Menor que el tiempo de gestión' },
  { campo: 'max_fichas_abiertas', etiqueta: 'Fichas abiertas por usuario', min: 1, max: 10, ayuda: 'Fichas simultáneas' },
  { campo: 'max_cuotas_reprogramacion', etiqueta: 'Cuotas por reprogramación', min: 1, max: 12, ayuda: 'Partes en que se divide una cuota' },
];

const CAMPOS_META: { campo: keyof ProductoConfigValores; etiqueta: string; decimal?: boolean }[] = [
  { campo: 'meta_gestiones', etiqueta: 'Gestiones' },
  { campo: 'meta_contactos', etiqueta: 'Contactos' },
  { campo: 'meta_compromisos', etiqueta: 'Compromisos' },
  { campo: 'meta_monto_compromisos', etiqueta: 'Monto compromisos', decimal: true },
  { campo: 'meta_monto_pagos', etiqueta: 'Monto pagos', decimal: true },
];

/** Configuracion operativa del producto: Ficha, reprogramacion, metas, tipos y permisos. */
export function ConfiguracionOperativaProducto({ open, onOpenChange, producto }: Props) {
  const [datos, setDatos] = useState<ProductoConfig | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!open || !producto) {
      setDatos(null);
      return;
    }
    let vigente = true;
    getProductoConfig(producto.idproducto)
      .then((d) => vigente && setDatos(d))
      .catch((e) => {
        toast.error(mensajeError(e, 'No se pudo cargar la configuración del producto'));
        onOpenChange(false);
      });
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, producto?.idproducto]);

  const setValor = (campo: keyof ProductoConfigValores, valor: string) =>
    setDatos((d) => (d ? { ...d, config: { ...d.config, [campo]: valor === '' ? '' : Number(valor) } as ProductoConfigValores } : d));

  const setTipo = (id: string, cambio: { habilitado?: boolean; mostrarficha?: boolean }) =>
    setDatos((d) => (d ? { ...d, tipos: d.tipos.map((t) => (t.idtipotipificacion === id ? { ...t, ...cambio } : t)) } : d));

  const tienePerfil = (permiso: PermisoProducto, perfil: string) =>
    !!datos?.permisos.some((p) => p.permiso === permiso && p.tipousuario === perfil);

  const togglePerfil = (permiso: PermisoProducto, perfil: string) =>
    setDatos((d) => {
      if (!d) return d;
      const permisos: ProductoConfigPermiso[] = tienePerfil(permiso, perfil)
        ? d.permisos.filter((p) => !(p.permiso === permiso && p.tipousuario === perfil))
        : [...d.permisos, { permiso, tipousuario: perfil, idusuario: null }];
      return { ...d, permisos };
    });

  const guardar = async () => {
    if (!datos || !producto) return;
    const c = datos.config;
    for (const { campo, etiqueta, min, max } of CAMPOS_FICHA) {
      const n = Number(c[campo]);
      if (!Number.isInteger(n) || n < min || n > max) {
        toast.error(`${etiqueta}: debe ser un entero entre ${min} y ${max}`);
        return;
      }
    }
    if (Number(c.alerta_seg) >= Number(c.tiempo_gestion_seg)) {
      toast.error('El aviso debe ser menor que el tiempo de gestión');
      return;
    }
    if (CAMPOS_META.some(({ campo }) => !(Number(c[campo]) >= 0))) {
      toast.error('Las metas deben ser números mayores o iguales a cero');
      return;
    }
    if (!datos.tipos.some((t) => t.habilitado)) {
      toast.error('Habilite al menos un tipo de tipificación');
      return;
    }

    setGuardando(true);
    try {
      await saveProductoConfig(producto.idproducto, {
        config: c,
        tipos: datos.tipos.map(({ idtipotipificacion, habilitado, mostrarficha }) => ({ idtipotipificacion, habilitado, mostrarficha })),
        // Los permisos por usuario se conservan tal como estan.
        permisos: datos.permisos.map(({ permiso, tipousuario, idusuario }) => ({ permiso, tipousuario, idusuario })),
      });
      toast.success('Configuración del producto guardada');
      onOpenChange(false);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo guardar la configuración'));
    } finally {
      setGuardando(false);
    }
  };

  const porUsuario = datos?.permisos.filter((p) => p.idusuario) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="text-xs w-[780px] sm:max-w-[92vw] max-h-[90vh] overflow-y-auto bg-gradient-to-br from-slate-50 to-white">
        <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
          <DialogTitle>Configuración operativa</DialogTitle>
          <DialogDescription>Producto: {producto?.nombre}</DialogDescription>
        </DialogHeader>

        {!datos ? (
          <div className="flex items-center justify-center py-10 text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin mr-2" /> Cargando configuración...
          </div>
        ) : (
          <div className="space-y-3">
            {/* Ficha de gestion */}
            <div className="p-3 border-2 border-slate-300 rounded-lg space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Ficha de gestión y acuerdos</h3>
              <div className="grid grid-cols-4 gap-3">
                {CAMPOS_FICHA.map(({ campo, etiqueta, min, max, ayuda }) => (
                  <div key={campo} className="space-y-1">
                    <Label htmlFor={campo} className="text-xs font-medium text-slate-600">{etiqueta}</Label>
                    <Input
                      id={campo}
                      type="number"
                      min={min}
                      max={max}
                      value={datos.config[campo] as number}
                      onChange={(e) => setValor(campo, e.target.value)}
                      className="h-7 text-xs border-sky-500 focus:border-sky-600"
                    />
                    <p className="text-[10px] text-slate-400">{ayuda}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Metas */}
            <div className="p-3 border-2 border-slate-300 rounded-lg space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Metas diarias por agente</h3>
              <div className="grid grid-cols-5 gap-3">
                {CAMPOS_META.map(({ campo, etiqueta, decimal }) => (
                  <div key={campo} className="space-y-1">
                    <Label htmlFor={campo} className="text-xs font-medium text-slate-600">{etiqueta}</Label>
                    <Input
                      id={campo}
                      type="number"
                      min={0}
                      step={decimal ? '0.01' : '1'}
                      value={datos.config[campo] as number}
                      onChange={(e) => setValor(campo, e.target.value)}
                      className="h-7 text-xs border-sky-500 focus:border-sky-600"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Tipos de tipificacion */}
            <div className="p-3 border-2 border-slate-300 rounded-lg space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Tipos de tipificación del producto</h3>
              <div className="border-2 border-slate-300 rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-200">
                      <TableHead className="font-semibold border-r-2 border-slate-300 py-0.5 text-xs">Tipo</TableHead>
                      <TableHead className="font-semibold border-r-2 border-slate-300 py-0.5 text-xs text-center w-24">Habilitado</TableHead>
                      <TableHead className="font-semibold py-0.5 text-xs text-center w-32">Mostrar en Ficha</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {datos.tipos.map((t) => (
                      <TableRow key={t.idtipotipificacion} className="border-b-2 border-slate-300">
                        <TableCell className="border-r-2 border-slate-300 py-0.5 text-xs">
                          {t.nombre} <span className="text-slate-400">({t.codtipotipificacion})</span>
                        </TableCell>
                        <TableCell className="border-r-2 border-slate-300 py-0.5 text-center">
                          <Checkbox
                            checked={t.habilitado}
                            onCheckedChange={(v) => setTipo(t.idtipotipificacion, { habilitado: !!v })}
                          />
                        </TableCell>
                        <TableCell className="py-0.5 text-center">
                          <Checkbox
                            checked={t.mostrarficha}
                            disabled={!t.habilitado}
                            onCheckedChange={(v) => setTipo(t.idtipotipificacion, { mostrarficha: !!v })}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Permisos */}
            <div className="p-3 border-2 border-slate-300 rounded-lg space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Permisos sobre acuerdos</h3>
              <p className="text-[10px] text-slate-500">El Administrador tiene siempre todos los permisos.</p>
              <div className="border-2 border-slate-300 rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-slate-200">
                      <TableHead className="font-semibold border-r-2 border-slate-300 py-0.5 text-xs">Permiso</TableHead>
                      {PERFILES.map((perfil) => (
                        <TableHead key={perfil} className="font-semibold border-r-2 border-slate-300 py-0.5 text-xs text-center w-24">
                          {perfil}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {PERMISOS.map((p) => (
                      <TableRow key={p.id} className="border-b-2 border-slate-300">
                        <TableCell className="border-r-2 border-slate-300 py-0.5 text-xs">
                          <div className="font-medium">{p.nombre}</div>
                          <div className="text-[10px] text-slate-400">{p.descripcion}</div>
                        </TableCell>
                        {PERFILES.map((perfil) => (
                          <TableCell key={perfil} className="border-r-2 border-slate-300 py-0.5 text-center">
                            <Checkbox checked={tienePerfil(p.id, perfil)} onCheckedChange={() => togglePerfil(p.id, perfil)} />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {porUsuario.length > 0 && (
                <p className="text-[10px] text-slate-500">
                  Permisos asignados a usuarios:{' '}
                  {porUsuario
                    .map((p) => `${p.usuario ?? p.idusuario} (${PERMISOS.find((x) => x.id === p.permiso)?.nombre ?? p.permiso})`)
                    .join(', ')}
                </p>
              )}
            </div>

            <div className="flex gap-3 pt-1">
              <Button type="button" onClick={guardar} disabled={guardando} className="flex-1 !h-7">
                {guardando ? 'Guardando...' : 'Guardar Configuración'}
              </Button>
              <Button
                type="button"
                onClick={() => onOpenChange(false)}
                className="flex-1 !h-7 bg-black hover:bg-gray-800 text-white"
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
