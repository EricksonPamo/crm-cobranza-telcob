-- =====================================================
-- seeds/004_ficha_secciones.sql
--
-- Secciones de la Ficha de Gestion que se configuran desde la homologacion
-- (Plantilla) de cada tipo de cargue:
--
--   ficha_tipo_dato  = en que bloque de la Ficha aparece el campo
--                      (Datos Personales, Cuentas, Campana)
--   ficha_segmento   = grupo dentro de Datos Personales
--                      (Contacto, Ubicacion, Representante, Laboral)
--
-- Un campo de la plantilla sin tipo de dato asignado no se muestra en la
-- Ficha. Los segmentos se pueden ampliar desde Configuracion.
--
-- Idempotente. Todo se atribuye al usuario admin de seeds/001_catalogos.sql.
-- =====================================================

INSERT INTO ficha_tipo_dato (nombre, idusuario, idusuariomod, estado)
SELECT v.nombre,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       'activo'
FROM (VALUES ('Datos Personales'), ('Cuentas'), ('Campana')) AS v(nombre)
WHERE NOT EXISTS (
    SELECT 1 FROM ficha_tipo_dato t WHERE UPPER(t.nombre) = UPPER(v.nombre)
);

INSERT INTO ficha_segmento (idtipodatoficha, nombre, ordenvisualizacion, idusuario, idusuariomod, estado)
SELECT t.idtipodatoficha, v.nombre, v.orden,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       '45d44f02-01e7-4fc6-8b75-03ffc75a67d5'::uuid,
       'activo'
FROM (VALUES ('Contacto', 1), ('Ubicacion', 2), ('Representante', 3), ('Laboral', 4)) AS v(nombre, orden)
JOIN ficha_tipo_dato t ON UPPER(t.nombre) = 'DATOS PERSONALES'
WHERE NOT EXISTS (
    SELECT 1 FROM ficha_segmento s
    WHERE s.idtipodatoficha = t.idtipodatoficha AND UPPER(s.nombre) = UPPER(v.nombre)
);
