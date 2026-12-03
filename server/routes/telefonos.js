import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { config } from '../config.js';
import { asyncHandler, badRequest } from '../lib/http.js';
import { buildUnnestInsert, enLotes } from '../lib/sql.js';
import { administracion, lectura } from '../middleware/auth.js';

const router = Router();

/** Normaliza y deduplica las filas del archivo. */
function normalizar(filas) {
  const limpias = [];
  for (const fila of filas) {
    const telefono = String(fila.telefono ?? '').trim();
    const identificacion = String(fila.identificacion ?? '').trim();
    if (telefono && identificacion) limpias.push({ telefono, identificacion });
  }
  return limpias;
}

/**
 * POST /api/telefonos/preview
 *
 * El original construia el SQL concatenando literales (unico punto del
 * backend sin parametros) y ademas metia en la IN-list TODOS los telefonos
 * del origen, no solo los del archivo: la consulta crecia con el tamano de
 * la tabla. Aqui se resuelve con = ANY($n::text[]) sobre el archivo.
 */
router.post(
  '/telefonos/preview',
  administracion,
  asyncHandler(async (req, res) => {
    const { idorigen, telefonos } = req.body ?? {};
    if (!idorigen || !Array.isArray(telefonos)) {
      throw badRequest('idorigen y telefonos son requeridos');
    }

    const filas = normalizar(telefonos);
    const numeros = [...new Set(filas.map((f) => f.telefono))];
    const identificaciones = [...new Set(filas.map((f) => f.identificacion))];

    const existentes = await q(
      `SELECT idtelefono, telefono FROM telefonos
       WHERE idorigen = $1 AND estado = 'activo' AND telefono = ANY($2::text[])`,
      [idorigen, numeros]
    );
    const mapaExistentes = new Map(existentes.map((t) => [t.telefono, t.idtelefono]));

    let relacionesExistentes = 0;
    if (mapaExistentes.size > 0 && identificaciones.length > 0) {
      const conteo = await q(
        `SELECT COUNT(*)::int AS total FROM personas_telefono
         WHERE idorigen = $1
           AND idtelefono = ANY($2::uuid[])
           AND identificacion = ANY($3::text[])`,
        [idorigen, [...mapaExistentes.values()], identificaciones]
      );
      relacionesExistentes = conteo[0]?.total ?? 0;
    }

    const nuevosNumeros = numeros.filter((n) => !mapaExistentes.has(n));
    const relacionesUnicas = new Set(filas.map((f) => `${f.identificacion}|${f.telefono}`)).size;

    res.json({
      totalFilas: telefonos.length,
      telefonosExistentes: filas.filter((f) => mapaExistentes.has(f.telefono)).length,
      telefonosNuevos: nuevosNumeros.length,
      relacionesExistentes,
      relacionesNuevas: Math.max(relacionesUnicas - relacionesExistentes, 0),
    });
  })
);

/**
 * POST /api/telefonos/upload
 *
 * El original hacia un INSERT por telefono y otro por relacion, secuenciales
 * dentro de una transaccion: un archivo de 50.000 telefonos eran hasta
 * 100.000 idas y vueltas a la base. Ahora son dos INSERT ... UNNEST por lote.
 */
router.post(
  '/telefonos/upload',
  administracion,
  asyncHandler(async (req, res) => {
    const { idcargue, idorigen, telefonos } = req.body ?? {};
    if (!idcargue || !idorigen || !Array.isArray(telefonos)) {
      throw badRequest('idcargue, idorigen y telefonos son requeridos');
    }

    const filas = normalizar(telefonos);
    const idusuario = req.usuario.id;

    const resultado = await enTransaccion(async (client) => {
      const numeros = [...new Set(filas.map((f) => f.telefono))];

      const yaExisten = await client.query(
        `SELECT idtelefono, telefono FROM telefonos
         WHERE idorigen = $1 AND estado = 'activo' AND telefono = ANY($2::text[])`,
        [idorigen, numeros]
      );
      const mapa = new Map(yaExisten.rows.map((t) => [t.telefono, t.idtelefono]));

      // 1. Telefonos nuevos.
      const nuevos = numeros.filter((n) => !mapa.has(n));
      let telefonosInsertados = 0;
      for (const lote of enLotes(nuevos, config.cargue.filasPorLote)) {
        const { query, params } = buildUnnestInsert(
          lote.map((telefono) => ({
            idcargue, idorigen, telefono, idusuario, idusuariomod: idusuario, estado: 'activo',
          })),
          'telefonos',
          [
            { nombre: 'idcargue', tipo: 'bigint' },
            { nombre: 'idorigen', tipo: 'uuid' },
            { nombre: 'telefono', tipo: 'varchar' },
            { nombre: 'idusuario', tipo: 'uuid' },
            { nombre: 'idusuariomod', tipo: 'uuid' },
            { nombre: 'estado', tipo: 'varchar' },
          ],
          { returning: 'idtelefono, telefono' }
        );
        const insertados = await client.query(query, params);
        for (const t of insertados.rows) mapa.set(t.telefono, t.idtelefono);
        telefonosInsertados += insertados.rowCount;
      }

      // 2. Relaciones persona-telefono, deduplicadas antes de insertar.
      const relaciones = [
        ...new Map(
          filas.map((f) => [
            `${f.identificacion}|${f.telefono}`,
            { identificacion: f.identificacion, idtelefono: mapa.get(f.telefono), idorigen, idusuario, estado: 'activo' },
          ])
        ).values(),
      ].filter((r) => r.idtelefono);

      let relacionesInsertadas = 0;
      for (const lote of enLotes(relaciones, config.cargue.filasPorLote)) {
        const { query, params } = buildUnnestInsert(
          lote,
          'personas_telefono',
          [
            { nombre: 'identificacion', tipo: 'varchar' },
            { nombre: 'idtelefono', tipo: 'uuid' },
            { nombre: 'idorigen', tipo: 'uuid' },
            { nombre: 'idusuario', tipo: 'uuid' },
            { nombre: 'estado', tipo: 'varchar' },
          ],
          { onConflict: 'ON CONFLICT (identificacion, idtelefono, idorigen) DO NOTHING' }
        );
        const insertadas = await client.query(query, params);
        relacionesInsertadas += insertadas.rowCount;
      }

      return {
        telefonosInsertados,
        relacionesInsertadas,
        // El contador original siempre daba 0: ON CONFLICT DO NOTHING no
        // lanza excepcion, asi que el catch que lo incrementaba era
        // inalcanzable. Ahora sale de la diferencia real.
        relacionesDuplicadas: relaciones.length - relacionesInsertadas,
      };
    });

    res.json({ success: true, ...resultado });
  })
);

// =====================================================
// RETIROS
// =====================================================

/** Cuenta, telefono o correo a retirar: texto no vacio de hasta 200 caracteres. */
function valorRetiro(valor) {
  const v = String(valor ?? '').trim();
  return v && v.length <= 200 ? v : null;
}

router.post(
  '/retiros/preview',
  administracion,
  asyncHandler(async (req, res) => {
    const { idretirotipo, retiros } = req.body ?? {};
    if (!idretirotipo || !Array.isArray(retiros)) {
      throw badRequest('idretirotipo y retiros son requeridos');
    }

    const validos = retiros.filter((r) => valorRetiro(r.valor) !== null).length;

    res.json({
      totalFilas: retiros.length,
      retirosValidos: validos,
      retirosInvalidos: retiros.length - validos,
    });
  })
);

router.post(
  '/retiros/upload',
  administracion,
  asyncHandler(async (req, res) => {
    const { idcargue, idretirotipo, retiros } = req.body ?? {};
    if (!idcargue || !idretirotipo || !Array.isArray(retiros)) {
      throw badRequest('idcargue, idretirotipo y retiros son requeridos');
    }

    const idusuario = req.usuario.id;
    const validos = retiros
      .map((r) => ({ valor: valorRetiro(r.valor), motivo: r.motivo ? String(r.motivo).trim() : null }))
      .filter((r) => r.valor !== null)
      .map((r) => ({ ...r, idretirotipo, idcargue, idusuario, idusuariomod: idusuario, estado: 'activo' }));

    const insertados = await enTransaccion(async (client) => {
      let total = 0;
      for (const lote of enLotes(validos, config.cargue.filasPorLote)) {
        const { query, params } = buildUnnestInsert(lote, 'retiro', [
          { nombre: 'idretirotipo', tipo: 'uuid' },
          { nombre: 'idcargue', tipo: 'bigint' },
          { nombre: 'valor', tipo: 'varchar' },
          { nombre: 'motivo', tipo: 'text' },
          { nombre: 'idusuario', tipo: 'uuid' },
          { nombre: 'idusuariomod', tipo: 'uuid' },
          { nombre: 'estado', tipo: 'varchar' },
        ]);
        await client.query(query, params);
        total += lote.length;
      }
      return total;
    });

    res.json({ success: true, retirosInsertados: insertados });
  })
);

router.get(
  '/retiros',
  lectura,
  asyncHandler(async (req, res) => {
    if (!req.query.valor) throw badRequest('Indica el valor a consultar');
    res.json(
      await q(
        `SELECT r.idretiro, r.valor, r.motivo, r.fechacreacion, rt.nombre AS "tipoRetiro"
         FROM retiro r
         JOIN retiro_tipo rt ON rt.idretirotipo = r.idretirotipo
         WHERE r.valor::text = $1 AND r.estado = 'activo'
         ORDER BY r.fechacreacion DESC
         LIMIT 100`,
        [String(req.query.valor)]
      )
    );
  })
);

export default router;
