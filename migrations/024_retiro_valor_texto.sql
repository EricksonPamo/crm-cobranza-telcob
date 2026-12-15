-- Un retiro saca de gestion una cuenta, un telefono o un correo del deudor
-- (ver docs/especificacion-funcional.md, Ficha de Gestion > Retiros). Con
-- valor NUMERIC no se podia retirar una cuenta alfanumerica ni un correo, y
-- un telefono con cero inicial perdia el cero.
ALTER TABLE retiro ALTER COLUMN valor TYPE VARCHAR(200) USING valor::text;

-- La Ficha busca retiros por el valor (identificacion, cuenta o telefono).
CREATE INDEX IF NOT EXISTS idx_retiro_valor ON retiro (valor) WHERE estado = 'activo';
