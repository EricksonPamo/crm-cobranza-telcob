-- El tipo de usuario Contador no existe en la operacion: se elimina.
-- Los usuarios que lo tenian pasan a Analista y conservan sus accesos.

UPDATE perfiles_usuario SET tipo_usuario = 'Analista' WHERE tipo_usuario = 'Contador';
UPDATE acuerdo_ciclo SET tipousuario = 'Analista' WHERE tipousuario = 'Contador';
UPDATE producto_permiso SET tipousuario = 'Analista' WHERE tipousuario = 'Contador';

ALTER TABLE perfiles_usuario DROP CONSTRAINT perfiles_usuario_tipo_usuario_check;
ALTER TABLE perfiles_usuario ADD CONSTRAINT perfiles_usuario_tipo_usuario_check
    CHECK (tipo_usuario IN ('Administrador', 'Supervisor', 'Cobrador', 'Analista'));

ALTER TABLE acuerdo_ciclo DROP CONSTRAINT acuerdo_ciclo_tipousuario_check;
ALTER TABLE acuerdo_ciclo ADD CONSTRAINT acuerdo_ciclo_tipousuario_check
    CHECK (tipousuario IN ('Administrador', 'Supervisor', 'Cobrador', 'Analista'));

ALTER TABLE producto_permiso DROP CONSTRAINT producto_permiso_tipousuario_check;
ALTER TABLE producto_permiso ADD CONSTRAINT producto_permiso_tipousuario_check
    CHECK (tipousuario IN ('Administrador', 'Supervisor', 'Cobrador', 'Analista'));
