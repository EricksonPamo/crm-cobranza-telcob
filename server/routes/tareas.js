import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, conflicto, noEncontrado, prohibido } from '../lib/http.js';
import { administracion, operacion } from '../middleware/auth.js';
import { leerConfigProducto } from '../lib/producto.js';

// Tareas: el supervisor carga una lista de identificaciones de una base,
// asigna usuarios y una ventana de tiempo. El avance se mide con las
// gestiones registradas sobre esas identificaciones dentro de la ventana
// por los usuarios asignados a la tarea; las de otros usuarios no cuentan.
const router = Router();

const MAX_IDENTIFICACIONES = 50_000;
const limpiar = (v) => String(v ?? '').trim();

/** Una tarea finalizada (su ventana ya termino) no se modifica. */
const MSG_FINALIZADA = 'La tarea esta finalizada y ya no se puede modificar';
const finalizada = (tarea) => new Date(tarea.fechafin) < new Date();

const esGestor = (usuario) => ['Administrador', 'Supervisor'].includes(usuario.rol);

/** Identificaciones normalizadas y sin repetir. */
function leerIdentificaciones(valor) {
  const lista = Array.isArray(valor) ? valor : [];
  const unicas = [...new Set(lista.map(limpiar).filter(Boolean))];
  if (unicas.length > MAX_IDENTIFICACIONES) {
    throw badRequest(`Maximo ${MAX_IDENTIFICACIONES} identificaciones por tarea`);
  }
  return unicas;
}

function leerVentana(d, actual = {}) {
  const inicio = d.fechainicio ?? actual.fechainicio;
  const fin = d.fechafin ?? actual.fechafin;
  if (!inicio || !fin) throw badRequest('La fecha y hora de inicio y fin son obligatorias');
  const ini = new Date(inicio);
  const fi = new Date(fin);
  if (Number.isNaN(ini.getTime()) || Number.isNaN(fi.getTime())) throw badRequest('Fecha u hora invalida');
  if (fi <= ini) throw badRequest('La fecha de fin debe ser posterior a la de inicio');
  return { fechainicio: ini.toISOString(), fechafin: fi.toISOString() };
}

/** Valida contra la base y agrega; devuelve cuantas entraron y cuales no existen. */
async function agregarIdentificaciones(client, tarea, identificaciones, idusuario) {
  if (identificaciones.length === 0) return { agregadas: 0, noEncontradas: [] };
  const enBase = await client.query(
    `SELECT DISTINCT identificacion FROM cuenta_gestion
     WHERE idbase = $1 AND estado = 'activo' AND identificacion = ANY($2::text[])`,
    [tarea.idbase, identificaciones]
  );
  const validas = new Set(enBase.rows.map((r) => r.identificacion));
  const aAgregar = identificaciones.filter((i) => validas.has(i));
  let agregadas = 0;
  if (aAgregar.length) {
    const r = await client.query(
      `INSERT INTO tarea_detalle (idtarea, identificacion, idusuario)
       SELECT $1, i, $2 FROM UNNEST($3::text[]) AS i
       ON CONFLICT (idtarea, identificacion) DO NOTHING`,
      [tarea.idtarea, idusuario, aAgregar]
    );
    agregadas = r.rowCount;
  }
  return { agregadas, noEncontradas: identificaciones.filter((i) => !validas.has(i)) };
}

async function reemplazarUsuarios(client, idtarea, usuarios) {
  const ids = [...new Set((Array.isArray(usuarios) ? usuarios : []).filter(Boolean))];
  if (ids.length === 0) throw badRequest('Asigne al menos un usuario a la tarea');
  const activos = await client.query(
    "SELECT id FROM perfiles_usuario WHERE id = ANY($1::uuid[]) AND estado = 'activo'",
    [ids]
  );
  if (activos.rowCount !== ids.length) throw badRequest('Algun usuario asignado no existe o esta inactivo');
  await client.query('DELETE FROM tarea_usuario WHERE idtarea = $1', [idtarea]);
  await client.query(
    'INSERT INTO tarea_usuario (idtarea, idusuario) SELECT $1, u FROM UNNEST($2::uuid[]) AS u',
    [idtarea, ids]
  );
}

const SELECT_TAREA = `
  SELECT t.idtarea, t.idproducto, p.nombre AS producto, t.idbase, b.nombre AS base,
         t.nombre, t.descripcion, t.fechainicio, t.fechafin, t.estado, t.fechacreacion,
         pu.nombre_completo AS creadopor,
         CASE WHEN t.estado = 'inactivo' THEN 'Anulada'
              WHEN NOW() < t.fechainicio THEN 'Programada'
              WHEN NOW() > t.fechafin THEN 'Finalizada'
              ELSE 'En curso' END AS situacion,
         (SELECT COUNT(*)::int FROM tarea_detalle td WHERE td.idtarea = t.idtarea) AS identificaciones,
         (SELECT COUNT(DISTINCT td.identificacion)::int
          FROM tarea_detalle td
          JOIN gestion g ON g.identificacion = td.identificacion
           AND g.idproducto = t.idproducto
           AND g.fechagestion BETWEEN t.fechainicio AND t.fechafin
           AND EXISTS (SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = g.idusuario)
           AND g.tipo_registro IN ('gestion', 'acuerdo')
          WHERE td.idtarea = t.idtarea) AS gestionadas,
         COALESCE((SELECT json_agg(json_build_object('id', u.id, 'nombre', u.nombre_completo) ORDER BY u.nombre_completo)
                   FROM tarea_usuario tu JOIN perfiles_usuario u ON u.id = tu.idusuario
                   WHERE tu.idtarea = t.idtarea), '[]') AS usuarios
  FROM tarea t
  JOIN productos p ON p.idproducto = t.idproducto
  JOIN bases b ON b.idbase = t.idbase
  JOIN perfiles_usuario pu ON pu.id = t.idusuario
`;

/**
 * GET /api/tareas?idproducto&idbase&situacion
 * Supervisor/Administrador ven todas; un Asesor solo las suyas activas.
 * Con ?mias=1 (modulo Tareas, ejecucion) cualquier perfil ve solo las tareas
 * activas a las que esta asignado, con sus pendientes y sus propias gestiones.
 */
router.get(
  '/tareas',
  operacion,
  asyncHandler(async (req, res) => {
    const mias = req.query.mias === '1';
    const propias = mias || !esGestor(req.usuario);
    const filas = await q(
      `${SELECT_TAREA}
       WHERE ($1::uuid IS NULL OR t.idproducto = $1)
         AND ($2::uuid IS NULL OR t.idbase = $2)
         AND (NOT $3::boolean OR (t.estado = 'activo' AND EXISTS (
               SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = $4)))
         AND ($5::boolean OR t.estado = 'activo')
       ORDER BY t.fechainicio DESC
       LIMIT 500`,
      [req.query.idproducto || null, req.query.idbase || null, propias, req.usuario.id, !mias && req.query.anuladas === '1']
    );
    if (mias && filas.length) {
      // Clientes que gestiono el propio usuario en cada tarea (dentro de la ventana).
      const propiasGest = await q(
        `SELECT t.idtarea, COUNT(DISTINCT td.identificacion)::int AS mis_gestionadas
         FROM tarea t
         JOIN tarea_detalle td ON td.idtarea = t.idtarea
         JOIN gestion g ON g.identificacion = td.identificacion AND g.idproducto = t.idproducto
              AND g.fechagestion BETWEEN t.fechainicio AND t.fechafin
              AND g.tipo_registro IN ('gestion', 'acuerdo')
              AND g.idusuario = $2
         WHERE t.idtarea = ANY($1::uuid[])
         GROUP BY t.idtarea`,
        [filas.map((x) => x.idtarea), req.usuario.id]
      );
      const porTarea = new Map(propiasGest.map((x) => [x.idtarea, x.mis_gestionadas]));
      for (const x of filas) x.mis_gestionadas = porTarea.get(x.idtarea) ?? 0;
    }
    res.json(filas);
  })
);

/** Detalle con identificaciones y su avance. */
router.get(
  '/tareas/:id',
  operacion,
  asyncHandler(async (req, res) => {
    const tarea = (await q(`${SELECT_TAREA} WHERE t.idtarea = $1`, [req.params.id]))[0];
    if (!tarea) throw noEncontrado('Tarea no encontrada');
    if (!esGestor(req.usuario) && !tarea.usuarios.some((u) => u.id === req.usuario.id)) {
      throw prohibido('La tarea no esta asignada a su usuario');
    }

    const detalle = await q(
      `SELECT td.identificacion,
              c.idcuenta, c.nombrecompleto, c.cuentas, c.deudatotal,
              g.fechagestion AS ultima_gestion, g.codtipotipificacion AS ultima_tipificacion,
              pu.nombre_completo AS gestionado_por,
              COALESCE(g.gestiones, 0)::int AS gestiones
       FROM tarea_detalle td
       JOIN tarea t ON t.idtarea = td.idtarea
       LEFT JOIN LATERAL (
         SELECT MIN(cg.idcuenta::text)::uuid AS idcuenta, MAX(cg.nombrecompleto) AS nombrecompleto,
                COUNT(*)::int AS cuentas, SUM(cg.deudatotal) AS deudatotal
         FROM cuenta_gestion cg
         WHERE cg.idbase = t.idbase AND cg.identificacion = td.identificacion AND cg.estado = 'activo'
       ) c ON true
       LEFT JOIN LATERAL (
         SELECT x.fechagestion, x.codtipotipificacion, x.idusuario,
                COUNT(*) OVER () AS gestiones
         FROM gestion x
         WHERE x.identificacion = td.identificacion AND x.idproducto = t.idproducto
           AND x.fechagestion BETWEEN t.fechainicio AND t.fechafin
           AND EXISTS (SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = x.idusuario)
           AND x.tipo_registro IN ('gestion', 'acuerdo')
         ORDER BY x.fechagestion DESC LIMIT 1
       ) g ON true
       LEFT JOIN perfiles_usuario pu ON pu.id = g.idusuario
       WHERE td.idtarea = $1
       ORDER BY (g.fechagestion IS NOT NULL), td.identificacion
       LIMIT 5000`,
      [req.params.id]
    );

    res.json({ tarea, detalle });
  })
);

/** Gestiones de una identificacion hechas dentro de la ventana de la tarea. */
router.get(
  '/tareas/:id/gestiones/:identificacion',
  operacion,
  asyncHandler(async (req, res) => {
    const tarea = (await q(`${SELECT_TAREA} WHERE t.idtarea = $1`, [req.params.id]))[0];
    if (!tarea) throw noEncontrado('Tarea no encontrada');
    if (!esGestor(req.usuario) && !tarea.usuarios.some((u) => u.id === req.usuario.id)) {
      throw prohibido('La tarea no esta asignada a su usuario');
    }
    res.json(
      await q(
        `SELECT g.idgestion, g.fechagestion, g.cuenta, g.telefono, g.codtipotipificacion, g.observacion,
                g.tipo_registro, ti.resultado AS tipificacion, tt.nombre AS tipo_contacto, cc.nombre AS canal,
                rnp.nombre AS razon_nopago, pu.nombre_completo AS agente,
                a.montonegociado AS monto_acuerdo, a.cantidadcuotas AS cuotas
         FROM tarea t
         JOIN gestion g ON g.identificacion = $2 AND g.idproducto = t.idproducto
              AND g.fechagestion BETWEEN t.fechainicio AND t.fechafin
              AND EXISTS (SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = g.idusuario)
              AND g.tipo_registro IN ('gestion', 'acuerdo')
         JOIN tipificacion ti ON ti.idtipificacion = g.idtipificacion
         JOIN tipificacion_tipo tt ON tt.idtipotipificacion = g.idtipotipificacion
         JOIN canal_comunicacion cc ON cc.idcanalcomunicacion = g.idcanalcomunicacion
         JOIN perfiles_usuario pu ON pu.id = g.idusuario
         LEFT JOIN razon_nopago rnp ON rnp.idrazonnopago = g.idrazonnopago
         LEFT JOIN acuerdo a ON a.idacuerdo = g.idacuerdo
         WHERE t.idtarea = $1
         ORDER BY g.fechagestion DESC`,
        [req.params.id, req.params.identificacion]
      )
    );
  })
);

/**
 * GET /api/tareas/:id/indicadores
 * Indicadores de gestion de la tarea: totales (tarjetas) y una fila por usuario.
 * Cuenta las gestiones sobre las identificaciones de la tarea dentro de su
 * ventana, igual que el avance. Promesas (PP) y convenios (CV) son los acuerdos
 * generados en esas gestiones, con el monto negociado.
 * Lista a todos los usuarios asignados, aunque no tengan gestiones. Las gestiones
 * de usuarios no asignados a la tarea no cuentan (tampoco en el avance).
 */
router.get(
  '/tareas/:id/indicadores',
  operacion,
  asyncHandler(async (req, res) => {
    const tarea = (await q(`${SELECT_TAREA} WHERE t.idtarea = $1`, [req.params.id]))[0];
    if (!tarea) throw noEncontrado('Tarea no encontrada');
    if (!esGestor(req.usuario) && !tarea.usuarios.some((u) => u.id === req.usuario.id)) {
      throw prohibido('La tarea no esta asignada a su usuario');
    }

    const usuarios = await q(
      `WITH g AS (
         SELECT g.idusuario, g.identificacion, g.codtipotipificacion AS cod, g.fechagestion,
                a.montonegociado AS monto
         FROM tarea t
         JOIN tarea_detalle td ON td.idtarea = t.idtarea
         JOIN gestion g ON g.identificacion = td.identificacion AND g.idproducto = t.idproducto
              AND g.fechagestion BETWEEN t.fechainicio AND t.fechafin
              AND EXISTS (SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = g.idusuario)
              AND g.tipo_registro IN ('gestion', 'acuerdo')
         LEFT JOIN acuerdo a ON a.idacuerdo = g.idacuerdo
         WHERE t.idtarea = $1
       ),
       u AS (
         SELECT tu.idusuario, true AS asignado FROM tarea_usuario tu WHERE tu.idtarea = $1
       )
       SELECT u.idusuario, pu.nombre_completo AS nombre, pu.tipo_usuario, u.asignado,
              COUNT(g.cod)::int AS gestiones,
              COUNT(DISTINCT g.identificacion)::int AS clientes,
              COUNT(*) FILTER (WHERE g.cod = 'CD')::int AS cd,
              COUNT(*) FILTER (WHERE g.cod = 'CI')::int AS ci,
              COUNT(*) FILTER (WHERE g.cod = 'NC')::int AS nc,
              COUNT(*) FILTER (WHERE g.cod = 'PP')::int AS promesas,
              COALESCE(SUM(g.monto) FILTER (WHERE g.cod = 'PP'), 0)::float AS monto_promesas,
              COUNT(*) FILTER (WHERE g.cod = 'CV')::int AS convenios,
              COALESCE(SUM(g.monto) FILTER (WHERE g.cod = 'CV'), 0)::float AS monto_convenios,
              COUNT(*) FILTER (WHERE g.cod = 'PA')::int AS pa,
              COUNT(*) FILTER (WHERE g.cod = 'PG')::int AS pg,
              COUNT(*) FILTER (WHERE g.cod IN ('CD', 'PP', 'CV', 'PA', 'PG'))::int AS cef,
              MAX(g.fechagestion) AS ultima_gestion
       FROM u
       JOIN perfiles_usuario pu ON pu.id = u.idusuario
       LEFT JOIN g ON g.idusuario = u.idusuario
       GROUP BY u.idusuario, pu.nombre_completo, pu.tipo_usuario, u.asignado
       ORDER BY u.asignado DESC, gestiones DESC, pu.nombre_completo`,
      [req.params.id]
    );

    // Clientes distintos de toda la tarea (un cliente puede ser gestionado por varios usuarios).
    const total = usuarios.reduce((acc, x) => {
      for (const k of ['gestiones', 'cd', 'ci', 'nc', 'promesas', 'monto_promesas', 'convenios', 'monto_convenios', 'pa', 'pg', 'cef']) acc[k] += x[k];
      return acc;
    }, { gestiones: 0, cd: 0, ci: 0, nc: 0, promesas: 0, monto_promesas: 0, convenios: 0, monto_convenios: 0, pa: 0, pg: 0, cef: 0 });
    total.clientes = tarea.gestionadas;
    total.identificaciones = tarea.identificaciones;

    res.json({ tarea, total, usuarios });
  })
);

// ---------- Ejecucion de la tarea (modulo Tareas) ----------

// Minutos del bloqueo de la Ficha: el mismo que usa /ficha/:idcuenta/bloqueo.
const MINUTOS_BLOQUEO = 15;

// Cliente ya gestionado en la tarea por un usuario asignado, dentro de la ventana.
const GESTIONADA = `EXISTS (
  SELECT 1 FROM gestion g
  WHERE g.identificacion = td.identificacion AND g.idproducto = t.idproducto
    AND g.fechagestion BETWEEN t.fechainicio AND t.fechafin
    AND g.tipo_registro IN ('gestion', 'acuerdo')
    AND EXISTS (SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = g.idusuario))`;

// Alguna cuenta del cliente tiene la Ficha abierta (bloqueo vigente) por el usuario $2 o por otro.
const BLOQUEADA = (comparacion) => `EXISTS (
  SELECT 1 FROM ficha_bloqueo b JOIN cuenta_gestion cg ON cg.idcuenta = b.idcuenta
  WHERE cg.idbase = t.idbase AND cg.identificacion = td.identificacion
    AND b.expira_en > NOW() AND b.idusuario ${comparacion} $2)`;

/** Tarea en la que el usuario esta asignado; si no, 403. */
async function tareaAsignada(idtarea, usuario) {
  const tarea = (await q(`${SELECT_TAREA} WHERE t.idtarea = $1`, [idtarea]))[0];
  if (!tarea) throw noEncontrado('Tarea no encontrada');
  if (!tarea.usuarios.some((u) => u.id === usuario.id)) {
    throw prohibido('La tarea no esta asignada a su usuario');
  }
  return tarea;
}

/** Avance de la tarea visto por el usuario que la gestiona. */
async function progresoTarea(idtarea, idusuario) {
  return (await q(
    `SELECT t.idtarea, t.nombre, t.fechainicio, t.fechafin,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE ${GESTIONADA})::int AS gestionadas,
            COUNT(*) FILTER (WHERE NOT ${GESTIONADA} AND ${BLOQUEADA('<>')})::int AS en_gestion,
            COUNT(*) FILTER (WHERE NOT ${GESTIONADA} AND NOT ${BLOQUEADA('<>')})::int AS pendientes
     FROM tarea t JOIN tarea_detalle td ON td.idtarea = t.idtarea
     WHERE t.idtarea = $1
     GROUP BY t.idtarea`,
    [idtarea, idusuario]
  ))[0] ?? null;
}

/** Motivo por el que la tarea no se puede gestionar ahora ({ motivo, mensaje }), o null. */
function fueraDeVentana(tarea) {
  if (tarea.estado !== 'activo') return { motivo: 'anulada', mensaje: 'La tarea fue anulada' };
  if (new Date() < new Date(tarea.fechainicio)) return { motivo: 'no_inicia', mensaje: 'La tarea aun no inicia' };
  if (new Date() > new Date(tarea.fechafin)) {
    return { motivo: 'tiempo_terminado', mensaje: 'La tarea fue deshabilitada porque su tiempo asignado termino' };
  }
  return null;
}

/** GET /api/tareas/:id/progreso: avance de la tarea para la Ficha (solo asignados). */
router.get(
  '/tareas/:id/progreso',
  operacion,
  asyncHandler(async (req, res) => {
    const tarea = await tareaAsignada(req.params.id, req.usuario);
    res.json({ ...(await progresoTarea(tarea.idtarea, req.usuario.id)), situacion: tarea.situacion });
  })
);

/**
 * POST /api/tareas/:id/siguiente  { actual?: idcuenta }
 * Entrega al usuario asignado el siguiente cliente pendiente de la tarea y le
 * abre la Ficha (bloqueo). Solo dentro de la ventana de la tarea.
 * - Nunca entrega un cliente ya gestionado en la tarea por un usuario asignado.
 * - Nunca entrega un cliente que otro usuario tiene abierto (bloqueo de cualquiera
 *   de sus cuentas), asi dos usuarios no gestionan al mismo cliente a la vez.
 * - Si el usuario ya tenia abierto un cliente pendiente de la tarea, se lo devuelve.
 * `actual` es la cuenta que el usuario acaba de gestionar: se libera su Ficha.
 * Sin pendientes (o fuera de la ventana) responde { fin: true, motivo, mensaje }, con
 * motivo tiempo_terminado | anulada | no_inicia | sin_pendientes | en_gestion_por_otros.
 */
router.post(
  '/tareas/:id/siguiente',
  operacion,
  asyncHandler(async (req, res) => {
    const tarea = await tareaAsignada(req.params.id, req.usuario);
    const actual = req.body?.actual || null;
    const fuera = fueraDeVentana(tarea);
    if (fuera) {
      if (actual) await q('DELETE FROM ficha_bloqueo WHERE idcuenta = $1 AND idusuario = $2', [actual, req.usuario.id]);
      return res.json({ fin: true, ...fuera });
    }

    const elegido = await enTransaccion(async (client) => {
      // Un usuario a la vez reparte clientes de esta tarea.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tarea:${tarea.idtarea}`]);
      await client.query('DELETE FROM ficha_bloqueo WHERE expira_en < NOW()');
      if (actual) {
        await client.query('DELETE FROM ficha_bloqueo WHERE idcuenta = $1 AND idusuario = $2', [actual, req.usuario.id]);
      }

      // Tope de fichas abiertas del producto: las fichas que el usuario tiene
      // abiertas fuera de esta tarea (por ejemplo desde Clientes) cuentan; la
      // ficha de la tarea ocupa un lugar.
      const { max_fichas_abiertas: maximo } = await leerConfigProducto(tarea.idproducto, client);
      const otras = await client.query(
        `SELECT cg.identificacion, cg.nombrecompleto
         FROM ficha_bloqueo b JOIN cuenta_gestion cg ON cg.idcuenta = b.idcuenta
         WHERE b.idusuario = $1 AND b.expira_en > NOW()
           AND NOT (cg.idbase = $3 AND cg.identificacion IN (SELECT identificacion FROM tarea_detalle WHERE idtarea = $2))`,
        [req.usuario.id, tarea.idtarea, tarea.idbase]
      );
      if (otras.rowCount >= maximo) return { limite: true, maximo, otras: otras.rows };

      const candidatos = await client.query(
        `SELECT td.identificacion, rep.idcuenta, rep.nombrecompleto
         FROM tarea t
         JOIN tarea_detalle td ON td.idtarea = t.idtarea
         JOIN LATERAL (
           SELECT cg.idcuenta, cg.nombrecompleto
           FROM cuenta_gestion cg
           WHERE cg.idbase = t.idbase AND cg.identificacion = td.identificacion AND cg.estado = 'activo'
           ORDER BY cg.deudatotal DESC NULLS LAST, cg.idcuenta
           LIMIT 1
         ) rep ON true
         WHERE t.idtarea = $1
           AND NOT ${GESTIONADA}
           AND NOT ${BLOQUEADA('<>')}
         ORDER BY ${BLOQUEADA('=')} DESC, td.fechacreacion, td.identificacion
         LIMIT 20`,
        [tarea.idtarea, req.usuario.id]
      );

      for (const c of candidatos.rows) {
        // Abre la Ficha a nombre del usuario; si alguien la tomo justo antes, pasa al siguiente.
        const bloqueo = await client.query(
          `INSERT INTO ficha_bloqueo (idcuenta, idusuario, token, expira_en)
           VALUES ($1, $2, gen_random_uuid(), NOW() + ($3 || ' minutes')::interval)
           ON CONFLICT (idcuenta) DO UPDATE
             SET expira_en = EXCLUDED.expira_en
             WHERE ficha_bloqueo.idusuario = EXCLUDED.idusuario
           RETURNING idcuenta`,
          [c.idcuenta, req.usuario.id, MINUTOS_BLOQUEO]
        );
        if (bloqueo.rows[0]) return c;
      }
      return null;
    });

    if (elegido?.limite) {
      const lista = elegido.otras.map((x) => x.nombrecompleto ?? x.identificacion).join(', ');
      throw conflicto(
        `Ya tienes ${elegido.otras.length} ficha(s) abierta(s) fuera de la tarea (${lista}); el maximo es ${elegido.maximo}. Cierrala para gestionar la tarea.`,
        { motivo: 'limite_fichas', maximo: elegido.maximo, abiertas: elegido.otras }
      );
    }

    const progreso = await progresoTarea(tarea.idtarea, req.usuario.id);
    if (!elegido) {
      return res.json({
        fin: true,
        progreso,
        motivo: progreso?.en_gestion ? 'en_gestion_por_otros' : 'sin_pendientes',
        mensaje: progreso?.en_gestion
          ? `No quedan clientes libres: ${progreso.en_gestion} los estan gestionando otros usuarios de la tarea`
          : 'La tarea no tiene clientes pendientes',
      });
    }
    res.json({ fin: false, ...elegido, progreso });
  })
);

/**
 * POST /api/tareas
 * { idproducto, idbase, nombre, descripcion?, fechainicio, fechafin,
 *   usuarios: [uuid], identificaciones: [string] }
 */
router.post(
  '/tareas',
  administracion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const nombre = limpiar(d.nombre);
    if (!d.idproducto || !d.idbase) throw badRequest('Seleccione el producto y la base de la tarea');
    if (!nombre) throw badRequest('El nombre de la tarea es obligatorio');
    const ventana = leerVentana(d);
    const identificaciones = leerIdentificaciones(d.identificaciones);
    if (identificaciones.length === 0) throw badRequest('Cargue al menos una identificacion');

    const resultado = await enTransaccion(async (client) => {
      const base = await client.query(
        "SELECT 1 FROM bases WHERE idbase = $1 AND idproducto = $2 AND estado = 'activo'",
        [d.idbase, d.idproducto]
      );
      if (!base.rowCount) throw badRequest('La base no pertenece al producto o esta inactiva');

      const tarea = (
        await client.query(
          `INSERT INTO tarea (idproducto, idbase, nombre, descripcion, fechainicio, fechafin, idusuario)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [d.idproducto, d.idbase, nombre.slice(0, 200), limpiar(d.descripcion) || null,
           ventana.fechainicio, ventana.fechafin, req.usuario.id]
        )
      ).rows[0];
      await reemplazarUsuarios(client, tarea.idtarea, d.usuarios);
      const carga = await agregarIdentificaciones(client, tarea, identificaciones, req.usuario.id);
      if (carga.agregadas === 0) throw badRequest('Ninguna identificacion pertenece a la base seleccionada');
      return { idtarea: tarea.idtarea, ...carga };
    });

    res.status(201).json({
      idtarea: resultado.idtarea,
      agregadas: resultado.agregadas,
      noEncontradas: resultado.noEncontradas.length,
      ejemplosNoEncontradas: resultado.noEncontradas.slice(0, 20),
    });
  })
);

/** Edita nombre, descripcion, ventana, usuarios o estado (anular / reactivar). */
router.put(
  '/tareas/:id',
  administracion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (d.estado && !['activo', 'inactivo'].includes(d.estado)) throw badRequest('Estado invalido');
    if (d.nombre !== undefined && !limpiar(d.nombre)) throw badRequest('El nombre de la tarea es obligatorio');

    await enTransaccion(async (client) => {
      const actual = (await client.query('SELECT * FROM tarea WHERE idtarea = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!actual) throw noEncontrado('Tarea no encontrada');
      if (finalizada(actual)) throw badRequest(MSG_FINALIZADA);
      const ventana = leerVentana(d, actual);
      await client.query(
        `UPDATE tarea SET
           nombre = COALESCE($1, nombre),
           descripcion = CASE WHEN $2::boolean THEN NULLIF($3, '') ELSE descripcion END,
           fechainicio = $4, fechafin = $5,
           estado = COALESCE($6, estado),
           fechamodificacion = NOW(), idusuariomod = $7
         WHERE idtarea = $8`,
        [d.nombre !== undefined ? limpiar(d.nombre).slice(0, 200) : null,
         d.descripcion !== undefined, limpiar(d.descripcion),
         ventana.fechainicio, ventana.fechafin, d.estado ?? null, req.usuario.id, req.params.id]
      );
      if (d.usuarios !== undefined) await reemplazarUsuarios(client, req.params.id, d.usuarios);
    });

    res.json({ success: true });
  })
);

/** Agrega mas identificaciones a una tarea existente. */
router.post(
  '/tareas/:id/identificaciones',
  administracion,
  asyncHandler(async (req, res) => {
    const identificaciones = leerIdentificaciones(req.body?.identificaciones);
    if (identificaciones.length === 0) throw badRequest('Cargue al menos una identificacion');

    const carga = await enTransaccion(async (client) => {
      const tarea = (await client.query('SELECT idtarea, idbase, estado, fechafin FROM tarea WHERE idtarea = $1', [req.params.id])).rows[0];
      if (!tarea) throw noEncontrado('Tarea no encontrada');
      if (tarea.estado !== 'activo') throw badRequest('La tarea esta anulada');
      if (finalizada(tarea)) throw badRequest(MSG_FINALIZADA);
      return agregarIdentificaciones(client, tarea, identificaciones, req.usuario.id);
    });

    res.json({
      agregadas: carga.agregadas,
      repetidas: identificaciones.length - carga.agregadas - carga.noEncontradas.length,
      noEncontradas: carga.noEncontradas.length,
      ejemplosNoEncontradas: carga.noEncontradas.slice(0, 20),
    });
  })
);

router.delete(
  '/tareas/:id/identificaciones/:identificacion',
  administracion,
  asyncHandler(async (req, res) => {
    const tarea = (await q('SELECT fechafin FROM tarea WHERE idtarea = $1', [req.params.id]))[0];
    if (!tarea) throw noEncontrado('Tarea no encontrada');
    if (finalizada(tarea)) throw badRequest(MSG_FINALIZADA);
    const r = await q(
      'DELETE FROM tarea_detalle WHERE idtarea = $1 AND identificacion = $2 RETURNING identificacion',
      [req.params.id, req.params.identificacion]
    );
    if (!r[0]) throw noEncontrado('La identificacion no esta en la tarea');
    res.json({ success: true });
  })
);

export default router;
