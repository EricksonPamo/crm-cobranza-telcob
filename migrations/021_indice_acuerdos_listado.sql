-- =====================================================
-- 021_indice_acuerdos_listado.sql
--
-- Hallazgo del benchmark: el listado de Acuerdos y Pre-Acuerdos filtra por
-- (idproducto, tipo) y ordena por (fechacreacion DESC, idacuerdo DESC), que
-- es tambien la clave de la paginacion keyset.
--
-- El indice de 017, idx_acuerdo_producto, era
-- (idproducto, tipo, estadoacuerdo, fechacreacion DESC): estadoacuerdo queda
-- en medio, asi que cuando no se filtra por estado el indice no puede dar el
-- orden y Postgres lee todos los acuerdos del producto para ordenarlos antes
-- de aplicar el LIMIT.
--
-- Con fechacreacion e idacuerdo justo detras de los dos campos que si se
-- filtran siempre, la lectura se corta en la fila 50.
-- =====================================================

DROP INDEX IF EXISTS idx_acuerdo_producto;

CREATE INDEX idx_acuerdo_producto
    ON acuerdo (idproducto, tipo, fechacreacion DESC, idacuerdo DESC)
    WHERE estado = 'activo';

-- El filtro por estado de negocio sigue siendo util por si solo.
CREATE INDEX idx_acuerdo_estado_negocio
    ON acuerdo (idproducto, estadoacuerdo, fechacreacion DESC)
    WHERE estado = 'activo';

ANALYZE acuerdo;
