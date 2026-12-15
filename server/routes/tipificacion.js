import { Router } from 'express';
import { q, enTransaccion } from '../db.js';
import { asyncHandler, badRequest, noEncontrado } from '../lib/http.js';
import { buildUnnestInsert, enLotes } from '../lib/sql.js';
import { lectura, soloAdmin } from '../middleware/auth.js';

const router = Router();

const SELECT_TIPIFICACION = `
  SELECT t.*,
         cc.nombre as canal_nombre,
         tt.nombre as tipo_nombre,
         tt.codtipotipificacion as tipo_codigo
  FROM tipificacion t
  JOIN canal_comunicacion cc ON t.idcanalcomunicacion = cc.idcanalcomunicacion
  JOIN tipificacion_tipo tt ON t.idtipotipificacion = tt.idtipotipificacion
`;

router.get(
  '/tipificacion',
  lectura,
  asyncHandler(async (req, res) => {
    // ?idproducto acota a las tipificaciones de ese producto mas las globales.
    const { idproducto } = req.query;
    res.json(
      await q(
        `${SELECT_TIPIFICACION}
         WHERE t.estado = 'activo'
           AND ($1::uuid IS NULL OR t.idproducto IS NULL OR t.idproducto = $1)
         ORDER BY tt.nombre, cc.nombre, t.peso, t.accion`,
        [idproducto || null]
      )
    );
  })
);

/**
 * Tipificaciones utilizables en un producto: las propias del producto y las
 * globales (idproducto NULL), siempre que su tipo este habilitado en el
 * producto. mostrarficha indica si el tipo se ofrece en la Ficha de Gestion.
 */
router.get(
  '/tipificacion/producto/:idproducto',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `${SELECT_TIPIFICACION.replace('SELECT t.*,', 'SELECT t.*, pt.mostrarficha AS tipo_mostrarficha,')}
         JOIN producto_tipificacion pt ON pt.idtipificacion = tt.idtipotipificacion
         WHERE pt.idproducto = $1 AND pt.estado = 'activo'
           AND ($2::boolean OR t.estado = 'activo')
           AND (t.idproducto IS NULL OR t.idproducto = $1)
         ORDER BY tt.nombre, cc.nombre, t.peso, t.accion`,
        // ?inactivas=1 lo usa la pantalla de configuracion para poder reactivarlas.
        [req.params.idproducto, req.query.inactivas === '1']
      )
    );
  })
);

router.post(
  '/tipificacion',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.idcanalcomunicacion || !d.idtipotipificacion) {
      throw badRequest('idcanalcomunicacion e idtipotipificacion son obligatorios');
    }
    const idusuario = req.usuario.id;

    const tipificacion = await enTransaccion(async (client) => {
      const creada = await client.query(
        `INSERT INTO tipificacion
           (idcanalcomunicacion, idtipotipificacion, codaccion, accion,
            codresultado, resultado, resultado1, resultado2, resultado3,
            resultado4, resultado5, destacado, mostrarweb, peso,
            disponeregla, tienerazonnopago, idusuario, idusuariomod, estado,
            idproducto, mostrarvinculo)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17,$18,$19,$20)
         RETURNING *`,
        [
          d.idcanalcomunicacion, d.idtipotipificacion, d.codaccion || null, d.accion || null,
          d.codresultado || null, d.resultado || null,
          d.resultado1 || null, d.resultado2 || null, d.resultado3 || null,
          d.resultado4 || null, d.resultado5 || null,
          d.destacado || 'no', d.mostrarweb || 'si', d.peso || 0,
          d.disponeregla || 'no', d.tienerazonnopago || false,
          idusuario, d.estado || 'activo',
          d.idproducto || null,
          d.mostrarvinculo ?? (Array.isArray(d.vinculos) && d.vinculos.length > 0),
        ]
      );
      const fila = creada.rows[0];

      // Antes: un INSERT por razon y otro por vinculo, en bucle.
      if (Array.isArray(d.razonesNoPago) && d.razonesNoPago.length > 0) {
        await client.query(
          `INSERT INTO tipificacion_razonnopago (idtipificacion, idrazonnopago, idusuario, estado)
           SELECT $1, r, $2, 'activo' FROM UNNEST($3::uuid[]) AS r
           ON CONFLICT (idtipificacion, idrazonnopago) DO NOTHING`,
          [fila.idtipificacion, idusuario, d.razonesNoPago]
        );
      }
      if (Array.isArray(d.vinculos) && d.vinculos.length > 0) {
        await client.query(
          `INSERT INTO tipificacion_vinculo (idtipificacion, idvinculo, idusuario, estado)
           SELECT $1, v, $2, 'activo' FROM UNNEST($3::uuid[]) AS v
           ON CONFLICT (idtipificacion, idvinculo) DO NOTHING`,
          [fila.idtipificacion, idusuario, d.vinculos]
        );
      }

      return fila;
    });

    res.json(tipificacion);
  })
);

/**
 * PUT y DELETE no existian: editar, eliminar y habilitar solo escribian en
 * localStorage, asi que la configuracion de un supervisor no la veia nadie mas.
 */
router.put(
  '/tipificacion/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const idusuario = req.usuario.id;

    const actualizada = await enTransaccion(async (client) => {
      const filas = await client.query(
        `UPDATE tipificacion SET
           idcanalcomunicacion = COALESCE($1, idcanalcomunicacion),
           idtipotipificacion = COALESCE($2, idtipotipificacion),
           codaccion = COALESCE($3, codaccion),
           accion = COALESCE($4, accion),
           codresultado = COALESCE($5, codresultado),
           resultado = COALESCE($6, resultado),
           resultado1 = COALESCE($7, resultado1),
           resultado2 = COALESCE($8, resultado2),
           resultado3 = COALESCE($9, resultado3),
           resultado4 = COALESCE($10, resultado4),
           resultado5 = COALESCE($11, resultado5),
           destacado = COALESCE($12, destacado),
           mostrarweb = COALESCE($13, mostrarweb),
           peso = COALESCE($14, peso),
           disponeregla = COALESCE($15, disponeregla),
           tienerazonnopago = COALESCE($16, tienerazonnopago),
           estado = COALESCE($17, estado),
           mostrarvinculo = COALESCE($20, mostrarvinculo),
           fechamodificacion = NOW(),
           idusuariomod = $18
         WHERE idtipificacion = $19 RETURNING *`,
        [
          d.idcanalcomunicacion, d.idtipotipificacion, d.codaccion, d.accion,
          d.codresultado, d.resultado, d.resultado1, d.resultado2, d.resultado3,
          d.resultado4, d.resultado5, d.destacado, d.mostrarweb, d.peso,
          d.disponeregla, d.tienerazonnopago, d.estado, idusuario, req.params.id,
          d.mostrarvinculo ?? null,
        ]
      );
      if (!filas.rows[0]) throw noEncontrado('Tipificacion no encontrada');

      // Si vienen las listas, se reemplazan por completo.
      if (Array.isArray(d.razonesNoPago)) {
        await client.query('DELETE FROM tipificacion_razonnopago WHERE idtipificacion = $1', [
          req.params.id,
        ]);
        if (d.razonesNoPago.length > 0) {
          await client.query(
            `INSERT INTO tipificacion_razonnopago (idtipificacion, idrazonnopago, idusuario, estado)
             SELECT $1, r, $2, 'activo' FROM UNNEST($3::uuid[]) AS r`,
            [req.params.id, idusuario, d.razonesNoPago]
          );
        }
      }
      if (Array.isArray(d.vinculos)) {
        await client.query('DELETE FROM tipificacion_vinculo WHERE idtipificacion = $1', [
          req.params.id,
        ]);
        if (d.vinculos.length > 0) {
          await client.query(
            `INSERT INTO tipificacion_vinculo (idtipificacion, idvinculo, idusuario, estado)
             SELECT $1, v, $2, 'activo' FROM UNNEST($3::uuid[]) AS v`,
            [req.params.id, idusuario, d.vinculos]
          );
        }
      }

      return filas.rows[0];
    });

    res.json(actualizada);
  })
);

router.delete(
  '/tipificacion/:id',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const filas = await q(
      `UPDATE tipificacion
       SET estado = 'inactivo', fechamodificacion = NOW(), idusuariomod = $1
       WHERE idtipificacion = $2 RETURNING idtipificacion`,
      [req.usuario.id, req.params.id]
    );
    if (!filas[0]) throw noEncontrado('Tipificacion no encontrada');
    res.json({ success: true });
  })
);

// =====================================================
// RELACIONES
// =====================================================
router.get(
  '/tipificacion-razonnopago/:idtipificacion',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT tr.*, rnp.nombre as razon_nombre
         FROM tipificacion_razonnopago tr
         JOIN razon_nopago rnp ON tr.idrazonnopago = rnp.idrazonnopago
         WHERE tr.idtipificacion = $1 AND tr.estado = 'activo'`,
        [req.params.idtipificacion]
      )
    );
  })
);

router.post(
  '/tipificacion-razonnopago',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { idtipificacion, idrazonnopago } = req.body ?? {};
    if (!idtipificacion || !idrazonnopago) {
      throw badRequest('idtipificacion e idrazonnopago son obligatorios');
    }
    await q(
      `INSERT INTO tipificacion_razonnopago (idtipificacion, idrazonnopago, idusuario, estado)
       VALUES ($1, $2, $3, 'activo')
       ON CONFLICT (idtipificacion, idrazonnopago) DO NOTHING`,
      [idtipificacion, idrazonnopago, req.usuario.id]
    );
    res.json({ success: true });
  })
);

router.get(
  '/tipificacion-vinculo/:idtipificacion',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT tv.*, v.nombre as vinculo_nombre
         FROM tipificacion_vinculo tv
         JOIN vinculo v ON tv.idvinculo = v.idvinculo
         WHERE tv.idtipificacion = $1 AND tv.estado = 'activo'`,
        [req.params.idtipificacion]
      )
    );
  })
);

router.post(
  '/tipificacion-vinculo',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { idtipificacion, idvinculo } = req.body ?? {};
    if (!idtipificacion || !idvinculo) {
      throw badRequest('idtipificacion e idvinculo son obligatorios');
    }
    await q(
      `INSERT INTO tipificacion_vinculo (idtipificacion, idvinculo, idusuario, estado)
       VALUES ($1, $2, $3, 'activo')
       ON CONFLICT (idtipificacion, idvinculo) DO NOTHING`,
      [idtipificacion, idvinculo, req.usuario.id]
    );
    res.json({ success: true });
  })
);

// =====================================================
// CONFIGURACION DE ACUERDO  (antes solo en localStorage)
// =====================================================
router.get(
  '/tipificacion-config/:idtipificacion',
  lectura,
  asyncHandler(async (req, res) => {
    const filas = await q('SELECT * FROM tipificacion_config WHERE idtipificacion = $1', [
      req.params.idtipificacion,
    ]);
    res.json(filas[0] || null);
  })
);

router.put(
  '/tipificacion-config/:idtipificacion',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    const filas = await q(
      `INSERT INTO tipificacion_config (
         idtipificacion, maxcuotas,
         montomin_activo, montomin_comparador, montomin_campo, montomin_porcentaje,
         montomax_activo, montomax_comparador, montomax_campo, montomax_porcentaje,
         idusuario, permite_adjunto, adjunto_obligatorio)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (idtipificacion) DO UPDATE SET
         permite_adjunto = EXCLUDED.permite_adjunto,
         adjunto_obligatorio = EXCLUDED.adjunto_obligatorio,
         maxcuotas = EXCLUDED.maxcuotas,
         montomin_activo = EXCLUDED.montomin_activo,
         montomin_comparador = EXCLUDED.montomin_comparador,
         montomin_campo = EXCLUDED.montomin_campo,
         montomin_porcentaje = EXCLUDED.montomin_porcentaje,
         montomax_activo = EXCLUDED.montomax_activo,
         montomax_comparador = EXCLUDED.montomax_comparador,
         montomax_campo = EXCLUDED.montomax_campo,
         montomax_porcentaje = EXCLUDED.montomax_porcentaje,
         fechamodificacion = NOW(),
         idusuariomod = EXCLUDED.idusuario
       RETURNING *`,
      [
        req.params.idtipificacion, d.maxcuotas ?? 3,
        d.montomin_activo ?? false, d.montomin_comparador ?? null,
        d.montomin_campo ?? null, d.montomin_porcentaje ?? null,
        d.montomax_activo ?? false, d.montomax_comparador ?? null,
        d.montomax_campo ?? null, d.montomax_porcentaje ?? null,
        req.usuario.id,
        d.permite_adjunto ?? true,
        // Un adjunto obligatorio solo tiene sentido si se permite adjuntar.
        (d.permite_adjunto ?? true) && (d.adjunto_obligatorio ?? false),
      ]
    );
    res.json(filas[0]);
  })
);

// =====================================================
// CICLO DEL ACUERDO  (antes solo en localStorage)
// =====================================================
router.get(
  '/acuerdo-ciclo/:idtipificacion',
  lectura,
  asyncHandler(async (req, res) => {
    res.json(
      await q(
        `SELECT * FROM acuerdo_ciclo
         WHERE idtipificacion = $1
         ORDER BY estadoactual, estadosiguiente, tipousuario`,
        [req.params.idtipificacion]
      )
    );
  })
);

router.post(
  '/acuerdo-ciclo',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const d = req.body ?? {};
    if (!d.idtipificacion || !d.estadoactual || !d.estadosiguiente || !d.tipousuario) {
      throw badRequest('idtipificacion, estadoactual, estadosiguiente y tipousuario son obligatorios');
    }
    const filas = await q(
      `INSERT INTO acuerdo_ciclo
         (idtipificacion, estadoactual, estadosiguiente, tipousuario, idusuario, estado,
          requiere_adjunto, convierte_acuerdo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (idtipificacion, estadoactual, estadosiguiente, tipousuario)
       DO UPDATE SET estado = EXCLUDED.estado, fechamodificacion = NOW(),
                     idusuariomod = EXCLUDED.idusuario,
                     requiere_adjunto = EXCLUDED.requiere_adjunto,
                     convierte_acuerdo = EXCLUDED.convierte_acuerdo
       RETURNING *`,
      [
        d.idtipificacion, d.estadoactual, d.estadosiguiente, d.tipousuario,
        req.usuario.id, d.estado || 'activo',
        d.requiere_adjunto ?? false, d.convierte_acuerdo ?? false,
      ]
    );
    res.json(filas[0]);
  })
);

router.delete(
  '/acuerdo-ciclo/:idciclo',
  soloAdmin,
  asyncHandler(async (req, res) => {
    await q('DELETE FROM acuerdo_ciclo WHERE idciclo = $1', [req.params.idciclo]);
    res.json({ success: true });
  })
);

// =====================================================
// IMPORT CSV
// =====================================================
const TIPIFICACION_COLUMNAS = [
  { nombre: 'idcanalcomunicacion', tipo: 'uuid' },
  { nombre: 'idtipotipificacion', tipo: 'uuid' },
  { nombre: 'codaccion', tipo: 'varchar' },
  { nombre: 'accion', tipo: 'varchar' },
  { nombre: 'codresultado', tipo: 'varchar' },
  { nombre: 'resultado', tipo: 'varchar' },
  { nombre: 'resultado1', tipo: 'varchar' },
  { nombre: 'resultado2', tipo: 'varchar' },
  { nombre: 'resultado3', tipo: 'varchar' },
  { nombre: 'resultado4', tipo: 'varchar' },
  { nombre: 'resultado5', tipo: 'varchar' },
  { nombre: 'destacado', tipo: 'varchar' },
  { nombre: 'mostrarweb', tipo: 'varchar' },
  { nombre: 'peso', tipo: 'integer' },
  { nombre: 'disponeregla', tipo: 'varchar' },
  // Faltaba en el import original aunque el POST individual si la escribia.
  { nombre: 'tienerazonnopago', tipo: 'boolean' },
  { nombre: 'idusuario', tipo: 'uuid' },
  { nombre: 'idusuariomod', tipo: 'uuid' },
  { nombre: 'idproducto', tipo: 'uuid' },
  { nombre: 'estado', tipo: 'varchar' },
];

router.post(
  '/tipificacion/import',
  soloAdmin,
  asyncHandler(async (req, res) => {
    const { idproducto, rows } = req.body ?? {};
    if (!idproducto || !Array.isArray(rows) || rows.length === 0) {
      throw badRequest('idproducto y rows son requeridos');
    }
    const idusuario = req.usuario.id;
    const limpiar = (s) => (s || '').trim();

    const errores = [];
    const avisos = [];

    const canales = await q(
      "SELECT idcanalcomunicacion, nombre FROM canal_comunicacion WHERE estado = 'activo'"
    );
    const mapaCanal = new Map(canales.map((c) => [c.nombre.toUpperCase(), c.idcanalcomunicacion]));

    const tipos = await q(
      "SELECT idtipotipificacion, nombre FROM tipificacion_tipo WHERE estado = 'activo'"
    );
    const mapaTipo = new Map(tipos.map((t) => [t.nombre.toUpperCase(), t.idtipotipificacion]));

    const existentes = await q(
      `SELECT UPPER(cc.nombre) as canal, UPPER(tt.nombre) as tipo, UPPER(t.resultado) as resultado
       FROM tipificacion t
       JOIN canal_comunicacion cc ON t.idcanalcomunicacion = cc.idcanalcomunicacion
       JOIN tipificacion_tipo tt ON t.idtipotipificacion = tt.idtipotipificacion
       WHERE t.estado = 'activo' AND (t.idproducto IS NULL OR t.idproducto = $1)`,
      [idproducto]
    );
    const clavesExistentes = new Set(
      existentes.map((r) => `${r.canal}|${r.tipo}|${r.resultado}`)
    );

    const validas = [];
    const vistasEnArchivo = new Set();

    rows.forEach((r, idx) => {
      const fila = idx + 2; // 1-based + cabecera
      const canal = limpiar(r.CANAL_COMUNICACION);
      const tipo = limpiar(r.TIPO_TIPIFICACION);
      const resultado = limpiar(r.RESULTADO);

      if (!canal) return void errores.push(`Fila ${fila}: CANAL_COMUNICACION es obligatorio`);
      if (!tipo) return void errores.push(`Fila ${fila}: TIPO_TIPIFICACION es obligatorio`);
      if (!resultado) return void errores.push(`Fila ${fila}: RESULTADO es obligatorio`);

      if (!mapaCanal.has(canal.toUpperCase())) {
        return void errores.push(
          `Fila ${fila}: Canal de comunicación "${canal}" no existe en la tabla canal_comunicacion`
        );
      }
      if (!mapaTipo.has(tipo.toUpperCase())) {
        return void errores.push(
          `Fila ${fila}: Tipo de tipificación "${tipo}" no existe en la tabla tipificacion_tipo`
        );
      }

      const clave = `${canal.toUpperCase()}|${tipo.toUpperCase()}|${resultado.toUpperCase()}`;
      if (vistasEnArchivo.has(clave)) {
        avisos.push(
          `Fila ${fila}: registro duplicado en el archivo (Canal: ${canal}, Tipo: ${tipo}, Resultado: ${resultado})`
        );
      }
      vistasEnArchivo.add(clave);

      if (clavesExistentes.has(clave)) {
        avisos.push(
          `Fila ${fila}: ya existe en la base de datos (Canal: ${canal}, Tipo: ${tipo}, Resultado: ${resultado})`
        );
      }

      for (const [campo, valorDefecto] of [
        ['DESTACADO', 'no'], ['MOSTRAR_WEB', 'si'], ['DISPONEREGLA', 'no'],
      ]) {
        const valor = (limpiar(r[campo]) || valorDefecto).toLowerCase();
        if (!['si', 'no'].includes(valor)) {
          avisos.push(`Fila ${fila}: ${campo} debe ser 'si' o 'no' (valor: '${r[campo]}')`);
        }
      }

      validas.push({ ...r, __clave: clave });
    });

    if (errores.length > 0) {
      return res.status(400).json({ error: errores.join('. '), warnings: avisos });
    }

    const porInsertar = [];
    const yaVistas = new Set();
    for (const r of validas) {
      if (clavesExistentes.has(r.__clave) || yaVistas.has(r.__clave)) continue;
      yaVistas.add(r.__clave);
      porInsertar.push(r);
    }

    if (porInsertar.length === 0) {
      return res.json({
        success: true,
        inserted: 0,
        skipped: validas.length,
        warnings: ['Todos los registros ya existen en la base de datos'],
      });
    }

    const datos = porInsertar.map((r) => ({
      idcanalcomunicacion: mapaCanal.get(limpiar(r.CANAL_COMUNICACION).toUpperCase()),
      idtipotipificacion: mapaTipo.get(limpiar(r.TIPO_TIPIFICACION).toUpperCase()),
      codaccion: limpiar(r.CODACCION) || null,
      accion: limpiar(r.ACCION) || null,
      codresultado: limpiar(r.CODRESULTADO) || null,
      resultado: limpiar(r.RESULTADO),
      resultado1: limpiar(r.RESULTADO1) || null,
      resultado2: limpiar(r.RESULTADO2) || null,
      resultado3: limpiar(r.RESULTADO3) || null,
      resultado4: limpiar(r.RESULTADO4) || null,
      resultado5: limpiar(r.RESULTADO5) || null,
      destacado: (limpiar(r.DESTACADO) || 'no').toLowerCase(),
      mostrarweb: (limpiar(r.MOSTRAR_WEB) || 'si').toLowerCase(),
      peso: Number.parseInt(r.PESO, 10) || 0,
      disponeregla: (limpiar(r.DISPONEREGLA) || 'no').toLowerCase(),
      tienerazonnopago: ['si', 'true', '1'].includes(limpiar(r.TIENE_RAZON_NOPAGO).toLowerCase()),
      idusuario,
      idusuariomod: idusuario,
      idproducto,
      estado: 'activo',
    }));

    const insertadas = await enTransaccion(async (client) => {
      let total = 0;
      for (const lote of enLotes(datos, 200)) {
        const { query, params } = buildUnnestInsert(lote, 'tipificacion', TIPIFICACION_COLUMNAS);
        await client.query(query, params);
        total += lote.length;
      }

      const tiposUnicos = [...new Set(datos.map((d) => d.idtipotipificacion))];
      await client.query(
        `INSERT INTO producto_tipificacion (idproducto, idtipificacion, idusuario, idusuariomod, estado)
         SELECT $1, t, $2, $2, 'activo' FROM UNNEST($3::uuid[]) AS t
         ON CONFLICT (idproducto, idtipificacion) DO NOTHING`,
        [idproducto, idusuario, tiposUnicos]
      );

      return total;
    });

    res.json({
      success: true,
      inserted: insertadas,
      skipped: validas.length - insertadas,
      warnings: avisos.length > 0 ? avisos : undefined,
    });
  })
);

export default router;
