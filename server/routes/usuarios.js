import { Router } from 'express';
import { q } from '../db.js';
import { hashPassword } from '../lib/password.js';
import { asyncHandler, badRequest, conflicto, noEncontrado } from '../lib/http.js';
import { leerPaginacion } from '../lib/sql.js';
import {
  COLUMNAS_USUARIO_PUBLICAS,
  ROLES,
  administracion,
  soloAdmin,
} from '../middleware/auth.js';

const router = Router();

router.get(
  '/',
  administracion,
  asyncHandler(async (req, res) => {
    // La administracion de usuarios ve tambien los inactivos (para reactivarlos);
    // ?estado=activo acota.
    const { limite } = leerPaginacion(req);
    const estado = ['activo', 'inactivo'].includes(req.query.estado) ? req.query.estado : null;
    const filas = await q(
      `SELECT ${COLUMNAS_USUARIO_PUBLICAS}
       FROM perfiles_usuario
       WHERE ($2::text IS NULL OR estado = $2)
       ORDER BY estado, fecha_creacion DESC
       LIMIT $1`,
      [limite, estado]
    );
    res.json(filas);
  })
);

router.get(
  '/id/:id',
  administracion,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `SELECT ${COLUMNAS_USUARIO_PUBLICAS} FROM perfiles_usuario WHERE id = $1`,
      [req.params.id]
    );
    res.json(filas[0] || null);
  })
);

router.get(
  '/username/:username',
  administracion,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `SELECT ${COLUMNAS_USUARIO_PUBLICAS}
       FROM perfiles_usuario WHERE username = $1 AND estado = 'activo'`,
      [req.params.username]
    );
    res.json(filas[0] || null);
  })
);

router.post(
  '/',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.username || !d.nombre_completo || !d.email || !d.tipo_usuario) {
      throw badRequest('username, nombre_completo, email y tipo_usuario son obligatorios');
    }
    if (!/^[A-Za-z0-9._-]{3,50}$/.test(d.username)) {
      throw badRequest('El usuario debe tener de 3 a 50 caracteres: letras, numeros, punto, guion o guion bajo');
    }
    if (d.telefono && !/^\d{9}$/.test(d.telefono)) {
      throw badRequest('El telefono debe tener 9 digitos');
    }
    const duplicado = await q(
      'SELECT username, email FROM perfiles_usuario WHERE lower(username) = lower($1) OR lower(email) = lower($2) LIMIT 1',
      [d.username, d.email]
    );
    if (duplicado[0]) {
      throw conflicto(
        duplicado[0].username.toLowerCase() === String(d.username).toLowerCase()
          ? 'Ya existe un usuario con ese nombre de usuario'
          : 'Ya existe un usuario con ese email'
      );
    }
    if (!ROLES.includes(d.tipo_usuario)) {
      throw badRequest(`tipo_usuario debe ser uno de: ${ROLES.join(', ')}`);
    }

    // El cliente manda `password`; el hash se calcula aqui. Nunca se acepta un
    // password_hash ya construido desde fuera.
    const password = d.password ?? d.password_hash;
    if (!password || String(password).length < 8) {
      throw badRequest('La contrasena debe tener al menos 8 caracteres');
    }

    const filas = await q(
      `INSERT INTO perfiles_usuario
         (username, password_hash, nombre_completo, email, tipo_usuario, estado, telefono)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNAS_USUARIO_PUBLICAS}`,
      [
        d.username,
        await hashPassword(password),
        d.nombre_completo,
        d.email,
        d.tipo_usuario,
        d.estado || 'activo',
        d.telefono || null,
      ]
    );
    res.json(filas[0]);
  })
);

router.put(
  '/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (d.tipo_usuario && !ROLES.includes(d.tipo_usuario)) {
      throw badRequest(`tipo_usuario debe ser uno de: ${ROLES.join(', ')}`);
    }
    if (d.telefono && !/^\d{9}$/.test(d.telefono)) {
      throw badRequest('El telefono debe tener 9 digitos');
    }
    if (req.params.id === req.usuario.id && (d.estado === 'inactivo' || (d.tipo_usuario && d.tipo_usuario !== req.usuario.rol))) {
      throw badRequest('No puedes desactivar ni cambiar el rol de tu propio usuario');
    }
    if (d.email) {
      const duplicado = await q(
        'SELECT 1 FROM perfiles_usuario WHERE lower(email) = lower($1) AND id <> $2',
        [d.email, req.params.id]
      );
      if (duplicado[0]) throw conflicto('Ya existe un usuario con ese email');
    }

    const filas = await q(
      `UPDATE perfiles_usuario SET
         nombre_completo = COALESCE($1, nombre_completo),
         email = COALESCE($2, email),
         tipo_usuario = COALESCE($3, tipo_usuario),
         estado = COALESCE($4, estado),
         telefono = CASE WHEN $6::boolean THEN NULLIF($7, '') ELSE telefono END,
         fecha_actualizacion = NOW()
       WHERE id = $5
       RETURNING ${COLUMNAS_USUARIO_PUBLICAS}`,
      [d.nombre_completo, d.email, d.tipo_usuario, d.estado, req.params.id,
       d.telefono !== undefined, d.telefono ?? null]
    );
    if (!filas[0]) throw noEncontrado('Usuario no encontrado');
    res.json(filas[0]);
  })
);

/** Reseteo de contrasena por un administrador. */
router.put(
  '/:id/password',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { password } = req.body ?? {};
    if (!password || String(password).length < 8) {
      throw badRequest('La contrasena debe tener al menos 8 caracteres');
    }
    const filas = await q(
      'UPDATE perfiles_usuario SET password_hash = $1 WHERE id = $2 RETURNING id',
      [await hashPassword(password), req.params.id]
    );
    if (!filas[0]) throw noEncontrado('Usuario no encontrado');
    res.json({ success: true });
  })
);

router.delete(
  '/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    if (req.params.id === req.usuario.id) {
      throw badRequest('No puedes desactivar tu propio usuario');
    }
    await q("UPDATE perfiles_usuario SET estado = 'inactivo' WHERE id = $1", [req.params.id]);
    res.json({ success: true });
  })
);

export default router;
