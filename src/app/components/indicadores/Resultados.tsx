import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { RefreshCw, Download } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import { getBasesByProducto, getResultados, type Base, type ResultadoFila, type Resultados as ResultadosData } from '../../lib/db';
import { formatearMoneda, mensajeError } from '../../lib/formato';
import { useProductosActivos } from '../../lib/listados';

const REFRESCO_MS = 30_000;
const nf = new Intl.NumberFormat('es-PE');
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '-');
const moneda = (v: number | undefined) => formatearMoneda(v ?? 0, 'PEN');

interface Columna {
  titulo: string;
  valor: (f: ResultadoFila) => string;
  csv: (f: ResultadoFila) => string | number;
  soloSegmento?: boolean;
}

// Base de los porcentajes: cuentas de la base (segmento) o cuentas gestionadas (agente).
const universo = (f: ResultadoFila) => f.cuentas ?? f.gestionadas;

const COLUMNAS: Columna[] = [
  { titulo: 'Cuentas', valor: (f) => nf.format(f.cuentas ?? 0), csv: (f) => f.cuentas ?? 0, soloSegmento: true },
  { titulo: 'Clientes', valor: (f) => nf.format(f.clientes), csv: (f) => f.clientes },
  { titulo: 'Deuda', valor: (f) => moneda(f.deuda), csv: (f) => f.deuda ?? 0, soloSegmento: true },
  { titulo: 'Gestionadas', valor: (f) => nf.format(f.gestionadas), csv: (f) => f.gestionadas },
  { titulo: '% Barrido', valor: (f) => pct(f.gestionadas, f.cuentas ?? 0), csv: (f) => pct(f.gestionadas, f.cuentas ?? 0), soloSegmento: true },
  { titulo: 'Sin gestión', valor: (f) => nf.format(f.sin_gestion ?? 0), csv: (f) => f.sin_gestion ?? 0, soloSegmento: true },
  { titulo: 'Gestiones', valor: (f) => nf.format(f.gestiones), csv: (f) => f.gestiones },
  { titulo: 'Intensidad', valor: (f) => (universo(f) > 0 ? (f.gestiones / universo(f)).toFixed(2) : '-'), csv: (f) => (universo(f) > 0 ? (f.gestiones / universo(f)).toFixed(2) : '') },
  { titulo: 'Contacto efectivo', valor: (f) => nf.format(f.contactadas), csv: (f) => f.contactadas },
  { titulo: '% CEF', valor: (f) => pct(f.contactadas, universo(f)), csv: (f) => pct(f.contactadas, universo(f)) },
  { titulo: 'Tercero', valor: (f) => nf.format(f.con_tercero), csv: (f) => f.con_tercero },
  { titulo: 'No contacto', valor: (f) => nf.format(f.no_contactadas), csv: (f) => f.no_contactadas },
  { titulo: 'Compromisos', valor: (f) => nf.format(f.compromisos), csv: (f) => f.compromisos },
  { titulo: 'Monto compromisos', valor: (f) => moneda(f.monto_compromisos), csv: (f) => f.monto_compromisos },
  { titulo: 'Acuerdo vigente', valor: (f) => nf.format(f.con_acuerdo_vigente ?? 0), csv: (f) => f.con_acuerdo_vigente ?? 0, soloSegmento: true },
  { titulo: 'Pagos confirmados', valor: (f) => moneda(f.monto_pagos), csv: (f) => f.monto_pagos },
  { titulo: 'Recaudo', valor: (f) => moneda(f.monto_recaudo), csv: (f) => f.monto_recaudo ?? 0, soloSegmento: true },
];

/** Suma las filas para la fila de total. */
function total(filas: ResultadoFila[]): ResultadoFila {
  const sumar = (c: keyof ResultadoFila) => filas.reduce((acc, f) => acc + Number(f[c] ?? 0), 0);
  return {
    grupo: 'TOTAL',
    cuentas: sumar('cuentas'),
    clientes: sumar('clientes'),
    deuda: sumar('deuda'),
    gestionadas: sumar('gestionadas'),
    sin_gestion: sumar('sin_gestion'),
    gestiones: sumar('gestiones'),
    contactadas: sumar('contactadas'),
    con_tercero: sumar('con_tercero'),
    no_contactadas: sumar('no_contactadas'),
    con_acuerdo_vigente: sumar('con_acuerdo_vigente'),
    compromisos: sumar('compromisos'),
    monto_compromisos: sumar('monto_compromisos'),
    monto_pagos: sumar('monto_pagos'),
    monto_recaudo: sumar('monto_recaudo'),
  };
}

export function Resultados() {
  const productos = useProductosActivos();
  const [idproducto, setIdproducto] = useState('');
  const [idbase, setIdbase] = useState('');
  const [bases, setBases] = useState<Base[]>([]);
  const [agrupar, setAgrupar] = useState<'segmento' | 'agente'>('segmento');
  const [datos, setDatos] = useState<ResultadosData | null>(null);
  const [cargando, setCargando] = useState(false);

  useEffect(() => {
    setIdbase('');
    setBases([]);
    setDatos(null);
    if (!idproducto) return;
    getBasesByProducto(idproducto).then(setBases).catch(() => undefined);
  }, [idproducto]);

  const cargar = useCallback(
    async (silencioso = false) => {
      if (!idbase) return;
      if (!silencioso) setCargando(true);
      try {
        setDatos(await getResultados(idbase, agrupar));
      } catch (e) {
        if (!silencioso) toast.error(mensajeError(e, 'No se pudieron cargar los resultados'));
      } finally {
        setCargando(false);
      }
    },
    [idbase, agrupar]
  );

  // Una base activa se esta gestionando: se refresca sola.
  useEffect(() => {
    cargar();
    if (!idbase) return;
    const t = setInterval(() => cargar(true), REFRESCO_MS);
    return () => clearInterval(t);
  }, [cargar, idbase]);

  const columnas = useMemo(
    () => COLUMNAS.filter((c) => agrupar === 'segmento' || !c.soloSegmento),
    [agrupar]
  );
  const filas = datos?.agrupar === agrupar ? datos.filas : [];
  const filaTotal = useMemo(() => total(filas), [filas]);

  const exportar = () => {
    if (!datos) return;
    const enc = [agrupar === 'agente' ? 'Agente' : 'Segmento', ...columnas.map((c) => c.titulo)];
    const lineas = [...filas, filaTotal].map((f) => [f.grupo, ...columnas.map((c) => c.csv(f))].join(';'));
    const blob = new Blob(['﻿' + [enc.join(';'), ...lineas].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resultados_${datos.base.nombre.replace(/\s+/g, '_')}_${agrupar}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-6 space-y-3">
      <div>
        <h1 className="text-3xl font-semibold text-gray-900">Resultados</h1>
        <p className="text-gray-600 text-xs">
          Indicadores de gestión de la cartera por base
          {datos && <> · Actualizado {new Date(datos.actualizado).toLocaleTimeString('es-PE')}{datos.base.estado === 'activo' ? ' (cada 30 s)' : ''}</>}
        </p>
      </div>

      <Card className="border-2 border-sky-400">
        <CardContent className="py-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Producto</Label>
              <Select value={idproducto} onValueChange={setIdproducto}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue placeholder="Seleccione producto" /></SelectTrigger>
                <SelectContent>
                  {productos.map((p) => <SelectItem key={p.idproducto} value={p.idproducto}>{p.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Base</Label>
              <Select value={idbase} onValueChange={setIdbase} disabled={!idproducto}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue placeholder="Seleccione base" /></SelectTrigger>
                <SelectContent>
                  {bases.map((b) => <SelectItem key={b.idbase} value={b.idbase}>{b.nombre}{b.estado !== 'activo' ? ' (inactiva)' : ''}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Agrupar por</Label>
              <Select value={agrupar} onValueChange={(v) => setAgrupar(v as 'segmento' | 'agente')}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="segmento">Segmento de cartera</SelectItem>
                  <SelectItem value="agente">Agente</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" className="h-7 text-xs" onClick={() => cargar()} disabled={!idbase || cargando}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1 ${cargando ? 'animate-spin' : ''}`} /> Actualizar
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={exportar} disabled={filas.length === 0}>
              <Download className="w-3.5 h-3.5 mr-1" /> Exportar CSV
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="border-2 border-sky-400 bg-gray-50">
        <CardContent className="py-2 px-3">
          <div className="overflow-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-gray-200 text-slate-700">
                  <th className="text-left px-2 py-1 font-semibold border-r border-gray-300">{agrupar === 'agente' ? 'Agente' : 'Segmento'}</th>
                  {columnas.map((c) => (
                    <th key={c.titulo} className="px-2 py-1 font-semibold text-right whitespace-nowrap border-r border-gray-300">{c.titulo}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!idbase ? (
                  <tr><td colSpan={columnas.length + 1} className="text-center py-8 text-gray-500">Seleccione el producto y la base</td></tr>
                ) : filas.length === 0 ? (
                  <tr><td colSpan={columnas.length + 1} className="text-center py-8 text-gray-500">{cargando ? 'Cargando...' : 'Sin información para la base'}</td></tr>
                ) : (
                  [...filas, filaTotal].map((f) => (
                    <tr key={f.grupo} className={f.grupo === 'TOTAL' ? 'bg-sky-100 font-semibold' : 'bg-white border-b border-gray-200 hover:bg-sky-50'}>
                      <td className="px-2 py-1 whitespace-nowrap border-r border-gray-200">{f.grupo}</td>
                      {columnas.map((c) => (
                        <td key={c.titulo} className="px-2 py-1 text-right whitespace-nowrap border-r border-gray-200">{c.valor(f)}</td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-slate-500 mt-2">
            CEF: contacto efectivo con el titular (directo o compromiso). {agrupar === 'segmento'
              ? 'Por segmento se usa la mejor gestión de cada cuenta; % sobre cuentas de la base.'
              : 'Por agente se cuentan las cuentas que gestionó cada uno; % sobre sus cuentas gestionadas.'}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
