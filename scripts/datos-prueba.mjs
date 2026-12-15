#!/usr/bin/env node
/**
 * Datos simulados para probar el CRM de punta a punta.
 *
 *   npm run datos-prueba -- --confirmar
 *
 * BORRA TODOS LOS DATOS de la base (usuarios incluidos) y genera una cartera
 * simulada coherente: usuarios de cada perfil, 3 productos de 2 empresas,
 * ~600 clientes con ~900 cuentas, telefonos, asignaciones, ~3 meses de
 * gestiones, acuerdos con cuotas, pagos y reprogramaciones, pagos del banco,
 * campanas, agendas, cola del dia, segmentos, tareas y reportes de ejemplo.
 *
 * Se conservan el historial de migraciones y el reporte predeterminado
 * "Historial de uso de reportes" (los crea la migracion 026).
 *
 * Reglas:
 *   - Solo corre contra una base local (localhost) y con --confirmar.
 *   - No toca la auditoria de reportes (reporte_ejecucion): es de solo
 *     insercion. Se conservan sus filas y los usuarios y reportes a los que
 *     apuntan (ver docs/datos-prueba.md).
 *   - Todo corre en una transaccion: si algo falla, la base queda como estaba.
 *   - Los indicadores (metrica_agente_dia), el resumen por cuenta y por
 *     telefono, el estado de las cuotas y el acuerdo vigente los calculan los
 *     triggers de la base, igual que en la operacion real.
 *   - Las fechas son relativas al dia en que se ejecuta: los ultimos 3 meses.
 *   - Es reproducible: el azar usa una semilla fija.
 *
 * Contrasena de todos los usuarios: telcob2026 (solo desarrollo).
 */
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import dotenv from 'dotenv';
import { fotoCuenta } from '../server/lib/gestion.js';

dotenv.config();

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const connectionString =
  process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/telcob';

// bcrypt de "telcob2026", el mismo de seeds/003_passwords_dev.sql.
const HASH_DEV = '$2b$10$ATSbfh8fI1jifILDhMM50O5KktdJF5qnhk9yp2pHqEtRIkz3cekGG';

// Identificadores fijos de seeds/001_catalogos.sql.
const ADMIN = '45d44f02-01e7-4fc6-8b75-03ffc75a67d5';
const SUPERVISOR = '1a378ba7-b05b-46e4-93eb-1eb308479e4b';
const COBRADOR1 = '3cc33b11-fe78-4a13-91ba-8688c3e806ec';
const PRODUCTO_CASTIGO = 'bb6162f9-1512-4d3c-abcc-10ced4ea9b54';
const REPORTE_PREDETERMINADO = '00000000-0000-4000-8000-000000000001';

// Tablas que el borrado no vacia con TRUNCATE.
const NO_TRUNCAR = [
  'schema_migrations', // historial de migraciones
  'perfiles_usuario', // se borra con DELETE (lo referencia el reporte predeterminado)
  'reporte', 'reporte_parametro', 'reporte_version', // se conserva el predeterminado
  'reporte_ejecucion', // auditoria de solo insercion: se exige vacia
];

// =====================================================
// AZAR REPRODUCIBLE
// =====================================================
function mulberry32(semilla) {
  let a = semilla;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const azar = mulberry32(20261203);
const entero = (min, max) => min + Math.floor(azar() * (max - min + 1));
const decimal = (min, max) => min + azar() * (max - min);
const elegir = (lista) => lista[Math.floor(azar() * lista.length)];
const probable = (p) => azar() < p;
const r2 = (n) => Math.round(n * 100) / 100;
const sumar = (lista) => r2(lista.reduce((s, n) => s + n, 0));
function ponderado(opciones) {
  const total = opciones.reduce((s, [, p]) => s + p, 0);
  let r = azar() * total;
  for (const [valor, peso] of opciones) {
    r -= peso;
    if (r < 0) return valor;
  }
  return opciones[opciones.length - 1][0];
}
function mezclar(lista) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i -= 1) {
    const j = Math.floor(azar() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}
const logUniforme = (min, max) => r2(Math.exp(decimal(Math.log(min), Math.log(max))));
const digitos = (n) => Array.from({ length: n }, () => entero(0, 9)).join('');

// =====================================================
// FECHAS (hora de Lima, -05:00, sin horario de verano)
// =====================================================
let HOY; // 'YYYY-MM-DD'
let MIN_AHORA; // minutos desde medianoche
let ULTIMO_DIA; // ultimo dia con gestiones (hoy si ya empezo la jornada)
let INICIO; // dia del cargue de la cartera (hace ~3 meses)

const sumarDias = (fecha, n) => {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const diasEntre = (desde, hasta) =>
  Math.round((new Date(`${hasta}T00:00:00Z`) - new Date(`${desde}T00:00:00Z`)) / 86_400_000);
const diaSemana = (fecha) => new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fechaDe = (ts) => ts.slice(0, 10);
const minutosDe = (ts) => Number(ts.slice(11, 13)) * 60 + Number(ts.slice(14, 16));
const dma = (fecha) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`;
const min = (a, b) => (a < b ? a : b);
const max = (a, b) => (a > b ? a : b);

/** Un instante del dia entre las horas dadas (8:30-19:30 por defecto), nunca en el futuro. */
function momento(fecha, desde = 510, hasta = 1170) {
  let tope = hasta;
  if (fecha === HOY) tope = Math.min(tope, MIN_AHORA - 3);
  if (fecha > HOY || tope < desde) return null;
  return `${fecha} ${hhmm(entero(desde, tope))}:${String(entero(0, 59)).padStart(2, '0')}-05`;
}

/** Un instante en o despues de `fecha` y estrictamente despues de `previo`, en dia habil. */
function momentoDesde(previo, fecha) {
  let f = max(fecha, fechaDe(previo));
  for (let i = 0; i < 6 && f <= HOY; i += 1) {
    if (diaSemana(f) !== 0) {
      const desde = f === fechaDe(previo) ? minutosDe(previo) + 3 : 510;
      const m = momento(f, desde, Math.max(desde, 1170));
      if (m) return m;
    }
    f = sumarDias(f, 1);
  }
  return null;
}

/** Un dia habil (lunes a sabado) al azar entre dos fechas, o null. */
function diaHabil(desde, hasta) {
  const tope = min(hasta, ULTIMO_DIA);
  if (tope < desde) return null;
  for (let i = 0; i < 12; i += 1) {
    const f = sumarDias(desde, entero(0, diasEntre(desde, tope)));
    if (diaSemana(f) !== 0) return f;
  }
  return null;
}

// =====================================================
// CATALOGOS DE NOMBRES Y LUGARES (ficticios)
// =====================================================
const NOMBRES_H = ['JUAN CARLOS', 'LUIS ALBERTO', 'JOSE LUIS', 'CARLOS', 'JORGE', 'MIGUEL ANGEL', 'CESAR', 'VICTOR HUGO',
  'RICARDO', 'PEDRO', 'MANUEL', 'ROBERTO', 'ALEJANDRO', 'DANIEL', 'FERNANDO', 'RAUL', 'WILLIAM', 'EDWIN', 'ELMER',
  'OSCAR', 'JULIO CESAR', 'MARCO ANTONIO', 'HECTOR', 'GUSTAVO', 'ERICK', 'KEVIN', 'RENZO', 'DIEGO', 'FRANCO', 'ANGEL'];
const NOMBRES_M = ['MARIA', 'ROSA', 'ANA MARIA', 'CARMEN', 'LUZ', 'JULIA', 'PATRICIA', 'ELIZABETH', 'GLADYS', 'SONIA',
  'MARITZA', 'GIOVANNA', 'KATHERINE', 'MILAGROS', 'ROXANA', 'YESENIA', 'LUCIA', 'DIANA', 'CLAUDIA', 'VERONICA',
  'FIORELLA', 'KARINA', 'SANDRA', 'MONICA', 'JESSICA', 'TERESA', 'NANCY', 'ESTHER', 'PAOLA', 'ANDREA'];
const APELLIDOS = ['QUISPE', 'FLORES', 'SANCHEZ', 'RODRIGUEZ', 'GARCIA', 'ROJAS', 'HUAMAN', 'MENDOZA', 'CHAVEZ',
  'VASQUEZ', 'RAMIREZ', 'TORRES', 'CASTILLO', 'DIAZ', 'GUTIERREZ', 'RAMOS', 'ESPINOZA', 'CRUZ', 'MAMANI', 'SALAZAR',
  'VARGAS', 'MORALES', 'ORTIZ', 'HERRERA', 'SILVA', 'PAREDES', 'CARDENAS', 'ROMERO', 'MEDINA', 'AGUILAR', 'CAMPOS',
  'REYES', 'NAVARRO', 'CACERES', 'PALOMINO', 'CONDORI', 'TICONA', 'LOPEZ', 'PEREZ', 'GONZALES', 'ALVARADO', 'CORDOVA',
  'LEON', 'NUÑEZ', 'VILLANUEVA', 'PACHECO', 'ZAPATA', 'BENITES', 'INFANTE', 'SOTO'];
const LUGARES = [
  ['LIMA', 'LIMA', ['SAN JUAN DE LURIGANCHO', 'LOS OLIVOS', 'ATE', 'SANTIAGO DE SURCO', 'COMAS', 'SAN MARTIN DE PORRES',
    'VILLA EL SALVADOR', 'CHORRILLOS', 'LA MOLINA', 'MIRAFLORES', 'SAN MIGUEL', 'INDEPENDENCIA', 'PUENTE PIEDRA'], 48],
  ['CALLAO', 'CALLAO', ['CALLAO', 'BELLAVISTA', 'VENTANILLA', 'LA PERLA'], 7],
  ['AREQUIPA', 'AREQUIPA', ['CERRO COLORADO', 'CAYMA', 'PAUCARPATA', 'YANAHUARA'], 9],
  ['LA LIBERTAD', 'TRUJILLO', ['TRUJILLO', 'LA ESPERANZA', 'EL PORVENIR', 'VICTOR LARCO HERRERA'], 8],
  ['PIURA', 'PIURA', ['PIURA', 'CASTILLA', 'VEINTISEIS DE OCTUBRE'], 7],
  ['LAMBAYEQUE', 'CHICLAYO', ['CHICLAYO', 'JOSE LEONARDO ORTIZ', 'LA VICTORIA'], 7],
  ['CUSCO', 'CUSCO', ['CUSCO', 'WANCHAQ', 'SAN SEBASTIAN', 'SANTIAGO'], 6],
  ['JUNIN', 'HUANCAYO', ['HUANCAYO', 'EL TAMBO', 'CHILCA'], 5],
  ['ICA', 'ICA', ['ICA', 'PARCONA', 'LA TINGUIÑA'], 3],
];
const VIAS = ['AV. LOS PROCERES', 'JR. HUALLAGA', 'CALLE LAS BEGONIAS', 'AV. TUPAC AMARU', 'JR. LAMPA', 'AV. AREQUIPA',
  'CALLE LOS JAZMINES', 'AV. UNIVERSITARIA', 'PSJE. SAN MARTIN', 'AV. GRAU', 'JR. AYACUCHO', 'CALLE LOS PINOS',
  'AV. INDEPENDENCIA', 'JR. BOLOGNESI', 'AV. EL SOL', 'MZ. B LT. 14 AAHH NUEVA ESPERANZA'];
const EMPLEADORES = ['INDEPENDIENTE', 'COMERCIAL ANDINA SAC', 'TRANSPORTES EL NORTE SRL', 'MINISTERIO DE EDUCACION',
  'CLINICA SAN PABLO', 'CONSTRUCTORA LOS ANDES SAC', 'SUPERMERCADOS DEL PACIFICO SA', 'SERVICIOS GENERALES LUREN EIRL',
  'MUNICIPALIDAD DISTRITAL', 'TEXTIL SAN CRISTOBAL SA', null, null];
const DOMINIOS = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.es'];
const ESTADO_CIVIL = [['SOLTERO', 40], ['CASADO', 30], ['CONVIVIENTE', 18], ['DIVORCIADO', 8], ['VIUDO', 4]];
const SBS = [['NORMAL', 10], ['CPP', 15], ['DEFICIENTE', 20], ['DUDOSO', 25], ['PERDIDA', 30]];

// =====================================================
// PRODUCTOS SIMULADOS
// =====================================================
const PRODUCTOS = [
  {
    clave: 'castigo', nombre: 'BCP Castigo', cuentasBase: 230, cuentasExtra: 120,
    cobradores: ['cobrador1', 'cobrador2', 'cobrador3', 'cobrador4'], supervisor: 'supervisor',
    base: { nombre: 'Castigo 2026-II', alias: 'CAST-2026-II', maximocuotas: 12 },
    tipos: [['CV01', 0.5], ['PP01', 0.25], ['PA01', 0.2], ['PP11', 0.05]],
    config: { tiempo_gestion_seg: 240, alerta_seg: 60, max_fichas_abiertas: 1, max_cuotas_reprogramacion: 2,
      meta_gestiones: 15, meta_contactos: 5, meta_compromisos: 1, meta_monto_compromisos: 3000, meta_monto_pagos: 1500 },
  },
  {
    clave: 'tarjetas', nombre: 'BCP Tarjetas', cuentasBase: 200, cuentasExtra: 100,
    cobradores: ['cobrador5', 'cobrador6', 'cobrador7'], supervisor: 'supervisor',
    base: { nombre: 'Tarjetas Mora Temprana 2026-II', alias: 'TC-MT-2026-II', maximocuotas: 6 },
    tipos: [['PP01', 0.45], ['CV01', 0.3], ['PA01', 0.2], ['PP11', 0.05]],
    config: { tiempo_gestion_seg: 180, alerta_seg: 45, max_fichas_abiertas: 2, max_cuotas_reprogramacion: 2,
      meta_gestiones: 18, meta_contactos: 6, meta_compromisos: 2, meta_monto_compromisos: 2500, meta_monto_pagos: 1200 },
  },
  {
    clave: 'sol', nombre: 'Sol del Sur Consumo', cuentasBase: 170, cuentasExtra: 80,
    cobradores: ['cobrador8', 'cobrador9', 'cobrador10'], supervisor: 'supervisor2',
    base: { nombre: 'Consumo Sol del Sur 2026', alias: 'SDS-2026', maximocuotas: 12 },
    tipos: [['CV02', 0.35], ['CV01', 0.2], ['PP01', 0.25], ['PA01', 0.15], ['PP11', 0.05]],
    config: { tiempo_gestion_seg: 180, alerta_seg: 60, max_fichas_abiertas: 1, max_cuotas_reprogramacion: 3,
      meta_gestiones: 15, meta_contactos: 5, meta_compromisos: 1, meta_monto_compromisos: 2000, meta_monto_pagos: 1000 },
  },
];

function datosDeCuenta(prod) {
  if (prod.clave === 'castigo') {
    const producto = ponderado([['TARJETA CLASICA', 30], ['TARJETA ORO', 15], ['PRESTAMO PERSONAL', 35],
      ['CREDITO VEHICULAR', 15], ['CREDITO HIPOTECARIO', 5]]);
    const usd = ['CREDITO VEHICULAR', 'CREDITO HIPOTECARIO'].includes(producto) && probable(0.6);
    const deuda = usd ? logUniforme(2000, 25000) : logUniforme(1500, 45000);
    const diasmora = entero(181, 1500);
    return {
      producto, subproducto: `CASTIGO ${HOY.slice(0, 4) - (diasmora > 545 ? 2 : 1)}`, moneda: usd ? 'USD' : 'PEN',
      deuda, interes: r2(deuda * decimal(0.08, 0.3)), cancelacion: r2(deuda * decimal(0.3, 0.6)), diasmora,
      fechacastigo: sumarDias(HOY, -(diasmora - 180)), cuenta: `191${digitos(10)}`, tarjeta: null,
      subtipo: 'CASTIGO', dscto: entero(40, 70),
    };
  }
  if (prod.clave === 'tarjetas') {
    const producto = ponderado([['TARJETA CLASICA', 45], ['TARJETA ORO', 30], ['TARJETA PLATINUM', 18], ['TARJETA SIGNATURE', 7]]);
    const deuda = logUniforme(400, 25000);
    const diasmora = entero(31, 180);
    const tramo = diasmora <= 60 ? 'MORA 31-60' : diasmora <= 90 ? 'MORA 61-90' : diasmora <= 120 ? 'MORA 91-120' : 'MORA 121-180';
    return {
      producto, subproducto: tramo, moneda: 'PEN', deuda, interes: r2(deuda * decimal(0.04, 0.12)),
      cancelacion: r2(deuda * decimal(0.85, 0.97)), diasmora, fechacastigo: null,
      cuenta: `TC${digitos(10)}`, tarjeta: `4557 88** **** ${digitos(4)}`, subtipo: 'MORA TEMPRANA', dscto: entero(3, 15),
    };
  }
  const producto = ponderado([['CREDITO CONSUMO', 50], ['CREDITO EFECTIVO', 30], ['CONVENIO PLANILLA', 20]]);
  const deuda = logUniforme(800, 30000);
  const diasmora = entero(61, 720);
  return {
    producto, subproducto: diasmora > 360 ? 'JUDICIAL' : 'PREJUDICIAL', moneda: 'PEN', deuda,
    interes: r2(deuda * decimal(0.06, 0.2)), cancelacion: r2(deuda * decimal(0.55, 0.85)), diasmora,
    fechacastigo: null, cuenta: `SDS-${digitos(8)}`, tarjeta: null, subtipo: 'CONSUMO', dscto: entero(15, 45),
  };
}
const rangoMora = (d) => (d <= 60 ? '31-60' : d <= 90 ? '61-90' : d <= 180 ? '91-180' : d <= 360 ? '181-360' : d <= 720 ? '361-720' : '>720');

// =====================================================
// TIPIFICACIONES SIMULADAS
// [clave, canal, codaccion, accion, tipo, codresultado, resultado, peso, opciones]
// =====================================================
const LLS = ['LLAMADA DE SALIDA', 'LLS', 'Llamada de salida'];
const TIPIFICACIONES = [
  ['CD01', ...LLS, 'CD', 'CD01', 'Titular sin capacidad de pago', 60, { razon: true }],
  ['CD02', ...LLS, 'CD', 'CD02', 'Titular se niega a pagar', 55, { razon: true }],
  ['CD03', ...LLS, 'CD', 'CD03', 'Titular indica que ya pagó', 58],
  ['CD04', ...LLS, 'CD', 'CD04', 'Titular solicita volver a llamar', 52],
  ['CI01', ...LLS, 'CI', 'CI01', 'Deja mensaje con tercero', 40, { vinculo: true }],
  ['CI02', ...LLS, 'CI', 'CI02', 'Tercero indica que el titular no vive ahí', 35, { vinculo: true }],
  ['NC01', ...LLS, 'NC', 'NC01', 'No contesta', 10],
  ['NC02', ...LLS, 'NC', 'NC02', 'Teléfono apagado', 8],
  ['NC03', ...LLS, 'NC', 'NC03', 'Número equivocado', 5],
  ['NC04', ...LLS, 'NC', 'NC04', 'Buzón de voz', 12],
  ['PP01', ...LLS, 'PP', 'PP01', 'Promesa de pago', 90, { destacado: true, config: { maxcuotas: 2 } }],
  ['CV01', ...LLS, 'CV', 'CV01', 'Convenio de pago', 95, { destacado: true, config: { maxcuotas: 12, montomin: 30 }, ciclo: true }],
  ['PA01', ...LLS, 'PA', 'PA01', 'Preacuerdo de pago', 85, { config: { maxcuotas: 6 } }],
  ['PG01', ...LLS, 'PG', 'PG01', 'Cliente confirma pago realizado', 100],
  ['NC05', ...LLS, 'NC', 'NC05', 'Llamada cortada', 6, { inactiva: true }],
  ['CD11', 'LLAMADA ENTRADA', 'LLE', 'Llamada de entrada', 'CD', 'CD11', 'Cliente llama para consultar su deuda', 50],
  ['PP11', 'LLAMADA ENTRADA', 'LLE', 'Llamada de entrada', 'PP', 'PP11', 'Promesa de pago (llamada entrante)', 90,
    { destacado: true, config: { maxcuotas: 2 } }],
  ['CD21', 'VISITA', 'VIS', 'Visita de campo', 'CD', 'CD21', 'Visita: contacto con el titular', 60, { razon: true }],
  ['NC21', 'VISITA', 'VIS', 'Visita de campo', 'NC', 'NC21', 'Visita: domicilio cerrado', 10],
  ['NC31', 'SMS', 'SMS', 'Mensaje de texto', 'NC', 'NC31', 'SMS de recordatorio enviado', 3],
  ['NC41', 'EMAIL', 'EML', 'Correo electrónico', 'NC', 'NC41', 'Correo de recordatorio enviado', 3],
  ['CV02', ...LLS, 'CV', 'CV02', 'Refinanciamiento Sol del Sur', 95,
    { destacado: true, producto: 'sol', config: { maxcuotas: 12, montomin: 40 } }],
];

const OBSERVACIONES = {
  NC01: ['Se llamó al número, timbra y no contesta.', 'Timbra hasta cortarse, sin respuesta.', 'No contesta en el horario de la mañana.'],
  NC02: ['Teléfono apagado o fuera de cobertura.', 'Mensaje de operadora: el número está apagado.'],
  NC03: ['Contesta una persona que no conoce al titular. Número equivocado.', 'El número pertenece a otra persona.'],
  NC04: ['Entra directo a buzón de voz, no se deja mensaje.', 'Buzón de voz; se intentará en otro horario.'],
  NC21: ['Se visitó el domicilio, nadie atendió. Se dejó notificación bajo la puerta.'],
  NC31: ['Se envió SMS recordando la deuda y los canales de pago.'],
  NC41: ['Se envió correo con el detalle de la deuda y la campaña vigente.'],
  CI01: ['Se dejó mensaje con {vinculo}; indica que el titular llega en la noche.', '{vinculo} toma el recado y se compromete a avisar al titular.'],
  CI02: ['{vinculo} indica que el titular ya no vive en esa dirección; no brinda nuevo número.'],
  CD01: ['Titular indica que no puede pagar por {razon}. Se le explicó la campaña vigente.', 'Titular reconoce la deuda pero refiere {razon}; pide tiempo.'],
  CD02: ['Titular se niega a pagar; indica {razon}. Se le informaron las consecuencias en centrales de riesgo.'],
  CD03: ['Titular indica que ya realizó un pago; se le pide enviar la constancia.'],
  CD04: ['Titular ocupado, pide que se le llame en otro momento.', 'Titular solicita llamar después de su fecha de cobro.'],
  CD11: ['Cliente llama para consultar el saldo y las opciones de pago.'],
  CD21: ['Visita en domicilio, se conversó con el titular: refiere {razon}.'],
  RECORDATORIO: ['Se recordó al cliente la fecha de su próxima cuota.', 'Cliente confirma que pagará la cuota en la fecha acordada.'],
  PG01: ['Cliente confirma que realizó el pago de su cuota.'],
};

// =====================================================
// UTILIDADES DE BASE DE DATOS
// =====================================================
/** INSERT masivo: todas las filas con las mismas claves. Los triggers se disparan por fila. */
async function insertar(client, tabla, filas) {
  if (filas.length === 0) return;
  const columnas = Object.keys(filas[0]).join(', ');
  for (let i = 0; i < filas.length; i += 1000) {
    await client.query(
      `INSERT INTO ${tabla} (${columnas})
       SELECT ${columnas} FROM json_populate_recordset(NULL::${tabla}, $1::json)`,
      [JSON.stringify(filas.slice(i, i + 1000))]
    );
  }
}
const uno = async (client, sql, params) => (await client.query(sql, params)).rows[0];

function salir(mensaje) {
  console.error(`\n  ${mensaje}\n`);
  process.exit(1);
}

// =====================================================
// PROGRAMA
// =====================================================
async function main() {
  if (!process.argv.includes('--confirmar')) {
    salir('Este script BORRA TODOS LOS DATOS de la base. Para continuar: npm run datos-prueba -- --confirmar');
  }
  const host = new URL(connectionString).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    salir(`Solo se ejecuta contra una base local; DATABASE_URL apunta a "${host}".`);
  }

  const client = new pg.Client({ connectionString });
  await client.connect();
  const inicio = Date.now();
  try {
    const reloj = await uno(
      client,
      `SELECT to_char(now() AT TIME ZONE 'America/Lima', 'YYYY-MM-DD') AS hoy,
              EXTRACT(HOUR FROM now() AT TIME ZONE 'America/Lima')::int * 60
            + EXTRACT(MINUTE FROM now() AT TIME ZONE 'America/Lima')::int AS minutos`
    );
    HOY = reloj.hoy;
    MIN_AHORA = reloj.minutos;
    ULTIMO_DIA = MIN_AHORA - 3 >= 540 && diaSemana(HOY) !== 0 ? HOY : sumarDias(HOY, -1);
    if (diaSemana(ULTIMO_DIA) === 0) ULTIMO_DIA = sumarDias(ULTIMO_DIA, -1);
    INICIO = sumarDias(HOY, -91);
    if (diaSemana(INICIO) === 0) INICIO = sumarDias(INICIO, -1);

    await client.query('BEGIN');
    // Sin ejecuciones nuevas mientras se decide que usuarios y reportes conservar.
    await client.query('LOCK TABLE reporte_ejecucion IN SHARE MODE');

    console.log(`\n  Fecha de referencia: ${HOY} (cartera desde ${INICIO})`);
    await borrarTodo(client);
    await aplicarSeeds(client);
    const ctx = await crearCatalogos(client);
    await crearCartera(client, ctx);
    await simularOperacion(client, ctx);
    await crearSegmentosYTareas(client, ctx);
    await crearReportes(client, ctx);
    await client.query('COMMIT');
    await resumen(client);
    console.log(`  Listo en ${((Date.now() - inicio) / 1000).toFixed(1)} s. Usuarios: admin, supervisor, cobrador1... (contraseña telcob2026)\n`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

// -----------------------------------------------------
// 1. BORRADO
// -----------------------------------------------------
async function borrarTodo(client) {
  const { rows } = await client.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
       AND c.relname <> ALL($1::text[])
     ORDER BY c.relname`,
    [NO_TRUNCAR]
  );
  await client.query(`TRUNCATE ${rows.map((r) => `"${r.relname}"`).join(', ')} RESTART IDENTITY`);

  // La auditoria de reportes no se toca: se conservan los usuarios y los
  // reportes a los que apunta, y el reporte predeterminado.
  const conservar = await uno(
    client,
    `SELECT ARRAY(SELECT DISTINCT idusuario FROM reporte_ejecucion) AS usuarios,
            ARRAY(SELECT DISTINCT idreporte FROM reporte_ejecucion WHERE idreporte IS NOT NULL
                  UNION SELECT $1::uuid) AS reportes`,
    [REPORTE_PREDETERMINADO]
  );
  await client.query('DELETE FROM reporte WHERE idreporte <> ALL($1::uuid[])', [conservar.reportes]);
  await client.query(
    `UPDATE reporte SET
       idusuario = CASE WHEN idusuario = ANY($1::uuid[]) THEN idusuario END,
       idusuariomod = CASE WHEN idusuariomod = ANY($1::uuid[]) THEN idusuariomod END`,
    [conservar.usuarios]
  );
  await client.query(
    'UPDATE reporte_version SET idusuario = NULL WHERE idusuario IS NOT NULL AND idusuario <> ALL($1::uuid[])',
    [conservar.usuarios]
  );
  await client.query('DELETE FROM perfiles_usuario WHERE id <> ALL($1::uuid[])', [conservar.usuarios]);
  console.log(`  Borradas ${rows.length} tablas, los usuarios y los reportes ` +
    `(se conservan la auditoría, ${conservar.usuarios.length} usuarios y ${conservar.reportes.length} reportes a los que apunta)`);
}

// -----------------------------------------------------
// 2. SEEDS (catalogos base y usuarios admin/supervisor/cobrador1)
// -----------------------------------------------------
async function aplicarSeeds(client) {
  const dir = path.join(RAIZ, 'seeds');
  const archivos = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const archivo of archivos) {
    await client.query(await readFile(path.join(dir, archivo), 'utf8'));
  }
  console.log(`  Seeds aplicados: ${archivos.join(', ')}`);
}

// -----------------------------------------------------
// 3. USUARIOS, EMPRESAS, PRODUCTOS Y CATALOGOS
// -----------------------------------------------------
async function crearCatalogos(client) {
  const U = { admin: ADMIN, supervisor: SUPERVISOR, cobrador1: COBRADOR1 };
  const nombres = {};

  // Usuarios del seed: nombres de persona y telefono.
  const delSeed = [
    ['admin', 'Administrador Sistema', '987100001'],
    ['supervisor', 'Rosa Quispe Huamán', '987100002'],
    ['cobrador1', 'Luis Mendoza Ríos', '987100011'],
  ];
  for (const [username, nombre, telefono] of delSeed) {
    await client.query(
      `UPDATE perfiles_usuario SET nombre_completo = $2, telefono = $3, password_hash = $4,
              fecha_creacion = $5, ultimo_acceso = $6
       WHERE username = $1`,
      [username, nombre, telefono, HASH_DEV, `${sumarDias(INICIO, -20)} 09:00:00-05`, `${ULTIMO_DIA} 08:05:00-05`]
    );
    nombres[username] = nombre;
  }

  const nuevos = [
    ['supervisor2', 'Jorge Salazar Vega', 'Supervisor', 'activo'],
    ['cobrador2', 'Ana Lucía Paredes Soto', 'Asesor', 'activo'],
    ['cobrador3', 'Diego Ramírez Cárdenas', 'Asesor', 'activo'],
    ['cobrador4', 'María Fernanda Chávez León', 'Asesor', 'activo'],
    ['cobrador5', 'José Huamán Flores', 'Asesor', 'activo'],
    ['cobrador6', 'Karen Vásquez Rojas', 'Asesor', 'activo'],
    ['cobrador7', 'Renzo Gutiérrez Lazo', 'Asesor', 'activo'],
    ['cobrador8', 'Patricia Rojas Benites', 'Asesor', 'activo'],
    ['cobrador9', 'Miguel Ángel Torres Pino', 'Asesor', 'activo'],
    ['cobrador10', 'Sofía Castillo Núñez', 'Asesor', 'activo'],
    ['cobrador11', 'Héctor Salinas Poma', 'Asesor', 'inactivo'],
    ['analista', 'Carla Medina Ortiz', 'Analista', 'activo'],
    ['contador', 'Raúl Paredes Castro', 'Analista', 'activo'],
  ];
  // Un usuario conservado por la auditoria de reportes se reutiliza.
  const existentes = new Map((await client.query('SELECT username, id FROM perfiles_usuario')).rows.map((r) => [r.username, r.id]));
  const filas = nuevos.map(([username, nombre, tipo, estado], i) => {
    U[username] = existentes.get(username) ?? randomUUID();
    nombres[username] = nombre;
    return {
      id: U[username], username, password_hash: HASH_DEV, nombre_completo: nombre,
      email: `${username}@telcob.com`, tipo_usuario: tipo, estado, telefono: `9871000${String(20 + i).padStart(2, '0')}`,
      fecha_creacion: `${sumarDias(INICIO, -entero(5, 30))} 10:00:00-05`,
      ultimo_acceso: estado === 'inactivo' ? `${sumarDias(HOY, -36)} 18:40:00-05` : `${ULTIMO_DIA} 0${entero(7, 8)}:${entero(10, 59)}:00-05`,
    };
  });
  await insertar(client, 'perfiles_usuario', filas.filter((f) => !existentes.has(f.username)));
  for (const f of filas.filter((x) => existentes.has(x.username))) {
    await client.query(
      `UPDATE perfiles_usuario SET password_hash = $2, nombre_completo = $3, tipo_usuario = $4, estado = $5, telefono = $6
       WHERE id = $1`,
      [f.id, f.password_hash, f.nombre_completo, f.tipo_usuario, f.estado, f.telefono]
    );
  }

  // Empresas y productos.
  const bcp = await uno(client, 'SELECT idempresa FROM empresas LIMIT 1');
  const sol = randomUUID();
  await insertar(client, 'empresas', [{
    idempresa: sol, razonsocial: 'Financiera Sol del Sur S.A.', ruc: '20605118472', telefono: '014405500',
    direccion: 'Av. Javier Prado Este 1450, San Isidro, Lima', email: 'cobranzas@soldelsur.test',
    descripcion: 'Financiera de créditos de consumo y convenios por planilla.', idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo',
  }]);
  PRODUCTOS[0].id = PRODUCTO_CASTIGO;
  PRODUCTOS[1].id = randomUUID();
  PRODUCTOS[2].id = randomUUID();
  await insertar(client, 'productos', [
    { idproducto: PRODUCTOS[1].id, nombre: PRODUCTOS[1].nombre, idempresa: bcp.idempresa, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo' },
    { idproducto: PRODUCTOS[2].id, nombre: PRODUCTOS[2].nombre, idempresa: sol, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo' },
  ]);

  // Configuracion operativa y permisos de cada producto.
  await insertar(client, 'producto_config', PRODUCTOS.map((p) => ({ idproducto: p.id, ...p.config, idusuario: ADMIN })));
  const permisos = [];
  for (const p of PRODUCTOS) {
    for (const permiso of ['editar_preacuerdo', 'cambiar_estado_acuerdo', 'reactivar_acuerdo']) {
      for (const perfil of ['Administrador', 'Supervisor']) {
        permisos.push({ idproducto: p.id, permiso, tipousuario: perfil, idusuario: null, idusuariocrea: ADMIN });
      }
    }
  }
  // Un permiso por usuario: el cobrador mas antiguo de Tarjetas puede editar pre-acuerdos.
  permisos.push({ idproducto: PRODUCTOS[1].id, permiso: 'editar_preacuerdo', tipousuario: null, idusuario: U.cobrador5, idusuariocrea: ADMIN });
  await insertar(client, 'producto_permiso', permisos);

  // Plantilla de cargue (homologacion) copiada del producto del seed.
  for (const p of PRODUCTOS.slice(1)) {
    await client.query(
      `INSERT INTO producto_homologacion (idproducto, idtipocargue, idtabla, nombrecolumna, tipodato, obligatorio,
              filtro, nombrecampoorigen, nombrealiasorigen, idusuariocrea, estado, idtipodatoficha,
              idsegmentoficha, esvisible, ordenvisualizacion)
       SELECT $1, idtipocargue, idtabla, nombrecolumna, tipodato, obligatorio, filtro, nombrecampoorigen,
              nombrealiasorigen, $3, estado, idtipodatoficha, idsegmentoficha, esvisible, ordenvisualizacion
       FROM producto_homologacion WHERE idproducto = $2`,
      [p.id, PRODUCTO_CASTIGO, ADMIN]
    );
  }

  // Origenes de telefono (los valores de gestion.origen_contacto) y tipos de retiro.
  const origen = {};
  for (const nombre of ['Asignacion', 'Search', 'SBI']) origen[nombre] = randomUUID();
  await insertar(client, 'origen', Object.entries(origen).map(([nombre, id]) => ({
    idorigen: id, nombre, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo',
  })));
  const retiroTipo = {};
  for (const nombre of ['Fallecido', 'Reclamo en INDECOPI', 'Teléfono equivocado', 'Solicitud de la entidad']) retiroTipo[nombre] = randomUUID();
  await insertar(client, 'retiro_tipo', Object.entries(retiroTipo).map(([nombre, id]) => ({
    idretirotipo: id, nombre, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo',
  })));

  // Catalogos del seed.
  const canal = Object.fromEntries((await client.query('SELECT nombre, idcanalcomunicacion FROM canal_comunicacion')).rows.map((r) => [r.nombre, r.idcanalcomunicacion]));
  const tipo = Object.fromEntries((await client.query('SELECT codtipotipificacion, idtipotipificacion FROM tipificacion_tipo')).rows.map((r) => [r.codtipotipificacion, r.idtipotipificacion]));
  const razones = (await client.query('SELECT idrazonnopago, nombre FROM razon_nopago ORDER BY nombre')).rows;
  const vinculos = (await client.query('SELECT idvinculo, nombre FROM vinculo ORDER BY nombre')).rows;
  const cargueTipo = Object.fromEntries((await client.query('SELECT nombre, idtipocargue FROM cargue_tipo')).rows.map((r) => [r.nombre, r.idtipocargue]));

  // Tipificaciones con su configuracion.
  const T = {};
  const tipRows = [];
  const tipConfig = [];
  const tipRazon = [];
  const tipVinculo = [];
  for (const [clave, nombreCanal, codaccion, accion, cod, codresultado, resultado, peso, o = {}] of TIPIFICACIONES) {
    const id = randomUUID();
    T[clave] = {
      id, clave, cod, peso, resultado, idtipo: tipo[cod], idcanal: canal[nombreCanal], destacado: !!o.destacado,
      razon: !!o.razon, vinculo: !!o.vinculo, montomin: o.config?.montomin ?? 0, maxcuotas: o.config?.maxcuotas ?? 99,
    };
    tipRows.push({
      idtipificacion: id, idcanalcomunicacion: canal[nombreCanal], idtipotipificacion: tipo[cod], codaccion, accion,
      codresultado, resultado, destacado: o.destacado ? 'si' : 'no', mostrarweb: 'si', peso, disponeregla: 'no',
      idusuario: ADMIN, idusuariomod: ADMIN, estado: o.inactiva ? 'inactivo' : 'activo',
      tienerazonnopago: !!o.razon, mostrarvinculo: !!o.vinculo,
      idproducto: o.producto ? PRODUCTOS.find((p) => p.clave === o.producto).id : null,
    });
    if (o.config) {
      tipConfig.push({
        idtipificacion: id, maxcuotas: o.config.maxcuotas, montomin_activo: !!o.config.montomin,
        montomin_comparador: o.config.montomin ? 'mayor_igual' : null, montomin_campo: o.config.montomin ? 'deudatotal' : null,
        montomin_porcentaje: o.config.montomin ?? null, montomax_activo: false, idusuario: ADMIN,
        permite_adjunto: true, adjunto_obligatorio: false,
      });
    }
    if (o.razon) for (const r of razones) tipRazon.push({ idtipificacion: id, idrazonnopago: r.idrazonnopago, idusuario: ADMIN, estado: 'activo' });
    if (o.vinculo) for (const v of vinculos) tipVinculo.push({ idtipificacion: id, idvinculo: v.idvinculo, idusuario: ADMIN, estado: 'activo' });
  }
  await insertar(client, 'tipificacion', tipRows);
  await insertar(client, 'tipificacion_config', tipConfig);
  await insertar(client, 'tipificacion_razonnopago', tipRazon);
  await insertar(client, 'tipificacion_vinculo', tipVinculo);

  // Ciclo de estados configurado para el convenio de pago (el resto usa el ciclo por defecto).
  const ciclo = [];
  const transiciones = [
    ['Creado', 'Aprobado', ['Supervisor', 'Administrador'], true],
    ['Creado', 'Aprobado por Excepcion', ['Administrador'], true],
    ['Creado', 'No Aprobado', ['Supervisor', 'Administrador'], false],
    ['Creado', 'Eliminado', ['Supervisor', 'Administrador'], false],
    ...['Aprobado', 'Aprobado por Excepcion'].flatMap((desde) =>
      ['Cumplido', 'Incumplido', 'Cancelado', 'Eliminado'].map((hacia) => [desde, hacia, ['Supervisor', 'Administrador'], false])),
  ];
  for (const [actual, siguiente, perfiles, convierte] of transiciones) {
    for (const perfil of perfiles) {
      ciclo.push({ idtipificacion: T.CV01.id, estadoactual: actual, estadosiguiente: siguiente, tipousuario: perfil,
        idusuario: ADMIN, estado: 'activo', requiere_adjunto: false, convierte_acuerdo: convierte });
    }
  }
  await insertar(client, 'acuerdo_ciclo', ciclo);

  // Tipos de tipificacion habilitados en cada producto.
  await insertar(client, 'producto_tipificacion', PRODUCTOS.flatMap((p) => Object.values(tipo).map((idtipo) => ({
    idproducto: p.id, idtipificacion: idtipo, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo', mostrarficha: true,
  }))));

  console.log(`  Catálogos: ${Object.keys(U).length} usuarios, ${PRODUCTOS.length} productos, ${tipRows.length} tipificaciones`);
  return { U, nombres, origen, retiroTipo, canal, razones, vinculos, cargueTipo, T, empresaBcp: bcp.idempresa };
}

// -----------------------------------------------------
// 4. CARTERA: bases, cargue de personas, cuentas, telefonos y asignacion
// -----------------------------------------------------
async function crearCargue(client, { tipo, idbase, nombre, archivo, registros, cuando, estado = 'activo' }) {
  const r = await uno(
    client,
    `INSERT INTO cargues (idtipocargue, idbase, nombre, nombrearchivo, cantidadregistros, fechacreacion,
                          idusuario, idusuariomod, estado)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8) RETURNING idcargue`,
    [tipo, idbase, nombre, archivo, registros, cuando, ADMIN, estado]
  );
  return Number(r.idcargue);
}

/**
 * Por base y tipo de cargue solo queda activo el ultimo: al llegar un archivo,
 * el anterior del mismo tipo se desactiva (igual que PUT /cargues/inactivate).
 */
async function desactivarCarguesAnteriores(client) {
  await client.query(
    `UPDATE cargues c SET estado = 'inactivo', idusuariomod = c.idusuario,
            fechamodificacion = (SELECT MIN(s.fechacreacion) FROM cargues s
                                 WHERE s.idbase = c.idbase AND s.idtipocargue = c.idtipocargue
                                   AND s.fechacreacion > c.fechacreacion)
     WHERE c.estado = 'activo'
       AND EXISTS (SELECT 1 FROM cargues s
                   WHERE s.idbase = c.idbase AND s.idtipocargue = c.idtipocargue
                     AND s.fechacreacion > c.fechacreacion)`
  );
}

async function crearCartera(client, ctx) {
  const { U, nombres } = ctx;

  // Bases: la del seed se renombra para el producto Castigo.
  const baseSeed = await uno(client, 'SELECT idbase FROM bases WHERE idproducto = $1 LIMIT 1', [PRODUCTO_CASTIGO]);
  for (const p of PRODUCTOS) {
    if (p.id === PRODUCTO_CASTIGO && baseSeed) {
      p.idbase = baseSeed.idbase;
      await client.query('UPDATE bases SET nombre = $2, alias = $3, maximocuotas = $4 WHERE idbase = $1',
        [p.idbase, p.base.nombre, p.base.alias, p.base.maximocuotas]);
    } else {
      p.idbase = randomUUID();
      await insertar(client, 'bases', [{ idbase: p.idbase, nombre: p.base.nombre, alias: p.base.alias, idproducto: p.id,
        maximocuotas: p.base.maximocuotas, fechacreacion: `${sumarDias(INICIO, -3)} 11:00:00-05`,
        idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo' }]);
    }
  }

  // Personas (clientes). Unos pocos con carnet de extranjeria.
  const usados = new Set();
  const telefonosUsados = new Set();
  const nuevoTelefono = () => {
    let t;
    do t = `9${digitos(8)}`; while (telefonosUsados.has(t));
    telefonosUsados.add(t);
    return t;
  };
  const clientes = Array.from({ length: PRODUCTOS.reduce((s, p) => s + p.cuentasBase, 0) }, () => {
    const ce = probable(0.03);
    let identificacion;
    do identificacion = ce ? `00${digitos(7)}` : String(entero(10000000, 79999999)); while (usados.has(identificacion));
    usados.add(identificacion);
    const mujer = probable(0.48);
    const nombre = elegir(mujer ? NOMBRES_M : NOMBRES_H);
    const ap1 = elegir(APELLIDOS);
    let ap2 = elegir(APELLIDOS);
    if (ap2 === ap1) ap2 = elegir(APELLIDOS);
    const nacimiento = `${entero(1958, 2003)}-${String(entero(1, 12)).padStart(2, '0')}-${String(entero(1, 28)).padStart(2, '0')}`;
    const [departamento, provincia, distritos] = ponderado(LUGARES.map((l) => [l, l[3]]));
    const nTel = ponderado([[1, 35], [2, 45], [3, 20]]);
    return {
      identificacion, tipodocumento: ce ? 'CE' : 'DNI', nombre, apellido: `${ap1} ${ap2}`,
      nombrecompleto: `${ap1} ${ap2} ${nombre}`, fechanacimiento: nacimiento,
      edad: Number(HOY.slice(0, 4)) - Number(nacimiento.slice(0, 4)) - (HOY.slice(5) < nacimiento.slice(5) ? 1 : 0),
      correo: probable(0.8) ? `${nombre.split(' ')[0].toLowerCase()}.${ap1.toLowerCase().replace('ñ', 'n')}${entero(1, 99)}@${elegir(DOMINIOS)}` : null,
      departamento, provincia, distrito: elegir(distritos), direccion: `${elegir(VIAS)} ${entero(100, 2999)}`,
      estadocivil: ponderado(ESTADO_CIVIL), sueldo: Math.round(decimal(1130, 9000)), empleador: elegir(EMPLEADORES),
      sbs: ponderado(SBS), telefonos: Array.from({ length: nTel }, (_, i) => ({
        idtelefono: randomUUID(), telefono: nuevoTelefono(),
        origen: i === 0 ? 'Asignacion' : ponderado([['Asignacion', 70], ['SBI', 20], ['Search', 10]]), activo: true,
      })),
      productos: new Set(),
    };
  });

  // Cuentas: cada cliente tiene una cuenta en su producto principal; el resto
  // son segundas cuentas (mismo producto u otro producto).
  const cuentas = [];
  const nuevaCuenta = (prod, persona) => {
    const d = datosDeCuenta(prod);
    persona.productos.add(prod.clave);
    const c = { prod, persona, ...d, idpersona: randomUUID(), idx: cuentas.length };
    cuentas.push(c);
    return c;
  };
  let k = 0;
  for (const p of PRODUCTOS) for (let i = 0; i < p.cuentasBase; i += 1) nuevaCuenta(p, clientes[k++]);
  for (const p of PRODUCTOS) {
    for (let i = 0; i < p.cuentasExtra; i += 1) {
      // 60% otra cuenta del mismo cliente en otro producto, 40% segunda cuenta en el mismo.
      const cruzada = probable(0.6);
      const candidatos = clientes.filter((cl) => (cruzada ? !cl.productos.has(p.clave) : cl.productos.has(p.clave)));
      nuevaCuenta(p, elegir(candidatos));
    }
  }

  // Perfil de comportamiento de cada cuenta: define cuanto se le gestiona y con que resultado.
  for (const c of cuentas) {
    c.perfil = ponderado([['ilocalizable', 22], ['esquivo', 27], ['contactable', 22], ['negociador', 29]]);
  }

  // Cargue de personas por base y cuentas sincronizadas como lo hace el API.
  const cargaTs = `${INICIO} 07:30:00-05`;
  for (const p of PRODUCTOS) {
    const propias = cuentas.filter((c) => c.prod === p);
    p.idcargue = await crearCargue(client, {
      tipo: ctx.cargueTipo.Persona, idbase: p.idbase, nombre: `Asignación ${p.base.alias}`,
      archivo: `asignacion_${p.clave}_${INICIO}.csv`, registros: propias.length, cuando: cargaTs,
    });
    await client.query('UPDATE bases SET idcarguegestionar = $2, fechamodificacion = $3 WHERE idbase = $1', [p.idbase, p.idcargue, cargaTs]);
    p.cobradoresDelProducto = p.cobradores.map((u) => U[u]);
  }

  // Asignacion: reparto parejo dentro de cada producto; un 5% queda sin asignar.
  const REASIGNACION = `${sumarDias(HOY, -35)} 08:15:00-05`;
  for (const p of PRODUCTOS) {
    const propias = mezclar(cuentas.filter((c) => c.prod === p));
    let turno = 0;
    for (const c of propias) {
      c.asignaciones = [];
      if (c.perfil !== 'negociador' && probable(0.055)) continue; // sin asignar: sin gestiones
      const actual = p.cobradores[turno++ % p.cobradores.length];
      c.cobrador = actual;
      // Cartera de un cobrador que dejo la empresa (Castigo) o rotacion (otros productos).
      const rotada = p.clave === 'castigo' ? probable(0.12) : probable(0.06);
      if (rotada) {
        const anterior = p.clave === 'castigo' ? 'cobrador11' : elegir(p.cobradores.filter((x) => x !== actual));
        c.asignaciones.push({ usuario: anterior, desde: cargaTs, hasta: REASIGNACION,
          motivo: 'Asignación inicial de cartera' });
        c.asignaciones.push({ usuario: actual, desde: REASIGNACION, hasta: null,
          motivo: p.clave === 'castigo' ? 'Redistribución: cese del gestor anterior' : 'Rotación mensual de cartera' });
      } else {
        c.asignaciones.push({ usuario: actual, desde: cargaTs, hasta: null, motivo: 'Asignación inicial de cartera' });
      }
    }
  }

  // Retiros: clientes fallecidos (cuenta inactiva) y telefonos equivocados.
  const retirables = mezclar(cuentas.filter((c) => c.asignaciones.length && ['ilocalizable', 'esquivo'].includes(c.perfil)));
  for (const c of retirables.slice(0, 10)) {
    c.retiro = sumarDias(HOY, -entero(4, 25));
    if (diaSemana(c.retiro) === 0) c.retiro = sumarDias(c.retiro, -1);
    c.asignaciones[c.asignaciones.length - 1].hasta = `${c.retiro} 10:00:00-05`;
  }

  const personas = cuentas.map((c) => {
    const per = c.persona;
    const p = c.prod;
    return {
      idpersona: c.idpersona, idcargue: p.idcargue, tipodocumento: per.tipodocumento, identificacion: per.identificacion,
      nombrecompleto: per.nombrecompleto, nombre: per.nombre, apellido: per.apellido, fechanacimiento: per.fechanacimiento,
      edad: per.edad, correo: per.correo, departamento: per.departamento, provincia: per.provincia, distrito: per.distrito,
      direccion: per.direccion, estadocivil: per.estadocivil, profesion: digitos(8), sueldo: per.sueldo,
      cuenta: c.cuenta, numerotarjeta: c.tarjeta, producto: c.producto, subproducto: c.subproducto, moneda: c.moneda,
      deudatotal: c.deuda, interes: c.interes, cancelaciondeuda: c.cancelacion,
      personadatonumerico1: c.diasmora, personadatonumerico7: r2(c.deuda * (p.clave === 'castigo' ? 1 : decimal(0.2, 0.6))),
      personadatofecha1: cargaTs,
      personadatotexto1: nombres[p.supervisor], personadatotexto3: p.clave === 'tarjetas'
        ? 'Pago del mínimo / Fraccionamiento hasta 6 cuotas'
        : `Cancelación con ${c.dscto}% de descuento / Convenio hasta ${p.base.maximocuotas} cuotas`,
      personadatotexto5: p.clave === 'tarjetas' ? '1,2,3,6' : '1,3,6,12', personadatotexto8: elegir(['PAGADOR TARDIO', 'SOBREENDEUDADO', 'SIN INGRESOS FIJOS', 'PRIMER INCUMPLIMIENTO']),
      personadatotexto10: c.cobrador ?? null, personadatotexto12: c.producto, personadatotexto14: c.subtipo,
      personadatotexto20: per.departamento, personadatotexto24: rangoMora(c.diasmora), personadatotexto27: per.empleador,
      personadatotexto29: per.sbs, personadatotexto30: String(c.dscto), fechacreacion: cargaTs, idusuario: ADMIN, estado: 'activo',
    };
  });
  await insertar(client, 'personas', personas);
  for (const p of PRODUCTOS) await client.query('SELECT sp_sincronizar_cuentas($1)', [p.idcargue]);

  // Datos de la cuenta que no vienen del cargue estandar: mora, castigo y fecha de alta.
  await client.query(
    `UPDATE cuenta_gestion cg SET diasmora = x.diasmora, fechacastigo = x.fechacastigo, fechacreacion = $2
     FROM json_to_recordset($1::json) AS x(idpersona uuid, diasmora int, fechacastigo date)
     WHERE cg.idpersona = x.idpersona`,
    [JSON.stringify(cuentas.map((c) => ({ idpersona: c.idpersona, diasmora: c.diasmora, fechacastigo: c.fechacastigo }))), cargaTs]
  );
  const ids = new Map((await client.query('SELECT idcuenta, idpersona FROM cuenta_gestion')).rows.map((r) => [r.idpersona, r.idcuenta]));
  for (const c of cuentas) c.idcuenta = ids.get(c.idpersona);
  if (cuentas.some((c) => !c.idcuenta)) throw new Error('Hay personas que no generaron cuenta');

  // Telefonos: uno por numero; relacion con la persona por identificacion.
  const telefonos = [];
  const relaciones = [];
  for (const per of clientes) {
    const prod = PRODUCTOS.find((p) => per.productos.has(p.clave));
    for (const t of per.telefonos) {
      const cuando = t.origen === 'Asignacion' ? cargaTs : `${sumarDias(INICIO, entero(10, 60))} 07:45:00-05`;
      telefonos.push({ idtelefono: t.idtelefono, idcargue: prod.idcargue, idorigen: ctx.origen[t.origen], telefono: t.telefono,
        fechacreacion: cuando, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo' });
      relaciones.push({ identificacion: per.identificacion, idtelefono: t.idtelefono, idorigen: ctx.origen[t.origen],
        fechacreacion: cuando, idusuario: ADMIN, estado: 'activo' });
    }
  }
  // Algunos numeros equivocados quedan retirados (relacion inactiva).
  const equivocados = mezclar(clientes.filter((cl) => cl.telefonos.length > 1)).slice(0, 8);
  const retiros = [];
  for (const cl of equivocados) {
    const t = cl.telefonos[cl.telefonos.length - 1];
    t.activo = false;
    t.equivocado = true;
    relaciones.find((r) => r.idtelefono === t.idtelefono).estado = 'inactivo';
    const prod = PRODUCTOS.find((p) => cl.productos.has(p.clave));
    retiros.push({ idretirotipo: ctx.retiroTipo['Teléfono equivocado'], idcargue: prod.idcargue, valor: t.telefono,
      motivo: 'El número pertenece a otra persona', fechacreacion: `${sumarDias(HOY, -entero(3, 30))} 16:00:00-05`,
      idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo' });
  }
  await insertar(client, 'telefonos', telefonos);
  await insertar(client, 'personas_telefono', relaciones);

  // Cuentas de clientes fallecidos: retiro registrado y cuenta inactiva.
  for (const c of cuentas.filter((x) => x.retiro)) {
    retiros.push({ idretirotipo: ctx.retiroTipo.Fallecido, idcargue: c.prod.idcargue, valor: c.cuenta,
      motivo: 'Familiar informa el fallecimiento del titular; se solicita partida de defunción',
      fechacreacion: `${c.retiro} 10:00:00-05`, idusuario: ADMIN, idusuariomod: ADMIN, estado: 'activo' });
  }
  await insertar(client, 'retiro', retiros);

  await insertar(client, 'asignacion', cuentas.flatMap((c) => c.asignaciones.map((a) => ({
    idcuenta: c.idcuenta, idusuario: U[a.usuario], fechaasignacion: a.desde, fechafin: a.hasta, vigente: a.hasta === null,
    motivo: a.motivo, idusuarioasigna: U[c.prod.supervisor], estado: 'activo',
  }))));

  // Foto de la cuenta para el detalle de cada gestion (antes de pagos y acuerdos).
  for (const c of cuentas) c.foto = await fotoCuenta(client, c.idcuenta);

  ctx.cuentas = cuentas;
  ctx.clientes = clientes;
  ctx.cargaTs = cargaTs;
  console.log(`  Cartera: ${clientes.length} clientes, ${cuentas.length} cuentas, ${telefonos.length} teléfonos`);
}

// -----------------------------------------------------
// 5. OPERACION: gestiones, agendas, acuerdos, pagos, campanas y cola
// -----------------------------------------------------
const agenteEn = (c, ts) => c.asignaciones.find((a) => a.desde <= ts && (a.hasta === null || ts < a.hasta))?.usuario;
const telefonosActivos = (c) => c.persona.telefonos.filter((t) => t.activo);
const simbolo = (moneda) => (moneda === 'USD' ? 'US$' : 'S/');
const plata = (moneda, n) => `${simbolo(moneda)} ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function textoObservacion(clave, ctx, extra = {}) {
  return elegir(OBSERVACIONES[clave] ?? ['Gestión realizada.'])
    .replace('{razon}', (extra.razon ?? '').toLowerCase())
    .replace('{vinculo}', extra.vinculo ?? 'un familiar');
}

async function simularOperacion(client, ctx) {
  const { U, T, cuentas } = ctx;
  const gestiones = [];
  const agendas = [];
  const acciones = []; // gestiones de pago, cambio de estado y reprogramacion

  const filaGestion = (c, ts, tip, { usuario, observacion, telefono, idacuerdo = null, idagenda = null, razon = null, vinculo = null, tipoRegistro = 'gestion' }) => {
    const tel = telefono ?? elegir(telefonosActivos(c));
    const fila = {
      idgestion: randomUUID(), fechagestion: ts, idcuenta: c.idcuenta, idproducto: c.prod.id,
      identificacion: c.persona.identificacion, cuenta: c.cuenta, idtipificacion: tip.id, idtipotipificacion: tip.idtipo,
      codtipotipificacion: tip.cod, idcanalcomunicacion: tip.idcanal, peso: tip.peso,
      idtelefono: tipoRegistro === 'gestion' ? tel.idtelefono : null, telefono: tel.telefono,
      origen_contacto: tipoRegistro === 'gestion' ? tel.origen : null,
      idvinculo: vinculo?.idvinculo ?? null, idrazonnopago: razon?.idrazonnopago ?? null,
      observacion, destacado: tipoRegistro === 'gestion' && tip.destacado, idacuerdo, idagenda,
      idusuario: U[usuario], estado: 'activo',
      snapshot: tipoRegistro === 'gestion' ? { ...c.foto, capturado_en: ts } : null, tipo_registro: tipoRegistro,
    };
    (tipoRegistro === 'gestion' ? gestiones : acciones).push(fila);
    return fila;
  };

  /** Una gestion de contacto con resultado segun el perfil de la cuenta. */
  const gestionar = (c, ts, { forzar, idagenda = null, permitirAgenda = true } = {}) => {
    const usuario = agenteEn(c, ts);
    if (!usuario || telefonosActivos(c).length === 0) return null;
    let clave = forzar;
    if (!clave) {
      const canal = ponderado([['LLS', 86], ['SMS', 5], ['EML', 3], ['VIS', 3], ['LLE', ['contactable', 'negociador'].includes(c.perfil) ? 3 : 0]]);
      if (canal === 'SMS') clave = 'NC31';
      else if (canal === 'EML') clave = 'NC41';
      else if (canal === 'VIS') clave = c.perfil === 'ilocalizable' ? 'NC21' : ponderado([['CD21', 50], ['NC21', 50]]);
      else if (canal === 'LLE') clave = 'CD11';
      else {
        const grupo = ponderado({
          ilocalizable: [['NC', 92], ['CI', 8]],
          esquivo: [['NC', 55], ['CI', 30], ['CD', 15]],
          contactable: [['NC', 35], ['CI', 15], ['CD', 50]],
          negociador: [['NC', 30], ['CI', 15], ['CD', 55]],
        }[c.perfil]);
        clave = {
          NC: () => ponderado([['NC01', 55], ['NC02', 20], ['NC04', 20], ['NC03', 5]]),
          CI: () => ponderado([['CI01', 80], ['CI02', 20]]),
          CD: () => ponderado([['CD01', 35], ['CD02', c.perfil === 'negociador' ? 5 : 15], ['CD03', 10], ['CD04', 40]]),
        }[grupo]();
      }
    }
    const tip = T[clave];
    const razon = tip.razon ? elegir(ctx.razones) : null;
    const vinculo = tip.vinculo ? ponderado(ctx.vinculos.map((v) => [v, ['Madre', 'Esposo/a', 'Hijo/a', 'Hermano/a', 'Padre'].includes(v.nombre) ? 5 : 1])) : null;
    // Un numero equivocado se marca asi en la gestion.
    const tel = clave === 'NC03' && c.persona.telefonos.find((t) => t.equivocado) ? c.persona.telefonos.find((t) => t.equivocado) : undefined;
    const g = filaGestion(c, ts, tip, {
      usuario, idagenda, razon, vinculo, telefono: tel,
      observacion: textoObservacion(clave, ctx, { razon: razon?.nombre, vinculo: vinculo?.nombre }),
    });

    // "Volver a llamar" programa una agenda; si ya paso, casi siempre se cumplio.
    if (clave === 'CD04' && permitirAgenda) {
      const dia = diaHabil(sumarDias(fechaDe(ts), 1), sumarDias(fechaDe(ts), 3)) ?? sumarDias(fechaDe(ts), 1);
      const minutos = entero(18, 37) * 30;
      const cuando = `${dia} ${hhmm(minutos)}:00-05`;
      const ag = {
        idagenda: randomUUID(), idcuenta: c.idcuenta, identificacion: c.persona.identificacion,
        nombrecompleto: c.persona.nombrecompleto, idusuario: U[usuario], fechaagenda: dia, horaagenda: `${hhmm(minutos)}:00`,
        motivo: probable(0.7) ? 'seguimiento' : 'negociacion', observacion: 'Cliente pidió que se le vuelva a llamar.',
        estadoagenda: 'pendiente', idgestionorigen: g.idgestion, fechacreacion: ts, fechamodificacion: null, estado: 'activo',
      };
      agendas.push(ag);
      const pasada = dia < HOY || (dia === HOY && minutos < MIN_AHORA - 20);
      const limite = c.retiro ? sumarDias(c.retiro, -1) : ULTIMO_DIA;
      if (c.retiro && dia > limite) {
        ag.estadoagenda = 'cancelado';
        ag.fechamodificacion = `${c.retiro} 10:05:00-05`;
        ag.observacion = 'Cancelada: se retiró la cuenta (titular fallecido).';
      } else if (pasada) {
        if (dia <= limite && probable(0.85) && agenteEn(c, cuando)) {
          const seguimiento = `${dia} ${hhmm(minutos + entero(0, 15))}:${String(entero(0, 59)).padStart(2, '0')}-05`;
          ag.estadoagenda = 'completado';
          ag.fechamodificacion = seguimiento;
          gestionar(c, seguimiento, { idagenda: ag.idagenda, permitirAgenda: false,
            forzar: ponderado([['CD01', 30], ['CD03', 10], ['NC01', 30], ['CD04', 15], ['NC04', 15]]) });
        } else {
          ag.estadoagenda = 'cancelado';
          ag.fechamodificacion = `${dia} 08:40:00-05`;
          ag.observacion = 'Cancelada: el cliente no estaba disponible y se reprogramó por otra vía.';
        }
      }
    }
    return g;
  };

  // --- Plan de acuerdos -------------------------------------------------
  const planes = [];
  const elegibles = mezclar(cuentas.filter((c) => c.perfil === 'negociador' && c.asignaciones.length && !c.retiro));
  const escenarios = [
    ['vigente_al_dia', 88], ['cumplido', 35], ['incumplido', 30], ['vigente_atrasado', 22], ['pendiente', 25],
    ['no_aprobado', 14], ['vigente_parcial', 10], ['reprogramado', 9], ['excepcion', 8], ['cancelado', 7], ['eliminado', 5],
  ].flatMap(([nombre, n]) => Array(n).fill(nombre));
  let renegociaciones = 0;
  for (const [i, c] of elegibles.entries()) {
    if (i >= escenarios.length) break;
    const plan = planearAcuerdo(c, escenarios[i], ctx);
    if (!plan) continue;
    planes.push(plan);
    // Algunos incumplidos vuelven a negociar despues.
    if (plan.escenario === 'incumplido' && renegociaciones < 10) {
      const desde = sumarDias(fechaDe(plan.cierre.ts), 2);
      if (diasEntre(desde, ULTIMO_DIA) >= 1) {
        const segundo = planearAcuerdo(c, diasEntre(desde, ULTIMO_DIA) >= 8 ? 'vigente_al_dia' : 'pendiente', ctx, { lo: desde });
        if (segundo) {
          planes.push(segundo);
          renegociaciones += 1;
        }
      }
    }
  }

  // --- Gestiones de contacto --------------------------------------------
  const inicioGestion = sumarDias(INICIO, 1);
  for (const c of cuentas) {
    if (!c.asignaciones.length) continue;
    const fin = c.retiro ? sumarDias(c.retiro, -1) : ULTIMO_DIA;
    const n = { ilocalizable: entero(7, 14), esquivo: entero(5, 11), contactable: entero(4, 10), negociador: entero(3, 8) }[c.perfil];
    for (let i = 0; i < n; i += 1) {
      const dia = diaHabil(inicioGestion, fin);
      const ts = dia && momento(dia);
      if (ts) gestionar(c, ts);
    }
  }
  // Cada acuerdo viene precedido de una conversacion con el titular.
  for (const plan of planes) {
    const dia = diaHabil(sumarDias(fechaDe(plan.creacion), -7), sumarDias(fechaDe(plan.creacion), -1));
    const ts = dia && momento(dia);
    if (ts) gestionar(plan.cuenta, ts, { forzar: 'CD04', permitirAgenda: false });
  }

  // --- Pagos del banco (cargues semanales por producto) ------------------
  // Cada lunes llega el archivo del banco con los pagos de la semana anterior.
  const lunesDe = (fecha) => sumarDias(fecha, -((diaSemana(fecha) + 6) % 7));
  const llegaArchivo = (fechapago) => {
    const llegada = sumarDias(lunesDe(fechapago), 7);
    return llegada < HOY || (llegada === HOY && MIN_AHORA > 460) ? llegada : null;
  };
  const pagosBanco = [];
  const pagoBanco = (c, fechapago, monto, operacion) => {
    if (!llegaArchivo(fechapago)) return null;
    const fila = { idpago: randomUUID(), c, fechapago, monto, operacion };
    pagosBanco.push(fila);
    return fila.idpago;
  };
  for (const plan of planes) {
    for (const pago of plan.pagos) pago.idpago = pagoBanco(plan.cuenta, pago.fechapago, pago.monto, pago.codigo);
  }
  // Abonos sueltos de clientes sin acuerdo.
  const conPlan = new Set(planes.map((p) => p.cuenta));
  const abonantes = mezclar(cuentas.filter((c) => !conPlan.has(c) && !c.retiro && ['contactable', 'esquivo', 'negociador'].includes(c.perfil))).slice(0, 90);
  for (const c of abonantes) {
    for (let i = 0; i < ponderado([[1, 70], [2, 25], [3, 5]]); i += 1) {
      const dia = diaHabil(inicioGestion, ULTIMO_DIA);
      if (dia) pagoBanco(c, dia, r2(Math.min(c.deuda * 0.2, logUniforme(50, 1500))), `${digitos(8)}`);
    }
  }

  const semanas = new Map();
  for (const p of pagosBanco) {
    const clave = `${p.c.prod.clave}|${llegaArchivo(p.fechapago)}`;
    if (!semanas.has(clave)) semanas.set(clave, { prod: p.c.prod, llegada: llegaArchivo(p.fechapago), pagos: [] });
    semanas.get(clave).pagos.push(p);
  }
  const cargasPago = [...semanas.values()].sort((a, b) => (a.llegada < b.llegada ? -1 : 1));
  const filasPago = [];
  for (const s of cargasPago) {
    const cuando = `${s.llegada} 07:${entero(20, 45)}:00-05`;
    s.idcargue = await crearCargue(client, {
      tipo: ctx.cargueTipo.Pago, idbase: s.prod.idbase, nombre: `Pagos semana ${dma(sumarDias(s.llegada, -7))}`,
      archivo: `pagos_${s.prod.clave}_${sumarDias(s.llegada, -7)}.csv`, registros: s.pagos.length, cuando,
    });
    for (const p of s.pagos) {
      filasPago.push({
        idpago: p.idpago, idcargue: s.idcargue, identificacion: p.c.persona.identificacion, cuenta: p.c.cuenta,
        producto: p.c.producto, subproducto: p.c.subproducto, fechapago: p.fechapago, moneda: p.c.moneda, montopago: p.monto,
        pagodatotexto1: ponderado([['AGENCIA', 30], ['BANCA MOVIL', 40], ['AGENTE', 20], ['TRANSFERENCIA', 10]]),
        pagodatotexto2: p.operacion, fechacreacion: cuando, idusuario: ADMIN, estado: 'activo',
      });
    }
  }
  await insertar(client, 'pagos', filasPago);
  for (const s of cargasPago) await client.query('SELECT sp_sincronizar_pagos($1)', [s.idcargue]);
  await desactivarCarguesAnteriores(client);

  // --- Gestiones de contacto y de creacion de acuerdos (disparan los rollups) ---
  for (const plan of planes) {
    plan.gestion = filaGestion(plan.cuenta, plan.creacion, plan.tip, {
      usuario: plan.cobrador, observacion: plan.comentario, telefono: plan.telefono, idacuerdo: plan.idacuerdo,
    });
  }
  // Llamadas de confirmacion de pago.
  for (const plan of planes) {
    for (const pago of plan.pagos) {
      if (!probable(0.25) || fechaDe(pago.registro) !== pago.fechapago) continue;
      const ts = momento(pago.fechapago, 510, minutosDe(pago.registro) - 2);
      if (ts && agenteEn(plan.cuenta, ts)) {
        filaGestion(plan.cuenta, ts, T.PG01, { usuario: agenteEn(plan.cuenta, ts), observacion: textoObservacion('PG01', ctx), telefono: plan.telefono });
      }
    }
  }
  gestiones.sort((a, b) => (a.fechagestion < b.fechagestion ? -1 : 1));
  await insertar(client, 'gestion', gestiones);

  // --- Acuerdos, uno por uno y en orden: los triggers llevan el vigente,
  //     el historial de estados, el estado de las cuotas y los indicadores.
  planes.sort((a, b) => (a.creacion < b.creacion ? -1 : 1));
  for (const plan of planes) await registrarAcuerdo(client, plan, ctx, acciones);
  await insertar(client, 'gestion', acciones);

  // --- Agendas -------------------------------------------------------------
  // Recordatorios de las proximas cuotas y negociaciones pendientes.
  const vigentes = planes.filter((p) => !p.cierre);
  for (const plan of vigentes) {
    const proxima = plan.cuotasActivas().find((q) => !q.pagada && q.fecha >= HOY && q.fecha <= sumarDias(HOY, 7));
    if (!proxima || !plan.cuenta.cobrador) continue;
    const dia = max(HOY, sumarDias(proxima.fecha, -1));
    agendas.push({
      idagenda: randomUUID(), idcuenta: plan.cuenta.idcuenta, identificacion: plan.cuenta.persona.identificacion,
      nombrecompleto: plan.cuenta.persona.nombrecompleto, idusuario: U[plan.cuenta.cobrador], fechaagenda: dia,
      horaagenda: `${hhmm(entero(19, 35) * 30)}:00`, motivo: 'recordatorio_pago',
      observacion: `Recordar la cuota ${proxima.nro} de ${plata(plan.cuenta.moneda, proxima.monto)} que vence el ${dma(proxima.fecha)}.`,
      estadoagenda: 'pendiente', idgestionorigen: plan.gestion.idgestion, fechacreacion: plan.creacion,
      fechamodificacion: null, estado: 'activo',
    });
  }
  // La agenda de hoy del cobrador1 siempre tiene trabajo.
  const conAgenda = new Set(agendas.filter((a) => a.estadoagenda === 'pendiente').map((a) => a.idcuenta));
  const delCobrador1 = mezclar(cuentas.filter((c) => c.cobrador === 'cobrador1' && !c.retiro && !conAgenda.has(c.idcuenta) && c.perfil !== 'ilocalizable'));
  [[HOY, 600], [HOY, 690], [HOY, 900], [HOY, 1050], [sumarDias(HOY, 1), 570], [sumarDias(HOY, 1), 660], [sumarDias(HOY, 2), 960]]
    .forEach(([dia, minutos], i) => {
      const c = delCobrador1[i];
      if (!c) return;
      const origen = gestiones.filter((g) => g.idcuenta === c.idcuenta).at(-1);
      agendas.push({
        idagenda: randomUUID(), idcuenta: c.idcuenta, identificacion: c.persona.identificacion,
        nombrecompleto: c.persona.nombrecompleto, idusuario: COBRADOR1, fechaagenda: dia, horaagenda: `${hhmm(minutos)}:00`,
        motivo: i % 2 ? 'negociacion' : 'seguimiento', observacion: i % 2 ? 'Presentar la campaña de descuento vigente.' : 'Confirmar si recibió el estado de cuenta.',
        estadoagenda: 'pendiente', idgestionorigen: origen?.idgestion ?? null,
        fechacreacion: origen?.fechagestion ?? ctx.cargaTs, fechamodificacion: null, estado: 'activo',
      });
    });
  await insertar(client, 'agenda', agendas);

  // --- Campanas de descuento --------------------------------------------
  const filasCampana = [];
  for (const [clave, nombre, desdeP, hastaP, cuota] of [['castigo', 'Campaña Fin de Año 2026', 40, 70, 0.4], ['sol', 'Campaña Refinancia Sol', 20, 35, 0.3]]) {
    const prod = PRODUCTOS.find((p) => p.clave === clave);
    const elegidas = mezclar(cuentas.filter((c) => c.prod === prod && !c.retiro)).slice(0, Math.round(cuentas.filter((c) => c.prod === prod).length * cuota));
    const cuando = `${sumarDias(HOY, -10)} 07:50:00-05`;
    const idcargue = await crearCargue(client, { tipo: ctx.cargueTipo.Campana, idbase: prod.idbase, nombre, archivo: `campana_${clave}_${sumarDias(HOY, -10)}.csv`, registros: elegidas.length, cuando });
    for (const c of elegidas) {
      const porcentaje = entero(desdeP, hastaP);
      filasCampana.push({
        idcampana: randomUUID(), idcargue, identificacion: c.persona.identificacion, cuenta: c.cuenta, porcentaje,
        montocampana: r2(c.deuda * (1 - porcentaje / 100)), detalle: `${nombre}: ${porcentaje}% de descuento pagando al contado`,
        campanadatotexto1: 'CONTADO', campanadatofecha1: `${sumarDias(HOY, -10)} 00:00:00-05`, campanadatofecha2: `${HOY.slice(0, 4)}-12-31 23:59:00-05`,
        fechacreacion: cuando, idusuario: ADMIN, estado: 'activo',
      });
    }
  }
  await insertar(client, 'campanas', filasCampana);

  // --- Cuentas inactivas (fallecidos) -----------------------------------
  await client.query(
    `UPDATE cuenta_gestion SET estado = 'inactivo' WHERE idcuenta = ANY($1::uuid[])`,
    [cuentas.filter((c) => c.retiro).map((c) => c.idcuenta)]
  );

  // --- Cola del dia: cargada esta manana con las cuentas asignadas ------
  const colaTs = `${HOY} 07:00:00-05`;
  await client.query(
    `INSERT INTO cola_gestion (idcuenta, idproducto, prioridad, disponible_desde, estadocola, fechacreacion, fechamodificacion)
     SELECT cg.idcuenta, cg.idproducto,
            CASE WHEN EXISTS (SELECT 1 FROM acuerdo_cuota q JOIN acuerdo a ON a.idacuerdo = q.idacuerdo
                              WHERE a.idacuerdo = cg.idacuerdo_vigente AND q.estado = 'activo'
                                AND q.estadocuota IN ('Pendiente','Parcial','Vencida') AND q.fechacompromiso < CURRENT_DATE) THEN 10
                 WHEN cg.total_gestiones = 0 THEN 30
                 WHEN cg.peso_mejor >= 50 THEN 50
                 WHEN cg.peso_mejor < 20 THEN 200
                 ELSE 100 END,
            $1::timestamptz,
            CASE WHEN cg.fecha_ultima_gestion >= CURRENT_DATE THEN 'gestionado' ELSE 'pendiente' END,
            $1::timestamptz,
            CASE WHEN cg.fecha_ultima_gestion >= CURRENT_DATE THEN cg.fecha_ultima_gestion END
     FROM cuenta_gestion cg
     WHERE cg.estado = 'activo'
       AND EXISTS (SELECT 1 FROM asignacion a WHERE a.idcuenta = cg.idcuenta AND a.vigente)`,
    [colaTs]
  );

  ctx.planes = planes;
  console.log(`  Operación: ${gestiones.length} gestiones, ${planes.length} acuerdos, ${acciones.length} acciones sobre acuerdos, ` +
    `${agendas.length} agendas, ${filasPago.length} pagos del banco en ${cargasPago.length} cargues`);
}

/**
 * Plan en memoria de un acuerdo: fechas, cuotas, transiciones y pagos.
 * Respeta las reglas del API: la primera cuota no es pasada al crear, las
 * cuotas se pagan en orden y sin exceder el saldo, solo un acuerdo aprobado
 * recibe pagos, Cumplido/Cancelado solo con todo pagado.
 */
function planearAcuerdo(c, escenario, ctx, { lo } = {}) {
  const { T } = ctx;
  const p = c.prod;
  let clave = ponderado(p.tipos);
  if (escenario === 'cancelado') clave = 'PP01';
  const tip = T[clave];

  let n = { PP: entero(1, 2), PA: entero(2, 6), CV: entero(3, 12) }[tip.cod];
  if (escenario === 'cancelado') n = 1;
  if (escenario === 'cumplido') n = Math.min(n, tip.cod === 'CV' ? 3 : 2);
  n = Math.min(n, tip.maxcuotas, p.base.maximocuotas);

  // Ventana de creacion segun el escenario.
  const desde = lo ?? sumarDias(INICIO, 3);
  const offset = entero(2, 9);
  const ventanas = {
    pendiente: [max(desde, sumarDias(HOY, -5)), ULTIMO_DIA],
    no_aprobado: [desde, sumarDias(HOY, -3)],
    eliminado: [desde, sumarDias(HOY, -3)],
    vigente_al_dia: [desde, sumarDias(HOY, -7)],
    excepcion: [desde, sumarDias(HOY, -7)],
    vigente_atrasado: [desde, sumarDias(HOY, -15)],
    vigente_parcial: [desde, sumarDias(HOY, -15)],
    reprogramado: [desde, sumarDias(HOY, -20)],
    incumplido: [desde, sumarDias(HOY, -32)],
    cumplido: [desde, sumarDias(HOY, -6 - offset - (n - 1) * 30)],
    cancelado: [desde, sumarDias(HOY, -12)],
  };
  const [vDesde, vHasta] = ventanas[escenario];
  const dia = diaHabil(vDesde, vHasta);
  const creacion = dia && momento(dia);
  if (!creacion) return null;
  const cobrador = agenteEn(c, creacion);
  if (!cobrador) return null;

  // Monto negociado y cuotas.
  let monto;
  if (escenario === 'cancelado') monto = Math.round(c.cancelacion);
  else if (tip.cod === 'PP') monto = n === 1 && probable(0.4) ? Math.max(50, Math.round(c.deuda * decimal(0.08, 0.2))) : Math.round(c.cancelacion);
  else if (tip.cod === 'PA') monto = Math.round(Math.min(c.deuda, c.cancelacion * decimal(1, 1.1)));
  else monto = Math.round(Math.min(c.deuda, Math.max((c.deuda * tip.montomin) / 100 * 1.02, c.cancelacion * decimal(1.05, 1.3))));
  monto = Math.max(monto, n * 20);

  let partes;
  if (tip.cod === 'CV' && n >= 3) {
    const inicial = r2(monto * 0.2);
    const base = Math.floor(((monto - inicial) / (n - 1)) * 100) / 100;
    partes = [inicial, ...Array(n - 2).fill(base)];
  } else {
    partes = Array(n - 1).fill(Math.floor((monto / n) * 100) / 100);
  }
  partes.push(r2(monto - sumar(partes)));
  const primera = sumarDias(fechaDe(creacion), offset);
  const cuotas = partes.map((m, i) => ({
    idcuota: randomUUID(), orden: i + 1, suborden: 0, numeroreprogramacion: 0, idcuotaorigen: null,
    nro: tip.cod === 'CV' && n > 1 ? (i === 0 ? 'CI' : i === n - 1 ? 'CB' : String(i)) : String(i + 1),
    monto: m, fecha: sumarDias(primera, i * 30), pagado: 0, pagada: false, reprogramada: false, creada: creacion,
  }));

  const telefono = telefonosActivos(c)[0];
  const m = (x) => plata(c.moneda, x);
  const comentario = tip.cod === 'PP'
    ? `Cliente se compromete a pagar ${m(monto)}${n > 1 ? ` en ${n} partes` : ''} desde el ${dma(primera)}.`
    : tip.cod === 'CV'
      ? `Convenio de ${n} cuotas por ${m(monto)}; cuota inicial de ${m(partes[0])} el ${dma(primera)}.`
      : `Preacuerdo de ${n} cuotas por ${m(monto)}, primera el ${dma(primera)}. Pendiente de aprobación.`;

  const plan = {
    idacuerdo: randomUUID(), cuenta: c, escenario, tip, n, monto, cuotas, creacion, cobrador, telefono, comentario,
    transiciones: [], pagos: [], reprogramacion: null, cierre: null,
    cuotasActivas() {
      return this.cuotas.filter((q) => !q.reprogramada).sort((a, b) => a.orden - b.orden || a.suborden - b.suborden);
    },
  };
  const supervisor = p.supervisor;
  const transicion = (estado, ts, usuario, comentarioT) => {
    plan.transiciones.push({ estado, ts, usuario, comentario: comentarioT });
    return ts;
  };

  // Revision del supervisor (o del administrador por excepcion).
  if (escenario === 'pendiente') return plan;
  const revision = momentoDesde(creacion, sumarDias(fechaDe(creacion), entero(0, 2)));
  if (!revision) return null;
  if (escenario === 'no_aprobado') {
    transicion('No Aprobado', revision, supervisor, elegir(['No aprobado: el monto ofrecido está por debajo de la política del producto.',
      'No aprobado: se requiere una cuota inicial mayor.', 'No aprobado: el cliente tiene un acuerdo incumplido reciente.']));
    plan.cierre = plan.transiciones.at(-1);
    return plan;
  }
  if (escenario === 'eliminado') {
    transicion('Eliminado', revision, supervisor, elegir(['Eliminado a pedido del cliente: desistió del acuerdo.', 'Eliminado: registro duplicado por el gestor.']));
    plan.cierre = plan.transiciones.at(-1);
    return plan;
  }
  let ultimo = escenario === 'excepcion'
    ? transicion('Aprobado por Excepcion', revision, 'admin', 'Aprobado por excepción: autorizado por la gerencia de cobranzas.')
    : transicion('Aprobado', revision, supervisor, elegir(['Aprobado: monto y cuotas dentro de la política.',
      'Aprobado tras validar la capacidad de pago del cliente.', 'Aprobado. Cliente con buen historial de contacto.']));

  // Reprogramacion: una cuota aun no vencida se parte en dos.
  if (escenario === 'reprogramado') {
    const objetivo = cuotas.find((q) => q.fecha >= sumarDias(HOY, -25) && q.fecha > fechaDe(ultimo));
    if (objetivo) {
      const siguiente = cuotas.find((q) => q.orden === objetivo.orden + 1);
      const dia = max(sumarDias(objetivo.fecha, -entero(1, 4)), sumarDias(fechaDe(ultimo), 1));
      const ts = dia <= min(objetivo.fecha, ULTIMO_DIA) ? momentoDesde(ultimo, dia) : null;
      if (ts && fechaDe(ts) <= objetivo.fecha) {
        const tope = siguiente ? sumarDias(siguiente.fecha, -1) : sumarDias(objetivo.fecha, 40);
        const f1 = min(sumarDias(objetivo.fecha, 10), tope);
        const f2 = min(sumarDias(objetivo.fecha, 25), tope);
        if (f1 >= fechaDe(ts) && f2 >= f1) {
          const mitad = Math.floor((objetivo.monto / 2) * 100) / 100;
          objetivo.reprogramada = true;
          const nuevas = [[mitad, f1, 100], [r2(objetivo.monto - mitad), f2, 200]].map(([monto2, fecha, sub]) => ({
            idcuota: randomUUID(), orden: objetivo.orden, suborden: sub, numeroreprogramacion: 1, idcuotaorigen: objetivo.idcuota,
            nro: objetivo.nro, monto: monto2, fecha, pagado: 0, pagada: false, reprogramada: false, creada: ts,
          }));
          cuotas.push(...nuevas);
          plan.reprogramacion = { ts, cuota: objetivo, nuevas, usuario: plan.cobrador };
          ultimo = ts;
        }
      }
    }
  }

  // Pagos en orden hasta donde el escenario lo indique.
  const pagar = (q, montoPago, fechapago) => {
    const fp = max(min(fechapago, ULTIMO_DIA), fechaDe(plan.creacion));
    const registro = momentoDesde(ultimo, max(fp, fechaDe(ultimo)));
    if (!registro) return false;
    plan.pagos.push({
      cuota: q, monto: montoPago, fechapago: min(fp, fechaDe(registro)), registro, usuario: agenteEn(c, registro) ?? plan.cobrador,
      codigo: `OP${digitos(8)}`, comentario: elegir(['Pago confirmado con voucher del cliente.', 'Cliente envió la constancia por WhatsApp.', 'Pago verificado en la banca del cliente.']),
    });
    q.pagado = r2(q.pagado + montoPago);
    q.pagada = q.pagado >= q.monto;
    ultimo = registro;
    return true;
  };
  const vencidas = () => plan.cuotasActivas().filter((q) => q.fecha < HOY);

  if (['vigente_al_dia', 'excepcion', 'reprogramado', 'cumplido', 'cancelado'].includes(escenario)) {
    for (const q of plan.cuotasActivas()) {
      const debePagar = escenario === 'cumplido' || escenario === 'cancelado' || q.fecha < HOY
        || (q.fecha <= sumarDias(HOY, 4) && probable(0.2));
      if (!debePagar) break;
      if (!pagar(q, q.monto, sumarDias(q.fecha, entero(-4, 1)))) break;
    }
  } else if (['vigente_atrasado', 'vigente_parcial', 'incumplido'].includes(escenario)) {
    const lista = vencidas();
    if (lista.length === 0) return null;
    // La cuota que queda sin pagar (o con pago parcial).
    let corte = lista.length - 1;
    if (escenario === 'incumplido') {
      const candidatas = lista.map((q, i) => [q, i]).filter(([q]) => q.fecha <= sumarDias(HOY, -20)).map(([, i]) => i);
      if (candidatas.length === 0) return null;
      corte = elegir(candidatas);
    }
    for (const q of lista.slice(0, corte)) if (!pagar(q, q.monto, sumarDias(q.fecha, entero(-4, 1)))) return null;
    if (escenario === 'vigente_parcial') pagar(lista[corte], r2(lista[corte].monto * decimal(0.4, 0.7)), sumarDias(lista[corte].fecha, entero(-2, 3)));
    if (escenario === 'incumplido') {
      const cuando = momentoDesde(ultimo, sumarDias(lista[corte].fecha, entero(15, 20)));
      if (!cuando) return null;
      ultimo = transicion('Incumplido', cuando, supervisor, `Incumplido: la cuota ${lista[corte].nro} venció el ${dma(lista[corte].fecha)} y no se registró pago.`);
      plan.cierre = plan.transiciones.at(-1);
    }
  }

  if (escenario === 'cumplido' || escenario === 'cancelado') {
    if (!plan.cuotasActivas().every((q) => q.pagada)) return null;
    const cuando = momentoDesde(ultimo, sumarDias(fechaDe(ultimo), entero(0, 3)));
    if (!cuando) return null;
    transicion(escenario === 'cumplido' ? 'Cumplido' : 'Cancelado', cuando, supervisor,
      escenario === 'cumplido' ? 'El cliente pagó todas las cuotas del acuerdo.' : 'Deuda cancelada con el descuento de campaña.');
    plan.cierre = plan.transiciones.at(-1);
  }
  return plan;
}

const VIGENTES = ['Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno'];

/** Escribe el acuerdo en la base siguiendo los mismos pasos que el API. */
async function registrarAcuerdo(client, plan, ctx, acciones) {
  const { U } = ctx;
  const c = plan.cuenta;
  const tip = plan.tip;
  const accion = (ts, usuario, tipoRegistro, observacion) => acciones.push({
    idgestion: randomUUID(), fechagestion: ts, idcuenta: c.idcuenta, idproducto: c.prod.id,
    identificacion: c.persona.identificacion, cuenta: c.cuenta, idtipificacion: tip.id, idtipotipificacion: tip.idtipo,
    codtipotipificacion: tip.cod, idcanalcomunicacion: tip.idcanal, peso: tip.peso, idtelefono: null,
    telefono: plan.telefono.telefono, origen_contacto: null, idvinculo: null, idrazonnopago: null, observacion,
    destacado: false, idacuerdo: plan.idacuerdo, idagenda: null, idusuario: U[usuario], estado: 'activo',
    snapshot: null, tipo_registro: tipoRegistro,
  });
  const fijarHistorial = (estadoNuevo, ts) => client.query(
    'UPDATE acuerdo_estado_historial SET fechacreacion = $3 WHERE idacuerdo = $1 AND estadonuevo = $2',
    [plan.idacuerdo, estadoNuevo, ts]
  );

  await insertar(client, 'acuerdo', [{
    idacuerdo: plan.idacuerdo, idcuenta: c.idcuenta, tipo: 'pre-acuerdo', idproducto: c.prod.id,
    identificacion: c.persona.identificacion, cuenta: c.cuenta, nombrecompleto: c.persona.nombrecompleto,
    telefono: plan.telefono.telefono, moneda: c.moneda, deudatotal: c.deuda, idtipificacion: tip.id,
    idgestion: plan.gestion.idgestion, fechagestion: plan.creacion, montonegociado: plan.monto,
    cantidadcuotas: plan.n, fechacompromiso: plan.cuotas[0].fecha, estadoacuerdo: 'Creado', comentario: plan.comentario,
    idusuario: U[plan.cobrador], fechacreacion: plan.creacion, estado: 'activo',
  }]);
  await fijarHistorial('Creado', plan.creacion);
  const filaCuota = (q) => ({
    idcuota: q.idcuota, idacuerdo: plan.idacuerdo, nrocuota: q.nro, orden: q.orden, suborden: q.suborden,
    montocuota: q.monto, fechacompromiso: q.fecha, numeroreprogramacion: q.numeroreprogramacion,
    idcuotaorigen: q.idcuotaorigen, fechacreacion: q.creada, estado: 'activo',
  });
  await insertar(client, 'acuerdo_cuota', plan.cuotas.filter((q) => q.numeroreprogramacion === 0).map(filaCuota));

  // Eventos en orden cronologico: transiciones, reprogramacion y pagos.
  const eventos = [
    ...plan.transiciones.map((t) => ({ ts: t.ts, tipo: 'estado', t })),
    ...(plan.reprogramacion ? [{ ts: plan.reprogramacion.ts, tipo: 'reprogramacion' }] : []),
    ...plan.pagos.map((pg) => ({ ts: pg.registro, tipo: 'pago', pg })),
  ].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.tipo === 'estado' ? -1 : 1));

  let estado = 'Creado';
  let tipo = 'pre-acuerdo';
  const nroPago = new Map();
  for (const e of eventos) {
    if (e.tipo === 'estado') {
      const { estado: nuevo, ts, usuario, comentario } = e.t;
      const convierte = tipo === 'pre-acuerdo' && ['Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno'].includes(nuevo);
      const cierra = !VIGENTES.includes(nuevo);
      await client.query(
        `UPDATE acuerdo SET estadoacuerdo = $1, tipo = CASE WHEN $2 THEN 'acuerdo' ELSE tipo END,
                estado_vigente_previo = CASE WHEN $3 THEN estadoacuerdo ELSE estado_vigente_previo END,
                comentario = $4, fechamodificacion = $5, idusuariomod = $6
         WHERE idacuerdo = $7`,
        [nuevo, convierte, cierra, comentario, ts, U[usuario], plan.idacuerdo]
      );
      await fijarHistorial(nuevo, ts);
      accion(ts, usuario, 'cambio_estado', `Cambio de estado: ${estado} -> ${nuevo}${convierte ? ' (pasa a acuerdo)' : ''}. ${comentario}`);
      estado = nuevo;
      if (convierte) tipo = 'acuerdo';
    } else if (e.tipo === 'reprogramacion') {
      const r = plan.reprogramacion;
      await client.query("UPDATE acuerdo_cuota SET estadocuota = 'Reprogramada' WHERE idcuota = $1", [r.cuota.idcuota]);
      await insertar(client, 'acuerdo_cuota', r.nuevas.map(filaCuota));
      accion(r.ts, r.usuario, 'reprogramacion',
        `Reprogramacion de cuota ${r.cuota.nro} en ${r.nuevas.length} cuota(s): ` +
        `${r.nuevas.map((q) => `${plata(c.moneda, q.monto)} el ${q.fecha}`).join(', ')}. Cliente pidió partir la cuota por un gasto imprevisto.`);
    } else {
      const pg = e.pg;
      const nro = (nroPago.get(pg.cuota.idcuota) ?? 0) + 1;
      nroPago.set(pg.cuota.idcuota, nro);
      await insertar(client, 'cuota_pago', [{
        idcuotapago: randomUUID(), idcuota: pg.cuota.idcuota, idacuerdo: plan.idacuerdo, nro, fechapago: pg.fechapago,
        monto: pg.monto, idpago: pg.idpago ?? null, idusuario: U[pg.usuario], fechacreacion: pg.registro, estado: 'activo',
        codigooperacion: pg.codigo, comentario: pg.comentario,
      }]);
      accion(pg.registro, pg.usuario, 'pago',
        `Pago de cuota ${pg.cuota.nro}: ${pg.monto.toFixed(2)} el ${pg.fechapago} (op. ${pg.codigo}). ${pg.comentario}`);
    }
  }
}

// -----------------------------------------------------
// 6. SEGMENTOS Y TAREAS
// -----------------------------------------------------
async function crearSegmentosYTareas(client, ctx) {
  const { U, cuentas } = ctx;
  const nombresSeg = ['Alto monto', 'Mora temprana', 'Mora media', 'Castigo antiguo', 'Recuperación general'];
  // Cada segmento pertenece a un producto y una base (029): el mismo nombre
  // existe como segmento propio en cada base.
  const descripciones = {
    'Alto monto': 'Clientes con deuda de S/ 15,000 o más en la base.',
    'Mora temprana': 'Hasta 90 días de atraso.',
    'Mora media': 'Entre 91 y 360 días de atraso.',
    'Castigo antiguo': 'Más de 720 días de atraso.',
    'Recuperación general': 'Resto de la cartera.',
  };
  const S = {};
  const seg = (p, nombre) => S[`${p.clave}|${nombre}`];
  const filasSeg = [];
  for (const p of PRODUCTOS) {
    for (const nombre of nombresSeg) {
      S[`${p.clave}|${nombre}`] = randomUUID();
      filasSeg.push({ idsegmento: seg(p, nombre), nombre, descripcion: descripciones[nombre], idproducto: p.id, idbase: p.idbase,
        fechacreacion: `${sumarDias(INICIO, -2)} 10:00:00-05`, idusuario: ADMIN, estado: 'activo' });
    }
  }
  const pCastigo = PRODUCTOS.find((p) => p.clave === 'castigo');
  filasSeg.push({ idsegmento: randomUUID(), nombre: 'Campaña invierno 2026', descripcion: 'Segmento de una campaña ya cerrada.',
    idproducto: pCastigo.id, idbase: pCastigo.idbase,
    fechacreacion: `${sumarDias(INICIO, -60)} 10:00:00-05`, idusuario: ADMIN, estado: 'inactivo' });
  await insertar(client, 'segmento', filasSeg);

  // Segmentacion por base: una carga vigente; en Castigo, ademas una carga anterior revertida.
  const filas = [];
  const lotesRevertidos = [];
  for (const p of PRODUCTOS) {
    const porCliente = new Map();
    for (const c of cuentas.filter((x) => x.prod === p)) {
      const previo = porCliente.get(c.persona.identificacion);
      if (!previo || c.deuda > previo.deuda) porCliente.set(c.persona.identificacion, c);
    }
    const loteActual = randomUUID();
    const cuando = `${sumarDias(INICIO, 2)} 09:30:00-05`;
    const loteAnterior = randomUUID();
    if (p.clave === 'castigo') lotesRevertidos.push(loteAnterior);
    for (const [identificacion, c] of porCliente) {
      const deudaSoles = c.moneda === 'USD' ? c.deuda * 3.75 : c.deuda;
      const segmento = deudaSoles >= 15000 ? 'Alto monto'
        : c.diasmora <= 90 ? 'Mora temprana'
          : c.diasmora <= 360 ? 'Mora media'
            : c.diasmora > 720 ? 'Castigo antiguo' : 'Recuperación general';
      if (p.clave === 'castigo') {
        filas.push({ idcarterasegmento: randomUUID(), idbase: p.idbase, identificacion, idsegmento: seg(p, 'Recuperación general'),
          lote: loteAnterior, fechacreacion: `${INICIO} 15:00:00-05`, idusuario: ADMIN, estado: 'inactivo' });
      }
      filas.push({ idcarterasegmento: randomUUID(), idbase: p.idbase, identificacion, idsegmento: seg(p, segmento),
        lote: loteActual, fechacreacion: cuando, idusuario: ADMIN, estado: 'activo' });
    }
  }
  await insertar(client, 'cartera_segmento', filas);
  // Historial (027): la carga anterior de Castigo se inserta ya inactiva; se
  // reconstruye el historial y esa carga queda revertida al dia siguiente.
  await client.query('SELECT sp_reconstruir_historial_segmento()');
  await client.query(
    `UPDATE cartera_segmento_historial SET motivofin = 'revertido', vigentehasta = $2, idusuariofin = $3
     WHERE lote = ANY($1::uuid[])`,
    [lotesRevertidos, `${sumarDias(INICIO, 1)} 11:00:00-05`, ADMIN]
  );

  // Segmento de cada cobrador, con historial.
  const asignar = [
    ['cobrador1', 'Alto monto'], ['cobrador2', 'Alto monto'], ['cobrador3', 'Castigo antiguo'], ['cobrador4', 'Recuperación general'],
    ['cobrador5', 'Alto monto'], ['cobrador6', 'Mora temprana'], ['cobrador7', 'Mora media'],
    ['cobrador8', 'Alto monto'], ['cobrador9', 'Mora media'], ['cobrador10', 'Recuperación general'],
  ];
  const historial = [];
  const desde = `${sumarDias(INICIO, 2)} 10:00:00-05`;
  for (const [usuario, segmento] of asignar) {
    const prod = PRODUCTOS.find((p) => p.cobradores.includes(usuario));
    const supervisor = prod.supervisor;
    if (usuario === 'cobrador1' || usuario === 'cobrador6') {
      const cambio = `${sumarDias(HOY, -30)} 09:00:00-05`;
      historial.push({ idusuariosegmento: randomUUID(), idusuario: U[usuario], rolsegmento: 'Asesor', idsegmento: seg(prod, 'Recuperación general'),
        fechainicio: desde, fechafin: cambio, vigente: false, motivofin: 'cambio', motivo: 'Asignación inicial', idusuarioasigna: U[supervisor] });
      historial.push({ idusuariosegmento: randomUUID(), idusuario: U[usuario], rolsegmento: 'Asesor', idsegmento: seg(prod, segmento), fechainicio: cambio,
        fechafin: null, vigente: true, motivo: 'Mejor efectividad del mes anterior', idusuarioasigna: U[supervisor] });
    } else {
      historial.push({ idusuariosegmento: randomUUID(), idusuario: U[usuario], rolsegmento: 'Asesor', idsegmento: seg(prod, segmento), fechainicio: desde,
        fechafin: null, vigente: true, motivo: 'Asignación inicial', idusuarioasigna: U[supervisor] });
    }
  }
  historial.push({ idusuariosegmento: randomUUID(), idusuario: U.cobrador11, rolsegmento: 'Asesor', idsegmento: seg(pCastigo, 'Recuperación general'),
    fechainicio: desde, fechafin: `${sumarDias(HOY, -35)} 08:00:00-05`, vigente: false, motivofin: 'retirado', motivo: 'Cese del gestor',
    idusuarioasigna: SUPERVISOR });
  // Supervisores en un segmento, con el rol que cumplen en el.
  const pSolDelSur = PRODUCTOS.find((p) => p.supervisor === 'supervisor2');
  historial.push({ idusuariosegmento: randomUUID(), idusuario: U.supervisor, rolsegmento: 'Jefatura', idsegmento: seg(pCastigo, 'Alto monto'),
    fechainicio: desde, fechafin: null, vigente: true, motivo: 'Jefatura de la cartera de alto monto', idusuarioasigna: SUPERVISOR });
  historial.push({ idusuariosegmento: randomUUID(), idusuario: U.supervisor2, rolsegmento: 'Supervisor', idsegmento: seg(pSolDelSur, 'Alto monto'),
    fechainicio: desde, fechafin: null, vigente: true, motivo: 'Supervision del equipo de alto monto', idusuarioasigna: SUPERVISOR });
  await insertar(client, 'usuario_segmento', historial);

  // Tareas: una vigente por producto, una vencida y una anulada.
  const tareas = [];
  const detalle = [];
  const usuarios = [];
  const tarea = (prod, nombre, descripcion, inicio, fin, estado, creador, asignados, ids) => {
    const idtarea = randomUUID();
    const creada = `${sumarDias(inicio, -1)} 17:00:00-05`;
    tareas.push({ idtarea, idproducto: prod.id, idbase: prod.idbase, nombre, descripcion, fechainicio: `${inicio} 08:00:00-05`,
      fechafin: `${fin} 20:00:00-05`, fechacreacion: creada, idusuario: U[creador], estado });
    for (const identificacion of ids) detalle.push({ idtarea, identificacion, fechacreacion: creada, idusuario: U[creador] });
    for (const u of asignados) usuarios.push({ idtarea, idusuario: U[u], fechacreacion: creada });
  };
  const ids = (prod, filtro, n) => [...new Set(mezclar(cuentas.filter((c) => c.prod === prod && !c.retiro && filtro(c))).map((c) => c.persona.identificacion))].slice(0, n);
  const [castigo, tarjetas, sol] = PRODUCTOS;
  tarea(castigo, 'Cierre de año: alto monto', 'Ofrecer la campaña de fin de año a los clientes de mayor deuda.',
    sumarDias(HOY, -2), sumarDias(HOY, 18), 'activo', 'supervisor', ['cobrador1', 'cobrador2'], ids(castigo, (c) => c.deuda >= 15000, 50));
  tarea(tarjetas, 'Recordatorio de cuotas de diciembre', 'Llamar antes del vencimiento a los clientes con mora de 31 a 60 días.',
    HOY, sumarDias(HOY, 10), 'activo', 'supervisor', ['cobrador5', 'cobrador6', 'cobrador7'], ids(tarjetas, (c) => c.diasmora <= 60, 40));
  tarea(sol, 'Barrido de ilocalizables', 'Intentar los teléfonos nuevos (SBI) de los clientes sin contacto.',
    sumarDias(HOY, -33), sumarDias(HOY, -3), 'activo', 'supervisor2', ['cobrador8', 'cobrador9'], ids(sol, (c) => c.perfil === 'ilocalizable', 35));
  tarea(castigo, 'Campaña de invierno', 'Anulada: la entidad retiró el descuento.',
    sumarDias(HOY, -70), sumarDias(HOY, -50), 'inactivo', 'supervisor', ['cobrador3', 'cobrador4'], ids(castigo, () => true, 25));
  await insertar(client, 'tarea', tareas);
  await insertar(client, 'tarea_detalle', detalle);
  await insertar(client, 'tarea_usuario', usuarios);
  console.log(`  Segmentos: ${filasSeg.length}, segmentación de ${filas.filter((f) => f.estado === 'activo').length} clientes, ${tareas.length} tareas`);
}

// -----------------------------------------------------
// 7. REPORTES DE EJEMPLO
// -----------------------------------------------------
async function crearReportes(client, ctx) {
  const { U } = ctx;
  const reportes = [
    {
      nombre: 'Gestiones por cliente', descripcion: 'Detalle de gestiones con peso y gestor',
      motivo: 'Solicitado por supervisión para revisar la calidad de las gestiones',
      sentencia: `SELECT to_char(g.fechagestion, 'YYYY-MM-DD HH24:MI') AS fecha, g.identificacion, g.cuenta,
       p.nombre AS producto, g.codtipotipificacion AS tipificacion, g.telefono,
       u.nombre_completo AS gestor, g.observacion, g.peso
FROM gestion g
JOIN productos p ON p.idproducto = g.idproducto
LEFT JOIN perfiles_usuario u ON u.id = g.idusuario
WHERE g.fechagestion >= :fecha_desde AND g.fechagestion < :fecha_hasta + 1
  AND (:idproducto IS NULL OR g.idproducto = :idproducto)
ORDER BY g.fechagestion DESC, g.identificacion`,
      parametros: [
        ['idproducto', 'Producto', 'producto', false, null, null],
        ['fecha', 'Fecha', 'rango_fecha', true, null, 'inicio_mes'],
      ],
      usuarios: ['supervisor', 'supervisor2'],
    },
    {
      nombre: 'Acuerdos por estado', descripcion: 'Acuerdos y pre-acuerdos creados en el periodo, con lo pagado a la fecha',
      motivo: 'Seguimiento semanal de la gerencia de cobranzas sobre la calidad de los acuerdos',
      sentencia: `SELECT to_char(a.fechacreacion, 'YYYY-MM-DD') AS fecha_creacion, p.nombre AS producto,
       a.identificacion, a.cuenta, a.nombrecompleto, a.tipo, a.estadoacuerdo AS estado,
       t.resultado AS tipificacion, a.moneda, a.montonegociado, a.cantidadcuotas,
       COALESCE(SUM(c.montopagado), 0) AS pagado, u.nombre_completo AS gestor
FROM acuerdo a
JOIN productos p ON p.idproducto = a.idproducto
JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
JOIN perfiles_usuario u ON u.id = a.idusuario
LEFT JOIN acuerdo_cuota c ON c.idacuerdo = a.idacuerdo AND c.estado = 'activo'
WHERE a.estado = 'activo'
  AND a.fechacreacion >= :periodo_desde AND a.fechacreacion < :periodo_hasta + 1
  AND (:idproducto IS NULL OR a.idproducto = :idproducto)
  AND (:estado IS NULL OR a.estadoacuerdo = :estado)
GROUP BY a.idacuerdo, p.nombre, t.resultado, u.nombre_completo
ORDER BY a.fechacreacion DESC`,
      parametros: [
        ['periodo', 'Fecha de creación', 'rango_fecha', true, null, 'mes_anterior'],
        ['idproducto', 'Producto', 'producto', false, null, null],
        ['estado', 'Estado', 'lista', false, ['Creado', 'Aprobado', 'Aprobado por Excepcion', 'No Aprobado', 'Cumplido', 'Incumplido', 'Cancelado', 'Eliminado']
          .map((e) => ({ valor: e, etiqueta: e })), null],
      ],
      usuarios: ['supervisor', 'supervisor2', 'analista'],
    },
    {
      nombre: 'Pagos registrados de cuotas', descripcion: 'Pagos de cuotas registrados por los gestores y su conciliación con el banco',
      motivo: 'Contabilidad necesita conciliar los pagos de acuerdos con los archivos del banco',
      sentencia: `SELECT cp.fechapago, p.nombre AS producto, a.identificacion, a.cuenta, a.nombrecompleto,
       c.nrocuota, a.moneda, cp.monto, cp.codigooperacion,
       CASE WHEN cp.idpago IS NULL THEN 'Pendiente' ELSE 'Conciliado' END AS conciliacion,
       u.nombre_completo AS registrado_por, to_char(cp.fechacreacion, 'YYYY-MM-DD HH24:MI') AS fecha_registro
FROM cuota_pago cp
JOIN acuerdo_cuota c ON c.idcuota = cp.idcuota
JOIN acuerdo a ON a.idacuerdo = cp.idacuerdo
JOIN productos p ON p.idproducto = a.idproducto
JOIN perfiles_usuario u ON u.id = cp.idusuario
WHERE cp.estado = 'activo'
  AND cp.fechapago >= :periodo_desde AND cp.fechapago <= :periodo_hasta
  AND (:identificacion IS NULL OR a.identificacion = :identificacion)
ORDER BY cp.fechapago DESC, a.identificacion`,
      parametros: [
        ['periodo', 'Fecha de pago', 'rango_fecha', true, null, 'inicio_mes'],
        ['identificacion', 'Identificación', 'identificacion', false, null, null],
      ],
      usuarios: ['contador', 'analista'],
    },
    {
      nombre: 'Cartera sin gestión', descripcion: 'Cuentas activas que nunca se gestionaron',
      motivo: 'Control de cobertura de la cartera pedido por la entidad', estado: 'inactivo',
      sentencia: `SELECT cg.identificacion, cg.cuenta, cg.nombrecompleto, cg.moneda, cg.deudatotal, cg.diasmora
FROM cuenta_gestion cg
WHERE cg.estado = 'activo' AND cg.total_gestiones = 0 AND cg.idproducto = :idproducto
ORDER BY cg.deudatotal DESC`,
      parametros: [['idproducto', 'Producto', 'producto', true, null, null]],
      usuarios: [],
    },
  ];

  for (const [i, r] of reportes.entries()) {
    const creado = `${sumarDias(HOY, -(40 - i * 8))} 11:${10 + i}:00-05`;
    // Un reporte conservado por la auditoria se reutiliza tal como esta (con sus versiones).
    const previo = await uno(client, 'SELECT idreporte FROM reporte WHERE nombre = $1 AND NOT predeterminado', [r.nombre]);
    if (previo) {
      await insertar(client, 'reporte_usuario', r.usuarios.map((u) => ({ idreporte: previo.idreporte, idusuario: U[u], fechaasignacion: creado, idusuarioasigna: ADMIN })));
      continue;
    }
    const id = randomUUID();
    await insertar(client, 'reporte', [{
      idreporte: id, nombre: r.nombre, descripcion: r.descripcion, motivo: r.motivo, tipo_origen: 'consulta',
      sentencia: r.sentencia, version: 1, limite_filas: 100000, predeterminado: false, solo_admin: false,
      fechacreacion: creado, idusuario: ADMIN, estado: r.estado ?? 'activo',
    }]);
    await insertar(client, 'reporte_parametro', r.parametros.map(([nombre, etiqueta, tipo, obligatorio, opciones, valor], orden) => ({
      idparametro: randomUUID(), idreporte: id, nombre, etiqueta, tipo, obligatorio, opciones, valor_defecto: valor, orden: orden + 1,
    })));
    await insertar(client, 'reporte_usuario', r.usuarios.map((u) => ({ idreporte: id, idusuario: U[u], fechaasignacion: creado, idusuarioasigna: ADMIN })));
    await client.query(
      `INSERT INTO reporte_version (idreporte, version, tipo_origen, sentencia, parametros, motivo, fechacreacion, idusuario)
       SELECT r.idreporte, 1, r.tipo_origen, r.sentencia,
              (SELECT jsonb_agg(to_jsonb(p) - 'idparametro' - 'idreporte' ORDER BY p.orden)
               FROM reporte_parametro p WHERE p.idreporte = r.idreporte),
              r.motivo, r.fechacreacion, r.idusuario
       FROM reporte r WHERE r.idreporte = $1`,
      [id]
    );
  }
  console.log(`  Reportes de ejemplo: ${reportes.length} (más el predeterminado)`);
}

// -----------------------------------------------------
// 8. RESUMEN
// -----------------------------------------------------
async function resumen(client) {
  const { rows } = await client.query(`
    SELECT 'usuarios' AS tabla, COUNT(*)::int AS filas FROM perfiles_usuario UNION ALL
    SELECT 'cuentas', COUNT(*)::int FROM cuenta_gestion UNION ALL
    SELECT 'clientes', COUNT(DISTINCT identificacion)::int FROM cuenta_gestion UNION ALL
    SELECT 'gestiones de contacto', COUNT(*)::int FROM gestion WHERE tipo_registro = 'gestion' UNION ALL
    SELECT 'acuerdos', COUNT(*)::int FROM acuerdo UNION ALL
    SELECT 'acuerdos vigentes', COUNT(*)::int FROM cuenta_gestion WHERE idacuerdo_vigente IS NOT NULL UNION ALL
    SELECT 'cuotas', COUNT(*)::int FROM acuerdo_cuota UNION ALL
    SELECT 'pagos de cuotas', COUNT(*)::int FROM cuota_pago UNION ALL
    SELECT 'pagos del banco', COUNT(*)::int FROM pagos UNION ALL
    SELECT 'agendas pendientes', COUNT(*)::int FROM agenda WHERE estadoagenda = 'pendiente' UNION ALL
    SELECT 'cola de hoy', COUNT(*)::int FROM cola_gestion`);
  console.log('');
  for (const r of rows) console.log(`    ${r.tabla.padEnd(24)} ${r.filas}`);
  console.log('');
}

main().catch((error) => {
  console.error(`\n  Error: ${error.message}\n`);
  if (process.env.DEBUG) console.error(error);
  process.exit(1);
});
