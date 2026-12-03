import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { leerConfigProducto } from '../lib/producto.js';
import { lectura, soloAdmin } from '../middleware/auth.js';

// Configuracion operativa del producto: cronometro de la Ficha, fichas
// abiertas por usuario, reprogramacion de cuotas, metas, tipos de
// tipificacion visibles en la Ficha y permisos finos.
const router = Router();

const PERMISOS = ['editar_preacuerdo', 'cambiar_estado_acuerdo', 'reactivar_acuerdo'];

const entero = (v, min, max, nombre) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw badRequest(`${nombre} debe ser un entero entre ${min} y ${max}`);
  }
  return n;
};

router.get(
  '/productos/:idproducto/config',
  lectura,
  asyncHandler(async (req, res) => {
    const { idproducto } = req.params;
    const producto = await q('SELECT idproducto, nombre FROM productos WHERE idproducto = $1', [idproducto]);
    if (!producto[0]) throw noEncontrado('Producto no encontrado');

    const [config, tipos, permisos] = await Promise.all([
      leerConfigProducto(idproducto),
      // Todos los tipos, marcando cuales estan habilitados en el producto.
      q(
        `SELECT tt.idtipotipificacion, tt.codtipotipificacion, tt.nombre,
                (pt.idproducto IS NOT NULL AND pt.estado = 'activo') AS habilitado,
                COALESCE(pt.mostrarficha, true) AS mostrarficha
         FROM tipificacion_tipo tt
         LEFT JOIN producto_tipificacion pt
           ON pt.idtipificacion = tt.idtipotipificacion AND pt.idproducto = $1
         WHERE tt.estado = 'activo'
         ORDER BY tt.nombre`,
        [idproducto]
      ),
      q(
        `SELECT pp.idpermiso, pp.permiso, pp.tipousuario, pp.idusuario,
                pu.nombre_completo AS usuario
         FROM producto_permiso pp
         LEFT JOIN perfiles_usuario pu ON pu.id = pp.idusuario
         WHERE pp.idproducto = $1
         ORDER BY pp.permiso, pp.tipousuario NULLS LAST, pu.nombre_completo`,
        [idproducto]
      ),
    ]);

    res.json({ config, tipos, permisos });
  })
);

/**
 * PUT /api/productos/:idproducto/config
 *
 * { config: {...}, tipos: [{ idtipotipificacion, habilitado, mostrarficha }],
 *   permisos: [{ permiso, tipousuario? , idusuario? }] }
 *
 * Cada bloque es opcional; si viene, reemplaza lo guardado.
 */
router.put(
  '/productos/:idproducto/config',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { idproducto } = req.params;
    const { config, tipos, permisos } = req.body ?? {};
    const yo = req.usuario.id;

    await enTransaccion(async (client) => {
      const existe = await client.query('SELECT 1 FROM productos WHERE idproducto = $1', [idproducto]);
      if (!existe.rowCount) throw noEncontrado('Producto no encontrado');

      if (config) {
        const actual = await leerConfigProducto(idproducto, client);
        const c = { ...actual, ...config };
        const tiempo = entero(c.tiempo_gestion_seg, 10, 7200, 'El tiempo de gestion (segundos)');
        const alerta = entero(c.alerta_seg, 0, 7200, 'El aviso (segundos)');
        if (alerta >= tiempo) throw badRequest('El aviso debe ser menor que el tiempo de gestion');

        await client.query(
          `INSERT INTO producto_config (
             idproducto, tiempo_gestion_seg, alerta_seg, max_fichas_abiertas,
             max_cuotas_reprogramacion, meta_gestiones, meta_contactos, meta_compromisos,
             meta_monto_compromisos, meta_monto_pagos, idusuario)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (idproducto) DO UPDATE SET
             tiempo_gestion_seg = EXCLUDED.tiempo_gestion_seg,
             alerta_seg = EXCLUDED.alerta_seg,
             max_fichas_abiertas = EXCLUDED.max_fichas_abiertas,
             max_cuotas_reprogramacion = EXCLUDED.max_cuotas_reprogramacion,
             meta_gestiones = EXCLUDED.meta_gestiones,
             meta_contactos = EXCLUDED.meta_contactos,
             meta_compromisos = EXCLUDED.meta_compromisos,
             meta_monto_compromisos = EXCLUDED.meta_monto_compromisos,
             meta_monto_pagos = EXCLUDED.meta_monto_pagos,
             fechamodificacion = NOW(),
             idusuariomod = EXCLUDED.idusuario`,
          [
            idproducto, tiempo, alerta,
            entero(c.max_fichas_abiertas, 1, 10, 'Las fichas abiertas'),
            entero(c.max_cuotas_reprogramacion, 1, 12, 'Las cuotas por reprogramacion'),
            entero(c.meta_gestiones, 0, 100000, 'La meta de gestiones'),
            entero(c.meta_contactos, 0, 100000, 'La meta de contactos'),
            entero(c.meta_compromisos, 0, 100000, 'La meta de compromisos'),
            Math.max(0, Number(c.meta_monto_compromisos) || 0),
            Math.max(0, Number(c.meta_monto_pagos) || 0),
            yo,
          ]
        );
      }

      if (Array.isArray(tipos)) {
        for (const t of tipos) {
          if (!t.idtipotipificacion) continue;
          await client.query(
            `INSERT INTO producto_tipificacion
               (idproducto, idtipificacion, mostrarficha, idusuario, idusuariomod, estado)
             VALUES ($1, $2, $3, $4, $4, $5)
             ON CONFLICT (idproducto, idtipificacion) DO UPDATE SET
               mostrarficha = EXCLUDED.mostrarficha,
               estado = EXCLUDED.estado,
               fechamodificacion = NOW(),
               idusuariomod = EXCLUDED.idusuariomod`,
            [idproducto, t.idtipotipificacion, t.mostrarficha !== false, yo,
             t.habilitado === false ? 'inactivo' : 'activo']
          );
        }
      }

      if (Array.isArray(permisos)) {
        for (const p of permisos) {
          if (!PERMISOS.includes(p.permiso)) throw badRequest(`Permiso desconocido: ${p.permiso}`);
          if (!p.tipousuario === !p.idusuario) {
            throw badRequest('Cada permiso va a un perfil o a un usuario, no a ambos');
          }
        }
        await client.query('DELETE FROM producto_permiso WHERE idproducto = $1', [idproducto]);
        for (const p of permisos) {
          await client.query(
            `INSERT INTO producto_permiso (idproducto, permiso, tipousuario, idusuario, idusuariocrea)
             VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
            [idproducto, p.permiso, p.tipousuario ?? null, p.idusuario ?? null, yo]
          );
        }
      }
    });

    res.json({ success: true });
  })
);

export default router;
