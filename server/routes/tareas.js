import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado, prohibido } from '../lib/http.js';
import { administracion, operacion } from '../middleware/auth.js';

// Tareas: el supervisor carga una lista de identificaciones de una base,
// asigna usuarios y una ventana de tiempo. El avance se mide con las
// gestiones registradas sobre esas identificaciones dentro de la ventana.
const router = Router();

const MAX_IDENTIFICACIONES = 50_000;
const limpiar = (v) => String(v ?? '').trim();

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
 * Supervisor/Administrador ven todas; un Cobrador solo las suyas activas.
 */
router.get(
  '/tareas',
  operacion,
  asyncHandler(async (req, res) => {
    const propias = !esGestor(req.usuario);
    const filas = await q(
      `${SELECT_TAREA}
       WHERE ($1::uuid IS NULL OR t.idproducto = $1)
         AND ($2::uuid IS NULL OR t.idbase = $2)
         AND (NOT $3::boolean OR (t.estado = 'activo' AND EXISTS (
               SELECT 1 FROM tarea_usuario tu WHERE tu.idtarea = t.idtarea AND tu.idusuario = $4)))
         AND ($5::boolean OR t.estado = 'activo')
       ORDER BY t.fechainicio DESC
       LIMIT 500`,
      [req.query.idproducto || null, req.query.idbase || null, propias, req.usuario.id, req.query.anuladas === '1']
    );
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
      const tarea = (await client.query('SELECT idtarea, idbase, estado FROM tarea WHERE idtarea = $1', [req.params.id])).rows[0];
      if (!tarea) throw noEncontrado('Tarea no encontrada');
      if (tarea.estado !== 'activo') throw badRequest('La tarea esta anulada');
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
    const r = await q(
      'DELETE FROM tarea_detalle WHERE idtarea = $1 AND identificacion = $2 RETURNING identificacion',
      [req.params.id, req.params.identificacion]
    );
    if (!r[0]) throw noEncontrado('La identificacion no esta en la tarea');
    res.json({ success: true });
  })
);

export default router;
