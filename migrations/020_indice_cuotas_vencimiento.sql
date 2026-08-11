-- =====================================================
-- 020_indice_cuotas_vencimiento.sql
--
-- Hallazgo del benchmark: la pantalla Cuotas ordena por
-- (fechacompromiso, idcuota), pero el indice parcial de 017 solo tenia
-- fechacompromiso. Con 25.000 cuotas pendientes en el rango, Postgres leia
-- las 25.000 y las ordenaba antes de aplicar el LIMIT 50: 25 ms que crecen
-- linealmente con el tamano de la cartera.
--
-- Anadiendo idcuota al indice, el orden ya viene dado y el LIMIT corta la
-- lectura en la fila 50.
-- =====================================================

DROP INDEX IF EXISTS idx_acuerdo_cuota_vencimiento;

CREATE INDEX idx_acuerdo_cuota_vencimiento
    ON acuerdo_cuota (fechacompromiso, idcuota)
    WHERE estadocuota IN ('Pendiente', 'Parcial');

ANALYZE acuerdo_cuota;
