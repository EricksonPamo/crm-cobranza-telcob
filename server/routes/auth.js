import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { q } from '../db.js';
import { hashPassword, verificarPassword, HASH_SENUELO } from '../lib/password.js';
import { asyncHandler, badRequest, noAutorizado } from '../lib/http.js';
import {
  COLUMNAS_USUARIO_PUBLICAS,
  firmarToken,
  limpiarCookieSesion,
  ponerCookieSesion,
  requireAuth,
} from '../middleware/auth.js';

const router = Router();

/**
 * Freno de fuerza bruta en el login.
 *
 * Se cuenta por USUARIO, no por IP. Un call center tiene a sus 200 agentes
 * detras de una sola IP publica: un limite por IP dejaria fuera a toda la
 * planta cada manana, al entrar el turno.
 *
 * El limite por IP se mantiene, pero holgado, solo como tope de abuso.
 */
const limitePorUsuario = rateLimit({
  windowMs: config.auth.loginVentanaMs,
  limit: config.auth.loginIntentosPorUsuario,
  keyGenerator: (req) => `u:${String(req.body?.username ?? '').toLowerCase()}`,
  // Solo cuentan los intentos FALLIDOS. Lo que se frena es la fuerza bruta;
  // un agente que entra bien no debe gastar su propio presupuesto, ni quedarse
  // fuera por haber cerrado y abierto sesion varias veces en la jornada.
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos con este usuario. Espera unos minutos.' },
});

const limitePorOrigen = rateLimit({
  windowMs: config.auth.loginVentanaMs,
  limit: config.auth.loginIntentosPorOrigen,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos de acceso desde esta red. Espera unos minutos.' },
});

const limiteLogin = [limitePorOrigen, limitePorUsuario];

/**
 * POST /api/login
 *
 * Antes recibia solo { username } y descartaba la contrasena por completo:
 * mandar {"username":"admin"} devolvia el perfil de administrador.
 */
router.post(
  '/login',
  limiteLogin,
  asyncHandler(async (req, res) => {
    const { username, password } = req.body ?? {};
    if (!username || !password) {
      throw badRequest('Usuario y contrasena son obligatorios');
    }

    const filas = await q(
      `SELECT id, username, password_hash, nombre_completo, email, tipo_usuario, estado
       FROM perfiles_usuario
       WHERE (username = $1 OR email = $1) AND estado = 'activo'`,
      [username]
    );

    const usuario = filas[0];

    // Se compara siempre, exista o no el usuario, para que el tiempo de
    // respuesta no revele que usuarios estan dados de alta.
    const coincide = await verificarPassword(password, usuario?.password_hash ?? HASH_SENUELO);

    if (!usuario || !coincide) {
      throw noAutorizado('Usuario o contrasena incorrectos');
    }

    await q('UPDATE perfiles_usuario SET ultimo_acceso = NOW() WHERE id = $1', [usuario.id]);

    ponerCookieSesion(res, firmarToken(usuario));

    delete usuario.password_hash;
    res.json(usuario);
  })
);

router.post('/logout', (req, res) => {
  limpiarCookieSesion(res);
  res.json({ success: true });
});

/** Perfil de la sesion actual. Permite al cliente validar la sesion al cargar. */
router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `SELECT ${COLUMNAS_USUARIO_PUBLICAS} FROM perfiles_usuario WHERE id = $1 AND estado = 'activo'`,
      [req.usuario.id]
    );
    if (!filas[0]) {
      limpiarCookieSesion(res);
      throw noAutorizado('El usuario ya no esta activo');
    }
    res.json(filas[0]);
  })
);

/** Cambio de contrasena propia. */
router.post(
  '/cambiar-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { passwordActual, passwordNueva } = req.body ?? {};
    if (!passwordActual || !passwordNueva) {
      throw badRequest('passwordActual y passwordNueva son obligatorias');
    }
    if (String(passwordNueva).length < 8) {
      throw badRequest('La contrasena nueva debe tener al menos 8 caracteres');
    }

    const filas = await q('SELECT password_hash FROM perfiles_usuario WHERE id = $1', [
      req.usuario.id,
    ]);
    if (!filas[0] || !(await verificarPassword(passwordActual, filas[0].password_hash))) {
      throw noAutorizado('La contrasena actual no es correcta');
    }

    await q('UPDATE perfiles_usuario SET password_hash = $1 WHERE id = $2', [
      await hashPassword(passwordNueva),
      req.usuario.id,
    ]);

    res.json({ success: true });
  })
);

export default router;
