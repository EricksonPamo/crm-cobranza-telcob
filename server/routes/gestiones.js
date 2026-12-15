import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { Filtros, comoArreglo, construirCursor, leerPaginacion } from '../lib/sql.js';
import { lectura, operacion } from '../middleware/auth.js';
import { fotoCuenta, validarTelefono } from '../lib/gestion.js';

const router = Router();

const SELECT_GESTION = `
  SELECT g.idgestion, g.fechagestion, g.idcuenta,
         g.idproducto, g.identificacion, g.cuenta,
         g.idtipificacion, g.idtipotipificacion, g.codtipotipificacion,
         g.idcanalcomunicacion, g.peso,
         g.telefono, g.origen_contacto, g.observacion, g.destacado,
         g.idvinculo, g.idrazonnopago, g.idacuerdo, g.idusuario, g.tipo_registro,
         cg.nombrecompleto,
         p.nombre  AS producto,
         bs.nombre AS base,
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
  LEFT JOIN bases bs ON bs.idbase = cg.idbase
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
    if (req.usuario.rol === 'Asesor') {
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
    const telefono = validarTelefono(d.telefono);
    const observacion = String(d.observacion ?? '').trim();
    if (!observacion) throw badRequest('El comentario de la gestion es obligatorio');

    const gestion = await enTransaccion(async (client) => {
      const contexto = await client.query(
        `SELECT cg.idcuenta, cg.idproducto, cg.identificacion, cg.cuenta, cg.nombrecompleto,
                t.idtipificacion, t.idcanalcomunicacion, t.idtipotipificacion,
                t.peso, t.destacado, t.tienerazonnopago, t.mostrarvinculo, t.idproducto AS tip_producto,
                tt.codtipotipificacion,
                EXISTS (SELECT 1 FROM tipificacion_razonnopago tr
                        WHERE tr.idtipificacion = t.idtipificacion AND tr.idrazonnopago = $3
                          AND tr.estado = 'activo') AS razon_valida,
                EXISTS (SELECT 1 FROM tipificacion_vinculo tv
                        WHERE tv.idtipificacion = t.idtipificacion AND tv.idvinculo = $4
                          AND tv.estado = 'activo') AS vinculo_valido,
                EXISTS (SELECT 1 FROM tipificacion_vinculo tv
                        WHERE tv.idtipificacion = t.idtipificacion AND tv.estado = 'activo') AS tiene_vinculos
         FROM cuenta_gestion cg
         CROSS JOIN tipificacion t
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
         WHERE cg.idcuenta = $1 AND t.idtipificacion = $2
           AND cg.estado = 'activo' AND t.estado = 'activo'`,
        [d.idcuenta, d.idtipificacion, d.idrazonnopago ?? null, d.idvinculo ?? null]
      );

      const ctx = contexto.rows[0];
      if (!ctx) throw noEncontrado('La cuenta o la tipificacion no existen o estan inactivas');
      if (ctx.tip_producto && ctx.tip_producto !== ctx.idproducto) {
        throw badRequest('La tipificacion no pertenece al producto de la cuenta');
      }

      // Razon de no pago: obligatoria cuando la tipificacion la maneja, y
      // debe ser una de las configuradas para ella.
      if (ctx.tienerazonnopago && !d.idrazonnopago) {
        throw badRequest('Esta tipificacion exige una razon de no pago');
      }
      if (d.idrazonnopago && !ctx.razon_valida) {
        throw badRequest('La razon de no pago no corresponde a esta tipificacion');
      }

      // Relacionado: obligatorio en contacto indirecto si la tipificacion
      // muestra la lista de relacionados.
      const exigeVinculo = ctx.codtipotipificacion === 'CI' && (ctx.mostrarvinculo || ctx.tiene_vinculos);
      if (exigeVinculo && !d.idvinculo) {
        throw badRequest('Esta tipificacion exige indicar el relacionado');
      }
      if (d.idvinculo && !ctx.vinculo_valido) {
        throw badRequest('El relacionado no corresponde a esta tipificacion');
      }

      const foto = await fotoCuenta(client, ctx.idcuenta);

      const creada = await client.query(
        `INSERT INTO gestion (
           fechagestion, idcuenta, idproducto, identificacion, cuenta,
           idtipificacion, idtipotipificacion, codtipotipificacion,
           idcanalcomunicacion, peso, idtelefono, telefono, origen_contacto,
           idvinculo, idrazonnopago, observacion, destacado,
           idllamada, idagenda, idusuario, snapshot)
         VALUES (NOW(), $1, $2, $3, $4, $5, $6, $7, $8, $9,
                 $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
         RETURNING *`,
        [
          ctx.idcuenta, ctx.idproducto, ctx.identificacion, ctx.cuenta,
          ctx.idtipificacion, ctx.idtipotipificacion, ctx.codtipotipificacion,
          ctx.idcanalcomunicacion, ctx.peso,
          d.idtelefono ?? null, telefono, d.origen_contacto ?? null,
          d.idvinculo ?? null, d.idrazonnopago ?? null, observacion,
          ctx.destacado === 'si', d.idllamada ?? null, d.idagenda ?? null,
          req.usuario.id, foto,
        ]
      );
      const nueva = creada.rows[0];

      // La gestion puede cerrar un agendamiento pendiente...
      if (d.idagenda) {
        await client.query(
          `UPDATE agenda SET estadoagenda = 'completado', fechamodificacion = NOW()
           WHERE idagenda = $1 AND idcuenta = $2 AND estadoagenda = 'pendiente'`,
          [d.idagenda, ctx.idcuenta]
        );
      }

      // ...y programar el siguiente, en la misma transaccion.
      let agenda = null;
      if (d.agenda) {
        const a = d.agenda;
        if (!a.fechaagenda || !a.horaagenda || !a.motivo) {
          throw badRequest('El agendamiento necesita fecha, hora y motivo');
        }
        if (new Date(`${a.fechaagenda}T${a.horaagenda}`) < new Date()) {
          throw badRequest('El agendamiento debe ser en una fecha y hora futuras');
        }
        const ag = await client.query(
          `INSERT INTO agenda (idcuenta, identificacion, nombrecompleto, idusuario,
                               fechaagenda, horaagenda, motivo, observacion, idgestionorigen)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [ctx.idcuenta, ctx.identificacion, ctx.nombrecompleto, req.usuario.id,
           a.fechaagenda, a.horaagenda, a.motivo, a.observacion ?? null, nueva.idgestion]
        );
        agenda = ag.rows[0];
      }

      // Gestionar una cuenta la saca de la cola.
      await client.query(
        `UPDATE cola_gestion
         SET estadocola = 'gestionado', fechamodificacion = NOW()
         WHERE idcuenta = $1 AND estadocola IN ('pendiente', 'reservado')`,
        [ctx.idcuenta]
      );

      return { ...nueva, agenda };
    });

    res.status(201).json(gestion);
  })
);

/**
 * GET /api/gestiones/detalle/:idgestion
 *
 * Detalle con trazabilidad: ademas de la gestion, la foto de los datos de
 * la cuenta tal como estaban al gestionar (snapshot) y los datos de hoy,
 * para comparar lo negociado con lo que trae el ultimo cargue.
 */
router.get(
  '/gestiones/detalle/:idgestion',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `${SELECT_GESTION.replace('SELECT g.idgestion,', 'SELECT g.snapshot, g.idgestion,')}
       WHERE g.idgestion = $1`,
      [req.params.idgestion]
    );
    const gestion = filas[0];
    if (!gestion) throw noEncontrado('Gestion no encontrada');
    if (req.usuario.rol === 'Asesor' && gestion.idusuario !== req.usuario.id) {
      throw noEncontrado('Gestion no encontrada');
    }

    const actual = await q(
      `SELECT cuenta, moneda, deudatotal, interes, cancelaciondeuda, diasmora, fechacastigo,
              fecha_ultimo_pago, monto_ultimo_pago
       FROM cuenta_gestion WHERE idcuenta = $1`,
      [gestion.idcuenta]
    );

    res.json({ gestion, actual: actual[0] ?? null });
  })
);

/** Resumen por telefono de una cuenta: contadores CD/CI/NC/INV de la Ficha. */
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
