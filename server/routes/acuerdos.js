import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, conflicto, noEncontrado, prohibido } from '../lib/http.js';
import { Filtros, comoArreglo, construirCursor, leerPaginacion } from '../lib/sql.js';
import { lectura, operacion } from '../middleware/auth.js';

const router = Router();

const SELECT_ACUERDO = `
  SELECT a.idacuerdo, a.idcuenta, a.tipo, a.idproducto, a.identificacion, a.cuenta,
         a.nombrecompleto, a.telefono, a.moneda, a.deudatotal,
         a.idtipificacion, a.montonegociado, a.cantidadcuotas, a.fechacompromiso,
         a.estadoacuerdo, a.comentario, a.idusuario, a.fechacreacion, a.estado,
         p.nombre AS producto,
         t.resultado AS tipificacion,
         tt.nombre AS tipo_contacto,
         pu.nombre_completo AS agente
  FROM acuerdo a
  JOIN productos p ON p.idproducto = a.idproducto
  JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
  JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
  JOIN perfiles_usuario pu ON pu.id = a.idusuario
`;

/** Listado comun de acuerdos y pre-acuerdos; `tipo` decide cual. */
function listarAcuerdos(tipo) {
  return asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();
    w.agregar('a.tipo = $#', tipo);
    w.agregar("a.estado = 'activo'");

    const productos = comoArreglo(req.query.idproducto);
    if (productos) w.agregar('a.idproducto = ANY($#::uuid[])', productos);

    w.agregarSi(req.query.identificacion, 'a.identificacion = $#');
    w.agregarSi(req.query.cuenta, 'a.cuenta = $#');
    w.agregarSi(req.query.nombre, 'a.nombrecompleto ILIKE $#', (v) => `%${v}%`);
    w.agregarSi(req.query.telefono, 'a.telefono = $#');
    w.agregarSi(req.query.estadoacuerdo, 'a.estadoacuerdo = $#');
    w.agregarSi(req.query.desde, 'a.fechacreacion >= $#');
    w.agregarSi(req.query.hasta, 'a.fechacreacion < ($#::date + 1)');

    if (req.usuario.rol === 'Cobrador') {
      w.agregar('a.idusuario = $#', req.usuario.id);
    } else {
      w.agregarSi(req.query.idusuario, 'a.idusuario = $#');
    }

    if (cursor?.fechacreacion && cursor?.idacuerdo) {
      w.agregar('(a.fechacreacion, a.idacuerdo) < ($#, $#)', cursor.fechacreacion, cursor.idacuerdo);
    }

    const { sql, params } = w.construir();
    params.push(limite);

    const filas = await q(
      `${SELECT_ACUERDO} ${sql}
       ORDER BY a.fechacreacion DESC, a.idacuerdo DESC
       LIMIT $${params.length}`,
      params
    );

    res.json({ datos: filas, cursor: construirCursor(filas, limite, ['fechacreacion', 'idacuerdo']) });
  });
}

router.get('/acuerdos', lectura, listarAcuerdos('acuerdo'));
router.get('/preacuerdos', lectura, listarAcuerdos('pre-acuerdo'));

router.get(
  '/acuerdos/:idacuerdo',
  lectura,
  asyncHandler(async (req, res) => {
    const acuerdo = (await q(`${SELECT_ACUERDO} WHERE a.idacuerdo = $1`, [req.params.idacuerdo]))[0];
    if (!acuerdo) throw noEncontrado('Acuerdo no encontrado');

    const [cuotas, adjuntos, historial] = await Promise.all([
      q(
        `SELECT c.*, COALESCE(json_agg(
                  json_build_object('nro', cp.nro, 'fechaPago', cp.fechapago, 'monto', cp.monto)
                  ORDER BY cp.nro
                ) FILTER (WHERE cp.idcuotapago IS NOT NULL), '[]') AS historial_pagos
         FROM acuerdo_cuota c
         LEFT JOIN cuota_pago cp ON cp.idcuota = c.idcuota AND cp.estado = 'activo'
         WHERE c.idacuerdo = $1 AND c.estado = 'activo'
         GROUP BY c.idcuota
         ORDER BY c.orden, c.numeroreprogramacion`,
        [req.params.idacuerdo]
      ),
      q(
        `SELECT idadjunto, tipodocumento, nombrearchivo, tipomime, tamanobytes, fechacreacion
         FROM acuerdo_adjunto WHERE idacuerdo = $1 AND estado = 'activo'
         ORDER BY fechacreacion DESC`,
        [req.params.idacuerdo]
      ),
      q(
        `SELECT h.estadoanterior, h.estadonuevo, h.comentario, h.fechacreacion,
                pu.nombre_completo AS usuario
         FROM acuerdo_estado_historial h
         JOIN perfiles_usuario pu ON pu.id = h.idusuario
         WHERE h.idacuerdo = $1
         ORDER BY h.fechacreacion DESC`,
        [req.params.idacuerdo]
      ),
    ]);

    res.json({ acuerdo, cuotas, adjuntos, historial });
  })
);

/**
 * POST /api/acuerdos
 *
 * Crea el acuerdo y sus cuotas en una transaccion. Hasta ahora esto vivia
 * solo en AcuerdosContext (memoria del navegador) y se perdia al refrescar.
 *
 * Valida contra tipificacion_config: numero maximo de cuotas y monto minimo
 * o maximo negociable como porcentaje de la deuda.
 */
router.post(
  '/acuerdos',
  operacion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.idcuenta || !d.idtipificacion || !d.montonegociado || !Array.isArray(d.cuotas)) {
      throw badRequest('idcuenta, idtipificacion, montonegociado y cuotas son obligatorios');
    }
    if (d.cuotas.length === 0) throw badRequest('El acuerdo debe tener al menos una cuota');

    const sumaCuotas = d.cuotas.reduce((acc, c) => acc + Number(c.montocuota || 0), 0);
    if (Math.abs(sumaCuotas - Number(d.montonegociado)) > 0.01) {
      throw badRequest(
        `La suma de las cuotas (${sumaCuotas.toFixed(2)}) no coincide con el monto negociado (${Number(d.montonegociado).toFixed(2)})`
      );
    }

    const creado = await enTransaccion(async (client) => {
      const contexto = await client.query(
        `SELECT cg.idcuenta, cg.idproducto, cg.identificacion, cg.cuenta,
                cg.nombrecompleto, cg.moneda, cg.deudatotal,
                t.idtipificacion, tt.nombre AS tipo_nombre, tt.codtipotipificacion,
                cfg.maxcuotas, cfg.montomin_activo, cfg.montomin_comparador, cfg.montomin_porcentaje,
                cfg.montomax_activo, cfg.montomax_comparador, cfg.montomax_porcentaje
         FROM cuenta_gestion cg
         CROSS JOIN tipificacion t
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
         LEFT JOIN tipificacion_config cfg ON cfg.idtipificacion = t.idtipificacion
         WHERE cg.idcuenta = $1 AND t.idtipificacion = $2
           AND cg.estado = 'activo' AND t.estado = 'activo'`,
        [d.idcuenta, d.idtipificacion]
      );

      const ctx = contexto.rows[0];
      if (!ctx) throw noEncontrado('La cuenta o la tipificacion no existen o estan inactivas');

      if (ctx.maxcuotas && d.cuotas.length > ctx.maxcuotas) {
        throw badRequest(`Esta tipificacion admite como maximo ${ctx.maxcuotas} cuotas`);
      }

      // Reglas de monto minimo/maximo, expresadas como % de la deuda.
      const deuda = Number(ctx.deudatotal ?? 0);
      const monto = Number(d.montonegociado);
      const comparar = (valor, comparador, umbral) => {
        switch (comparador) {
          case 'mayor_que': return valor > umbral;
          case 'menor_que': return valor < umbral;
          case 'mayor_igual': return valor >= umbral;
          case 'menor_igual': return valor <= umbral;
          default: return true;
        }
      };
      if (ctx.montomin_activo && deuda > 0) {
        const umbral = (deuda * Number(ctx.montomin_porcentaje ?? 0)) / 100;
        if (!comparar(monto, ctx.montomin_comparador, umbral)) {
          throw badRequest(`El monto negociado no cumple el minimo configurado (${umbral.toFixed(2)})`);
        }
      }
      if (ctx.montomax_activo && deuda > 0) {
        const umbral = (deuda * Number(ctx.montomax_porcentaje ?? 0)) / 100;
        if (!comparar(monto, ctx.montomax_comparador, umbral)) {
          throw badRequest(`El monto negociado no cumple el maximo configurado (${umbral.toFixed(2)})`);
        }
      }

      // Pre-acuerdo o acuerdo segun el tipo de tipificacion.
      const tipo = d.tipo ?? (ctx.codtipotipificacion === 'PA' ? 'pre-acuerdo' : 'acuerdo');

      const acuerdo = await client.query(
        `INSERT INTO acuerdo (
           idcuenta, tipo, idproducto, identificacion, cuenta, nombrecompleto,
           telefono, moneda, deudatotal, idtipificacion, idgestion, fechagestion,
           montonegociado, cantidadcuotas, fechacompromiso, estadoacuerdo,
           comentario, idusuario)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         RETURNING *`,
        [
          ctx.idcuenta, tipo, ctx.idproducto, ctx.identificacion, ctx.cuenta, ctx.nombrecompleto,
          d.telefono ?? null, ctx.moneda, ctx.deudatotal, ctx.idtipificacion,
          d.idgestion ?? null, d.fechagestion ?? null,
          monto, d.cuotas.length, d.fechacompromiso ?? null, d.estadoacuerdo ?? 'Creado',
          d.comentario ?? null, req.usuario.id,
        ]
      );

      const idacuerdo = acuerdo.rows[0].idacuerdo;

      await client.query(
        `INSERT INTO acuerdo_cuota (idacuerdo, nrocuota, orden, montocuota, fechacompromiso)
         SELECT $1, c.nrocuota, c.orden, c.montocuota, c.fechacompromiso
         FROM UNNEST($2::text[], $3::int[], $4::numeric[], $5::date[])
              AS c(nrocuota, orden, montocuota, fechacompromiso)`,
        [
          idacuerdo,
          d.cuotas.map((c, i) => String(c.nrocuota ?? i + 1)),
          d.cuotas.map((_, i) => i + 1),
          d.cuotas.map((c) => c.montocuota),
          d.cuotas.map((c) => c.fechacompromiso),
        ]
      );

      // Enlaza la gestion que origino el acuerdo.
      if (d.idgestion && d.fechagestion) {
        await client.query(
          'UPDATE gestion SET idacuerdo = $1 WHERE idgestion = $2 AND fechagestion = $3',
          [idacuerdo, d.idgestion, d.fechagestion]
        );
      }

      return acuerdo.rows[0];
    });

    res.status(201).json(creado);
  })
);

/**
 * Cambio de estado del acuerdo.
 *
 * La transicion se valida contra acuerdo_ciclo cuando la tipificacion tiene
 * ciclo configurado: define quien (por perfil) puede pasar de que estado a
 * cual. Si no hay ciclo configurado, se permite cualquier transicion.
 */
router.put(
  '/acuerdos/:idacuerdo/estado',
  operacion,
  asyncHandler(async (req, res) => {
    const { estadoacuerdo, comentario } = req.body ?? {};
    if (!estadoacuerdo) throw badRequest('estadoacuerdo es obligatorio');

    const actualizado = await enTransaccion(async (client) => {
      const actual = await client.query(
        'SELECT idacuerdo, idtipificacion, estadoacuerdo FROM acuerdo WHERE idacuerdo = $1 FOR UPDATE',
        [req.params.idacuerdo]
      );
      if (!actual.rows[0]) throw noEncontrado('Acuerdo no encontrado');
      const previo = actual.rows[0];

      if (previo.estadoacuerdo === estadoacuerdo) {
        throw conflicto('El acuerdo ya esta en ese estado');
      }

      const ciclo = await client.query(
        `SELECT 1 FROM acuerdo_ciclo
         WHERE idtipificacion = $1 AND estado = 'activo'`,
        [previo.idtipificacion]
      );

      if (ciclo.rowCount > 0) {
        const permitida = await client.query(
          `SELECT 1 FROM acuerdo_ciclo
           WHERE idtipificacion = $1 AND estadoactual = $2 AND estadosiguiente = $3
             AND tipousuario = $4 AND estado = 'activo'`,
          [previo.idtipificacion, previo.estadoacuerdo, estadoacuerdo, req.usuario.rol]
        );
        if (permitida.rowCount === 0) {
          throw prohibido(
            `El perfil ${req.usuario.rol} no puede pasar el acuerdo de "${previo.estadoacuerdo}" a "${estadoacuerdo}"`
          );
        }
      }

      const filas = await client.query(
        `UPDATE acuerdo SET
           estadoacuerdo = $1,
           comentario = COALESCE($2, comentario),
           fechamodificacion = NOW(),
           idusuariomod = $3
         WHERE idacuerdo = $4 RETURNING *`,
        [estadoacuerdo, comentario ?? null, req.usuario.id, req.params.idacuerdo]
      );
      return filas.rows[0];
    });

    res.json(actualizado);
  })
);

// =====================================================
// CUOTAS
// =====================================================
const SELECT_CUOTA = `
  SELECT c.idcuota, c.idacuerdo, c.nrocuota, c.orden, c.montocuota,
         c.fechacompromiso, c.montopagado, c.saldo, c.estadocuota,
         c.numeroreprogramacion,
         a.idcuenta, a.idproducto, a.identificacion, a.cuenta, a.nombrecompleto,
         a.moneda, a.deudatotal, a.montonegociado, a.cantidadcuotas, a.fechacreacion,
         p.nombre AS producto,
         t.resultado AS tipificacion,
         tt.nombre AS tipo_contacto,
         pu.nombre_completo AS agente
  FROM acuerdo_cuota c
  JOIN acuerdo a ON a.idacuerdo = c.idacuerdo
  JOIN productos p ON p.idproducto = a.idproducto
  JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
  JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
  JOIN perfiles_usuario pu ON pu.id = a.idusuario
`;

router.get(
  '/cuotas',
  lectura,
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();
    w.agregar("c.estado = 'activo'");
    w.agregar("a.estado = 'activo'");

    const productos = comoArreglo(req.query.idproducto);
    if (productos) w.agregar('a.idproducto = ANY($#::uuid[])', productos);

    w.agregarSi(req.query.identificacion, 'a.identificacion = $#');
    w.agregarSi(req.query.cuenta, 'a.cuenta = $#');
    w.agregarSi(req.query.nombre, 'a.nombrecompleto ILIKE $#', (v) => `%${v}%`);
    w.agregarSi(req.query.estadocuota, 'c.estadocuota = $#');
    w.agregarSi(req.query.idacuerdo, 'c.idacuerdo = $#');
    // La pantalla Cuotas busca siempre por rango de fecha de vencimiento.
    w.agregarSi(req.query.desde, 'c.fechacompromiso >= $#');
    w.agregarSi(req.query.hasta, 'c.fechacompromiso <= $#');

    if (req.usuario.rol === 'Cobrador') w.agregar('a.idusuario = $#', req.usuario.id);

    if (!req.query.desde && !req.query.hasta && !req.query.idacuerdo && !productos) {
      throw badRequest('Indica al menos un rango de fechas de vencimiento o un producto');
    }

    if (cursor?.fechacompromiso && cursor?.idcuota) {
      w.agregar('(c.fechacompromiso, c.idcuota) > ($#, $#)', cursor.fechacompromiso, cursor.idcuota);
    }

    const { sql, params } = w.construir();
    params.push(limite);

    const filas = await q(
      `${SELECT_CUOTA} ${sql}
       ORDER BY c.fechacompromiso, c.idcuota
       LIMIT $${params.length}`,
      params
    );

    res.json({ datos: filas, cursor: construirCursor(filas, limite, ['fechacompromiso', 'idcuota']) });
  })
);

/**
 * Registro de pago de una cuota.
 *
 * Regla de ModalEdicionAcuerdo: solo se puede pagar si todas las cuotas
 * anteriores estan saldadas.
 */
router.post(
  '/cuotas/:idcuota/pagos',
  operacion,
  asyncHandler(async (req, res) => {
    const { monto, fechapago, idpago } = req.body ?? {};
    if (!monto || Number(monto) <= 0) throw badRequest('El monto del pago debe ser mayor que cero');

    const pago = await enTransaccion(async (client) => {
      const cuota = await client.query(
        `SELECT c.idcuota, c.idacuerdo, c.orden, c.estadocuota, c.saldo
         FROM acuerdo_cuota c WHERE c.idcuota = $1 FOR UPDATE`,
        [req.params.idcuota]
      );
      if (!cuota.rows[0]) throw noEncontrado('Cuota no encontrada');
      const c = cuota.rows[0];

      if (['Anulada', 'Reprogramada'].includes(c.estadocuota)) {
        throw conflicto(`No se puede pagar una cuota ${c.estadocuota.toLowerCase()}`);
      }

      const anterioresPendientes = await client.query(
        `SELECT 1 FROM acuerdo_cuota
         WHERE idacuerdo = $1 AND orden < $2 AND estado = 'activo'
           AND estadocuota NOT IN ('Pagado', 'Reprogramada', 'Anulada')
         LIMIT 1`,
        [c.idacuerdo, c.orden]
      );
      if (anterioresPendientes.rowCount > 0) {
        throw conflicto('Hay cuotas anteriores sin saldar');
      }

      if (Number(monto) > Number(c.saldo) + 0.01) {
        throw badRequest(`El pago (${monto}) excede el saldo de la cuota (${c.saldo})`);
      }

      const siguienteNro = await client.query(
        'SELECT COALESCE(MAX(nro), 0) + 1 AS nro FROM cuota_pago WHERE idcuota = $1',
        [req.params.idcuota]
      );

      const insertado = await client.query(
        `INSERT INTO cuota_pago (idcuota, idacuerdo, nro, fechapago, monto, idpago, idusuario)
         VALUES ($1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5, $6, $7) RETURNING *`,
        [
          req.params.idcuota, c.idacuerdo, siguienteNro.rows[0].nro,
          fechapago ?? null, monto, idpago ?? null, req.usuario.id,
        ]
      );
      return insertado.rows[0];
    });

    res.status(201).json(pago);
  })
);

/**
 * Reprogramacion de una cuota: crea una cuota nueva enlazada a la original y
 * marca la anterior como Reprogramada. Maximo dos veces (lo garantiza tambien
 * el CHECK de la tabla).
 */
router.post(
  '/cuotas/:idcuota/reprogramar',
  operacion,
  asyncHandler(async (req, res) => {
    const { montocuota, fechacompromiso } = req.body ?? {};
    if (!montocuota || !fechacompromiso) {
      throw badRequest('montocuota y fechacompromiso son obligatorios');
    }

    const nueva = await enTransaccion(async (client) => {
      const cuota = await client.query(
        'SELECT * FROM acuerdo_cuota WHERE idcuota = $1 FOR UPDATE',
        [req.params.idcuota]
      );
      if (!cuota.rows[0]) throw noEncontrado('Cuota no encontrada');
      const c = cuota.rows[0];

      if (c.estadocuota !== 'Pendiente') {
        throw conflicto(`Solo se reprograma una cuota Pendiente (actual: ${c.estadocuota})`);
      }
      if (c.numeroreprogramacion >= 2) {
        throw conflicto('Esta cuota ya alcanzo el maximo de dos reprogramaciones');
      }

      await client.query(
        "UPDATE acuerdo_cuota SET estadocuota = 'Reprogramada' WHERE idcuota = $1",
        [c.idcuota]
      );

      const insertada = await client.query(
        `INSERT INTO acuerdo_cuota
           (idacuerdo, nrocuota, orden, montocuota, fechacompromiso,
            numeroreprogramacion, idcuotaorigen)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          c.idacuerdo, c.nrocuota, c.orden, montocuota, fechacompromiso,
          c.numeroreprogramacion + 1, c.idcuota,
        ]
      );
      return insertada.rows[0];
    });

    res.status(201).json(nueva);
  })
);

export default router;
