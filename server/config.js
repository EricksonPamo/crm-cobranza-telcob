import dotenv from 'dotenv';

dotenv.config();

const bool = (valor, porDefecto) =>
  valor === undefined ? porDefecto : ['1', 'true', 'si', 'yes'].includes(String(valor).toLowerCase());

const num = (valor, porDefecto) => {
  const n = Number.parseInt(valor, 10);
  return Number.isFinite(n) ? n : porDefecto;
};

export const config = {
  // API_PORT tiene prioridad sobre PORT: algunos entornos inyectan PORT con el
  // puerto del dev server del cliente, y entonces el API intentaria escuchar
  // en el mismo puerto que Vite.
  puerto: num(process.env.API_PORT ?? process.env.PORT, 3001),
  entorno: process.env.NODE_ENV || 'development',

  databaseUrl:
    process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/telcob',

  // 200 agentes concurrentes no son 200 conexiones: cada request ocupa una
  // conexion durante milisegundos. Lo que si agota el pool son los cargues
  // masivos, por eso tienen su propio limite de concurrencia.
  pool: {
    max: num(process.env.DB_POOL_MAX, 25),
    idleTimeoutMillis: num(process.env.DB_POOL_IDLE_MS, 30_000),
    connectionTimeoutMillis: num(process.env.DB_POOL_CONNECT_MS, 5_000),
    statementTimeoutMillis: num(process.env.DB_STATEMENT_TIMEOUT_MS, 15_000),
  },

  auth: {
    // Sin JWT_SECRET el servidor no arranca en produccion. En desarrollo cae
    // a un valor fijo para no bloquear el arranque local.
    secret: process.env.JWT_SECRET,
    expiraEn: process.env.JWT_EXPIRES_IN || '8h',
    cookie: 'telcob_sesion',
    cookieSegura: bool(process.env.COOKIE_SECURE, process.env.NODE_ENV === 'production'),

    // Freno de fuerza bruta del login. Se cuenta por usuario, no por IP:
    // los 200 agentes de un call center salen por una sola IP publica.
    loginVentanaMs: num(process.env.LOGIN_WINDOW_MS, 15 * 60 * 1000),
    loginIntentosPorUsuario: num(process.env.LOGIN_MAX_PER_USER, 10),
    loginIntentosPorOrigen: num(process.env.LOGIN_MAX_PER_IP, 2000),
  },

  // Origenes permitidos por CORS. En desarrollo, el dev server de Vite.
  origenesPermitidos: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:4173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),

  // Tope de filas por pagina en los listados. Ningun endpoint devuelve la
  // tabla completa.
  paginacion: {
    limiteDefecto: num(process.env.PAGE_SIZE_DEFAULT, 50),
    limiteMaximo: num(process.env.PAGE_SIZE_MAX, 500),
  },

  // Topes de peticiones por minuto. El de sesion es por agente; el de origen
  // solo frena el abuso desde una IP sin sesion.
  limites: {
    porSesion: num(process.env.RATE_LIMIT_PER_SESSION, 600),
    porOrigen: num(process.env.RATE_LIMIT_PER_IP, 5000),
  },

  cargue: {
    filasPorLote: num(process.env.CARGUE_BATCH_ROWS, 500),
    concurrencia: num(process.env.CARGUE_CONCURRENCY, 4),
  },

  // Reportes personalizados. Corren con un rol de solo lectura (crm_reportes)
  // por un pool propio y pequeno: un reporte pesado no debe quitarle
  // conexiones a la operacion. Ver docs/reportes.md.
  reportes: {
    databaseUrl: process.env.REPORTES_DATABASE_URL || null,
    maxConexiones: num(process.env.REPORTES_POOL_MAX, 3),
    esperaConexionMs: num(process.env.REPORTES_CONNECT_MS, 10_000),
    tiempoMaximoMs: num(process.env.REPORTES_TIMEOUT_MS, 120_000),
    filasVistaPrevia: 100,
  },
};

if (!config.auth.secret) {
  if (config.entorno === 'production') {
    throw new Error(
      'JWT_SECRET es obligatorio en produccion. Genera uno con: openssl rand -hex 32'
    );
  }
  config.auth.secret = 'desarrollo-inseguro-cambiar-en-produccion';
  console.warn(
    '[config] JWT_SECRET no definido. Usando un secreto de desarrollo. NO usar en produccion.'
  );
}
