import { config } from '../config.js';
import { badRequest } from './http.js';

// Postgres admite como maximo 65.535 parametros por sentencia. Con las 107
// columnas de personas, un lote de 613 filas ya lo revienta con un error
// cripitico. El helper de UNNEST usa un parametro por COLUMNA, no por celda,
// asi que ese techo desaparece.
const MAX_PARAMETROS = 65_535;

/**
 * INSERT multi-fila clasico: un parametro por celda.
 * Se conserva para lotes pequenos y para tablas con pocas columnas.
 */
export function buildMultiRowInsert(batch, tableName, columns) {
  const params = [];
  const valueRows = [];
  for (const row of batch) {
    const rowPlaceholders = [];
    for (const col of columns) {
      const val = row[col];
      params.push(val === undefined || val === null || val === '' ? null : val);
      rowPlaceholders.push(`$${params.length}`);
    }
    valueRows.push(`(${rowPlaceholders.join(',')})`);
  }
  if (params.length > MAX_PARAMETROS) {
    throw badRequest(
      `El lote genera ${params.length} parametros y el limite de Postgres es ${MAX_PARAMETROS}. Reduce batchSize.`
    );
  }
  return {
    query: `INSERT INTO ${tableName} (${columns.join(',')}) VALUES ${valueRows.join(',')}`,
    params,
  };
}

/**
 * INSERT masivo con UNNEST: un parametro por columna, cada uno un arreglo.
 * Sustituye a los bucles de un INSERT por fila (el upload de telefonos hacia
 * hasta 100.000 round-trips secuenciales dentro de una sola transaccion).
 *
 * `columns` es [{ nombre, tipo }] porque UNNEST necesita el tipo del arreglo.
 */
export function buildUnnestInsert(batch, tableName, columns, opciones = {}) {
  const nombres = columns.map((c) => c.nombre);
  const params = columns.map((c) =>
    batch.map((row) => {
      const val = row[c.nombre];
      return val === undefined || val === '' ? null : val;
    })
  );

  const unnestArgs = columns
    .map((c, i) => `$${i + 1}::${c.tipo}[]`)
    .join(', ');

  let query =
    `INSERT INTO ${tableName} (${nombres.join(', ')}) ` +
    `SELECT * FROM UNNEST(${unnestArgs})`;

  if (opciones.onConflict) query += ` ${opciones.onConflict}`;
  if (opciones.returning) query += ` RETURNING ${opciones.returning}`;

  return { query, params };
}

/** Parte un arreglo en lotes de `tamano`. */
export function enLotes(filas, tamano) {
  const lotes = [];
  for (let i = 0; i < filas.length; i += tamano) {
    lotes.push(filas.slice(i, i + tamano));
  }
  return lotes;
}

/**
 * Lee limit/cursor de la query string.
 *
 * La paginacion es keyset, no OFFSET: con millones de filas, OFFSET obliga a
 * Postgres a leer y descartar todo lo anterior, asi que el coste crece con el
 * numero de pagina. El cursor lleva los valores de la ultima fila devuelta.
 */
export function leerPaginacion(req) {
  const limitePedido = Number.parseInt(req.query.limit, 10);
  const limite = Number.isFinite(limitePedido)
    ? Math.min(Math.max(limitePedido, 1), config.paginacion.limiteMaximo)
    : config.paginacion.limiteDefecto;

  let cursor = null;
  if (req.query.cursor) {
    try {
      cursor = JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString('utf8'));
    } catch {
      throw badRequest('El cursor de paginacion es invalido');
    }
  }

  return { limite, cursor };
}

/** Codifica el cursor de la siguiente pagina, o null si no hay mas. */
export function construirCursor(filas, limite, campos) {
  if (filas.length < limite) return null;
  const ultima = filas[filas.length - 1];
  const payload = Object.fromEntries(campos.map((c) => [c, ultima[c]]));
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

/**
 * Acumulador de condiciones WHERE con parametros posicionales.
 *
 *   const w = new Filtros();
 *   w.agregar('g.idproducto = ANY($#::uuid[])', productos);
 *   const { sql, params } = w.construir();
 */
export class Filtros {
  constructor(paramsIniciales = []) {
    this.condiciones = [];
    this.params = [...paramsIniciales];
  }

  /** `plantilla` usa `$#` como marcador; se sustituye por el indice real. */
  agregar(plantilla, ...valores) {
    let condicion = plantilla;
    for (const valor of valores) {
      this.params.push(valor);
      condicion = condicion.replace('$#', `$${this.params.length}`);
    }
    this.condiciones.push(condicion);
    return this;
  }

  /** Agrega la condicion solo si el valor viene informado. */
  agregarSi(valor, plantilla, transformar = (v) => v) {
    if (valor === undefined || valor === null || valor === '') return this;
    return this.agregar(plantilla, transformar(valor));
  }

  get vacio() {
    return this.condiciones.length === 0;
  }

  construir(prefijo = 'WHERE') {
    return {
      sql: this.condiciones.length ? `${prefijo} ${this.condiciones.join(' AND ')}` : '',
      params: this.params,
    };
  }

  siguienteIndice() {
    return this.params.length + 1;
  }
}

/** Normaliza un parametro que puede venir repetido o separado por comas. */
export function comoArreglo(valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  const arr = Array.isArray(valor) ? valor : String(valor).split(',');
  const limpio = arr.map((v) => String(v).trim()).filter(Boolean);
  return limpio.length ? limpio : null;
}
