import { Router } from 'express';
import { q } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { CONFIG_POR_DEFECTO, leerConfigProducto } from '../lib/producto.js';
import { lectura } from '../middleware/auth.js';

// Indicadores de desempeno (dashboard operativo) y Resultados por base.
//
// Definiciones (iguales en todo el modulo):
//   CEF  contacto efectivo: el titular atendio (CD) o se tipifico un
//        compromiso/pago (PP, CV, PA, PAG).
//   TRE  contacto con tercero (CI).
//   NOC  no contacto.
//   PDP  promesa de pago: acuerdos y pre-acuerdos creados por el agente.
const router = Router();

const CEF = ['CD', 'PP', 'CV', 'PA', 'PAG'];
const COMPROMISO = ['PP', 'CV', 'PA'];
const ROLES_GLOBALES = ['Administrador', 'Supervisor', 'Analista', 'Contador'];

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const hoy = () => new Date().toLocaleDateString('en-CA');

function leerRango(req, maxDias = 93) {
  const desde = req.query.desde || hoy();
  const hasta = req.query.hasta || desde;
  if (!FECHA.test(desde) || !FECHA.test(hasta)) throw badRequest('Las fechas deben tener formato AAAA-MM-DD');
  if (desde > hasta) throw badRequest('La fecha desde no puede ser mayor que la fecha hasta');
  const dias = (new Date(hasta) - new Date(desde)) / 86_400_000 + 1;
  if (dias > maxDias) throw badRequest(`El rango no puede superar ${maxDias} dias`);
  return { desde, hasta, dias };
}

/**
 * Alcance del agente: un Cobrador solo ve lo suyo; los demas ven el usuario
 * que pidan, todos ('todos') o, por defecto, el suyo.
 */
function leerAgente(req) {
  if (!ROLES_GLOBALES.includes(req.usuario.rol)) return req.usuario.id;
  const pedido = req.query.idusuario;
  if (pedido === 'todos') return null;
  return pedido || req.usuario.id;
}

/**
 * Filtros comunes. $1 desde, $2 hasta, $3 idusuario|null, $4 idproducto|null,
 * $5 idbase|null. La base se resuelve por la cuenta gestionada.
 */
function parametros(req) {
  const { desde, hasta, dias } = leerRango(req);
  return {
    desde, hasta, dias,
    params: [desde, hasta, leerAgente(req), req.query.idproducto || null, req.query.idbase || null],
  };
}

const FILTRO_GESTION = `
  g.fechagestion >= $1::date AND g.fechagestion < $2::date + 1
  AND g.tipo_registro IN ('gestion', 'acuerdo') AND g.estado = 'activo'
  AND ($3::uuid IS NULL OR g.idusuario = $3)
  AND ($4::uuid IS NULL OR g.idproducto = $4)
  AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM cuenta_gestion cb WHERE cb.idcuenta = g.idcuenta AND cb.idbase = $5))`;

const FILTRO_ACUERDO = `
  a.fechacreacion >= $1::date AND a.fechacreacion < $2::date + 1
  AND ($3::uuid IS NULL OR a.idusuario = $3)
  AND ($4::uuid IS NULL OR a.idproducto = $4)
  AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM cuenta_gestion cb WHERE cb.idcuenta = a.idcuenta AND cb.idbase = $5))`;

// Pagos confirmados en el periodo sobre acuerdos del agente.
const FILTRO_PAGO = `
  cp.estado = 'activo' AND cp.fechapago BETWEEN $1::date AND $2::date
  AND ($3::uuid IS NULL OR a.idusuario = $3)
  AND ($4::uuid IS NULL OR a.idproducto = $4)
  AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM cuenta_gestion cb WHERE cb.idcuenta = a.idcuenta AND cb.idbase = $5))`;

// Cuotas comprometidas para el periodo (cumplimiento de PDP).
const FILTRO_CUOTA = `
  c.estado = 'activo' AND c.estadocuota NOT IN ('Reprogramada', 'Anulada')
  AND a.estado = 'activo' AND a.estadoacuerdo NOT IN ('Eliminado', 'No Aprobado')
  AND ($3::uuid IS NULL OR a.idusuario = $3)
  AND ($4::uuid IS NULL OR a.idproducto = $4)
  AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM cuenta_gestion cb WHERE cb.idcuenta = a.idcuenta AND cb.idbase = $5))`;

/**
 * GET /api/indicadores?desde&hasta&idusuario&idproducto&idbase
 * Todo el dashboard en una llamada; la pantalla la repite cada 30 s.
 */
router.get(
  '/indicadores',
  lectura,
  asyncHandler(async (req, res) => {
    const { desde, hasta, dias, params } = parametros(req);

    const [kpis, compromisos, pagos, recaudo, pdpDia, rendimientoDia, comparativo] = await Promise.all([
      q(
        `SELECT COUNT(*)::int AS gestiones,
                COUNT(DISTINCT g.idcuenta)::int AS clientes,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = ANY($6::text[]))::int AS cef,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = 'CD')::int AS contacto_directo,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = 'CI')::int AS tre,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = 'NOC')::int AS noc
         FROM gestion g WHERE ${FILTRO_GESTION}`,
        [...params, CEF]
      ),
      q(
        `SELECT COUNT(*)::int AS cantidad, COALESCE(SUM(a.montonegociado), 0)::float AS monto
         FROM acuerdo a WHERE ${FILTRO_ACUERDO}`,
        params
      ),
      q(
        `SELECT COUNT(*)::int AS cantidad, COALESCE(SUM(cp.monto), 0)::float AS monto
         FROM cuota_pago cp JOIN acuerdo a ON a.idacuerdo = cp.idacuerdo
         WHERE ${FILTRO_PAGO}`,
        params
      ),
      // Recaudo: pagos del cargue del banco sobre cuentas con acuerdo del agente.
      q(
        `SELECT COALESCE(SUM(p.montopago), 0)::float AS monto, COUNT(*)::int AS cantidad
         FROM pagos p
         WHERE p.estado = 'activo' AND p.fechapago BETWEEN $1::date AND $2::date
           AND EXISTS (
             SELECT 1 FROM acuerdo a
             WHERE a.identificacion = p.identificacion AND a.cuenta = p.cuenta AND a.estado = 'activo'
               AND ($3::uuid IS NULL OR a.idusuario = $3)
               AND ($4::uuid IS NULL OR a.idproducto = $4)
               AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM cuenta_gestion cb WHERE cb.idcuenta = a.idcuenta AND cb.idbase = $5)))`,
        params
      ),
      q(
        `SELECT c.fechacompromiso::text AS dia,
                COALESCE(SUM(c.montopagado), 0)::float AS pagado,
                COALESCE(SUM(GREATEST(c.montocuota - c.montopagado, 0)), 0)::float AS sin_pagar
         FROM acuerdo_cuota c JOIN acuerdo a ON a.idacuerdo = c.idacuerdo
         WHERE c.fechacompromiso BETWEEN $1::date AND $2::date AND ${FILTRO_CUOTA}
         GROUP BY c.fechacompromiso ORDER BY c.fechacompromiso`,
        params
      ),
      q(
        `SELECT (g.fechagestion::date)::text AS dia,
                COUNT(*)::int AS gestiones,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = ANY($6::text[]))::int AS cef,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = ANY($7::text[]))::int AS compromisos
         FROM gestion g WHERE ${FILTRO_GESTION}
         GROUP BY 1 ORDER BY 1`,
        [...params, CEF, COMPROMISO]
      ),
      comparativoAgentes(params),
    ]);

    // Metas diarias del producto por los dias del periodo (y por agente si son todos).
    const config = req.query.idproducto ? await leerConfigProducto(req.query.idproducto) : CONFIG_POR_DEFECTO;
    const diasTranscurridos = Math.max(1, Math.min(dias, (new Date(hoy()) - new Date(desde)) / 86_400_000 + 1));
    const agentes = params[2] ? 1 : Math.max(1, comparativo.length);
    const factor = diasTranscurridos * agentes;

    const k = kpis[0];
    res.json({
      periodo: { desde, hasta },
      kpis: {
        clientes_gestionados: k.clientes,
        gestiones: k.gestiones,
        contacto_directo: k.contacto_directo,
        cef: k.cef,
        compromisos: compromisos[0].cantidad,
        monto_compromisos: compromisos[0].monto,
        pagos_confirmados: pagos[0].cantidad,
        monto_pagos_confirmados: pagos[0].monto,
        monto_recaudo: recaudo[0].monto,
      },
      contactabilidad: { cef: k.cef, tre: k.tre, noc: k.noc, total: k.gestiones },
      pdpPorDia: pdpDia,
      rendimientoPorDia: rendimientoDia,
      comparativo,
      metas: {
        dias: diasTranscurridos,
        agentes,
        meta: {
          gestiones: Number(config.meta_gestiones) * factor,
          cef: Number(config.meta_contactos) * factor,
          compromisos: Number(config.meta_compromisos) * factor,
          monto_compromisos: Number(config.meta_monto_compromisos) * factor,
          monto_pagos: Number(config.meta_monto_pagos) * factor,
        },
        real: {
          gestiones: k.gestiones,
          cef: k.cef,
          compromisos: compromisos[0].cantidad,
          monto_compromisos: compromisos[0].monto,
          monto_pagos: pagos[0].monto,
        },
      },
    });
  })
);

/** Desglose por hora de un dia (al hacer clic en el grafico). */
router.get(
  '/indicadores/hora',
  lectura,
  asyncHandler(async (req, res) => {
    const dia = req.query.dia;
    if (!dia || !FECHA.test(dia)) throw badRequest('Indique el dia (AAAA-MM-DD)');
    req.query.desde = dia;
    req.query.hasta = dia;
    const { params } = parametros(req);

    const [rendimiento, pdp] = await Promise.all([
      q(
        `SELECT EXTRACT(HOUR FROM g.fechagestion)::int AS hora,
                COUNT(*)::int AS gestiones,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = ANY($6::text[]))::int AS cef,
                COUNT(*) FILTER (WHERE g.codtipotipificacion = ANY($7::text[]))::int AS compromisos
         FROM gestion g WHERE ${FILTRO_GESTION}
         GROUP BY 1 ORDER BY 1`,
        [...params, CEF, COMPROMISO]
      ),
      // Las cuotas que vencen ese dia, segun la hora en que se negociaron.
      q(
        `SELECT EXTRACT(HOUR FROM COALESCE(a.fechagestion, a.fechacreacion))::int AS hora,
                COALESCE(SUM(c.montopagado), 0)::float AS pagado,
                COALESCE(SUM(GREATEST(c.montocuota - c.montopagado, 0)), 0)::float AS sin_pagar
         FROM acuerdo_cuota c JOIN acuerdo a ON a.idacuerdo = c.idacuerdo
         WHERE c.fechacompromiso BETWEEN $1::date AND $2::date AND ${FILTRO_CUOTA}
         GROUP BY 1 ORDER BY 1`,
        params
      ),
    ]);

    res.json({ dia, rendimiento, pdp });
  })
);

/** Ranking de agentes del mismo producto/base y periodo. */
async function comparativoAgentes(params) {
  // El comparativo ignora el filtro de agente: compara a todos los del alcance.
  const p = [params[0], params[1], null, params[3], params[4]];
  return q(
    `WITH g AS (
       SELECT g.idusuario,
              COUNT(*)::int AS q_gest,
              COUNT(*) FILTER (WHERE g.codtipotipificacion = ANY($6::text[]))::int AS q_cef,
              COUNT(*) FILTER (WHERE g.codtipotipificacion = 'CI')::int AS q_tre,
              COUNT(*) FILTER (WHERE g.codtipotipificacion = 'NOC')::int AS q_noc
       FROM gestion g WHERE ${FILTRO_GESTION}
       GROUP BY g.idusuario
     ), a AS (
       SELECT a.idusuario, COUNT(*)::int AS q_pdp, SUM(a.montonegociado)::float AS monto_pdp
       FROM acuerdo a WHERE ${FILTRO_ACUERDO}
       GROUP BY a.idusuario
     ), pg AS (
       SELECT a.idusuario, COUNT(*)::int AS q_pago, SUM(cp.monto)::float AS monto_pago
       FROM cuota_pago cp JOIN acuerdo a ON a.idacuerdo = cp.idacuerdo
       WHERE ${FILTRO_PAGO}
       GROUP BY a.idusuario
     )
     SELECT u.id AS idusuario, u.nombre_completo AS agente,
            COALESCE(g.q_gest, 0) AS q_gest, COALESCE(g.q_cef, 0) AS q_cef,
            COALESCE(g.q_tre, 0) AS q_tre, COALESCE(g.q_noc, 0) AS q_noc,
            CASE WHEN COALESCE(g.q_gest, 0) = 0 THEN 0
                 ELSE ROUND(100.0 * g.q_cef / g.q_gest, 1)::float END AS pct_cef,
            COALESCE(a.q_pdp, 0) AS q_pdp, COALESCE(a.monto_pdp, 0) AS monto_pdp,
            COALESCE(pg.q_pago, 0) AS q_pago, COALESCE(pg.monto_pago, 0) AS monto_pago
     FROM perfiles_usuario u
     LEFT JOIN g ON g.idusuario = u.id
     LEFT JOIN a ON a.idusuario = u.id
     LEFT JOIN pg ON pg.idusuario = u.id
     WHERE g.idusuario IS NOT NULL OR a.idusuario IS NOT NULL OR pg.idusuario IS NOT NULL
     ORDER BY monto_pdp DESC, q_gest DESC
     LIMIT 200`,
    [...p, CEF]
  );
}

// =====================================================
// RESULTADOS POR BASE
// =====================================================

/**
 * GET /api/resultados?idbase&agrupar=segmento|agente
 *
 * Indicadores de gestion de la cartera de una base. Por segmento se calcula
 * sobre cuenta_gestion (estado actual de cada cuenta); por agente, sobre las
 * gestiones registradas en la base desde que se creo.
 */
router.get(
  '/resultados',
  lectura,
  asyncHandler(async (req, res) => {
    const { idbase } = req.query;
    const agrupar = req.query.agrupar === 'agente' ? 'agente' : 'segmento';
    if (!idbase) throw badRequest('Seleccione la base');

    const base = (
      await q(
        `SELECT b.idbase, b.nombre, b.idproducto, p.nombre AS producto, b.fechacreacion, b.estado
         FROM bases b JOIN productos p ON p.idproducto = b.idproducto WHERE b.idbase = $1`,
        [idbase]
      )
    )[0];
    if (!base) throw noEncontrado('Base no encontrada');

    const filas = agrupar === 'agente' ? await resultadosPorAgente(base) : await resultadosPorSegmento(base);
    res.json({ base, agrupar, filas, actualizado: new Date().toISOString() });
  })
);

async function resultadosPorSegmento(base) {
  return q(
    `WITH cuentas AS (
       SELECT cg.idcuenta, cg.identificacion, cg.cuenta, cg.deudatotal, cg.total_gestiones,
              cg.fecha_ultima_gestion, cg.idacuerdo_vigente,
              COALESCE(s.nombre, 'Sin segmento') AS grupo,
              tt.codtipotipificacion AS mejor
       FROM cuenta_gestion cg
       LEFT JOIN cartera_segmento cs
         ON cs.idbase = cg.idbase AND cs.identificacion = cg.identificacion AND cs.estado = 'activo'
       LEFT JOIN segmento s ON s.idsegmento = cs.idsegmento
       LEFT JOIN tipificacion t ON t.idtipificacion = cg.idtipificacion_mejor
       LEFT JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
       WHERE cg.idbase = $1 AND cg.estado = 'activo'
     ), acuerdos AS (
       SELECT a.idcuenta, COUNT(*)::int AS q, SUM(a.montonegociado) AS monto
       FROM acuerdo a JOIN cuentas c ON c.idcuenta = a.idcuenta
       WHERE a.estado = 'activo' AND a.estadoacuerdo NOT IN ('Eliminado', 'No Aprobado')
       GROUP BY a.idcuenta
     ), pagos_cuota AS (
       SELECT a.idcuenta, SUM(cp.monto) AS monto
       FROM cuota_pago cp JOIN acuerdo a ON a.idacuerdo = cp.idacuerdo
       JOIN cuentas c ON c.idcuenta = a.idcuenta
       WHERE cp.estado = 'activo'
       GROUP BY a.idcuenta
     ), recaudo AS (
       SELECT c.idcuenta, SUM(p.montopago) AS monto
       FROM pagos p JOIN cuentas c ON c.identificacion = p.identificacion AND c.cuenta = p.cuenta
       WHERE p.estado = 'activo' AND p.fechapago >= $2::date
       GROUP BY c.idcuenta
     )
     SELECT c.grupo,
            COUNT(*)::int AS cuentas,
            COUNT(DISTINCT c.identificacion)::int AS clientes,
            COALESCE(SUM(c.deudatotal), 0)::float AS deuda,
            COUNT(*) FILTER (WHERE c.fecha_ultima_gestion IS NOT NULL)::int AS gestionadas,
            COUNT(*) FILTER (WHERE c.fecha_ultima_gestion IS NULL)::int AS sin_gestion,
            COALESCE(SUM(c.total_gestiones), 0)::int AS gestiones,
            COUNT(*) FILTER (WHERE c.mejor = ANY($3::text[]))::int AS contactadas,
            COUNT(*) FILTER (WHERE c.mejor = 'CI')::int AS con_tercero,
            COUNT(*) FILTER (WHERE c.mejor = 'NOC')::int AS no_contactadas,
            COUNT(*) FILTER (WHERE c.idacuerdo_vigente IS NOT NULL)::int AS con_acuerdo_vigente,
            COALESCE(SUM(ac.q), 0)::int AS compromisos,
            COALESCE(SUM(ac.monto), 0)::float AS monto_compromisos,
            COALESCE(SUM(pc.monto), 0)::float AS monto_pagos,
            COALESCE(SUM(r.monto), 0)::float AS monto_recaudo
     FROM cuentas c
     LEFT JOIN acuerdos ac ON ac.idcuenta = c.idcuenta
     LEFT JOIN pagos_cuota pc ON pc.idcuenta = c.idcuenta
     LEFT JOIN recaudo r ON r.idcuenta = c.idcuenta
     GROUP BY c.grupo
     ORDER BY (c.grupo = 'Sin segmento'), c.grupo`,
    [base.idbase, base.fechacreacion, CEF]
  );
}

async function resultadosPorAgente(base) {
  return q(
    `WITH g AS (
       SELECT g.idusuario,
              COUNT(*)::int AS gestiones,
              COUNT(DISTINCT g.idcuenta)::int AS gestionadas,
              COUNT(DISTINCT g.identificacion)::int AS clientes,
              COUNT(DISTINCT g.idcuenta) FILTER (WHERE g.codtipotipificacion = ANY($3::text[]))::int AS contactadas,
              COUNT(DISTINCT g.idcuenta) FILTER (WHERE g.codtipotipificacion = 'CI')::int AS con_tercero,
              COUNT(DISTINCT g.idcuenta) FILTER (WHERE g.codtipotipificacion = 'NOC')::int AS no_contactadas
       FROM gestion g
       JOIN cuenta_gestion cg ON cg.idcuenta = g.idcuenta AND cg.idbase = $1
       WHERE g.fechagestion >= $2 AND g.tipo_registro IN ('gestion', 'acuerdo') AND g.estado = 'activo'
       GROUP BY g.idusuario
     ), a AS (
       SELECT a.idusuario, COUNT(*)::int AS compromisos, SUM(a.montonegociado) AS monto
       FROM acuerdo a JOIN cuenta_gestion cg ON cg.idcuenta = a.idcuenta AND cg.idbase = $1
       WHERE a.estado = 'activo' AND a.estadoacuerdo NOT IN ('Eliminado', 'No Aprobado')
       GROUP BY a.idusuario
     ), pg AS (
       SELECT a.idusuario, SUM(cp.monto) AS monto
       FROM cuota_pago cp JOIN acuerdo a ON a.idacuerdo = cp.idacuerdo
       JOIN cuenta_gestion cg ON cg.idcuenta = a.idcuenta AND cg.idbase = $1
       WHERE cp.estado = 'activo'
       GROUP BY a.idusuario
     )
     SELECT u.nombre_completo AS grupo,
            COALESCE(g.gestionadas, 0) AS gestionadas,
            COALESCE(g.clientes, 0) AS clientes,
            COALESCE(g.gestiones, 0) AS gestiones,
            COALESCE(g.contactadas, 0) AS contactadas,
            COALESCE(g.con_tercero, 0) AS con_tercero,
            COALESCE(g.no_contactadas, 0) AS no_contactadas,
            COALESCE(a.compromisos, 0) AS compromisos,
            COALESCE(a.monto, 0)::float AS monto_compromisos,
            COALESCE(pg.monto, 0)::float AS monto_pagos
     FROM perfiles_usuario u
     LEFT JOIN g ON g.idusuario = u.id
     LEFT JOIN a ON a.idusuario = u.id
     LEFT JOIN pg ON pg.idusuario = u.id
     WHERE g.idusuario IS NOT NULL OR a.idusuario IS NOT NULL
     ORDER BY gestiones DESC, u.nombre_completo`,
    [base.idbase, base.fechacreacion, CEF]
  );
}

export default router;
