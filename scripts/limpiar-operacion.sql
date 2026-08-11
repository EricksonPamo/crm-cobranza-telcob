-- =====================================================
-- scripts/limpiar-operacion.sql
--
-- Vacia los datos de operacion y de cargue, conservando la configuracion
-- (empresas, productos, bases, plantillas y catalogos).
--
--   psql -d telcob -f scripts/limpiar-operacion.sql
--
-- Util despues de `npm run flujo`, que deja datos de prueba, o para volver a
-- empezar un ciclo de cargue sin rehacer toda la base.
--
-- NO ejecutar en produccion.
-- =====================================================

\set ON_ERROR_STOP on

BEGIN;

-- Orden inverso de dependencias.
DELETE FROM cuota_pago;
DELETE FROM acuerdo_cuota;
DELETE FROM acuerdo_estado_historial;
DELETE FROM acuerdo_adjunto;

-- Soltar la referencia antes de borrar los acuerdos.
UPDATE cuenta_gestion SET idacuerdo_vigente = NULL;
DELETE FROM acuerdo;

DELETE FROM agenda;
DELETE FROM ficha_bloqueo;
DELETE FROM cola_gestion;
DELETE FROM asignacion;
DELETE FROM gestion_telefono_resumen;
DELETE FROM metrica_agente_dia;
DELETE FROM gestion;
DELETE FROM llamada;
DELETE FROM cuenta_gestion;

-- Capa de cargue crudo.
DELETE FROM personas_telefono;
DELETE FROM telefonos;
DELETE FROM retiro;
DELETE FROM campanas;
DELETE FROM pagos;
DELETE FROM personas;
UPDATE bases SET idcarguegestionar = NULL;
DELETE FROM cargues;

COMMIT;

SELECT 'cargues' AS tabla, COUNT(*) FROM cargues
UNION ALL SELECT 'personas',       COUNT(*) FROM personas
UNION ALL SELECT 'cuenta_gestion', COUNT(*) FROM cuenta_gestion
UNION ALL SELECT 'gestion',        COUNT(*) FROM gestion
UNION ALL SELECT 'acuerdo',        COUNT(*) FROM acuerdo
UNION ALL SELECT '--- se conserva ---', NULL
UNION ALL SELECT 'perfiles_usuario',      COUNT(*) FROM perfiles_usuario
UNION ALL SELECT 'empresas',              COUNT(*) FROM empresas
UNION ALL SELECT 'productos',             COUNT(*) FROM productos
UNION ALL SELECT 'bases',                 COUNT(*) FROM bases
UNION ALL SELECT 'producto_homologacion', COUNT(*) FROM producto_homologacion
UNION ALL SELECT 'tipificacion',          COUNT(*) FROM tipificacion
UNION ALL SELECT 'vinculo',               COUNT(*) FROM vinculo;
