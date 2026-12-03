-- =====================================================
-- 026_reportes.sql
--
-- Reportes personalizados: un administrador define una consulta SQL (o una
-- funcion de la base) con parametros de entrada, decide que usuarios pueden
-- ejecutarla y cada ejecucion queda auditada.
--
-- Seguridad: las consultas de reportes NO corren con el usuario del API.
-- Corren con el rol crm_reportes, que solo tiene SELECT y no ve columnas
-- sensibles (password_hash, token). El API se conecta con ese rol por un pool
-- aparte (REPORTES_DATABASE_URL), dentro de una transaccion READ ONLY.
-- =====================================================

CREATE TABLE reporte (
    idreporte UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(150) NOT NULL,
    descripcion TEXT,
    -- Por que se creo el reporte: quien lo pidio y para que se usa.
    motivo TEXT NOT NULL,
    -- consulta: SELECT con parametros :nombre. funcion: nombre de una funcion
    -- que devuelve filas (RETURNS TABLE / SETOF); recibe los parametros en orden.
    tipo_origen VARCHAR(10) NOT NULL CHECK (tipo_origen IN ('consulta', 'funcion')),
    sentencia TEXT NOT NULL,
    -- Sube cada vez que cambia la sentencia o los parametros (ver reporte_version).
    version INT NOT NULL DEFAULT 1,
    limite_filas INT NOT NULL DEFAULT 100000 CHECK (limite_filas BETWEEN 1 AND 500000),
    -- Reportes del sistema: no se editan ni se desactivan desde la pantalla.
    predeterminado BOOLEAN NOT NULL DEFAULT false,
    -- Solo los administradores lo ven, aunque tenga usuarios asignados.
    solo_admin BOOLEAN NOT NULL DEFAULT false,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE UNIQUE INDEX uq_reporte_nombre ON reporte (UPPER(nombre)) WHERE estado = 'activo';

-- Parametros de entrada. En la consulta se usan como :nombre; un rango de
-- fechas genera dos: :nombre_desde y :nombre_hasta.
CREATE TABLE reporte_parametro (
    idparametro UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idreporte UUID NOT NULL REFERENCES reporte(idreporte) ON DELETE CASCADE,
    nombre VARCHAR(50) NOT NULL CHECK (nombre ~ '^[a-z_][a-z0-9_]*$'),
    etiqueta VARCHAR(100) NOT NULL,
    tipo VARCHAR(15) NOT NULL CHECK (tipo IN (
        'texto', 'identificacion', 'numero', 'fecha', 'rango_fecha', 'producto', 'usuario', 'lista'
    )),
    obligatorio BOOLEAN NOT NULL DEFAULT false,
    -- Solo para tipo lista: [{ "valor": "...", "etiqueta": "..." }]
    opciones JSONB,
    -- Texto libre; para fechas acepta hoy, inicio_mes, fin_mes.
    valor_defecto TEXT,
    orden SMALLINT NOT NULL DEFAULT 0,
    UNIQUE (idreporte, nombre)
);

-- Usuarios con acceso. Los administradores ven todos los reportes sin estar aqui.
CREATE TABLE reporte_usuario (
    idreporte UUID NOT NULL REFERENCES reporte(idreporte) ON DELETE CASCADE,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id) ON DELETE CASCADE,
    fechaasignacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuarioasigna UUID REFERENCES perfiles_usuario(id),
    PRIMARY KEY (idreporte, idusuario)
);

CREATE INDEX idx_reporte_usuario_usuario ON reporte_usuario (idusuario);

-- Cada version de la definicion: que SQL produjo un archivo generado hace meses.
CREATE TABLE reporte_version (
    idreporte UUID NOT NULL REFERENCES reporte(idreporte) ON DELETE CASCADE,
    version INT NOT NULL,
    tipo_origen VARCHAR(10) NOT NULL,
    sentencia TEXT NOT NULL,
    parametros JSONB NOT NULL DEFAULT '[]',
    motivo TEXT NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID REFERENCES perfiles_usuario(id),
    PRIMARY KEY (idreporte, version)
);

-- Auditoria de uso. Guarda copias del nombre del reporte y del usuario para
-- que el historial siga legible aunque luego cambien.
CREATE TABLE reporte_ejecucion (
    idejecucion UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- NULL en las pruebas del editor, antes de guardar el reporte.
    idreporte UUID REFERENCES reporte(idreporte),
    version INT,
    nombre_reporte VARCHAR(150) NOT NULL,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    usuario_nombre VARCHAR(255) NOT NULL,
    rol VARCHAR(20) NOT NULL,
    -- vista_previa: primeras filas en pantalla. exportacion: archivo CSV.
    -- prueba: el administrador probando la consulta en el editor.
    tipo VARCHAR(12) NOT NULL CHECK (tipo IN ('vista_previa', 'exportacion', 'prueba')),
    parametros JSONB NOT NULL DEFAULT '{}',
    fechainicio TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    duracion_ms INT,
    registros INT,
    -- El resultado supero el limite de filas del reporte y se corto.
    truncado BOOLEAN NOT NULL DEFAULT false,
    -- denegado: lo intento un usuario sin acceso.
    estado VARCHAR(10) NOT NULL CHECK (estado IN ('exitoso', 'error', 'denegado')),
    mensaje_error TEXT,
    ip VARCHAR(64),
    agente_usuario VARCHAR(300)
);

CREATE INDEX idx_reporte_ejecucion_fecha ON reporte_ejecucion (fechainicio DESC);
CREATE INDEX idx_reporte_ejecucion_reporte ON reporte_ejecucion (idreporte, fechainicio DESC);
CREATE INDEX idx_reporte_ejecucion_usuario ON reporte_ejecucion (idusuario, fechainicio DESC);

-- La auditoria no se corrige ni se borra: solo se agrega.
CREATE OR REPLACE FUNCTION fn_reporte_ejecucion_inmutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'reporte_ejecucion es un registro de auditoria: no admite UPDATE ni DELETE';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_reporte_ejecucion_inmutable
    BEFORE UPDATE OR DELETE ON reporte_ejecucion
    FOR EACH ROW EXECUTE FUNCTION fn_reporte_ejecucion_inmutable();

-- -----------------------------------------------------
-- Rol de solo lectura para ejecutar reportes
-- -----------------------------------------------------
-- Se crea sin LOGIN: el administrador de la base le asigna contrasena en cada
-- entorno (ver docs/reportes.md) y la conexion va en REPORTES_DATABASE_URL.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'crm_reportes') THEN
        CREATE ROLE crm_reportes NOLOGIN;
    END IF;
END
$$;

-- Aunque alguien le quite el READ ONLY a la transaccion, el rol no puede escribir.
ALTER ROLE crm_reportes SET default_transaction_read_only = on;
ALTER ROLE crm_reportes SET statement_timeout = '120s';

GRANT USAGE ON SCHEMA public TO crm_reportes;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO crm_reportes;
-- Las tablas que se creen despues tambien se pueden consultar en reportes.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO crm_reportes;

-- Columnas sensibles fuera del alcance de los reportes.
REVOKE SELECT ON perfiles_usuario FROM crm_reportes;
GRANT SELECT (id, username, nombre_completo, email, tipo_usuario, estado, ultimo_acceso,
              fecha_creacion, fecha_actualizacion, telefono)
    ON perfiles_usuario TO crm_reportes;
REVOKE SELECT ON ficha_bloqueo FROM crm_reportes;
GRANT SELECT (idcuenta, idusuario, fechacreacion, expira_en) ON ficha_bloqueo TO crm_reportes;

-- -----------------------------------------------------
-- Reporte predeterminado: historial de uso de reportes (solo administradores)
-- -----------------------------------------------------
INSERT INTO reporte (idreporte, nombre, descripcion, motivo, tipo_origen, sentencia,
                     limite_filas, predeterminado, solo_admin)
VALUES (
    '00000000-0000-4000-8000-000000000001',
    'Historial de uso de reportes',
    'Quién generó cada reporte, cuándo, con qué parámetros y cuántos registros obtuvo.',
    'Auditoría del módulo de reportes: trazabilidad del acceso a la información.',
    'consulta',
$sql$SELECT to_char(e.fechainicio AT TIME ZONE 'America/Lima', 'YYYY-MM-DD HH24:MI:SS') AS fecha,
       e.usuario_nombre AS usuario,
       u.username AS login,
       e.rol,
       e.nombre_reporte AS reporte,
       e.version,
       CASE e.tipo WHEN 'vista_previa' THEN 'Vista previa'
                   WHEN 'exportacion' THEN 'Exportación CSV'
                   ELSE 'Prueba' END AS accion,
       e.estado,
       e.registros,
       CASE WHEN e.truncado THEN 'Sí' ELSE 'No' END AS truncado,
       e.duracion_ms,
       e.parametros::text AS parametros,
       e.ip,
       e.mensaje_error
FROM reporte_ejecucion e
JOIN perfiles_usuario u ON u.id = e.idusuario
WHERE e.fechainicio >= :periodo_desde
  AND e.fechainicio < :periodo_hasta + 1
  AND (:idusuario IS NULL OR e.idusuario = :idusuario)
  AND (:reporte IS NULL OR e.nombre_reporte ILIKE '%' || :reporte || '%')
  AND (:accion IS NULL OR e.tipo = :accion)
ORDER BY e.fechainicio DESC$sql$,
    200000,
    true,
    true
);

INSERT INTO reporte_parametro (idreporte, nombre, etiqueta, tipo, obligatorio, opciones, valor_defecto, orden)
VALUES
    ('00000000-0000-4000-8000-000000000001', 'periodo', 'Fecha', 'rango_fecha', true, NULL, 'inicio_mes', 1),
    ('00000000-0000-4000-8000-000000000001', 'idusuario', 'Usuario', 'usuario', false, NULL, NULL, 2),
    ('00000000-0000-4000-8000-000000000001', 'reporte', 'Reporte', 'texto', false, NULL, NULL, 3),
    ('00000000-0000-4000-8000-000000000001', 'accion', 'Acción', 'lista', false,
     '[{"valor": "vista_previa", "etiqueta": "Vista previa"},
       {"valor": "exportacion", "etiqueta": "Exportación CSV"},
       {"valor": "prueba", "etiqueta": "Prueba"}]', NULL, 4);

INSERT INTO reporte_version (idreporte, version, tipo_origen, sentencia, parametros, motivo)
SELECT r.idreporte, 1, r.tipo_origen, r.sentencia,
       (SELECT jsonb_agg(to_jsonb(p) - 'idparametro' - 'idreporte' ORDER BY p.orden)
        FROM reporte_parametro p WHERE p.idreporte = r.idreporte),
       r.motivo
FROM reporte r
WHERE r.idreporte = '00000000-0000-4000-8000-000000000001';
