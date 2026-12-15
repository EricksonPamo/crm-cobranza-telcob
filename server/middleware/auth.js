import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { noAutorizado, prohibido } from '../lib/http.js';

// Columnas que se pueden devolver de perfiles_usuario. password_hash NUNCA
// esta aqui: el GET /api/usuarios original hacia SELECT * y exponia el hash
// de todos los usuarios.
export const COLUMNAS_USUARIO_PUBLICAS = `
  id, username, nombre_completo, email, telefono, tipo_usuario, estado,
  ultimo_acceso, fecha_creacion, fecha_actualizacion
`;

export const ROLES = ['Administrador', 'Supervisor', 'Asesor', 'Analista'];

export function firmarToken(usuario) {
  return jwt.sign(
    {
      sub: usuario.id,
      username: usuario.username,
      rol: usuario.tipo_usuario,
      nombre: usuario.nombre_completo,
    },
    config.auth.secret,
    { expiresIn: config.auth.expiraEn }
  );
}

export function ponerCookieSesion(res, token) {
  res.cookie(config.auth.cookie, token, {
    httpOnly: true, // inaccesible desde JS: no se puede robar con XSS
    secure: config.auth.cookieSegura,
    sameSite: 'lax',
    maxAge: 8 * 60 * 60 * 1000,
    path: '/',
  });
}

export function limpiarCookieSesion(res) {
  res.clearCookie(config.auth.cookie, { path: '/' });
}

// Sesiones abiertas antes de renombrar tipos de usuario (migraciones 030 y 031).
const ROL_RENOMBRADO = { Cobrador: 'Asesor', Contador: 'Analista' };

function leerToken(req) {
  const deCookie = req.cookies?.[config.auth.cookie];
  if (deCookie) return deCookie;

  // Bearer para herramientas (curl, tests, integraciones server-to-server).
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);

  return null;
}

/**
 * Exige sesion valida y deja el usuario en req.usuario.
 *
 * A partir de aqui, idusuario/idusuariomod se toman SIEMPRE de req.usuario,
 * nunca del body: antes llegaban desde el cliente y la auditoria era
 * trivialmente falsificable.
 */
export function requireAuth(req, _res, next) {
  const token = leerToken(req);
  if (!token) return next(noAutorizado());

  try {
    const payload = jwt.verify(token, config.auth.secret);
    req.usuario = {
      id: payload.sub,
      username: payload.username,
      rol: ROL_RENOMBRADO[payload.rol] ?? payload.rol,
      nombre: payload.nombre,
    };
    return next();
  } catch (error) {
    return next(
      noAutorizado(error.name === 'TokenExpiredError' ? 'La sesion expiro' : 'Sesion invalida')
    );
  }
}

/** Exige que el rol del usuario este entre los indicados. */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.usuario) return next(noAutorizado());
    if (!roles.includes(req.usuario.rol)) {
      return next(prohibido(`Se requiere uno de estos perfiles: ${roles.join(', ')}`));
    }
    return next();
  };
}

/** Atajos de los agrupamientos de roles que usa el sistema. */
export const soloAdmin = requireRole('Administrador');
export const administracion = requireRole('Administrador', 'Supervisor');
export const operacion = requireRole('Administrador', 'Supervisor', 'Asesor');
export const lectura = requireRole('Administrador', 'Supervisor', 'Asesor', 'Analista');
