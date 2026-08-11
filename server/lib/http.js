import { config } from '../config.js';

/** Error con codigo HTTP. Lo que llegue al cliente es solo `mensaje`. */
export class HttpError extends Error {
  constructor(status, mensaje, detalle) {
    super(mensaje);
    this.status = status;
    this.detalle = detalle;
  }
}

export const badRequest = (mensaje, detalle) => new HttpError(400, mensaje, detalle);
export const noAutorizado = (mensaje = 'No autenticado') => new HttpError(401, mensaje);
export const prohibido = (mensaje = 'No autorizado') => new HttpError(403, mensaje);
export const noEncontrado = (mensaje = 'No encontrado') => new HttpError(404, mensaje);
export const conflicto = (mensaje, detalle) => new HttpError(409, mensaje, detalle);

/**
 * Envuelve un handler async para que sus rechazos lleguen al manejador de
 * errores. Sustituye a los 68 try/catch identicos del index.js original.
 */
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

/** Traduce codigos de error de Postgres a respuestas HTTP con sentido. */
function traducirErrorPostgres(error) {
  switch (error.code) {
    case '23505': // unique_violation
      return new HttpError(409, 'El registro ya existe');
    case '23503': // foreign_key_violation
      return new HttpError(409, 'La operacion referencia un registro que no existe');
    case '23502': // not_null_violation
      return new HttpError(400, 'Falta un campo obligatorio');
    case '23514': // check_violation
      return new HttpError(400, 'Un valor no cumple las reglas de negocio');
    case '22P02': // invalid_text_representation
      return new HttpError(400, 'Formato de dato invalido');
    case '57014': // query_canceled (statement_timeout)
      return new HttpError(
        503,
        'La consulta excedio el tiempo maximo. Acota los filtros e intenta de nuevo'
      );
    default:
      return null;
  }
}

export function manejadorDeErrores(error, req, res, _next) {
  let traducido = error instanceof HttpError ? error : traducirErrorPostgres(error);

  // Errores de otros middlewares (body-parser, cors) ya traen su codigo.
  if (!traducido) {
    const status = error.status ?? error.statusCode;
    if (status >= 400 && status < 500) {
      traducido = new HttpError(
        status,
        error.type === 'entity.parse.failed'
          ? 'El cuerpo de la peticion no es JSON valido'
          : error.message
      );
    }
  }

  const status = traducido?.status ?? 500;

  // El mensaje crudo de Postgres filtra nombres de tablas, columnas y
  // constraints. Solo se registra en el servidor.
  if (status >= 500) {
    console.error(`[${req.method} ${req.originalUrl}]`, error);
  }

  const cuerpo = {
    error: traducido?.message ?? 'Error interno del servidor',
  };
  if (traducido?.detalle) cuerpo.detalle = traducido.detalle;
  if (config.entorno !== 'production' && status >= 500) cuerpo.causa = error.message;

  res.status(status).json(cuerpo);
}

export function noEncontradoHandler(req, res) {
  res.status(404).json({ error: `Ruta no encontrada: ${req.method} ${req.originalUrl}` });
}
