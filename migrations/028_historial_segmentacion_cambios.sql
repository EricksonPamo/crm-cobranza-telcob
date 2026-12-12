-- =====================================================
-- 028_historial_segmentacion_cambios.sql
--
-- El historial de segmentacion (027) guarda fecha y hora exactas de cada
-- etiqueta. Una identificacion puede cambiar varias veces el mismo dia (por
-- ejemplo, una carga equivocada que se corrige al rato), asi que ademas de la
-- etiqueta con la que termino el dia hace falta ver cada cambio con su hora.
--
--   SELECT * FROM fn_historial_segmento('<idbase>', '001792361');
--   SELECT * FROM fn_historial_segmento('<idbase>', '001792361', '2026-12-12', '2026-12-12');
--
-- Devuelve los periodos que se cruzan con el rango de dias (hora de Lima), del
-- mas antiguo al mas reciente, con la duracion de cada uno.
-- =====================================================

CREATE OR REPLACE FUNCTION fn_historial_segmento(
    p_idbase UUID,
    p_identificacion VARCHAR,
    p_desde DATE DEFAULT NULL,
    p_hasta DATE DEFAULT NULL)
RETURNS TABLE (
    segmento VARCHAR,
    vigentedesde TIMESTAMP,
    vigentehasta TIMESTAMP,
    duracion INTERVAL,
    motivofin VARCHAR,
    cargadopor VARCHAR,
    cerradopor VARCHAR,
    lote UUID) AS $$
    SELECT s.nombre,
           (h.vigentedesde AT TIME ZONE 'America/Lima'),
           (h.vigentehasta AT TIME ZONE 'America/Lima'),
           COALESCE(h.vigentehasta, NOW()) - h.vigentedesde,
           h.motivofin,
           uc.nombre_completo,
           uf.nombre_completo,
           h.lote
    FROM cartera_segmento_historial h
    JOIN segmento s ON s.idsegmento = h.idsegmento
    JOIN perfiles_usuario uc ON uc.id = h.idusuario
    LEFT JOIN perfiles_usuario uf ON uf.id = h.idusuariofin
    WHERE h.idbase = p_idbase AND h.identificacion = p_identificacion
      AND (p_hasta IS NULL OR h.vigentedesde < ((p_hasta + 1)::timestamp AT TIME ZONE 'America/Lima'))
      AND (p_desde IS NULL OR h.vigentehasta IS NULL
           OR h.vigentehasta > (p_desde::timestamp AT TIME ZONE 'America/Lima'))
    ORDER BY h.vigentedesde, h.vigentehasta NULLS LAST;
$$ LANGUAGE sql STABLE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_reportes') THEN
        GRANT EXECUTE ON FUNCTION fn_historial_segmento(UUID, VARCHAR, DATE, DATE) TO crm_reportes;
    END IF;
END $$;
