-- Rol que desempena el usuario en el segmento asignado.
-- Se pueden asignar a un segmento los Asesores y los Supervisores; a cada
-- asignacion se le etiqueta el rol: Asesor, Supervisor o Jefatura.

ALTER TABLE usuario_segmento ADD COLUMN rolsegmento VARCHAR(20);

UPDATE usuario_segmento us
SET rolsegmento = CASE WHEN pu.tipo_usuario = 'Supervisor' THEN 'Supervisor' ELSE 'Asesor' END
FROM perfiles_usuario pu
WHERE pu.id = us.idusuario;

ALTER TABLE usuario_segmento ALTER COLUMN rolsegmento SET NOT NULL;
ALTER TABLE usuario_segmento ADD CONSTRAINT ck_usuario_segmento_rol
    CHECK (rolsegmento IN ('Asesor', 'Supervisor', 'Jefatura'));
