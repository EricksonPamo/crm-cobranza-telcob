# Migraciones archivadas

Estos archivos ya no los ejecuta el runner (`scripts/migrate.mjs` solo lee
`migrations/*.sql`, no los subdirectorios). Se conservan como referencia
histórica.

| Archivo | Por qué se archivó |
|---|---|
| `database-setup.sql` | Obsoleto: definía 9 de las 28 tablas reales. Sustituido por `migrations/001_baseline.sql`. |
| `002_cargue_bigint.sql` | Consolidado en `001_baseline.sql`. Además tenía un error de sintaxis en la línea 84 (`CREATE INDEX … ON personas.estado;`, sin paréntesis) que abortaba la migración a medio camino. |
| `003_personas_unificada.sql` | Consolidado en `001_baseline.sql`. |
| `004_local_setup.sql` | Su esquema es `001_baseline.sql`; sus datos, `seeds/001_catalogos.sql`. |
| `004_seed_data.sql` | Duplicaba los mismos 253 INSERT de `004_local_setup.sql` con otro formato de fecha. Se conservó esta versión (fechas ISO) en `seeds/001_catalogos.sql`. |

## Bases que ya existen

Si una base ya tiene el esquema aplicado a mano y no quieres que el runner
intente recrearlo, márcalo como aplicado sin ejecutarlo:

```bash
npm run migrate -- --baseline 015_tipificacion
```
