-- =====================================================
-- 019_indice_cola_global.sql
--
-- Hallazgo del benchmark: POST /api/cola/siguiente sin filtro de producto
-- resolvia con Parallel Seq Scan sobre cola_gestion (25 ms con 500.000
-- filas, y creciendo linealmente).
--
-- El indice de 018, idx_cola_gestion_pop, empieza por idproducto. Cuando el
-- agente no acota por producto esa columna queda sin restringir, asi que el
-- planner no puede usarlo para resolver el ORDER BY prioridad, disponible_desde.
--
-- Este segundo indice parcial cubre el caso "cualquier producto". Ambos son
-- parciales sobre las filas pendientes, que son la minoria en cuanto la
-- operacion arranca, asi que el coste en disco y escritura es bajo.
-- =====================================================

CREATE INDEX idx_cola_gestion_pop_global
    ON cola_gestion (prioridad, disponible_desde)
    WHERE estadocola = 'pendiente';

-- El barrido de reservas caducadas se ejecuta en cada pop; sin este indice
-- recorre toda la tabla buscando las que vencieron.
DROP INDEX IF EXISTS idx_cola_gestion_reserva;
CREATE INDEX idx_cola_gestion_reserva
    ON cola_gestion (reservado_hasta)
    WHERE estadocola = 'reservado';

ANALYZE cola_gestion;
