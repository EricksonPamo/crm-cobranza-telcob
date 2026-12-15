-- =====================================================
-- 023_segmentos_tareas.sql
--
-- Modulos de la seccion IMPLEMENTACIONES de la especificacion:
--   - Segmentacion de cartera: etiqueta por identificacion dentro de una base.
--   - Segmento de usuario: un usuario pertenece a un unico segmento a la vez,
--     con historial de cada cambio.
--   - Tareas: lista de identificaciones que un supervisor asigna a usuarios
--     dentro de una ventana de tiempo.
-- =====================================================

-- Catalogo de segmentos. Lo comparten cartera y usuarios para que una
-- etiqueta de cartera pueda trabajarla el equipo del mismo segmento.
CREATE TABLE segmento (
    idsegmento UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(100) NOT NULL,
    descripcion TEXT,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE UNIQUE INDEX uq_segmento_nombre ON segmento (UPPER(nombre)) WHERE estado = 'activo';

-- -----------------------------------------------------
-- Segmentacion de cartera
-- -----------------------------------------------------
CREATE TABLE cartera_segmento (
    idcarterasegmento UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idbase UUID NOT NULL REFERENCES bases(idbase) ON DELETE CASCADE,
    identificacion VARCHAR(50) NOT NULL,
    idsegmento UUID NOT NULL REFERENCES segmento(idsegmento),
    -- Lote de carga, para poder revisar o revertir una carga completa.
    lote UUID NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

-- Una identificacion tiene una sola etiqueta vigente por base.
CREATE UNIQUE INDEX uq_cartera_segmento_vigente
    ON cartera_segmento (idbase, identificacion) WHERE estado = 'activo';
CREATE INDEX idx_cartera_segmento_segmento ON cartera_segmento (idbase, idsegmento) WHERE estado = 'activo';
CREATE INDEX idx_cartera_segmento_lote ON cartera_segmento (lote);

-- -----------------------------------------------------
-- Segmento de usuario (con historial)
-- -----------------------------------------------------
CREATE TABLE usuario_segmento (
    idusuariosegmento UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id) ON DELETE CASCADE,
    idsegmento UUID NOT NULL REFERENCES segmento(idsegmento),
    fechainicio TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    fechafin TIMESTAMP WITH TIME ZONE,
    vigente BOOLEAN NOT NULL DEFAULT true,
    motivo TEXT,
    idusuarioasigna UUID NOT NULL REFERENCES perfiles_usuario(id)
);

-- Un usuario solo puede estar en un segmento a la vez.
CREATE UNIQUE INDEX uq_usuario_segmento_vigente ON usuario_segmento (idusuario) WHERE vigente;
CREATE INDEX idx_usuario_segmento_historial ON usuario_segmento (idusuario, fechainicio DESC);

-- -----------------------------------------------------
-- Tareas
-- -----------------------------------------------------
CREATE TABLE tarea (
    idtarea UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    idbase UUID NOT NULL REFERENCES bases(idbase),
    nombre VARCHAR(200) NOT NULL,
    descripcion TEXT,
    fechainicio TIMESTAMP WITH TIME ZONE NOT NULL,
    fechafin TIMESTAMP WITH TIME ZONE NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),

    CONSTRAINT ck_tarea_ventana CHECK (fechafin > fechainicio)
);

CREATE INDEX idx_tarea_producto ON tarea (idproducto, idbase, fechainicio DESC) WHERE estado = 'activo';

CREATE TABLE tarea_usuario (
    idtarea UUID NOT NULL REFERENCES tarea(idtarea) ON DELETE CASCADE,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (idtarea, idusuario)
);

CREATE INDEX idx_tarea_usuario_usuario ON tarea_usuario (idusuario);

CREATE TABLE tarea_detalle (
    idtarea UUID NOT NULL REFERENCES tarea(idtarea) ON DELETE CASCADE,
    identificacion VARCHAR(50) NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    PRIMARY KEY (idtarea, identificacion)
);
