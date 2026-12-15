-- La pantalla de Usuarios muestra y edita el telefono del usuario, pero
-- perfiles_usuario no lo guardaba (solo vivia en localStorage).
ALTER TABLE perfiles_usuario ADD COLUMN IF NOT EXISTS telefono VARCHAR(20);
