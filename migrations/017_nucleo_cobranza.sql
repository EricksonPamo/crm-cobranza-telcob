-- =====================================================
-- 017_nucleo_cobranza.sql
--
-- Modelo operativo del modulo Cobranza. Hasta ahora ninguna de sus
-- pantallas (Gestiones, Pre-Acuerdos, Acuerdos, Cuotas, Agendamiento,
-- Ficha de Gestion, Clientes, Dashboard) tenia respaldo en base de datos:
-- todo vivia en arreglos literales dentro de los .tsx y en AcuerdosContext,
-- que guarda en memoria del navegador.
--
-- PRINCIPIO RECTOR
--
-- personas es una tabla POR CARGUE: cada archivo nuevo reinserta al mismo
-- deudor con otro idpersona. Por eso nada operativo puede apuntar a
-- personas.idpersona, la referencia moriria en el siguiente cargue.
--
-- La espina dorsal estable es cuenta_gestion, con clave natural
-- (idproducto, identificacion, cuenta), que se hace upsert en cada cargue
-- mediante sp_sincronizar_cuentas(). personas no se toca: sigue siendo la
-- capa de cargue crudo y el origen de la ficha dinamica via
-- producto_homologacion.
--
-- RENDIMIENTO (objetivo: 200 agentes concurrentes, < 2 s por pantalla)
--
--   * cuenta_gestion, gestion_telefono_resumen y metrica_agente_dia llevan
--     rollups precalculados por trigger. Las pantallas leen valores ya
--     listos en vez de agregar sobre decenas de millones de gestiones.
--   * gestion y llamada estan particionadas por mes: las consultas por rango
--     de fecha tocan una o dos particiones, no la tabla entera.
--   * gestion desnormaliza idproducto, identificacion, peso y el codigo de
--     tipo porque la pantalla de Gestiones filtra por todos ellos a la vez.
--
-- CONVENCION DE ESTADOS
--
-- Se respeta la del resto del esquema: la columna `estado` es siempre el
-- borrado logico (activo/inactivo). Los estados de negocio van en columnas
-- propias: acuerdo.estadoacuerdo, acuerdo_cuota.estadocuota,
-- agenda.estadoagenda, cola_gestion.estadocola.
-- =====================================================

-- =====================================================
-- 1. ESPINA DORSAL: cuenta_gestion
-- =====================================================
CREATE TABLE cuenta_gestion (
    idcuenta UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    idbase UUID NOT NULL REFERENCES bases(idbase),
    identificacion VARCHAR(50) NOT NULL,
    cuenta VARCHAR(50) NOT NULL,

    -- Enlace al ultimo cargue que refresco esta cuenta
    idpersona UUID REFERENCES personas(idpersona),
    idcargue BIGINT REFERENCES cargues(idcargue),

    -- Copia de los datos del deudor que las pantallas muestran y filtran
    tipodocumento VARCHAR(30),
    nombrecompleto VARCHAR(300),
    producto_nombre VARCHAR(200),
    subproducto VARCHAR(200),
    moneda VARCHAR(10),
    deudatotal NUMERIC(18,4),
    interes NUMERIC(18,4),
    cancelaciondeuda NUMERIC(18,4),
    diasmora INTEGER,
    fechacastigo DATE,

    -- Rollups de gestion (los mantiene trg_gestion_rollups)
    total_gestiones INTEGER NOT NULL DEFAULT 0,
    fecha_ultima_gestion TIMESTAMP WITH TIME ZONE,
    idtipificacion_ultima UUID REFERENCES tipificacion(idtipificacion),
    idusuario_ultima_gestion UUID REFERENCES perfiles_usuario(id),
    fecha_mejor_gestion TIMESTAMP WITH TIME ZONE,
    idtipificacion_mejor UUID REFERENCES tipificacion(idtipificacion),
    peso_mejor INTEGER,

    -- Rollups de acuerdo y pago (FK a acuerdo al final del archivo)
    idacuerdo_vigente UUID,
    fecha_ultimo_pago DATE,
    monto_ultimo_pago NUMERIC(18,4),

    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),

    CONSTRAINT uq_cuenta_gestion_natural UNIQUE (idproducto, identificacion, cuenta)
);

COMMENT ON TABLE cuenta_gestion IS
    'Cuenta gestionable estable. Sobrevive a los cargues; personas no.';

CREATE INDEX idx_cuenta_gestion_identificacion ON cuenta_gestion (identificacion);
CREATE INDEX idx_cuenta_gestion_base_producto ON cuenta_gestion (idbase, idproducto);
CREATE INDEX idx_cuenta_gestion_cuenta ON cuenta_gestion (cuenta);
CREATE INDEX idx_cuenta_gestion_ultima_gestion ON cuenta_gestion (fecha_ultima_gestion DESC NULLS LAST);

-- Busqueda por nombre: las pantallas usan LIKE '%...%', que sin trigram
-- obliga a un seq scan sobre millones de filas.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_cuenta_gestion_nombre_trgm
    ON cuenta_gestion USING GIN (nombrecompleto gin_trgm_ops);

-- =====================================================
-- 2. CARTERA: asignacion, cola_gestion, ficha_bloqueo
-- =====================================================
CREATE TABLE asignacion (
    idasignacion UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcuenta UUID NOT NULL REFERENCES cuenta_gestion(idcuenta) ON DELETE CASCADE,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechaasignacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    fechafin TIMESTAMP WITH TIME ZONE,
    vigente BOOLEAN NOT NULL DEFAULT true,
    motivo VARCHAR(200),
    idusuarioasigna UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

COMMENT ON TABLE asignacion IS
    'Cartera fija por agente, con historico. Una sola asignacion vigente por cuenta.';

CREATE UNIQUE INDEX uq_asignacion_vigente ON asignacion (idcuenta) WHERE vigente;
CREATE INDEX idx_asignacion_usuario_vigente ON asignacion (idusuario) WHERE vigente;
CREATE INDEX idx_asignacion_cuenta ON asignacion (idcuenta);

CREATE TABLE cola_gestion (
    idcola UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcuenta UUID NOT NULL UNIQUE REFERENCES cuenta_gestion(idcuenta) ON DELETE CASCADE,
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    prioridad INTEGER NOT NULL DEFAULT 100,
    disponible_desde TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuarioreserva UUID REFERENCES perfiles_usuario(id),
    reservado_hasta TIMESTAMP WITH TIME ZONE,
    intentos INTEGER NOT NULL DEFAULT 0,
    estadocola VARCHAR(20) NOT NULL DEFAULT 'pendiente'
        CHECK (estadocola IN ('pendiente', 'reservado', 'gestionado', 'descartado')),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    fechamodificacion TIMESTAMP WITH TIME ZONE
);

COMMENT ON TABLE cola_gestion IS
    'Cola priorizada. Se consume con SELECT ... FOR UPDATE SKIP LOCKED para que 200 agentes no se pisen.';

-- Indice del pop de la cola: prioridad asc, luego el mas antiguo disponible.
CREATE INDEX idx_cola_gestion_pop
    ON cola_gestion (idproducto, prioridad, disponible_desde)
    WHERE estadocola = 'pendiente';
CREATE INDEX idx_cola_gestion_reserva
    ON cola_gestion (reservado_hasta)
    WHERE estadocola = 'reservado';

CREATE TABLE ficha_bloqueo (
    idcuenta UUID PRIMARY KEY REFERENCES cuenta_gestion(idcuenta) ON DELETE CASCADE,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    token UUID NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    expira_en TIMESTAMP WITH TIME ZONE NOT NULL
);

COMMENT ON TABLE ficha_bloqueo IS
    'Exclusividad de la Ficha de Gestion. Sustituye al heartbeat en localStorage, que solo funcionaba dentro de un mismo navegador.';

CREATE INDEX idx_ficha_bloqueo_expira ON ficha_bloqueo (expira_en);
CREATE INDEX idx_ficha_bloqueo_usuario ON ficha_bloqueo (idusuario);

-- =====================================================
-- 3. TELEFONIA: llamada (particionada por mes)
-- =====================================================
CREATE TABLE llamada (
    idllamada UUID NOT NULL DEFAULT gen_random_uuid(),
    fechainicio TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idcuenta UUID REFERENCES cuenta_gestion(idcuenta),
    idusuario UUID REFERENCES perfiles_usuario(id),

    -- Integracion con la central / discador
    idexterno VARCHAR(100),
    telefono VARCHAR(50),
    direccion VARCHAR(10) CHECK (direccion IN ('entrada', 'salida')),
    disposicion VARCHAR(50),
    duracion_seg INTEGER,
    duracion_hablado_seg INTEGER,
    urlgrabacion TEXT,

    fechafin TIMESTAMP WITH TIME ZONE,
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),

    PRIMARY KEY (idllamada, fechainicio)
) PARTITION BY RANGE (fechainicio);

COMMENT ON TABLE llamada IS
    'Interaccion telefonica. Desacoplada de gestion para que la integracion con la central se active sin migracion destructiva.';

CREATE INDEX idx_llamada_cuenta ON llamada (idcuenta, fechainicio DESC);
CREATE INDEX idx_llamada_usuario ON llamada (idusuario, fechainicio DESC);
CREATE INDEX idx_llamada_externo ON llamada (idexterno);

-- =====================================================
-- 4. GESTION (particionada por mes)
-- =====================================================
CREATE TABLE gestion (
    idgestion UUID NOT NULL DEFAULT gen_random_uuid(),
    fechagestion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idcuenta UUID NOT NULL REFERENCES cuenta_gestion(idcuenta),

    -- Desnormalizado a proposito: la pantalla de Gestiones filtra por
    -- producto + identificacion + tipificacion + fecha + agente a la vez.
    -- Resolver cada filtro con un join a cuenta_gestion sobre decenas de
    -- millones de filas impide cumplir los 2 s.
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    identificacion VARCHAR(50) NOT NULL,
    cuenta VARCHAR(50),

    idtipificacion UUID NOT NULL REFERENCES tipificacion(idtipificacion),
    idtipotipificacion UUID NOT NULL REFERENCES tipificacion_tipo(idtipotipificacion),
    codtipotipificacion VARCHAR(50) NOT NULL,
    idcanalcomunicacion UUID NOT NULL REFERENCES canal_comunicacion(idcanalcomunicacion),
    peso INTEGER NOT NULL DEFAULT 0,

    idtelefono UUID REFERENCES telefonos(idtelefono),
    telefono VARCHAR(50),
    origen_contacto VARCHAR(20) CHECK (origen_contacto IN ('Asignacion', 'Search', 'SBI')),

    idvinculo UUID REFERENCES vinculo(idvinculo),
    idrazonnopago UUID REFERENCES razon_nopago(idrazonnopago),
    observacion TEXT,
    destacado BOOLEAN NOT NULL DEFAULT false,

    -- Enlaces salientes. Sin FK hacia llamada/agenda/acuerdo para no crear
    -- ciclos ni dependencias con tablas particionadas.
    idacuerdo UUID,
    idllamada UUID,
    idagenda UUID,

    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),

    PRIMARY KEY (idgestion, fechagestion)
) PARTITION BY RANGE (fechagestion);

COMMENT ON TABLE gestion IS
    'Toda gestion registrada por un agente. Particionada por mes.';
COMMENT ON COLUMN gestion.codtipotipificacion IS
    'Copia de tipificacion_tipo.codtipotipificacion (CD/CI/NOC/PP/CV/PA/PAG). Evita un join en el filtro "Tipo Contacto".';

CREATE INDEX idx_gestion_cuenta ON gestion (idcuenta, fechagestion DESC);
CREATE INDEX idx_gestion_usuario ON gestion (idusuario, fechagestion DESC);
CREATE INDEX idx_gestion_producto ON gestion (idproducto, fechagestion DESC);
CREATE INDEX idx_gestion_identificacion ON gestion (identificacion, fechagestion DESC);
CREATE INDEX idx_gestion_tipificacion ON gestion (idtipificacion, fechagestion DESC);
CREATE INDEX idx_gestion_telefono ON gestion (telefono, fechagestion DESC);
CREATE INDEX idx_gestion_destacada ON gestion (idcuenta, fechagestion DESC) WHERE destacado;

-- Resumen por telefono: alimenta los contadores CD/CI/NOC/INV y las cajas
-- "Mejor Gestion" / "Ultima Gestion" del panel derecho de la Ficha.
CREATE TABLE gestion_telefono_resumen (
    idcuenta UUID NOT NULL REFERENCES cuenta_gestion(idcuenta) ON DELETE CASCADE,
    telefono VARCHAR(50) NOT NULL,
    origen_contacto VARCHAR(20),
    cd INTEGER NOT NULL DEFAULT 0,
    ci INTEGER NOT NULL DEFAULT 0,
    noc INTEGER NOT NULL DEFAULT 0,
    inv INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    fecha_ultima_gestion TIMESTAMP WITH TIME ZONE,
    codtipo_ultima VARCHAR(50),
    fecha_mejor_gestion TIMESTAMP WITH TIME ZONE,
    codtipo_mejor VARCHAR(50),
    peso_mejor INTEGER,
    PRIMARY KEY (idcuenta, telefono)
);

COMMENT ON TABLE gestion_telefono_resumen IS
    'Rollup por telefono mantenido por trigger. Sin el, la Ficha tendria que agregar sobre gestion en cada apertura.';

-- =====================================================
-- 5. ACUERDOS
-- =====================================================
CREATE TABLE acuerdo (
    idacuerdo UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcuenta UUID NOT NULL REFERENCES cuenta_gestion(idcuenta),
    tipo VARCHAR(15) NOT NULL CHECK (tipo IN ('pre-acuerdo', 'acuerdo')),

    -- Desnormalizado para los listados de Pre-Acuerdos, Acuerdos y Cuotas,
    -- que muestran estas columnas y filtran por ellas.
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    identificacion VARCHAR(50) NOT NULL,
    cuenta VARCHAR(50) NOT NULL,
    nombrecompleto VARCHAR(300),
    telefono VARCHAR(50),
    moneda VARCHAR(10),
    deudatotal NUMERIC(18,4),

    idtipificacion UUID NOT NULL REFERENCES tipificacion(idtipificacion),
    idgestion UUID,
    fechagestion TIMESTAMP WITH TIME ZONE,

    montonegociado NUMERIC(18,4) NOT NULL CHECK (montonegociado > 0),
    cantidadcuotas INTEGER NOT NULL CHECK (cantidadcuotas > 0),
    fechacompromiso DATE,

    estadoacuerdo VARCHAR(30) NOT NULL DEFAULT 'Creado' CHECK (estadoacuerdo IN (
        'Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno',
        'No Aprobado', 'Cumplido', 'Incumplido', 'Eliminado'
    )),
    comentario TEXT,

    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

COMMENT ON COLUMN acuerdo.estadoacuerdo IS
    'Estado de negocio. La columna estado es el borrado logico, como en el resto del esquema.';

-- Un unico acuerdo vivo por cuenta.
CREATE UNIQUE INDEX uq_acuerdo_vigente_por_cuenta ON acuerdo (idcuenta)
    WHERE estado = 'activo'
      AND estadoacuerdo IN ('Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno');

CREATE INDEX idx_acuerdo_cuenta ON acuerdo (idcuenta, estadoacuerdo);
CREATE INDEX idx_acuerdo_producto ON acuerdo (idproducto, tipo, estadoacuerdo, fechacreacion DESC);
CREATE INDEX idx_acuerdo_usuario ON acuerdo (idusuario, fechacreacion DESC);
CREATE INDEX idx_acuerdo_identificacion ON acuerdo (identificacion);

CREATE TABLE acuerdo_estado_historial (
    idhistorial UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idacuerdo UUID NOT NULL REFERENCES acuerdo(idacuerdo) ON DELETE CASCADE,
    estadoanterior VARCHAR(30),
    estadonuevo VARCHAR(30) NOT NULL,
    comentario TEXT,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_acuerdo_estado_historial_acuerdo
    ON acuerdo_estado_historial (idacuerdo, fechacreacion DESC);

CREATE TABLE acuerdo_cuota (
    idcuota UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idacuerdo UUID NOT NULL REFERENCES acuerdo(idacuerdo) ON DELETE CASCADE,

    -- VARCHAR y no INTEGER: los convenios usan 'CI' (cuota inicial) y
    -- 'CB' (cuota balon) ademas de los numeros correlativos.
    nrocuota VARCHAR(5) NOT NULL,
    orden INTEGER NOT NULL,

    montocuota NUMERIC(18,4) NOT NULL CHECK (montocuota > 0),
    fechacompromiso DATE NOT NULL,
    montopagado NUMERIC(18,4) NOT NULL DEFAULT 0 CHECK (montopagado >= 0),
    saldo NUMERIC(18,4) GENERATED ALWAYS AS (montocuota - montopagado) STORED,

    estadocuota VARCHAR(20) NOT NULL DEFAULT 'Pendiente' CHECK (estadocuota IN (
        'Pendiente', 'Parcial', 'Pagado', 'Vencida', 'Reprogramada', 'Anulada'
    )),

    -- Maximo dos reprogramaciones por cuota (regla de ModalEdicionAcuerdo).
    numeroreprogramacion INTEGER NOT NULL DEFAULT 0
        CHECK (numeroreprogramacion BETWEEN 0 AND 2),
    idcuotaorigen UUID REFERENCES acuerdo_cuota(idcuota),

    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),

    CONSTRAINT uq_acuerdo_cuota_orden UNIQUE (idacuerdo, orden, numeroreprogramacion)
);

CREATE INDEX idx_acuerdo_cuota_acuerdo ON acuerdo_cuota (idacuerdo, orden);
-- Consulta exacta de la pantalla Cuotas: vencimientos pendientes por rango.
CREATE INDEX idx_acuerdo_cuota_vencimiento
    ON acuerdo_cuota (fechacompromiso)
    WHERE estadocuota IN ('Pendiente', 'Parcial');

CREATE TABLE cuota_pago (
    idcuotapago UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcuota UUID NOT NULL REFERENCES acuerdo_cuota(idcuota) ON DELETE CASCADE,
    idacuerdo UUID NOT NULL REFERENCES acuerdo(idacuerdo) ON DELETE CASCADE,
    nro INTEGER NOT NULL,
    fechapago DATE NOT NULL,
    monto NUMERIC(18,4) NOT NULL CHECK (monto > 0),
    -- Conciliacion contra el cargue de pagos, cuando exista la coincidencia.
    idpago UUID REFERENCES pagos(idpago),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_cuota_pago_cuota ON cuota_pago (idcuota, nro);
CREATE INDEX idx_cuota_pago_acuerdo ON cuota_pago (idacuerdo);

CREATE TABLE acuerdo_adjunto (
    idadjunto UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idacuerdo UUID NOT NULL REFERENCES acuerdo(idacuerdo) ON DELETE CASCADE,
    tipodocumento VARCHAR(30) NOT NULL
        CHECK (tipodocumento IN ('Correo', 'Documento', 'Chat-WhatsApp')),
    nombrearchivo VARCHAR(500) NOT NULL,
    tipomime VARCHAR(100),
    tamanobytes INTEGER,
    ruta TEXT NOT NULL,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

COMMENT ON TABLE acuerdo_adjunto IS
    'Sustento del acuerdo. Hoy ModalEdicionPreAcuerdo pide el adjunto y lo descarta.';

CREATE INDEX idx_acuerdo_adjunto_acuerdo ON acuerdo_adjunto (idacuerdo);

-- =====================================================
-- 6. CONFIGURACION DE ACUERDOS POR TIPIFICACION
--    (spec: src/imports/tipificacion-config.md)
--    Hoy vive en localStorage, invisible para el resto de usuarios.
-- =====================================================
CREATE TABLE tipificacion_config (
    idtipificacion UUID PRIMARY KEY REFERENCES tipificacion(idtipificacion) ON DELETE CASCADE,
    maxcuotas INTEGER NOT NULL DEFAULT 3 CHECK (maxcuotas > 0),

    montomin_activo BOOLEAN NOT NULL DEFAULT false,
    montomin_comparador VARCHAR(20)
        CHECK (montomin_comparador IN ('mayor_que', 'menor_que', 'mayor_igual', 'menor_igual')),
    montomin_campo VARCHAR(200),
    montomin_porcentaje NUMERIC(6,2),

    montomax_activo BOOLEAN NOT NULL DEFAULT false,
    montomax_comparador VARCHAR(20)
        CHECK (montomax_comparador IN ('mayor_que', 'menor_que', 'mayor_igual', 'menor_igual')),
    montomax_campo VARCHAR(200),
    montomax_porcentaje NUMERIC(6,2),

    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id)
);

COMMENT ON COLUMN tipificacion_config.montomin_campo IS
    'Nombre de columna numerica definida en la plantilla de carga de obligacion (producto_homologacion.nombrecolumna).';

CREATE TABLE acuerdo_ciclo (
    idciclo UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idtipificacion UUID NOT NULL REFERENCES tipificacion(idtipificacion) ON DELETE CASCADE,
    estadoactual VARCHAR(30) NOT NULL,
    estadosiguiente VARCHAR(30) NOT NULL,
    tipousuario VARCHAR(20) NOT NULL CHECK (tipousuario IN (
        'Administrador', 'Supervisor', 'Cobrador', 'Analista', 'Contador'
    )),
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),

    CONSTRAINT ck_acuerdo_ciclo_estados CHECK (estadoactual <> estadosiguiente),
    CONSTRAINT uq_acuerdo_ciclo UNIQUE (idtipificacion, estadoactual, estadosiguiente, tipousuario)
);

COMMENT ON TABLE acuerdo_ciclo IS
    'Maquina de estados configurable del acuerdo: quien puede pasar de que estado a cual.';

CREATE INDEX idx_acuerdo_ciclo_tipificacion ON acuerdo_ciclo (idtipificacion, estadoactual);

-- =====================================================
-- 7. AGENDA
-- =====================================================
CREATE TABLE agenda (
    idagenda UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcuenta UUID NOT NULL REFERENCES cuenta_gestion(idcuenta) ON DELETE CASCADE,
    identificacion VARCHAR(50) NOT NULL,
    nombrecompleto VARCHAR(300),

    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechaagenda DATE NOT NULL,
    horaagenda TIME NOT NULL,
    motivo VARCHAR(30) NOT NULL
        CHECK (motivo IN ('seguimiento', 'recordatorio_pago', 'negociacion')),
    observacion TEXT,
    estadoagenda VARCHAR(20) NOT NULL DEFAULT 'pendiente'
        CHECK (estadoagenda IN ('pendiente', 'completado', 'cancelado')),

    idgestionorigen UUID,
    fechacreacion TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_agenda_usuario_fecha ON agenda (idusuario, fechaagenda, estadoagenda);
CREATE INDEX idx_agenda_pendiente ON agenda (fechaagenda, horaagenda) WHERE estadoagenda = 'pendiente';
CREATE INDEX idx_agenda_cuenta ON agenda (idcuenta, fechaagenda DESC);

-- =====================================================
-- 8. METRICAS (Dashboard sin escanear gestion)
-- =====================================================
CREATE TABLE metrica_agente_dia (
    fecha DATE NOT NULL,
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    gestiones INTEGER NOT NULL DEFAULT 0,
    contactos_directos INTEGER NOT NULL DEFAULT 0,
    contactos_indirectos INTEGER NOT NULL DEFAULT 0,
    no_contactos INTEGER NOT NULL DEFAULT 0,
    promesas INTEGER NOT NULL DEFAULT 0,
    acuerdos INTEGER NOT NULL DEFAULT 0,
    monto_prometido NUMERIC(18,4) NOT NULL DEFAULT 0,
    cuentas_gestionadas INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (fecha, idusuario, idproducto)
);

CREATE INDEX idx_metrica_agente_dia_fecha ON metrica_agente_dia (fecha DESC);

-- =====================================================
-- 9. FK DIFERIDAS (ciclos entre tablas)
-- =====================================================
ALTER TABLE cuenta_gestion
    ADD CONSTRAINT fk_cuenta_gestion_acuerdo_vigente
    FOREIGN KEY (idacuerdo_vigente) REFERENCES acuerdo(idacuerdo) ON DELETE SET NULL;

-- =====================================================
-- 10. PARTICIONES
-- =====================================================

-- Crea la particion mensual de una tabla particionada si no existe.
CREATE OR REPLACE FUNCTION crear_particion_mensual(p_tabla TEXT, p_mes DATE)
RETURNS TEXT AS $$
DECLARE
    v_inicio DATE := date_trunc('month', p_mes)::date;
    v_fin    DATE := (date_trunc('month', p_mes) + INTERVAL '1 month')::date;
    v_nombre TEXT := format('%s_%s', p_tabla, to_char(v_inicio, 'YYYY_MM'));
BEGIN
    IF to_regclass(v_nombre) IS NOT NULL THEN
        RETURN v_nombre;
    END IF;

    EXECUTE format(
        'CREATE TABLE %I PARTITION OF %I FOR VALUES FROM (%L) TO (%L)',
        v_nombre, p_tabla, v_inicio, v_fin
    );
    RETURN v_nombre;
END;
$$ LANGUAGE plpgsql;

-- Asegura las particiones de gestion y llamada desde hace p_meses_atras
-- hasta dentro de p_meses_adelante. Pensada para llamarse desde un job
-- mensual; es idempotente.
CREATE OR REPLACE FUNCTION asegurar_particiones(
    p_meses_atras INTEGER DEFAULT 1,
    p_meses_adelante INTEGER DEFAULT 6
) RETURNS INTEGER AS $$
DECLARE
    v_mes DATE;
    v_creadas INTEGER := 0;
    v_tabla TEXT;
BEGIN
    FOREACH v_tabla IN ARRAY ARRAY['gestion', 'llamada'] LOOP
        FOR v_mes IN
            SELECT generate_series(
                date_trunc('month', CURRENT_DATE) - (p_meses_atras || ' month')::interval,
                date_trunc('month', CURRENT_DATE) + (p_meses_adelante || ' month')::interval,
                '1 month'
            )::date
        LOOP
            PERFORM crear_particion_mensual(v_tabla, v_mes);
            v_creadas := v_creadas + 1;
        END LOOP;
    END LOOP;
    RETURN v_creadas;
END;
$$ LANGUAGE plpgsql;

-- Particiones iniciales.
SELECT asegurar_particiones(12, 6);

-- Red de seguridad: si alguna vez llega una fila fuera de rango, cae aqui
-- en vez de fallar el INSERT. Deberia mantenerse vacia.
CREATE TABLE gestion_default PARTITION OF gestion DEFAULT;
CREATE TABLE llamada_default PARTITION OF llamada DEFAULT;

-- =====================================================
-- 11. TRIGGERS DE ROLLUP
-- =====================================================

CREATE OR REPLACE FUNCTION trg_gestion_rollups() RETURNS TRIGGER AS $$
BEGIN
    -- 1. Rollup en cuenta_gestion.
    --    Las comparaciones usan los valores previos de la fila, asi que una
    --    gestion insertada fuera de orden no pisa a la mas reciente.
    UPDATE cuenta_gestion SET
        total_gestiones = total_gestiones + 1,
        fecha_ultima_gestion = CASE
            WHEN fecha_ultima_gestion IS NULL OR NEW.fechagestion >= fecha_ultima_gestion
            THEN NEW.fechagestion ELSE fecha_ultima_gestion END,
        idtipificacion_ultima = CASE
            WHEN fecha_ultima_gestion IS NULL OR NEW.fechagestion >= fecha_ultima_gestion
            THEN NEW.idtipificacion ELSE idtipificacion_ultima END,
        idusuario_ultima_gestion = CASE
            WHEN fecha_ultima_gestion IS NULL OR NEW.fechagestion >= fecha_ultima_gestion
            THEN NEW.idusuario ELSE idusuario_ultima_gestion END,
        fecha_mejor_gestion = CASE
            WHEN peso_mejor IS NULL OR NEW.peso > peso_mejor
            THEN NEW.fechagestion ELSE fecha_mejor_gestion END,
        idtipificacion_mejor = CASE
            WHEN peso_mejor IS NULL OR NEW.peso > peso_mejor
            THEN NEW.idtipificacion ELSE idtipificacion_mejor END,
        peso_mejor = CASE
            WHEN peso_mejor IS NULL OR NEW.peso > peso_mejor
            THEN NEW.peso ELSE peso_mejor END,
        fechamodificacion = NOW()
    WHERE idcuenta = NEW.idcuenta;

    -- 2. Rollup por telefono (solo si la gestion tiene telefono).
    IF NEW.telefono IS NOT NULL THEN
        INSERT INTO gestion_telefono_resumen AS r (
            idcuenta, telefono, origen_contacto,
            cd, ci, noc, inv, total,
            fecha_ultima_gestion, codtipo_ultima,
            fecha_mejor_gestion, codtipo_mejor, peso_mejor
        ) VALUES (
            NEW.idcuenta, NEW.telefono, NEW.origen_contacto,
            CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
            CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
            CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END,
            CASE WHEN NEW.codtipotipificacion = 'INV' THEN 1 ELSE 0 END,
            1,
            NEW.fechagestion, NEW.codtipotipificacion,
            NEW.fechagestion, NEW.codtipotipificacion, NEW.peso
        )
        ON CONFLICT (idcuenta, telefono) DO UPDATE SET
            cd    = r.cd    + CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
            ci    = r.ci    + CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
            noc   = r.noc   + CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END,
            inv   = r.inv   + CASE WHEN NEW.codtipotipificacion = 'INV' THEN 1 ELSE 0 END,
            total = r.total + 1,
            origen_contacto = COALESCE(r.origen_contacto, NEW.origen_contacto),
            fecha_ultima_gestion = CASE
                WHEN r.fecha_ultima_gestion IS NULL OR NEW.fechagestion >= r.fecha_ultima_gestion
                THEN NEW.fechagestion ELSE r.fecha_ultima_gestion END,
            codtipo_ultima = CASE
                WHEN r.fecha_ultima_gestion IS NULL OR NEW.fechagestion >= r.fecha_ultima_gestion
                THEN NEW.codtipotipificacion ELSE r.codtipo_ultima END,
            fecha_mejor_gestion = CASE
                WHEN r.peso_mejor IS NULL OR NEW.peso > r.peso_mejor
                THEN NEW.fechagestion ELSE r.fecha_mejor_gestion END,
            codtipo_mejor = CASE
                WHEN r.peso_mejor IS NULL OR NEW.peso > r.peso_mejor
                THEN NEW.codtipotipificacion ELSE r.codtipo_mejor END,
            peso_mejor = CASE
                WHEN r.peso_mejor IS NULL OR NEW.peso > r.peso_mejor
                THEN NEW.peso ELSE r.peso_mejor END;
    END IF;

    -- 3. Metrica diaria del agente.
    INSERT INTO metrica_agente_dia AS m (
        fecha, idusuario, idproducto,
        gestiones, contactos_directos, contactos_indirectos, no_contactos
    ) VALUES (
        NEW.fechagestion::date, NEW.idusuario, NEW.idproducto,
        1,
        CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
        CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
        CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END
    )
    ON CONFLICT (fecha, idusuario, idproducto) DO UPDATE SET
        gestiones            = m.gestiones + 1,
        contactos_directos   = m.contactos_directos   + CASE WHEN NEW.codtipotipificacion = 'CD'  THEN 1 ELSE 0 END,
        contactos_indirectos = m.contactos_indirectos + CASE WHEN NEW.codtipotipificacion = 'CI'  THEN 1 ELSE 0 END,
        no_contactos         = m.no_contactos         + CASE WHEN NEW.codtipotipificacion = 'NOC' THEN 1 ELSE 0 END;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_gestion_rollups_ai
    AFTER INSERT ON gestion
    FOR EACH ROW EXECUTE FUNCTION trg_gestion_rollups();

-- Mantiene montopagado y estadocuota al registrar o anular un pago.
CREATE OR REPLACE FUNCTION trg_cuota_pago_rollup() RETURNS TRIGGER AS $$
DECLARE
    v_idcuota UUID := COALESCE(NEW.idcuota, OLD.idcuota);
    v_pagado NUMERIC(18,4);
    v_monto NUMERIC(18,4);
BEGIN
    SELECT COALESCE(SUM(monto), 0) INTO v_pagado
    FROM cuota_pago WHERE idcuota = v_idcuota AND estado = 'activo';

    SELECT montocuota INTO v_monto FROM acuerdo_cuota WHERE idcuota = v_idcuota;

    UPDATE acuerdo_cuota SET
        montopagado = v_pagado,
        estadocuota = CASE
            WHEN estadocuota IN ('Reprogramada', 'Anulada') THEN estadocuota
            WHEN v_pagado >= v_monto THEN 'Pagado'
            WHEN v_pagado > 0 THEN 'Parcial'
            WHEN fechacompromiso < CURRENT_DATE THEN 'Vencida'
            ELSE 'Pendiente'
        END
    WHERE idcuota = v_idcuota;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_cuota_pago_rollup_aiud
    AFTER INSERT OR UPDATE OR DELETE ON cuota_pago
    FOR EACH ROW EXECUTE FUNCTION trg_cuota_pago_rollup();

-- Mantiene cuenta_gestion.idacuerdo_vigente y registra el historial de estados.
CREATE OR REPLACE FUNCTION trg_acuerdo_estado() RETURNS TRIGGER AS $$
DECLARE
    v_vivo BOOLEAN;
BEGIN
    v_vivo := NEW.estado = 'activo'
        AND NEW.estadoacuerdo IN ('Creado', 'Aprobado', 'Aprobado por Excepcion', 'Aprobado Interno');

    IF TG_OP = 'INSERT' THEN
        INSERT INTO acuerdo_estado_historial (idacuerdo, estadoanterior, estadonuevo, comentario, idusuario)
        VALUES (NEW.idacuerdo, NULL, NEW.estadoacuerdo, NEW.comentario, NEW.idusuario);
    ELSIF NEW.estadoacuerdo IS DISTINCT FROM OLD.estadoacuerdo THEN
        INSERT INTO acuerdo_estado_historial (idacuerdo, estadoanterior, estadonuevo, comentario, idusuario)
        VALUES (NEW.idacuerdo, OLD.estadoacuerdo, NEW.estadoacuerdo, NEW.comentario,
                COALESCE(NEW.idusuariomod, NEW.idusuario));
    END IF;

    UPDATE cuenta_gestion SET
        idacuerdo_vigente = CASE WHEN v_vivo THEN NEW.idacuerdo
                                 WHEN idacuerdo_vigente = NEW.idacuerdo THEN NULL
                                 ELSE idacuerdo_vigente END,
        fechamodificacion = NOW()
    WHERE idcuenta = NEW.idcuenta;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_acuerdo_estado_aiu
    AFTER INSERT OR UPDATE ON acuerdo
    FOR EACH ROW EXECUTE FUNCTION trg_acuerdo_estado();

-- =====================================================
-- 12. SINCRONIZACION personas -> cuenta_gestion
-- =====================================================

-- Se llama al cerrar un cargue de tipo persona. Es idempotente: reejecutarla
-- sobre el mismo cargue solo refresca los datos.
--
-- DISTINCT ON es necesario: personas guarda una fila por obligacion, asi que
-- un mismo (identificacion, cuenta) puede repetirse dentro del cargue y
-- ON CONFLICT no admite afectar dos veces la misma fila destino.
CREATE OR REPLACE FUNCTION sp_sincronizar_cuentas(p_idcargue BIGINT)
RETURNS INTEGER AS $$
DECLARE
    v_filas INTEGER;
BEGIN
    INSERT INTO cuenta_gestion (
        idproducto, idbase, identificacion, cuenta,
        idpersona, idcargue, tipodocumento, nombrecompleto,
        producto_nombre, subproducto, moneda,
        deudatotal, interes, cancelaciondeuda
    )
    SELECT DISTINCT ON (b.idproducto, p.identificacion, COALESCE(p.cuenta, p.identificacion))
        b.idproducto,
        b.idbase,
        p.identificacion,
        COALESCE(p.cuenta, p.identificacion),
        p.idpersona,
        p.idcargue,
        p.tipodocumento,
        p.nombrecompleto,
        p.producto,
        p.subproducto,
        p.moneda,
        p.deudatotal,
        p.interes,
        p.cancelaciondeuda
    FROM personas p
    JOIN cargues c ON c.idcargue = p.idcargue
    JOIN bases b   ON b.idbase = c.idbase
    WHERE p.idcargue = p_idcargue
      AND p.estado = 'activo'
    ORDER BY b.idproducto, p.identificacion, COALESCE(p.cuenta, p.identificacion),
             p.fechacreacion DESC
    ON CONFLICT (idproducto, identificacion, cuenta) DO UPDATE SET
        idbase           = EXCLUDED.idbase,
        idpersona        = EXCLUDED.idpersona,
        idcargue         = EXCLUDED.idcargue,
        tipodocumento    = EXCLUDED.tipodocumento,
        nombrecompleto   = EXCLUDED.nombrecompleto,
        producto_nombre  = EXCLUDED.producto_nombre,
        subproducto      = EXCLUDED.subproducto,
        moneda           = EXCLUDED.moneda,
        deudatotal       = EXCLUDED.deudatotal,
        interes          = EXCLUDED.interes,
        cancelaciondeuda = EXCLUDED.cancelaciondeuda,
        fechamodificacion = NOW(),
        estado           = 'activo';

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    RETURN v_filas;
END;
$$ LANGUAGE plpgsql;

-- Refresca el ultimo pago de cada cuenta a partir de un cargue de pagos.
CREATE OR REPLACE FUNCTION sp_sincronizar_pagos(p_idcargue BIGINT)
RETURNS INTEGER AS $$
DECLARE
    v_filas INTEGER;
BEGIN
    WITH ultimos AS (
        SELECT DISTINCT ON (pg.identificacion, pg.cuenta)
            pg.identificacion, pg.cuenta, pg.fechapago, pg.montopago
        FROM pagos pg
        WHERE pg.idcargue = p_idcargue AND pg.estado = 'activo'
        ORDER BY pg.identificacion, pg.cuenta, pg.fechapago DESC
    )
    UPDATE cuenta_gestion cg SET
        fecha_ultimo_pago = u.fechapago,
        monto_ultimo_pago = u.montopago,
        fechamodificacion = NOW()
    FROM ultimos u
    WHERE cg.identificacion = u.identificacion
      AND cg.cuenta = u.cuenta
      AND (cg.fecha_ultimo_pago IS NULL OR u.fechapago >= cg.fecha_ultimo_pago);

    GET DIAGNOSTICS v_filas = ROW_COUNT;
    RETURN v_filas;
END;
$$ LANGUAGE plpgsql;
