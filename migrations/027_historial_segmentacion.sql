-- =====================================================
-- 027_historial_segmentacion.sql
--
-- Historial de la segmentacion de cartera. Una base puede resegmentarse
-- varias veces en un periodo; cartera_segmento solo deja vigente la ultima
-- etiqueta de cada identificacion (es lo que muestra la pantalla). Esta tabla
-- guarda cada etiqueta con su periodo de vigencia para responder en que
-- segmento estuvo una identificacion un dia dado.
--
-- Se llena sola por triggers sobre cartera_segmento; la pantalla no la usa.
-- El API indica el motivo y el usuario de cada cierre con
--   set_config('telcob.motivo_segmento', 'reemplazo'|'revertido'|'quitado', true)
--   set_config('telcob.idusuario', '<uuid>', true)
-- dentro de la transaccion. Sin ellos el cierre queda como 'desactivado'.
-- =====================================================

CREATE TABLE cartera_segmento_historial (
    idhistorial UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idbase UUID NOT NULL REFERENCES bases(idbase) ON DELETE CASCADE,
    identificacion VARCHAR(50) NOT NULL,
    idsegmento UUID NOT NULL REFERENCES segmento(idsegmento),
    -- Fila de cartera_segmento que origino el periodo y su lote de carga.
    -- Sin FK: el historial sobrevive aunque esa fila se borre.
    idcarterasegmento UUID NOT NULL,
    lote UUID NOT NULL,
    vigentedesde TIMESTAMP WITH TIME ZONE NOT NULL,
    -- NULL mientras la etiqueta siga vigente.
    vigentehasta TIMESTAMP WITH TIME ZONE,
    motivofin VARCHAR(20) CHECK (motivofin IN ('reemplazo', 'revertido', 'quitado', 'desactivado')),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    idusuariofin UUID REFERENCES perfiles_usuario(id),
    CHECK ((vigentehasta IS NULL) = (motivofin IS NULL)),
    CHECK (vigentehasta IS NULL OR vigentehasta >= vigentedesde)
);

CREATE INDEX idx_cs_historial_identificacion
    ON cartera_segmento_historial (idbase, identificacion, vigentedesde DESC);
CREATE INDEX idx_cs_historial_segmento
    ON cartera_segmento_historial (idbase, idsegmento, vigentedesde);
-- Un periodo abierto por fila de cartera_segmento.
CREATE UNIQUE INDEX uq_cs_historial_abierto
    ON cartera_segmento_historial (idcarterasegmento) WHERE vigentehasta IS NULL;

-- -----------------------------------------------------
-- Triggers: abren y cierran periodos
-- -----------------------------------------------------
CREATE OR REPLACE FUNCTION fn_cartera_segmento_historial()
RETURNS TRIGGER AS $$
DECLARE
    v_motivo VARCHAR(20) := COALESCE(NULLIF(current_setting('telcob.motivo_segmento', true), ''), 'desactivado');
    v_usuario UUID := NULLIF(current_setting('telcob.idusuario', true), '')::uuid;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.estado = 'activo' THEN
            INSERT INTO cartera_segmento_historial
                (idbase, identificacion, idsegmento, idcarterasegmento, lote, vigentedesde, idusuario)
            VALUES (NEW.idbase, NEW.identificacion, NEW.idsegmento, NEW.idcarterasegmento, NEW.lote,
                    NEW.fechacreacion, NEW.idusuario);
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE
    IF OLD.estado = 'activo' AND NEW.estado = 'inactivo' THEN
        UPDATE cartera_segmento_historial
           SET vigentehasta = GREATEST(NOW(), vigentedesde), motivofin = v_motivo, idusuariofin = v_usuario
         WHERE idcarterasegmento = NEW.idcarterasegmento AND vigentehasta IS NULL;
    ELSIF OLD.estado = 'inactivo' AND NEW.estado = 'activo' THEN
        -- Reactivacion (correccion manual): abre un periodo nuevo desde ahora.
        INSERT INTO cartera_segmento_historial
            (idbase, identificacion, idsegmento, idcarterasegmento, lote, vigentedesde, idusuario)
        VALUES (NEW.idbase, NEW.identificacion, NEW.idsegmento, NEW.idcarterasegmento, NEW.lote,
                NOW(), COALESCE(v_usuario, NEW.idusuario));
    ELSIF OLD.estado = 'activo' AND NEW.idsegmento IS DISTINCT FROM OLD.idsegmento THEN
        -- Cambio de etiqueta sobre la misma fila: cierra y abre.
        UPDATE cartera_segmento_historial
           SET vigentehasta = GREATEST(NOW(), vigentedesde), motivofin = 'reemplazo', idusuariofin = v_usuario
         WHERE idcarterasegmento = NEW.idcarterasegmento AND vigentehasta IS NULL;
        INSERT INTO cartera_segmento_historial
            (idbase, identificacion, idsegmento, idcarterasegmento, lote, vigentedesde, idusuario)
        VALUES (NEW.idbase, NEW.identificacion, NEW.idsegmento, NEW.idcarterasegmento, NEW.lote,
                NOW(), COALESCE(v_usuario, NEW.idusuario));
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cartera_segmento_historial
    AFTER INSERT OR UPDATE OF estado, idsegmento ON cartera_segmento
    FOR EACH ROW EXECUTE FUNCTION fn_cartera_segmento_historial();

-- -----------------------------------------------------
-- Reconstruccion desde cartera_segmento
-- -----------------------------------------------------
-- Para datos que ya existian (o cargados sin trigger). Cada fila es un
-- periodo desde su fechacreacion; las inactivas se cierran con la siguiente
-- etiqueta de la misma identificacion (reemplazo) o, si no la hay, en el
-- momento de la reconstruccion (desactivado: la fecha real no se conoce).
CREATE OR REPLACE FUNCTION sp_reconstruir_historial_segmento()
RETURNS INTEGER AS $$
DECLARE
    v_total INTEGER;
BEGIN
    DELETE FROM cartera_segmento_historial;
    INSERT INTO cartera_segmento_historial
        (idbase, identificacion, idsegmento, idcarterasegmento, lote, vigentedesde,
         vigentehasta, motivofin, idusuario)
    SELECT cs.idbase, cs.identificacion, cs.idsegmento, cs.idcarterasegmento, cs.lote, cs.fechacreacion,
           CASE WHEN cs.estado = 'activo' THEN NULL ELSE GREATEST(COALESCE(sig.fechacreacion, NOW()), cs.fechacreacion) END,
           CASE WHEN cs.estado = 'activo' THEN NULL WHEN sig.fechacreacion IS NOT NULL THEN 'reemplazo' ELSE 'desactivado' END,
           cs.idusuario
    FROM cartera_segmento cs
    LEFT JOIN LATERAL (
        SELECT s.fechacreacion FROM cartera_segmento s
        WHERE s.idbase = cs.idbase AND s.identificacion = cs.identificacion
          AND s.fechacreacion > cs.fechacreacion
        ORDER BY s.fechacreacion LIMIT 1
    ) sig ON true;
    GET DIAGNOSTICS v_total = ROW_COUNT;
    RETURN v_total;
END;
$$ LANGUAGE plpgsql;

SELECT sp_reconstruir_historial_segmento();

-- -----------------------------------------------------
-- Consulta: segmento de una identificacion en un momento
-- -----------------------------------------------------
-- SELECT * FROM fn_segmento_en_fecha('<idbase>', '001792361', '2026-10-15 18:00-05');
-- SELECT * FROM fn_segmento_en_dia('<idbase>', '001792361', '2026-10-15');
-- fn_segmento_en_dia toma el final de ese dia en hora de Lima (la etiqueta con
-- la que termino el dia).
CREATE OR REPLACE FUNCTION fn_segmento_en_fecha(
    p_idbase UUID, p_identificacion VARCHAR, p_momento TIMESTAMP WITH TIME ZONE)
RETURNS TABLE (idsegmento UUID, segmento VARCHAR, vigentedesde TIMESTAMP WITH TIME ZONE,
               vigentehasta TIMESTAMP WITH TIME ZONE, lote UUID) AS $$
    SELECT h.idsegmento, s.nombre, h.vigentedesde, h.vigentehasta, h.lote
    FROM cartera_segmento_historial h
    JOIN segmento s ON s.idsegmento = h.idsegmento
    WHERE h.idbase = p_idbase AND h.identificacion = p_identificacion
      AND h.vigentedesde <= p_momento
      AND (h.vigentehasta IS NULL OR h.vigentehasta > p_momento)
    ORDER BY h.vigentedesde DESC
    LIMIT 1;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION fn_segmento_en_dia(
    p_idbase UUID, p_identificacion VARCHAR, p_dia DATE)
RETURNS TABLE (idsegmento UUID, segmento VARCHAR, vigentedesde TIMESTAMP WITH TIME ZONE,
               vigentehasta TIMESTAMP WITH TIME ZONE, lote UUID) AS $$
    SELECT * FROM fn_segmento_en_fecha(p_idbase, p_identificacion,
                                       (p_dia + 1)::timestamp AT TIME ZONE 'America/Lima' - INTERVAL '1 microsecond');
$$ LANGUAGE sql STABLE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_reportes') THEN
        GRANT SELECT ON cartera_segmento_historial TO crm_reportes;
        GRANT EXECUTE ON FUNCTION fn_segmento_en_fecha(UUID, VARCHAR, TIMESTAMP WITH TIME ZONE) TO crm_reportes;
        GRANT EXECUTE ON FUNCTION fn_segmento_en_dia(UUID, VARCHAR, DATE) TO crm_reportes;
    END IF;
END $$;
