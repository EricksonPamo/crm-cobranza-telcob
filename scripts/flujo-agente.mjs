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
const idcuenta2 = cuentas[1].idcuenta;
const idproducto = cuentas[0].idproducto;

// ---- Configuracion del producto ----
// Habilita todos los tipos en la Ficha y fija los limites que el flujo prueba.
const cfgProducto = (await req('GET', `/productos/${idproducto}/config`)).datos;
r = await req('PUT', `/productos/${idproducto}/config`, {
  config: { max_fichas_abiertas: 1, max_cuotas_reprogramacion: 2 },
  tipos: cfgProducto.tipos.map((t) => ({ idtipotipificacion: t.idtipotipificacion, habilitado: true, mostrarficha: true })),
});
ok('configurar producto', r.status === 200, r.datos?.error);

// Tipificaciones del producto usadas por el flujo; se crean una sola vez.
const canales = (await req('GET', '/canal-comunicacion')).datos;
const tiposTip = (await req('GET', '/tipificacion-tipo')).datos;
const vinculos = (await req('GET', '/vinculos')).datos;
const razones = (await req('GET', '/razon-nopago')).datos;
const idTipo = (cod) => tiposTip.find((t) => t.codtipotipificacion === cod).idtipotipificacion;

async function tipificacion(cod, resultado, extra = {}) {
  const existentes = (await req('GET', `/tipificacion?idproducto=${idproducto}`)).datos;
  const ya = existentes.find((t) => t.idproducto === idproducto && t.resultado === resultado);
  if (ya) return ya.idtipificacion;
  const resp = await req('POST', '/tipificacion', {
    idproducto, idcanalcomunicacion: canales[0].idcanalcomunicacion, idtipotipificacion: idTipo(cod),
    codaccion: cod, accion: 'Llamada', codresultado: cod, resultado, peso: 50, ...extra,
  });
  if (resp.status !== 200) throw new Error(`No se pudo crear la tipificacion ${cod}: ${resp.datos?.error}`);
  return resp.datos.idtipificacion;
}
const tipCD = await tipificacion('CD', 'FLUJO - Titular sin capacidad de pago', {
  tienerazonnopago: true, razonesNoPago: [razones[0].idrazonnopago],
});
const tipCI = await tipificacion('CI', 'FLUJO - Deja mensaje con tercero', {
  vinculos: [vinculos[0].idvinculo, vinculos[1].idvinculo],
});
const tipNOC = await tipificacion('NOC', 'FLUJO - No contesta');
const tipPP = await tipificacion('PP', 'FLUJO - Promesa de pago');
const tipCV = await tipificacion('CV', 'FLUJO - Convenio de pago');
ok('tipificaciones del producto', [tipCD, tipCI, tipNOC, tipPP, tipCV].every(Boolean));

// ---- Bloqueo de ficha ----
await req('DELETE', `/ficha/${idcuenta2}/bloqueo`);
r = await req('POST', `/ficha/${idcuenta}/bloqueo`);
ok('bloquear ficha', r.status === 200 && r.datos.propio === true, r.datos?.error);
r = await req('POST', `/ficha/${idcuenta}/bloqueo`);
ok('re-bloqueo del mismo usuario', r.status === 200);
r = await req('POST', `/ficha/${idcuenta2}/bloqueo`);
ok('limite de fichas abiertas -> 409', r.status === 409 && r.datos?.detalle?.motivo === 'limite_fichas',
   r.datos?.error);

const cookieAdmin = cookie;
cookie = '';
await req('POST', '/login', { username: 'cobrador1', password: PASSWORD });
r = await req('POST', `/ficha/${idcuenta}/bloqueo`);
ok('otro agente recibe 409', r.status === 409, r.datos?.error);
cookie = cookieAdmin;

r = await req('GET', `/ficha/${idcuenta}`);
ok('ficha completa', r.status === 200 &&
   ['cuenta', 'config', 'persona', 'datosPersonales', 'columnasCuenta', 'columnasCampana',
    'cuentasDelDeudor', 'campanas', 'acuerdosVigentes', 'pagos', 'cancelaciones', 'retiros',
    'historialAcuerdos'].every((k) => k in r.datos),
   `cuentasDelDeudor=${r.datos?.cuentasDelDeudor?.length} tiempo=${r.datos?.config?.tiempo_gestion_seg}s`);

r = await req('GET', `/ficha/${idcuenta}/catalogos`);
ok('catalogos de la ficha', r.status === 200 &&
   ['CD', 'CI', 'NOC', 'PP', 'CV'].every((c) => r.datos.porTipo?.[c]?.length > 0),
   Object.keys(r.datos?.porTipo ?? {}).join(','));

// ---- Gestion: validaciones ----
const gestionBase = { idcuenta, origen_contacto: 'Asignacion', observacion: 'Titular indica que no puede pagar' };
r = await req('POST', '/gestiones', { ...gestionBase, idtipificacion: tipNOC, telefono: '98765432' });
ok('telefono de 8 digitos -> 400', r.status === 400, r.datos?.error);
r = await req('POST', '/gestiones', { ...gestionBase, idtipificacion: tipNOC, telefono: '98765432a' });
ok('telefono con letras -> 400', r.status === 400, r.datos?.error);
r = await req('POST', '/gestiones', { ...gestionBase, observacion: ' ', idtipificacion: tipNOC, telefono: '987654321' });
ok('sin comentario -> 400', r.status === 400, r.datos?.error);
r = await req('POST', '/gestiones', { ...gestionBase, idtipificacion: tipCI, telefono: '987654321' });
ok('contacto indirecto sin relacionado -> 400', r.status === 400, r.datos?.error);
r = await req('POST', '/gestiones', {
  ...gestionBase, idtipificacion: tipCI, telefono: '987654321', idvinculo: vinculos[5].idvinculo,
});
ok('relacionado no configurado -> 400', r.status === 400, r.datos?.error);
r = await req('POST', '/gestiones', {
  ...gestionBase, idtipificacion: tipCD, telefono: '987654321', idrazonnopago: razones[3].idrazonnopago,
});
ok('razon de no pago no configurada -> 400', r.status === 400, r.datos?.error);

r = await req('POST', '/gestiones', {
  ...gestionBase, idtipificacion: tipCI, telefono: '987654321', idvinculo: vinculos[0].idvinculo,
  observacion: 'Contesta la madre, deja recado',
});
ok('contacto indirecto con relacionado', r.status === 201, r.datos?.error);

r = await req('POST', '/gestiones', {
  ...gestionBase, idtipificacion: tipCD, telefono: '987654321', idrazonnopago: razones[0].idrazonnopago,
  agenda: { fechaagenda: enDias(2), horaagenda: '10:30', motivo: 'seguimiento', observacion: 'Volver a llamar' },
});
ok('gestion con agendamiento', r.status === 201 && !!r.datos.agenda, r.datos?.error);
const gestion = r.datos;

r = await req('GET', `/gestiones/detalle/${gestion.idgestion}`);
ok('detalle con foto de la cuenta', r.status === 200 && !!r.datos.gestion.snapshot?.cuenta,
   `deuda al gestionar=${r.datos?.gestion?.snapshot?.cuenta?.deudatotal}`);

r = await req('GET', `/cuentas/${idcuenta}`);
ok('rollup de la cuenta actualizado', r.datos.total_gestiones >= 2 && !!r.datos.ultima_gestion,
   `total=${r.datos.total_gestiones}, ultima="${r.datos.ultima_gestion}"`);

r = await req('GET', `/gestiones/telefonos/${idcuenta}`);
ok('resumen por telefono', r.datos.gestionados.length === 1,
   r.datos.gestionados[0] && `tel=${r.datos.gestionados[0].telefono} total=${r.datos.gestionados[0].total}`);

// ---- Acuerdo (convenio: CI, 1.., CB) ----
const acuerdoBase = { idcuenta, idtipificacion: tipCV, telefono: '987654321', comentario: 'Convenio a 3 cuotas' };
r = await req('POST', '/acuerdos', {
  ...acuerdoBase, montonegociado: 500,
  cuotas: [{ montocuota: 400, fechacompromiso: enDias(10) }],
});
ok('suma de cuotas != monto negociado -> 400', r.status === 400, r.datos?.error);

r = await req('POST', '/acuerdos', {
  ...acuerdoBase, comentario: '', montonegociado: 300,
  cuotas: [{ montocuota: 300, fechacompromiso: enDias(10) }],
});
ok('acuerdo sin comentario -> 400', r.status === 400, r.datos?.error);

r = await req('POST', '/acuerdos', {
  ...acuerdoBase, montonegociado: 900,
  cuotas: [
    { montocuota: 300, fechacompromiso: enDias(0) },
    { montocuota: 300, fechacompromiso: enDias(30) },
    { montocuota: 300, fechacompromiso: enDias(60) },
  ],
});
ok('crear acuerdo -> nace como pre-acuerdo', r.status === 201 && r.datos.tipo === 'pre-acuerdo' &&
   r.datos.estadoacuerdo === 'Creado', r.datos?.error);
const idacuerdo = r.datos?.idacuerdo;

r = await req('POST', '/acuerdos', {
  ...acuerdoBase, idtipificacion: tipPP, montonegociado: 100,
  cuotas: [{ montocuota: 100, fechacompromiso: enDias(5) }],
});
ok('segundo acuerdo vigente en la cuenta -> 409', r.status === 409, r.datos?.error);

let det = (await req('GET', `/acuerdos/${idacuerdo}`)).datos;
ok('numeracion de convenio CI,1,CB', det.cuotas.map((c) => c.nrocuota).join(',') === 'CI,1,CB',
   det.cuotas.map((c) => c.nrocuota).join(','));

r = await req('POST', `/cuotas/${det.cuotas[0].idcuota}/pagos`, { monto: 100, fechapago: enDias(0), comentario: 'x' });
ok('pago sobre pre-acuerdo -> 409', r.status === 409, r.datos?.error);

// Edicion del pre-acuerdo: redistribuye montos sin cambiar el total.
r = await req('PUT', `/acuerdos/${idacuerdo}/cuotas`, {
  comentario: 'Ajuste solicitado por el cliente',
  cuotas: det.cuotas.map((c, i) => ({ idcuota: c.idcuota, montocuota: [200, 400, 300][i], fechacompromiso: c.fechacompromiso })),
});
ok('editar cuotas del pre-acuerdo', r.status === 200, r.datos?.error);

r = await req('PUT', `/acuerdos/${idacuerdo}/estado`, { estadoacuerdo: 'Aprobado' });
ok('cambio de estado sin comentario -> 400', r.status === 400, r.datos?.error);
r = await req('PUT', `/acuerdos/${idacuerdo}/estado`, { estadoacuerdo: 'Cumplido', comentario: 'x' });
ok('Cumplido sin cuotas pagadas -> rechazado', r.status === 409 || r.status === 403, r.datos?.error);
r = await req('PUT', `/acuerdos/${idacuerdo}/estado`, { estadoacuerdo: 'Aprobado', comentario: 'Aprobado por supervisor' });
ok('aprobar convierte el pre-acuerdo en acuerdo', r.status === 200 && r.datos.tipo === 'acuerdo', r.datos?.error);

// ---- Pagos: en orden, sin exceder el saldo, con comentario ----
det = (await req('GET', `/acuerdos/${idacuerdo}`)).datos;
const [cuotaCI, cuota1, cuotaCB] = det.cuotas;
const pago = (idcuota, monto, extra = {}) =>
  req('POST', `/cuotas/${idcuota}/pagos`, { monto, fechapago: enDias(0), comentario: 'Pago en agencia', ...extra });

r = await pago(cuota1.idcuota, 100);
ok('pagar fuera de orden -> 409', r.status === 409, r.datos?.error);
r = await pago(cuotaCI.idcuota, 100, { comentario: '' });
ok('pago sin comentario -> 400', r.status === 400, r.datos?.error);
r = await pago(cuotaCI.idcuota, 100, { fechapago: enDias(3) });
ok('pago con fecha futura -> 400', r.status === 400, r.datos?.error);
r = await pago(cuotaCI.idcuota, 80, { codigooperacion: 'OP-001' });
ok('pago parcial', r.status === 201, r.datos?.error);
r = await pago(cuotaCI.idcuota, 500);
ok('pago que excede el saldo -> 400', r.status === 400, r.datos?.error);
r = await pago(cuotaCI.idcuota, 120);
ok('pago que salda la cuota', r.status === 201, r.datos?.error);

det = (await req('GET', `/acuerdos/${idacuerdo}`)).datos;
const ci = det.cuotas.find((c) => c.nrocuota === 'CI');
ok('cuota queda Pagado con historial', ci.estadocuota === 'Pagado' && ci.pagos.length === 2,
   `saldo=${ci.saldo} pagos=${ci.pagos.length}`);

// ---- Reprogramacion: la cuota 1 en dos partes, antes de la CB ----
const reprogramar = (idcuota, partes, comentario = 'Cliente pide fraccionar') =>
  req('POST', `/cuotas/${idcuota}/reprogramar`, { partes, comentario });

r = await reprogramar(cuota1.idcuota, [
  { montocuota: 200, fechacompromiso: enDias(20) }, { montocuota: 100, fechacompromiso: enDias(25) },
]);
ok('reprogramacion que no suma la cuota -> 400', r.status === 400, r.datos?.error);
r = await reprogramar(cuota1.idcuota, [
  { montocuota: 200, fechacompromiso: enDias(20) }, { montocuota: 200, fechacompromiso: enDias(90) },
]);
ok('reprogramacion despues de la siguiente cuota -> 400', r.status === 400, r.datos?.error);
r = await reprogramar(cuota1.idcuota, [
  { montocuota: 100, fechacompromiso: enDias(10) }, { montocuota: 100, fechacompromiso: enDias(15) },
  { montocuota: 200, fechacompromiso: enDias(20) },
]);
ok('mas partes de las configuradas -> 400', r.status === 400, r.datos?.error);
r = await reprogramar(cuota1.idcuota, [
  { montocuota: 150, fechacompromiso: enDias(20) }, { montocuota: 250, fechacompromiso: enDias(40) },
]);
ok('reprogramar en dos partes', r.status === 201 && r.datos.length === 2, r.datos?.error);

det = (await req('GET', `/acuerdos/${idacuerdo}`)).datos;
const activas = det.cuotas.filter((c) => c.estadocuota !== 'Reprogramada');
ok('orden de cuotas tras reprogramar', activas.map((c) => c.nrocuota).join(',') === 'CI,1,1,CB',
   det.cuotas.map((c) => `${c.nrocuota}:${c.estadocuota}`).join(' '));

// Segunda reprogramacion sobre una parte, y la tercera se rechaza.
let parte = activas[1];
r = await reprogramar(parte.idcuota, [{ montocuota: 150, fechacompromiso: enDias(22) }]);
ok('segunda reprogramacion permitida', r.status === 201, r.datos?.error);
parte = r.datos[0];
r = await reprogramar(parte.idcuota, [{ montocuota: 150, fechacompromiso: enDias(23) }]);
ok('tercera reprogramacion -> 409', r.status === 409, r.datos?.error);

// ---- Pagar todo, Cumplido y reactivacion ----
det = (await req('GET', `/acuerdos/${idacuerdo}`)).datos;
for (const c of det.cuotas.filter((x) => !['Reprogramada', 'Pagado'].includes(x.estadocuota))) {
  await pago(c.idcuota, Number(c.saldo));
}
det = (await req('GET', `/acuerdos/${idacuerdo}`)).datos;
ok('todas las cuotas pagadas', det.reglas.todas_pagadas === true && det.estadosSiguientes.some((e) => e.estado === 'Cumplido'),
   det.estadosSiguientes.map((e) => e.estado).join(','));

r = await req('PUT', `/acuerdos/${idacuerdo}/estado`, { estadoacuerdo: 'Cumplido', comentario: 'Pago total' });
ok('marcar Cumplido', r.status === 200 && r.datos.estadoacuerdo === 'Cumplido', r.datos?.error);

r = await req('POST', `/acuerdos/${idacuerdo}/reactivar`, { comentario: 'Pago revertido por el banco' });
ok('reactivar al ultimo estado vigente', r.status === 200 && r.datos.estadoacuerdo === 'Aprobado', r.datos?.error);

r = await req('GET', '/gestiones?cuenta=' + encodeURIComponent(cuentas[0].cuenta));
const tiposRegistro = new Set((r.datos?.datos ?? r.datos ?? []).map((g) => g.tipo_registro));
ok('pagos y reprogramaciones quedan como gestion',
   ['pago', 'reprogramacion', 'cambio_estado'].every((t) => tiposRegistro.has(t)), [...tiposRegistro].join(','));

// ---- Agenda ----
r = await req('POST', '/agenda', {
  idcuenta, fechaagenda: enDias(2), horaagenda: '11:30',
  motivo: 'seguimiento', observacion: 'Llamar tras el pago',
});
ok('crear agendamiento', r.status === 201, r.datos?.error);

r = await req('GET', `/agenda?desde=${enDias(0)}&hasta=${enDias(7)}`);
ok('listar agenda', r.datos.datos.length >= 2);

// ---- Dashboard ----
r = await req('GET', '/dashboard/resumen');
ok('dashboard lee el rollup', r.datos.totales.gestiones >= 1,
   `gestiones=${r.datos.totales.gestiones} cuentas=${r.datos.cartera.cuentas}`);

// ---- Cola ----
await req('DELETE', `/ficha/${idcuenta}/bloqueo`);
r = await req('POST', '/cola/cargar', { idproducto });
ok('cargar cola', r.status === 200, `encoladas=${r.datos.encoladas}`);

const tomadas = await Promise.all(
  Array.from({ length: 10 }, () => req('POST', '/cola/siguiente', {}))
);
const ids = tomadas.filter((t) => t.status === 200).map((t) => t.datos.idcuenta);
ok('10 pops concurrentes sin colision (SKIP LOCKED)',
   ids.length > 0 && new Set(ids).size === ids.length,
   `${ids.length} entregadas, ${new Set(ids).size} unicas`);

// Deja el producto como estaba.
await req('PUT', `/productos/${idproducto}/config`, {
  config: { max_fichas_abiertas: cfgProducto.config.max_fichas_abiertas },
});

console.log('');
if (fallos > 0) {
  console.log(`  ${fallos} comprobacion(es) fallida(s).\n`);
  process.exit(1);
}
console.log('  Todo correcto.\n');
