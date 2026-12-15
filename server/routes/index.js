import { Router } from 'express';
import { q } from '../db.js';
import { asyncHandler } from '../lib/http.js';
import { requireAuth } from '../middleware/auth.js';

import auth from './auth.js';
import usuarios from './usuarios.js';
import configuracion from './configuracion.js';
import productoConfig from './producto-config.js';
import catalogos from './catalogos.js';
import plantilla from './plantilla.js';
import cargues from './cargues.js';
import telefonos from './telefonos.js';
import tipificacion from './tipificacion.js';
import cuentas from './cuentas.js';
import gestiones from './gestiones.js';
import acuerdos from './acuerdos.js';
import operacion from './operacion.js';
import segmentos from './segmentos.js';
import tareas from './tareas.js';
import indicadores from './indicadores.js';
import reportes from './reportes.js';

const router = Router();

// ---- Publico ----
router.get(
  '/test-connection',
  asyncHandler(async (_req, res) => {
    const filas = await q('SELECT NOW() as current_time');
    res.json({ success: true, time: filas[0].current_time });
  })
);

router.use('/', auth);

// ---- A partir de aqui, todo exige sesion ----
// Antes ninguno de los 68 endpoints comprobaba identidad ni rol: el API
// aceptaba cualquier operacion de quien alcanzara el puerto.
router.use(requireAuth);

router.use('/usuarios', usuarios);
router.use('/', configuracion);
router.use('/', productoConfig);
router.use('/', catalogos);
router.use('/', plantilla);
router.use('/', cargues);
router.use('/', telefonos);
router.use('/', tipificacion);
router.use('/', cuentas);
router.use('/', gestiones);
router.use('/', acuerdos);
router.use('/', operacion);
router.use('/', segmentos);
router.use('/', tareas);
router.use('/', indicadores);
router.use('/', reportes);

export default router;
