#!/usr/bin/env node
/**
 * Recorre de punta a punta el ciclo de trabajo de un agente contra el API real
 * y comprueba que las reglas de negocio se cumplen.
 *
 *   npm run flujo
 *   API_URL=http://localhost:3001/api npm run flujo
 *
 * Deja datos en la base: usar contra una base de desarrollo, no de produccion.
 */
const API = process.env.API_URL || 'http://localhost:3001/api';
const PASSWORD = process.env.SMOKE_PASSWORD || 'telcob2026';

let cookie = '';
let fallos = 0;

const ok = (etiqueta, condicion, extra = '') => {
  if (!condicion) fallos++;
  console.log(`  ${condicion ? 'ok   ' : 'FALLO'}  ${etiqueta}${extra ? '  -> ' + extra : ''}`);
};

async function req(metodo, ruta, cuerpo) {
  const res = await fetch(`${API}${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const texto = await res.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
  return { status: res.status, datos };
}

const hoy = new Date();
const enDias = (d) => new Date(hoy.getTime() + d * 86400000).toISOString().slice(0, 10);
const marca = Date.now().toString().slice(-9);

console.log('\n=== FLUJO DE UN AGENTE ===\n');

let r = await req('POST', '/login', { username: 'admin', password: PASSWORD });
ok('login', r.status === 200);

// ---- Cargue de cartera ----
const bases = (await req('GET', '/bases')).datos;
const tipos = (await req('GET', '/cargue-tipos')).datos;
const tipoPersona = tipos.find((t) => t.nombre.toLowerCase() === 'persona');

r = await req('POST', '/cargues', {
  idtipocargue: tipoPersona.idtipocargue,
  idbase: bases[0].idbase,
  nombrearchivo: `flujo-${marca}.csv`,
  cantidadregistros: 4,
});
const idcargue = r.datos.idcargue;
ok('crear cargue', r.status === 200, `idcargue=${idcargue}`);

// Un deudor con dos cuentas, otro con una, y una fila repetida a proposito.
const persona = (ident, cuenta, nombre, deuda) => ({
  idcargue, tipodocumento: 'DNI', identificacion: ident, cuenta, nombrecompleto: nombre,
  producto: 'BCP Castigo', moneda: 'PEN', deudatotal: deuda,
});
r = await req('POST', '/personas/batch', {
  rows: [
    persona(`${marca}1`, `TC-${marca}-1`, 'ANA TORRES VEGA', '4200.50'),
    persona(`${marca}1`, `CP-${marca}-2`, 'ANA TORRES VEGA', '1800.00'),
    persona(`${marca}2`, `TC-${marca}-3`, 'O\'BRIEN, LUIS "EL RAPIDO"', '9999.99'),
    persona(`${marca}2`, `TC-${marca}-3`, 'O\'BRIEN, LUIS "EL RAPIDO"', '9999.99'),
  ],
});
ok('carga masiva', r.status === 200 && r.datos.inserted === 4, JSON.stringify(r.datos));

r = await req('POST', `/cargues/${idcargue}/sincronizar`);
ok('sincronizar -> cuenta_gestion (deduplica)', r.status === 200 && r.datos.afectadas === 3,
   `${r.datos?.afectadas} cuentas de 4 filas`);

r = await req('POST', `/cargues/${idcargue}/sincronizar`);
ok('sincronizar es idempotente', r.status === 200 && r.datos.afectadas === 3);

// ---- Busqueda ----
r = await req('GET', `/cuentas?identificacion=${marca}1`);
const cuentas = r.datos.datos;
ok('cuentas del deudor', cuentas.length === 2, `${cuentas.length} cuentas`);

r = await req('GET', '/cuentas?nombre=' + encodeURIComponent('TORRES VEGA'));
ok('busqueda por nombre parcial', r.datos.datos.length >= 2, `${r.datos.datos.length} filas`);

r = await req('GET', `/cuentas?identificacion=${marca}2`);
ok('texto con comillas y comas intacto',
   r.datos.datos[0]?.nombrecompleto === 'O\'BRIEN, LUIS "EL RAPIDO"',
   r.datos.datos[0]?.nombrecompleto);

const idcuenta = cuentas[0].idcuenta;

// ---- Bloqueo de ficha ----
r = await req('POST', `/ficha/${idcuenta}/bloqueo`);
ok('bloquear ficha', r.status === 200 && r.datos.propio === true);
r = await req('POST', `/ficha/${idcuenta}/bloqueo`);
ok('re-bloqueo del mismo usuario', r.status === 200);

const cookieAdmin = cookie;
cookie = '';
await req('POST', '/login', { username: 'cobrador1', password: PASSWORD });
r = await req('POST', `/ficha/${idcuenta}/bloqueo`);
ok('otro agente recibe 409', r.status === 409, r.datos?.error);
cookie = cookieAdmin;

r = await req('GET', `/ficha/${idcuenta}`);
ok('ficha completa', r.status === 200 &&
   ['cuenta', 'persona', 'cuentasDelDeudor', 'campanas', 'acuerdosVigentes',
    'pagos', 'retiros', 'historialAcuerdos'].every((k) => k in r.datos),
   `cuentasDelDeudor=${r.datos?.cuentasDelDeudor?.length}`);

// ---- Tipificacion y gestion ----
let tipificaciones = (await req('GET', '/tipificacion')).datos;
let idtipificacion = tipificaciones[0]?.idtipificacion;
if (!idtipificacion) {
  const canales = (await req('GET', '/canal-comunicacion')).datos;
  const tiposTip = (await req('GET', '/tipificacion-tipo')).datos;
  r = await req('POST', '/tipificacion', {
    idcanalcomunicacion: canales[0].idcanalcomunicacion,
    idtipotipificacion: tiposTip.find((t) => t.codtipotipificacion === 'CD').idtipotipificacion,
    codaccion: 'A1', accion: 'Llamar', codresultado: 'R1',
    resultado: `Cliente confirma pago ${marca}`, peso: 90,
  });
  ok('crear tipificacion', r.status === 200, r.datos?.error);
  idtipificacion = r.datos.idtipificacion;
}

r = await req('POST', '/gestiones', {
  idcuenta, idtipificacion, telefono: '987654321',
  origen_contacto: 'Asignacion', observacion: 'Confirma pago el viernes',
});
ok('registrar gestion', r.status === 201, r.datos?.error);
const gestion = r.datos;

r = await req('GET', `/cuentas/${idcuenta}`);
ok('rollup de la cuenta actualizado', r.datos.total_gestiones >= 1 && !!r.datos.ultima_gestion,
   `total=${r.datos.total_gestiones}, ultima="${r.datos.ultima_gestion}"`);

r = await req('GET', `/gestiones/telefonos/${idcuenta}`);
ok('resumen por telefono', r.datos.gestionados.length === 1,
   r.datos.gestionados[0] && `tel=${r.datos.gestionados[0].telefono} total=${r.datos.gestionados[0].total}`);

// ---- Acuerdo ----
r = await req('POST', '/acuerdos', {
  idcuenta, idtipificacion, telefono: '987654321',
  montonegociado: 900, fechacompromiso: enDias(30),
  idgestion: gestion.idgestion, fechagestion: gestion.fechagestion,
  estadoacuerdo: 'Aprobado', comentario: 'Convenio a 3 cuotas',
  cuotas: [
    { nrocuota: 'CI', montocuota: 300, fechacompromiso: enDias(0) },
    { nrocuota: '2', montocuota: 300, fechacompromiso: enDias(34) },
    { nrocuota: 'CB', montocuota: 300, fechacompromiso: enDias(64) },
  ],
});
ok('crear acuerdo con cuotas', r.status === 201, r.datos?.error);
const idacuerdo = r.datos?.idacuerdo;

r = await req('POST', '/acuerdos', {
  idcuenta, idtipificacion, montonegociado: 500,
  cuotas: [{ nrocuota: '1', montocuota: 400, fechacompromiso: enDias(10) }],
});
ok('suma de cuotas != monto negociado -> 400', r.status === 400, r.datos?.error);

r = await req('GET', `/acuerdos/${idacuerdo}`);
const cuotas = r.datos.cuotas;
ok('acuerdo con 3 cuotas', cuotas.length === 3, cuotas.map((c) => c.nrocuota).join(','));

// ---- Pagos ----
r = await req('POST', `/cuotas/${cuotas[1].idcuota}/pagos`, { monto: 100 });
ok('pagar fuera de orden -> 409', r.status === 409, r.datos?.error);

r = await req('POST', `/cuotas/${cuotas[0].idcuota}/pagos`, { monto: 120 });
ok('pago parcial', r.status === 201);

r = await req('GET', `/acuerdos/${idacuerdo}`);
let ci = r.datos.cuotas.find((c) => c.nrocuota === 'CI');
ok('cuota queda Parcial', ci.estadocuota === 'Parcial', `pagado=${ci.montopagado} saldo=${ci.saldo}`);

r = await req('POST', `/cuotas/${ci.idcuota}/pagos`, { monto: 500 });
ok('pago que excede el saldo -> 400', r.status === 400, r.datos?.error);

r = await req('POST', `/cuotas/${ci.idcuota}/pagos`, { monto: 180 });
ok('pago que salda la cuota', r.status === 201);

r = await req('GET', `/acuerdos/${idacuerdo}`);
ci = r.datos.cuotas.find((c) => c.nrocuota === 'CI');
ok('cuota queda Pagado', ci.estadocuota === 'Pagado', `saldo=${ci.saldo}`);
ok('historial de pagos', ci.historial_pagos.length === 2);

// ---- Reprogramacion: maximo dos ----
for (let i = 1; i <= 3; i++) {
  const pendiente = (await req('GET', `/acuerdos/${idacuerdo}`)).datos.cuotas
    .find((c) => c.nrocuota === '2' && c.estadocuota === 'Pendiente');
  const resp = pendiente
    ? await req('POST', `/cuotas/${pendiente.idcuota}/reprogramar`,
        { montocuota: 300, fechacompromiso: enDias(34 + i * 15) })
    : { status: 0 };
  if (i <= 2) ok(`reprogramacion ${i} permitida`, resp.status === 201, resp.datos?.error);
  else ok('reprogramacion 3 rechazada', resp.status === 409, resp.datos?.error);
}

// ---- Agenda ----
r = await req('POST', '/agenda', {
  idcuenta, fechaagenda: enDias(2), horaagenda: '10:30',
  motivo: 'seguimiento', observacion: 'Llamar tras el pago',
});
ok('crear agendamiento', r.status === 201, r.datos?.error);

r = await req('GET', `/agenda?desde=${enDias(0)}&hasta=${enDias(7)}`);
ok('listar agenda', r.datos.datos.length >= 1);

// ---- Dashboard ----
r = await req('GET', '/dashboard/resumen');
ok('dashboard lee el rollup', r.datos.totales.gestiones >= 1,
   `gestiones=${r.datos.totales.gestiones} cuentas=${r.datos.cartera.cuentas}`);

// ---- Cola ----
const idproducto = cuentas[0].idproducto;
r = await req('POST', '/cola/cargar', { idproducto });
ok('cargar cola', r.status === 200, `encoladas=${r.datos.encoladas}`);

const tomadas = await Promise.all(
  Array.from({ length: 10 }, () => req('POST', '/cola/siguiente', {}))
);
const ids = tomadas.filter((t) => t.status === 200).map((t) => t.datos.idcuenta);
ok('10 pops concurrentes sin colision (SKIP LOCKED)',
   ids.length > 0 && new Set(ids).size === ids.length,
   `${ids.length} entregadas, ${new Set(ids).size} unicas`);

await req('DELETE', `/ficha/${idcuenta}/bloqueo`);

console.log('');
if (fallos > 0) {
  console.log(`  ${fallos} comprobacion(es) fallida(s).\n`);
  process.exit(1);
}
console.log('  Todo correcto.\n');
