-- El tipo de tipificacion "No contacto" cambia su codigo de NOC a NC.
-- Se actualiza el catalogo, la copia del codigo en las gestiones y en el
-- resumen por telefono, y la funcion del trigger que suma los contadores.
-- Las columnas de contadores (noc, no_contactos) conservan su nombre.

UPDATE tipificacion_tipo SET codtipotipificacion = 'NC' WHERE codtipotipificacion = 'NOC';
UPDATE gestion SET codtipotipificacion = 'NC' WHERE codtipotipificacion = 'NOC';
UPDATE gestion_telefono_resumen SET codtipo_ultima = 'NC' WHERE codtipo_ultima = 'NOC';
UPDATE gestion_telefono_resumen SET codtipo_mejor = 'NC' WHERE codtipo_mejor = 'NOC';

DO $$
DECLARE
    f record;
BEGIN
    FOR f IN
        SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosrc LIKE '%''NOC''%'
    LOOP
        EXECUTE replace(pg_get_functiondef(f.oid), '''NOC''', '''NC''');
    END LOOP;
END $$;

COMMENT ON COLUMN gestion.codtipotipificacion IS
    'Copia de tipificacion_tipo.codtipotipificacion (CD/CI/NC/PP/CV/PA/PAG). Evita un join en el filtro "Tipo Contacto".';
