import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { buildUnnestInsert } from '../lib/sql.js';
import { lectura, soloAdmin } from '../middleware/auth.js';

// tabla_columna y producto_homologacion: la definicion de plantillas de carga.
const router = Router();

router.get(
  '/tabla-columna/:idtipocargue',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT tc.idhomologacion, tc.idtipocargue, tc.idtabla,
                tc.nombrecolumna as "nombreColumna",
                tc.idtipodato as "idtipoDato",
                tc.esobligatorio, tc.esfiltro,
                ct.nombre as "tipoCargueNombre",
                t.nombre as "tablaNombre",
                dt.nombre as "tipoDatoNombre"
         FROM tabla_columna tc
         JOIN cargue_tipo ct ON tc.idtipocargue = ct.idtipocargue
         JOIN tabla t ON tc.idtabla = t.idtabla
         JOIN dato_tipo dt ON tc.idtipodato = dt.idtipodato
         WHERE tc.idtipocargue = $1
         ORDER BY t.nombre, tc.nombrecolumna`,
        [req.params.idtipocargue]
      )
    );
  })
);

const SELECT_HOMOLOGACION = `
  SELECT ph.idproducto, ph.idhomologacion, ph.idtipocargue, ph.idtabla,
         ph.nombrecolumna as "nombreColumna",
         ph.tipodato as "tipoDato",
         ph.obligatorio, ph.filtro,
         ph.nombrecampoorigen as "nombreCampoOrigen",
         ph.nombrealiasorigen as "nombreAliasOrigen",
         ph.idtipodatoficha as "idtipodatoficha",
         ph.idsegmentoficha as "idsegmentoficha",
         ph.esvisible, ph.ordenvisualizacion,
         ph.fecha_creacion, ph.idusuariocrea,
         ph.fechamodificacion, ph.idusuariomod, ph.estado,
         p.nombre as "productoNombre",
         ct.nombre as "tipoCargueNombre",
         t.nombre as "tablaNombre",
         dt.nombre as "tipoDatoNombre",
         ftd.nombre as "tipoDatoFichaNombre",
         fs.nombre as "segmentoFichaNombre"
  FROM producto_homologacion ph
  JOIN productos p ON ph.idproducto = p.idproducto
  JOIN cargue_tipo ct ON ph.idtipocargue = ct.idtipocargue
  JOIN tabla t ON ph.idtabla = t.idtabla
  JOIN dato_tipo dt ON ph.tipodato = dt.idtipodato
  LEFT JOIN ficha_tipo_dato ftd ON ph.idtipodatoficha = ftd.idtipodatoficha
  LEFT JOIN ficha_segmento fs ON ph.idsegmentoficha = fs.idsegmentoficha
`;

/**
 * Listado general. Antes no tenia WHERE ni LIMIT y devolvia la homologacion
 * completa del sistema uniendo seis tablas; ahora exige acotar por producto
 * o por tipo de cargue, o pagina.
 */
router.get(
  '/producto-homologacion',
  lectura,
  asyncHandler(async (req, res) => {
    const condiciones = [];
    const params = [];

    if (req.query.idproducto) {
      params.push(req.query.idproducto);
      condiciones.push(`ph.idproducto = $${params.length}`);
    }
    if (req.query.idtipocargue) {
      params.push(req.query.idtipocargue);
      condiciones.push(`ph.idtipocargue = $${params.length}`);
    }
    if (req.query.estado) {
      params.push(req.query.estado);
      condiciones.push(`ph.estado = $${params.length}`);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const limite = Math.min(Number.parseInt(req.query.limit, 10) || 5000, 20000);
    params.push(limite);

    const filas = await q(
      `${SELECT_HOMOLOGACION} ${where}
       ORDER BY p.nombre, ct.nombre, t.nombre, ph.nombrecolumna
       LIMIT $${params.length}`,
      params
    );

    // Aviso explicito si se llego al tope: la respuesta sigue siendo un
    // arreglo (el cliente actual lo espera asi), pero el truncamiento no
    // pasa desapercibido en los logs.
    if (filas.length === limite) {
      console.warn(
        `[producto-homologacion] respuesta truncada en ${limite} filas; acota con ?idproducto o ?idtipocargue`
      );
    }

    res.json(filas);
  })
);

router.get(
  '/producto-homologacion/:idproducto/:idtipocargue',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `${SELECT_HOMOLOGACION}
         WHERE ph.idproducto = $1 AND ph.idtipocargue = $2 AND ph.estado = 'activo'
         ORDER BY t.nombre, ph.nombrecolumna`,
        [req.params.idproducto, req.params.idtipocargue]
      )
    );
  })
);

const COLUMNAS_HOMOLOGACION = [
  { nombre: 'idproducto', tipo: 'uuid' },
  { nombre: 'idhomologacion', tipo: 'uuid' },
  { nombre: 'idtipocargue', tipo: 'uuid' },
  { nombre: 'idtabla', tipo: 'uuid' },
  { nombre: 'nombrecolumna', tipo: 'varchar' },
  { nombre: 'tipodato', tipo: 'uuid' },
  { nombre: 'obligatorio', tipo: 'boolean' },
  { nombre: 'filtro', tipo: 'boolean' },
  { nombre: 'nombrecampoorigen', tipo: 'varchar' },
  { nombre: 'nombrealiasorigen', tipo: 'varchar' },
  { nombre: 'idtipodatoficha', tipo: 'uuid' },
  { nombre: 'idsegmentoficha', tipo: 'uuid' },
  { nombre: 'esvisible', tipo: 'boolean' },
  { nombre: 'ordenvisualizacion', tipo: 'integer' },
  { nombre: 'idusuariocrea', tipo: 'uuid' },
  { nombre: 'idusuariomod', tipo: 'uuid' },
  { nombre: 'estado', tipo: 'varchar' },
];

/**
 * Antes emitia un INSERT por registro, sin transaccion, pese a llamarse
 * "batch". Ahora es un unico INSERT ... UNNEST dentro de una transaccion.
 */
router.post(
  '/producto-homologacion/batch',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const registros = Array.isArray(req.body) ? req.body : [];
    if (registros.length === 0) return res.json([]);

    const filas = registros.map((r) => ({
      idproducto: r.idproducto,
      idhomologacion: r.idhomologacion,
      idtipocargue: r.idtipocargue,
      idtabla: r.idtabla,
      nombrecolumna: r.nombreColumna,
      tipodato: r.tipoDato,
      obligatorio: r.obligatorio ?? false,
      filtro: r.filtro ?? false,
      nombrecampoorigen: r.nombreCampoOrigen ?? null,
      nombrealiasorigen: r.nombreAliasOrigen ?? null,
      idtipodatoficha: r.idtipodatoficha ?? null,
      idsegmentoficha: r.idsegmentoficha ?? null,
      esvisible: r.esvisible ?? true,
      ordenvisualizacion: r.ordenvisualizacion ?? 0,
      idusuariocrea: req.usuario.id,
      idusuariomod: req.usuario.id,
      estado: r.estado || 'activo',
    }));

    const { query, params } = buildUnnestInsert(filas, 'producto_homologacion', COLUMNAS_HOMOLOGACION, {
      returning: '*',
    });

    const resultado = await enTransaccion((client) => client.query(query, params));
    res.json(resultado.rows);
  })
);

router.put(
  '/producto-homologacion/:idproducto/:idhomologacion',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const filas = await q(
      `UPDATE producto_homologacion SET
         obligatorio = COALESCE($1, obligatorio),
         filtro = COALESCE($2, filtro),
         nombrecampoorigen = COALESCE($3, nombrecampoorigen),
         nombrealiasorigen = COALESCE($4, nombrealiasorigen),
         idtipodatoficha = COALESCE($5, idtipodatoficha),
         idsegmentoficha = COALESCE($6, idsegmentoficha),
         esvisible = COALESCE($7, esvisible),
         ordenvisualizacion = COALESCE($8, ordenvisualizacion),
         estado = COALESCE($9, estado),
         fechamodificacion = NOW(),
         idusuariomod = $10
       WHERE idproducto = $11 AND idhomologacion = $12 RETURNING *`,
      [
        d.obligatorio, d.filtro, d.nombreCampoOrigen, d.nombreAliasOrigen,
        d.idtipodatoficha, d.idsegmentoficha, d.esvisible, d.ordenvisualizacion,
        d.estado, req.usuario.id, req.params.idproducto, req.params.idhomologacion,
      ]
    );
    if (!filas[0]) throw noEncontrado('Homologacion no encontrada');
    res.json(filas[0]);
  })
);

router.delete(
  '/producto-homologacion/:idproducto/:idhomologacion',
  soloAdmin,
  asyncHandler(async (req, res) => {
    await q(
      `UPDATE producto_homologacion
       SET estado = 'inactivo', fechamodificacion = NOW(), idusuariomod = $1
       WHERE idproducto = $2 AND idhomologacion = $3`,
      [req.usuario.id, req.params.idproducto, req.params.idhomologacion]
    );
    res.json({ success: true });
  })
);

export default router;
