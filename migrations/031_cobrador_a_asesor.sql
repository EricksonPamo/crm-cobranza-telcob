-- El tipo de usuario Cobrador pasa a llamarse Asesor.

ALTER TABLE perfiles_usuario DROP CONSTRAINT perfiles_usuario_tipo_usuario_check;
ALTER TABLE acuerdo_ciclo DROP CONSTRAINT acuerdo_ciclo_tipousuario_check;
ALTER TABLE producto_permiso DROP CONSTRAINT producto_permiso_tipousuario_check;

UPDATE perfiles_usuario SET tipo_usuario = 'Asesor' WHERE tipo_usuario = 'Cobrador';
UPDATE acuerdo_ciclo SET tipousuario = 'Asesor' WHERE tipousuario = 'Cobrador';
UPDATE producto_permiso SET tipousuario = 'Asesor' WHERE tipousuario = 'Cobrador';

ALTER TABLE perfiles_usuario ADD CONSTRAINT perfiles_usuario_tipo_usuario_check
    CHECK (tipo_usuario IN ('Administrador', 'Supervisor', 'Asesor', 'Analista'));
ALTER TABLE acuerdo_ciclo ADD CONSTRAINT acuerdo_ciclo_tipousuario_check
    CHECK (tipousuario IN ('Administrador', 'Supervisor', 'Asesor', 'Analista'));
ALTER TABLE producto_permiso ADD CONSTRAINT producto_permiso_tipousuario_check
    CHECK (tipousuario IN ('Administrador', 'Supervisor', 'Asesor', 'Analista'));
