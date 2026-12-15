import pg from 'pg';
import { config } from './config.js';

// DATE (oid 1082) se devuelve como texto 'YYYY-MM-DD'. Por defecto pg lo
// convierte en un Date a medianoche local, y al serializarlo a JSON en UTC
// una fecha de compromiso o de pago puede correrse un dia.
pg.types.setTypeParser(1082, (valor) => valor);

// El pool por defecto de pg es max:10, insuficiente y a la vez peligroso:
// /personas/batch lanzaba 8 queries en paralelo, asi que tres cargues
// simultaneos lo agotaban y congelaban el resto del API.
const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.pool.max,
  idleTimeoutMillis: config.pool.idleTimeoutMillis,
  connectionTimeoutMillis: config.pool.connectionTimeoutMillis,
  // Una consulta que se pasa de este tiempo se aborta en vez de retener una
  // conexion indefinidamente.
  statement_timeout: config.pool.statementTimeoutMillis,
});

pool.on('error', (err) => {
  console.error('[db] error en cliente inactivo del pool:', err.message);
});

export async function query(text, params) {
  return pool.query(text, params);
}

/** Devuelve solo las filas. Es el helper que usan casi todas las rutas. */
export async function q(text, params) {
  const res = await pool.query(text, params);
  return res.rows;
}

/** Ejecuta fn dentro de una transaccion, con COMMIT/ROLLBACK garantizados. */
export async function enTransaccion(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Si el ROLLBACK falla (conexion caida) no debe enmascarar el error real.
    }
    throw error;
  } finally {
    client.release();
  }
}

export default pool;
