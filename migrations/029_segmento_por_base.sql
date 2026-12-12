-- =====================================================
-- 029_segmento_por_base.sql
--
-- Cada segmento pertenece a un producto y a una base. Antes el catalogo era
-- global y un mismo segmento (p. ej. "Alto monto") se usaba en varias bases.
--
-- Datos existentes: cada par (segmento, base) en uso pasa a ser un segmento
-- propio de esa base. El primero conserva el id; los demas son copias con el
-- mismo nombre, descripcion, estado y fechas, y a ellas se mueven:
--   - las etiquetas de cartera (cartera_segmento) de esa base,
--   - su historial (cartera_segmento_historial),
--   - los usuarios cuya cartera esta en esa base (usuario_segmento).
-- La base de un usuario es donde tiene mas cuentas asignadas (vigentes primero).
-- Un segmento sin uso queda sin base: no aparece al filtrar por base.
-- =====================================================

ALTER TABLE segmento
    ADD COLUMN idproducto UUID REFERENCES productos(idproducto),
    ADD COLUMN idbase UUID REFERENCES bases(idbase);

-- Base principal de cada usuario segun su asignacion de cartera.
CREATE TEMP TABLE _base_usuario ON COMMIT DROP AS
SELECT DISTINCT ON (a.idusuario) a.idusuario, cg.idbase
FROM asignacion a
JOIN cuenta_gestion cg ON cg.idcuenta = a.idcuenta
GROUP BY a.idusuario, cg.idbase
ORDER BY a.idusuario, COUNT(*) FILTER (WHERE a.vigente) DESC, COUNT(*) DESC;

-- Pares (segmento, base) en uso.
CREATE TEMP TABLE _uso ON COMMIT DROP AS
SELECT DISTINCT idsegmento, idbase FROM cartera_segmento
UNION
SELECT us.idsegmento, bu.idbase
FROM usuario_segmento us JOIN _base_usuario bu USING (idusuario);

-- El par con mas etiquetas de cartera conserva el id original.
CREATE TEMP TABLE _mapa ON COMMIT DROP AS
SELECT u.idsegmento AS original, u.idbase,
       CASE WHEN ROW_NUMBER() OVER (
                PARTITION BY u.idsegmento
                ORDER BY (SELECT COUNT(*) FROM cartera_segmento cs
                          WHERE cs.idsegmento = u.idsegmento AND cs.idbase = u.idbase) DESC, b.nombre) = 1
            THEN u.idsegmento ELSE gen_random_uuid() END AS nuevo
FROM _uso u JOIN bases b USING (idbase);

-- El nombre deja de ser unico global: pasa a ser unico por base.
DROP INDEX uq_segmento_nombre;

UPDATE segmento s SET idbase = m.idbase, idproducto = b.idproducto
FROM _mapa m JOIN bases b ON b.idbase = m.idbase
WHERE s.idsegmento = m.original AND m.nuevo = m.original;

INSERT INTO segmento (idsegmento, nombre, descripcion, fechacreacion, idusuario,
                      fechamodificacion, idusuariomod, estado, idproducto, idbase)
SELECT m.nuevo, s.nombre, s.descripcion, s.fechacreacion, s.idusuario,
       s.fechamodificacion, s.idusuariomod, s.estado, b.idproducto, m.idbase
FROM _mapa m
JOIN segmento s ON s.idsegmento = m.original
JOIN bases b ON b.idbase = m.idbase
WHERE m.nuevo <> m.original;

-- Mover las referencias a la copia de su base. El trigger de historial no
-- debe ver esto como un cambio de etiqueta.
ALTER TABLE cartera_segmento DISABLE TRIGGER trg_cartera_segmento_historial;

UPDATE cartera_segmento cs SET idsegmento = m.nuevo
FROM _mapa m
WHERE cs.idsegmento = m.original AND cs.idbase = m.idbase AND m.nuevo <> m.original;

ALTER TABLE cartera_segmento ENABLE TRIGGER trg_cartera_segmento_historial;

UPDATE cartera_segmento_historial h SET idsegmento = m.nuevo
FROM _mapa m
WHERE h.idsegmento = m.original AND h.idbase = m.idbase AND m.nuevo <> m.original;

UPDATE usuario_segmento us SET idsegmento = m.nuevo
FROM _base_usuario bu, _mapa m
WHERE us.idusuario = bu.idusuario
  AND m.original = us.idsegmento AND m.idbase = bu.idbase AND m.nuevo <> m.original;

-- Producto coherente con la base.
ALTER TABLE segmento ADD CONSTRAINT ck_segmento_base_producto
    CHECK ((idbase IS NULL) = (idproducto IS NULL));

CREATE UNIQUE INDEX uq_segmento_nombre_base
    ON segmento (idbase, UPPER(nombre)) WHERE estado = 'activo';
CREATE INDEX idx_segmento_producto_base ON segmento (idproducto, idbase);
