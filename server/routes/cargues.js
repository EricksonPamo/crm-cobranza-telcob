import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { config } from '../config.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { buildUnnestInsert, enLotes, leerPaginacion } from '../lib/sql.js';
import { administracion, lectura } from '../middleware/auth.js';

const router = Router();

// =====================================================
// Definicion de columnas de las tablas de cargue
//
// UNNEST necesita el tipo de cada arreglo. Las series repetitivas se generan
// en vez de listarse a mano: personas tiene 50 columnas de texto, 15
// numericas y 15 de fecha.
// =====================================================
const serie = (prefijo, desde, hasta, tipo) =>
  Array.from({ length: hasta - desde + 1 }, (_, i) => ({
    nombre: `${prefijo}${desde + i}`,
    tipo,
  }));

const COLUMNAS_PERSONAS = [
  { nombre: 'idcargue', tipo: 'bigint' },
  { nombre: 'tipodocumento', tipo: 'varchar' },
  { nombre: 'identificacion', tipo: 'varchar' },
  { nombre: 'nombrecompleto', tipo: 'varchar' },
  { nombre: 'nombre', tipo: 'varchar' },
  { nombre: 'apellido', tipo: 'varchar' },
  { nombre: 'correo', tipo: 'varchar' },
  { nombre: 'departamento', tipo: 'varchar' },
  { nombre: 'provincia', tipo: 'varchar' },
  { nombre: 'distrito', tipo: 'varchar' },
  { nombre: 'direccion', tipo: 'text' },
  { nombre: 'estadocivil', tipo: 'varchar' },
  { nombre: 'profesion', tipo: 'varchar' },
  { nombre: 'sueldo', tipo: 'numeric' },
  { nombre: 'cuenta', tipo: 'varchar' },
  { nombre: 'numerotarjeta', tipo: 'varchar' },
  { nombre: 'producto', tipo: 'varchar' },
  { nombre: 'subproducto', tipo: 'varchar' },
  { nombre: 'moneda', tipo: 'varchar' },
  { nombre: 'deudatotal', tipo: 'numeric' },
  { nombre: 'interes', tipo: 'numeric' },
  { nombre: 'cancelaciondeuda', tipo: 'numeric' },
  ...serie('personadatotexto', 1, 50, 'text'),
  ...serie('personadatonumerico', 1, 15, 'numeric'),
  ...serie('personadatofecha', 1, 15, 'timestamptz'),
  { nombre: 'idusuario', tipo: 'uuid' },
  { nombre: 'estado', tipo: 'varchar' },
];

const COLUMNAS_PAGOS = [
  { nombre: 'idcargue', tipo: 'bigint' },
  { nombre: 'identificacion', tipo: 'varchar' },
  { nombre: 'cuenta', tipo: 'varchar' },
  { nombre: 'producto', tipo: 'varchar' },
  { nombre: 'subproducto', tipo: 'varchar' },
  { nombre: 'fechapago', tipo: 'date' },
  { nombre: 'moneda', tipo: 'varchar' },
  { nombre: 'montopago', tipo: 'numeric' },
  ...serie('pagodatotexto', 1, 10, 'text'),
  ...serie('pagodatonumerico', 1, 5, 'numeric'),
  ...serie('pagodatofecha', 1, 5, 'timestamptz'),
  { nombre: 'idusuario', tipo: 'uuid' },
  { nombre: 'estado', tipo: 'varchar' },
];

const COLUMNAS_CAMPANAS = [
  { nombre: 'idcargue', tipo: 'bigint' },
  { nombre: 'identificacion', tipo: 'varchar' },
  { nombre: 'cuenta', tipo: 'varchar' },
  { nombre: 'porcentaje', tipo: 'numeric' },
  { nombre: 'montocampana', tipo: 'numeric' },
  { nombre: 'detalle', tipo: 'text' },
  ...serie('campanadatotexto', 1, 5, 'text'),
  ...serie('campanadatonumerico', 1, 5, 'numeric'),
  ...serie('campanadatofecha', 1, 5, 'timestamptz'),
  { nombre: 'idusuario', tipo: 'uuid' },
  { nombre: 'estado', tipo: 'varchar' },
];

/**
 * Insercion masiva.
 *
 * Antes: pool.query sueltos, 8 en paralelo, SIN transaccion. Si el lote 12
 * fallaba, los 11 anteriores quedaban commiteados y el cargue quedaba partido
 * sin forma de deshacerlo.
 *
 * Ahora: una transaccion por peticion, lotes secuenciales con UNNEST. Un
 * fallo deja la base como estaba.
 */
async function insertarMasivo(tabla, columnas, filas, idusuario) {
  if (!Array.isArray(filas) || filas.length === 0) return 0;

  const normalizadas = filas.map((f) => ({ ...f, idusuario, estado: f.estado || 'activo' }));

  return enTransaccion(async (client) => {
    let insertadas = 0;
    for (const lote of enLotes(normalizadas, config.cargue.filasPorLote)) {
      const { query, params } = buildUnnestInsert(lote, tabla, columnas);
      await client.query(query, params);
      insertadas += lote.length;
    }
    return insertadas;
  });
}

// =====================================================
// CARGUES
// =====================================================
router.get(
  '/cargues/by-base/:idbase',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT c.idcargue, c.idtipocargue, c.idbase,
                c.nombre, c.nombrearchivo, c.cantidadregistros,
                c.fechacreacion, c.idusuario, c.fechamodificacion, c.idusuariomod, c.estado,
                ct.nombre as "tipoCargueNombre",
                pu.nombre_completo as "usuarioNombre"
         FROM cargues c
         JOIN cargue_tipo ct ON c.idtipocargue = ct.idtipocargue
         JOIN perfiles_usuario pu ON c.idusuario = pu.id
         WHERE c.idbase = $1
         ORDER BY c.fechacreacion DESC`,
        [req.params.idbase]
      )
    );
  })
);

router.get(
  '/cargues-activos-persona/:idbase',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT c.idcargue, c.nombrearchivo, c.cantidadregistros
         FROM cargues c
         JOIN cargue_tipo ct ON c.idtipocargue = ct.idtipocargue
         WHERE c.idbase = $1 AND c.estado = 'activo' AND LOWER(ct.nombre) = 'persona'
         ORDER BY c.fechacreacion DESC`,
        [req.params.idbase]
      )
    );
  })
);

router.put(
  '/cargues/inactivate',
  administracion,
  asyncHandler(async (req, res) => {
    const { idbase, idtipocargue, excludeIdcargue } = req.body ?? {};
    if (!idbase || !idtipocargue) throw badRequest('idbase e idtipocargue son obligatorios');

    await q(
      `UPDATE cargues SET estado = 'inactivo', fechamodificacion = NOW(), idusuariomod = $1
       WHERE idbase = $2 AND idtipocargue = $3 AND idcargue != $4 AND estado = 'activo'`,
      [req.usuario.id, idbase, idtipocargue, excludeIdcargue ?? -1]
    );
    res.json({ success: true });
  })
);

router.put(
  '/cargues/:idcargue/estado',
  administracion,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `UPDATE cargues SET estado = $1, fechamodificacion = NOW(), idusuariomod = $2
       WHERE idcargue = $3 RETURNING *`,
      [req.body?.estado, req.usuario.id, req.params.idcargue]
    );
    if (!filas[0]) throw noEncontrado('Cargue no encontrado');
    res.json(filas[0]);
  })
);

router.get(
  '/cargues/:idproducto',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT c.idcargue, c.idtipocargue, c.idbase,
                c.nombrearchivo, c.cantidadregistros,
                c.fechacreacion, c.idusuario, c.fechamodificacion, c.idusuariomod, c.estado,
                p.nombre as "productoNombre",
                b.nombre as "baseNombre",
                ct.nombre as "tipoCargueNombre",
                pu.nombre_completo as "usuarioNombre"
         FROM cargues c
         JOIN bases b ON c.idbase = b.idbase
         JOIN productos p ON b.idproducto = p.idproducto
         JOIN cargue_tipo ct ON c.idtipocargue = ct.idtipocargue
         JOIN perfiles_usuario pu ON c.idusuario = pu.id
         WHERE b.idproducto = $1
         ORDER BY c.fechacreacion DESC`,
        [req.params.idproducto]
      )
    );
  })
);

router.post(
  '/cargues',
  administracion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.idtipocargue || !d.idbase || !d.nombrearchivo) {
      throw badRequest('idtipocargue, idbase y nombrearchivo son obligatorios');
    }
    const filas = await q(
      `INSERT INTO cargues
         (idtipocargue, idbase, nombre, nombrearchivo, cantidadregistros,
          idusuario, idusuariomod, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7) RETURNING idcargue`,
      [
        d.idtipocargue, d.idbase, d.nombre || d.nombrearchivo, d.nombrearchivo,
        d.cantidadregistros ?? 0, req.usuario.id, d.estado || 'activo',
      ]
    );
    res.json(filas[0]);
  })
);

/**
 * Cierra el cargue: proyecta personas -> cuenta_gestion (o pagos -> ultimo
 * pago). Es el puente entre la capa de cargue crudo y el modelo operativo.
 */
router.post(
  '/cargues/:idcargue/sincronizar',
  administracion,
  asyncHandler(async (req, res) => {
    const idcargue = Number.parseInt(req.params.idcargue, 10);
    if (!Number.isFinite(idcargue)) throw badRequest('idcargue invalido');

    const tipo = await q(
      `SELECT LOWER(ct.nombre) AS tipo
       FROM cargues c JOIN cargue_tipo ct ON ct.idtipocargue = c.idtipocargue
       WHERE c.idcargue = $1`,
      [idcargue]
    );
    if (!tipo[0]) throw noEncontrado('Cargue no encontrado');

    const funcion = tipo[0].tipo === 'pago' ? 'sp_sincronizar_pagos' : 'sp_sincronizar_cuentas';
    const filas = await q(`SELECT ${funcion}($1) AS afectadas`, [idcargue]);

    res.json({ success: true, tipo: tipo[0].tipo, afectadas: filas[0].afectadas });
  })
);

// =====================================================
// CARGA MASIVA
// =====================================================
router.post(
  '/personas/batch',
  administracion,
  asyncHandler(async (req, res) => {
    const insertadas = await insertarMasivo(
      'personas', COLUMNAS_PERSONAS, req.body?.rows, req.usuario.id
    );
    res.json({ success: true, inserted: insertadas });
  })
);

router.post(
  '/pagos/batch',
  administracion,
  asyncHandler(async (req, res) => {
    const insertadas = await insertarMasivo(
      'pagos', COLUMNAS_PAGOS, req.body?.rows, req.usuario.id
    );
    res.json({ success: true, inserted: insertadas });
  })
);

router.post(
  '/campanas/batch',
  administracion,
  asyncHandler(async (req, res) => {
    const insertadas = await insertarMasivo(
      'campanas', COLUMNAS_CAMPANAS, req.body?.rows, req.usuario.id
    );
    res.json({ success: true, inserted: insertadas });
  })
);

// Estos tres devolvian el cargue entero sin LIMIT: un cargue de 500k
// deudores serializaba 500k objetos JSON en memoria.
const porCargue = (tabla, columnas) =>
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const [pk] = columnas.split(',');
    const params = [req.params.idcargue];
    let filtroCursor = '';
    if (cursor?.id) {
      params.push(cursor.id);
      filtroCursor = `AND ${pk.trim()} > $${params.length}`;
    }
    params.push(limite);

    const filas = await q(
      `SELECT ${columnas} FROM ${tabla}
       WHERE idcargue = $1 ${filtroCursor}
       ORDER BY ${pk.trim()}
       LIMIT $${params.length}`,
      params
    );
    res.json(filas);
  });

router.get('/personas/by-cargue/:idcargue', lectura, porCargue('personas', 'idpersona, identificacion'));
router.get('/pagos/by-cargue/:idcargue', lectura, porCargue('pagos', 'idpago, identificacion'));
router.get('/campanas/by-cargue/:idcargue', lectura, porCargue('campanas', 'idcampana, identificacion'));

export default router;
