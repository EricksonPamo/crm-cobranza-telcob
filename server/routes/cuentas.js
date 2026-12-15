import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, conflicto, noEncontrado, prohibido } from '../lib/http.js';
import { leerConfigProducto } from '../lib/producto.js';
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
         pu.nombre_completo AS agente,
         COALESCE(ac.acuerdos, '[]'::json) AS acuerdos
  FROM cuenta_gestion cg
  JOIN productos p ON p.idproducto = cg.idproducto
  LEFT JOIN tipificacion tu ON tu.idtipificacion = cg.idtipificacion_ultima
  LEFT JOIN tipificacion tm ON tm.idtipificacion = cg.idtipificacion_mejor
  LEFT JOIN asignacion asg ON asg.idcuenta = cg.idcuenta AND asg.vigente
  LEFT JOIN perfiles_usuario pu ON pu.id = asg.idusuario
  -- Ultimos acuerdos de la cuenta para la tarjeta de Clientes (el vigente primero).
  LEFT JOIN LATERAL (
    SELECT json_agg(x ORDER BY x.vigente DESC, x.fechacreacion DESC) AS acuerdos
    FROM (
      SELECT a.idacuerdo, a.tipo, a.estadoacuerdo, tt.codtipotipificacion,
             tt.nombre AS tipo_acuerdo, t.resultado AS tipificacion,
             a.montonegociado, a.cantidadcuotas, a.moneda, a.fechacreacion,
             a.idacuerdo = cg.idacuerdo_vigente AS vigente
      FROM acuerdo a
      JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
      JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
      WHERE a.idcuenta = cg.idcuenta AND a.estado = 'activo'
      ORDER BY a.idacuerdo = cg.idacuerdo_vigente DESC, a.fechacreacion DESC
      LIMIT 5
    ) x
  ) ac ON true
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
    // Telefono: cualquier numero cargado para el deudor.
    w.agregarSi(
      req.query.telefono,
      `cg.identificacion IN (
         SELECT pt.identificacion FROM telefonos t
         JOIN personas_telefono pt ON pt.idtelefono = t.idtelefono AND pt.estado = 'activo'
         WHERE t.telefono = $# AND t.estado = 'activo')`
    );
    w.agregarSi(req.query.idbase, 'cg.idbase = $#');

    // La cartera del agente ya acota la consulta: un Asesor solo ve sus
    // cuentas asignadas, asi que no necesita anadir otro filtro para listar.
    if (req.usuario.rol === 'Asesor') {
      w.agregar('asg.idusuario = $#', req.usuario.id);
    } else {
      w.agregarSi(req.query.idusuario, 'asg.idusuario = $#');

      // El estado no acota: la pantalla lo envia siempre.
      if (w.vacio) {
        throw badRequest(
          'Indica al menos un filtro de busqueda (producto, identificacion, cuenta, nombre o telefono)'
        );
      }
    }

    w.agregarSi(req.query.estado, 'cg.estado = $#');

    // Solo cuentas cuyo cargue de personas sigue activo: un cargue
    // reemplazado deja de alimentar la busqueda.
    w.agregar(
      `(cg.idcargue IS NULL OR EXISTS (
         SELECT 1 FROM cargues cr WHERE cr.idcargue = cg.idcargue AND cr.estado = 'activo'))`
    );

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
 * Campos de la plantilla (producto_homologacion) que la Ficha muestra para
 * un tipo de cargue, con su bloque (ficha_tipo_dato) y grupo (ficha_segmento).
 * Un campo sin tipo de dato asignado, o marcado como no visible, no se pinta.
 */
async function camposFicha(idproducto, nombreTipoCargue) {
  return q(
    `SELECT ph.nombrecolumna AS campo,
            COALESCE(NULLIF(ph.nombrealiasorigen, ''), ph.nombrecampoorigen, ph.nombrecolumna) AS etiqueta,
            ph.tipodato,
            ftd.nombre AS bloque,
            fs.nombre AS grupo,
            COALESCE(fs.ordenvisualizacion, 99) AS orden_grupo,
            COALESCE(ph.ordenvisualizacion, 999) AS orden
     FROM producto_homologacion ph
     JOIN cargue_tipo ct ON ct.idtipocargue = ph.idtipocargue
     JOIN ficha_tipo_dato ftd ON ftd.idtipodatoficha = ph.idtipodatoficha
     LEFT JOIN ficha_segmento fs ON fs.idsegmentoficha = ph.idsegmentoficha
     WHERE ph.idproducto = $1 AND LOWER(ct.nombre) = LOWER($2)
       AND ph.estado = 'activo' AND COALESCE(ph.esvisible, true)
     ORDER BY orden_grupo, orden, etiqueta`,
    [idproducto, nombreTipoCargue]
  );
}

/**
 * GET /api/ficha/:idcuenta
 *
 * Todo lo que la Ficha de Gestion necesita para pintarse, en una sola
 * respuesta: cuenta, configuracion del producto, datos personales agrupados
 * segun la plantilla, cuentas del deudor, campanas, acuerdos vigentes,
 * pagos, cancelaciones, retiros e historial de acuerdos.
 *
 * Solo se leen cargues activos: los datos de cargues reemplazados no
 * aparecen aunque sigan en la base.
 */
router.get(
  '/ficha/:idcuenta',
  lectura,
  asyncHandler(async (req, res) => {
    const cuenta = (await q(`${SELECT_CUENTA} WHERE cg.idcuenta = $1`, [req.params.idcuenta]))[0];
    if (!cuenta) throw noEncontrado('Cuenta no encontrada');

    // Un agente solo abre fichas de su cartera, salvo los clientes de una tarea
    // activa que tiene asignada, mientras dure la ventana de la tarea.
    if (req.usuario.rol === 'Asesor' && cuenta.idagente && cuenta.idagente !== req.usuario.id) {
      const enTarea = await q(
        `SELECT 1
         FROM tarea t
         JOIN tarea_usuario tu ON tu.idtarea = t.idtarea AND tu.idusuario = $1
         JOIN tarea_detalle td ON td.idtarea = t.idtarea AND td.identificacion = $2
         WHERE t.idbase = $3 AND t.estado = 'activo' AND NOW() BETWEEN t.fechainicio AND t.fechafin
         LIMIT 1`,
        [req.usuario.id, cuenta.identificacion, cuenta.idbase]
      );
      if (!enTarea[0]) throw prohibido('Esta cuenta no esta asignada a tu cartera');
    }

    const { idproducto, identificacion } = cuenta;

    const [
      config, persona, camposPersona, camposCampana, cuentasDelDeudor, campanas,
      acuerdosVigentes, pagos, cancelaciones, retiros, historialAcuerdos,
    ] = await Promise.all([
      leerConfigProducto(idproducto),
      cuenta.idpersona
        ? q('SELECT * FROM personas WHERE idpersona = $1', [cuenta.idpersona])
        : Promise.resolve([]),
      camposFicha(idproducto, 'Persona'),
      camposFicha(idproducto, 'Campana'),
      // Todas las cuentas activas del deudor en el producto, con la fila
      // cruda del cargue para las columnas que configura la plantilla.
      q(
        `SELECT cg.idcuenta, cg.cuenta, cg.producto_nombre AS producto, cg.subproducto,
                cg.moneda, cg.deudatotal, cg.diasmora, cg.fechacastigo, cg.interes,
                cg.cancelaciondeuda, cg.fecha_ultimo_pago, cg.monto_ultimo_pago,
                cg.idacuerdo_vigente,
                to_jsonb(p) - 'idcargue' - 'idusuario' AS datos
         FROM cuenta_gestion cg
         LEFT JOIN personas p ON p.idpersona = cg.idpersona
         WHERE cg.identificacion = $1 AND cg.idproducto = $2 AND cg.estado = 'activo'
         ORDER BY cg.cuenta`,
        [identificacion, idproducto]
      ),
      // Campanas de cargues activos del mismo producto, relacionadas por cuenta.
      q(
        `SELECT c.idcampana, c.cuenta, c.porcentaje, c.montocampana, c.detalle,
                c.campanadatofecha1 AS fecha_inicio, c.campanadatofecha2 AS fecha_fin,
                to_jsonb(c) - 'idcargue' - 'idusuario' AS datos
         FROM campanas c
         JOIN cargues cr ON cr.idcargue = c.idcargue AND cr.estado = 'activo'
         JOIN bases b ON b.idbase = cr.idbase AND b.idproducto = $2
         WHERE c.identificacion = $1 AND c.estado = 'activo'
         ORDER BY c.cuenta, c.fechacreacion DESC`,
        [identificacion, idproducto]
      ),
      q(
        `SELECT a.idacuerdo, a.tipo, a.idcuenta, a.cuenta, a.telefono, a.moneda,
                a.montonegociado, a.cantidadcuotas, a.fechacompromiso,
                a.estadoacuerdo, a.fechacreacion, a.idtipificacion,
                t.resultado AS tipificacion, tt.nombre AS tipo_tipificacion,
                COUNT(c.idcuota) FILTER (WHERE c.estadocuota NOT IN ('Reprogramada','Anulada'))::int AS cuotas_total,
                COUNT(c.idcuota) FILTER (WHERE c.estadocuota = 'Pagado')::int AS cuotas_pagadas,
                COUNT(c.idcuota) FILTER (
                  WHERE c.estadocuota IN ('Pendiente','Parcial','Vencida') AND c.fechacompromiso < CURRENT_DATE
                )::int AS cuotas_vencidas,
                MIN(c.fechacompromiso) FILTER (WHERE c.estadocuota IN ('Pendiente','Parcial','Vencida')) AS proxima_cuota,
                COALESCE(SUM(c.montopagado) FILTER (WHERE c.estadocuota NOT IN ('Reprogramada','Anulada')), 0) AS monto_pagado
         FROM acuerdo a
         JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
         LEFT JOIN acuerdo_cuota c ON c.idacuerdo = a.idacuerdo AND c.estado = 'activo'
         WHERE a.identificacion = $1 AND a.idproducto = $2 AND a.estado = 'activo'
           AND a.estadoacuerdo IN ('Creado','Aprobado','Aprobado por Excepcion','Aprobado Interno')
         GROUP BY a.idacuerdo, t.resultado, tt.nombre
         ORDER BY a.fechacreacion DESC`,
        [identificacion, idproducto]
      ),
      // Historico de pagos: solo de cargues de pago activos.
      q(
        `SELECT pg.idpago, pg.cuenta, pg.producto, pg.fechapago, pg.moneda, pg.montopago
         FROM pagos pg
         JOIN cargues cr ON cr.idcargue = pg.idcargue AND cr.estado = 'activo'
         JOIN bases b ON b.idbase = cr.idbase AND b.idproducto = $2
         WHERE pg.identificacion = $1 AND pg.estado = 'activo'
         ORDER BY pg.fechapago DESC
         LIMIT 200`,
        [identificacion, idproducto]
      ),
      // Cuentas canceladas: dadas de baja en cartera o con acuerdo cumplido.
      q(
        `SELECT cg.idcuenta, cg.cuenta, cg.producto_nombre AS producto, cg.moneda,
                cg.deudatotal, cg.cancelaciondeuda, cg.fecha_ultimo_pago, cg.monto_ultimo_pago,
                CASE WHEN cg.estado = 'inactivo' THEN 'Cancelada'
                     ELSE 'Acuerdo cumplido' END AS motivo,
                COALESCE(cg.fechamodificacion, cg.fechacreacion) AS fecha
         FROM cuenta_gestion cg
         WHERE cg.identificacion = $1 AND cg.idproducto = $2
           AND (cg.estado = 'inactivo'
                OR EXISTS (SELECT 1 FROM acuerdo a
                           WHERE a.idcuenta = cg.idcuenta AND a.estado = 'activo'
                             AND a.estadoacuerdo IN ('Cumplido','Cancelado')))
         ORDER BY cg.cuenta`,
        [identificacion, idproducto]
      ),
      // Retiros: cuentas, telefonos o correos del deudor retirados de gestion.
      q(
        `SELECT r.idretiro, rt.nombre AS tipo_retiro, r.valor, r.motivo, r.fechacreacion
         FROM retiro r
         JOIN retiro_tipo rt ON rt.idretirotipo = r.idretirotipo
         WHERE r.estado = 'activo'
           AND (r.valor = $1
                OR r.valor IN (SELECT cuenta FROM cuenta_gestion WHERE identificacion = $1)
                OR r.valor IN (SELECT t.telefono FROM personas_telefono pt
                               JOIN telefonos t ON t.idtelefono = pt.idtelefono
                               WHERE pt.identificacion = $1))
         ORDER BY r.fechacreacion DESC
         LIMIT 100`,
        [identificacion]
      ),
      q(
        `SELECT a.idacuerdo, a.idcuenta, a.cuenta, a.tipo, a.telefono, a.montonegociado,
                a.cantidadcuotas, a.fechacreacion, a.estadoacuerdo, a.estado_vigente_previo,
                t.resultado AS tipificacion, tt.nombre AS tipo_tipificacion,
                pu.nombre_completo AS agente
         FROM acuerdo a
         JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
         JOIN perfiles_usuario pu ON pu.id = a.idusuario
         WHERE a.identificacion = $1 AND a.idproducto = $2 AND a.estado = 'activo'
         ORDER BY a.fechacreacion DESC
         LIMIT 100`,
        [identificacion, idproducto]
      ),
    ]);

    // Datos personales: valores de la fila del cargue, agrupados segun la
    // plantilla. Los campos sin valor se omiten.
    const filaPersona = persona[0] ?? {};
    const datosPersonales = camposPersona
      .filter((c) => (c.bloque ?? '').toUpperCase() === 'DATOS PERSONALES')
      .map((c) => ({ grupo: c.grupo ?? 'Contacto', etiqueta: c.etiqueta, campo: c.campo, valor: filaPersona[c.campo] ?? null }))
      .filter((d) => d.valor !== null && d.valor !== '');

    const columnas = (bloque, lista) =>
      lista
        .filter((c) => (c.bloque ?? '').toUpperCase() === bloque)
        .map((c) => ({ campo: c.campo, etiqueta: c.etiqueta, tipodato: c.tipodato }));

    res.json({
      cuenta,
      config,
      persona: persona[0]
        ? {
            tipodocumento: filaPersona.tipodocumento,
            identificacion: filaPersona.identificacion,
            nombrecompleto: filaPersona.nombrecompleto,
            nombre: filaPersona.nombre,
            apellido: filaPersona.apellido,
            fechanacimiento: filaPersona.fechanacimiento,
            edad: filaPersona.edad,
            estadocivil: filaPersona.estadocivil,
            correo: filaPersona.correo,
            direccion: filaPersona.direccion,
            departamento: filaPersona.departamento,
            provincia: filaPersona.provincia,
            distrito: filaPersona.distrito,
            profesion: filaPersona.profesion,
            sueldo: filaPersona.sueldo,
          }
        : null,
      datosPersonales,
      columnasCuenta: columnas('CUENTAS', camposPersona),
      columnasCampana: columnas('CAMPANA', camposCampana),
      cuentasDelDeudor,
      campanas,
      acuerdosVigentes,
      pagos,
      cancelaciones,
      retiros,
      historialAcuerdos,
    });
  })
);

/**
 * GET /api/ficha/:idcuenta/catalogos
 *
 * Tipificaciones que el agente puede usar en esta cuenta, ya agrupadas por
 * tipo (CD, CI, NC, PP, CV, PA) y con sus reglas: razones de no pago,
 * relacionados, limites de acuerdo y adjuntos. Solo los tipos habilitados y
 * visibles en la Ficha para el producto, y solo tipificaciones visibles.
 */
router.get(
  '/ficha/:idcuenta/catalogos',
  lectura,
  asyncHandler(async (req, res) => {
    const cuenta = (await q('SELECT idproducto FROM cuenta_gestion WHERE idcuenta = $1', [req.params.idcuenta]))[0];
    if (!cuenta) throw noEncontrado('Cuenta no encontrada');

    const tipificaciones = await q(
      `SELECT t.idtipificacion, t.idcanalcomunicacion, cc.nombre AS canal,
              t.codaccion, t.accion, t.codresultado, t.resultado, t.peso,
              t.destacado = 'si' AS destacado, t.tienerazonnopago, t.mostrarvinculo,
              tt.idtipotipificacion, tt.codtipotipificacion, tt.nombre AS tipo,
              cfg.maxcuotas, cfg.montomin_activo, cfg.montomin_comparador, cfg.montomin_porcentaje,
              cfg.montomax_activo, cfg.montomax_comparador, cfg.montomax_porcentaje,
              COALESCE(cfg.permite_adjunto, true) AS permite_adjunto,
              COALESCE(cfg.adjunto_obligatorio, false) AS adjunto_obligatorio,
              COALESCE((SELECT json_agg(json_build_object('id', r.idrazonnopago, 'nombre', r.nombre) ORDER BY r.nombre)
                        FROM tipificacion_razonnopago tr
                        JOIN razon_nopago r ON r.idrazonnopago = tr.idrazonnopago AND r.estado = 'activo'
                        WHERE tr.idtipificacion = t.idtipificacion AND tr.estado = 'activo'), '[]') AS razones,
              COALESCE((SELECT json_agg(json_build_object('id', v.idvinculo, 'nombre', v.nombre) ORDER BY v.nombre)
                        FROM tipificacion_vinculo tv
                        JOIN vinculo v ON v.idvinculo = tv.idvinculo AND v.estado = 'activo'
                        WHERE tv.idtipificacion = t.idtipificacion AND tv.estado = 'activo'), '[]') AS vinculos
       FROM tipificacion t
       JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
       JOIN canal_comunicacion cc ON cc.idcanalcomunicacion = t.idcanalcomunicacion
       JOIN producto_tipificacion pt
         ON pt.idtipificacion = tt.idtipotipificacion AND pt.idproducto = $1
        AND pt.estado = 'activo' AND pt.mostrarficha
       LEFT JOIN tipificacion_config cfg ON cfg.idtipificacion = t.idtipificacion
       WHERE t.estado = 'activo' AND COALESCE(t.mostrarweb, 'si') = 'si'
         AND (t.idproducto IS NULL OR t.idproducto = $1)
       ORDER BY tt.nombre, t.peso DESC, t.resultado`,
      [cuenta.idproducto]
    );

    const porTipo = {};
    for (const t of tipificaciones) (porTipo[t.codtipotipificacion] ??= []).push(t);

    res.json({ tipificaciones, porTipo, config: await leerConfigProducto(cuenta.idproducto) });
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

      // Tope de fichas abiertas por usuario, configurable por producto.
      // Serializa al usuario consigo mismo para que dos pestanas abiertas a
      // la vez no superen el limite entre las dos.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [req.usuario.id]);
      const producto = await client.query('SELECT idproducto FROM cuenta_gestion WHERE idcuenta = $1', [
        req.params.idcuenta,
      ]);
      if (!producto.rows[0]) throw noEncontrado('Cuenta no encontrada');
      const { max_fichas_abiertas: maximo } = await leerConfigProducto(producto.rows[0].idproducto, client);

      const abiertas = await client.query(
        `SELECT b.idcuenta, cg.cuenta, cg.identificacion, cg.nombrecompleto, b.fechacreacion
         FROM ficha_bloqueo b JOIN cuenta_gestion cg ON cg.idcuenta = b.idcuenta
         WHERE b.idusuario = $1 AND b.idcuenta <> $2
         ORDER BY b.fechacreacion`,
        [req.usuario.id, req.params.idcuenta]
      );
      if (abiertas.rowCount >= maximo) {
        return { propio: false, limite: true, maximo, abiertas: abiertas.rows };
      }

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

    if (resultado.limite) {
      throw conflicto(
        `Ya tienes ${resultado.abiertas.length} ficha(s) abierta(s); el maximo es ${resultado.maximo}. Cierra o libera una para continuar.`,
        { motivo: 'limite_fichas', maximo: resultado.maximo, abiertas: resultado.abiertas }
      );
    }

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

/** Fichas que el usuario tiene abiertas ahora (para el aviso de "liberar ficha"). */
router.get(
  '/fichas-abiertas',
  operacion,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT b.idcuenta, cg.cuenta, cg.identificacion, cg.nombrecompleto,
                cg.producto_nombre AS producto, b.fechacreacion, b.expira_en
         FROM ficha_bloqueo b JOIN cuenta_gestion cg ON cg.idcuenta = b.idcuenta
         WHERE b.idusuario = $1 AND b.expira_en > NOW()
         ORDER BY b.fechacreacion`,
        [req.usuario.id]
      )
    );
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
