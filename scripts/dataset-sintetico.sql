-- =====================================================
-- scripts/dataset-sintetico.sql
--
-- Genera un volumen realista para medir el rendimiento de las consultas de
-- pantalla. NO ejecutar contra una base con datos reales.
--
--   createdb telcob_perf
--   DATABASE_URL=postgresql://.../telcob_perf npm run migrate
--   DATABASE_URL=postgresql://.../telcob_perf npm run seed
--   psql -d telcob_perf -v cuentas=500000 -v gestiones=5000000 \
--        -f scripts/dataset-sintetico.sql
--
-- Los triggers de rollup se desactivan durante la generacion y los rollups se
-- recalculan en bloque al final: con millones de filas, disparar el trigger
-- por cada una tardaria horas. Una recarga masiva real haria lo mismo.
-- =====================================================

\set ON_ERROR_STOP on
\timing on

-- -----------------------------------------------------
-- 1. Contexto: agentes, tipificaciones y un cargue
-- -----------------------------------------------------
-- El hash es el de 'telcob2026', el mismo de seeds/003_passwords_dev.sql, para
-- que scripts/carga-200-agentes.mjs pueda autenticarlos.
INSERT INTO perfiles_usuario (username, password_hash, nombre_completo, email, tipo_usuario)
SELECT 'agente' || i,
       '$2b$10$ATSbfh8fI1jifILDhMM50O5KktdJF5qnhk9yp2pHqEtRIkz3cekGG',
       'Agente Numero ' || i, 'agente' || i || '@telcob.com', 'Cobrador'
FROM generate_series(1, 200) AS i
ON CONFLICT DO NOTHING;

-- 60 tipificaciones repartidas entre los canales y los tipos reales.
INSERT INTO tipificacion (
    idcanalcomunicacion, idtipotipificacion, codaccion, accion,
    codresultado, resultado, peso, idusuario, idusuariomod
)
SELECT cc.idcanalcomunicacion,
       tt.idtipotipificacion,
       'A' || i,
       'Accion ' || i,
       'R' || i,
       'Resultado sintetico ' || i || ' - ' || tt.nombre,
       (i * 7) % 100,
       u.id, u.id
FROM generate_series(1, 60) AS i
CROSS JOIN LATERAL (
    SELECT idcanalcomunicacion FROM canal_comunicacion
    ORDER BY nombre OFFSET (i % 5) LIMIT 1
) cc
CROSS JOIN LATERAL (
    SELECT idtipotipificacion, nombre FROM tipificacion_tipo
    ORDER BY nombre OFFSET (i % 7) LIMIT 1
) tt
CROSS JOIN LATERAL (SELECT id FROM perfiles_usuario WHERE username = 'admin') u
ON CONFLICT DO NOTHING;

INSERT INTO cargues (idtipocargue, idbase, nombre, nombrearchivo, cantidadregistros, idusuario, idusuariomod)
SELECT ct.idtipocargue, b.idbase, 'sintetico', 'sintetico.csv', 0, u.id, u.id
FROM cargue_tipo ct, bases b, perfiles_usuario u
WHERE LOWER(ct.nombre) = 'persona' AND u.username = 'admin'
ORDER BY b.fechacreacion
LIMIT 1;

-- -----------------------------------------------------
-- 2. Cuentas
--
-- Dos cuentas por deudor, como en la cartera real (un deudor suele tener
-- varias obligaciones).
-- -----------------------------------------------------
INSERT INTO cuenta_gestion (
    idproducto, idbase, identificacion, cuenta, idcargue,
    tipodocumento, nombrecompleto, producto_nombre, moneda,
    deudatotal, diasmora, fechacastigo
)
SELECT
    b.idproducto,
    b.idbase,
    lpad((10000000 + (i / 2))::text, 8, '0'),
    'CTA-' || lpad(i::text, 9, '0'),
    (SELECT MAX(idcargue) FROM cargues),
    'DNI',
    (ARRAY['JUAN','MARIA','CARLOS','ANA','LUIS','ROSA','PEDRO','ELENA','JORGE','SOFIA'])[1 + i % 10]
      || ' ' ||
    (ARRAY['PEREZ','GARCIA','LOPEZ','TORRES','RAMIREZ','FLORES','DIAZ','VARGAS','ROJAS','CASTRO'])[1 + (i / 10) % 10]
      || ' ' ||
    (ARRAY['SANCHEZ','MENDOZA','QUISPE','CHAVEZ','SILVA','ROMERO','GUTIERREZ','MORALES','ORTIZ','REYES'])[1 + (i / 100) % 10],
    p.nombre,
    'PEN',
    round((random() * 50000 + 500)::numeric, 2),
    (random() * 900)::int,
    CURRENT_DATE - ((random() * 1200)::int)
FROM generate_series(1, :cuentas) AS i
CROSS JOIN LATERAL (
    SELECT idbase, idproducto FROM bases ORDER BY fechacreacion LIMIT 1
) b
JOIN productos p ON p.idproducto = b.idproducto
ON CONFLICT DO NOTHING;

ANALYZE cuenta_gestion;

-- -----------------------------------------------------
-- 3. Gestiones
--
-- Los catalogos se materializan en tablas temporales numeradas para que el
-- reparto aleatorio sea una busqueda por indice y no un ORDER BY random()
-- por fila, que seria inviable a este volumen.
-- -----------------------------------------------------
CREATE TEMP TABLE tmp_cuentas AS
SELECT row_number() OVER (ORDER BY idcuenta) AS rn,
       idcuenta, idproducto, identificacion, cuenta
FROM cuenta_gestion;
CREATE UNIQUE INDEX ON tmp_cuentas (rn);

CREATE TEMP TABLE tmp_tipificaciones AS
SELECT row_number() OVER (ORDER BY t.idtipificacion) AS rn,
       t.idtipificacion, t.idtipotipificacion, t.idcanalcomunicacion, t.peso,
       tt.codtipotipificacion
FROM tipificacion t
JOIN tipificacion_tipo tt ON tt.idtipotipificacion = t.idtipotipificacion
WHERE t.estado = 'activo';
CREATE UNIQUE INDEX ON tmp_tipificaciones (rn);

CREATE TEMP TABLE tmp_agentes AS
SELECT row_number() OVER (ORDER BY id) AS rn, id
FROM perfiles_usuario WHERE tipo_usuario = 'Cobrador';
CREATE UNIQUE INDEX ON tmp_agentes (rn);

ALTER TABLE gestion DISABLE TRIGGER USER;

INSERT INTO gestion (
    fechagestion, idcuenta, idproducto, identificacion, cuenta,
    idtipificacion, idtipotipificacion, codtipotipificacion,
    idcanalcomunicacion, peso, telefono, origen_contacto,
    observacion, destacado, idusuario
)
SELECT
    NOW() - ((random() * 330)::int || ' days')::interval
          - ((random() * 86400)::int || ' seconds')::interval,
    c.idcuenta, c.idproducto, c.identificacion, c.cuenta,
    t.idtipificacion, t.idtipotipificacion, t.codtipotipificacion,
    t.idcanalcomunicacion, t.peso,
    -- 3 telefonos por cuenta, para que el resumen por telefono tenga sentido.
    '9' || lpad(((c.rn * 3 + (g % 3)) % 100000000)::text, 8, '0'),
    (ARRAY['Asignacion','Search','SBI'])[1 + (g % 3)],
    'Gestion sintetica ' || g,
    random() < 0.05,
    a.id
FROM generate_series(1, :gestiones) AS g
JOIN tmp_cuentas c        ON c.rn = 1 + (random() * (:cuentas - 1))::int
JOIN tmp_tipificaciones t ON t.rn = 1 + (g % (SELECT COUNT(*) FROM tmp_tipificaciones))
JOIN tmp_agentes a        ON a.rn = 1 + (g % (SELECT COUNT(*) FROM tmp_agentes));

ALTER TABLE gestion ENABLE TRIGGER USER;

-- -----------------------------------------------------
-- 4. Acuerdos sobre el 5% de las cuentas
-- -----------------------------------------------------
INSERT INTO acuerdo (
    idcuenta, tipo, idproducto, identificacion, cuenta, nombrecompleto,
    moneda, deudatotal, idtipificacion, montonegociado, cantidadcuotas,
    fechacompromiso, estadoacuerdo, idusuario
)
SELECT cg.idcuenta,
       CASE WHEN (cg.diasmora / 20) % 10 < 3 THEN 'pre-acuerdo' ELSE 'acuerdo' END,
       cg.idproducto, cg.identificacion, cg.cuenta, cg.nombrecompleto,
       cg.moneda, cg.deudatotal,
       (SELECT idtipificacion FROM tmp_tipificaciones ORDER BY rn LIMIT 1),
       round((cg.deudatotal * 0.6)::numeric, 2),
       3,
       CURRENT_DATE + 30,
       (ARRAY['Creado','Aprobado','Cumplido','Incumplido'])[1 + (random() * 3.99)::int],
       (SELECT id FROM tmp_agentes ORDER BY rn LIMIT 1)
FROM cuenta_gestion cg
WHERE cg.deudatotal IS NOT NULL AND random() < 0.05;

INSERT INTO acuerdo_cuota (idacuerdo, nrocuota, orden, montocuota, fechacompromiso)
SELECT a.idacuerdo, n::text, n,
       round((a.montonegociado / 3)::numeric, 2),
       CURRENT_DATE + (n * 30)
FROM acuerdo a, generate_series(1, 3) AS n;

-- -----------------------------------------------------
-- 5. Recalculo de rollups en bloque
-- -----------------------------------------------------
WITH agregado AS (
    SELECT idcuenta,
           COUNT(*)::int AS total,
           MAX(fechagestion) AS ultima,
           MAX(peso) AS mejor_peso
    FROM gestion GROUP BY idcuenta
)
UPDATE cuenta_gestion cg SET
    total_gestiones = a.total,
    fecha_ultima_gestion = a.ultima,
    peso_mejor = a.mejor_peso
FROM agregado a WHERE a.idcuenta = cg.idcuenta;

INSERT INTO gestion_telefono_resumen (
    idcuenta, telefono, cd, ci, noc, inv, total,
    fecha_ultima_gestion, fecha_mejor_gestion, peso_mejor
)
SELECT idcuenta, telefono,
       COUNT(*) FILTER (WHERE codtipotipificacion = 'CD')::int,
       COUNT(*) FILTER (WHERE codtipotipificacion = 'CI')::int,
       COUNT(*) FILTER (WHERE codtipotipificacion = 'NOC')::int,
       0,
       COUNT(*)::int,
       MAX(fechagestion), MAX(fechagestion), MAX(peso)
FROM gestion
GROUP BY idcuenta, telefono
ON CONFLICT DO NOTHING;

INSERT INTO metrica_agente_dia (
    fecha, idusuario, idproducto, gestiones,
    contactos_directos, contactos_indirectos, no_contactos
)
SELECT fechagestion::date, idusuario, idproducto, COUNT(*)::int,
       COUNT(*) FILTER (WHERE codtipotipificacion = 'CD')::int,
       COUNT(*) FILTER (WHERE codtipotipificacion = 'CI')::int,
       COUNT(*) FILTER (WHERE codtipotipificacion = 'NOC')::int
FROM gestion
GROUP BY 1, 2, 3
ON CONFLICT DO NOTHING;

ANALYZE cuenta_gestion;
ANALYZE gestion;
ANALYZE gestion_telefono_resumen;
ANALYZE metrica_agente_dia;
ANALYZE acuerdo;
ANALYZE acuerdo_cuota;

SELECT 'cuentas'          AS tabla, COUNT(*) FROM cuenta_gestion
UNION ALL SELECT 'gestiones',        COUNT(*) FROM gestion
UNION ALL SELECT 'acuerdos',         COUNT(*) FROM acuerdo
UNION ALL SELECT 'cuotas',           COUNT(*) FROM acuerdo_cuota
UNION ALL SELECT 'resumen_telefono', COUNT(*) FROM gestion_telefono_resumen
UNION ALL SELECT 'metrica_dia',      COUNT(*) FROM metrica_agente_dia;
