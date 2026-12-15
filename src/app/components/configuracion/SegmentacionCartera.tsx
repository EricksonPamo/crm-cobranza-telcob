import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Checkbox } from '../ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Layers, Upload, Download, Undo2, Trash2, Search, Loader2, FileText } from 'lucide-react';
import { toast, confirmar } from '@/app/lib/mensajes';
import {
  cargarCarteraSegmento, getBasesByProducto, getCarteraSegmento, getCarteraSegmentoResumen, getSegmentos,
  quitarCarteraSegmento, revertirLoteSegmento,
  type Base, type CarteraSegmentoFila, type CarteraSegmentoResumen, type Segmento,
} from '../../lib/db';
import { formatearFechaHora, mensajeError } from '../../lib/formato';
import { useProductosActivos } from '../../lib/listados';

const TODOS = '__todos__';

/** CSV IDENTIFICACION;SEGMENTO (coma o punto y coma; cabecera opcional). */
function leerCsv(texto: string) {
  const lineas = texto.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const sep = (lineas[0]?.match(/;/g)?.length ?? 0) >= (lineas[0]?.match(/,/g)?.length ?? 0) ? ';' : ',';
  // Acepta ="000123" (texto de Excel, conserva los ceros a la izquierda) y "000123".
  const filas = lineas.map((l) => l.split(sep).map((c) => c.trim().replace(/^=?"(.*)"$/, '$1').trim()));
  if (filas[0] && /^identificaci/i.test(filas[0][0])) filas.shift();
  return filas.map(([identificacion = '', segmento = '']) => ({ identificacion, segmento }));
}

export function SegmentacionCartera() {
  const productos = useProductosActivos();
  const [idproducto, setIdproducto] = useState('');
  const [idbase, setIdbase] = useState('');
  const [bases, setBases] = useState<Base[]>([]);
  const [resumen, setResumen] = useState<CarteraSegmentoResumen | null>(null);
  const [segmentos, setSegmentos] = useState<Segmento[]>([]);

  const [archivo, setArchivo] = useState<File | null>(null);
  const [filasCsv, setFilasCsv] = useState<{ identificacion: string; segmento: string }[]>([]);
  const [crearSegmentos, setCrearSegmentos] = useState(false);
  const [cargando, setCargando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [filtroSegmento, setFiltroSegmento] = useState(TODOS);
  const [filtroIdent, setFiltroIdent] = useState('');
  const [lista, setLista] = useState<CarteraSegmentoFila[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);

  // Los segmentos son de cada base: solo cuentan los de la base elegida.
  useEffect(() => {
    setSegmentos([]);
    if (idbase) getSegmentos(false, { idbase }).then(setSegmentos).catch(() => undefined);
  }, [idbase]);

  useEffect(() => {
    setIdbase('');
    setBases([]);
    if (idproducto) getBasesByProducto(idproducto).then((b) => setBases(b.filter((x) => x.estado === 'activo'))).catch(() => undefined);
  }, [idproducto]);

  const cargarLista = useCallback(async (desde: string | null = null) => {
    if (!idbase) return;
    try {
      const r = await getCarteraSegmento({
        idbase,
        idsegmento: filtroSegmento === TODOS ? undefined : filtroSegmento,
        identificacion: filtroIdent.trim() || undefined,
        limit: 100,
        cursor: desde,
      });
      setLista((prev) => (desde ? [...prev, ...r.datos] : r.datos));
      setCursor(r.cursor);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar la segmentación'));
    }
  }, [idbase, filtroSegmento, filtroIdent]);

  const refrescar = useCallback(async () => {
    if (!idbase) {
      setResumen(null);
      setLista([]);
      return;
    }
    try {
      setResumen(await getCarteraSegmentoResumen(idbase));
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar el resumen'));
    }
    await cargarLista();
  }, [idbase, cargarLista]);

  useEffect(() => {
    refrescar();
    // Solo al cambiar de base; los filtros de la lista se aplican con Buscar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idbase]);

  const elegirArchivo = (f: File | undefined) => {
    setArchivo(f ?? null);
    setFilasCsv([]);
    if (!f) return;
    const lector = new FileReader();
    lector.onload = () => {
      const filas = leerCsv(String(lector.result ?? ''));
      setFilasCsv(filas);
      if (filas.length === 0) {
        toast.warning(`El archivo "${f.name}" no tiene filas de datos. Debe traer IDENTIFICACION;SEGMENTO en cada fila, debajo del encabezado.`);
      }
    };
    lector.onerror = () => {
      setArchivo(null);
      if (inputRef.current) inputRef.current.value = '';
      toast.error(`No se pudo leer el archivo "${f.name}". Si está abierto en Excel, ciérrelo y vuelva a seleccionarlo.`);
    };
    lector.readAsText(f);
  };

  const nuevosSegmentos = [...new Set(filasCsv.map((f) => f.segmento).filter(Boolean))]
    .filter((n) => !segmentos.some((s) => s.nombre.toUpperCase() === n.toUpperCase()));

  const cargar = async () => {
    if (!idbase) return toast.error('Seleccione el producto y la base');
    if (!archivo) return toast.warning('Seleccione el archivo CSV con IDENTIFICACION;SEGMENTO.', { titulo: 'Falta el archivo' });
    if (filasCsv.length === 0) return toast.warning(`El archivo "${archivo.name}" no tiene filas de datos.`);
    if (nuevosSegmentos.length > 0 && !crearSegmentos) {
      return toast.error(`Hay segmentos que no existen en esta base (${nuevosSegmentos.slice(0, 5).join(', ')}). Marque "Crear segmentos nuevos".`);
    }
    setCargando(true);
    try {
      const r = await cargarCarteraSegmento({ idbase, crearSegmentos, filas: filasCsv });
      const partes = [`${r.cargadas} identificación(es) segmentada(s)`];
      if (r.noEncontradas) partes.push(`${r.noEncontradas} no están en la base`);
      if (r.segmentosCreados.length) partes.push(`${r.segmentosCreados.length} segmento(s) creado(s)`);
      if (r.errores.length) partes.push(`${r.errores.length} fila(s) inválida(s)`);
      toast.success(partes.join(' · '));
      setArchivo(null);
      setFilasCsv([]);
      if (inputRef.current) inputRef.current.value = '';
      setSegmentos(await getSegmentos(false, { idbase }));
      await refrescar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar la segmentación'));
    } finally {
      setCargando(false);
    }
  };

  const revertir = async (lote: string) => {
    if (!(await confirmar('¿Revertir esta carga? Sus identificaciones quedarán sin la etiqueta cargada.'))) return;
    try {
      const r = await revertirLoteSegmento(lote);
      toast.success(`${r.revertidas} etiqueta(s) revertida(s)`);
      await refrescar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo revertir la carga'));
    }
  };

  const quitar = async (fila: CarteraSegmentoFila) => {
    if (!(await confirmar(`¿Quitar el segmento de ${fila.identificacion}?`))) return;
    try {
      await quitarCarteraSegmento(fila.idcarterasegmento);
      await refrescar();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo quitar el segmento'));
    }
  };

  const descargarPlantilla = () => {
    const blob = new Blob(['﻿IDENTIFICACION;SEGMENTO\n12345678;ALTO VALOR\n'], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla_segmentacion.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card className="border-2 border-sky-400 bg-gray-50 max-w-[90%] mx-auto">
      <CardHeader>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
            <Layers className="w-5 h-5 text-purple-600" />
          </div>
          <div>
            <CardTitle>Segmentación de Cartera</CardTitle>
            <CardDescription>Etiquete cada identificación de una base con un segmento (una etiqueta vigente por identificación)</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Producto</Label>
            <Select value={idproducto} onValueChange={setIdproducto}>
              <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue placeholder="Seleccione producto" /></SelectTrigger>
              <SelectContent>{productos.map((p) => <SelectItem key={p.idproducto} value={p.idproducto}>{p.nombre}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Base</Label>
            <Select value={idbase} onValueChange={setIdbase} disabled={!idproducto}>
              <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue placeholder="Seleccione base" /></SelectTrigger>
              <SelectContent>{bases.map((b) => <SelectItem key={b.idbase} value={b.idbase}>{b.nombre}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={descargarPlantilla}>
            <Download className="w-3.5 h-3.5 mr-1" /> Plantilla CSV
          </Button>
        </div>

        {idbase && (
          <>
            {/* Carga */}
            <div className="p-3 border-2 border-slate-300 rounded-lg bg-white space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">Cargar segmentación (IDENTIFICACION;SEGMENTO)</h3>
              <div className="flex flex-wrap items-center gap-3">
                <input ref={inputRef} type="file" accept=".csv,.txt" onChange={(e) => elegirArchivo(e.target.files?.[0])} className="hidden" />
                <Button type="button" size="sm" variant="outline" className="h-7 text-xs border-sky-500" onClick={() => inputRef.current?.click()}>
                  <FileText className="w-3.5 h-3.5 mr-1" /> Seleccionar archivo
                </Button>
                <span className="text-xs text-slate-600">
                  {archivo
                    ? <><span className="font-medium">{archivo.name}</span> · {filasCsv.length} fila(s) · {new Set(filasCsv.map((f) => f.segmento)).size} segmento(s)</>
                    : 'Ningún archivo seleccionado'}
                </span>
                <label className="flex items-center gap-2 text-xs">
                  <Checkbox checked={crearSegmentos} onCheckedChange={(v) => setCrearSegmentos(!!v)} /> Crear segmentos nuevos
                </label>
                <Button size="sm" className="h-7 text-xs" onClick={cargar} disabled={cargando}>
                  {cargando ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Upload className="w-3.5 h-3.5 mr-1" />} Cargar
                </Button>
              </div>
              {nuevosSegmentos.length > 0 && (
                <p className="text-amber-700">Segmentos que no existen en esta base: {nuevosSegmentos.slice(0, 10).join(', ')}{nuevosSegmentos.length > 10 ? '…' : ''}</p>
              )}
              <p className="text-slate-500">La carga reemplaza la etiqueta vigente de cada identificación. Las identificaciones que no están en la base se informan y no se cargan.</p>
            </div>

            {/* Resumen */}
            {resumen && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="p-3 border-2 border-slate-300 rounded-lg bg-white">
                  <h3 className="text-xs font-semibold text-slate-700 mb-1">
                    Segmentadas: {resumen.segmentadas} de {resumen.base.identificaciones} identificaciones
                  </h3>
                  <table className="w-full border-collapse">
                    <thead><tr className="bg-slate-200"><th className="text-left px-2 py-1">Segmento</th><th className="text-right px-2 py-1">Identificaciones</th><th className="text-right px-2 py-1">%</th></tr></thead>
                    <tbody>
                      {resumen.porSegmento.length === 0 ? (
                        <tr><td colSpan={3} className="text-center py-4 text-slate-400">Sin segmentación</td></tr>
                      ) : resumen.porSegmento.map((s) => (
                        <tr key={s.idsegmento} className="border-b border-slate-200">
                          <td className="px-2 py-1">{s.nombre}</td>
                          <td className="px-2 py-1 text-right">{s.identificaciones}</td>
                          <td className="px-2 py-1 text-right">{resumen.base.identificaciones ? ((s.identificaciones / resumen.base.identificaciones) * 100).toFixed(1) : 0}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="p-3 border-2 border-slate-300 rounded-lg bg-white">
                  <h3 className="text-xs font-semibold text-slate-700 mb-1">Cargas realizadas</h3>
                  <table className="w-full border-collapse">
                    <thead><tr className="bg-slate-200"><th className="text-left px-2 py-1">Fecha</th><th className="text-left px-2 py-1">Usuario</th><th className="text-right px-2 py-1">Filas</th><th className="text-right px-2 py-1">Vigentes</th><th /></tr></thead>
                    <tbody>
                      {resumen.lotes.length === 0 ? (
                        <tr><td colSpan={5} className="text-center py-4 text-slate-400">Sin cargas</td></tr>
                      ) : resumen.lotes.map((l) => (
                        <tr key={l.lote} className="border-b border-slate-200">
                          <td className="px-2 py-1">{formatearFechaHora(l.fecha)}</td>
                          <td className="px-2 py-1">{l.usuario}</td>
                          <td className="px-2 py-1 text-right">{l.filas}</td>
                          <td className="px-2 py-1 text-right">{l.vigentes}</td>
                          <td className="px-2 py-1 text-right">
                            {l.vigentes > 0 && (
                              <Button variant="ghost" size="icon" className="h-6 w-6" title="Revertir carga" onClick={() => revertir(l.lote)}>
                                <Undo2 className="w-4 h-4 text-red-600" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Consulta */}
            <div className="p-3 border-2 border-slate-300 rounded-lg bg-white space-y-2">
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Segmento</Label>
                  <Select value={filtroSegmento} onValueChange={setFiltroSegmento}>
                    <SelectTrigger className="!h-7 text-xs border-sky-500 w-44"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={TODOS}>Todos</SelectItem>
                      {segmentos.map((s) => <SelectItem key={s.idsegmento} value={s.idsegmento}>{s.nombre}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Identificación</Label>
                  <Input value={filtroIdent} onChange={(e) => setFiltroIdent(e.target.value)} className="h-7 text-xs border-sky-500 w-40" />
                </div>
                <Button size="sm" className="h-7 text-xs" onClick={() => cargarLista()}>
                  <Search className="w-3.5 h-3.5 mr-1" /> Buscar
                </Button>
              </div>
              <div className="max-h-80 overflow-auto border border-slate-200 rounded">
                <table className="w-full border-collapse">
                  <thead className="sticky top-0"><tr className="bg-slate-200">
                    {['Identificación', 'Nombre', 'Segmento', 'Fecha', 'Cargado por', ''].map((h) => <th key={h} className="text-left px-2 py-1">{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {lista.length === 0 ? (
                      <tr><td colSpan={6} className="text-center py-4 text-slate-400">Sin resultados</td></tr>
                    ) : lista.map((f) => (
                      <tr key={f.idcarterasegmento} className="border-b border-slate-200 hover:bg-sky-50">
                        <td className="px-2 py-1 font-mono">{f.identificacion}</td>
                        <td className="px-2 py-1">{f.nombrecompleto ?? '-'}</td>
                        <td className="px-2 py-1">{f.segmento}</td>
                        <td className="px-2 py-1">{formatearFechaHora(f.fechacreacion)}</td>
                        <td className="px-2 py-1">{f.usuario}</td>
                        <td className="px-2 py-1 text-right">
                          <Button variant="ghost" size="icon" className="h-6 w-6" title="Quitar segmento" onClick={() => quitar(f)}>
                            <Trash2 className="w-4 h-4 text-red-600" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {cursor && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => cargarLista(cursor)}>Cargar más</Button>}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
