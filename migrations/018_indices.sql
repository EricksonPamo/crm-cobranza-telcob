-- =====================================================
-- 018_indices.sql
--
-- Optimizacion de indices sobre las tablas que ya existian. No cambia
-- ninguna estructura: solo anade los compuestos que las consultas reales
-- necesitan y retira los que solo cuestan escritura.
--
-- Diagnostico de partida: mas de 90 indices, todos de una sola columna,
-- ninguno compuesto. En particular personas, con ~107 columnas y 10 indices,
-- actualiza 10 arboles B por cada fila de un cargue.
-- =====================================================

-- -----------------------------------------------------
-- 1. Compuestos que faltaban, uno por consulta real
-- -----------------------------------------------------

-- PUT /api/cargues/inactivate y GET /api/cargues-activos-persona/:idbase
-- filtran por los tres campos a la vez.
CREATE INDEX idx_cargues_base_tipo_estado ON cargues (idbase, idtipocargue, estado);

-- El SELECT de teléfonos de /api/telefonos/preview y /api/telefonos/upload
-- recorre un origen entero filtrando por estado.
CREATE INDEX idx_telefonos_origen_estado ON telefonos (idorigen, estado);
CREATE INDEX idx_telefonos_numero ON telefonos (telefono);

-- personas_telefono ya resuelve la busqueda por identificacion con su PK
-- (identificacion, idtelefono, idorigen), asi que idx_personas_telefono_identificacion
-- es redundante: mismo prefijo, mismo orden.
DROP INDEX IF EXISTS idx_personas_telefono_identificacion;

-- GET /api/producto-homologacion/:idproducto/:idtipocargue.
CREATE INDEX idx_producto_homologacion_prod_tipo_estado
    ON producto_homologacion (idproducto, idtipocargue, estado);

-- Historial de pagos de la Ficha y sp_sincronizar_pagos.
CREATE INDEX idx_pagos_identificacion_fecha ON pagos (identificacion, fechapago DESC);
CREATE INDEX idx_pagos_cuenta_fecha ON pagos (cuenta, fechapago DESC);

-- Panel de campanas de la Ficha.
CREATE INDEX idx_campanas_identificacion_cuenta ON campanas (identificacion, cuenta);

-- Panel de retiros de la Ficha.
CREATE INDEX idx_retiro_valor ON retiro (valor);

-- GET /api/tipificacion ordena por tipo, canal, peso, accion.
CREATE INDEX idx_tipificacion_orden
    ON tipificacion (idtipotipificacion, idcanalcomunicacion, peso, accion)
    WHERE estado = 'activo';

-- Busqueda por nombre de deudor en la capa de cargue crudo.
CREATE INDEX idx_personas_nombre_trgm
    ON personas USING GIN (nombrecompleto gin_trgm_ops);

-- -----------------------------------------------------
-- 2. Indices redundantes con una restriccion UNIQUE
--
--    username y email ya tienen indice unico por la definicion de la tabla;
--    ruc igual. El indice adicional no aporta nada y duplica el coste de
--    escritura.
-- -----------------------------------------------------
DROP INDEX IF EXISTS idx_perfiles_usuario_username;
DROP INDEX IF EXISTS idx_perfiles_usuario_email;
DROP INDEX IF EXISTS idx_empresas_ruc;

-- -----------------------------------------------------
-- 3. Indices sobre `estado`
--
--    estado solo toma dos valores y practicamente todo el dataset es
--    'activo', asi que el planner nunca los elige: un seq scan o el indice
--    de la FK siempre le sale mas barato. Lo unico que hacen es encarecer
--    cada INSERT y UPDATE.
--
--    Donde el filtro por estado si importa (personas, pagos, campanas,
--    tipificacion), queda cubierto por los compuestos de la seccion 1 y por
--    los indices parciales de 017.
-- -----------------------------------------------------
DROP INDEX IF EXISTS idx_bases_estado;
DROP INDEX IF EXISTS idx_campanas_estado;
DROP INDEX IF EXISTS idx_canal_comunicacion_estado;
DROP INDEX IF EXISTS idx_cargue_tipo_estado;
DROP INDEX IF EXISTS idx_cargues_estado;
DROP INDEX IF EXISTS idx_empresas_estado;
DROP INDEX IF EXISTS idx_ficha_segmento_estado;
DROP INDEX IF EXISTS idx_ficha_tipo_dato_estado;
DROP INDEX IF EXISTS idx_origen_estado;
DROP INDEX IF EXISTS idx_pagos_estado;
DROP INDEX IF EXISTS idx_perfiles_usuario_estado;
DROP INDEX IF EXISTS idx_personas_estado;
DROP INDEX IF EXISTS idx_personas_telefono_estado;
DROP INDEX IF EXISTS idx_producto_homologacion_estado;
DROP INDEX IF EXISTS idx_producto_tipificacion_estado;
DROP INDEX IF EXISTS idx_productos_estado;
DROP INDEX IF EXISTS idx_razon_nopago_estado;
DROP INDEX IF EXISTS idx_retiro_estado;
DROP INDEX IF EXISTS idx_retiro_tipo_estado;
DROP INDEX IF EXISTS idx_telefonos_estado;
DROP INDEX IF EXISTS idx_tipificacion_estado;
DROP INDEX IF EXISTS idx_tipificacion_regla_estado;
DROP INDEX IF EXISTS idx_tipificacion_tipo_estado;
DROP INDEX IF EXISTS idx_vinculo_estado;

-- -----------------------------------------------------
-- 4. Indices sobre `idusuario` de auditoria
--
--    Son la columna "quien creo el registro". Ninguna consulta del sistema
--    filtra por ella; existen solo porque se copio el patron. Se retiran de
--    las tablas de gran volumen, donde el coste de escritura si se nota.
-- -----------------------------------------------------
DROP INDEX IF EXISTS idx_personas_idusuario;
DROP INDEX IF EXISTS idx_pagos_idusuario;
DROP INDEX IF EXISTS idx_campanas_idusuario;

-- -----------------------------------------------------
-- 5. Estadisticas extendidas
--
--    idproducto e identificacion estan correlacionadas en gestion (un
--    deudor suele concentrarse en pocos productos). Sin esto el planner
--    multiplica selectividades como si fueran independientes y subestima
--    las filas por varios ordenes de magnitud, eligiendo nested loops
--    donde deberia usar hash join.
-- -----------------------------------------------------
CREATE STATISTICS st_gestion_producto_identificacion (dependencies, ndistinct)
    ON idproducto, identificacion FROM gestion;

CREATE STATISTICS st_cuenta_gestion_producto_identificacion (dependencies, ndistinct)
    ON idproducto, identificacion, cuenta FROM cuenta_gestion;

ANALYZE cuenta_gestion;
ANALYZE gestion;
