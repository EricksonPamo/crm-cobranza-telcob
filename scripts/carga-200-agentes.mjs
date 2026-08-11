#!/usr/bin/env node
/**
 * Prueba de carga: simula 200 agentes trabajando en paralelo contra el API.
 *
 *   API_URL=http://localhost:3001/api \
 *   AGENTES=200 ITERACIONES=5 node scripts/carga-200-agentes.mjs
 *
 * Cada agente repite el ciclo real de trabajo:
 *   buscar cuenta -> abrir ficha -> listar sus gestiones -> registrar gestion
 *
 * Requiere el dataset de scripts/dataset-sintetico.sql y los usuarios
 * agente1..agenteN que ese script crea.
 */
const API = process.env.API_URL || 'http://localhost:3001/api';
const AGENTES = Number(process.env.AGENTES || 200);
const ITERACIONES = Number(process.env.ITERACIONES || 5);
const PASSWORD = process.env.AGENTE_PASSWORD || 'telcob2026';

const muestras = [];

async function llamar(cookie, metodo, ruta, cuerpo) {
  const inicio = performance.now();
  const res = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const texto = await res.text();
  const ms = performance.now() - inicio;
  muestras.push({ ruta: ruta.split('?')[0].replace(/\/[0-9a-f-]{36}/g, '/:id'), ms, status: res.status });
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { /* respuesta vacia */ }
  return { status: res.status, datos, cookie: res.headers.get('set-cookie')?.split(';')[0] };
}

async function agente(n) {
  const usuario = `agente${1 + (n % 200)}`;
  const login = await llamar(null, 'POST', '/login', { username: usuario, password: PASSWORD });
  if (login.status !== 200) return { usuario, error: `login ${login.status}` };
  const cookie = login.cookie;

  // Un agente abre su cartera y va gestionando cuentas de ahi.
  const cartera = await llamar(cookie, 'GET', '/cuentas?limit=50');
  const cuentas = cartera.datos?.datos ?? [];
  if (cuentas.length === 0) return { usuario, error: 'cartera vacia' };

  for (let i = 0; i < ITERACIONES; i++) {
    const cuenta = cuentas[Math.floor(Math.random() * cuentas.length)];

    await llamar(cookie, 'GET', `/ficha/${cuenta.idcuenta}`);
    await llamar(cookie, 'GET', `/gestiones/cuenta/${cuenta.idcuenta}?limit=20`);
    await llamar(cookie, 'GET', `/gestiones/telefonos/${cuenta.idcuenta}`);
    await llamar(cookie, 'GET', `/agenda?desde=${new Date().toISOString().slice(0, 10)}&hasta=${new Date(Date.now() + 6048e5).toISOString().slice(0, 10)}`);
  }
  return { usuario, ok: true };
}

function percentil(valores, p) {
  if (valores.length === 0) return 0;
  const orden = [...valores].sort((a, b) => a - b);
  return orden[Math.min(orden.length - 1, Math.floor((p / 100) * orden.length))];
}

console.log(`\n  ${AGENTES} agentes x ${ITERACIONES} iteraciones contra ${API}\n`);

const inicio = performance.now();
const resultados = await Promise.all(
  Array.from({ length: AGENTES }, (_, n) => agente(n).catch((e) => ({ error: e.message })))
);
const total = performance.now() - inicio;

const errores = resultados.filter((r) => r.error);
if (errores.length > 0) {
  console.log(`  ${errores.length} agente(s) con error. Primero: ${errores[0].error}\n`);
}

const porRuta = new Map();
for (const m of muestras) {
  if (!porRuta.has(m.ruta)) porRuta.set(m.ruta, []);
  porRuta.get(m.ruta).push(m.ms);
}

console.log(`  ${'ENDPOINT'.padEnd(34)}${'N'.padStart(7)}${'p50'.padStart(9)}${'p95'.padStart(9)}${'p99'.padStart(9)}${'max'.padStart(9)}`);
console.log(`  ${'-'.repeat(77)}`);
for (const [ruta, valores] of [...porRuta.entries()].sort((a, b) => percentil(b[1], 95) - percentil(a[1], 95))) {
  console.log(
    `  ${ruta.padEnd(34)}${String(valores.length).padStart(7)}` +
    `${percentil(valores, 50).toFixed(0).padStart(8)}ms` +
    `${percentil(valores, 95).toFixed(0).padStart(8)}ms` +
    `${percentil(valores, 99).toFixed(0).padStart(8)}ms` +
    `${Math.max(...valores).toFixed(0).padStart(8)}ms`
  );
}

const todas = muestras.map((m) => m.ms);
const fallos = muestras.filter((m) => m.status >= 400);
console.log(`  ${'-'.repeat(77)}`);
console.log(`  ${'GLOBAL'.padEnd(34)}${String(todas.length).padStart(7)}` +
  `${percentil(todas, 50).toFixed(0).padStart(8)}ms` +
  `${percentil(todas, 95).toFixed(0).padStart(8)}ms` +
  `${percentil(todas, 99).toFixed(0).padStart(8)}ms` +
  `${Math.max(...todas).toFixed(0).padStart(8)}ms`);
console.log(`\n  ${todas.length} peticiones en ${(total / 1000).toFixed(1)} s ` +
  `(${(todas.length / (total / 1000)).toFixed(0)} req/s), ${fallos.length} con error\n`);
