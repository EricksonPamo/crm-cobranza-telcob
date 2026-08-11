/**
 * Hash y verificacion de contrasenas.
 *
 * Se usa @node-rs/bcrypt y no bcryptjs porque bcryptjs es JavaScript puro y
 * hace el trabajo en el hilo principal. Medido con 200 agentes entrando a la
 * vez (el arranque de turno de un call center), bcryptjs bloqueaba el event
 * loop 11 segundos: el login subia a p50 6,5 s y arrastraba con el a todas
 * las demas peticiones, que quedaban encoladas detras.
 *
 * @node-rs/bcrypt hace el calculo en el thread pool de libuv, asi que el
 * event loop sigue atendiendo peticiones mientras tanto. El formato del hash
 * es el mismo ($2b$), asi que los hashes ya guardados siguen siendo validos.
 */
import { hash as hashNativo, verify as verifyNativo } from '@node-rs/bcrypt';

const COSTE = 10;

// Hash de una contrasena imposible, para gastar el mismo tiempo cuando el
// usuario no existe. Si no, el tiempo de respuesta revela que usuarios
// estan dados de alta.
const HASH_SENUELO = '$2b$10$ATSbfh8fI1jifILDhMM50O5KktdJF5qnhk9yp2pHqEtRIkz3cekGG';

export async function hashPassword(password) {
  return hashNativo(String(password), COSTE);
}

/** Devuelve true solo si el hash existe y coincide. Nunca lanza. */
export async function verificarPassword(password, hash) {
  try {
    return await verifyNativo(String(password), hash || HASH_SENUELO);
  } catch {
    // Un hash corrupto o con formato desconocido no es una coincidencia.
    return false;
  }
}

export { HASH_SENUELO };
