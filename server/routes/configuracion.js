import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { administracion, lectura, soloAdmin } from '../middleware/auth.js';

// Empresas, productos y bases. Mismas rutas y mismo contrato que antes; lo
// que cambia es que idusuario/idusuariomod salen de la sesion y no del body.
const router = Router();

// =====================================================
// EMPRESAS
// =====================================================
// El nombre del usuario que creo el registro se resuelve aqui; la tabla solo
// guarda el id.
const SELECT_EMPRESA = `
  SELECT e.*, pu.nombre_completo AS usuarionombre
  FROM empresas e
  LEFT JOIN perfiles_usuario pu ON pu.id = e.idusuario
`;

router.get(
  '/empresas',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(`${SELECT_EMPRESA} WHERE e.estado = 'activo' ORDER BY e.fechacreacion DESC`)
    );
  })
);

router.get(
  '/empresas/ruc/:ruc',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(`${SELECT_EMPRESA} WHERE e.ruc = $1 AND e.estado = 'activo'`, [
      req.params.ruc,
    ]);
    res.json(filas[0] || null);
  })
);

router.get(
  '/empresas/:id',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(`${SELECT_EMPRESA} WHERE e.idempresa = $1`, [req.params.id]);
    res.json(filas[0] || null);
  })
);

router.post(
  '/empresas',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.razonsocial || !d.ruc) throw badRequest('razonsocial y ruc son obligatorios');

    const filas = await q(
      `INSERT INTO empresas
         (razonsocial, ruc, telefono, direccion, email, descripcion, logo,
          idusuario, idusuariomod, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9) RETURNING *`,
      [
        d.razonsocial, d.ruc, d.telefono, d.direccion, d.email, d.descripcion, d.logo,
        req.usuario.id, d.estado || 'activo',
      ]
    );
    res.json(filas[0]);
  })
);

router.put(
  '/empresas/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const filas = await q(
      `UPDATE empresas SET
         razonsocial = COALESCE($1, razonsocial),
         ruc = COALESCE($2, ruc),
         direccion = COALESCE($3, direccion),
         telefono = COALESCE($4, telefono),
         email = COALESCE($5, email),
         descripcion = COALESCE($6, descripcion),
         logo = COALESCE($7, logo),
         estado = COALESCE($8, estado),
         fechamodificacion = NOW(),
         idusuariomod = $9
       WHERE idempresa = $10 RETURNING *`,
      [
        d.razonsocial, d.ruc, d.direccion, d.telefono, d.email, d.descripcion, d.logo,
        d.estado, req.usuario.id, req.params.id,
      ]
    );
    if (!filas[0]) throw noEncontrado('Empresa no encontrada');
    res.json(filas[0]);
  })
);

router.delete(
  '/empresas/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    await q(
      `UPDATE empresas SET estado = 'inactivo', fechamodificacion = NOW(), idusuariomod = $1
       WHERE idempresa = $2`,
      [req.usuario.id, req.params.id]
    );
    res.json({ success: true });
  })
);

// =====================================================
// PRODUCTOS
// =====================================================
const SELECT_PRODUCTO = `
  SELECT p.*,
         e.razonsocial as empresanombre,
         pu.nombre_completo AS usuarionombre
  FROM productos p
  LEFT JOIN empresas e ON p.idempresa = e.idempresa
  LEFT JOIN perfiles_usuario pu ON pu.id = p.idusuario
`;

router.get(
  '/productos',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(`${SELECT_PRODUCTO} WHERE p.estado = 'activo' ORDER BY p.fechacreacion DESC`)
    );
  })
);

router.get(
  '/productos/:id',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(`${SELECT_PRODUCTO} WHERE p.idproducto = $1`, [req.params.id]);
    res.json(filas[0] || null);
  })
);

router.post(
  '/productos',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.nombre || !d.idempresa) throw badRequest('nombre e idempresa son obligatorios');

    const producto = await enTransaccion(async (client) => {
      const filas = await client.query(
        `INSERT INTO productos (nombre, idempresa, idusuario, idusuariomod, estado)
         VALUES ($1, $2, $3, $3, $4) RETURNING *`,
        [d.nombre, d.idempresa, req.usuario.id, d.estado || 'activo']
      );
      const nuevo = filas.rows[0];

      // Configuracion operativa y permisos por defecto: supervision y
      // administracion gestionan acuerdos; los cobradores solo los crean.
      await client.query(
        'INSERT INTO producto_config (idproducto, idusuario) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [nuevo.idproducto, req.usuario.id]
      );
      await client.query(
        `INSERT INTO producto_permiso (idproducto, permiso, tipousuario, idusuariocrea)
         SELECT $1, p, r, $2
         FROM UNNEST(ARRAY['editar_preacuerdo','cambiar_estado_acuerdo','reactivar_acuerdo']) AS p
         CROSS JOIN UNNEST(ARRAY['Administrador','Supervisor']) AS r
         ON CONFLICT DO NOTHING`,
        [nuevo.idproducto, req.usuario.id]
      );
      return nuevo;
    });
    res.json(producto);
  })
);

router.put(
  '/productos/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const filas = await q(
      `UPDATE productos SET
         nombre = COALESCE($1, nombre),
         idempresa = COALESCE($2, idempresa),
         estado = COALESCE($3, estado),
         fechamodificacion = NOW(),
         idusuariomod = $4
       WHERE idproducto = $5 RETURNING *`,
      [d.nombre, d.idempresa, d.estado, req.usuario.id, req.params.id]
    );
    if (!filas[0]) throw noEncontrado('Producto no encontrado');
    res.json(filas[0]);
  })
);

router.delete(
  '/productos/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    await q(
      `UPDATE productos SET estado = 'inactivo', fechamodificacion = NOW(), idusuariomod = $1
       WHERE idproducto = $2`,
      [req.usuario.id, req.params.id]
    );
    res.json({ success: true });
  })
);

// =====================================================
// BASES
// =====================================================
const SELECT_BASE = `
  SELECT b.*,
         p.nombre as productonombre,
         pu.nombre_completo AS usuarionombre
  FROM bases b
  LEFT JOIN productos p ON b.idproducto = p.idproducto
  LEFT JOIN perfiles_usuario pu ON pu.id = b.idusuario
`;

router.get(
  '/bases',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(await q(`${SELECT_BASE} WHERE b.estado = 'activo' ORDER BY b.fechacreacion DESC`));
  })
);

/**
 * Bases de un producto.
 *
 * Por defecto solo las activas, que es lo que espera la pantalla de Cargue.
 * Con ?estado=todos devuelve tambien las inactivas, para vistas que muestran
 * la columna Estado y necesitan ver ambas.
 */
router.get(
  '/bases/producto/:idproducto',
  lectura,
  asyncHandler(async (req, res) => {
    const estado = req.query.estado ?? 'activo';
    const filtroEstado = estado === 'todos' ? '' : 'AND b.estado = $2';
    const params = estado === 'todos'
      ? [req.params.idproducto]
      : [req.params.idproducto, estado];

    res.json(
      await q(
        `${SELECT_BASE} WHERE b.idproducto = $1 ${filtroEstado}
         ORDER BY b.fechacreacion DESC`,
        params
      )
    );
  })
);

router.get(
  '/bases/:id',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q(`${SELECT_BASE} WHERE b.idbase = $1`, [req.params.id]);
    res.json(filas[0] || null);
  })
);

router.post(
  '/bases',
  administracion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.nombre || !d.idproducto) throw badRequest('nombre e idproducto son obligatorios');

    const filas = await q(
      `INSERT INTO bases
         (nombre, alias, idproducto, idcarguegestionar, maximocuotas,
          idusuario, idusuariomod, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7) RETURNING *`,
      [
        d.nombre, d.alias, d.idproducto, d.idcarguegestionar, d.maximocuotas,
        req.usuario.id, d.estado || 'activo',
      ]
    );
    res.json(filas[0]);
  })
);

router.put(
  '/bases/:id/cargue-gestionar',
  administracion,
  asyncHandler(async (req, res) => {
    await q(
      `UPDATE bases SET idcarguegestionar = $1, fechamodificacion = NOW(), idusuariomod = $2
       WHERE idbase = $3`,
      [req.body?.idcarguegestionar ?? null, req.usuario.id, req.params.id]
    );
    res.json({ success: true });
  })
);

router.put(
  '/bases/:id',
  administracion,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const filas = await q(
      `UPDATE bases SET
         nombre = COALESCE($1, nombre),
         alias = COALESCE($2, alias),
         idproducto = COALESCE($3, idproducto),
         idcarguegestionar = COALESCE($4, idcarguegestionar),
         maximocuotas = COALESCE($5, maximocuotas),
         estado = COALESCE($6, estado),
         fechamodificacion = NOW(),
         idusuariomod = $7
       WHERE idbase = $8 RETURNING *`,
      [
        d.nombre, d.alias, d.idproducto, d.idcarguegestionar, d.maximocuotas,
        d.estado, req.usuario.id, req.params.id,
      ]
    );
    if (!filas[0]) throw noEncontrado('Base no encontrada');
    res.json(filas[0]);
  })
);

router.delete(
  '/bases/:id',
  administracion,
  asyncHandler(async (req, res) => {
    await q(
      `UPDATE bases SET estado = 'inactivo', fechamodificacion = NOW(), idusuariomod = $1
       WHERE idbase = $2`,
      [req.usuario.id, req.params.id]
    );
    res.json({ success: true });
  })
);

export default router;
