-- Al inactivar una base, sus usuarios salen de los segmentos de esa base.
-- La asignacion no se borra: queda cerrada (vigente = false, fechafin) con el
-- motivo de cierre, y asi se conserva como fue la segmentacion de usuarios
-- de la base. Los usuarios se vuelven a asignar a segmentos de una base activa.

ALTER TABLE usuario_segmento ADD COLUMN motivofin VARCHAR(30);
ALTER TABLE usuario_segmento ADD COLUMN idusuariofin UUID REFERENCES perfiles_usuario(id);

-- Asignaciones ya cerradas: cambio de segmento si despues tuvo otra, si no retiro.
UPDATE usuario_segmento us
SET motivofin = CASE WHEN EXISTS (
        SELECT 1 FROM usuario_segmento s2
        WHERE s2.idusuario = us.idusuario AND s2.fechainicio >= us.fechafin
          AND s2.idusuariosegmento <> us.idusuariosegmento
    ) THEN 'cambio' ELSE 'retirado' END
WHERE NOT us.vigente;

ALTER TABLE usuario_segmento ADD CONSTRAINT ck_usuario_segmento_motivofin
    CHECK (motivofin IN ('cambio', 'retirado', 'base_inactiva'));
ALTER TABLE usuario_segmento ADD CONSTRAINT ck_usuario_segmento_cierre
    CHECK (vigente = (motivofin IS NULL));

CREATE OR REPLACE FUNCTION fn_retirar_usuarios_base_inactiva()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE usuario_segmento us
    SET vigente = false, fechafin = NOW(), motivofin = 'base_inactiva', idusuariofin = NEW.idusuariomod
    FROM segmento s
    WHERE s.idsegmento = us.idsegmento AND s.idbase = NEW.idbase AND us.vigente;
    RETURN NULL;
END;
$$;

CREATE TRIGGER trg_retirar_usuarios_base_inactiva
AFTER UPDATE OF estado ON bases
FOR EACH ROW
WHEN (OLD.estado = 'activo' AND NEW.estado <> 'activo')
EXECUTE FUNCTION fn_retirar_usuarios_base_inactiva();

-- Bases que ya estan inactivas.
UPDATE usuario_segmento us
SET vigente = false, fechafin = NOW(), motivofin = 'base_inactiva'
FROM segmento s JOIN bases b ON b.idbase = s.idbase
WHERE s.idsegmento = us.idsegmento AND b.estado <> 'activo' AND us.vigente;

-- Como fue la segmentacion de usuarios de una base (activa o inactiva).
CREATE OR REPLACE FUNCTION fn_segmentacion_usuarios_base(p_idbase UUID)
RETURNS TABLE (
    usuario TEXT, tipo_usuario TEXT, segmento TEXT, rolsegmento TEXT,
    desde TIMESTAMP, hasta TIMESTAMP, vigente BOOLEAN, motivo TEXT, motivofin TEXT,
    asignadopor TEXT, cerradopor TEXT
) LANGUAGE sql STABLE AS $$
    SELECT pu.nombre_completo::text, pu.tipo_usuario::text, s.nombre::text, us.rolsegmento::text,
           us.fechainicio AT TIME ZONE 'America/Lima', us.fechafin AT TIME ZONE 'America/Lima',
           us.vigente, us.motivo, us.motivofin::text,
           pa.nombre_completo::text, pf.nombre_completo::text
    FROM usuario_segmento us
    JOIN segmento s ON s.idsegmento = us.idsegmento
    JOIN perfiles_usuario pu ON pu.id = us.idusuario
    JOIN perfiles_usuario pa ON pa.id = us.idusuarioasigna
    LEFT JOIN perfiles_usuario pf ON pf.id = us.idusuariofin
    WHERE s.idbase = p_idbase
    ORDER BY pu.nombre_completo, us.fechainicio;
$$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_reportes') THEN
        GRANT EXECUTE ON FUNCTION fn_segmentacion_usuarios_base(UUID) TO crm_reportes;
    END IF;
END $$;
