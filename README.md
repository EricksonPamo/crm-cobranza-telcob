# CRM Cobranza telcob

CRM de cobranza para call center. React + Vite en el cliente, Express + PostgreSQL en el servidor.

El diseño original está en [Figma](https://www.figma.com/design/JF8sjvU0Jd3hxwgGPqvNLu/CRM-Cobranza-telcob).

## Puesta en marcha

```bash
npm install
cp .env.example .env     # y ajusta DATABASE_URL
createdb telcob
npm run migrate          # crea el esquema
npm run seed             # carga los catálogos iniciales
npm run dev:all          # levanta API (3001) + cliente (5173)
```

`npm run dev` levanta solo el cliente; sin `npm run server` el proxy `/api` de
`vite.config.ts` no tiene a quién apuntar y toda la app falla.

## Scripts

| Script | Qué hace |
|---|---|
| `npm run dev:all` | API Express + cliente Vite en paralelo |
| `npm run dev` | Solo el cliente Vite |
| `npm run server` | Solo el API Express |
| `npm run build` | Build de producción del cliente |
| `npm run migrate` | Aplica las migraciones pendientes |
| `npm run migrate:status` | Muestra qué migraciones están aplicadas |
| `npm run seed` | Carga los datos iniciales (idempotente) |
| `npm run smoke` | Prueba de humo del API: sesión, roles y regresión de endpoints |
| `npm run flujo` | Recorre el ciclo completo de un agente y valida las reglas de negocio |
| `npm run carga` | Prueba de carga con 200 agentes concurrentes |
| `npm run datos-prueba -- --confirmar` | **Borra toda la base** y carga datos simulados coherentes (ver `docs/datos-prueba.md`) |

Las tres pruebas necesitan el API levantado (`npm run server`) y los usuarios de
`seeds/003_passwords_dev.sql`. `npm run flujo` deja datos: úsala en desarrollo.

Para vaciar los datos de operación y cargue conservando la configuración:

```bash
psql -d telcob -f scripts/limpiar-operacion.sql
```

## Documentación

- [docs/modelo-datos.md](docs/modelo-datos.md) — las tres capas del esquema, por qué
  existe `cuenta_gestion`, rollups, particionado y las reglas de negocio que garantiza
  la base.
- [docs/api.md](docs/api.md) — endpoints, autenticación, paginación keyset y variables
  de entorno.

## Base de datos

El esquema se construye **solo** con el runner de migraciones. `migrations/`
se lee en orden alfabético y cada archivo se aplica una única vez, dentro de
una transacción, registrándose en la tabla `schema_migrations`.

- `migrations/001_baseline.sql` — estado consolidado del esquema base.
- `migrations/0NN_*.sql` — cambios incrementales.
- `seeds/*.sql` — datos iniciales, idempotentes, fuera del control de migraciones.
- `migrations/_archivo/` — histórico, ya no se ejecuta ([por qué](migrations/_archivo/README.md)).

Para marcar migraciones como aplicadas en una base que ya tiene el esquema
puesto a mano, sin ejecutarlas:

```bash
npm run migrate -- --baseline 015_tipificacion
```

Nunca edites una migración ya aplicada: el runner compara checksums y aborta.
Crea una migración nueva.
