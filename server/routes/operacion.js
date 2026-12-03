import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { Filtros, comoArreglo, construirCursor, leerPaginacion } from '../lib/sql.js';
import { lectura, operacion, administracion } from '../middleware/auth.js';

// Agenda, cola de gestion y dashboard.
const router = Router();

// Minutos que un registro queda reservado para un agente antes de volver a la cola.
const MINUTOS_RESERVA = 20;

// =====================================================
// AGENDA
// =====================================================
const SELECT_AGENDA = `
  SELECT ag.idagenda, ag.idcuenta, ag.identificacion, ag.nombrecompleto,
         ag.idusuario, ag.fechaagenda, ag.horaagenda, ag.motivo,
         ag.observacion, ag.estadoagenda, ag.fechacreacion,
         pu.nombre_completo AS asesor,
         cg.cuenta, cg.producto_nombre AS producto
  FROM agenda ag
  JOIN perfiles_usuario pu ON pu.id = ag.idusuario
  JOIN cuenta_gestion cg ON cg.idcuenta = ag.idcuenta
`;

router.get(
  '/agenda',
  lectura,
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();
    w.agregar("ag.estado = 'activo'");

    w.agregarSi(req.query.desde, 'ag.fechaagenda >= $#');
    w.agregarSi(req.query.hasta, 'ag.fechaagenda <= $#');
    w.agregarSi(req.query.estadoagenda, 'ag.estadoagenda = $#');
    w.agregarSi(req.query.motivo, 'ag.motivo = $#');
    w.agregarSi(req.query.idcuenta, 'ag.idcuenta = $#');
    w.agregarSi(req.query.identificacion, 'ag.identificacion = $#');

    // Un agente solo ve su propia agenda.
    if (req.usuario.rol === 'Cobrador') {
      w.agregar('ag.idusuario = $#', req.usuario.id);
    } else {
      w.agregarSi(req.query.idusuario, 'ag.idusuario = $#');
    }

    if (!req.query.desde && !req.query.hasta && !req.query.idcuenta) {
      throw badRequest('Indica un rango de fechas o una cuenta');
    }

    if (cursor?.fechaagenda && cursor?.idagenda) {
      w.agregar('(ag.fechaagenda, ag.idagenda) > ($#, $#)', cursor.fechaagenda, cursor.idagenda);
    }

    const { sql, params } = w.construir();
    params.push(limite);

    const filas = await q(
      `${SELECT_AGENDA} ${sql}
       ORDER BY ag.fechaagenda, ag.horaagenda, ag.idagenda
       LIMIT $${params.length}`,
      params
    );

    res.json({ datos: filas, cursor: construirCursor(filas, limite, ['fechaagenda', 'idagenda']) });
  })
);

router.post(
  '/agenda',
  operacion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.idcuenta || !d.fechaagenda || !d.horaagenda || !d.motivo) {
      throw badRequest('idcuenta, fechaagenda, horaagenda y motivo son obligatorios');
    }

    const filas = await q(
      `INSERT INTO agenda
         (idcuenta, identificacion, nombrecompleto, idusuario, fechaagenda,
          horaagenda, motivo, observacion, idgestionorigen)
       SELECT cg.idcuenta, cg.identificacion, cg.nombrecompleto, $2, $3, $4, $5, $6, $7
       FROM cuenta_gestion cg WHERE cg.idcuenta = $1
       RETURNING *`,
      [
        d.idcuenta, d.idusuario ?? req.usuario.id, d.fechaagenda, d.horaagenda,
        d.motivo, d.observacion ?? null, d.idgestionorigen ?? null,
      ]
    );
    if (!filas[0]) throw noEncontrado('Cuenta no encontrada');
    res.status(201).json(filas[0]);
  })
);

router.put(
  '/agenda/:idagenda',
  operacion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const filas = await q(
      `UPDATE agenda SET
         fechaagenda = COALESCE($1, fechaagenda),
         horaagenda = COALESCE($2, horaagenda),
         motivo = COALESCE($3, motivo),
         observacion = COALESCE($4, observacion),
         estadoagenda = COALESCE($5, estadoagenda),
         fechamodificacion = NOW()
       WHERE idagenda = $6 RETURNING *`,
      [d.fechaagenda, d.horaagenda, d.motivo, d.observacion, d.estadoagenda, req.params.idagenda]
    );
    if (!filas[0]) throw noEncontrado('Agendamiento no encontrado');
    res.json(filas[0]);
  })
);

// =====================================================
// COLA DE GESTION
// =====================================================

/**
 * POST /api/cola/siguiente
 *
 * Entrega el siguiente registro a gestionar. FOR UPDATE SKIP LOCKED es lo que
 * permite que 200 agentes pidan a la vez sin bloquearse ni recibir la misma
 * cuenta: cada transaccion salta las filas que otra ya tomo.
 */
router.post(
  '/cola/siguiente',
  operacion,
  asyncHandler(async (req, res) => {
    const idproducto = req.body?.idproducto ?? null;

    const siguiente = await enTransaccion(async (client) => {
      // Devolver a la cola las reservas caducadas.
      await client.query(
        `UPDATE cola_gestion
         SET estadocola = 'pendiente', idusuarioreserva = NULL, reservado_hasta = NULL
         WHERE estadocola = 'reservado' AND reservado_hasta < NOW()`
      );

      const tomada = await client.query(
        `WITH candidata AS (
           SELECT idcola FROM cola_gestion
           WHERE estadocola = 'pendiente'
             AND disponible_desde <= NOW()
             AND ($1::uuid IS NULL OR idproducto = $1)
           ORDER BY prioridad, disponible_desde
           FOR UPDATE SKIP LOCKED
           LIMIT 1
         )
         UPDATE cola_gestion c
         SET estadocola = 'reservado',
             idusuarioreserva = $2,
             reservado_hasta = NOW() + ($3 || ' minutes')::interval,
             intentos = c.intentos + 1,
             fechamodificacion = NOW()
         FROM candidata
         WHERE c.idcola = candidata.idcola
         RETURNING c.idcola, c.idcuenta, c.prioridad, c.reservado_hasta`,
        [idproducto, req.usuario.id, MINUTOS_RESERVA]
      );

      return tomada.rows[0] ?? null;
    });

    if (!siguiente) return res.status(204).end();

    const cuenta = await q(
      `SELECT cg.idcuenta, cg.identificacion, cg.cuenta, cg.nombrecompleto,
              cg.producto_nombre AS producto, cg.moneda, cg.deudatotal, cg.diasmora
       FROM cuenta_gestion cg WHERE cg.idcuenta = $1`,
      [siguiente.idcuenta]
    );

    res.json({ ...siguiente, cuenta: cuenta[0] ?? null });
  })
);

/** Devuelve a la cola una cuenta reservada sin gestionar. */
router.post(
  '/cola/:idcola/liberar',
  operacion,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `UPDATE cola_gestion
       SET estadocola = 'pendiente', idusuarioreserva = NULL, reservado_hasta = NULL,
           disponible_desde = NOW() + interval '5 minutes', fechamodificacion = NOW()
       WHERE idcola = $1 AND idusuarioreserva = $2
       RETURNING idcola`,
      [req.params.idcola, req.usuario.id]
    );
    if (!filas[0]) throw noEncontrado('La reserva no existe o ya no es tuya');
    res.json({ success: true });
  })
);

/** Carga o recarga la cola a partir de las cuentas de un producto. */
router.post(
  '/cola/cargar',
  administracion,
  asyncHandler(async (req, res) => {
    const { idproducto, prioridad } = req.body ?? {};
    if (!idproducto) throw badRequest('idproducto es obligatorio');

    const filas = await q(
      `INSERT INTO cola_gestion (idcuenta, idproducto, prioridad)
       SELECT cg.idcuenta, cg.idproducto, $2
       FROM cuenta_gestion cg
       WHERE cg.idproducto = $1 AND cg.estado = 'activo'
       ON CONFLICT (idcuenta) DO UPDATE
         SET estadocola = 'pendiente',
             prioridad = EXCLUDED.prioridad,
             disponible_desde = NOW(),
             idusuarioreserva = NULL,
             reservado_hasta = NULL,
             fechamodificacion = NOW()
       RETURNING idcola`,
      [idproducto, prioridad ?? 100]
    );

    res.json({ success: true, encoladas: filas.length });
  })
);

// =====================================================
// DASHBOARD
// =====================================================

/**
 * Indicadores del dia. Lee metrica_agente_dia, el rollup que mantiene el
 * trigger de gestion, en vez de agregar sobre decenas de millones de filas.
 */
router.get(
  '/dashboard/resumen',
  lectura,
  asyncHandler(async (req, res) => {
    const desde = req.query.desde ?? new Date().toISOString().slice(0, 10);
    const hasta = req.query.hasta ?? desde;

    const w = new Filtros([desde, hasta]);
    w.condiciones.push('m.fecha BETWEEN $1 AND $2');

    const productos = comoArreglo(req.query.idproducto);
    if (productos) w.agregar('m.idproducto = ANY($#::uuid[])', productos);
    if (req.usuario.rol === 'Cobrador') w.agregar('m.idusuario = $#', req.usuario.id);

    const { sql, params } = w.construir();

    const [totales, porAgente, cartera, recupero] = await Promise.all([
      q(
        `SELECT COALESCE(SUM(m.gestiones), 0)::int          AS gestiones,
                COALESCE(SUM(m.contactos_directos), 0)::int AS contactos_directos,
                COALESCE(SUM(m.contactos_indirectos), 0)::int AS contactos_indirectos,
                COALESCE(SUM(m.no_contactos), 0)::int       AS no_contactos,
                COALESCE(SUM(m.promesas), 0)::int           AS promesas,
                COALESCE(SUM(m.acuerdos), 0)::int           AS acuerdos,
                COALESCE(SUM(m.monto_prometido), 0)         AS monto_prometido
         FROM metrica_agente_dia m ${sql}`,
        params
      ),
      q(
        `SELECT m.idusuario, pu.nombre_completo AS agente,
                SUM(m.gestiones)::int AS gestiones,
                SUM(m.contactos_directos)::int AS contactos_directos,
                SUM(m.acuerdos)::int AS acuerdos
         FROM metrica_agente_dia m
         JOIN perfiles_usuario pu ON pu.id = m.idusuario
         ${sql}
         GROUP BY m.idusuario, pu.nombre_completo
         ORDER BY gestiones DESC
         LIMIT 50`,
        params
      ),
      q(
        `SELECT COUNT(*)::int AS cuentas,
                COUNT(DISTINCT identificacion)::int AS clientes,
                COALESCE(SUM(deudatotal), 0) AS deuda_total,
                COALESCE(ARRAY_AGG(DISTINCT moneda) FILTER (WHERE moneda IS NOT NULL), '{}') AS monedas,
                COUNT(*) FILTER (WHERE idacuerdo_vigente IS NOT NULL)::int AS con_acuerdo,
                COUNT(*) FILTER (WHERE fecha_ultima_gestion IS NULL)::int AS sin_gestionar
         FROM cuenta_gestion
         WHERE estado = 'activo'
           AND ($1::uuid[] IS NULL OR idproducto = ANY($1::uuid[]))`,
        [productos]
      ),
      // Recuperado en el mes en curso frente al mismo tramo del mes anterior,
      // sobre la cartera activa. Pagos confirmados en cuotas mas pagos del
      // banco que no se concilian con ninguna cuota (asi no se cuentan dos veces).
      q(
        `WITH rangos AS (
           SELECT DATE_TRUNC('month', CURRENT_DATE)::date AS ini_act,
                  CURRENT_DATE AS fin_act,
                  (DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '1 month')::date AS ini_ant,
                  LEAST((CURRENT_DATE - INTERVAL '1 month')::date,
                        (DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '1 day')::date) AS fin_ant
         ), movimientos AS (
           SELECT cp.fechapago::date AS fecha, cp.monto
           FROM cuota_pago cp
           JOIN acuerdo a ON a.idacuerdo = cp.idacuerdo
           JOIN cuenta_gestion cg ON cg.idcuenta = a.idcuenta AND cg.estado = 'activo'
           WHERE cp.estado = 'activo'
             AND ($1::uuid[] IS NULL OR cg.idproducto = ANY($1::uuid[]))
           UNION ALL
           SELECT p.fechapago, p.montopago
           FROM pagos p
           WHERE p.estado = 'activo'
             AND NOT EXISTS (SELECT 1 FROM cuota_pago cp WHERE cp.idpago = p.idpago AND cp.estado = 'activo')
             AND EXISTS (SELECT 1 FROM cuenta_gestion cg
                         WHERE cg.identificacion = p.identificacion AND cg.cuenta = p.cuenta
                           AND cg.estado = 'activo'
                           AND ($1::uuid[] IS NULL OR cg.idproducto = ANY($1::uuid[])))
         )
         SELECT COALESCE(SUM(m.monto) FILTER (WHERE m.fecha BETWEEN r.ini_act AND r.fin_act), 0)::float AS mes_actual,
                COALESCE(SUM(m.monto) FILTER (WHERE m.fecha BETWEEN r.ini_ant AND r.fin_ant), 0)::float AS mes_anterior
         FROM rangos r LEFT JOIN movimientos m ON m.fecha BETWEEN r.ini_ant AND r.fin_act
         GROUP BY r.ini_act`,
        [productos]
      ),
    ]);

    res.json({
      periodo: { desde, hasta },
      totales: totales[0],
      porAgente,
      cartera: cartera[0],
      recupero: recupero[0] ?? { mes_actual: 0, mes_anterior: 0 },
    });
  })
);

export default router;
