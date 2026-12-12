import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, PolarAngleAxis,
  PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis, LabelList,
} from 'recharts';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Headphones, UserCheck, Handshake, FileText, Banknote, Coins, RefreshCw, ArrowLeft } from 'lucide-react';
import { toast } from '@/app/lib/mensajes';
import {
  getBasesByProducto, getIndicadores, getIndicadoresHora, getUsuarios,
  type Base, type Indicadores as IndicadoresData, type IndicadoresHora, type PerfilUsuario,
} from '../../lib/db';
import { fechaLocal, formatearMoneda, mensajeError } from '../../lib/formato';
import { useProductosActivos } from '../../lib/listados';
import { useAuth } from '../../contexts/AuthContext';

// Paleta validada (light): azul = principal, ambar = secundario, verde = terciario.
const AZUL = '#2563eb';
const VERDE = '#16a34a';
const AMBAR = '#f59e0b';
const GRIS_TEXTO = '#475569';
const REFRESCO_MS = 30_000;

const TODOS = '__todos__';

const nf = new Intl.NumberFormat('es-PE');
const moneda = (v: number) => formatearMoneda(v, 'PEN');
const diaCorto = (dia: string) => {
  const [, m, d] = dia.split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][m - 1]}`;
};
const hora = (h: number) => `${String(h).padStart(2, '0')}:00`;

function Kpi({ icono: Icono, titulo, valor }: { icono: typeof Headphones; titulo: string; valor: string }) {
  return (
    <Card className="border-2 border-sky-400">
      <CardContent className="py-3 px-4 flex items-center justify-between gap-3">
        <Icono className="w-8 h-8 text-sky-600 shrink-0" />
        <div className="text-right">
          <div className="text-xs text-slate-500">{titulo}</div>
          <div className="text-xl font-bold text-slate-800">{valor}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function Panel({ titulo, accion, children }: { titulo: string; accion?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="border-2 border-sky-400 bg-white">
      <CardContent className="py-2 px-3">
        <div className="flex items-center justify-between mb-1 min-h-7">
          <h3 className="text-sm font-semibold text-slate-700">{titulo}</h3>
          {accion}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

export function Indicadores() {
  const { currentUser } = useAuth();
  const esCobrador = currentUser?.rol === 'cobrador';
  const productos = useProductosActivos();

  const hoy = fechaLocal();
  const [desde, setDesde] = useState(() => `${hoy.slice(0, 8)}01`);
  const [hasta, setHasta] = useState(hoy);
  const [idproducto, setIdproducto] = useState(TODOS);
  const [idbase, setIdbase] = useState(TODOS);
  // null = el usuario logueado (la sesion puede llegar despues del primer render).
  const [agenteElegido, setIdusuario] = useState<string | null>(null);
  const idusuario = agenteElegido ?? currentUser?.id ?? TODOS;
  const [bases, setBases] = useState<Base[]>([]);
  const [usuarios, setUsuarios] = useState<PerfilUsuario[]>([]);

  const [datos, setDatos] = useState<IndicadoresData | null>(null);
  const [cargando, setCargando] = useState(false);
  const [actualizado, setActualizado] = useState<Date | null>(null);
  const [dia, setDia] = useState<string | null>(null);
  const [porHora, setPorHora] = useState<IndicadoresHora | null>(null);

  useEffect(() => {
    if (esCobrador) return;
    getUsuarios().then((u) => setUsuarios(u.filter((x) => x.estado === 'activo'))).catch(() => undefined);
  }, [esCobrador]);

  useEffect(() => {
    setIdbase(TODOS);
    setBases([]);
    if (idproducto === TODOS) return;
    getBasesByProducto(idproducto).then(setBases).catch(() => undefined);
  }, [idproducto]);

  const filtros = useMemo(
    () => ({
      idproducto: idproducto === TODOS ? undefined : idproducto,
      idbase: idbase === TODOS ? undefined : idbase,
      idusuario: esCobrador ? undefined : idusuario === TODOS ? 'todos' : idusuario,
    }),
    [idproducto, idbase, idusuario, esCobrador]
  );

  const cargar = useCallback(
    async (silencioso = false) => {
      if (desde > hasta) {
        toast.error('La fecha desde no puede ser mayor que la fecha hasta');
        return;
      }
      if (!silencioso) setCargando(true);
      try {
        const [general, horas] = await Promise.all([
          getIndicadores({ desde, hasta, ...filtros }),
          dia ? getIndicadoresHora({ dia, ...filtros }) : Promise.resolve(null),
        ]);
        setDatos(general);
        setPorHora(horas);
        setActualizado(new Date());
      } catch (e) {
        if (!silencioso) toast.error(mensajeError(e, 'No se pudieron cargar los indicadores'));
      } finally {
        setCargando(false);
      }
    },
    [desde, hasta, filtros, dia]
  );

  // Carga inicial, al cambiar filtros y refresco periodico ("tiempo real").
  useEffect(() => {
    cargar();
    const t = setInterval(() => cargar(true), REFRESCO_MS);
    return () => clearInterval(t);
  }, [cargar]);

  // ---- Series de los graficos ----
  const pdp = useMemo(() => {
    if (dia && porHora) return porHora.pdp.map((p) => ({ etiqueta: hora(p.hora), ...p, total: p.pagado + p.sin_pagar }));
    return (datos?.pdpPorDia ?? []).map((p) => ({ etiqueta: diaCorto(p.dia), dia: p.dia, ...p, total: p.pagado + p.sin_pagar }));
  }, [datos, dia, porHora]);

  const rendimiento = useMemo(() => {
    if (dia && porHora) return porHora.rendimiento.map((r) => ({ etiqueta: hora(r.hora), ...r }));
    return (datos?.rendimientoPorDia ?? []).map((r) => ({ etiqueta: diaCorto(r.dia), ...r }));
  }, [datos, dia, porHora]);

  const contactabilidad = useMemo(() => {
    const c = datos?.contactabilidad;
    if (!c || c.total === 0) return [];
    return [
      { nombre: 'Contacto efectivo', valor: c.cef, color: AZUL },
      { nombre: 'Tercero', valor: c.tre, color: AMBAR },
      { nombre: 'No contacto', valor: c.noc, color: VERDE },
    ].filter((x) => x.valor > 0);
  }, [datos]);

  const radar = useMemo(() => {
    if (!datos) return [];
    const { meta, real } = datos.metas;
    const pct = (r: number, m: number) => (m > 0 ? Math.round((r / m) * 100) : 0);
    return [
      { eje: '# Gestiones', real: pct(real.gestiones, meta.gestiones), meta: 100, detalle: `${nf.format(real.gestiones)} / ${nf.format(meta.gestiones)}` },
      { eje: '# CEF', real: pct(real.cef, meta.cef), meta: 100, detalle: `${nf.format(real.cef)} / ${nf.format(meta.cef)}` },
      { eje: '# Compromisos', real: pct(real.compromisos, meta.compromisos), meta: 100, detalle: `${nf.format(real.compromisos)} / ${nf.format(meta.compromisos)}` },
      { eje: 'S/. Compromisos', real: pct(real.monto_compromisos, meta.monto_compromisos), meta: 100, detalle: `${moneda(real.monto_compromisos)} / ${moneda(meta.monto_compromisos)}` },
      { eje: 'S/. Pagos', real: pct(real.monto_pagos, meta.monto_pagos), meta: 100, detalle: `${moneda(real.monto_pagos)} / ${moneda(meta.monto_pagos)}` },
    ];
  }, [datos]);

  const abrirDia = (d?: string) => {
    if (dia || !d) return;
    setDia(d);
  };

  const k = datos?.kpis;
  const nombreAgente =
    esCobrador || idusuario === currentUser?.id
      ? currentUser?.nombre
      : idusuario === TODOS
        ? 'Todos los agentes'
        : usuarios.find((u) => u.id === idusuario)?.nombre_completo;

  const volver = dia && (
    <Button variant="outline" size="sm" className="h-6 text-xs px-2" onClick={() => setDia(null)}>
      <ArrowLeft className="w-3 h-3 mr-1" /> Ver por día
    </Button>
  );

  return (
    <div className="p-6 space-y-3">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-3xl font-semibold text-gray-900">Indicadores</h1>
          <p className="text-gray-600 text-xs">
            Desempeño de: <span className="font-medium">{nombreAgente}</span>
            {actualizado && <> · Actualizado {actualizado.toLocaleTimeString('es-PE')} (cada 30 s)</>}
          </p>
        </div>
      </div>

      {/* Filtros: una sola fila sobre los graficos */}
      <Card className="border-2 border-sky-400">
        <CardContent className="py-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Desde</Label>
              <Input type="date" value={desde} max={hasta} onChange={(e) => { setDesde(e.target.value); setDia(null); }} className="h-7 text-xs border-sky-500 w-36" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Hasta</Label>
              <Input type="date" value={hasta} min={desde} onChange={(e) => { setHasta(e.target.value); setDia(null); }} className="h-7 text-xs border-sky-500 w-36" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Producto</Label>
              <Select value={idproducto} onValueChange={(v) => { setIdproducto(v); setDia(null); }}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todos</SelectItem>
                  {productos.map((p) => <SelectItem key={p.idproducto} value={p.idproducto}>{p.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Base</Label>
              <Select value={idbase} onValueChange={(v) => { setIdbase(v); setDia(null); }} disabled={idproducto === TODOS}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todas</SelectItem>
                  {bases.map((b) => <SelectItem key={b.idbase} value={b.idbase}>{b.nombre}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {!esCobrador && (
              <div className="space-y-1">
                <Label className="text-xs">Agente</Label>
                <Select value={idusuario} onValueChange={(v) => { setIdusuario(v); setDia(null); }}>
                  <SelectTrigger className="!h-7 text-xs border-sky-500 w-52"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={TODOS}>Todos los agentes</SelectItem>
                    {usuarios.map((u) => <SelectItem key={u.id} value={u.id}>{u.nombre_completo}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button size="sm" className="h-7 text-xs" onClick={() => cargar()} disabled={cargando}>
              <RefreshCw className={`w-3.5 h-3.5 mr-1 ${cargando ? 'animate-spin' : ''}`} /> Actualizar
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Kpi icono={Headphones} titulo="Clientes Gestionados" valor={nf.format(k?.clientes_gestionados ?? 0)} />
        <Kpi icono={UserCheck} titulo="Contacto Directo" valor={nf.format(k?.contacto_directo ?? 0)} />
        <Kpi icono={Handshake} titulo="Compromisos de Pago" valor={nf.format(k?.compromisos ?? 0)} />
        <Kpi icono={FileText} titulo="Monto Compromisos" valor={moneda(k?.monto_compromisos ?? 0)} />
        <Kpi icono={Banknote} titulo="Pagos Confirmados" valor={moneda(k?.monto_pagos_confirmados ?? 0)} />
        <Kpi icono={Coins} titulo="Monto Recaudo" valor={moneda(k?.monto_recaudo ?? 0)} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        <Panel titulo={dia ? `Cumplimiento del PDP · ${diaCorto(dia)} por hora de negociación` : 'Cumplimiento del PDP'} accion={volver}>
          {pdp.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400">Sin cuotas comprometidas en el periodo</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={pdp} margin={{ top: 18, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="etiqueta" tick={{ fontSize: 10, fill: GRIS_TEXTO }} />
                <YAxis tick={{ fontSize: 10, fill: GRIS_TEXTO }} width={56} />
                <Tooltip formatter={(v: number, n: string) => [moneda(v), n]} cursor={{ fill: '#f1f5f9' }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="pagado" name="Monto pagado" stackId="pdp" maxBarSize={48} fill={AZUL} stroke="#fff" strokeWidth={1}
                  cursor={dia ? undefined : 'pointer'} onClick={(d: { dia?: string }) => abrirDia(d.dia)} />
                <Bar dataKey="sin_pagar" name="Monto sin pagar" stackId="pdp" maxBarSize={48} fill={VERDE} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]}
                  cursor={dia ? undefined : 'pointer'} onClick={(d: { dia?: string }) => abrirDia(d.dia)}>
                  <LabelList dataKey="total" position="top" style={{ fontSize: 10, fill: GRIS_TEXTO }} formatter={(v: number) => nf.format(Math.round(v))} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
          {!dia && pdp.length > 0 && <p className="text-[10px] text-slate-400">Haga clic en una barra para ver el detalle por hora.</p>}
        </Panel>

        <Panel titulo={dia ? `Rendimiento por Hora · ${diaCorto(dia)}` : 'Rendimiento por Día'} accion={volver}>
          {rendimiento.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400">Sin gestiones en el periodo</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <LineChart
                data={rendimiento}
                margin={{ top: 18, right: 12, left: 0, bottom: 0 }}
                onClick={(e: { activeLabel?: string; activePayload?: { payload: { dia?: string } }[] }) =>
                  abrirDia(e?.activePayload?.[0]?.payload?.dia)}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="etiqueta" tick={{ fontSize: 10, fill: GRIS_TEXTO }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: GRIS_TEXTO }} width={36} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="gestiones" name="Q Gestiones" stroke={AZUL} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 6, cursor: dia ? 'default' : 'pointer' }}>
                  <LabelList dataKey="gestiones" position="top" style={{ fontSize: 10, fill: GRIS_TEXTO }} />
                </Line>
                <Line type="monotone" dataKey="cef" name="Q CEF" stroke={GRIS_TEXTO} strokeDasharray="5 4" strokeWidth={2} dot={{ r: 4 }} />
                <Line type="monotone" dataKey="compromisos" name="Q Compromisos" stroke={VERDE} strokeWidth={2} dot={{ r: 4 }} />
              </LineChart>
            </ResponsiveContainer>
          )}
          {!dia && rendimiento.length > 0 && <p className="text-[10px] text-slate-400">Haga clic en un punto para ver el detalle por hora.</p>}
        </Panel>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-3">
        <div className="xl:col-span-2">
          <Panel titulo="Rendimiento Comparativo">
            <div className="overflow-auto max-h-72">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0">
                  <tr className="bg-gray-200 text-slate-700">
                    <th className="text-left px-2 py-1 font-semibold">Agente</th>
                    {['Q Gest', 'Q CEF', 'Q TRE', 'Q NOC', '% CEF', 'Q PDP', 'Monto PDP', 'Q Pago', 'Monto Pago'].map((h) => (
                      <th key={h} className="px-2 py-1 font-semibold text-right whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(datos?.comparativo ?? []).length === 0 ? (
                    <tr><td colSpan={10} className="text-center py-6 text-slate-400">Sin actividad en el periodo</td></tr>
                  ) : (
                    datos!.comparativo.map((a) => (
                      <tr key={a.idusuario} className={`border-b border-gray-200 ${a.idusuario === currentUser?.id ? 'bg-sky-50 font-medium' : ''}`}>
                        <td className="px-2 py-1 uppercase whitespace-nowrap">{a.agente}</td>
                        <td className="px-2 py-1 text-right">{nf.format(a.q_gest)}</td>
                        <td className="px-2 py-1 text-right">{nf.format(a.q_cef)}</td>
                        <td className="px-2 py-1 text-right">{nf.format(a.q_tre)}</td>
                        <td className="px-2 py-1 text-right">{nf.format(a.q_noc)}</td>
                        <td className="px-2 py-1 text-right">{a.pct_cef}%</td>
                        <td className="px-2 py-1 text-right">{nf.format(a.q_pdp)}</td>
                        <td className="px-2 py-1 text-right font-semibold">{moneda(a.monto_pdp)}</td>
                        <td className="px-2 py-1 text-right">{nf.format(a.q_pago)}</td>
                        <td className="px-2 py-1 text-right">{moneda(a.monto_pago)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <Panel titulo="Contactabilidad (%)">
          {contactabilidad.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-400">Sin gestiones</div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={contactabilidad} dataKey="valor" nameKey="nombre" innerRadius="55%" outerRadius="85%" paddingAngle={1} stroke="#fff" strokeWidth={2}
                  label={({ percent }: { percent: number }) => `${Math.round(percent * 100)}%`} labelLine={false}>
                  {contactabilidad.map((c) => <Cell key={c.nombre} fill={c.color} />)}
                </Pie>
                <Tooltip formatter={(v: number, n: string) => [nf.format(v), n]} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          )}
        </Panel>

        <Panel titulo="Avance Sobre Metas KPI">
          <ResponsiveContainer width="100%" height={260}>
            <RadarChart data={radar} outerRadius="70%">
              <PolarGrid stroke="#e2e8f0" />
              <PolarAngleAxis dataKey="eje" tick={{ fontSize: 10, fill: GRIS_TEXTO }} />
              <PolarRadiusAxis tick={false} axisLine={false} domain={[0, (max: number) => Math.max(100, max)]} />
              <Radar name="Meta" dataKey="meta" stroke={VERDE} strokeDasharray="5 4" fill="none" strokeWidth={2} />
              <Radar name={esCobrador || idusuario !== TODOS ? 'Real' : 'Equipo'} dataKey="real" stroke={AZUL} fill={AZUL} fillOpacity={0.2} strokeWidth={2} dot={{ r: 4 }} />
              <Tooltip formatter={(v: number, n: string, p: { payload?: { detalle?: string } }) => [n === 'Meta' ? '100%' : `${v}% (${p.payload?.detalle})`, n]} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
            </RadarChart>
          </ResponsiveContainer>
          {datos && (
            <p className="text-[10px] text-slate-400">
              Meta diaria del producto × {datos.metas.dias} día(s){datos.metas.agentes > 1 ? ` × ${datos.metas.agentes} agentes` : ''}.
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
