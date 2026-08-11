import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, conflicto, noEncontrado } from '../lib/http.js';
import { Filtros, comoArreglo, construirCursor, leerPaginacion } from '../lib/sql.js';
import { lectura, operacion, administracion } from '../middleware/auth.js';

const router = Router();

// Minutos que dura el bloqueo de la Ficha antes de caducar solo.
const MINUTOS_BLOQUEO = 15;

const SELECT_CUENTA = `
  SELECT cg.idcuenta, cg.idproducto, cg.idbase, cg.identificacion, cg.cuenta,
         cg.tipodocumento, cg.nombrecompleto, cg.producto_nombre, cg.subproducto,
         cg.moneda, cg.deudatotal, cg.interes, cg.cancelaciondeuda,
         cg.diasmora, cg.fechacastigo,
         cg.total_gestiones, cg.fecha_ultima_gestion, cg.fecha_mejor_gestion,
         cg.fecha_ultimo_pago, cg.monto_ultimo_pago,
         cg.idacuerdo_vigente, cg.idpersona, cg.estado,
         p.nombre AS producto,
         tu.resultado AS ultima_gestion,
         tm.resultado AS mejor_gestion,
         asg.idusuario AS idagente,
         pu.nombre_completo AS agente
  FROM cuenta_gestion cg
  JOIN productos p ON p.idproducto = cg.idproducto
  LEFT JOIN tipificacion tu ON tu.idtipificacion = cg.idtipificacion_ultima
  LEFT JOIN tipificacion tm ON tm.idtipificacion = cg.idtipificacion_mejor
  LEFT JOIN asignacion asg ON asg.idcuenta = cg.idcuenta AND asg.vigente
  LEFT JOIN perfiles_usuario pu ON pu.id = asg.idusuario
`;

/**
 * GET /api/cuentas
 *
 * Pantalla Clientes. Filtros: idproducto (repetible), identificacion, cuenta,
 * nombre, estado, idusuario (agente asignado).
 */
router.get(
  '/cuentas',
  lectura,
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();

    const productos = comoArreglo(req.query.idproducto);
    if (productos) w.agregar('cg.idproducto = ANY($#::uuid[])', productos);

    w.agregarSi(req.query.identificacion, 'cg.identificacion = $#');
    w.agregarSi(req.query.cuenta, 'cg.cuenta = $#');
    // ILIKE '%...%' sobre nombrecompleto: lo resuelve el indice GIN trigram.
    w.agregarSi(req.query.nombre, 'cg.nombrecompleto ILIKE $#', (v) => `%${v}%`);
    w.agregarSi(req.query.estado, 'cg.estado = $#');
    w.agregarSi(req.query.idbase, 'cg.idbase = $#');

    // La cartera del agente ya acota la consulta: un Cobrador solo ve sus
    // cuentas asignadas, asi que no necesita anadir otro filtro para listar.
    if (req.usuario.rol === 'Cobrador') {
      w.agregar('asg.idusuario = $#', req.usuario.id);
    } else {
      w.agregarSi(req.query.idusuario, 'asg.idusuario = $#');

      if (w.vacio) {
        throw badRequest(
          'Indica al menos un filtro de busqueda (producto, identificacion, cuenta o nombre)'
        );
      }
    }

    if (cursor?.idcuenta) w.agregar('cg.idcuenta > $#', cursor.idcuenta);

    const { sql, params } = w.construir();
    params.push(limite);

    const filas = await q(
      `${SELECT_CUENTA} ${sql} ORDER BY cg.idcuenta LIMIT $${params.length}`,
      params
    );

    res.json({ datos: filas, cursor: construirCursor(filas, limite, ['idcuenta']) });
  })
);

router.get(
  '/cuentas/:idcuenta',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(`${SELECT_CUENTA} WHERE cg.idcuenta = $1`, [req.params.idcuenta]);
    if (!filas[0]) throw noEncontrado('Cuenta no encontrada');
    res.json(filas[0]);
  })
);

/**
 * GET /api/ficha/:idcuenta
 *
 * Todo lo que la Ficha de Gestion necesita para pintarse, en una sola
 * respuesta: datos del deudor, cuentas del mismo deudor, campanas, acuerdos
 * vigentes, pagos, cancelaciones y retiros. Evita las ocho peticiones que
 * haria el cliente si cada panel pidiera lo suyo.
 */
router.get(
  '/ficha/:idcuenta',
  lectura,
  asyncHandler(async (req, res) => {
    const cuenta = (await q(`${SELECT_CUENTA} WHERE cg.idcuenta = $1`, [req.params.idcuenta]))[0];
    if (!cuenta) throw noEncontrado('Cuenta no encontrada');

    const [persona, cuentasDelDeudor, campanas, acuerdosVigentes, pagos, retiros, historialAcuerdos] =
      await Promise.all([
        // Datos personales: se leen del cargue crudo, que es donde viven los
        // campos dinamicos de la plantilla.
        cuenta.idpersona
          ? q(
              `SELECT p.tipodocumento, p.identificacion, p.nombrecompleto, p.nombre, p.apellido,
                      p.fechanacimiento, p.edad, p.estadocivil, p.correo, p.direccion,
                      p.departamento, p.provincia, p.distrito, p.profesion, p.sueldo
               FROM personas p WHERE p.idpersona = $1`,
              [cuenta.idpersona]
            )
          : Promise.resolve([]),
        q(
          `SELECT idcuenta, cuenta, producto_nombre AS producto, moneda, deudatotal,
                  diasmora, fechacastigo, interes, fecha_ultimo_pago, monto_ultimo_pago
           FROM cuenta_gestion
           WHERE identificacion = $1 AND estado = 'activo'
           ORDER BY cuenta`,
          [cuenta.identificacion]
        ),
        q(
          `SELECT c.idcampana, c.cuenta, c.porcentaje, c.montocampana, c.detalle,
                  c.campanadatofecha1 AS fecha_inicio, c.campanadatofecha2 AS fecha_fin
           FROM campanas c
           WHERE c.identificacion = $1 AND c.estado = 'activo'
           ORDER BY c.fechacreacion DESC LIMIT 50`,
          [cuenta.identificacion]
        ),
        q(
          `SELECT a.idacuerdo, a.tipo, a.cuenta, a.montonegociado, a.cantidadcuotas,
                  a.fechacompromiso, a.estadoacuerdo, a.fechacreacion,
                  t.resultado AS tipificacion,
                  COUNT(*) FILTER (WHERE c.estadocuota = 'Pagado')  AS cuotas_pagadas,
                  COUNT(*) FILTER (WHERE c.estadocuota = 'Vencida') AS cuotas_vencidas,
                  MIN(c.fechacompromiso) FILTER (WHERE c.estadocuota IN ('Pendiente','Parcial')) AS proxima_cuota
           FROM acuerdo a
           JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
           LEFT JOIN acuerdo_cuota c ON c.idacuerdo = a.idacuerdo AND c.estado = 'activo'
           WHERE a.idcuenta = $1 AND a.estado = 'activo'
             AND a.estadoacuerdo IN ('Creado','Aprobado','Aprobado por Excepcion','Aprobado Interno')
           GROUP BY a.idacuerdo, t.resultado
           ORDER BY a.fechacreacion DESC`,
          [req.params.idcuenta]
        ),
        q(
          `SELECT idpago, cuenta, fechapago, montopago
           FROM pagos WHERE identificacion = $1 AND estado = 'activo'
           ORDER BY fechapago DESC LIMIT 50`,
          [cuenta.identificacion]
        ),
        q(
          `SELECT r.idretiro, rt.nombre AS tipo_retiro, r.valor, r.motivo, r.fechacreacion
           FROM retiro r
           JOIN retiro_tipo rt ON rt.idretirotipo = r.idretirotipo
           WHERE r.estado = 'activo'
             AND r.valor::text IN (SELECT cuenta FROM cuenta_gestion WHERE identificacion = $1)
           ORDER BY r.fechacreacion DESC LIMIT 50`,
          [cuenta.identificacion]
        ),
        q(
          `SELECT a.idacuerdo, a.cuenta, a.tipo, a.telefono, a.montonegociado,
                  a.cantidadcuotas, a.fechacreacion, a.estadoacuerdo,
                  t.resultado AS tipificacion,
                  pu.nombre_completo AS agente
           FROM acuerdo a
           JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
           JOIN perfiles_usuario pu ON pu.id = a.idusuario
           WHERE a.identificacion = $1
             AND a.estadoacuerdo IN ('Cumplido','Incumplido','No Aprobado','Eliminado')
           ORDER BY a.fechacreacion DESC LIMIT 50`,
          [cuenta.identificacion]
        ),
      ]);

    res.json({
      cuenta,
      persona: persona[0] ?? null,
      cuentasDelDeudor,
      campanas,
      acuerdosVigentes,
      pagos,
      retiros,
      historialAcuerdos,
    });
  })
);

/**
 * Bloqueo de exclusividad de la Ficha.
 *
 * Sustituye al heartbeat en localStorage, que solo funcionaba dentro de un
 * mismo navegador: con 200 agentes nada impedia que dos personas gestionaran
 * la misma cuenta a la vez.
 */
router.post(
  '/ficha/:idcuenta/bloqueo',
  operacion,
  asyncHandler(async (req, res) => {
    const resultado = await enTransaccion(async (client) => {
      // Un bloqueo caducado no estorba a nadie.
      await client.query('DELETE FROM ficha_bloqueo WHERE expira_en < NOW()');

      const insertado = await client.query(
        `INSERT INTO ficha_bloqueo (idcuenta, idusuario, token, expira_en)
         VALUES ($1, $2, gen_random_uuid(), NOW() + ($3 || ' minutes')::interval)
         ON CONFLICT (idcuenta) DO UPDATE
           SET idusuario = EXCLUDED.idusuario,
               token = EXCLUDED.token,
               expira_en = EXCLUDED.expira_en
           WHERE ficha_bloqueo.idusuario = EXCLUDED.idusuario
         RETURNING token, expira_en`,
        [req.params.idcuenta, req.usuario.id, MINUTOS_BLOQUEO]
      );

      if (insertado.rows[0]) return { ...insertado.rows[0], propio: true };

      // El ON CONFLICT no actualizo: la tiene otro agente.
      const duenio = await client.query(
        `SELECT pu.nombre_completo, b.expira_en
         FROM ficha_bloqueo b JOIN perfiles_usuario pu ON pu.id = b.idusuario
         WHERE b.idcuenta = $1`,
        [req.params.idcuenta]
      );
      return { propio: false, ocupadaPor: duenio.rows[0] ?? null };
    });

    if (!resultado.propio) {
      throw conflicto(
        `La ficha ya esta abierta por ${resultado.ocupadaPor?.nombre_completo ?? 'otro agente'}`,
        resultado.ocupadaPor
      );
    }

    res.json(resultado);
  })
);

/** Renueva el bloqueo mientras el agente sigue trabajando. */
router.put(
  '/ficha/:idcuenta/bloqueo',
  operacion,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `UPDATE ficha_bloqueo
       SET expira_en = NOW() + ($1 || ' minutes')::interval
       WHERE idcuenta = $2 AND idusuario = $3
       RETURNING expira_en`,
      [MINUTOS_BLOQUEO, req.params.idcuenta, req.usuario.id]
    );
    if (!filas[0]) throw conflicto('El bloqueo ya no es tuyo');
    res.json(filas[0]);
  })
);

router.delete(
  '/ficha/:idcuenta/bloqueo',
  operacion,
  asyncHandler(async (req, res) => {
    await q('DELETE FROM ficha_bloqueo WHERE idcuenta = $1 AND idusuario = $2', [
      req.params.idcuenta,
      req.usuario.id,
    ]);
    res.json({ success: true });
  })
);

// =====================================================
// ASIGNACION DE CARTERA
// =====================================================
router.post(
  '/asignaciones',
  administracion,
  asyncHandler(async (req, res) => {
    const { idcuentas, idusuario, motivo } = req.body ?? {};
    if (!Array.isArray(idcuentas) || idcuentas.length === 0 || !idusuario) {
      throw badRequest('idcuentas (arreglo) e idusuario son obligatorios');
    }

    const asignadas = await enTransaccion(async (client) => {
      // Cerrar la asignacion vigente anterior de esas cuentas.
      await client.query(
        `UPDATE asignacion SET vigente = false, fechafin = NOW()
         WHERE idcuenta = ANY($1::uuid[]) AND vigente`,
        [idcuentas]
      );

      const insertadas = await client.query(
        `INSERT INTO asignacion (idcuenta, idusuario, motivo, idusuarioasigna)
         SELECT c, $2, $3, $4 FROM UNNEST($1::uuid[]) AS c`,
        [idcuentas, idusuario, motivo ?? null, req.usuario.id]
      );
      return insertadas.rowCount;
    });

    res.json({ success: true, asignadas });
  })
);

export default router;
