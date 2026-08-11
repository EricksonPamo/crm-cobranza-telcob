import { Router } from 'express';
import { q } from '../db.js';
import { asyncHandler } from '../lib/http.js';
import { lectura } from '../middleware/auth.js';

// Catalogos de solo lectura. Todos comparten la misma forma: activos,
// ordenados por nombre. Se declaran en una tabla en vez de repetir el mismo
// handler diez veces.
const router = Router();

const CATALOGOS = [
  ['/cargue-tipos', 'cargue_tipo'],
  ['/origenes', 'origen'],
  ['/retiro-tipos', 'retiro_tipo'],
  ['/tablas', 'tabla'],
  ['/dato-tipos', 'dato_tipo'],
  ['/ficha-tipo-dato', 'ficha_tipo_dato'],
  ['/vinculos', 'vinculo'],
  ['/razon-nopago', 'razon_nopago'],
  ['/canal-comunicacion', 'canal_comunicacion'],
  ['/tipificacion-tipo', 'tipificacion_tipo'],
];

for (const [ruta, tabla] of CATALOGOS) {
  router.get(
    ruta,
    lectura,
    asyncHandler(async (_req, res) => {
      res.json(await q(`SELECT * FROM ${tabla} WHERE estado = 'activo' ORDER BY nombre`));
    })
  );
}

// ficha_segmento se ordena por ordenvisualizacion y admite filtro opcional.
router.get(
  '/ficha-segmento',
  lectura,
  asyncHandler(async (req, res) => {
    const { idtipodatoficha } = req.query;
    if (idtipodatoficha) {
      return res.json(
        await q(
          `SELECT * FROM ficha_segmento
           WHERE idtipodatoficha = $1 AND estado = 'activo'
           ORDER BY ordenvisualizacion`,
          [idtipodatoficha]
        )
      );
    }
    res.json(
      await q(
        `SELECT * FROM ficha_segmento WHERE estado = 'activo'
         ORDER BY idtipodatoficha, ordenvisualizacion`
      )
    );
  })
);

export default router;
