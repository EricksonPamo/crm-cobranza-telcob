import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { config } from '../config.js';
import { asyncHandler, badRequest, conflicto, noEncontrado, prohibido } from '../lib/http.js';
import { lectura, soloAdmin } from '../middleware/auth.js';
import {
  aCsv,
  compilar,
  ejecutar,
  errorDeReporte,
  normalizarDefinicion,
  normalizarParametros,
  resolverValores,
} from '../lib/reportes.js';

// Reportes personalizados: los crea un administrador (SQL o funcion con
// parametros), los ejecutan los usuarios asignados y cada ejecucion queda en
// reporte_ejecucion. Ver docs/reportes.md.
const router = Router();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_MOTIVO = 10;
const FILAS_PRUEBA = 20;

const esAdmin = (req) => req.usuario.rol === 'Administrador';

function validarId(id) {
  if (!UUID.test(id)) throw noEncontrado('Reporte no encontrado');
}

async function leerReporte(id) {
  validarId(id);
  const [reporte] = await q('SELECT * FROM reporte WHERE idreporte = $1', [id]);
  if (!reporte) throw noEncontrado('Reporte no encontrado');
  const parametros = await q(
    `SELECT nombre, etiqueta, tipo, obligatorio, opciones, valor_defecto, orden
     FROM reporte_parametro WHERE idreporte = $1 ORDER BY orden, nombre`,
    [id]
  );
  return { reporte, parametros };
}

async function tieneAcceso(req, reporte) {
  if (esAdmin(req)) return true;
  if (reporte.estado !== 'activo' || reporte.solo_admin) return false;
  const filas = await q('SELECT 1 FROM reporte_usuario WHERE idreporte = $1 AND idusuario = $2', [
    reporte.idreporte,
    req.usuario.id,
  ]);
  return filas.length > 0;
}

/** Nombres legibles de producto y usuario para el historial. */
async function describir(parametros, auditoria) {
  const salida = { ...auditoria };
  for (const p of parametros) {
    const valor = auditoria[p.nombre];
    if (!valor) continue;
    if (p.tipo === 'producto') {
      const [f] = await q('SELECT nombre FROM productos WHERE idproducto = $1', [valor]);
      salida[p.nombre] = f ? f.nombre : valor;
    } else if (p.tipo === 'usuario') {
      const [f] = await q('SELECT nombre_completo FROM perfiles_usuario WHERE id = $1', [valor]);
      salida[p.nombre] = f ? f.nombre_completo : valor;
    } else if (p.tipo === 'lista') {
      const opcion = (p.opciones ?? []).find((o) => o.valor === valor);
      salida[p.nombre] = opcion ? opcion.etiqueta : valor;
    }
  }
  return salida;
}

/** Deja la ejecucion en la auditoria. Nunca hace fallar la respuesta. */
async function registrar(req, { reporte, nombre, tipo, parametros = {}, resultado, error, estado }) {
  try {
    await q(
      `INSERT INTO reporte_ejecucion
         (idreporte, version, nombre_reporte, idusuario, usuario_nombre, rol, tipo, parametros,
          duracion_ms, registros, truncado, estado, mensaje_error, ip, agente_usuario)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        reporte?.idreporte ?? null,
        reporte?.version ?? null,
        (reporte?.nombre ?? nombre ?? '(sin guardar)').slice(0, 150),
        req.usuario.id,
        req.usuario.nombre ?? req.usuario.username,
        req.usuario.rol,
        tipo,
        JSON.stringify(parametros),
        resultado?.duracion_ms ?? error?.duracion_ms ?? null,
        resultado ? resultado.filas.length : null,
        resultado?.truncado ?? false,
        estado,
        error ? String(error.message).slice(0, 1000) : null,
        (req.ip ?? '').slice(0, 64),
        (req.get('user-agent') ?? '').slice(0, 300),
      ]
    );
  } catch (e) {
    console.error('[reportes] no se pudo registrar la ejecucion:', e.message);
  }
}

/** Compila y valida con EXPLAIN (sin ejecutar) una definicion antes de guardarla. */
async function validarDefinicion(definicion, parametros) {
  const { texto, marcadores } = compilar(definicion, parametros);
  try {
    await ejecutar({ texto, valores: marcadores.map(() => null), soloPlan: true });
  } catch (error) {
    throw errorDeReporte(error, { detallado: true });
  }
}

async function validarUsuarios(ids) {
  if (!Array.isArray(ids)) throw badRequest('usuarios debe ser una lista');
  const unicos = [...new Set(ids.map(String))];
  if (unicos.some((id) => !UUID.test(id))) throw badRequest('Usuario no válido');
  if (!unicos.length) return [];
  const activos = await q("SELECT id FROM perfiles_usuario WHERE id = ANY($1::uuid[]) AND estado = 'activo'", [unicos]);
  if (activos.length !== unicos.length) throw badRequest('Uno de los usuarios no existe o está inactivo');
  return unicos;
}

async function guardarParametros(client, idreporte, parametros) {
  await client.query('DELETE FROM reporte_parametro WHERE idreporte = $1', [idreporte]);
  for (const p of parametros) {
    await client.query(
      `INSERT INTO reporte_parametro (idreporte, nombre, etiqueta, tipo, obligatorio, opciones, valor_defecto, orden)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [idreporte, p.nombre, p.etiqueta, p.tipo, p.obligatorio, p.opciones ? JSON.stringify(p.opciones) : null, p.valor_defecto, p.orden]
    );
  }
}

async function guardarUsuarios(client, idreporte, usuarios, idusuario) {
  await client.query('DELETE FROM reporte_usuario WHERE idreporte = $1 AND NOT (idusuario = ANY($2::uuid[]))', [idreporte, usuarios]);
  if (usuarios.length) {
    await client.query(
      `INSERT INTO reporte_usuario (idreporte, idusuario, idusuarioasigna)
       SELECT $1, u, $3 FROM UNNEST($2::uuid[]) AS u
       ON CONFLICT (idreporte, idusuario) DO NOTHING`,
      [idreporte, usuarios, idusuario]
    );
  }
}

const huella = (definicion, parametros) =>
  JSON.stringify({ o: definicion.tipo_origen, s: definicion.sentencia.trim(), p: parametros.map((p) => ({ ...p, opciones: p.opciones ?? null })) });

// =====================================================
// CONSULTA
// =====================================================

router.get(
  '/reportes',
  lectura,
  asyncHandler(async (req, res) => {
    const admin = esAdmin(req);
    res.json(
      await q(
        `SELECT r.idreporte, r.nombre, r.descripcion, r.tipo_origen, r.version, r.limite_filas,
                r.predeterminado, r.solo_admin, r.estado, r.fechacreacion, r.fechamodificacion,
                pc.nombre_completo AS creado_por,
                (SELECT COUNT(*)::int FROM reporte_usuario ru WHERE ru.idreporte = r.idreporte) AS usuarios,
                (SELECT MAX(e.fechainicio) FROM reporte_ejecucion e
                 WHERE e.idreporte = r.idreporte AND e.estado = 'exitoso' AND e.tipo <> 'prueba') AS ultima_ejecucion
         FROM reporte r
         LEFT JOIN perfiles_usuario pc ON pc.id = r.idusuario
         WHERE $1::boolean
            OR (r.estado = 'activo' AND NOT r.solo_admin
                AND EXISTS (SELECT 1 FROM reporte_usuario ru WHERE ru.idreporte = r.idreporte AND ru.idusuario = $2))
         ORDER BY r.predeterminado DESC, r.estado, r.nombre`,
        [admin, req.usuario.id]
      )
    );
  })
);

router.get(
  '/reportes/:id',
  lectura,
  asyncHandler(async (req, res) => {
    const { reporte, parametros } = await leerReporte(req.params.id);
    if (!(await tieneAcceso(req, reporte))) throw prohibido('No tiene acceso a este reporte');

    const opciones = {};
    if (parametros.some((p) => p.tipo === 'producto')) {
      opciones.productos = await q("SELECT idproducto AS valor, nombre AS etiqueta FROM productos WHERE estado = 'activo' ORDER BY nombre");
    }
    if (parametros.some((p) => p.tipo === 'usuario')) {
      opciones.usuarios = await q('SELECT id AS valor, nombre_completo AS etiqueta FROM perfiles_usuario ORDER BY estado, nombre_completo');
    }

    const salida = {
      idreporte: reporte.idreporte,
      nombre: reporte.nombre,
      descripcion: reporte.descripcion,
      tipo_origen: reporte.tipo_origen,
      version: reporte.version,
      limite_filas: reporte.limite_filas,
      predeterminado: reporte.predeterminado,
      solo_admin: reporte.solo_admin,
      estado: reporte.estado,
      parametros,
      opciones,
    };
    // La sentencia y el motivo son de la administracion.
    if (esAdmin(req)) {
      salida.sentencia = reporte.sentencia;
      salida.motivo = reporte.motivo;
      salida.usuarios = (await q('SELECT idusuario FROM reporte_usuario WHERE idreporte = $1', [reporte.idreporte])).map((f) => f.idusuario);
    }
    res.json(salida);
  })
);

router.get(
  '/reportes/:id/versiones',
  soloAdmin,
  asyncHandler(async (req, res) => {
    validarId(req.params.id);
    res.json(
      await q(
        `SELECT v.version, v.tipo_origen, v.sentencia, v.parametros, v.motivo, v.fechacreacion,
                COALESCE(u.nombre_completo, 'Sistema') AS usuario
         FROM reporte_version v LEFT JOIN perfiles_usuario u ON u.id = v.idusuario
         WHERE v.idreporte = $1 ORDER BY v.version DESC`,
        [req.params.id]
      )
    );
  })
);

// =====================================================
// ADMINISTRACION
// =====================================================

router.post(
  '/reportes',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const definicion = normalizarDefinicion(req.body ?? {});
    const parametros = normalizarParametros(req.body.parametros ?? []);
    const motivo = String(req.body.motivo ?? '').trim();
    if (motivo.length < MIN_MOTIVO) throw badRequest(`Indique el motivo de creación (mínimo ${MIN_MOTIVO} caracteres)`);
    const usuarios = await validarUsuarios(req.body.usuarios ?? []);
    await validarDefinicion(definicion, parametros);

    const idreporte = await enTransaccion(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO reporte (nombre, descripcion, motivo, tipo_origen, sentencia, limite_filas, idusuario)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING idreporte`,
        [definicion.nombre, definicion.descripcion, motivo, definicion.tipo_origen, definicion.sentencia, definicion.limite_filas, req.usuario.id]
      );
      const id = rows[0].idreporte;
      await guardarParametros(client, id, parametros);
      await guardarUsuarios(client, id, usuarios, req.usuario.id);
      await client.query(
        `INSERT INTO reporte_version (idreporte, version, tipo_origen, sentencia, parametros, motivo, idusuario)
         VALUES ($1, 1, $2, $3, $4, $5, $6)`,
        [id, definicion.tipo_origen, definicion.sentencia, JSON.stringify(parametros), motivo, req.usuario.id]
      );
      return id;
    });
    res.status(201).json({ idreporte });
  })
);

router.put(
  '/reportes/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { reporte, parametros: anteriores } = await leerReporte(req.params.id);
    if (reporte.predeterminado) throw conflicto('Los reportes predeterminados no se modifican');

    const definicion = normalizarDefinicion(req.body ?? {});
    const parametros = normalizarParametros(req.body.parametros ?? []);
    const usuarios = await validarUsuarios(req.body.usuarios ?? []);

    const cambiaDefinicion =
      huella(definicion, parametros) !==
      huella(reporte, normalizarParametros(anteriores.map((p) => ({ ...p }))));
    const motivoCambio = String(req.body.motivo_cambio ?? '').trim();
    if (cambiaDefinicion) {
      if (motivoCambio.length < MIN_MOTIVO) {
        throw badRequest(`Cambió la consulta o sus parámetros: indique el motivo del cambio (mínimo ${MIN_MOTIVO} caracteres)`);
      }
      await validarDefinicion(definicion, parametros);
    }

    const version = await enTransaccion(async (client) => {
      const nueva = cambiaDefinicion ? reporte.version + 1 : reporte.version;
      await client.query(
        `UPDATE reporte SET nombre = $2, descripcion = $3, tipo_origen = $4, sentencia = $5, limite_filas = $6,
                version = $7, fechamodificacion = NOW(), idusuariomod = $8
         WHERE idreporte = $1`,
        [reporte.idreporte, definicion.nombre, definicion.descripcion, definicion.tipo_origen, definicion.sentencia,
          definicion.limite_filas, nueva, req.usuario.id]
      );
      if (cambiaDefinicion) {
        await guardarParametros(client, reporte.idreporte, parametros);
        await client.query(
          `INSERT INTO reporte_version (idreporte, version, tipo_origen, sentencia, parametros, motivo, idusuario)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [reporte.idreporte, nueva, definicion.tipo_origen, definicion.sentencia, JSON.stringify(parametros), motivoCambio, req.usuario.id]
        );
      }
      await guardarUsuarios(client, reporte.idreporte, usuarios, req.usuario.id);
      return nueva;
    });
    res.json({ success: true, version, nuevaVersion: cambiaDefinicion });
  })
);

router.put(
  '/reportes/:id/estado',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { reporte } = await leerReporte(req.params.id);
    if (reporte.predeterminado) throw conflicto('Los reportes predeterminados no se desactivan');
    const estado = req.body?.estado;
    if (!['activo', 'inactivo'].includes(estado)) throw badRequest('Estado no válido');
    await q('UPDATE reporte SET estado = $2, fechamodificacion = NOW(), idusuariomod = $3 WHERE idreporte = $1', [
      reporte.idreporte,
      estado,
      req.usuario.id,
    ]);
    res.json({ success: true });
  })
);

/** Prueba una definicion sin guardarla: primeras filas con los valores dados. */
router.post(
  '/reportes/probar',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const definicion = normalizarDefinicion({ ...req.body, nombre: req.body?.nombre || '(sin guardar)' });
    const parametros = normalizarParametros(req.body.parametros ?? []);
    const { texto, marcadores } = compilar(definicion, parametros);
    const { porMarcador, auditoria } = resolverValores(parametros, req.body.valores ?? {});

    let reporte = null;
    if (req.body.idreporte) reporte = (await leerReporte(String(req.body.idreporte))).reporte;
    const base = { reporte, nombre: definicion.nombre, tipo: 'prueba', parametros: await describir(parametros, auditoria) };

    try {
      const resultado = await ejecutar({
        texto,
        valores: marcadores.map((m) => porMarcador.get(m) ?? null),
        limite: FILAS_PRUEBA,
        idusuario: req.usuario.id,
      });
      await registrar(req, { ...base, resultado, estado: 'exitoso' });
      res.json({ ...resultado, limite: FILAS_PRUEBA });
    } catch (error) {
      await registrar(req, { ...base, error, estado: 'error' });
      throw errorDeReporte(error, { detallado: true });
    }
  })
);

// =====================================================
// EJECUCION
// =====================================================

async function correr(req, tipo) {
  const { reporte, parametros } = await leerReporte(req.params.id);

  if (!(await tieneAcceso(req, reporte))) {
    await registrar(req, { reporte, tipo, estado: 'denegado', error: new Error('Usuario sin acceso al reporte') });
    throw prohibido('No tiene acceso a este reporte');
  }
  if (reporte.estado !== 'activo') throw conflicto('El reporte está inactivo');

  const { porMarcador, auditoria } = resolverValores(parametros, req.body?.valores ?? {});
  const parametrosAuditoria = await describir(parametros, auditoria);
  const { texto, marcadores } = compilar(reporte, parametros);
  const limite = tipo === 'vista_previa' ? Math.min(config.reportes.filasVistaPrevia, reporte.limite_filas) : reporte.limite_filas;

  try {
    const resultado = await ejecutar({
      texto,
      valores: marcadores.map((m) => porMarcador.get(m) ?? null),
      limite,
      idusuario: req.usuario.id,
    });
    await registrar(req, { reporte, tipo, parametros: parametrosAuditoria, resultado, estado: 'exitoso' });
    return { reporte, resultado, limite };
  } catch (error) {
    await registrar(req, { reporte, tipo, parametros: parametrosAuditoria, error, estado: 'error' });
    throw errorDeReporte(error, { detallado: esAdmin(req) });
  }
}

router.post(
  '/reportes/:id/vista-previa',
  lectura,
  asyncHandler(async (req, res) => {
    const { resultado, limite } = await correr(req, 'vista_previa');
    res.json({ ...resultado, limite });
  })
);

router.post(
  '/reportes/:id/exportar',
  lectura,
  asyncHandler(async (req, res) => {
    const { reporte, resultado } = await correr(req, 'exportacion');
    const fecha = new Date().toLocaleString('sv-SE', { timeZone: 'America/Lima' }).slice(0, 16).replace(/[-: ]/g, '');
    const archivo = `${reporte.nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '')}_${fecha}.csv`;
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${archivo}"`,
      'X-Reporte-Registros': String(resultado.filas.length),
      'X-Reporte-Truncado': resultado.truncado ? '1' : '0',
      'X-Reporte-Archivo': archivo,
      'Cache-Control': 'no-store',
    });
    res.send(aCsv(resultado.columnas, resultado.filas));
  })
);

export default router;
