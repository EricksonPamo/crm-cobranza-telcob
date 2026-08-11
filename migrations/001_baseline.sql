-- =====================================================
-- 001_baseline.sql
--
-- Estado consolidado del esquema tras las migraciones historicas
-- 002 (cargue bigint), 003 (personas unificada) y 004 (setup local).
-- Sustituye a database-setup.sql, que estaba obsoleto (definia 9 de 28
-- tablas) y a los tres archivos ahora en migrations/_archivo/.
--
-- Solo esquema. Los datos iniciales viven en seeds/.
-- =====================================================

-- =====================================================
-- TABLA: perfiles_usuario
-- =====================================================
CREATE TABLE perfiles_usuario (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    nombre_completo VARCHAR(100) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    tipo_usuario VARCHAR(20) NOT NULL CHECK (tipo_usuario IN ('Administrador', 'Supervisor', 'Cobrador', 'Analista', 'Contador')),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
    ultimo_acceso TIMESTAMP WITH TIME ZONE,
    fecha_creacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    fecha_actualizacion TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_perfiles_usuario_tipo ON perfiles_usuario(tipo_usuario);
CREATE INDEX idx_perfiles_usuario_estado ON perfiles_usuario(estado);
CREATE INDEX idx_perfiles_usuario_email ON perfiles_usuario(email);
CREATE INDEX idx_perfiles_usuario_username ON perfiles_usuario(username);

-- =====================================================
-- TABLA: empresas
-- =====================================================
CREATE TABLE empresas (
    idempresa UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    razonsocial VARCHAR(200) NOT NULL,
    ruc VARCHAR(20) UNIQUE NOT NULL,
    telefono VARCHAR(20),
    direccion TEXT,
    email VARCHAR(100),
    descripcion TEXT,
    logo TEXT,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_empresas_ruc ON empresas(ruc);
CREATE INDEX idx_empresas_estado ON empresas(estado);
CREATE INDEX idx_empresas_razonsocial ON empresas(razonsocial);
CREATE INDEX idx_empresas_idusuario ON empresas(idusuario);

-- =====================================================
-- TABLA: productos
-- =====================================================
CREATE TABLE productos (
    idproducto UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    idempresa UUID NOT NULL REFERENCES empresas(idempresa),
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_productos_idempresa ON productos(idempresa);
CREATE INDEX idx_productos_estado ON productos(estado);
CREATE INDEX idx_productos_nombre ON productos(nombre);
CREATE INDEX idx_productos_idusuario ON productos(idusuario);

-- =====================================================
-- TABLA: bases
-- =====================================================
CREATE TABLE bases (
    idbase UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    alias VARCHAR(100),
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    idcarguegestionar BIGINT,
    maximocuotas INTEGER,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_bases_idproducto ON bases(idproducto);
CREATE INDEX idx_bases_estado ON bases(estado);
CREATE INDEX idx_bases_nombre ON bases(nombre);
CREATE INDEX idx_bases_idusuario ON bases(idusuario);
CREATE INDEX idx_bases_alias ON bases(alias);

-- =====================================================
-- TABLA: cargue_tipo
-- =====================================================
CREATE TABLE cargue_tipo (
    idtipocargue UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_cargue_tipo_nombre ON cargue_tipo(nombre);
CREATE INDEX idx_cargue_tipo_estado ON cargue_tipo(estado);
CREATE INDEX idx_cargue_tipo_idusuario ON cargue_tipo(idusuario);

-- =====================================================
-- TABLA: cargues
-- =====================================================
CREATE TABLE cargues (
    idcargue BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
    idtipocargue UUID NOT NULL REFERENCES cargue_tipo(idtipocargue),
    idbase UUID NOT NULL REFERENCES bases(idbase),
    nombre VARCHAR(200) NOT NULL,
    nombrearchivo VARCHAR(500) NOT NULL,
    cantidadregistros INTEGER NOT NULL DEFAULT 0,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_cargues_idtipocargue ON cargues(idtipocargue);
CREATE INDEX idx_cargues_idbase ON cargues(idbase);
CREATE INDEX idx_cargues_estado ON cargues(estado);
CREATE INDEX idx_cargues_nombrearchivo ON cargues(nombrearchivo);
CREATE INDEX idx_cargues_idusuario ON cargues(idusuario);

-- =====================================================
-- TABLA: personas
-- =====================================================
CREATE TABLE personas (
    idpersona UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcargue BIGINT NOT NULL REFERENCES cargues(idcargue),
    tipodocumento VARCHAR(30),
    identificacion VARCHAR(50) NOT NULL,
    nombrecompleto VARCHAR(300),
    nombre VARCHAR(150),
    apellido VARCHAR(150),
    fechanacimiento DATE,
    edad INTEGER,
    correo VARCHAR(200),
    departamento VARCHAR(100),
    provincia VARCHAR(100),
    distrito VARCHAR(100),
    direccion TEXT,
    estadocivil VARCHAR(30),
    profesion VARCHAR(100),
    sueldo NUMERIC(15,2),
    cuenta VARCHAR(50),
    numerotarjeta VARCHAR(50),
    producto VARCHAR(200),
    subproducto VARCHAR(200),
    moneda VARCHAR(10),
    deudatotal NUMERIC(18,4),
    interes NUMERIC(18,4),
    cancelaciondeuda NUMERIC(18,4),
    personadatotexto1 TEXT,
    personadatotexto2 TEXT,
    personadatotexto3 TEXT,
    personadatotexto4 TEXT,
    personadatotexto5 TEXT,
    personadatotexto6 TEXT,
    personadatotexto7 TEXT,
    personadatotexto8 TEXT,
    personadatotexto9 TEXT,
    personadatotexto10 TEXT,
    personadatotexto11 TEXT,
    personadatotexto12 TEXT,
    personadatotexto13 TEXT,
    personadatotexto14 TEXT,
    personadatotexto15 TEXT,
    personadatotexto16 TEXT,
    personadatotexto17 TEXT,
    personadatotexto18 TEXT,
    personadatotexto19 TEXT,
    personadatotexto20 TEXT,
    personadatotexto21 TEXT,
    personadatotexto22 TEXT,
    personadatotexto23 TEXT,
    personadatotexto24 TEXT,
    personadatotexto25 TEXT,
    personadatotexto26 TEXT,
    personadatotexto27 TEXT,
    personadatotexto28 TEXT,
    personadatotexto29 TEXT,
    personadatotexto30 TEXT,
    personadatotexto31 TEXT,
    personadatotexto32 TEXT,
    personadatotexto33 TEXT,
    personadatotexto34 TEXT,
    personadatotexto35 TEXT,
    personadatotexto36 TEXT,
    personadatotexto37 TEXT,
    personadatotexto38 TEXT,
    personadatotexto39 TEXT,
    personadatotexto40 TEXT,
    personadatotexto41 TEXT,
    personadatotexto42 TEXT,
    personadatotexto43 TEXT,
    personadatotexto44 TEXT,
    personadatotexto45 TEXT,
    personadatotexto46 TEXT,
    personadatotexto47 TEXT,
    personadatotexto48 TEXT,
    personadatotexto49 TEXT,
    personadatotexto50 TEXT,
    personadatonumerico1 NUMERIC(18,4),
    personadatonumerico2 NUMERIC(18,4),
    personadatonumerico3 NUMERIC(18,4),
    personadatonumerico4 NUMERIC(18,4),
    personadatonumerico5 NUMERIC(18,4),
    personadatonumerico6 NUMERIC(18,4),
    personadatonumerico7 NUMERIC(18,4),
    personadatonumerico8 NUMERIC(18,4),
    personadatonumerico9 NUMERIC(18,4),
    personadatonumerico10 NUMERIC(18,4),
    personadatonumerico11 NUMERIC(18,4),
    personadatonumerico12 NUMERIC(18,4),
    personadatonumerico13 NUMERIC(18,4),
    personadatonumerico14 NUMERIC(18,4),
    personadatonumerico15 NUMERIC(18,4),
    personadatofecha1 TIMESTAMP WITH TIME ZONE,
    personadatofecha2 TIMESTAMP WITH TIME ZONE,
    personadatofecha3 TIMESTAMP WITH TIME ZONE,
    personadatofecha4 TIMESTAMP WITH TIME ZONE,
    personadatofecha5 TIMESTAMP WITH TIME ZONE,
    personadatofecha6 TIMESTAMP WITH TIME ZONE,
    personadatofecha7 TIMESTAMP WITH TIME ZONE,
    personadatofecha8 TIMESTAMP WITH TIME ZONE,
    personadatofecha9 TIMESTAMP WITH TIME ZONE,
    personadatofecha10 TIMESTAMP WITH TIME ZONE,
    personadatofecha11 TIMESTAMP WITH TIME ZONE,
    personadatofecha12 TIMESTAMP WITH TIME ZONE,
    personadatofecha13 TIMESTAMP WITH TIME ZONE,
    personadatofecha14 TIMESTAMP WITH TIME ZONE,
    personadatofecha15 TIMESTAMP WITH TIME ZONE,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_personas_idcargue ON personas(idcargue);
CREATE INDEX idx_personas_identificacion ON personas(identificacion);
CREATE INDEX idx_personas_nombrecompleto ON personas(nombrecompleto);
CREATE INDEX idx_personas_estado ON personas(estado);
CREATE INDEX idx_personas_tipodocumento ON personas(tipodocumento);
CREATE INDEX idx_personas_departamento ON personas(departamento);
CREATE INDEX idx_personas_idusuario ON personas(idusuario);
CREATE INDEX idx_personas_cuenta ON personas(cuenta);
CREATE INDEX idx_personas_producto ON personas(producto);
CREATE INDEX idx_personas_moneda ON personas(moneda);

-- =====================================================
-- TABLA: pagos
-- =====================================================
CREATE TABLE pagos (
    idpago UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcargue BIGINT NOT NULL REFERENCES cargues(idcargue),
    identificacion VARCHAR(50) NOT NULL,
    cuenta VARCHAR(50),
    producto VARCHAR(200),
    subproducto VARCHAR(200),
    fechapago DATE,
    moneda VARCHAR(10),
    montopago NUMERIC(18,4),
    pagodatotexto1 TEXT,
    pagodatotexto2 TEXT,
    pagodatotexto3 TEXT,
    pagodatotexto4 TEXT,
    pagodatotexto5 TEXT,
    pagodatotexto6 TEXT,
    pagodatotexto7 TEXT,
    pagodatotexto8 TEXT,
    pagodatotexto9 TEXT,
    pagodatotexto10 TEXT,
    pagodatonumerico1 NUMERIC(18,4),
    pagodatonumerico2 NUMERIC(18,4),
    pagodatonumerico3 NUMERIC(18,4),
    pagodatonumerico4 NUMERIC(18,4),
    pagodatonumerico5 NUMERIC(18,4),
    pagodatofecha1 TIMESTAMP WITH TIME ZONE,
    pagodatofecha2 TIMESTAMP WITH TIME ZONE,
    pagodatofecha3 TIMESTAMP WITH TIME ZONE,
    pagodatofecha4 TIMESTAMP WITH TIME ZONE,
    pagodatofecha5 TIMESTAMP WITH TIME ZONE,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_pagos_idcargue ON pagos(idcargue);
CREATE INDEX idx_pagos_identificacion ON pagos(identificacion);
CREATE INDEX idx_pagos_cuenta ON pagos(cuenta);
CREATE INDEX idx_pagos_producto ON pagos(producto);
CREATE INDEX idx_pagos_fechapago ON pagos(fechapago);
CREATE INDEX idx_pagos_estado ON pagos(estado);
CREATE INDEX idx_pagos_idusuario ON pagos(idusuario);

-- =====================================================
-- TABLA: campanas
-- =====================================================
CREATE TABLE campanas (
    idcampana UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idcargue BIGINT NOT NULL REFERENCES cargues(idcargue),
    identificacion VARCHAR(50) NOT NULL,
    cuenta VARCHAR(50),
    porcentaje NUMERIC(5,2),
    montocampana NUMERIC(18,4),
    detalle TEXT,
    campanadatotexto1 TEXT,
    campanadatotexto2 TEXT,
    campanadatotexto3 TEXT,
    campanadatotexto4 TEXT,
    campanadatotexto5 TEXT,
    campanadatonumerico1 NUMERIC(18,4),
    campanadatonumerico2 NUMERIC(18,4),
    campanadatonumerico3 NUMERIC(18,4),
    campanadatonumerico4 NUMERIC(18,4),
    campanadatonumerico5 NUMERIC(18,4),
    campanadatofecha1 TIMESTAMP WITH TIME ZONE,
    campanadatofecha2 TIMESTAMP WITH TIME ZONE,
    campanadatofecha3 TIMESTAMP WITH TIME ZONE,
    campanadatofecha4 TIMESTAMP WITH TIME ZONE,
    campanadatofecha5 TIMESTAMP WITH TIME ZONE,
    fechacreacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuario UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_campanas_idcargue ON campanas(idcargue);
CREATE INDEX idx_campanas_identificacion ON campanas(identificacion);
CREATE INDEX idx_campanas_cuenta ON campanas(cuenta);
CREATE INDEX idx_campanas_estado ON campanas(estado);
CREATE INDEX idx_campanas_idusuario ON campanas(idusuario);

-- =====================================================
-- TABLA: tabla (definición de tablas del sistema)
-- =====================================================
CREATE TABLE tabla (
    idtabla UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    fecha_creacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuariocrea UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

-- =====================================================
-- TABLA: dato_tipo (tipos de dato para las columnas)
-- =====================================================
CREATE TABLE dato_tipo (
    idtipodato UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nombre VARCHAR(200) NOT NULL,
    fecha_creacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuariocrea UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

-- =====================================================
-- TABLA: tabla_columna (columnas de cada tabla por tipo de cargue)
-- =====================================================
CREATE TABLE tabla_columna (
    idhomologacion UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idtipocargue UUID NOT NULL REFERENCES cargue_tipo(idtipocargue),
    idtabla UUID NOT NULL REFERENCES tabla(idtabla),
    nombrecolumna VARCHAR(200) NOT NULL,
    idtipodato UUID NOT NULL REFERENCES dato_tipo(idtipodato),
    esobligatorio BOOLEAN NOT NULL DEFAULT false,
    esfiltro BOOLEAN NOT NULL DEFAULT false,
    fecha_creacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuariocrea UUID NOT NULL REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

-- =====================================================
-- TABLA: producto_homologacion (mapeo de campos CSV a columnas BD)
-- =====================================================
CREATE TABLE producto_homologacion (
    idproducto UUID NOT NULL REFERENCES productos(idproducto),
    idhomologacion UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idtipocargue UUID NOT NULL REFERENCES cargue_tipo(idtipocargue),
    idtabla UUID NOT NULL REFERENCES tabla(idtabla),
    nombrecolumna VARCHAR(200) NOT NULL,
    tipodato UUID NOT NULL REFERENCES dato_tipo(idtipodato),
    obligatorio BOOLEAN NOT NULL DEFAULT false,
    filtro BOOLEAN NOT NULL DEFAULT false,
    nombrecampoorigen VARCHAR(200),
    nombrealiasorigen VARCHAR(200),
    fecha_creacion TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    idusuariocrea UUID NOT NULL REFERENCES perfiles_usuario(id),
    fechamodificacion TIMESTAMP WITH TIME ZONE,
    idusuariomod UUID REFERENCES perfiles_usuario(id),
    estado VARCHAR(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo'))
);

CREATE INDEX idx_producto_homologacion_producto ON producto_homologacion(idproducto);
CREATE INDEX idx_producto_homologacion_tipocargue ON producto_homologacion(idtipocargue);
CREATE INDEX idx_producto_homologacion_estado ON producto_homologacion(estado);

-- =====================================================
-- FUNCIONES Y TRIGGERS
-- =====================================================
CREATE OR REPLACE FUNCTION actualizar_fecha_actualizacion()
RETURNS TRIGGER AS $$
BEGIN
    NEW.fecha_actualizacion = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_actualizar_perfiles_usuario
    BEFORE UPDATE ON perfiles_usuario
    FOR EACH ROW
    EXECUTE FUNCTION actualizar_fecha_actualizacion();
