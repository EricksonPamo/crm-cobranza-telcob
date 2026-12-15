import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, conflicto, noEncontrado } from '../lib/http.js';
import { construirCursor, leerPaginacion } from '../lib/sql.js';
import { administracion, lectura } from '../middleware/auth.js';

// Segmentos (catalogo), segmentacion de cartera por base y segmento de cada
// usuario con su historial. Ver docs/especificacion-funcional.md > Implementaciones.
const router = Router();

/**
 * Indica al trigger de historial (027) por que y quien cierra las etiquetas
 * vigentes en esta transaccion.
 */
async function motivoHistorial(client, motivo, idusuario) {
  await client.query(
    "SELECT set_config('telcob.motivo_segmento', $1, true), set_config('telcob.idusuario', $2, true)",
    [motivo, idusuario]
  );
}

// Tope por carga: un CSV de segmentacion trae una fila por identificacion.
const MAX_FILAS_CARGA = 200_000;

const limpiar = (v) => String(v ?? '').trim();

// =====================================================
// CATALOGO DE SEGMENTOS
// =====================================================
router.get(
  '/segmentos',
  lectura,
  asyncHandler(async (req, res) => {
    // ?idproducto y ?idbase acotan el catalogo; cada segmento es de una base.
    const todos = req.query.estado === 'todos';
    res.json(
      await q(
        `SELECT s.idsegmento, s.nombre, s.descripcion, s.estado, s.fechacreacion,
                s.idproducto, s.idbase, p.nombre AS producto, b.nombre AS base,
                (SELECT COUNT(*)::int FROM usuario_segmento us
                 WHERE us.idsegmento = s.idsegmento AND us.vigente) AS usuarios,
                (SELECT COUNT(*)::int FROM cartera_segmento cs
                 WHERE cs.idsegmento = s.idsegmento AND cs.estado = 'activo') AS identificaciones
         FROM segmento s
         LEFT JOIN productos p ON p.idproducto = s.idproducto
         LEFT JOIN bases b ON b.idbase = s.idbase
         WHERE ($1::boolean OR s.estado = 'activo')
           AND ($2::uuid IS NULL OR s.idproducto = $2)
           AND ($3::uuid IS NULL OR s.idbase = $3)
         ORDER BY s.estado, b.nombre, s.nombre`,
        [todos, req.query.idproducto || null, req.query.idbase || null]
      )
    );
  })
);

router.post(
  '/segmentos',
  administracion,
  asyncHandler(async (req, res) => {
    const nombre = limpiar(req.body?.nombre);
    if (!nombre) throw badRequest('El nombre del segmento es obligatorio');
    if (nombre.length > 100) throw badRequest('El nombre no puede superar 100 caracteres');
    const idbase = req.body?.idbase;
    if (!idbase) throw badRequest('Seleccione el producto y la base del segmento');
    const base = (await q("SELECT idproducto FROM bases WHERE idbase = $1 AND estado = 'activo'", [idbase]))[0];
    if (!base) throw noEncontrado('La base no existe o esta inactiva');
    if (req.body?.idproducto && req.body.idproducto !== base.idproducto) {
      throw badRequest('La base no pertenece al producto seleccionado');
    }
    const existe = await q(
      "SELECT 1 FROM segmento WHERE idbase = $1 AND UPPER(nombre) = UPPER($2) AND estado = 'activo'",
      [idbase, nombre]
    );
    if (existe[0]) throw conflicto('Ya existe un segmento activo con ese nombre en la base');
    const filas = await q(
      `INSERT INTO segmento (nombre, descripcion, idusuario, idproducto, idbase)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [nombre, limpiar(req.body?.descripcion) || null, req.usuario.id, base.idproducto, idbase]
    );
    res.status(201).json(filas[0]);
  })
);

router.put(
  '/segmentos/:id',
  administracion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const nombre = d.nombre !== undefined ? limpiar(d.nombre) : null;
    if (nombre === '') throw badRequest('El nombre del segmento es obligatorio');
    if (d.estado && !['activo', 'inactivo'].includes(d.estado)) throw badRequest('Estado invalido');

    if (nombre || d.estado === 'activo') {
      const actual = (await q('SELECT nombre, idbase FROM segmento WHERE idsegmento = $1', [req.params.id]))[0];
      if (!actual) throw noEncontrado('Segmento no encontrado');
      const duplicado = await q(
        `SELECT 1 FROM segmento
         WHERE idbase IS NOT DISTINCT FROM $3 AND UPPER(nombre) = UPPER($1)
           AND estado = 'activo' AND idsegmento <> $2`,
        [nombre ?? actual.nombre, req.params.id, actual.idbase]
      );
      if (duplicado[0]) throw conflicto('Ya existe un segmento activo con ese nombre en la base');
    }
    if (d.estado === 'inactivo') {
      const enUso = await q('SELECT 1 FROM usuario_segmento WHERE idsegmento = $1 AND vigente LIMIT 1', [req.params.id]);
      if (enUso[0]) throw conflicto('El segmento tiene usuarios asignados; reasignelos antes de desactivarlo');
    }

    const filas = await q(
      `UPDATE segmento SET
         nombre = COALESCE($1, nombre),
         descripcion = CASE WHEN $2::boolean THEN NULLIF($3, '') ELSE descripcion END,
         estado = COALESCE($4, estado),
         fechamodificacion = NOW(), idusuariomod = $5
       WHERE idsegmento = $6 RETURNING *`,
      [nombre, d.descripcion !== undefined, limpiar(d.descripcion), d.estado ?? null, req.usuario.id, req.params.id]
    );
    if (!filas[0]) throw noEncontrado('Segmento no encontrado');
    res.json(filas[0]);
  })
);

// =====================================================
// SEGMENTACION DE CARTERA (por base)
// =====================================================

/** Resumen de la base: identificaciones por segmento y cargas realizadas. */
router.get(
  '/cartera-segmento/resumen',
  lectura,
  asyncHandler(async (req, res) => {
    const { idbase } = req.query;
    if (!idbase) throw badRequest('idbase es obligatorio');

    const [base, porSegmento, lotes] = await Promise.all([
      q(
        `SELECT b.idbase, b.nombre, b.idproducto,
                (SELECT COUNT(DISTINCT cg.identificacion)::int FROM cuenta_gestion cg
                 WHERE cg.idbase = b.idbase AND cg.estado = 'activo') AS identificaciones
         FROM bases b WHERE b.idbase = $1`,
        [idbase]
      ),
      q(
        `SELECT s.idsegmento, s.nombre, COUNT(*)::int AS identificaciones
         FROM cartera_segmento cs JOIN segmento s ON s.idsegmento = cs.idsegmento
         WHERE cs.idbase = $1 AND cs.estado = 'activo'
         GROUP BY s.idsegmento, s.nombre ORDER BY s.nombre`,
        [idbase]
      ),
      q(
        `SELECT cs.lote, MIN(cs.fechacreacion) AS fecha, pu.nombre_completo AS usuario,
                COUNT(*)::int AS filas,
                COUNT(*) FILTER (WHERE cs.estado = 'activo')::int AS vigentes
         FROM cartera_segmento cs
         JOIN perfiles_usuario pu ON pu.id = cs.idusuario
         WHERE cs.idbase = $1
         GROUP BY cs.lote, pu.nombre_completo
         ORDER BY fecha DESC LIMIT 50`,
        [idbase]
      ),
    ]);
    if (!base[0]) throw noEncontrado('Base no encontrada');

    const segmentadas = porSegmento.reduce((acc, s) => acc + s.identificaciones, 0);
    res.json({ base: base[0], segmentadas, porSegmento, lotes });
  })
);

/** Identificaciones segmentadas de la base (paginado por identificacion). */
router.get(
  '/cartera-segmento',
  lectura,
  asyncHandler(async (req, res) => {
    const { idbase, idsegmento, identificacion } = req.query;
    if (!idbase) throw badRequest('idbase es obligatorio');
    const { limite, cursor } = leerPaginacion(req);

    const filas = await q(
      `SELECT cs.idcarterasegmento, cs.identificacion, cs.idsegmento, s.nombre AS segmento,
              cs.fechacreacion, pu.nombre_completo AS usuario,
              (SELECT cg.nombrecompleto FROM cuenta_gestion cg
               WHERE cg.idbase = cs.idbase AND cg.identificacion = cs.identificacion LIMIT 1) AS nombrecompleto
       FROM cartera_segmento cs
       JOIN segmento s ON s.idsegmento = cs.idsegmento
       JOIN perfiles_usuario pu ON pu.id = cs.idusuario
       WHERE cs.idbase = $1 AND cs.estado = 'activo'
         AND ($2::uuid IS NULL OR cs.idsegmento = $2)
         AND ($3::text IS NULL OR cs.identificacion = $3)
         AND ($4::text IS NULL OR cs.identificacion > $4)
       ORDER BY cs.identificacion
       LIMIT $5`,
      [idbase, idsegmento || null, limpiar(identificacion) || null, cursor?.identificacion ?? null, limite]
    );
    res.json({ datos: filas, cursor: construirCursor(filas, limite, ['identificacion']) });
  })
);

/**
 * POST /api/cartera-segmento/cargar
 * { idbase, filas: [{ identificacion, segmento }], crearSegmentos?: boolean }
 *
 * Cada identificacion queda con una sola etiqueta vigente en la base: la
 * carga reemplaza la anterior. Las identificaciones que no estan en la base
 * se informan y no se cargan.
 */
router.post(
  '/cartera-segmento/cargar',
  administracion,
  asyncHandler(async (req, res) => {
    const { idbase, crearSegmentos } = req.body ?? {};
    const entrada = Array.isArray(req.body?.filas) ? req.body.filas : [];
    if (!idbase) throw badRequest('idbase es obligatorio');
    if (entrada.length === 0) throw badRequest('El archivo no tiene filas');
    if (entrada.length > MAX_FILAS_CARGA) throw badRequest(`Maximo ${MAX_FILAS_CARGA} filas por carga`);

    // Normaliza y deja la ultima etiqueta de cada identificacion repetida.
    const porIdentificacion = new Map();
    const errores = [];
    entrada.forEach((f, i) => {
      const identificacion = limpiar(f.identificacion);
      const segmento = limpiar(f.segmento);
      if (!identificacion || !segmento) {
        if (errores.length < 50) errores.push(`Fila ${i + 2}: identificacion y segmento son obligatorios`);
        return;
      }
      porIdentificacion.set(identificacion, segmento);
    });
    if (porIdentificacion.size === 0) throw badRequest('Ninguna fila es valida', { errores });

    const resultado = await enTransaccion(async (client) => {
      const base = await client.query("SELECT idbase, idproducto FROM bases WHERE idbase = $1 AND estado = 'activo'", [idbase]);
      if (!base.rowCount) throw noEncontrado('La base no existe o esta inactiva');
      await motivoHistorial(client, 'reemplazo', req.usuario.id);

      // Segmentos por nombre (se crean si se pidio).
      const nombres = [...new Set(porIdentificacion.values())];
      const existentes = await client.query(
        `SELECT idsegmento, UPPER(nombre) AS clave FROM segmento
         WHERE estado = 'activo' AND idbase = $2 AND UPPER(nombre) = ANY($1::text[])`,
        [nombres.map((n) => n.toUpperCase()), idbase]
      );
      const idPorNombre = new Map(existentes.rows.map((r) => [r.clave, r.idsegmento]));
      const faltantes = nombres.filter((n) => !idPorNombre.has(n.toUpperCase()));
      if (faltantes.length && !crearSegmentos) {
        throw badRequest(
          `Hay ${faltantes.length} segmento(s) que no existen: ${faltantes.slice(0, 10).join(', ')}`,
          { segmentosFaltantes: faltantes }
        );
      }
      for (const nombre of faltantes) {
        const nuevo = await client.query(
          'INSERT INTO segmento (nombre, idusuario, idproducto, idbase) VALUES ($1, $2, $3, $4) RETURNING idsegmento',
          [nombre.slice(0, 100), req.usuario.id, base.rows[0].idproducto, idbase]
        );
        idPorNombre.set(nombre.toUpperCase(), nuevo.rows[0].idsegmento);
      }

      // Solo identificaciones cargadas en la base.
      const identificaciones = [...porIdentificacion.keys()];
      const enBase = await client.query(
        `SELECT DISTINCT identificacion FROM cuenta_gestion
         WHERE idbase = $1 AND identificacion = ANY($2::text[])`,
        [idbase, identificaciones]
      );
      const validas = new Set(enBase.rows.map((r) => r.identificacion));
      const noEncontradas = identificaciones.filter((i) => !validas.has(i));
      const aCargar = identificaciones.filter((i) => validas.has(i));

      const lote = randomUUID();
      if (aCargar.length) {
        await client.query(
          `UPDATE cartera_segmento SET estado = 'inactivo'
           WHERE idbase = $1 AND estado = 'activo' AND identificacion = ANY($2::text[])`,
          [idbase, aCargar]
        );
        await client.query(
          `INSERT INTO cartera_segmento (idbase, identificacion, idsegmento, lote, idusuario)
           SELECT $1, t.identificacion, t.idsegmento, $2, $3
           FROM UNNEST($4::text[], $5::uuid[]) AS t(identificacion, idsegmento)`,
          [
            idbase, lote, req.usuario.id, aCargar,
            aCargar.map((i) => idPorNombre.get(porIdentificacion.get(i).toUpperCase())),
          ]
        );
      }

      return {
        lote: aCargar.length ? lote : null,
        cargadas: aCargar.length,
        noEncontradas: noEncontradas.length,
        ejemplosNoEncontradas: noEncontradas.slice(0, 20),
        segmentosCreados: faltantes,
        errores,
      };
    });

    res.json(resultado);
  })
);

/** Revierte una carga: sus filas vigentes dejan de estarlo. */
router.delete(
  '/cartera-segmento/lote/:lote',
  administracion,
  asyncHandler(async (req, res) => {
    const filas = await enTransaccion(async (client) => {
      await motivoHistorial(client, 'revertido', req.usuario.id);
      const r = await client.query(
        `UPDATE cartera_segmento SET estado = 'inactivo'
         WHERE lote = $1 AND estado = 'activo' RETURNING idcarterasegmento`,
        [req.params.lote]
      );
      return r.rows;
    });
    res.json({ success: true, revertidas: filas.length });
  })
);

/** Quita la etiqueta vigente de una identificacion. */
router.delete(
  '/cartera-segmento/:id',
  administracion,
  asyncHandler(async (req, res) => {
    const filas = await enTransaccion(async (client) => {
      await motivoHistorial(client, 'quitado', req.usuario.id);
      const r = await client.query(
        `UPDATE cartera_segmento SET estado = 'inactivo'
         WHERE idcarterasegmento = $1 AND estado = 'activo' RETURNING idcarterasegmento`,
        [req.params.id]
      );
      return r.rows;
    });
    if (!filas[0]) throw noEncontrado('La etiqueta no existe o ya no esta vigente');
    res.json({ success: true });
  })
);

// =====================================================
// SEGMENTO DE USUARIO (con historial)
// =====================================================
/** Tipos de usuario que se asignan a un segmento y roles que pueden cumplir en el. */
const ROLES_POR_TIPO = {
  Asesor: ['Asesor', 'Apoyo'],
  Supervisor: ['Supervisor', 'Jefatura'],
};
const TIPOS_ASIGNABLES = Object.keys(ROLES_POR_TIPO);

router.get(
  '/usuario-segmento',
  administracion,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT pu.id AS idusuario, pu.username, pu.nombre_completo, pu.tipo_usuario, pu.estado,
                us.idsegmento, s.nombre AS segmento, s.idbase AS segmento_idbase, sb.nombre AS segmento_base,
                us.rolsegmento, us.fechainicio, us.motivo,
                (SELECT COUNT(*)::int FROM usuario_segmento h WHERE h.idusuario = pu.id) AS cambios
         FROM perfiles_usuario pu
         LEFT JOIN usuario_segmento us ON us.idusuario = pu.id AND us.vigente
         LEFT JOIN segmento s ON s.idsegmento = us.idsegmento
         LEFT JOIN bases sb ON sb.idbase = s.idbase
         WHERE pu.estado = 'activo' AND pu.tipo_usuario = ANY($1)
         ORDER BY pu.nombre_completo`,
        [TIPOS_ASIGNABLES]
      )
    );
  })
);

router.get(
  '/usuario-segmento/:idusuario/historial',
  administracion,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT us.idusuariosegmento, us.idsegmento, s.nombre AS segmento, sb.nombre AS segmento_base,
                us.rolsegmento, us.fechainicio, us.fechafin, us.vigente, us.motivo, us.motivofin,
                pa.nombre_completo AS asignadopor, b.estado AS estadobase
         FROM usuario_segmento us
         JOIN segmento s ON s.idsegmento = us.idsegmento
         LEFT JOIN bases sb ON sb.idbase = s.idbase
         LEFT JOIN bases b ON b.idbase = s.idbase
         JOIN perfiles_usuario pa ON pa.id = us.idusuarioasigna
         WHERE us.idusuario = $1
         ORDER BY us.fechainicio DESC`,
        [req.params.idusuario]
      )
    );
  })
);

/**
 * PUT /api/usuario-segmento/:idusuario { idsegmento | null, rolsegmento, motivo }
 *
 * Cierra el segmento vigente y abre el nuevo en la misma transaccion; el
 * indice unico parcial garantiza un solo segmento vigente por usuario.
 */
router.put(
  '/usuario-segmento/:idusuario',
  administracion,
  asyncHandler(async (req, res) => {
    const { idsegmento } = req.body ?? {};
    const rolsegmento = idsegmento ? req.body?.rolsegmento : null;
    const motivo = limpiar(req.body?.motivo);
    if (!motivo) throw badRequest('Indique el motivo del cambio de segmento');

    const resultado = await enTransaccion(async (client) => {
      const usuario = await client.query(
        "SELECT id, tipo_usuario FROM perfiles_usuario WHERE id = $1 AND estado = 'activo' FOR UPDATE",
        [req.params.idusuario]
      );
      if (!usuario.rowCount) throw noEncontrado('Usuario no encontrado o inactivo');
      if (idsegmento && !TIPOS_ASIGNABLES.includes(usuario.rows[0].tipo_usuario)) {
        throw badRequest('Solo se asignan a un segmento los Asesores y los Supervisores');
      }
      const rolesPermitidos = ROLES_POR_TIPO[usuario.rows[0].tipo_usuario] ?? [];
      if (idsegmento && !rolesPermitidos.includes(rolsegmento)) {
        throw badRequest(`Un ${usuario.rows[0].tipo_usuario} puede tener en el segmento el rol ${rolesPermitidos.join(' o ')}`);
      }

      const actual = await client.query(
        'SELECT idsegmento, rolsegmento FROM usuario_segmento WHERE idusuario = $1 AND vigente',
        [req.params.idusuario]
      );
      if ((actual.rows[0]?.idsegmento ?? null) === (idsegmento || null)
          && (actual.rows[0]?.rolsegmento ?? null) === rolsegmento) {
        throw badRequest('El usuario ya esta en ese segmento con ese rol');
      }
      if (idsegmento) {
        const seg = await client.query(
          `SELECT b.estado AS estadobase FROM segmento s LEFT JOIN bases b ON b.idbase = s.idbase
           WHERE s.idsegmento = $1 AND s.estado = 'activo'`,
          [idsegmento]
        );
        if (!seg.rowCount) throw noEncontrado('Segmento no encontrado o inactivo');
        if (seg.rows[0].estadobase !== 'activo') throw badRequest('La base del segmento esta inactiva: asigne un segmento de una base activa');
      }

      await client.query(
        `UPDATE usuario_segmento SET vigente = false, fechafin = NOW(), motivofin = $2, idusuariofin = $3
         WHERE idusuario = $1 AND vigente`,
        [req.params.idusuario, idsegmento ? 'cambio' : 'retirado', req.usuario.id]
      );
      if (!idsegmento) return null;
      const nuevo = await client.query(
        `INSERT INTO usuario_segmento (idusuario, idsegmento, rolsegmento, motivo, idusuarioasigna)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [req.params.idusuario, idsegmento, rolsegmento, motivo, req.usuario.id]
      );
      return nuevo.rows[0];
    });

    res.json({ success: true, segmento: resultado });
  })
);

export default router;
