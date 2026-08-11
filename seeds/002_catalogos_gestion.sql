-- =====================================================
-- seeds/002_catalogos_gestion.sql
--
-- Catalogos de gestion: canales de comunicacion, tipos de tipificacion,
-- razones de no pago y vinculos.
--
-- Los cuatro estaban hardcodeados en el cliente pese a tener tabla y
-- endpoint propios:
--   - CANALES_COMUNICACION y TIPOS_TIPIFICACION en Tipificacion.tsx:102-118
--   - razonesNoPago, vinculosFamilia y vinculosTercero en FichaGestion.tsx:254-292
--
-- Los vinculos son la union de sql/seed_vinculo.sql (ahora archivado) y de
-- las dos listas de la ficha, normalizados a una sola nomenclatura.
--
-- Idempotente. Todo se atribuye al usuario admin de seeds/001_catalogos.sql.
-- =====================================================

-- -----------------------------------------------------
-- canal_comunicacion
-- -----------------------------------------------------
INSERT INTO canal_comunicacion (nombre, idusuario, idusuariomod, estado)
SELECT v.nombre,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       'activo'
FROM (VALUES
    ('LLAMADA ENTRADA'),
    ('LLAMADA DE SALIDA'),
    ('VISITA'),
    ('SMS'),
    ('EMAIL')
) AS v(nombre)
WHERE NOT EXISTS (
    SELECT 1 FROM canal_comunicacion c WHERE UPPER(c.nombre) = UPPER(v.nombre)
);

-- -----------------------------------------------------
-- tipificacion_tipo
--
-- codtipotipificacion es el codigo corto con el que el resto del sistema
-- distingue el comportamiento (CD = contacto directo, CI = indirecto,
-- NOC = no contacto, y los tres tipos que generan acuerdo).
-- -----------------------------------------------------
INSERT INTO tipificacion_tipo (codtipotipificacion, nombre, idusuario, idusuariomod, estado)
SELECT v.cod,
       v.nombre,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       'activo'
FROM (VALUES
    ('NOC', 'No Contacto'),
    ('CD',  'Contacto con Titular'),
    ('CI',  'Contacto con tercero'),
    ('PP',  'Promesa de Pago'),
    ('CV',  'Convenio de Pago'),
    ('PA',  'Preacuerdo de Pago'),
    ('PAG', 'Pago')
) AS v(cod, nombre)
WHERE NOT EXISTS (
    SELECT 1 FROM tipificacion_tipo t WHERE UPPER(t.nombre) = UPPER(v.nombre)
);

-- -----------------------------------------------------
-- razon_nopago
-- -----------------------------------------------------
INSERT INTO razon_nopago (nombre, idusuario, estado)
SELECT v.nombre, '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid, 'activo'
FROM (VALUES
    ('Problemas económicos'),
    ('Desempleo'),
    ('Enfermedad familiar'),
    ('Gastos imprevistos'),
    ('Olvido de fecha de pago')
) AS v(nombre)
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------
-- vinculo
-- -----------------------------------------------------
INSERT INTO vinculo (nombre, idusuario, estado)
SELECT v.nombre, '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid, 'activo'
FROM (VALUES
    ('Padre'),
    ('Madre'),
    ('Esposo/a'),
    ('Hijo/a'),
    ('Hermano/a'),
    ('Abuelo/a'),
    ('Tío/a'),
    ('Primo/a'),
    ('Sobrino/a'),
    ('Compañero de trabajo'),
    ('Vecino'),
    ('Amigo'),
    ('Conocido'),
    ('Empleador'),
    ('Representante legal'),
    ('Otro')
) AS v(nombre)
ON CONFLICT DO NOTHING;
