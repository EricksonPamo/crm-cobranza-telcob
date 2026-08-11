import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { Filtros, comoArreglo, construirCursor, leerPaginacion } from '../lib/sql.js';
import { lectura, operacion } from '../middleware/auth.js';

const router = Router();

const SELECT_GESTION = `
  SELECT g.idgestion, g.fechagestion, g.idcuenta,
         g.idproducto, g.identificacion, g.cuenta,
         g.idtipificacion, g.idtipotipificacion, g.codtipotipificacion,
         g.idcanalcomunicacion, g.peso,
         g.telefono, g.origen_contacto, g.observacion, g.destacado,
         g.idvinculo, g.idrazonnopago, g.idacuerdo, g.idusuario,
         cg.nombrecompleto,
         p.nombre  AS producto,
         t.resultado AS tipificacion,
         tt.nombre AS tipo_contacto,
         cc.nombre AS canal,
         v.nombre  AS vinculo,
         rnp.nombre AS razon_nopago,
         pu.nombre_completo AS agente,
         a.montonegociado AS monto_acuerdo,
         a.cantidadcuotas AS cuotas
  FROM gestion g
  JOIN cuenta_gestion cg ON cg.idcuenta = g.idcuenta
  JOIN productos p ON p.idproducto = g.idproducto
  JOIN tipificacion t ON t.idtipificacion = g.idtipificacion
  JOIN tipificacion_tipo tt ON tt.idtipotipificacion = g.idtipotipificacion
  JOIN canal_comunicacion cc ON cc.idcanalcomunicacion = g.idcanalcomunicacion
  JOIN perfiles_usuario pu ON pu.id = g.idusuario
  LEFT JOIN vinculo v ON v.idvinculo = g.idvinculo
  LEFT JOIN razon_nopago rnp ON rnp.idrazonnopago = g.idrazonnopago
  LEFT JOIN acuerdo a ON a.idacuerdo = g.idacuerdo
`;

/**
 * GET /api/gestiones
 *
 * Filtros: idproducto (repetible), identificacion, cuenta, nombre, telefono,
 * idtipificacion, codtipo, idusuario, desde, hasta.
 * Paginacion keyset por (fechagestion DESC, idgestion DESC).
 *
 * Exige al menos un criterio: sin filtros, la consulta recorreria decenas de
 * millones de filas. La UI ya obliga a pulsar "Buscar" antes de mostrar nada,
 * asi que no cambia el comportamiento visible.
 */
router.get(
  '/gestiones',
  lectura,
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();

    const productos = comoArreglo(req.query.idproducto);
    if (productos) w.agregar('g.idproducto = ANY($#::uuid[])', productos);

    w.agregarSi(req.query.identificacion, 'g.identificacion = $#');
    w.agregarSi(req.query.cuenta, 'g.cuenta = $#');
    w.agregarSi(req.query.telefono, 'g.telefono = $#');
    w.agregarSi(req.query.nombre, 'cg.nombrecompleto ILIKE $#', (v) => `%${v}%`);
    w.agregarSi(req.query.idtipificacion, 'g.idtipificacion = $#');
    w.agregarSi(req.query.codtipo, 'g.codtipotipificacion = $#');
    w.agregarSi(req.query.idusuario, 'g.idusuario = $#');
    w.agregarSi(req.query.desde, 'g.fechagestion >= $#');
    w.agregarSi(req.query.hasta, 'g.fechagestion < ($#::date + 1)');
    w.agregarSi(req.query.destacado, 'g.destacado = $#', (v) => v === 'true' || v === '1');

    if (w.vacio) {
      throw badRequest(
        'Indica al menos un filtro de busqueda (producto, identificacion, cuenta, telefono, agente o rango de fechas)'
      );
    }

    // Los agentes solo ven sus propias gestiones; supervision ve todas.
    if (req.usuario.rol === 'Cobrador') {
      w.agregar('g.idusuario = $#', req.usuario.id);
    }

    if (cursor?.fechagestion && cursor?.idgestion) {
      w.agregar('(g.fechagestion, g.idgestion) < ($#, $#)', cursor.fechagestion, cursor.idgestion);
    }

    const { sql, params } = w.construir();
    params.push(limite);

    const filas = await q(
      `${SELECT_GESTION} ${sql}
       ORDER BY g.fechagestion DESC, g.idgestion DESC
       LIMIT $${params.length}`,
      params
    );

    res.json({
      datos: filas,
      cursor: construirCursor(filas, limite, ['fechagestion', 'idgestion']),
    });
  })
);

/** Gestiones de una cuenta: alimenta el panel derecho de la Ficha. */
router.get(
  '/gestiones/cuenta/:idcuenta',
  lectura,
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();
    w.agregar('g.idcuenta = $#', req.params.idcuenta);
    if (req.query.destacado === 'true') w.agregar('g.destacado');
    w.agregarSi(req.query.origen, 'g.origen_contacto = $#');
    if (cursor?.fechagestion && cursor?.idgestion) {
      w.agregar('(g.fechagestion, g.idgestion) < ($#, $#)', cursor.fechagestion, cursor.idgestion);
    }

    const { sql, params } = w.construir();
    params.push(limite);

    const filas = await q(
      `${SELECT_GESTION} ${sql}
       ORDER BY g.fechagestion DESC, g.idgestion DESC
       LIMIT $${params.length}`,
      params
    );

    res.json({
      datos: filas,
      cursor: construirCursor(filas, limite, ['fechagestion', 'idgestion']),
    });
  })
);

/**
 * POST /api/gestiones
 *
 * Registra una gestion. Los campos desnormalizados (producto, identificacion,
 * tipo, peso) se resuelven aqui a partir de idcuenta e idtipificacion: el
 * cliente no puede inventarlos.
 */
router.post(
  '/gestiones',
  operacion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.idcuenta || !d.idtipificacion) {
      throw badRequest('idcuenta e idtipificacion son obligatorios');
    }

    const gestion = await enTransaccion(async (client) => {
      const contexto = await client.query(
        `SELECT cg.idcuenta, cg.idproducto, cg.identificacion, cg.cuenta,
                t.idtipificacion, t.idcanalcomunicacion, t.idtipotipificacion,
                t.peso, t.destacado, t.tienerazonnopago,
                tt.codtipotipificacion
         FROM cuenta_gestion cg
         CROSS JOIN tipificacion t
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
         WHERE cg.idcuenta = $1 AND t.idtipificacion = $2
           AND cg.estado = 'activo' AND t.estado = 'activo'`,
        [d.idcuenta, d.idtipificacion]
      );

      const ctx = contexto.rows[0];
      if (!ctx) throw noEncontrado('La cuenta o la tipificacion no existen o estan inactivas');
      if (ctx.tienerazonnopago && !d.idrazonnopago) {
        throw badRequest('Esta tipificacion exige una razon de no pago');
      }

      const creada = await client.query(
        `INSERT INTO gestion (
           fechagestion, idcuenta, idproducto, identificacion, cuenta,
           idtipificacion, idtipotipificacion, codtipotipificacion,
           idcanalcomunicacion, peso, idtelefono, telefono, origen_contacto,
           idvinculo, idrazonnopago, observacion, destacado,
           idllamada, idagenda, idusuario)
         VALUES (COALESCE($1, NOW()), $2, $3, $4, $5, $6, $7, $8, $9, $10,
                 $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         RETURNING *`,
        [
          d.fechagestion ?? null, ctx.idcuenta, ctx.idproducto, ctx.identificacion, ctx.cuenta,
          ctx.idtipificacion, ctx.idtipotipificacion, ctx.codtipotipificacion,
          ctx.idcanalcomunicacion, ctx.peso,
          d.idtelefono ?? null, d.telefono ?? null, d.origen_contacto ?? null,
          d.idvinculo ?? null, d.idrazonnopago ?? null, d.observacion ?? null,
          ctx.destacado === 'si', d.idllamada ?? null, d.idagenda ?? null,
          req.usuario.id,
        ]
      );

      // Gestionar una cuenta la saca de la cola.
      await client.query(
        `UPDATE cola_gestion
         SET estadocola = 'gestionado', fechamodificacion = NOW()
         WHERE idcuenta = $1 AND estadocola IN ('pendiente', 'reservado')`,
        [ctx.idcuenta]
      );

      return creada.rows[0];
    });

    res.status(201).json(gestion);
  })
);

/** Resumen por telefono de una cuenta: contadores CD/CI/NOC/INV de la Ficha. */
router.get(
  '/gestiones/telefonos/:idcuenta',
  lectura,
  asyncHandler(async (req, res) => {
    const w = new Filtros([req.params.idcuenta]);
    w.condiciones.push('r.idcuenta = $1');
    w.agregarSi(req.query.origen, 'r.origen_contacto = $#');
    const { sql, params } = w.construir();

    const gestionados = await q(
      `SELECT r.telefono, r.origen_contacto, r.cd, r.ci, r.noc, r.inv, r.total,
              r.fecha_ultima_gestion, r.codtipo_ultima,
              r.fecha_mejor_gestion, r.codtipo_mejor
       FROM gestion_telefono_resumen r
       ${sql}
       ORDER BY r.fecha_ultima_gestion DESC NULLS LAST`,
      params
    );

    // Telefonos cargados que aun no tienen ninguna gestion.
    const sinGestion = await q(
      `SELECT t.telefono, o.nombre AS origen, t.fechacreacion AS fecha_carga
       FROM cuenta_gestion cg
       JOIN personas_telefono pt ON pt.identificacion = cg.identificacion
       JOIN telefonos t ON t.idtelefono = pt.idtelefono
       JOIN origen o ON o.idorigen = t.idorigen
       WHERE cg.idcuenta = $1
         AND t.estado = 'activo'
         AND NOT EXISTS (
           SELECT 1 FROM gestion_telefono_resumen r
           WHERE r.idcuenta = cg.idcuenta AND r.telefono = t.telefono
         )
       ORDER BY t.fechacreacion DESC
       LIMIT 200`,
      [req.params.idcuenta]
    );

    res.json({ gestionados, sinGestion });
  })
);

export default router;
