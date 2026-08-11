import { createHash } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import { config } from './config.js';
import pool from './db.js';
import rutas from './routes/index.js';
import { manejadorDeErrores, noEncontradoHandler } from './lib/http.js';

const app = express();

app.set('trust proxy', 1);

app.use(helmet());

// cors() sin opciones aceptaba cualquier origen. Ahora la lista es explicita
// y credentials:true es imprescindible para la cookie de sesion.
app.use(
  cors({
    origin(origen, callback) {
      // Peticiones sin Origin (curl, health checks, server-to-server).
      if (!origen) return callback(null, true);
      if (config.origenesPermitidos.includes(origen)) return callback(null, true);
      return callback(new Error(`Origen no permitido: ${origen}`));
    },
    credentials: true,
  })
);

app.use(cookieParser());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

/**
 * Tope general de peticiones.
 *
 * Se cuenta por SESION, no por IP. Los 200 agentes de un call center salen
 * por una sola IP publica: medido, un limite por IP de 600/min lo agotaban
 * entre todos en menos de tres segundos de trabajo normal.
 *
 * Para las peticiones sin sesion se cae a la IP, con un tope holgado que
 * solo frena el abuso. El login tiene ademas su propio limite por usuario.
 */
app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    limit: (req) => (req.cookies?.[config.auth.cookie] ? config.limites.porSesion : config.limites.porOrigen),
    keyGenerator: (req) => {
      const sesion = req.cookies?.[config.auth.cookie];
      if (sesion) return `s:${createHash('sha256').update(sesion).digest('hex').slice(0, 32)}`;
      return ipKeyGenerator(req.ip);
    },
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Demasiadas peticiones. Intenta de nuevo en un momento.' },
  })
);

app.get('/health', (_req, res) => res.json({ ok: true }));

app.use('/api', rutas);

app.use(noEncontradoHandler);
app.use(manejadorDeErrores);

const servidor = app.listen(config.puerto, () => {
  console.log(`API escuchando en el puerto ${config.puerto} (${config.entorno})`);
  console.log(`Pool de PostgreSQL: max ${config.pool.max} conexiones`);
});

// Cierre ordenado: deja de aceptar conexiones nuevas y vacia el pool.
for (const senal of ['SIGTERM', 'SIGINT']) {
  process.on(senal, () => {
    console.log(`\n${senal} recibido, cerrando...`);
    servidor.close(async () => {
      await pool.end();
      process.exit(0);
    });
  });
}

export default app;
