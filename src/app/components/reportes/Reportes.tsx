import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import {
  AlertTriangle, ArrowDown, ArrowUp, Ban, Download, Eye, FileText, History, Lock, Pencil, Play, Plus, RotateCcw, Search, Trash2,
} from 'lucide-react';
import { toast, confirmar } from '@/app/lib/mensajes';
import { IconoTipoUsuario } from '../ui/IconoTipoUsuario';
import {
  createReporte, exportarReporte, getReporte, getReportes, getUsuarios, getVersionesReporte, probarReporte,
  setEstadoReporte, updateReporte, vistaPreviaReporte,
  type OpcionReporte, type ParametroReporte, type PerfilUsuario, type ReporteDetalle, type ReporteResumen,
  type ResultadoReporte, type TipoParametroReporte, type ValoresReporte, type VersionReporte,
} from '../../lib/db';
import { fechaLocal, formatearFechaHora, mensajeError } from '../../lib/formato';
import { useProductosActivos } from '../../lib/listados';
import { useAuth } from '../../contexts/AuthContext';

const NINGUNO = '__ninguno__';
const nf = new Intl.NumberFormat('es-PE');

const TIPOS: { valor: TipoParametroReporte; etiqueta: string }[] = [
  { valor: 'identificacion', etiqueta: 'Identificación' },
  { valor: 'producto', etiqueta: 'Producto (lista)' },
  { valor: 'rango_fecha', etiqueta: 'Fecha desde - hasta' },
  { valor: 'fecha', etiqueta: 'Fecha' },
  { valor: 'texto', etiqueta: 'Texto' },
  { valor: 'numero', etiqueta: 'Número' },
  { valor: 'usuario', etiqueta: 'Usuario (lista)' },
  { valor: 'lista', etiqueta: 'Lista de opciones' },
];

const DEFECTOS: Partial<Record<TipoParametroReporte, OpcionReporte[]>> = {
  fecha: [
    { valor: 'hoy', etiqueta: 'Hoy' },
    { valor: 'inicio_mes', etiqueta: 'Inicio de mes' },
    { valor: 'fin_mes', etiqueta: 'Fin de mes' },
  ],
  rango_fecha: [
    { valor: 'hoy', etiqueta: 'Hoy' },
    { valor: 'inicio_mes', etiqueta: 'Mes en curso' },
    { valor: 'mes_anterior', etiqueta: 'Mes anterior' },
  ],
};

// =====================================================
// Valores de los parametros
// =====================================================

function fechaToken(token: string | null): string {
  const hoy = new Date();
  if (token === 'inicio_mes') return fechaLocal(new Date(hoy.getFullYear(), hoy.getMonth(), 1));
  if (token === 'fin_mes') return fechaLocal(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0));
  if (token === 'hoy') return fechaLocal(hoy);
  return token ?? '';
}

function rangoToken(token: string | null): { desde: string; hasta: string } {
  const hoy = new Date();
  if (token === 'hoy') return { desde: fechaLocal(hoy), hasta: fechaLocal(hoy) };
  if (token === 'inicio_mes') return { desde: fechaToken('inicio_mes'), hasta: fechaLocal(hoy) };
  if (token === 'mes_anterior') {
    return {
      desde: fechaLocal(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)),
      hasta: fechaLocal(new Date(hoy.getFullYear(), hoy.getMonth(), 0)),
    };
  }
  return { desde: '', hasta: '' };
}

function valoresIniciales(parametros: ParametroReporte[]): ValoresReporte {
  const v: ValoresReporte = {};
  for (const p of parametros) {
    if (p.tipo === 'rango_fecha') v[p.nombre] = rangoToken(p.valor_defecto);
    else if (p.tipo === 'fecha') v[p.nombre] = fechaToken(p.valor_defecto);
    else v[p.nombre] = p.valor_defecto ?? '';
  }
  return v;
}

/** Formulario de entrada: lo usan la ejecucion y la prueba del editor. */
function FormularioParametros({
  parametros, opciones, valores, onChange,
}: {
  parametros: ParametroReporte[];
  opciones: { productos?: OpcionReporte[]; usuarios?: OpcionReporte[] };
  valores: ValoresReporte;
  onChange: (v: ValoresReporte) => void;
}) {
  const poner = (nombre: string, valor: ValoresReporte[string]) => onChange({ ...valores, [nombre]: valor });

  if (!parametros.length) return <p className="text-xs text-slate-500">Este reporte no tiene parámetros.</p>;

  return (
    <div className="flex flex-wrap items-end gap-3">
      {parametros.map((p) => {
        const etiqueta = <Label className="text-xs">{p.etiqueta}{p.obligatorio ? ' *' : ''}</Label>;
        const valor = valores[p.nombre];
        if (p.tipo === 'rango_fecha') {
          const r = (typeof valor === 'object' ? valor : {}) as { desde?: string; hasta?: string };
          return (
            <div key={p.nombre} className="space-y-1">
              {etiqueta}
              <div className="flex items-center gap-1">
                <Input type="date" value={r.desde ?? ''} max={r.hasta || undefined} onChange={(e) => poner(p.nombre, { ...r, desde: e.target.value })} className="h-7 text-xs border-sky-500 w-36" />
                <span className="text-xs text-slate-500">a</span>
                <Input type="date" value={r.hasta ?? ''} min={r.desde || undefined} onChange={(e) => poner(p.nombre, { ...r, hasta: e.target.value })} className="h-7 text-xs border-sky-500 w-36" />
              </div>
            </div>
          );
        }
        if (p.tipo === 'producto' || p.tipo === 'usuario' || p.tipo === 'lista') {
          const lista = p.tipo === 'lista' ? p.opciones ?? [] : (p.tipo === 'producto' ? opciones.productos : opciones.usuarios) ?? [];
          return (
            <div key={p.nombre} className="space-y-1">
              {etiqueta}
              <Select value={(valor as string) || NINGUNO} onValueChange={(v) => poner(p.nombre, v === NINGUNO ? '' : v)}>
                <SelectTrigger className="!h-7 text-xs border-sky-500 w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NINGUNO}>{p.obligatorio ? 'Seleccione' : 'Todos'}</SelectItem>
                  {lista.map((o) => <SelectItem key={o.valor} value={o.valor}>{o.etiqueta}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          );
        }
        return (
          <div key={p.nombre} className="space-y-1">
            {etiqueta}
            <div className="relative">
              {p.tipo === 'identificacion' && <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />}
              <Input
                type={p.tipo === 'fecha' ? 'date' : p.tipo === 'numero' ? 'number' : 'text'}
                value={(valor as string) ?? ''}
                maxLength={p.tipo === 'identificacion' ? 30 : 200}
                placeholder={p.tipo === 'identificacion' ? 'Identificación' : ''}
                onChange={(e) => poner(p.nombre, e.target.value)}
                className={`h-7 text-xs border-sky-500 ${p.tipo === 'fecha' ? 'w-36' : 'w-44'} ${p.tipo === 'identificacion' ? 'pl-7' : ''}`}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TablaResultado({ resultado, vacio }: { resultado: ResultadoReporte | null; vacio: string }) {
  if (!resultado) return <p className="text-center py-8 text-gray-500 text-xs">{vacio}</p>;
  return (
    <div className="overflow-auto max-h-[55vh]">
      <table className="w-full text-xs border-collapse">
        <thead className="sticky top-0">
          <tr className="bg-gray-200 text-slate-700">
            {resultado.columnas.map((c, i) => (
              <th key={`${c}-${i}`} className="text-left px-2 py-1 font-semibold border-r border-gray-300 whitespace-nowrap">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {resultado.filas.length === 0 ? (
            <tr><td colSpan={Math.max(resultado.columnas.length, 1)} className="text-center py-8 text-gray-500">Sin registros para los parámetros indicados</td></tr>
          ) : (
            resultado.filas.map((f, i) => (
              <tr key={i} className="bg-white border-b border-gray-200 hover:bg-sky-50">
                {f.map((v, j) => (
                  <td key={j} className="px-2 py-1 whitespace-nowrap max-w-72 truncate border-r border-gray-100" title={v ?? ''}>{v ?? ''}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

// =====================================================
// Editor (solo administradores)
// =====================================================

interface ParametroEditable extends ParametroReporte {
  clave: number;
  opcionesTexto: string;
}

let secuencia = 0;
const nuevaClave = () => ++secuencia;

function aEditable(p: ParametroReporte): ParametroEditable {
  return {
    ...p,
    clave: nuevaClave(),
    opcionesTexto: (p.opciones ?? []).map((o) => (o.etiqueta && o.etiqueta !== o.valor ? `${o.valor}=${o.etiqueta}` : o.valor)).join('; '),
  };
}

/** "A=Activo; I=Inactivo" -> opciones. */
function leerOpciones(texto: string): OpcionReporte[] {
  return texto
    .split(';')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const [valor, ...resto] = x.split('=');
      return { valor: valor.trim(), etiqueta: (resto.join('=') || valor).trim() };
    });
}

const PLANTILLAS: { etiqueta: string; parametro: Omit<ParametroReporte, 'opciones' | 'valor_defecto'> & { valor_defecto?: string | null } }[] = [
  { etiqueta: 'Identificación', parametro: { nombre: 'identificacion', etiqueta: 'Identificación', tipo: 'identificacion', obligatorio: false } },
  { etiqueta: 'Producto', parametro: { nombre: 'idproducto', etiqueta: 'Producto', tipo: 'producto', obligatorio: false } },
  { etiqueta: 'Fecha desde - hasta', parametro: { nombre: 'fecha', etiqueta: 'Fecha', tipo: 'rango_fecha', obligatorio: true, valor_defecto: 'inicio_mes' } },
];

function aDefinicion(p: ParametroEditable): ParametroReporte {
  return {
    nombre: p.nombre.trim(),
    etiqueta: p.etiqueta.trim(),
    tipo: p.tipo,
    obligatorio: p.obligatorio,
    opciones: p.tipo === 'lista' ? leerOpciones(p.opcionesTexto) : null,
    valor_defecto: p.valor_defecto || null,
  };
}

function huellaDefinicion(origen: string, sentencia: string, parametros: ParametroReporte[]) {
  return JSON.stringify({ origen, sentencia: sentencia.trim(), parametros });
}

function EditorReporte({
  abierto, idreporte, onCerrar, onGuardado,
}: {
  abierto: boolean;
  idreporte: string | null;
  onCerrar: () => void;
  onGuardado: (id: string) => void;
}) {
  const productos = useProductosActivos();
  const [usuarios, setUsuarios] = useState<PerfilUsuario[]>([]);
  const [cargando, setCargando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [probando, setProbando] = useState(false);

  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [motivo, setMotivo] = useState('');
  const [motivoCambio, setMotivoCambio] = useState('');
  const [origen, setOrigen] = useState<'consulta' | 'funcion'>('consulta');
  const [sentencia, setSentencia] = useState('');
  const [limite, setLimite] = useState('100000');
  const [version, setVersion] = useState(1);
  const [parametros, setParametros] = useState<ParametroEditable[]>([]);
  const [asignados, setAsignados] = useState<string[]>([]);
  const [valoresPrueba, setValoresPrueba] = useState<ValoresReporte>({});
  const [resultado, setResultado] = useState<ResultadoReporte | null>(null);
  const [errorGuardar, setErrorGuardar] = useState<string | null>(null);
  // Huella de la definicion cargada: si cambia, el servidor crea una version
  // nueva y exige el motivo del cambio.
  const original = useRef<string | null>(null);
  const refMotivoCambio = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!abierto) return;
    setErrorGuardar(null);
    original.current = null;
    getUsuarios().then((u) => setUsuarios(u.filter((x) => x.estado === 'activo'))).catch(() => undefined);
    setResultado(null);
    setMotivoCambio('');
    if (!idreporte) {
      setNombre(''); setDescripcion(''); setMotivo(''); setOrigen('consulta'); setSentencia('');
      setLimite('100000'); setParametros([]); setAsignados([]); setValoresPrueba({});
      return;
    }
    setCargando(true);
    getReporte(idreporte)
      .then((r) => {
        setNombre(r.nombre);
        setDescripcion(r.descripcion ?? '');
        setMotivo(r.motivo ?? '');
        setOrigen(r.tipo_origen);
        setSentencia(r.sentencia ?? '');
        setLimite(String(r.limite_filas));
        setVersion(r.version);
        setParametros(r.parametros.map(aEditable));
        original.current = huellaDefinicion(r.tipo_origen, r.sentencia ?? '', r.parametros.map((p) => aDefinicion(aEditable(p))));
        setAsignados(r.usuarios ?? []);
        setValoresPrueba(valoresIniciales(r.parametros));
      })
      .catch((e) => toast.error(mensajeError(e, 'No se pudo cargar el reporte')))
      .finally(() => setCargando(false));
  }, [abierto, idreporte]);

  const definicionParametros = useMemo(() => parametros.map(aDefinicion), [parametros]);
  const cambiaDefinicion =
    !!idreporte && original.current !== null && original.current !== huellaDefinicion(origen, sentencia, definicionParametros);

  const cambiar = (clave: number, cambios: Partial<ParametroEditable>) =>
    setParametros((ps) => ps.map((p) => (p.clave === clave ? { ...p, ...cambios } : p)));

  const agregar = (base?: (typeof PLANTILLAS)[number]['parametro']) => {
    const existentes = new Set(parametros.map((p) => p.nombre));
    let nombreNuevo = base?.nombre ?? 'parametro';
    for (let i = 2; existentes.has(nombreNuevo); i++) nombreNuevo = `${base?.nombre ?? 'parametro'}${i}`;
    const p: ParametroEditable = {
      nombre: nombreNuevo,
      etiqueta: base?.etiqueta ?? 'Parámetro',
      tipo: base?.tipo ?? 'texto',
      obligatorio: base?.obligatorio ?? false,
      opciones: null,
      valor_defecto: base?.valor_defecto ?? null,
      clave: nuevaClave(),
      opcionesTexto: '',
    };
    setParametros((ps) => [...ps, p]);
    setValoresPrueba((v) => ({ ...v, ...valoresIniciales([p]) }));
  };

  const mover = (i: number, d: -1 | 1) =>
    setParametros((ps) => {
      const j = i + d;
      if (j < 0 || j >= ps.length) return ps;
      const copia = [...ps];
      [copia[i], copia[j]] = [copia[j], copia[i]];
      return copia;
    });

  const ayudaMarcadores = definicionParametros
    .map((p) => (p.tipo === 'rango_fecha' ? `:${p.nombre}_desde, :${p.nombre}_hasta` : `:${p.nombre}`))
    .join(', ');

  const probar = async () => {
    setProbando(true);
    try {
      setResultado(
        await probarReporte({
          idreporte: idreporte ?? undefined,
          nombre: nombre || '(sin guardar)',
          descripcion,
          tipo_origen: origen,
          sentencia,
          limite_filas: Number(limite),
          parametros: definicionParametros,
          valores: valoresPrueba,
        })
      );
    } catch (e) {
      setResultado(null);
      toast.error(mensajeError(e, 'La prueba falló'));
    } finally {
      setProbando(false);
    }
  };

  const guardar = async () => {
    setErrorGuardar(null);
    if (cambiaDefinicion && motivoCambio.trim().length < 10) {
      setErrorGuardar('Cambió la consulta o los parámetros: indique el motivo del cambio (mínimo 10 caracteres).');
      refMotivoCambio.current?.focus();
      return;
    }
    setGuardando(true);
    const datos = {
      nombre, descripcion, tipo_origen: origen, sentencia, limite_filas: Number(limite),
      parametros: definicionParametros, usuarios: asignados,
    };
    try {
      if (idreporte) {
        const r = await updateReporte(idreporte, { ...datos, motivo_cambio: motivoCambio });
        toast.success(r.nuevaVersion ? `Reporte actualizado: versión ${r.version}` : 'Reporte actualizado');
        onGuardado(idreporte);
      } else {
        const r = await createReporte({ ...datos, motivo });
        toast.success('Reporte creado');
        onGuardado(r.idreporte);
      }
    } catch (e) {
      const mensaje = mensajeError(e, 'No se pudo guardar el reporte');
      setErrorGuardar(mensaje);
      toast.error(mensaje);
    } finally {
      setGuardando(false);
    }
  };

  const noAdmins = usuarios.filter((u) => u.tipo_usuario !== 'Administrador');
  const toggleUsuario = (id: string) => setAsignados((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));

  return (
    <Dialog open={abierto} onOpenChange={(o) => { if (!o) onCerrar(); }}>
      <DialogContent className="text-xs w-[1080px] sm:max-w-[96vw] max-h-[94vh] overflow-y-auto">
        <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
          <DialogTitle>{idreporte ? 'Editar Reporte' : 'Nuevo Reporte'}</DialogTitle>
          <DialogDescription>
            Defina la consulta, sus parámetros de entrada y quién puede generarlo. Cada cambio en la consulta crea una nueva versión.
          </DialogDescription>
        </DialogHeader>

        <fieldset disabled={cargando} className="space-y-3">
          <div className="grid grid-cols-[1fr_160px] gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-600">Nombre del reporte *</Label>
              <Input value={nombre} maxLength={150} onChange={(e) => setNombre(e.target.value)} className="h-7 text-xs border-sky-500" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-600">Límite de filas</Label>
              <Input type="number" min={1} max={500000} value={limite} onChange={(e) => setLimite(e.target.value)} className="h-7 text-xs border-sky-500" />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-medium text-slate-600">Descripción</Label>
            <Input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Qué muestra el reporte" className="h-7 text-xs border-sky-500" />
          </div>
          {idreporte ? (
            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-600">Motivo de creación</Label>
              <p className="min-h-7 px-2 py-1 rounded-md bg-gray-100 text-slate-600">{motivo}</p>
            </div>
          ) : (
            <div className="space-y-1">
              <Label className="text-xs font-medium text-slate-600">Motivo de creación *</Label>
              <Input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Quién lo solicita y para qué se usará" className="h-7 text-xs border-sky-500" />
            </div>
          )}

          <div className="border-2 border-sky-400 rounded-md p-2 space-y-2">
            <div className="flex items-end gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-slate-600">Origen de los datos</Label>
                <Select value={origen} onValueChange={(v) => setOrigen(v as 'consulta' | 'funcion')}>
                  <SelectTrigger className="!h-7 text-xs border-sky-500 w-64"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="consulta">Consulta SQL</SelectItem>
                    <SelectItem value="funcion">Función / procedimiento almacenado</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-[11px] text-slate-500 flex-1">
                {origen === 'consulta'
                  ? <>Una sola sentencia SELECT o WITH. Use los parámetros como {ayudaMarcadores || ':nombre'}. Para un filtro opcional: <code className="bg-gray-100 px-1">(:identificacion IS NULL OR c.identificacion = :identificacion)</code></>
                  : 'Nombre de una función que devuelva filas (RETURNS TABLE o SETOF). Recibe los parámetros en el orden de la lista; un rango de fechas envía desde y hasta.'}
              </p>
            </div>
            {origen === 'consulta' ? (
              <Textarea
                value={sentencia}
                onChange={(e) => setSentencia(e.target.value)}
                spellCheck={false}
                placeholder={'SELECT c.identificacion, c.nombrecompleto, c.deudatotal\nFROM cuenta_gestion c\nWHERE (:idproducto IS NULL OR c.idproducto = :idproducto)'}
                className="min-h-[170px] text-xs font-mono border-sky-500"
              />
            ) : (
              <Input value={sentencia} onChange={(e) => setSentencia(e.target.value)} placeholder="public.fn_mi_reporte" className="h-7 text-xs font-mono border-sky-500 w-96" />
            )}
          </div>

          <div className="border-2 border-sky-400 rounded-md p-2 space-y-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Parámetros de entrada ({parametros.length})</span>
              <span className="text-slate-500 ml-2">Agregar:</span>
              {PLANTILLAS.map((t) => (
                <Button key={t.etiqueta} type="button" variant="outline" size="sm" className="h-6 text-xs px-2" onClick={() => agregar(t.parametro)}>
                  <Plus className="w-3 h-3 mr-1" />{t.etiqueta}
                </Button>
              ))}
              <Button type="button" variant="outline" size="sm" className="h-6 text-xs px-2" onClick={() => agregar()}>
                <Plus className="w-3 h-3 mr-1" />Otro
              </Button>
            </div>
            {parametros.length > 0 && (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-gray-200 text-slate-700">
                    {['Nombre en la consulta', 'Etiqueta', 'Tipo', 'Oblig.', 'Opciones / valor por defecto', ''].map((h) => (
                      <th key={h} className="text-left px-2 py-1 font-semibold border-r border-gray-300 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parametros.map((p, i) => (
                    <tr key={p.clave} className="bg-white border-b border-gray-200">
                      <td className="px-1 py-1">
                        <div className="flex items-center gap-0.5">
                          <span className="text-slate-400 font-mono">:</span>
                          <Input value={p.nombre} onChange={(e) => cambiar(p.clave, { nombre: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} className="h-6 text-xs font-mono border-sky-500 w-36" />
                        </div>
                      </td>
                      <td className="px-1 py-1"><Input value={p.etiqueta} onChange={(e) => cambiar(p.clave, { etiqueta: e.target.value })} className="h-6 text-xs border-sky-500 w-40" /></td>
                      <td className="px-1 py-1">
                        <Select value={p.tipo} onValueChange={(v) => cambiar(p.clave, { tipo: v as TipoParametroReporte, valor_defecto: null })}>
                          <SelectTrigger className="!h-6 text-xs border-sky-500 w-40"><SelectValue /></SelectTrigger>
                          <SelectContent>{TIPOS.map((t) => <SelectItem key={t.valor} value={t.valor}>{t.etiqueta}</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className="px-2 py-1 text-center"><Checkbox checked={p.obligatorio} onCheckedChange={(v) => cambiar(p.clave, { obligatorio: !!v })} /></td>
                      <td className="px-1 py-1">
                        <div className="flex items-center gap-1">
                          {p.tipo === 'lista' && (
                            <Input value={p.opcionesTexto} onChange={(e) => cambiar(p.clave, { opcionesTexto: e.target.value })} placeholder="A=Activo; I=Inactivo" className="h-6 text-xs border-sky-500 w-52" />
                          )}
                          {DEFECTOS[p.tipo] || p.tipo === 'lista' ? (
                            <Select value={p.valor_defecto || NINGUNO} onValueChange={(v) => cambiar(p.clave, { valor_defecto: v === NINGUNO ? null : v })}>
                              <SelectTrigger className="!h-6 text-xs border-sky-500 w-36"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NINGUNO}>Sin valor inicial</SelectItem>
                                {(DEFECTOS[p.tipo] ?? leerOpciones(p.opcionesTexto)).map((o) => <SelectItem key={o.valor} value={o.valor}>{o.etiqueta}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          ) : p.tipo === 'producto' || p.tipo === 'usuario' ? (
                            <span className="text-slate-400">Lista del sistema</span>
                          ) : (
                            <Input value={p.valor_defecto ?? ''} onChange={(e) => cambiar(p.clave, { valor_defecto: e.target.value })} placeholder="Valor inicial (opcional)" className="h-6 text-xs border-sky-500 w-40" />
                          )}
                        </div>
                      </td>
                      <td className="px-1 py-1">
                        <div className="flex gap-0.5">
                          <Button type="button" variant="ghost" size="icon" className="h-6 w-6" title="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp className="w-3.5 h-3.5" /></Button>
                          <Button type="button" variant="ghost" size="icon" className="h-6 w-6" title="Bajar" disabled={i === parametros.length - 1} onClick={() => mover(i, 1)}><ArrowDown className="w-3.5 h-3.5" /></Button>
                          <Button type="button" variant="ghost" size="icon" className="h-6 w-6" title="Quitar" onClick={() => setParametros((ps) => ps.filter((x) => x.clave !== p.clave))}><Trash2 className="w-3.5 h-3.5 text-red-600" /></Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium text-slate-600">Usuarios con acceso ({asignados.length}) · los administradores tienen acceso a todos los reportes</Label>
            <div className="border-2 border-sky-500 rounded-md max-h-32 overflow-y-auto p-1 grid grid-cols-3 gap-x-2">
              {noAdmins.length === 0 && <span className="text-slate-500 p-1">No hay usuarios activos que no sean administradores</span>}
              {noAdmins.map((u) => (
                <label key={u.id} className="flex items-center gap-2 px-1 py-0.5 hover:bg-gray-100 rounded cursor-pointer text-xs">
                  <Checkbox checked={asignados.includes(u.id)} onCheckedChange={() => toggleUsuario(u.id)} />
                  <IconoTipoUsuario tipo={u.tipo_usuario} tamano="xs" />
                  <span className="truncate">{u.nombre_completo}</span>
                  <span className="text-[10px] text-slate-400">{u.tipo_usuario}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="border-2 border-sky-400 rounded-md p-2 space-y-2 bg-gray-50">
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <FormularioParametros
                  parametros={definicionParametros}
                  opciones={{
                    productos: productos.map((x) => ({ valor: x.idproducto, etiqueta: x.nombre })),
                    usuarios: usuarios.map((u) => ({ valor: u.id, etiqueta: u.nombre_completo })),
                  }}
                  valores={valoresPrueba}
                  onChange={setValoresPrueba}
                />
              </div>
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={probar} disabled={probando || !sentencia.trim()}>
                <Play className="w-3.5 h-3.5 mr-1" /> {probando ? 'Probando...' : 'Probar consulta'}
              </Button>
            </div>
            {resultado && (
              <>
                <p className="text-[11px] text-slate-500">Prueba: {resultado.filas.length} fila(s){resultado.truncado ? ` (se muestran las primeras ${resultado.limite})` : ''} · {resultado.duracion_ms} ms</p>
                <TablaResultado resultado={resultado} vacio="" />
              </>
            )}
          </div>

          {cambiaDefinicion && (
            <div className="border-2 border-amber-400 bg-amber-50 rounded-md p-2 space-y-1">
              <Label className="text-xs font-medium text-amber-900">
                Cambió la consulta o los parámetros: se creará la versión {version + 1}. Motivo del cambio *
              </Label>
              <Input
                ref={refMotivoCambio}
                value={motivoCambio}
                onChange={(e) => { setMotivoCambio(e.target.value); setErrorGuardar(null); }}
                placeholder="Qué se cambió y por qué (mínimo 10 caracteres)"
                className="h-7 text-xs border-amber-500 bg-white"
              />
            </div>
          )}

          {errorGuardar && (
            <div className="flex items-start gap-2 border border-red-300 bg-red-50 text-red-700 rounded-md px-2 py-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
              <span>{errorGuardar}</span>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <Button className="flex-1 !h-7" onClick={guardar} disabled={guardando}>{guardando ? 'Guardando...' : idreporte ? 'Guardar cambios' : 'Crear Reporte'}</Button>
            <Button className="flex-1 !h-7 bg-black hover:bg-gray-800 text-white" onClick={onCerrar}>Cancelar</Button>
          </div>
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}

// =====================================================
// Pantalla
// =====================================================

export function Reportes() {
  const { currentUser } = useAuth();
  const admin = currentUser?.rol === 'admin';

  const [reportes, setReportes] = useState<ReporteResumen[]>([]);
  const [cargandoLista, setCargandoLista] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<ReporteDetalle | null>(null);
  const [valores, setValores] = useState<ValoresReporte>({});
  const [resultado, setResultado] = useState<ResultadoReporte | null>(null);
  const [ejecutando, setEjecutando] = useState<'vista' | 'csv' | null>(null);

  const [editor, setEditor] = useState<{ abierto: boolean; id: string | null }>({ abierto: false, id: null });
  const [versiones, setVersiones] = useState<{ reporte: ReporteResumen; filas: VersionReporte[] } | null>(null);

  const cargarLista = useCallback(async () => {
    setCargandoLista(true);
    try {
      setReportes(await getReportes());
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudieron cargar los reportes'));
    } finally {
      setCargandoLista(false);
    }
  }, []);

  useEffect(() => { cargarLista(); }, [cargarLista]);

  useEffect(() => {
    setDetalle(null);
    setResultado(null);
    if (!seleccionado) return;
    getReporte(seleccionado)
      .then((d) => {
        setDetalle(d);
        setValores(valoresIniciales(d.parametros));
      })
      .catch((e) => toast.error(mensajeError(e, 'No se pudo abrir el reporte')));
  }, [seleccionado]);

  const filtrados = useMemo(() => {
    const t = busqueda.trim().toLowerCase();
    return t ? reportes.filter((r) => `${r.nombre} ${r.descripcion ?? ''}`.toLowerCase().includes(t)) : reportes;
  }, [reportes, busqueda]);

  const vistaPrevia = async () => {
    if (!detalle) return;
    setEjecutando('vista');
    try {
      setResultado(await vistaPreviaReporte(detalle.idreporte, valores));
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo generar la vista previa'));
    } finally {
      setEjecutando(null);
    }
  };

  const exportar = async () => {
    if (!detalle) return;
    setEjecutando('csv');
    try {
      const r = await exportarReporte(detalle.idreporte, valores);
      if (r.truncado) toast.warning(`Se exportaron ${nf.format(r.registros)} registros: el resultado supera el límite del reporte. Acote los parámetros.`);
      else toast.success(`${nf.format(r.registros)} registro(s) exportado(s) a ${r.archivo}`);
      cargarLista();
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo exportar el reporte'));
    } finally {
      setEjecutando(null);
    }
  };

  const cambiarEstado = async (r: ReporteResumen) => {
    const nuevo = r.estado === 'activo' ? 'inactivo' : 'activo';
    if (nuevo === 'inactivo' && !(await confirmar(`¿Desactivar el reporte "${r.nombre}"? Los usuarios dejarán de verlo.`))) return;
    try {
      await setEstadoReporte(r.idreporte, nuevo);
      toast.success(nuevo === 'activo' ? 'Reporte activado' : 'Reporte desactivado');
      await cargarLista();
      if (seleccionado === r.idreporte) setSeleccionado(null);
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cambiar el estado'));
    }
  };

  const verVersiones = async (r: ReporteResumen) => {
    try {
      setVersiones({ reporte: r, filas: await getVersionesReporte(r.idreporte) });
    } catch (e) {
      toast.error(mensajeError(e, 'No se pudo cargar el historial'));
    }
  };

  return (
    <div className="p-6 space-y-3">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-gray-900">Reportes</h1>
          <p className="text-gray-600 text-xs">
            {admin ? 'Cree reportes con parámetros, asígnelos a usuarios y revise quién los genera' : 'Reportes habilitados para su usuario'}
          </p>
        </div>
        {admin && (
          <Button size="sm" className="h-7 text-xs" onClick={() => setEditor({ abierto: true, id: null })}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Nuevo Reporte
          </Button>
        )}
      </div>

      <div className="grid grid-cols-[320px_1fr] gap-3 items-start">
        <Card className="border-2 border-sky-400">
          <CardContent className="py-3 px-2 space-y-2">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar reporte" className="h-7 text-xs border-sky-500 pl-7" />
            </div>
            <div className="space-y-1 max-h-[68vh] overflow-y-auto">
              {filtrados.length === 0 && (
                <p className="text-center py-6 text-xs text-gray-500">{cargandoLista ? 'Cargando...' : 'No tiene reportes asignados'}</p>
              )}
              {filtrados.map((r) => (
                <div
                  key={r.idreporte}
                  onClick={() => setSeleccionado(r.idreporte)}
                  className={`rounded-md border px-2 py-1.5 cursor-pointer text-xs ${seleccionado === r.idreporte ? 'border-sky-500 bg-sky-50' : 'border-gray-200 hover:bg-gray-50'} ${r.estado !== 'activo' ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-slate-800 truncate">{r.nombre}</p>
                      {r.descripcion && <p className="text-[11px] text-slate-500 line-clamp-2">{r.descripcion}</p>}
                      <div className="flex flex-wrap gap-1 mt-1">
                        {r.predeterminado && <span className="px-1.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px]">Predeterminado</span>}
                        {r.solo_admin && <span className="px-1.5 rounded-full bg-amber-100 text-amber-800 text-[10px] inline-flex items-center gap-0.5"><Lock className="w-2.5 h-2.5" />Solo administradores</span>}
                        {r.estado !== 'activo' && <span className="px-1.5 rounded-full bg-red-100 text-red-700 text-[10px]">Inactivo</span>}
                        {admin && <span className="px-1.5 rounded-full bg-gray-100 text-gray-600 text-[10px]">v{r.version}{!r.solo_admin ? ` · ${r.usuarios} usuario(s)` : ''}</span>}
                      </div>
                    </div>
                    {admin && (
                      <div className="flex flex-col gap-0.5" onClick={(e) => e.stopPropagation()}>
                        {!r.predeterminado && (
                          <Button variant="ghost" size="icon" className="h-5 w-5" title="Editar" onClick={() => setEditor({ abierto: true, id: r.idreporte })}><Pencil className="w-3.5 h-3.5 text-sky-600" /></Button>
                        )}
                        <Button variant="ghost" size="icon" className="h-5 w-5" title="Versiones" onClick={() => verVersiones(r)}><History className="w-3.5 h-3.5 text-slate-600" /></Button>
                        {!r.predeterminado && (
                          <Button variant="ghost" size="icon" className="h-5 w-5" title={r.estado === 'activo' ? 'Desactivar' : 'Activar'} onClick={() => cambiarEstado(r)}>
                            {r.estado === 'activo' ? <Ban className="w-3.5 h-3.5 text-red-600" /> : <RotateCcw className="w-3.5 h-3.5 text-green-600" />}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <div className="space-y-3 min-w-0">
          {!detalle ? (
            <Card className="border-2 border-sky-400 bg-gray-50">
              <CardContent className="py-16 text-center text-xs text-gray-500">
                Seleccione un reporte de la lista para ingresar sus parámetros y generarlo
              </CardContent>
            </Card>
          ) : (
            <>
              <Card className="border-2 border-sky-400">
                <CardContent className="py-3 space-y-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-800">{detalle.nombre}</h2>
                    {detalle.descripcion && <p className="text-xs text-slate-500">{detalle.descripcion}</p>}
                  </div>
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="flex-1 min-w-0">
                      <FormularioParametros parametros={detalle.parametros} opciones={detalle.opciones} valores={valores} onChange={setValores} />
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={vistaPrevia} disabled={!!ejecutando || detalle.estado !== 'activo'}>
                        <Eye className="w-3.5 h-3.5 mr-1" /> {ejecutando === 'vista' ? 'Generando...' : 'Vista previa'}
                      </Button>
                      <Button size="sm" className="h-7 text-xs" onClick={exportar} disabled={!!ejecutando || detalle.estado !== 'activo'}>
                        <Download className="w-3.5 h-3.5 mr-1" /> {ejecutando === 'csv' ? 'Exportando...' : 'Exportar CSV'}
                      </Button>
                    </div>
                  </div>
                  {detalle.estado !== 'activo' && <p className="text-xs text-red-600">El reporte está inactivo: actívelo para generarlo.</p>}
                </CardContent>
              </Card>

              <Card className="border-2 border-sky-400 bg-gray-50">
                <CardContent className="py-2 px-3 space-y-1">
                  {resultado && (
                    <p className="text-[11px] text-slate-500">
                      {resultado.truncado
                        ? `Vista previa: primeras ${nf.format(resultado.filas.length)} filas. Exporte el CSV para obtener el resultado completo (hasta ${nf.format(detalle.limite_filas)} filas).`
                        : `${nf.format(resultado.filas.length)} registro(s)`}
                      {` · ${resultado.duracion_ms} ms`}
                    </p>
                  )}
                  <TablaResultado resultado={resultado} vacio="Ingrese los parámetros y pulse Vista previa, o exporte directamente a CSV" />
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>

      <EditorReporte
        abierto={editor.abierto}
        idreporte={editor.id}
        onCerrar={() => setEditor({ abierto: false, id: null })}
        onGuardado={async (id) => {
          setEditor({ abierto: false, id: null });
          await cargarLista();
          setSeleccionado(null);
          setTimeout(() => setSeleccionado(id), 0);
        }}
      />

      <Dialog open={!!versiones} onOpenChange={(o) => { if (!o) setVersiones(null); }}>
        <DialogContent className="text-xs w-[860px] sm:max-w-[94vw] max-h-[90vh] overflow-y-auto">
          <DialogHeader className="bg-gradient-to-r from-sky-100 to-indigo-100 -mx-6 -mt-6 px-4 py-2 rounded-t-lg mb-2 border-b border-sky-200">
            <DialogTitle>Versiones · {versiones?.reporte.nombre}</DialogTitle>
            <DialogDescription>Cada versión guarda la consulta y los parámetros con los que se generaron los reportes</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {versiones?.filas.map((v) => (
              <div key={v.version} className="border border-gray-200 rounded-md p-2 space-y-1">
                <div className="flex flex-wrap gap-x-4 text-slate-600">
                  <span className="font-semibold text-slate-800">Versión {v.version}</span>
                  <span>{formatearFechaHora(v.fechacreacion)}</span>
                  <span>{v.usuario}</span>
                  <span>{v.tipo_origen === 'funcion' ? 'Función' : 'Consulta SQL'}</span>
                  <span>Parámetros: {v.parametros.map((p) => p.etiqueta).join(', ') || 'ninguno'}</span>
                </div>
                <p><span className="text-slate-500">Motivo:</span> {v.motivo}</p>
                <pre className="bg-gray-50 border border-gray-200 rounded p-2 font-mono text-[11px] whitespace-pre-wrap max-h-48 overflow-auto">{v.sentencia}</pre>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
