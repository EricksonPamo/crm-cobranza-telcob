import { Router } from 'express';
import path from 'node:path';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, conflicto, noEncontrado, prohibido } from '../lib/http.js';
import { Filtros, comoArreglo, construirCursor, leerPaginacion } from '../lib/sql.js';
import { lectura, operacion } from '../middleware/auth.js';
import { leerConfigProducto, tienePermiso } from '../lib/producto.js';
import { fotoCuenta, registrarAccionAcuerdo, validarTelefono } from '../lib/gestion.js';
import { DIR_ADJUNTOS, guardarAdjuntos } from '../lib/adjuntos.js';

// Pre-acuerdos, acuerdos, cuotas, pagos y reprogramaciones.
//
// Reglas de negocio (especificacion funcional, "Acuerdos"):
//   - Un solo acuerdo vigente por cuenta (indice unico parcial en la base).
//   - Todo acuerdo nace como pre-acuerdo; pasa a acuerdo al llegar a un
//     estado que lo convierte (acuerdo_ciclo.convierte_acuerdo).
//   - Todo cambio de estado, pago, reprogramacion o edicion exige comentario
//     y queda registrado como gestion de la cuenta.
//   - Las cuotas se pagan en orden; no se paga mas que el saldo de la cuota.
//   - Cumplido y Cancelado solo cuando todas las cuotas estan pagadas.
const router = Router();

const VIGENTES = ['Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno'];
const ESTADOS = [...VIGENTES, 'No Aprobado', 'Cumplido', 'Incumplido', 'Eliminado', 'Cancelado'];
const REQUIEREN_PAGO_TOTAL = ['Cumplido', 'Cancelado'];
// Si la tipificacion no configura conversion, estos estados convierten el
// pre-acuerdo en acuerdo.
const CONVIERTEN_POR_DEFECTO = ['Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno'];

// Transiciones por defecto cuando la tipificacion no tiene ciclo configurado.
const CICLO_POR_DEFECTO = {
  Creado: ['Aprobado', 'Aprobado por Excepcion', 'No Aprobado', 'Eliminado'],
  Aprobado: ['Cumplido', 'Incumplido', 'Cancelado', 'Eliminado'],
  'Aprobado por Excepcion': ['Cumplido', 'Incumplido', 'Cancelado', 'Eliminado'],
  'Aprobado Interno': ['Cumplido', 'Incumplido', 'Cancelado', 'Eliminado'],
};

const comentarioObligatorio = (comentario, accion) => {
  const c = String(comentario ?? '').trim();
  if (!c) throw badRequest(`El comentario es obligatorio para ${accion}`);
  return c;
};

const redondear = (n) => Math.round(Number(n) * 100) / 100;
// Fecha de hoy en la zona horaria del servidor (no en UTC: a las 20:00 en
// Lima, UTC ya es manana y un pago de hoy pareceria del pasado).
const hoy = () => {
  const ahora = new Date();
  return new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const SELECT_ACUERDO = `
  SELECT a.idacuerdo, a.idcuenta, a.tipo, a.idproducto, a.identificacion, a.cuenta,
         a.nombrecompleto, a.telefono, a.moneda, a.deudatotal,
         a.idtipificacion, a.montonegociado, a.cantidadcuotas, a.fechacompromiso,
         a.estadoacuerdo, a.estado_vigente_previo, a.comentario, a.idusuario,
         a.fechacreacion, a.fechamodificacion, a.estado,
         p.nombre AS producto,
         t.resultado AS tipificacion,
         tt.nombre AS tipo_contacto,
         tt.codtipotipificacion,
         pu.nombre_completo AS agente,
         COALESCE(cuo.pagado, 0) AS monto_pagado,
         COALESCE(cuo.pagadas, 0) AS cuotas_pagadas,
         cuo.proxima AS proxima_cuota
  FROM acuerdo a
  JOIN productos p ON p.idproducto = a.idproducto
  JOIN tipificacion t ON t.idtipificacion = a.idtipificacion
  JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
  JOIN perfiles_usuario pu ON pu.id = a.idusuario
  LEFT JOIN LATERAL (
    SELECT SUM(c.montopagado) AS pagado,
           COUNT(*) FILTER (WHERE c.estadocuota = 'Pagado')::int AS pagadas,
           MIN(c.fechacompromiso) FILTER (WHERE c.estadocuota IN ('Pendiente','Parcial','Vencida')) AS proxima
    FROM acuerdo_cuota c
    WHERE c.idacuerdo = a.idacuerdo AND c.estado = 'activo'
      AND c.estadocuota NOT IN ('Reprogramada', 'Anulada')
  ) cuo ON true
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

/** Estados a los que el usuario puede llevar el acuerdo desde el actual. */
async function estadosSiguientes(client, acuerdo, usuario, todasPagadas) {
  const ciclo = await client.query(
    `SELECT estadoactual, estadosiguiente, tipousuario, requiere_adjunto, convierte_acuerdo
     FROM acuerdo_ciclo WHERE idtipificacion = $1 AND estado = 'activo'`,
    [acuerdo.idtipificacion]
  );

  let opciones;
  if (ciclo.rowCount > 0) {
    opciones = ciclo.rows
      .filter((c) => c.estadoactual === acuerdo.estadoacuerdo && c.tipousuario === usuario.rol)
      .map((c) => ({ estado: c.estadosiguiente, requiere_adjunto: c.requiere_adjunto, convierte_acuerdo: c.convierte_acuerdo }));
  } else {
    opciones = (CICLO_POR_DEFECTO[acuerdo.estadoacuerdo] ?? []).map((estado) => ({
      estado,
      requiere_adjunto: false,
      convierte_acuerdo: CONVIERTEN_POR_DEFECTO.includes(estado),
    }));
  }

  // Cumplido y Cancelado solo aparecen con todas las cuotas pagadas.
  return opciones.filter((o) => todasPagadas || !REQUIEREN_PAGO_TOTAL.includes(o.estado));
}

router.get(
  '/acuerdos/:idacuerdo',
  lectura,
  asyncHandler(async (req, res) => {
    const acuerdo = (await q(`${SELECT_ACUERDO} WHERE a.idacuerdo = $1`, [req.params.idacuerdo]))[0];
    if (!acuerdo) throw noEncontrado('Acuerdo no encontrado');
    if (req.usuario.rol === 'Cobrador' && acuerdo.idusuario !== req.usuario.id) {
      // Un agente ve los acuerdos de su cartera aunque los haya creado otro.
      const suya = await q(
        'SELECT 1 FROM asignacion WHERE idcuenta = $1 AND idusuario = $2 AND vigente',
        [acuerdo.idcuenta, req.usuario.id]
      );
      if (!suya.length) throw noEncontrado('Acuerdo no encontrado');
    }

    const [cuotas, adjuntos, historial, config, cfgTipificacion] = await Promise.all([
      q(
        `SELECT c.idcuota, c.nrocuota, c.orden, c.suborden, c.montocuota, c.fechacompromiso,
                c.montopagado, c.saldo, c.numeroreprogramacion, c.idcuotaorigen,
                CASE WHEN c.estadocuota IN ('Pendiente','Parcial') AND c.fechacompromiso < CURRENT_DATE
                     THEN 'Vencida' ELSE c.estadocuota END AS estadocuota,
                COALESCE(json_agg(
                  json_build_object('nro', cp.nro, 'fechapago', cp.fechapago, 'monto', cp.monto,
                                    'codigooperacion', cp.codigooperacion, 'comentario', cp.comentario,
                                    'usuario', pu.nombre_completo, 'fechacreacion', cp.fechacreacion)
                  ORDER BY cp.nro
                ) FILTER (WHERE cp.idcuotapago IS NOT NULL), '[]') AS pagos
         FROM acuerdo_cuota c
         LEFT JOIN cuota_pago cp ON cp.idcuota = c.idcuota AND cp.estado = 'activo'
         LEFT JOIN perfiles_usuario pu ON pu.id = cp.idusuario
         WHERE c.idacuerdo = $1 AND c.estado = 'activo'
         GROUP BY c.idcuota
         ORDER BY c.orden, c.suborden, c.numeroreprogramacion`,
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
      leerConfigProducto(acuerdo.idproducto),
      q('SELECT * FROM tipificacion_config WHERE idtipificacion = $1', [acuerdo.idtipificacion]),
    ]);

    const activas = cuotas.filter((c) => !['Reprogramada', 'Anulada'].includes(c.estadocuota));
    const todasPagadas = activas.length > 0 && activas.every((c) => c.estadocuota === 'Pagado');
    const vigente = VIGENTES.includes(acuerdo.estadoacuerdo);

    const cliente = { query: (s, p) => q(s, p).then((rows) => ({ rows, rowCount: rows.length })) };
    const [puedeCambiarEstado, puedeEditar, puedeReactivar] = await Promise.all([
      tienePermiso(cliente, acuerdo.idproducto, 'cambiar_estado_acuerdo', req.usuario),
      tienePermiso(cliente, acuerdo.idproducto, 'editar_preacuerdo', req.usuario),
      tienePermiso(cliente, acuerdo.idproducto, 'reactivar_acuerdo', req.usuario),
    ]);

    const siguientes = puedeCambiarEstado && vigente
      ? await estadosSiguientes(cliente, acuerdo, req.usuario, todasPagadas)
      : [];

    res.json({
      acuerdo,
      cuotas,
      adjuntos,
      historial,
      reglas: {
        max_cuotas_reprogramacion: config.max_cuotas_reprogramacion,
        max_reprogramaciones: 2,
        permite_adjunto: cfgTipificacion[0]?.permite_adjunto ?? true,
        todas_pagadas: todasPagadas,
        vigente,
      },
      permisos: {
        // Pagos y reprogramaciones solo sobre acuerdos (no pre-acuerdos) vigentes.
        registrar_pago: vigente && acuerdo.tipo === 'acuerdo',
        reprogramar: vigente && acuerdo.tipo === 'acuerdo',
        editar_cuotas: vigente && acuerdo.tipo === 'pre-acuerdo' && puedeEditar,
        cambiar_estado: vigente && puedeCambiarEstado,
        reactivar: !vigente && puedeReactivar && Boolean(acuerdo.estado_vigente_previo),
      },
      estadosSiguientes: siguientes,
    });
  })
);

/** Descarga de un adjunto del acuerdo. */
router.get(
  '/acuerdos/adjuntos/:idadjunto',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `SELECT nombrearchivo, tipomime, ruta FROM acuerdo_adjunto
       WHERE idadjunto = $1 AND estado = 'activo'`,
      [req.params.idadjunto]
    );
    if (!filas[0]) throw noEncontrado('Adjunto no encontrado');
    const absoluta = path.resolve(DIR_ADJUNTOS, filas[0].ruta);
    if (!absoluta.startsWith(DIR_ADJUNTOS)) throw noEncontrado('Adjunto no encontrado');
    res.download(absoluta, filas[0].nombrearchivo);
  })
);

/** Sube adjuntos a un acuerdo existente (sustento de aprobacion). */
router.post(
  '/acuerdos/:idacuerdo/adjuntos',
  operacion,
  asyncHandler(async (req, res) => {
    const guardados = await enTransaccion(async (client) => {
      const a = await client.query(
        `SELECT a.idacuerdo, COALESCE(cfg.permite_adjunto, true) AS permite_adjunto
         FROM acuerdo a LEFT JOIN tipificacion_config cfg ON cfg.idtipificacion = a.idtipificacion
         WHERE a.idacuerdo = $1`,
        [req.params.idacuerdo]
      );
      if (!a.rows[0]) throw noEncontrado('Acuerdo no encontrado');
      if (!a.rows[0].permite_adjunto) throw badRequest('La tipificacion de este acuerdo no permite adjuntos');
      return guardarAdjuntos(client, req.params.idacuerdo, req.body?.adjuntos, req.usuario.id);
    });
    res.status(201).json(guardados);
  })
);

/**
 * POST /api/acuerdos
 *
 * Crea el pre-acuerdo y sus cuotas en una transaccion, junto con la gestion
 * que lo origina (con la foto de los datos negociados) y los adjuntos.
 *
 * { idcuenta, idtipificacion, telefono, montonegociado, fechacompromiso,
 *   cuotas: [{ nrocuota, montocuota, fechacompromiso }], comentario, adjuntos? }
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
    const telefono = validarTelefono(d.telefono);
    const comentario = comentarioObligatorio(d.comentario, 'crear el acuerdo');

    const monto = redondear(d.montonegociado);
    if (!(monto > 0)) throw badRequest('El monto negociado debe ser mayor que cero');

    // Cuotas: montos positivos, fechas no pasadas y en orden, suma exacta.
    let fechaAnterior = hoy();
    d.cuotas.forEach((c, i) => {
      if (!(Number(c.montocuota) > 0)) throw badRequest(`La cuota ${i + 1} debe tener un monto mayor que cero`);
      if (!c.fechacompromiso) throw badRequest(`La cuota ${i + 1} no tiene fecha de compromiso`);
      if (c.fechacompromiso < fechaAnterior) {
        throw badRequest(
          i === 0
            ? 'La primera cuota no puede tener una fecha pasada'
            : `La cuota ${i + 1} no puede vencer antes que la anterior`
        );
      }
      fechaAnterior = c.fechacompromiso;
    });
    const suma = redondear(d.cuotas.reduce((acc, c) => acc + Number(c.montocuota), 0));
    if (Math.abs(suma - monto) > 0.009) {
      throw badRequest(`La suma de las cuotas (${suma.toFixed(2)}) no coincide con el monto negociado (${monto.toFixed(2)})`);
    }

    const creado = await enTransaccion(async (client) => {
      const contexto = await client.query(
        `SELECT cg.idcuenta, cg.idproducto, cg.identificacion, cg.cuenta,
                cg.nombrecompleto, cg.moneda, cg.deudatotal, cg.idacuerdo_vigente,
                cg.interes, cg.cancelaciondeuda,
                t.idtipificacion, t.idcanalcomunicacion, t.idtipotipificacion, t.peso, t.destacado,
                t.idproducto AS tip_producto,
                tt.nombre AS tipo_nombre, tt.codtipotipificacion,
                cfg.maxcuotas, cfg.montomin_activo, cfg.montomin_comparador, cfg.montomin_porcentaje,
                cfg.montomax_activo, cfg.montomax_comparador, cfg.montomax_porcentaje,
                cfg.montomin_campo, cfg.montomax_campo,
                COALESCE(cfg.permite_adjunto, true) AS permite_adjunto,
                COALESCE(cfg.adjunto_obligatorio, false) AS adjunto_obligatorio
         FROM cuenta_gestion cg
         CROSS JOIN tipificacion t
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
         LEFT JOIN tipificacion_config cfg ON cfg.idtipificacion = t.idtipificacion
         WHERE cg.idcuenta = $1 AND t.idtipificacion = $2
           AND cg.estado = 'activo' AND t.estado = 'activo'
         FOR UPDATE OF cg`,
        [d.idcuenta, d.idtipificacion]
      );

      const ctx = contexto.rows[0];
      if (!ctx) throw noEncontrado('La cuenta o la tipificacion no existen o estan inactivas');
      if (!['PP', 'CV', 'PA'].includes(ctx.codtipotipificacion)) {
        throw badRequest('La tipificacion de un acuerdo debe ser de Promesa de Pago o Convenio de Pago');
      }
      if (ctx.tip_producto && ctx.tip_producto !== ctx.idproducto) {
        throw badRequest('La tipificacion no pertenece al producto de la cuenta');
      }
      if (ctx.idacuerdo_vigente) {
        throw conflicto('La cuenta ya tiene un acuerdo vigente; no se puede crear otro');
      }

      if (ctx.maxcuotas && d.cuotas.length > ctx.maxcuotas) {
        throw badRequest(`Esta tipificacion admite como maximo ${ctx.maxcuotas} cuotas`);
      }

      // Numeracion: promesa 1..N; convenio CI, 1..N-2, CB.
      const numeracion = d.cuotas.map((_, i) => {
        if (ctx.codtipotipificacion !== 'CV' || d.cuotas.length === 1) return String(i + 1);
        if (i === 0) return 'CI';
        if (i === d.cuotas.length - 1) return 'CB';
        return String(i);
      });

      // Monto minimo/maximo, como % del campo configurado (por defecto la deuda total).
      const base = (campo) => {
        switch ((campo || '').toLowerCase()) {
          case 'cancelaciondeuda': return Number(ctx.cancelaciondeuda ?? 0);
          case 'interes': return Number(ctx.interes ?? 0);
          default: return Number(ctx.deudatotal ?? 0);
        }
      };
      const comparar = (valor, comparador, umbral) => {
        switch (comparador) {
          case 'mayor_que': return valor > umbral;
          case 'menor_que': return valor < umbral;
          case 'mayor_igual': return valor >= umbral;
          case 'menor_igual': return valor <= umbral;
          default: return true;
        }
      };
      const baseMin = base(ctx.montomin_campo);
      const baseMax = base(ctx.montomax_campo);
      if (ctx.montomin_activo && baseMin > 0) {
        const umbral = (baseMin * Number(ctx.montomin_porcentaje ?? 0)) / 100;
        if (!comparar(monto, ctx.montomin_comparador, umbral)) {
          throw badRequest(`El monto negociado no cumple el minimo configurado (${umbral.toFixed(2)})`);
        }
      }
      if (ctx.montomax_activo && baseMax > 0) {
        const umbral = (baseMax * Number(ctx.montomax_porcentaje ?? 0)) / 100;
        if (!comparar(monto, ctx.montomax_comparador, umbral)) {
          throw badRequest(`El monto negociado no cumple el maximo configurado (${umbral.toFixed(2)})`);
        }
      }

      const hayAdjuntos = Array.isArray(d.adjuntos) && d.adjuntos.length > 0;
      if (hayAdjuntos && !ctx.permite_adjunto) throw badRequest('Esta tipificacion no permite adjuntar documentos');
      if (!hayAdjuntos && ctx.adjunto_obligatorio) throw badRequest('Esta tipificacion exige adjuntar un documento');

      // La gestion que origina el acuerdo, con la foto de lo negociado.
      const foto = await fotoCuenta(client, ctx.idcuenta);
      const gestion = await client.query(
        `INSERT INTO gestion (
           fechagestion, idcuenta, idproducto, identificacion, cuenta,
           idtipificacion, idtipotipificacion, codtipotipificacion, idcanalcomunicacion, peso,
           telefono, observacion, destacado, idusuario, snapshot, tipo_registro)
         VALUES (NOW(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'gestion')
         RETURNING idgestion, fechagestion`,
        [
          ctx.idcuenta, ctx.idproducto, ctx.identificacion, ctx.cuenta,
          ctx.idtipificacion, ctx.idtipotipificacion, ctx.codtipotipificacion,
          ctx.idcanalcomunicacion, ctx.peso, telefono, comentario, ctx.destacado === 'si',
          req.usuario.id, foto,
        ]
      );
      const g = gestion.rows[0];

      // Todo acuerdo nace como pre-acuerdo: los cobradores solo los crean.
      const acuerdo = await client.query(
        `INSERT INTO acuerdo (
           idcuenta, tipo, idproducto, identificacion, cuenta, nombrecompleto,
           telefono, moneda, deudatotal, idtipificacion, idgestion, fechagestion,
           montonegociado, cantidadcuotas, fechacompromiso, estadoacuerdo,
           comentario, idusuario)
         VALUES ($1,'pre-acuerdo',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Creado',$15,$16)
         RETURNING *`,
        [
          ctx.idcuenta, ctx.idproducto, ctx.identificacion, ctx.cuenta, ctx.nombrecompleto,
          telefono, ctx.moneda, ctx.deudatotal, ctx.idtipificacion, g.idgestion, g.fechagestion,
          monto, d.cuotas.length, d.fechacompromiso ?? d.cuotas[0].fechacompromiso,
          comentario, req.usuario.id,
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
          numeracion,
          d.cuotas.map((_, i) => i + 1),
          d.cuotas.map((c) => redondear(c.montocuota)),
          d.cuotas.map((c) => c.fechacompromiso),
        ]
      );

      await client.query(
        'UPDATE gestion SET idacuerdo = $1 WHERE idgestion = $2 AND fechagestion = $3',
        [idacuerdo, g.idgestion, g.fechagestion]
      );

      await guardarAdjuntos(client, idacuerdo, d.adjuntos, req.usuario.id);

      return acuerdo.rows[0];
    });

    res.status(201).json(creado);
  })
);

/**
 * PUT /api/acuerdos/:idacuerdo/estado   { estadoacuerdo, comentario, adjuntos? }
 *
 * Valida permiso del producto, transicion del ciclo, adjunto exigido por la
 * transicion y pago total para Cumplido/Cancelado. Al llegar a un estado que
 * convierte, el pre-acuerdo pasa a ser acuerdo.
 */
router.put(
  '/acuerdos/:idacuerdo/estado',
  operacion,
  asyncHandler(async (req, res) => {
    const { estadoacuerdo, adjuntos } = req.body ?? {};
    if (!ESTADOS.includes(estadoacuerdo)) throw badRequest('Estado de acuerdo no valido');
    const comentario = comentarioObligatorio(req.body?.comentario, 'cambiar el estado');

    const actualizado = await enTransaccion(async (client) => {
      const actual = await client.query(
        `SELECT idacuerdo, idcuenta, idproducto, idtipificacion, tipo, estadoacuerdo
         FROM acuerdo WHERE idacuerdo = $1 AND estado = 'activo' FOR UPDATE`,
        [req.params.idacuerdo]
      );
      const previo = actual.rows[0];
      if (!previo) throw noEncontrado('Acuerdo no encontrado');
      if (previo.estadoacuerdo === estadoacuerdo) throw conflicto('El acuerdo ya esta en ese estado');
      if (!VIGENTES.includes(previo.estadoacuerdo)) {
        throw conflicto('El acuerdo ya no esta vigente; usa la reactivacion desde el historial');
      }

      if (!(await tienePermiso(client, previo.idproducto, 'cambiar_estado_acuerdo', req.usuario))) {
        throw prohibido('No tienes permiso para cambiar el estado de acuerdos en este producto');
      }

      const pendientes = await client.query(
        `SELECT COUNT(*)::int AS n FROM acuerdo_cuota
         WHERE idacuerdo = $1 AND estado = 'activo'
           AND estadocuota NOT IN ('Pagado', 'Reprogramada', 'Anulada')`,
        [previo.idacuerdo]
      );
      const todasPagadas = pendientes.rows[0].n === 0;

      const opciones = await estadosSiguientes(client, previo, req.usuario, todasPagadas);
      const transicion = opciones.find((o) => o.estado === estadoacuerdo);
      if (!transicion) {
        if (REQUIEREN_PAGO_TOTAL.includes(estadoacuerdo) && !todasPagadas) {
          throw conflicto(`Solo se puede marcar como ${estadoacuerdo} cuando todas las cuotas estan pagadas`);
        }
        throw prohibido(`El perfil ${req.usuario.rol} no puede pasar el acuerdo de "${previo.estadoacuerdo}" a "${estadoacuerdo}"`);
      }

      const hayAdjuntos = Array.isArray(adjuntos) && adjuntos.length > 0;
      if (transicion.requiere_adjunto && !hayAdjuntos) {
        throw badRequest(`Pasar a "${estadoacuerdo}" exige adjuntar el sustento (correo o documento)`);
      }
      await guardarAdjuntos(client, previo.idacuerdo, adjuntos, req.usuario.id);

      const convierte = previo.tipo === 'pre-acuerdo' && transicion.convierte_acuerdo;
      const cierra = !VIGENTES.includes(estadoacuerdo);

      const filas = await client.query(
        `UPDATE acuerdo SET
           estadoacuerdo = $1,
           tipo = CASE WHEN $2 THEN 'acuerdo' ELSE tipo END,
           estado_vigente_previo = CASE WHEN $3 THEN estadoacuerdo ELSE estado_vigente_previo END,
           comentario = $4,
           fechamodificacion = NOW(),
           idusuariomod = $5
         WHERE idacuerdo = $6 RETURNING *`,
        [estadoacuerdo, convierte, cierra, comentario, req.usuario.id, previo.idacuerdo]
      );

      await registrarAccionAcuerdo(client, {
        idacuerdo: previo.idacuerdo,
        tipoRegistro: 'cambio_estado',
        observacion: `Cambio de estado: ${previo.estadoacuerdo} -> ${estadoacuerdo}${convierte ? ' (pasa a acuerdo)' : ''}. ${comentario}`,
        idusuario: req.usuario.id,
      });

      return { ...filas.rows[0], convertido: convierte };
    });

    res.json(actualizado);
  })
);

/**
 * POST /api/acuerdos/:idacuerdo/reactivar   { comentario }
 *
 * Devuelve un acuerdo del historial al ultimo estado vigente que tuvo.
 * Solo supervision/administracion (permiso del producto) y solo si la
 * cuenta no tiene ya otro acuerdo vigente.
 */
router.post(
  '/acuerdos/:idacuerdo/reactivar',
  operacion,
  asyncHandler(async (req, res) => {
    const comentario = comentarioObligatorio(req.body?.comentario, 'reactivar el acuerdo');

    const reactivado = await enTransaccion(async (client) => {
      const a = await client.query(
        `SELECT idacuerdo, idcuenta, idproducto, estadoacuerdo, estado_vigente_previo
         FROM acuerdo WHERE idacuerdo = $1 AND estado = 'activo' FOR UPDATE`,
        [req.params.idacuerdo]
      );
      const previo = a.rows[0];
      if (!previo) throw noEncontrado('Acuerdo no encontrado');
      if (VIGENTES.includes(previo.estadoacuerdo)) throw conflicto('El acuerdo ya esta vigente');
      if (!previo.estado_vigente_previo) throw conflicto('No se conoce el ultimo estado vigente de este acuerdo');

      if (!(await tienePermiso(client, previo.idproducto, 'reactivar_acuerdo', req.usuario))) {
        throw prohibido('No tienes permiso para reactivar acuerdos en este producto');
      }

      const otro = await client.query(
        `SELECT 1 FROM acuerdo
         WHERE idcuenta = $1 AND idacuerdo <> $2 AND estado = 'activo'
           AND estadoacuerdo = ANY($3::text[])`,
        [previo.idcuenta, previo.idacuerdo, VIGENTES]
      );
      if (otro.rowCount > 0) {
        throw conflicto('La cuenta ya tiene otro acuerdo vigente; no se puede reactivar este');
      }

      const filas = await client.query(
        `UPDATE acuerdo SET estadoacuerdo = estado_vigente_previo, comentario = $1,
                fechamodificacion = NOW(), idusuariomod = $2
         WHERE idacuerdo = $3 RETURNING *`,
        [comentario, req.usuario.id, previo.idacuerdo]
      );

      await registrarAccionAcuerdo(client, {
        idacuerdo: previo.idacuerdo,
        tipoRegistro: 'cambio_estado',
        observacion: `Reactivacion: ${previo.estadoacuerdo} -> ${previo.estado_vigente_previo}. ${comentario}`,
        idusuario: req.usuario.id,
      });

      return filas.rows[0];
    });

    res.json(reactivado);
  })
);

/**
 * PUT /api/acuerdos/:idacuerdo/cuotas   { cuotas: [{ idcuota, montocuota, fechacompromiso }], comentario }
 *
 * Edicion de un pre-acuerdo: solo fecha y monto de cuotas sin pagos, por
 * quien tenga el permiso del producto. El total debe seguir cuadrando con
 * el monto negociado.
 */
router.put(
  '/acuerdos/:idacuerdo/cuotas',
  operacion,
  asyncHandler(async (req, res) => {
    const { cuotas } = req.body ?? {};
    if (!Array.isArray(cuotas) || cuotas.length === 0) throw badRequest('cuotas es obligatorio');
    const comentario = comentarioObligatorio(req.body?.comentario, 'editar el pre-acuerdo');

    const resultado = await enTransaccion(async (client) => {
      const a = await client.query(
        `SELECT idacuerdo, idproducto, tipo, estadoacuerdo, montonegociado
         FROM acuerdo WHERE idacuerdo = $1 AND estado = 'activo' FOR UPDATE`,
        [req.params.idacuerdo]
      );
      const acuerdo = a.rows[0];
      if (!acuerdo) throw noEncontrado('Acuerdo no encontrado');
      if (acuerdo.tipo !== 'pre-acuerdo') throw conflicto('Solo se editan las cuotas de un pre-acuerdo');
      if (!VIGENTES.includes(acuerdo.estadoacuerdo)) throw conflicto('El pre-acuerdo no esta vigente');
      if (!(await tienePermiso(client, acuerdo.idproducto, 'editar_preacuerdo', req.usuario))) {
        throw prohibido('No tienes permiso para editar pre-acuerdos en este producto');
      }

      const actuales = await client.query(
        `SELECT idcuota, montocuota, fechacompromiso, montopagado, orden, suborden
         FROM acuerdo_cuota
         WHERE idacuerdo = $1 AND estado = 'activo' AND estadocuota NOT IN ('Reprogramada','Anulada')
         ORDER BY orden, suborden`,
        [acuerdo.idacuerdo]
      );
      const porId = new Map(actuales.rows.map((c) => [c.idcuota, c]));
      const cambios = new Map();
      for (const c of cuotas) {
        const original = porId.get(c.idcuota);
        if (!original) throw badRequest('Una de las cuotas no pertenece a este pre-acuerdo');
        if (Number(original.montopagado) > 0) throw conflicto('No se puede editar una cuota con pagos');
        if (!(Number(c.montocuota) > 0)) throw badRequest('Cada cuota debe tener un monto mayor que cero');
        if (!c.fechacompromiso) throw badRequest('Cada cuota debe tener fecha de compromiso');
        cambios.set(c.idcuota, { montocuota: redondear(c.montocuota), fechacompromiso: c.fechacompromiso });
      }

      // Estado final: cuotas editadas + las no tocadas.
      const final = actuales.rows.map((c) => ({ ...c, ...(cambios.get(c.idcuota) ?? {}) }));
      const suma = redondear(final.reduce((acc, c) => acc + Number(c.montocuota), 0));
      if (Math.abs(suma - Number(acuerdo.montonegociado)) > 0.009) {
        throw badRequest(`La suma de las cuotas (${suma.toFixed(2)}) no coincide con el monto negociado (${Number(acuerdo.montonegociado).toFixed(2)})`);
      }
      for (let i = 1; i < final.length; i++) {
        const f = (x) => String(x.fechacompromiso).slice(0, 10);
        if (f(final[i]) < f(final[i - 1])) throw badRequest('Las fechas de las cuotas deben ir en orden');
      }

      for (const [idcuota, c] of cambios) {
        await client.query(
          'UPDATE acuerdo_cuota SET montocuota = $1, fechacompromiso = $2 WHERE idcuota = $3',
          [c.montocuota, c.fechacompromiso, idcuota]
        );
      }
      await client.query(
        `UPDATE acuerdo SET fechacompromiso = (SELECT MIN(fechacompromiso) FROM acuerdo_cuota
                                               WHERE idacuerdo = $1 AND estado = 'activo'),
                fechamodificacion = NOW(), idusuariomod = $2
         WHERE idacuerdo = $1`,
        [acuerdo.idacuerdo, req.usuario.id]
      );

      await registrarAccionAcuerdo(client, {
        idacuerdo: acuerdo.idacuerdo,
        tipoRegistro: 'acuerdo',
        observacion: `Edicion de cuotas del pre-acuerdo (${cambios.size} cuota/s). ${comentario}`,
        idusuario: req.usuario.id,
      });

      return { success: true, editadas: cambios.size };
    });

    res.json(resultado);
  })
);

// =====================================================
// CUOTAS
// =====================================================
const SELECT_CUOTA = `
  SELECT c.idcuota, c.idacuerdo, c.nrocuota, c.orden, c.suborden, c.montocuota,
         c.fechacompromiso, c.montopagado, c.saldo,
         CASE WHEN c.estadocuota IN ('Pendiente','Parcial') AND c.fechacompromiso < CURRENT_DATE
              THEN 'Vencida' ELSE c.estadocuota END AS estadocuota,
         c.numeroreprogramacion,
         a.idcuenta, a.idproducto, a.identificacion, a.cuenta, a.nombrecompleto, a.tipo,
         a.moneda, a.deudatotal, a.montonegociado, a.cantidadcuotas, a.fechacreacion,
         a.estadoacuerdo, a.telefono,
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

/**
 * GET /api/cuotas
 *
 * Filtros: idproducto, identificacion, cuenta, nombre, estadocuota,
 * idacuerdo, desde/hasta (fecha de vencimiento) y creado_desde/creado_hasta
 * (fecha de creacion del acuerdo). Exige al menos un criterio.
 */
router.get(
  '/cuotas',
  lectura,
  asyncHandler(async (req, res) => {
    const { limite, cursor } = leerPaginacion(req);
    const w = new Filtros();

    const productos = comoArreglo(req.query.idproducto);
    if (productos) w.agregar('a.idproducto = ANY($#::uuid[])', productos);

    w.agregarSi(req.query.identificacion, 'a.identificacion = $#');
    w.agregarSi(req.query.cuenta, 'a.cuenta = $#');
    w.agregarSi(req.query.nombre, 'a.nombrecompleto ILIKE $#', (v) => `%${v}%`);
    w.agregarSi(req.query.idacuerdo, 'c.idacuerdo = $#');
    w.agregarSi(req.query.desde, 'c.fechacompromiso >= $#');
    w.agregarSi(req.query.hasta, 'c.fechacompromiso <= $#');
    w.agregarSi(req.query.creado_desde, 'a.fechacreacion >= $#');
    w.agregarSi(req.query.creado_hasta, 'a.fechacreacion < ($#::date + 1)');

    if (w.vacio) {
      throw badRequest('Indica al menos un filtro: producto, identificacion, cuenta, nombre o rango de fechas');
    }

    w.agregar("c.estado = 'activo'");
    w.agregar("a.estado = 'activo'");
    w.agregar("c.estadocuota NOT IN ('Reprogramada', 'Anulada')");
    if (req.query.estadocuota === 'Vencida') {
      w.agregar("c.estadocuota IN ('Pendiente','Parcial','Vencida') AND c.fechacompromiso < CURRENT_DATE");
    } else {
      w.agregarSi(req.query.estadocuota, 'c.estadocuota = $#');
    }
    w.agregarSi(req.query.tipo, 'a.tipo = $#');

    if (req.usuario.rol === 'Cobrador') w.agregar('a.idusuario = $#', req.usuario.id);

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

/** Cuota bloqueada con su acuerdo; valida que admita operaciones de pago. */
async function cuotaOperable(client, idcuota) {
  const r = await client.query(
    `SELECT c.*, a.tipo, a.estadoacuerdo, a.idproducto, a.estado AS estado_acuerdo
     FROM acuerdo_cuota c JOIN acuerdo a ON a.idacuerdo = c.idacuerdo
     WHERE c.idcuota = $1 AND c.estado = 'activo'
     FOR UPDATE OF c`,
    [idcuota]
  );
  const c = r.rows[0];
  if (!c) throw noEncontrado('Cuota no encontrada');
  if (c.estado_acuerdo !== 'activo' || !VIGENTES.includes(c.estadoacuerdo)) {
    throw conflicto('El acuerdo no esta vigente');
  }
  if (c.tipo !== 'acuerdo') {
    throw conflicto('Los pagos y reprogramaciones solo aplican a acuerdos aprobados, no a pre-acuerdos');
  }
  if (['Anulada', 'Reprogramada'].includes(c.estadocuota)) {
    throw conflicto(`La cuota esta ${c.estadocuota.toLowerCase()}`);
  }
  return c;
}

/**
 * POST /api/cuotas/:idcuota/pagos   { monto, fechapago, codigooperacion?, comentario }
 *
 * Las cuotas se pagan en secuencia y nunca por encima de su saldo. El pago
 * queda registrado como gestion de la cuenta con el usuario que lo confirmo.
 */
router.post(
  '/cuotas/:idcuota/pagos',
  operacion,
  asyncHandler(async (req, res) => {
    const { fechapago, idpago, codigooperacion } = req.body ?? {};
    const monto = redondear(req.body?.monto);
    if (!(monto > 0)) throw badRequest('El monto del pago debe ser mayor que cero');
    if (!fechapago) throw badRequest('La fecha de pago es obligatoria');
    if (fechapago > hoy()) throw badRequest('La fecha de pago no puede ser futura');
    const comentario = comentarioObligatorio(req.body?.comentario, 'registrar el pago');

    const pago = await enTransaccion(async (client) => {
      const c = await cuotaOperable(client, req.params.idcuota);
      if (c.estadocuota === 'Pagado') throw conflicto('La cuota ya esta pagada');

      const anterioresPendientes = await client.query(
        `SELECT 1 FROM acuerdo_cuota
         WHERE idacuerdo = $1 AND estado = 'activo'
           AND (orden < $2 OR (orden = $2 AND suborden < $3))
           AND estadocuota NOT IN ('Pagado', 'Reprogramada', 'Anulada')
         LIMIT 1`,
        [c.idacuerdo, c.orden, c.suborden]
      );
      if (anterioresPendientes.rowCount > 0) {
        throw conflicto('Hay cuotas anteriores sin pagar; las cuotas se pagan en orden');
      }

      if (monto > Number(c.saldo) + 0.009) {
        throw badRequest(`El pago (${monto.toFixed(2)}) excede el saldo de la cuota (${Number(c.saldo).toFixed(2)})`);
      }

      const siguienteNro = await client.query(
        'SELECT COALESCE(MAX(nro), 0) + 1 AS nro FROM cuota_pago WHERE idcuota = $1',
        [c.idcuota]
      );

      const insertado = await client.query(
        `INSERT INTO cuota_pago (idcuota, idacuerdo, nro, fechapago, monto, idpago, idusuario,
                                 codigooperacion, comentario)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [
          c.idcuota, c.idacuerdo, siguienteNro.rows[0].nro, fechapago, monto,
          idpago ?? null, req.usuario.id, codigooperacion?.trim() || null, comentario,
        ]
      );

      await registrarAccionAcuerdo(client, {
        idacuerdo: c.idacuerdo,
        tipoRegistro: 'pago',
        observacion: `Pago de cuota ${c.nrocuota}: ${monto.toFixed(2)} el ${fechapago}` +
          `${codigooperacion ? ` (op. ${codigooperacion})` : ''}. ${comentario}`,
        idusuario: req.usuario.id,
      });

      const estado = await client.query(
        `SELECT c.estadocuota, c.montopagado, c.saldo,
                NOT EXISTS (SELECT 1 FROM acuerdo_cuota x
                            WHERE x.idacuerdo = c.idacuerdo AND x.estado = 'activo'
                              AND x.estadocuota NOT IN ('Pagado','Reprogramada','Anulada')) AS todas_pagadas
         FROM acuerdo_cuota c WHERE c.idcuota = $1`,
        [c.idcuota]
      );

      return { ...insertado.rows[0], cuota: estado.rows[0] };
    });

    res.status(201).json(pago);
  })
);

/**
 * POST /api/cuotas/:idcuota/reprogramar
 *   { partes: [{ montocuota, fechacompromiso }], comentario }
 *
 * Parte una cuota sin pagos en hasta N cuotas (N configurado en el producto).
 * Las partes deben sumar el monto de la cuota y vencer antes que la cuota
 * siguiente. Cada cuota admite como maximo dos reprogramaciones.
 */
router.post(
  '/cuotas/:idcuota/reprogramar',
  operacion,
  asyncHandler(async (req, res) => {
    const comentario = comentarioObligatorio(req.body?.comentario, 'reprogramar la cuota');
    // Compatibilidad: { montocuota, fechacompromiso } equivale a una sola parte.
    const partes = Array.isArray(req.body?.partes)
      ? req.body.partes
      : req.body?.montocuota
        ? [{ montocuota: req.body.montocuota, fechacompromiso: req.body.fechacompromiso }]
        : [];
    if (partes.length === 0) throw badRequest('Indica al menos una cuota reprogramada');

    const nuevas = await enTransaccion(async (client) => {
      const c = await cuotaOperable(client, req.params.idcuota);
      if (Number(c.montopagado) > 0) throw conflicto('No se puede reprogramar una cuota con pagos parciales');
      if (c.numeroreprogramacion >= 2) throw conflicto('Esta cuota ya alcanzo el maximo de dos reprogramaciones');

      const { max_cuotas_reprogramacion: maxPartes } = await leerConfigProducto(c.idproducto, client);
      if (partes.length > maxPartes) {
        throw badRequest(`Una cuota se puede reprogramar en como maximo ${maxPartes} cuota(s)`);
      }

      const suma = redondear(partes.reduce((acc, p) => acc + Number(p.montocuota || 0), 0));
      if (Math.abs(suma - Number(c.montocuota)) > 0.009) {
        throw badRequest(`Las cuotas reprogramadas suman ${suma.toFixed(2)} y deben sumar ${Number(c.montocuota).toFixed(2)}`);
      }

      const siguiente = await client.query(
        `SELECT MIN(fechacompromiso) AS fecha FROM acuerdo_cuota
         WHERE idacuerdo = $1 AND estado = 'activo' AND orden > $2
           AND estadocuota NOT IN ('Reprogramada', 'Anulada')`,
        [c.idacuerdo, c.orden]
      );
      const limite = siguiente.rows[0].fecha; // 'YYYY-MM-DD' (ver db.js)

      let anterior = hoy();
      partes.forEach((p, i) => {
        if (!(Number(p.montocuota) > 0)) throw badRequest(`La parte ${i + 1} debe tener un monto mayor que cero`);
        if (!p.fechacompromiso) throw badRequest(`La parte ${i + 1} no tiene fecha`);
        if (p.fechacompromiso < anterior) throw badRequest('Las fechas reprogramadas deben ser futuras y en orden');
        if (limite && p.fechacompromiso > limite) {
          throw badRequest(`Las fechas reprogramadas no pueden superar la fecha de la siguiente cuota (${limite})`);
        }
        anterior = p.fechacompromiso;
      });

      await client.query("UPDATE acuerdo_cuota SET estadocuota = 'Reprogramada' WHERE idcuota = $1", [c.idcuota]);

      const insertadas = await client.query(
        `INSERT INTO acuerdo_cuota
           (idacuerdo, nrocuota, orden, suborden, montocuota, fechacompromiso,
            numeroreprogramacion, idcuotaorigen)
         SELECT $1, $2, $3, p.suborden, p.monto, p.fecha, $4, $5
         FROM UNNEST($6::int[], $7::numeric[], $8::date[]) AS p(suborden, monto, fecha)
         RETURNING *`,
        [
          c.idacuerdo,
          c.nrocuota, // la numeracion visible no cambia
          c.orden,
          c.numeroreprogramacion + 1,
          c.idcuota,
          // (orden, suborden) mantiene el orden de pago: la primera
          // reprogramacion numera las partes 100, 200...; la segunda parte
          // una de ellas en 101, 102..., que siguen quedando antes de 200.
          partes.map((_, i) => {
            if (partes.length === 1) return c.suborden;
            return c.numeroreprogramacion === 0 ? c.suborden + (i + 1) * 100 : c.suborden + i + 1;
          }),
          partes.map((p) => redondear(p.montocuota)),
          partes.map((p) => p.fechacompromiso),
        ]
      );

      await registrarAccionAcuerdo(client, {
        idacuerdo: c.idacuerdo,
        tipoRegistro: 'reprogramacion',
        observacion: `Reprogramacion de cuota ${c.nrocuota} en ${partes.length} cuota(s): ` +
          partes.map((p) => `${redondear(p.montocuota).toFixed(2)} al ${p.fechacompromiso}`).join(', ') +
          `. ${comentario}`,
        idusuario: req.usuario.id,
      });

      return insertadas.rows;
    });

    res.status(201).json(nuevas);
  })
);

export default router;
