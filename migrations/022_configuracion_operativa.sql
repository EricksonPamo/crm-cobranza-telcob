-- =====================================================
-- 022_configuracion_operativa.sql
--
-- Cierra la distancia entre el esquema y la especificacion funcional
-- (docs/especificacion-funcional.md):
--
--   1. Configuracion operativa por producto: tiempo de gestion, fichas
--      abiertas por usuario, cuotas por reprogramacion, metas y permisos.
--   2. Tipificaciones propias de cada producto (hasta ahora eran globales).
--   3. Tipos de tipificacion visibles o no en la Ficha, por producto.
--   4. Reglas de adjunto en tipificacion y en cada transicion del ciclo.
--   5. Estado "Cancelado" del acuerdo y transicion que convierte un
--      pre-acuerdo en acuerdo.
--   6. Trazabilidad: foto de los datos negociados en cada gestion.
--   7. Pagos de cuota con codigo de operacion y comentario.
--   8. Reprogramacion de una cuota en varias (suborden).
--   9. Pagos, reprogramaciones y cambios de estado se registran como
--      gestion sin inflar los indicadores de contacto.
-- =====================================================

-- -----------------------------------------------------
-- 1. CONFIGURACION OPERATIVA POR PRODUCTO
-- -----------------------------------------------------
CREATE TABLE producto_config (
    idproducto UUID PRIMARY KEY REFERENCES productos(idproducto) ON DELETE CASCADE,

    -- Cronometro de la Ficha: cuenta atras desde tiempo_gestion_seg; pasa a
    -- amarillo cuando quedan alerta_seg y a rojo (cuenta hacia arriba) en cero.
    tiempo_gestion_seg INTEGER NOT NULL DEFAULT 180 CHECK (tiempo_gestion_seg > 0),
    alerta_seg INTEGER NOT NULL DEFAULT 60 CHECK (alerta_seg >= 0),

    -- Fichas de gestion abiertas a la vez por un mismo usuario.
    max_fichas_abiertas INTEGER NOT NULL DEFAULT 1 CHECK (max_fichas_abiertas BETWEEN 1 AND 10),

    -- En cuantas cuotas se puede partir una cuota al reprogramarla.
    max_cuotas_reprogramacion INTEGER NOT NULL DEFAULT 2
        CHECK (max_cuotas_reprogramacion BETWEEN 1 AND 12),

    -- Metas diarias por agente (radar "Avance sobre metas" de Indicadores).
    meta_gestiones INTEGER NOT NULL DEFAULT 150 CHECK (meta_gestiones >= 0),
    meta_contactos INTEGER NOT NULL DEFAULT 30 CHECK (meta_contactos >= 0),
    meta_compromisos INTEGER NOT NULL DEFAULT 5 CHECK (meta_compromisos >= 0),
    meta_monto_compromisos NUMERIC(18,2) NOT NULL DEFAULT 3000 CHECK (meta_monto_compromisos >= 0),
    meta_monto_pagos NUMERIC(18,2) NOT NULL DEFAULT 1500 CHECK (meta_monto_pagos >= 0),

    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),

    CONSTRAINT ck_producto_config_alerta CHECK (alerta_seg < tiempo_gestion_seg)
);

COMMENT ON TABLE producto_config IS
    'Parametros operativos del producto. Una fila por producto; si falta se usan los valores por defecto.';

-- Permisos finos por producto: que perfil o que usuario puede hacer que.
-- Una fila con tipousuario aplica al perfil entero; con idusuario, a esa persona.
CREATE TABLE producto_permiso (
    idpermiso UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idproducto UUID NOT NULL REFERENCES productos(idproducto) ON DELETE CASCADE,
    permiso VARCHAR(40) NOT NULL CHECK (permiso IN (
        'editar_preacuerdo',      -- editar fecha y monto de cuotas de un pre-acuerdo
        'cambiar_estado_acuerdo', -- mover pre-acuerdos y acuerdos en su ciclo de vida
        'reactivar_acuerdo'       -- devolver a vigente un acuerdo del historial
    )),
    tipousuario VARCHAR(20) CHECK (tipousuario IN (
        'Administrador', 'Supervisor', 'Cobrador', 'Analista', 'Contador'
    )),
    idusuario UUID REFERENCES perfiles_usuario(id) ON DELETE CASCADE,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuariocrea UUID REFERENCES perfiles_usuario(id),

    CONSTRAINT ck_producto_permiso_sujeto CHECK ((tipousuario IS NULL) <> (idusuario IS NULL))
);

CREATE UNIQUE INDEX uq_producto_permiso_perfil
    ON producto_permiso (idproducto, permiso, tipousuario) WHERE tipousuario IS NOT NULL;
CREATE UNIQUE INDEX uq_producto_permiso_usuario
    ON producto_permiso (idproducto, permiso, idusuario) WHERE idusuario IS NOT NULL;

-- Por defecto supervision y administracion pueden todo; los cobradores
-- solo crean pre-acuerdos (regla del modulo Cobranza).
INSERT INTO producto_permiso (idproducto, permiso, tipousuario)
SELECT p.idproducto, x.permiso, x.perfil
FROM productos p
CROSS JOIN (VALUES
    ('editar_preacuerdo', 'Administrador'), ('editar_preacuerdo', 'Supervisor'),
    ('cambiar_estado_acuerdo', 'Administrador'), ('cambiar_estado_acuerdo', 'Supervisor'),
    ('reactivar_acuerdo', 'Administrador'), ('reactivar_acuerdo', 'Supervisor')
) AS x(permiso, perfil)
ON CONFLICT DO NOTHING;

INSERT INTO producto_config (idproducto) SELECT idproducto FROM productos
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------
-- 2. TIPIFICACIONES PROPIAS DE CADA PRODUCTO
--    Las existentes quedan con idproducto NULL: siguen valiendo para todos
--    los productos que tengan habilitado su tipo.
-- -----------------------------------------------------
ALTER TABLE tipificacion ADD COLUMN idproducto UUID REFERENCES productos(idproducto);

DROP INDEX uq_tipificacion_canal_tipo_resultado;
CREATE UNIQUE INDEX uq_tipificacion_canal_tipo_resultado
    ON tipificacion (COALESCE(idproducto, '00000000-0000-0000-0000-000000000000'::uuid),
                     idcanalcomunicacion, idtipotipificacion, resultado)
    WHERE estado = 'activo' AND resultado IS NOT NULL;

CREATE INDEX idx_tipificacion_producto ON tipificacion (idproducto) WHERE estado = 'activo';

-- Tipificacion de contacto indirecto: si muestra o no la lista de relacionados.
ALTER TABLE tipificacion ADD COLUMN mostrarvinculo BOOLEAN NOT NULL DEFAULT false;

-- -----------------------------------------------------
-- 3. TIPOS DE TIPIFICACION VISIBLES EN LA FICHA, POR PRODUCTO
-- -----------------------------------------------------
ALTER TABLE producto_tipificacion ADD COLUMN mostrarficha BOOLEAN NOT NULL DEFAULT true;

-- -----------------------------------------------------
-- 4. REGLAS DE ADJUNTO
-- -----------------------------------------------------
ALTER TABLE tipificacion_config
    ADD COLUMN permite_adjunto BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN adjunto_obligatorio BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE acuerdo_ciclo
    ADD COLUMN requiere_adjunto BOOLEAN NOT NULL DEFAULT false,
    -- Al llegar a este estado un pre-acuerdo pasa a ser acuerdo.
    ADD COLUMN convierte_acuerdo BOOLEAN NOT NULL DEFAULT false;

-- -----------------------------------------------------
-- 5. ESTADO CANCELADO
--    Vigentes siguen siendo: Creado, Aprobado, Aprobado por Excepcion,
--    Aprobado Interno. Cancelado, como Cumplido, cierra el acuerdo.
-- -----------------------------------------------------
ALTER TABLE acuerdo DROP CONSTRAINT acuerdo_estadoacuerdo_check;
ALTER TABLE acuerdo ADD CONSTRAINT acuerdo_estadoacuerdo_check CHECK (estadoacuerdo IN (
    'Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno',
    'No Aprobado', 'Cumplido', 'Incumplido', 'Eliminado', 'Cancelado'
));

-- Ultimo estado vigente antes de cerrarse: lo necesita la reactivacion.
ALTER TABLE acuerdo ADD COLUMN estado_vigente_previo VARCHAR(30);

-- -----------------------------------------------------
-- 6. TRAZABILIDAD DE LA GESTION
--    Los cargues diarios cambian montos y datos; la gestion guarda la foto
--    de lo que el agente tenia en pantalla al negociar.
-- -----------------------------------------------------
ALTER TABLE gestion
    ADD COLUMN snapshot JSONB,
    ADD COLUMN tipo_registro VARCHAR(20) NOT NULL DEFAULT 'gestion'
        CHECK (tipo_registro IN ('gestion', 'pago', 'reprogramacion', 'cambio_estado', 'acuerdo'));

-- -----------------------------------------------------
-- 7. PAGO DE CUOTA
-- -----------------------------------------------------
ALTER TABLE cuota_pago
    ADD COLUMN codigooperacion VARCHAR(60),
    ADD COLUMN comentario TEXT;

-- -----------------------------------------------------
-- 8. REPROGRAMACION EN VARIAS CUOTAS
--    Una cuota reprogramada en N partes conserva su orden y numera las
--    partes con suborden 1..N. El pago secuencial ordena por (orden, suborden).
-- -----------------------------------------------------
ALTER TABLE acuerdo_cuota ADD COLUMN suborden INTEGER NOT NULL DEFAULT 0 CHECK (suborden >= 0);
ALTER TABLE acuerdo_cuota DROP CONSTRAINT uq_acuerdo_cuota_orden;
ALTER TABLE acuerdo_cuota ADD CONSTRAINT uq_acuerdo_cuota_orden
    UNIQUE (idacuerdo, orden, numeroreprogramacion, suborden);

-- -----------------------------------------------------
-- 9. ROLLUPS: solo las gestiones de contacto cuentan como gestion.
--    Pagos, reprogramaciones y cambios de estado quedan en el historial de
--    la cuenta pero no suman en contadores de contacto ni en el dashboard.
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION trg_gestion_rollups() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.tipo_registro <> 'gestion' THEN
        RETURN NULL;
    END IF;

    UPDATE cuenta_gestion SET
        total_gestiones = total_gestiones + 1,
        fecha_ultima_gestion = CASE
            WHEN fecha_ultima_gestion IS NULL OR NEW.fechagestion >= fecha_ultima_gestion
            THEN NEW.fechagestion ELSE fecha_ultima_gestion END,
        idtipificacion_ultima = CASE
            WHEN fecha_ultima_gestion IS NULL OR NEW.fechagestion >= fecha_ultima_gestion
            THEN NEW.idtipificacion ELSE idtipificacion_ultima END,
        idusuario_ultima_gestion = CASE
            WHEN fecha_ultima_gestion IS NULL OR NEW.fechagestion >= fecha_ultima_gestion
            THEN NEW.idusuario ELSE idusuario_ultima_gestion END,
        fecha_mejor_gestion = CASE
            WHEN peso_mejor IS NULL OR NEW.peso > peso_mejor
            THEN NEW.fechagestion ELSE fecha_mejor_gestion END,
        idtipificacion_mejor = CASE
            WHEN peso_mejor IS NULL OR NEW.peso > peso_mejor
            THEN NEW.idtipificacion ELSE idtipificacion_mejor END,
        peso_mejor = CASE
            WHEN peso_mejor IS NULL OR NEW.peso > peso_mejor
            THEN NEW.peso ELSE peso_mejor END,
        fechamodificacion = NOW()
    WHERE idcuenta = NEW.idcuenta;

    IF NEW.telefono IS NOT NULL THEN
        INSERT INTO gestion_telefono_resumen AS r (
            idcuenta, telefono, origen_contacto,
            cd, ci, noc, inv, total,
            fecha_ultima_gestion, codtipo_ultima,
            fecha_mejor_gestion, codtipo_mejor, peso_mejor
        ) VALUES (
            NEW.idcuenta, NEW.telefono, NEW.origen_contacto,
            CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
            CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
            CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END,
            CASE WHEN NEW.codtipotipificacion = 'INV' THEN 1 ELSE 0 END,
            1,
            NEW.fechagestion, NEW.codtipotipificacion,
            NEW.fechagestion, NEW.codtipotipificacion, NEW.peso
        )
        ON CONFLICT (idcuenta, telefono) DO UPDATE SET
            cd    = r.cd    + CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
            ci    = r.ci    + CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
            noc   = r.noc   + CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END,
            inv   = r.inv   + CASE WHEN NEW.codtipotipificacion = 'INV' THEN 1 ELSE 0 END,
            total = r.total + 1,
            origen_contacto = COALESCE(r.origen_contacto, NEW.origen_contacto),
            fecha_ultima_gestion = CASE
                WHEN r.fecha_ultima_gestion IS NULL OR NEW.fechagestion >= r.fecha_ultima_gestion
                THEN NEW.fechagestion ELSE r.fecha_ultima_gestion END,
            codtipo_ultima = CASE
                WHEN r.fecha_ultima_gestion IS NULL OR NEW.fechagestion >= r.fecha_ultima_gestion
                THEN NEW.codtipotipificacion ELSE r.codtipo_ultima END,
            fecha_mejor_gestion = CASE
                WHEN r.peso_mejor IS NULL OR NEW.peso > r.peso_mejor
                THEN NEW.fechagestion ELSE r.fecha_mejor_gestion END,
            codtipo_mejor = CASE
                WHEN r.peso_mejor IS NULL OR NEW.peso > r.peso_mejor
                THEN NEW.codtipotipificacion ELSE r.codtipo_mejor END,
            peso_mejor = CASE
                WHEN r.peso_mejor IS NULL OR NEW.peso > r.peso_mejor
                THEN NEW.peso ELSE r.peso_mejor END;
    END IF;

    INSERT INTO metrica_agente_dia AS m (
        fecha, idusuario, idproducto,
        gestiones, contactos_directos, contactos_indirectos, no_contactos
    ) VALUES (
        NEW.fechagestion::date, NEW.idusuario, NEW.idproducto,
        1,
        CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
        CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
        CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END
    )
    ON CONFLICT (fecha, idusuario, idproducto) DO UPDATE SET
        gestiones            = m.gestiones + 1,
        contactos_directos   = m.contactos_directos   + CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
        contactos_indirectos = m.contactos_indirectos + CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
        no_contactos         = m.no_contactos         + CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Acuerdo creado: suma compromisos y monto al dia del agente que lo creo.
CREATE OR REPLACE FUNCTION trg_acuerdo_metrica() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO metrica_agente_dia AS m (fecha, idusuario, idproducto, promesas, acuerdos, monto_prometido)
    VALUES (NEW.fechacreacion::date, NEW.idusuario, NEW.idproducto,
            CASE WHEN NEW.tipo = 'pre-acuerdo' THEN 1 ELSE 0 END,
            CASE WHEN NEW.tipo = 'acuerdo' THEN 1 ELSE 0 END,
            NEW.montonegociado)
    ON CONFLICT (fecha, idusuario, idproducto) DO UPDATE SET
        promesas        = m.promesas + EXCLUDED.promesas,
        acuerdos        = m.acuerdos + EXCLUDED.acuerdos,
        monto_prometido = m.monto_prometido + EXCLUDED.monto_prometido;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_acuerdo_metrica_ai
    AFTER INSERT ON acuerdo
    FOR EACH ROW EXECUTE FUNCTION trg_acuerdo_metrica();

-- Pagos confirmados por dia y agente (indicador "Pagos confirmados").
ALTER TABLE metrica_agente_dia
    ADD COLUMN pagos INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN monto_pagado NUMERIC(18,4) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION trg_cuota_pago_metrica() RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO metrica_agente_dia AS m (fecha, idusuario, idproducto, pagos, monto_pagado)
    SELECT NEW.fechacreacion::date, a.idusuario, a.idproducto, 1, NEW.monto
    FROM acuerdo a WHERE a.idacuerdo = NEW.idacuerdo
    ON CONFLICT (fecha, idusuario, idproducto) DO UPDATE SET
        pagos        = m.pagos + 1,
        monto_pagado = m.monto_pagado + EXCLUDED.monto_pagado;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cuota_pago_metrica_ai
    AFTER INSERT ON cuota_pago
    FOR EACH ROW EXECUTE FUNCTION trg_cuota_pago_metrica();

-- Indice para Indicadores por hora y para Resultados por base.
CREATE INDEX idx_gestion_usuario_tipo ON gestion (idusuario, fechagestion DESC, codtipotipificacion)
    WHERE tipo_registro = 'gestion';
