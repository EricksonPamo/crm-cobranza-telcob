import { useMemo, useState, type DragEvent } from 'react';
import { ChevronsLeft, ChevronsRight, Search, UserMinus } from 'lucide-react';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { IconoTipoUsuario } from '../ui/IconoTipoUsuario';
import { confirmar } from '@/app/lib/mensajes';
import type { PerfilUsuario } from '../../lib/db';

type Lado = 'disponibles' | 'asignados';
const TIPO_ARRASTRE = 'application/x-telcob-usuarios';

const normalizar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Dos listas: a la izquierda los usuarios disponibles y a la derecha los
 * asignados. Se seleccionan con un clic y se pasan de una a otra arrastrando
 * (o con los botones). Cada lista tiene su filtro rapido por usuario o nombre.
 */
export function AsignadorUsuarios({ usuarios, seleccion, onChange }: {
  usuarios: PerfilUsuario[];
  seleccion: string[];
  onChange: (ids: string[]) => void;
}) {
  const [filtro, setFiltro] = useState<Record<Lado, string>>({ disponibles: '', asignados: '' });
  const [marcados, setMarcados] = useState<Record<Lado, string[]>>({ disponibles: [], asignados: [] });
  const [sobre, setSobre] = useState<Lado | null>(null);

  const listas = useMemo(() => {
    const filtrar = (lista: PerfilUsuario[], texto: string) => {
      const t = normalizar(texto.trim());
      return t ? lista.filter((u) => normalizar(`${u.username} ${u.nombre_completo}`).includes(t)) : lista;
    };
    const asignados = usuarios.filter((u) => seleccion.includes(u.id));
    const disponibles = usuarios.filter((u) => !seleccion.includes(u.id));
    return {
      disponibles: { total: disponibles.length, visibles: filtrar(disponibles, filtro.disponibles) },
      asignados: { total: asignados.length, visibles: filtrar(asignados, filtro.asignados) },
    };
  }, [usuarios, seleccion, filtro]);

  const mover = (ids: string[], hacia: Lado) => {
    if (ids.length === 0) return;
    onChange(hacia === 'asignados' ? [...new Set([...seleccion, ...ids])] : seleccion.filter((id) => !ids.includes(id)));
    setMarcados({ disponibles: [], asignados: [] });
  };

  const alternar = (lado: Lado, id: string) =>
    setMarcados((m) => ({ ...m, [lado]: m[lado].includes(id) ? m[lado].filter((x) => x !== id) : [...m[lado], id] }));

  const alternarTodos = (lado: Lado) => {
    const visibles = listas[lado].visibles.map((u) => u.id);
    const todos = visibles.length > 0 && visibles.every((id) => marcados[lado].includes(id));
    setMarcados((m) => ({ ...m, [lado]: todos ? [] : visibles }));
  };

  const alArrastrar = (e: DragEvent, lado: Lado, id: string) => {
    // Si el usuario arrastrado esta marcado se llevan todos los marcados.
    const ids = marcados[lado].includes(id) ? marcados[lado] : [id];
    e.dataTransfer.setData(TIPO_ARRASTRE, JSON.stringify({ desde: lado, ids }));
    e.dataTransfer.effectAllowed = 'move';
  };

  const alSoltar = (e: DragEvent, hacia: Lado) => {
    e.preventDefault();
    setSobre(null);
    try {
      const { desde, ids } = JSON.parse(e.dataTransfer.getData(TIPO_ARRASTRE) || '{}');
      if (desde && desde !== hacia) mover(ids, hacia);
    } catch {
      /* arrastre ajeno */
    }
  };

  const retirarAsesores = async () => {
    const ids = marcados.asignados.length ? marcados.asignados : listas.asignados.visibles.map((u) => u.id);
    if (ids.length === 0) return;
    const ok = await confirmar(
      marcados.asignados.length
        ? `¿Retirar ${ids.length} usuario(s) seleccionado(s) de la tarea?`
        : `¿Retirar ${ids.length === listas.asignados.total ? 'a todos los usuarios asignados' : `a los ${ids.length} usuario(s) filtrados`} (${ids.length})?`,
      { titulo: 'Retirar asesores', textoSi: 'Retirar' }
    );
    if (ok) mover(ids, 'disponibles');
  };

  const panel = (lado: Lado) => {
    const { total, visibles } = listas[lado];
    const marcadosLado = marcados[lado];
    const todos = visibles.length > 0 && visibles.every((u) => marcadosLado.includes(u.id));
    const destino: Lado = lado === 'disponibles' ? 'asignados' : 'disponibles';
    return (
      <div className="flex flex-col min-w-0 space-y-1">
        <div className="flex items-center justify-between">
          <Label className="text-xs font-medium text-slate-600">
            {lado === 'disponibles' ? 'Usuarios' : 'Usuarios asignados'} ({total})
          </Label>
          {marcadosLado.length > 0 && <span className="text-[10px] text-sky-700">{marcadosLado.length} seleccionado(s)</span>}
        </div>
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
          <Input
            value={filtro[lado]}
            onChange={(e) => setFiltro((f) => ({ ...f, [lado]: e.target.value }))}
            placeholder="Filtrar por usuario o nombre"
            className="h-7 text-xs border-sky-500 pl-7"
          />
        </div>
        <div
          onDragOver={(e) => { e.preventDefault(); setSobre(lado); }}
          onDragLeave={() => setSobre((s) => (s === lado ? null : s))}
          onDrop={(e) => alSoltar(e, lado)}
          className={`border-2 rounded-md h-56 overflow-y-auto p-1 transition-colors ${
            sobre === lado ? 'border-dashed border-sky-600 bg-sky-50' : lado === 'asignados' ? 'border-sky-500 bg-sky-50/40' : 'border-sky-500 bg-white'
          }`}
        >
          {visibles.length > 0 && (
            <label className="flex items-center gap-2 px-1 py-0.5 text-[10px] text-slate-500 border-b border-slate-200 mb-0.5 cursor-pointer">
              <Checkbox checked={todos} onCheckedChange={() => alternarTodos(lado)} />
              Seleccionar todos{filtro[lado] ? ' los filtrados' : ''}
            </label>
          )}
          {visibles.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center text-slate-400 px-4">
              {total === 0
                ? lado === 'asignados' ? 'Arrastre aquí los usuarios a asignar' : 'Todos los usuarios están asignados'
                : 'Ningún usuario coincide con el filtro'}
            </div>
          ) : visibles.map((u) => {
            const marcado = marcadosLado.includes(u.id);
            return (
              <div
                key={u.id}
                draggable
                onDragStart={(e) => alArrastrar(e, lado, u.id)}
                onClick={() => alternar(lado, u.id)}
                onDoubleClick={() => mover([u.id], destino)}
                title="Clic para seleccionar · arrastre al otro lado · doble clic para mover"
                className={`flex items-center gap-2 px-1 py-0.5 rounded cursor-grab active:cursor-grabbing select-none text-xs ${
                  marcado ? 'bg-sky-100 ring-1 ring-sky-400' : 'hover:bg-gray-100'
                }`}
              >
                <Checkbox checked={marcado} onCheckedChange={() => alternar(lado, u.id)} onClick={(e) => e.stopPropagation()} />
                <IconoTipoUsuario tipo={u.tipo_usuario} tamano="xs" />
                <span className="truncate flex-1">{u.nombre_completo}</span>
                <span className="text-[10px] text-slate-400 shrink-0">{u.username}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-start">
      {panel('disponibles')}
      <div className="flex flex-col gap-2 pt-36">
        <Button type="button" size="icon" variant="outline" className="h-7 w-7 border-sky-500" title="Asignar seleccionados"
          disabled={marcados.disponibles.length === 0} onClick={() => mover(marcados.disponibles, 'asignados')}>
          <ChevronsRight className="w-4 h-4" />
        </Button>
        <Button type="button" size="icon" variant="outline" className="h-7 w-7 border-sky-500" title="Quitar seleccionados"
          disabled={marcados.asignados.length === 0} onClick={() => mover(marcados.asignados, 'disponibles')}>
          <ChevronsLeft className="w-4 h-4" />
        </Button>
      </div>
      <div className="space-y-1 min-w-0">
        {panel('asignados')}
        <div className="flex justify-end">
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs border-red-300 text-red-700 hover:bg-red-50"
            disabled={listas.asignados.visibles.length === 0} onClick={retirarAsesores}>
            <UserMinus className="w-3.5 h-3.5 mr-1" /> Retirar asesores
          </Button>
        </div>
      </div>
    </div>
  );
}
