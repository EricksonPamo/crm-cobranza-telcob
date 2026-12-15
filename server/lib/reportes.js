import pg from 'pg';
import { config } from '../config.js';
import { HttpError, badRequest } from './http.js';

// Motor de reportes personalizados: interpreta la sentencia del administrador,
// la convierte en una consulta parametrizada y la ejecuta con el rol de solo
// lectura crm_reportes. Ver docs/reportes.md.

export const TIPOS_PARAMETRO = ['texto', 'identificacion', 'numero', 'fecha', 'rango_fecha', 'producto', 'usuario', 'lista'];

// Tipo con el que llega cada parametro a Postgres. Se castea siempre: asi
// "(:x IS NULL OR ...)" no falla por tipo indeterminado.
const CAST = {
  texto: 'text',
  identificacion: 'text',
  lista: 'text',
  numero: 'numeric',
  fecha: 'date',
  rango_fecha: 'date',
  producto: 'uuid',
  usuario: 'uuid',
};

export const DEFECTOS_FECHA = ['hoy', 'inicio_mes', 'fin_mes'];
export const DEFECTOS_RANGO = ['hoy', 'inicio_mes', 'mes_anterior'];

const NOMBRE_PARAMETRO = /^[a-z_][a-z0-9_]*$/;
const NOMBRE_FUNCION = /^([a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SENTENCIA = 20_000;
const MAX_PARAMETROS = 20;

// =====================================================
// POOL DE SOLO LECTURA
// =====================================================

// Todo vuelve como texto, tal cual lo escribe Postgres: es lo que va al CSV
// y evita que una fecha o un numeric cambien al pasar por JavaScript.
const tiposTexto = {
  getTypeParser: (oid) => (oid === 16 ? (v) => (v === 't' ? 'true' : 'false') : (v) => v),
};

let poolReportes = null;

function obtenerPool() {
  if (!config.reportes.databaseUrl) {
    throw new HttpError(
      503,
      'El motor de reportes no está configurado: falta REPORTES_DATABASE_URL (ver docs/reportes.md)'
    );
  }
  if (!poolReportes) {
    poolReportes = new pg.Pool({
      connectionString: config.reportes.databaseUrl,
      max: config.reportes.maxConexiones,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: config.reportes.esperaConexionMs,
      types: tiposTexto,
      application_name: 'crm-reportes',
    });
    poolReportes.on('error', (err) => console.error('[reportes] error en cliente inactivo:', err.message));
  }
  return poolReportes;
}

// =====================================================
// ANALISIS DE LA SENTENCIA
// =====================================================

/**
 * Recorre el SQL respetando literales, identificadores entre comillas,
 * comentarios y cadenas $tag$, y separa los marcadores :nombre. Rechaza mas
 * de una sentencia.
 * Devuelve [{ texto } | { parametro }].
 */
export function analizarSql(sql) {
  const partes = [];
  let buffer = '';
  let i = 0;
  const n = sql.length;
  const cerrar = () => {
    if (buffer) partes.push({ texto: buffer });
    buffer = '';
  };
  const incompleta = () => badRequest('La sentencia SQL está incompleta (comilla o comentario sin cerrar)');

  while (i < n) {
    const c = sql[i];
    const sig = sql[i + 1];

    if (c === "'") {
      const escapeE = /[eE]/.test(sql[i - 1] ?? '') && !/[A-Za-z0-9_]/.test(sql[i - 2] ?? '');
      let j = i + 1;
      for (;;) {
        if (j >= n) throw incompleta();
        if (escapeE && sql[j] === '\\') { j += 2; continue; }
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") { j += 2; continue; }
          break;
        }
        j++;
      }
      buffer += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) throw incompleta();
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') { j += 2; continue; }
          break;
        }
        j++;
      }
      buffer += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '-' && sig === '-') {
      const fin = sql.indexOf('\n', i);
      const j = fin === -1 ? n : fin;
      buffer += sql.slice(i, j);
      i = j;
      continue;
    }
    if (c === '/' && sig === '*') {
      const fin = sql.indexOf('*/', i + 2);
      if (fin === -1) throw incompleta();
      buffer += sql.slice(i, fin + 2);
      i = fin + 2;
      continue;
    }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        const fin = sql.indexOf(m[0], i + m[0].length);
        if (fin === -1) throw incompleta();
        buffer += sql.slice(i, fin + m[0].length);
        i = fin + m[0].length;
        continue;
      }
      if (/\d/.test(sig ?? '')) {
        throw badRequest('Use parámetros con nombre (:nombre), no $1, $2...');
      }
    }
    if (c === ':') {
      if (sig === ':') {
        buffer += '::';
        i += 2;
        continue;
      }
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i + 1));
      if (m) {
        cerrar();
        partes.push({ parametro: m[0].toLowerCase() });
        i += 1 + m[0].length;
        continue;
      }
    }
    if (c === ';') {
      // Solo se admite un punto y coma final.
      const resto = sql.slice(i + 1).replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
      if (resto.trim() !== '') throw badRequest('El reporte debe ser una sola sentencia');
      i = n;
      continue;
    }
    buffer += c;
    i++;
  }
  cerrar();

  const inicio = partes
    .filter((p) => p.texto)
    .map((p) => p.texto)
    .join(' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
  if (!/^(select|with)\b/i.test(inicio) && !/^\(/.test(inicio)) {
    throw badRequest('La consulta debe empezar con SELECT o WITH');
  }
  return partes;
}

/** Marcadores que genera cada parametro: un rango produce _desde y _hasta. */
export function marcadoresDe(parametro) {
  return parametro.tipo === 'rango_fecha'
    ? [`${parametro.nombre}_desde`, `${parametro.nombre}_hasta`]
    : [parametro.nombre];
}

/**
 * Traduce la definicion a { texto, marcadores }: texto con $1..$n casteados y
 * la lista de marcadores en el orden de los $n.
 */
export function compilar(reporte, parametros) {
  const tipoDe = new Map();
  for (const p of parametros) for (const m of marcadoresDe(p)) tipoDe.set(m, p.tipo);

  if (reporte.tipo_origen === 'funcion') {
    const nombre = String(reporte.sentencia).trim().toLowerCase();
    if (!NOMBRE_FUNCION.test(nombre)) {
      throw badRequest('Indique solo el nombre de la función, por ejemplo: public.mi_reporte');
    }
    const marcadores = [...parametros].sort((a, b) => a.orden - b.orden).flatMap(marcadoresDe);
    const args = marcadores.map((m, i) => `$${i + 1}::${CAST[tipoDe.get(m)]}`).join(', ');
    return { texto: `SELECT * FROM ${nombre}(${args})`, marcadores };
  }

  const partes = analizarSql(String(reporte.sentencia));
  const posicion = new Map();
  const desconocidos = new Set();
  let texto = '';
  for (const p of partes) {
    if (p.texto !== undefined) {
      texto += p.texto;
      continue;
    }
    if (!tipoDe.has(p.parametro)) {
      desconocidos.add(p.parametro);
      continue;
    }
    if (!posicion.has(p.parametro)) posicion.set(p.parametro, posicion.size + 1);
    texto += `$${posicion.get(p.parametro)}::${CAST[tipoDe.get(p.parametro)]}`;
  }
  if (desconocidos.size) {
    throw badRequest(
      `La consulta usa parámetros que no están definidos: ${[...desconocidos].map((x) => ':' + x).join(', ')}`
    );
  }
  const sinUsar = parametros.filter((p) => !marcadoresDe(p).some((m) => posicion.has(m)));
  if (sinUsar.length) {
    throw badRequest(
      `Parámetros definidos que la consulta no usa: ${sinUsar.map((p) => marcadoresDe(p).map((m) => ':' + m).join(' / ')).join(', ')}`
    );
  }
  return { texto, marcadores: [...posicion.keys()] };
}

// =====================================================
// DEFINICION
// =====================================================

const limpio = (v) => (v === undefined || v === null ? '' : String(v).trim());

/** Valida y normaliza la lista de parametros que envia el editor. */
export function normalizarParametros(lista) {
  if (!Array.isArray(lista)) throw badRequest('parametros debe ser una lista');
  if (lista.length > MAX_PARAMETROS) throw badRequest(`Máximo ${MAX_PARAMETROS} parámetros por reporte`);

  const vistos = new Set();
  return lista.map((p, i) => {
    const nombre = limpio(p.nombre).toLowerCase();
    const etiqueta = limpio(p.etiqueta);
    const tipo = limpio(p.tipo);
    if (!NOMBRE_PARAMETRO.test(nombre) || nombre.length > 50) {
      throw badRequest(`Parámetro ${i + 1}: el nombre solo admite minúsculas, números y _ (ej. fecha_corte)`);
    }
    if (!etiqueta) throw badRequest(`Parámetro :${nombre}: la etiqueta es obligatoria`);
    if (!TIPOS_PARAMETRO.includes(tipo)) throw badRequest(`Parámetro :${nombre}: tipo no válido`);
    for (const m of marcadoresDe({ nombre, tipo })) {
      if (vistos.has(m)) throw badRequest(`El parámetro :${m} está repetido`);
      vistos.add(m);
    }

    let opciones = null;
    if (tipo === 'lista') {
      opciones = (Array.isArray(p.opciones) ? p.opciones : [])
        .map((o) => ({ valor: limpio(o.valor), etiqueta: limpio(o.etiqueta) || limpio(o.valor) }))
        .filter((o) => o.valor);
      if (!opciones.length) throw badRequest(`Parámetro :${nombre}: la lista necesita al menos una opción`);
      if (new Set(opciones.map((o) => o.valor)).size !== opciones.length) {
        throw badRequest(`Parámetro :${nombre}: hay opciones con el mismo valor`);
      }
    }

    const defecto = limpio(p.valor_defecto) || null;
    if (defecto) {
      const valido =
        tipo === 'fecha' ? DEFECTOS_FECHA.includes(defecto) || FECHA.test(defecto)
        : tipo === 'rango_fecha' ? DEFECTOS_RANGO.includes(defecto)
        : tipo === 'lista' ? opciones.some((o) => o.valor === defecto)
        : tipo === 'numero' ? Number.isFinite(Number(defecto))
        : tipo === 'producto' || tipo === 'usuario' ? false
        : defecto.length <= 200;
      if (!valido) throw badRequest(`Parámetro :${nombre}: el valor por defecto no es válido para el tipo ${tipo}`);
    }

    return { nombre, etiqueta: etiqueta.slice(0, 100), tipo, obligatorio: !!p.obligatorio, opciones, valor_defecto: defecto, orden: i + 1 };
  });
}

/** Valida los campos de la definicion (no los parametros). */
export function normalizarDefinicion(body) {
  const nombre = limpio(body.nombre);
  const tipo_origen = limpio(body.tipo_origen) || 'consulta';
  const sentencia = String(body.sentencia ?? '').trim();
  const limite_filas = Number.parseInt(body.limite_filas ?? 100000, 10);

  if (nombre.length < 3 || nombre.length > 150) throw badRequest('El nombre debe tener entre 3 y 150 caracteres');
  if (!['consulta', 'funcion'].includes(tipo_origen)) throw badRequest('Origen no válido');
  if (!sentencia) throw badRequest(tipo_origen === 'funcion' ? 'Indique la función' : 'Escriba la consulta SQL');
  if (sentencia.length > MAX_SENTENCIA) throw badRequest(`La sentencia supera los ${MAX_SENTENCIA} caracteres`);
  if (!Number.isInteger(limite_filas) || limite_filas < 1 || limite_filas > 500_000) {
    throw badRequest('El límite de filas debe estar entre 1 y 500.000');
  }
  return { nombre, descripcion: limpio(body.descripcion) || null, tipo_origen, sentencia, limite_filas };
}

// =====================================================
// VALORES DE EJECUCION
// =====================================================

function fechaValida(v) {
  if (!FECHA.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * Valida lo que escribio el usuario contra la definicion.
 * Devuelve { porMarcador: Map(marcador -> valor|null), auditoria: {nombre: valor} }.
 */
export function resolverValores(parametros, entrada = {}) {
  const porMarcador = new Map();
  const auditoria = {};
  const vacio = (v) => v === undefined || v === null || String(v).trim() === '';

  for (const p of parametros) {
    const crudo = entrada[p.nombre];

    if (p.tipo === 'rango_fecha') {
      const desde = vacio(crudo?.desde) ? null : String(crudo.desde).trim();
      const hasta = vacio(crudo?.hasta) ? null : String(crudo.hasta).trim();
      if (p.obligatorio && (!desde || !hasta)) throw badRequest(`${p.etiqueta}: indique desde y hasta`);
      if (desde && !fechaValida(desde)) throw badRequest(`${p.etiqueta}: la fecha desde no es válida`);
      if (hasta && !fechaValida(hasta)) throw badRequest(`${p.etiqueta}: la fecha hasta no es válida`);
      if (desde && hasta && desde > hasta) throw badRequest(`${p.etiqueta}: la fecha desde es posterior a la fecha hasta`);
      porMarcador.set(`${p.nombre}_desde`, desde);
      porMarcador.set(`${p.nombre}_hasta`, hasta);
      if (desde || hasta) auditoria[p.nombre] = { desde, hasta };
      continue;
    }

    if (vacio(crudo)) {
      if (p.obligatorio) throw badRequest(`${p.etiqueta} es obligatorio`);
      porMarcador.set(p.nombre, null);
      continue;
    }
    let valor = String(crudo).trim();
    switch (p.tipo) {
      case 'identificacion':
        if (!/^[A-Za-z0-9-]{1,30}$/.test(valor)) throw badRequest(`${p.etiqueta}: identificación no válida`);
        break;
      case 'numero':
        if (!Number.isFinite(Number(valor))) throw badRequest(`${p.etiqueta}: debe ser un número`);
        break;
      case 'fecha':
        if (!fechaValida(valor)) throw badRequest(`${p.etiqueta}: fecha no válida`);
        break;
      case 'producto':
      case 'usuario':
        if (!UUID.test(valor)) throw badRequest(`${p.etiqueta}: seleccione un valor de la lista`);
        break;
      case 'lista':
        if (!(p.opciones ?? []).some((o) => o.valor === valor)) throw badRequest(`${p.etiqueta}: opción no válida`);
        break;
      default:
        if (valor.length > 200) throw badRequest(`${p.etiqueta}: máximo 200 caracteres`);
    }
    porMarcador.set(p.nombre, valor);
    auditoria[p.nombre] = valor;
  }
  return { porMarcador, auditoria };
}

// =====================================================
// EJECUCION
// =====================================================

/** Cuantos reportes corre cada usuario a la vez: uno. */
const enCurso = new Set();

/**
 * Ejecuta la consulta compilada con el rol de solo lectura.
 * limite: filas a devolver; se pide una mas para saber si se trunco.
 * soloPlan: valida con EXPLAIN sin ejecutar.
 */
export async function ejecutar({ texto, valores, limite, soloPlan = false, idusuario }) {
  if (idusuario && enCurso.has(idusuario)) {
    throw new HttpError(429, 'Ya tiene un reporte en ejecución. Espere a que termine');
  }
  const envuelta = `SELECT * FROM (\n${texto}\n) AS reporte${soloPlan ? '' : ` LIMIT ${limite + 1}`}`;

  let cliente;
  try {
    cliente = await obtenerPool().connect();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error('[reportes] no se pudo conectar:', error.message);
    throw new HttpError(503, 'Hay demasiados reportes en ejecución o la conexión de reportes falló. Intente en unos segundos');
  }

  if (idusuario) enCurso.add(idusuario);
  const inicio = Date.now();
  try {
    await cliente.query('BEGIN READ ONLY');
    await cliente.query(`SET LOCAL statement_timeout = ${Number(config.reportes.tiempoMaximoMs)}`);
    const res = await cliente.query({
      text: soloPlan ? `EXPLAIN ${envuelta}` : envuelta,
      values: valores,
      rowMode: 'array',
      // Protocolo extendido: Postgres rechaza mas de una sentencia por mensaje.
      queryMode: 'extended',
    });
    const truncado = !soloPlan && res.rows.length > limite;
    return {
      columnas: res.fields.map((f) => f.name),
      filas: truncado ? res.rows.slice(0, limite) : res.rows,
      truncado,
      duracion_ms: Date.now() - inicio,
    };
  } catch (error) {
    error.duracion_ms = Date.now() - inicio;
    throw error;
  } finally {
    await cliente.query('ROLLBACK').catch(() => undefined);
    cliente.release();
    if (idusuario) enCurso.delete(idusuario);
  }
}

/** Convierte un error de la consulta del reporte en uno presentable. */
export function errorDeReporte(error, { detallado }) {
  if (error instanceof HttpError) return error;
  if (error.code === '57014') {
    return new HttpError(503, 'El reporte excedió el tiempo máximo. Acote los filtros e intente de nuevo');
  }
  if (error.code === '42501') {
    return badRequest(
      detallado
        ? `Sin permiso: ${error.message}. Los reportes usan un usuario de solo lectura, sin acceso a datos sensibles (contraseñas, tokens) ni a funciones del servidor`
        : 'No se pudo generar el reporte. Informe al administrador'
    );
  }
  if (error.code && /^(22|23|42|2F|P0|0A|3F|39)/.test(error.code)) {
    return badRequest(
      detallado ? `Error en la consulta: ${error.message}` : 'No se pudo generar el reporte. Informe al administrador'
    );
  }
  return error;
}

// =====================================================
// CSV
// =====================================================

function celda(valor) {
  if (valor === null || valor === undefined) return '';
  let s = typeof valor === 'object' ? JSON.stringify(valor) : String(valor);
  // Una celda que empieza con = + @ (o - seguido de algo que no es numero)
  // la ejecutaria Excel como formula.
  if (/^[=+@\t\r]/.test(s) || /^-[^0-9.]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV separado por ; con BOM, que es lo que Excel en español abre directo. */
export function aCsv(columnas, filas) {
  const lineas = [columnas.map(celda).join(';')];
  for (const fila of filas) lineas.push(fila.map(celda).join(';'));
  return '﻿' + lineas.join('\r\n') + '\r\n';
}
