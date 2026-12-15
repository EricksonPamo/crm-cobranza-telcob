-- El tipo de tipificacion "Pago" cambia su codigo de PAG a PG.
-- Se actualiza el catalogo y la copia del codigo en las gestiones y en el
-- resumen por telefono. Ninguna funcion de la base usa este codigo.

UPDATE tipificacion_tipo SET codtipotipificacion = 'PG' WHERE codtipotipificacion = 'PAG';
UPDATE gestion SET codtipotipificacion = 'PG' WHERE codtipotipificacion = 'PAG';
UPDATE gestion_telefono_resumen SET codtipo_ultima = 'PG' WHERE codtipo_ultima = 'PAG';
UPDATE gestion_telefono_resumen SET codtipo_mejor = 'PG' WHERE codtipo_mejor = 'PAG';

COMMENT ON COLUMN gestion.codtipotipificacion IS
    'Copia de tipificacion_tipo.codtipotipificacion (CD/CI/NC/PP/CV/PA/PG). Evita un join en el filtro "Tipo Contacto".';
