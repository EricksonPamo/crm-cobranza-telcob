-- =====================================================
-- seeds/003_passwords_dev.sql
--
-- SOLO PARA DESARROLLO.
--
-- Los seeds originales traian password_hash = '$2a$10$YourBcryptHashHere',
-- un literal de plantilla que no es un hash bcrypt valido: con la
-- autenticacion real, ninguno de los tres usuarios podria entrar.
--
-- Aqui se les pone un hash bcrypt real de la contrasena:
--
--     telcob2026
--
-- NO apliques este archivo en produccion. Para produccion, crea los usuarios
-- con POST /api/usuarios (que hashea la contrasena en el servidor) o cambiala
-- con PUT /api/usuarios/:id/password.
-- =====================================================

UPDATE perfiles_usuario
SET password_hash = '$2b$10$ATSbfh8fI1jifILDhMM50O5KktdJF5qnhk9yp2pHqEtRIkz3cekGG'
WHERE username IN ('admin', 'supervisor', 'cobrador1')
  AND password_hash = '$2a$10$YourBcryptHashHere';
