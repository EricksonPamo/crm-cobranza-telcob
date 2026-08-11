-- =====================================================
-- 016_fix_esquema.sql
--
-- Repara las inconsistencias entre lo que el servidor consulta y lo que
-- el esquema define:
--
--   1. razon_nopago y tipificacion_razonnopago se usan en server/index.js
--      (GET /api/razon-nopago, POST/GET /api/tipificacion-razonnopago y la
--      rama de razones de POST /api/tipificacion) pero no existian en
--      ninguna migracion.
--   2. tipificacion.tienerazonnopago se inserta en POST /api/tipificacion
--      pero no estaba en 015_tipificacion.sql.
--   3. vinculo y tipificacion_vinculo solo existian en sql/create_vinculo_tables.sql,
--      declaradas con SERIAL/INTEGER mientras el servidor les pasa UUID.
--      Se crean aqui con los tipos correctos.
--   4. Falta una restriccion de unicidad en tipificacion: la deduplicacion
--      del import se hace hoy en memoria (server/index.js:1309), asi que dos
--      imports concurrentes insertarian duplicados.
-- =====================================================

-- -----------------------------------------------------
-- 1. razon_nopago
-- -----------------------------------------------------
CREATE TABLE razon_nopago (
    idrazonnopago UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE UNIQUE INDEX uq_razon_nopago_nombre ON razon_nopago (LOWER(nombre));
CREATE INDEX idx_razon_nopago_estado ON razon_nopago (estado);

-- -----------------------------------------------------
-- 2. tipificacion.tienerazonnopago
--    El PUT/POST del servidor ya lo escribe; hasta ahora fallaba.
-- -----------------------------------------------------
ALTER TABLE tipificacion
    ADD COLUMN tienerazonnopago BOOLEAN NOT NULL DEFAULT false;

-- -----------------------------------------------------
-- 3. tipificacion_razonnopago
--    PK compuesta: el servidor usa ON CONFLICT (idtipificacion, idrazonnopago).
-- -----------------------------------------------------
CREATE TABLE tipificacion_razonnopago (
    idtipificacion UUID NOT NULL REFERENCES tipificacion(idtipificacion) ON DELETE CASCADE,
    idrazonnopago UUID NOT NULL REFERENCES razon_nopago(idrazonnopago),
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
    PRIMARY KEY (idtipificacion, idrazonnopago)
);

CREATE INDEX idx_tipificacion_razonnopago_razon ON tipificacion_razonnopago (idrazonnopago);

-- -----------------------------------------------------
-- 4. vinculo  (UUID, no SERIAL)
-- -----------------------------------------------------
CREATE TABLE vinculo (
    idvinculo UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(100) NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE UNIQUE INDEX uq_vinculo_nombre ON vinculo (LOWER(nombre));
CREATE INDEX idx_vinculo_estado ON vinculo (estado);

-- -----------------------------------------------------
-- 5. tipificacion_vinculo  (UUID, no INTEGER)
--    PK compuesta: el servidor usa ON CONFLICT (idtipificacion, idvinculo).
-- -----------------------------------------------------
CREATE TABLE tipificacion_vinculo (
    idtipificacion UUID NOT NULL REFERENCES tipificacion(idtipificacion) ON DELETE CASCADE,
    idvinculo UUID NOT NULL REFERENCES vinculo(idvinculo),
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
    PRIMARY KEY (idtipificacion, idvinculo)
);

CREATE INDEX idx_tipificacion_vinculo_vinculo ON tipificacion_vinculo (idvinculo);

-- -----------------------------------------------------
-- 6. Unicidad de tipificacion
--
--    Misma clave que usa la deduplicacion en memoria del import
--    (CANAL | TIPO | RESULTADO). Parcial sobre las activas: una tipificacion
--    dada de baja no debe bloquear la creacion de otra equivalente.
--
--    Si esta migracion falla aqui en una base existente, es que ya hay
--    duplicados: limpialos antes de reintentar.
-- -----------------------------------------------------
CREATE UNIQUE INDEX uq_tipificacion_canal_tipo_resultado
    ON tipificacion (idcanalcomunicacion, idtipotipificacion, resultado)
    WHERE estado = 'activo' AND resultado IS NOT NULL;

-- -----------------------------------------------------
-- 7. personas: indice de apoyo para /api/personas/by-cargue
--
--    NOTA: el plan preveia aqui un UNIQUE (idcargue, identificacion). No se
--    aplica: desde la unificacion de 003, personas guarda una fila por
--    obligacion, no por persona, asi que un deudor con tres cuentas son tres
--    filas con la misma identificacion en el mismo cargue. Ese UNIQUE
--    romperia todos los cargues reales. Queda como indice no unico.
-- -----------------------------------------------------
CREATE INDEX idx_personas_cargue_identificacion ON personas (idcargue, identificacion);
