#!/usr/bin/env node
/**
 * Runner de migraciones.
 *
 *   npm run migrate            aplica las migraciones pendientes
 *   npm run migrate:status     lista el estado de cada migracion
 *   npm run migrate -- --baseline 001_baseline
 *                              marca como aplicadas todas las migraciones
 *                              hasta esa version, sin ejecutarlas (para bases
 *                              que ya existen con el esquema puesto a mano)
 *
 * Cada archivo corre dentro de una transaccion. Si necesita ejecutarse fuera
 * de una (por ejemplo CREATE INDEX CONCURRENTLY), la primera linea del archivo
 * debe ser el comentario: -- migrate:no-transaction
 */
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'migrations'
);

const connectionString =
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/telcob';

const CREATE_CONTROL_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version     VARCHAR(200) PRIMARY KEY,
    checksum    VARCHAR(64)  NOT NULL,
    aplicada_en TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    duracion_ms INTEGER      NOT NULL DEFAULT 0
  )
`;

const checksum = (contenido) => createHash('sha256').update(contenido).digest('hex');

async function listarArchivos() {
  const archivos = (await readdir(MIGRATIONS_DIR))
    .filter((f) => f.endsWith('.sql'))
    .sort();

  return Promise.all(
    archivos.map(async (archivo) => {
      const contenido = await readFile(path.join(MIGRATIONS_DIR, archivo), 'utf8');
      return {
        version: archivo.replace(/\.sql$/, ''),
        archivo,
        contenido,
        checksum: checksum(contenido),
        // Postgres no permite CREATE INDEX CONCURRENTLY dentro de una transaccion
        sinTransaccion: /^\s*--\s*migrate:no-transaction/m.test(contenido),
      };
    })
  );
}

async function aplicadas(client) {
  const { rows } = await client.query('SELECT version, checksum FROM schema_migrations');
  return new Map(rows.map((r) => [r.version, r.checksum]));
}

async function comandoStatus(client) {
  const archivos = await listarArchivos();
  const yaAplicadas = await aplicadas(client);

  console.log(`\n  ${'ESTADO'.padEnd(12)}${'VERSION'.padEnd(34)}NOTA`);
  console.log(`  ${'-'.repeat(70)}`);

  for (const m of archivos) {
    const previa = yaAplicadas.get(m.version);
    let estado = 'pendiente';
    let nota = '';
    if (previa === m.checksum) {
      estado = 'aplicada';
    } else if (previa) {
      estado = 'MODIFICADA';
      nota = 'el archivo cambio despues de aplicarse';
    }
    console.log(`  ${estado.padEnd(12)}${m.version.padEnd(34)}${nota}`);
  }

  const huerfanas = [...yaAplicadas.keys()].filter(
    (v) => !archivos.some((m) => m.version === v)
  );
  for (const v of huerfanas) {
    console.log(`  ${'huerfana'.padEnd(12)}${v.padEnd(34)}registrada pero el archivo ya no existe`);
  }
  console.log('');
}

async function comandoBaseline(client, hasta) {
  const archivos = await listarArchivos();
  const indice = archivos.findIndex((m) => m.version === hasta);
  if (indice === -1) {
    throw new Error(
      `No existe la migracion "${hasta}". Disponibles:\n  ${archivos.map((m) => m.version).join('\n  ')}`
    );
  }

  const marcadas = archivos.slice(0, indice + 1);
  for (const m of marcadas) {
    await client.query(
      `INSERT INTO schema_migrations (version, checksum, duracion_ms)
       VALUES ($1, $2, 0)
       ON CONFLICT (version) DO NOTHING`,
      [m.version, m.checksum]
    );
  }
  console.log(
    `\n  Marcadas como aplicadas sin ejecutar (${marcadas.length}):\n` +
      marcadas.map((m) => `    ${m.version}`).join('\n') +
      '\n'
  );
}

async function comandoUp(client) {
  const archivos = await listarArchivos();
  const yaAplicadas = await aplicadas(client);

  const modificadas = archivos.filter(
    (m) => yaAplicadas.has(m.version) && yaAplicadas.get(m.version) !== m.checksum
  );
  if (modificadas.length > 0) {
    throw new Error(
      'Estas migraciones ya aplicadas fueron modificadas despues:\n' +
        modificadas.map((m) => `    ${m.version}`).join('\n') +
        '\nCrea una migracion nueva en vez de editar una ya aplicada.'
    );
  }

  const pendientes = archivos.filter((m) => !yaAplicadas.has(m.version));
  if (pendientes.length === 0) {
    console.log('\n  Sin migraciones pendientes.\n');
    return;
  }

  console.log(`\n  ${pendientes.length} migracion(es) pendiente(s)\n`);

  for (const m of pendientes) {
    const inicio = Date.now();
    process.stdout.write(`  aplicando ${m.version} ... `);

    if (m.sinTransaccion) {
      await client.query(m.contenido);
      await client.query(
        'INSERT INTO schema_migrations (version, checksum, duracion_ms) VALUES ($1, $2, $3)',
        [m.version, m.checksum, Date.now() - inicio]
      );
    } else {
      await client.query('BEGIN');
      try {
        await client.query(m.contenido);
        await client.query(
          'INSERT INTO schema_migrations (version, checksum, duracion_ms) VALUES ($1, $2, $3)',
          [m.version, m.checksum, Date.now() - inicio]
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        console.log('FALLO');
        throw new Error(`${m.archivo}: ${error.message}`);
      }
    }

    console.log(`ok (${Date.now() - inicio} ms)`);
  }
  console.log('');
}

async function main() {
  const args = process.argv.slice(2);
  const client = new pg.Client({ connectionString });
  await client.connect();

  try {
    await client.query(CREATE_CONTROL_TABLE);

    if (args.includes('--status')) {
      await comandoStatus(client);
    } else if (args.includes('--baseline')) {
      const hasta = args[args.indexOf('--baseline') + 1];
      if (!hasta) throw new Error('--baseline requiere una version, p.ej. --baseline 001_baseline');
      await comandoBaseline(client, hasta);
    } else {
      await comandoUp(client);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`\n  Error de migracion: ${error.message}\n`);
  process.exit(1);
});
