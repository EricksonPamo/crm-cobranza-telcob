#!/usr/bin/env node
/**
 * Aplica los datos iniciales de seeds/*.sql en orden alfabetico.
 *
 *   npm run seed
 *
 * Todos los archivos son idempotentes (ON CONFLICT DO NOTHING), asi que
 * puede ejecutarse las veces que haga falta. Cada archivo corre dentro de
 * su propia transaccion.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const SEEDS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'seeds'
);

const connectionString =
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/telcob';

async function main() {
  const archivos = (await readdir(SEEDS_DIR)).filter((f) => f.endsWith('.sql')).sort();

  if (archivos.length === 0) {
    console.log('\n  No hay archivos en seeds/.\n');
    return;
  }

  const client = new pg.Client({ connectionString });
  await client.connect();

  try {
    console.log('');
    for (const archivo of archivos) {
      const contenido = await readFile(path.join(SEEDS_DIR, archivo), 'utf8');
      const inicio = Date.now();
      process.stdout.write(`  aplicando ${archivo} ... `);

      await client.query('BEGIN');
      try {
        await client.query(contenido);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        console.log('FALLO');
        throw new Error(`${archivo}: ${error.message}`);
      }

      console.log(`ok (${Date.now() - inicio} ms)`);
    }
    console.log('');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`\n  Error de seed: ${error.message}\n`);
  process.exit(1);
});
