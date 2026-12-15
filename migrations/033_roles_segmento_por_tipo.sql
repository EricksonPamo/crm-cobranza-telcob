-- Roles en el segmento segun el tipo de usuario:
--   Asesor     -> Asesor o Apoyo
--   Supervisor -> Supervisor o Jefatura

ALTER TABLE usuario_segmento DROP CONSTRAINT ck_usuario_segmento_rol;
ALTER TABLE usuario_segmento ADD CONSTRAINT ck_usuario_segmento_rol
    CHECK (rolsegmento IN ('Asesor', 'Apoyo', 'Supervisor', 'Jefatura'));
