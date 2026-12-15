# API

Express 5 sobre `/api`. Todo devuelve JSON.

## Autenticación

Sesión con **JWT en cookie httpOnly** (`telcob_sesion`). El cliente no toca el token:
`credentials: 'include'` en `src/app/lib/db.ts` basta.

```
POST   /api/login              { username, password }  → perfil + cookie
POST   /api/logout
GET    /api/me                 perfil de la sesión vigente
POST   /api/cambiar-password   { passwordActual, passwordNueva }
```

Salvo `/api/test-connection` y `/api/login`, **todo exige sesión**. Cada ruta declara
además qué perfiles la pueden usar:

| Grupo | Perfiles |
|---|---|
| `soloAdmin` | Administrador |
| `administracion` | Administrador, Supervisor |
| `operacion` | Administrador, Supervisor, Asesor |
| `lectura` | los cinco |

`idusuario` e `idusuariomod` se toman **de la sesión**, nunca del cuerpo de la
petición. Si el cliente los envía, se ignoran.

## Paginación

Los listados de volumen usan paginación **keyset**, no `OFFSET`: con millones de
filas, `OFFSET` obliga a leer y descartar todo lo anterior, así que el coste crece
con el número de página.

```json
{ "datos": [ … ], "cursor": "eyJmZWNoYWdlc3Rpb24iOiIyMDI2…" }
```

Se pasa el `cursor` recibido en la siguiente petición. `cursor: null` = no hay más.
`limit` por defecto 50, máximo 500.

Las búsquedas de gran volumen (`/gestiones`, `/cuentas`, `/cuotas`, `/agenda`)
**exigen al menos un filtro**. Sin él la consulta recorrería la tabla entera. La UI ya
obliga a pulsar "Buscar" antes de mostrar nada, así que no cambia lo que ve el usuario.

## Endpoints

### Configuración

```
GET    /api/empresas                 POST/PUT/DELETE  (admin)
GET    /api/productos                POST/PUT/DELETE  (admin)
GET    /api/bases                    POST/PUT/DELETE  (admin+supervisor)
PUT    /api/bases/:id/cargue-gestionar
GET    /api/usuarios                 POST/PUT/DELETE  (admin)  ?estado=activo|inactivo
PUT    /api/usuarios/:id/password    reseteo por administrador
GET    /api/productos/:id/config     PUT  cronómetro de la Ficha, fichas abiertas,
                                     reprogramación, metas, tipos y permisos finos
```

`DELETE /api/usuarios/:id` desactiva (el usuario conserva su historial de gestiones).
Usuario y email son únicos; el teléfono, si viene, tiene 9 dígitos.

Catálogos de solo lectura: `/cargue-tipos`, `/origenes`, `/retiro-tipos`, `/tablas`,
`/dato-tipos`, `/ficha-tipo-dato`, `/ficha-segmento`, `/vinculos`, `/razon-nopago`,
`/canal-comunicacion`, `/tipificacion-tipo`.

### Plantilla y cargue

```
GET    /api/tabla-columna/:idtipocargue
GET    /api/producto-homologacion            ?idproducto&idtipocargue&estado
POST   /api/producto-homologacion/batch      un solo INSERT ... UNNEST
PUT    /api/producto-homologacion/:idproducto/:idhomologacion
DELETE /api/producto-homologacion/:idproducto/:idhomologacion

GET    /api/cargues/:idproducto
GET    /api/cargues/by-base/:idbase
POST   /api/cargues
PUT    /api/cargues/inactivate
PUT    /api/cargues/:idcargue/estado
POST   /api/cargues/:idcargue/sincronizar    personas → cuenta_gestion

POST   /api/personas/batch                   transaccional, UNNEST
POST   /api/pagos/batch
POST   /api/campanas/batch
GET    /api/personas/by-cargue/:idcargue     paginado
POST   /api/telefonos/preview  ·  /api/telefonos/upload
POST   /api/retiros/preview    ·  /api/retiros/upload
```

### Tipificación

```
GET    /api/tipificacion                     POST / PUT / DELETE
GET    /api/tipificacion/producto/:idproducto   ?inactivas=1 (pantalla de configuración)
POST   /api/tipificacion/import              CSV
GET    /api/tipificacion-razonnopago/:id     POST
GET    /api/tipificacion-vinculo/:id         POST
GET    /api/tipificacion-config/:id          PUT
GET    /api/acuerdo-ciclo/:idtipificacion    POST / DELETE
```

> `PUT`/`DELETE` de tipificación y los endpoints de configuración y ciclo son nuevos.
> Antes esas acciones solo escribían en `localStorage`, así que lo que configuraba un
> supervisor no lo veía nadie más.

### Cobranza

```
GET    /api/cuentas              ?idproducto&identificacion&cuenta&nombre&idbase&idusuario
GET    /api/cuentas/:idcuenta
GET    /api/ficha/:idcuenta      cuenta + persona + cuentas del deudor + campañas +
                                 acuerdos vigentes + pagos + retiros + historial
POST   /api/ficha/:idcuenta/bloqueo    409 si otro agente la tiene abierta
PUT    /api/ficha/:idcuenta/bloqueo    renueva
DELETE /api/ficha/:idcuenta/bloqueo

GET    /api/gestiones            ?idproducto&identificacion&cuenta&nombre&telefono&
                                  idtipificacion&codtipo&idusuario&desde&hasta&destacado
GET    /api/gestiones/cuenta/:idcuenta
GET    /api/gestiones/telefonos/:idcuenta   resumen CD/CI/NC + teléfonos sin gestión
POST   /api/gestiones

GET    /api/acuerdos      ·  GET /api/preacuerdos
GET    /api/acuerdos/:idacuerdo         acuerdo + cuotas + adjuntos + historial
POST   /api/acuerdos                    crea acuerdo y cuotas en una transacción
PUT    /api/acuerdos/:idacuerdo/estado  valida contra acuerdo_ciclo

GET    /api/cuotas               ?desde&hasta&idproducto&estadocuota&idacuerdo
POST   /api/cuotas/:idcuota/pagos
POST   /api/cuotas/:idcuota/reprogramar

GET    /api/agenda               POST / PUT
POST   /api/cola/siguiente       FOR UPDATE SKIP LOCKED
POST   /api/cola/:idcola/liberar
POST   /api/cola/cargar
POST   /api/asignaciones         asignación masiva de cartera
GET    /api/dashboard/resumen    lee el rollup, no escanea gestion
```

### Implementaciones

```
GET    /api/indicadores          ?desde&hasta&idusuario|todos&idproducto&idbase  (máx. 93 días)
GET    /api/indicadores/hora     ?dia&...            detalle por hora de un día
GET    /api/resultados           ?idbase&agrupar=segmento|agente

GET    /api/segmentos            POST / PUT            catálogo (admin+supervisor)
GET    /api/cartera-segmento/resumen   ?idbase
GET    /api/cartera-segmento     ?idbase&idsegmento&identificacion   paginado
POST   /api/cartera-segmento/cargar    { idbase, filas:[{identificacion, segmento}], crearSegmentos }
DELETE /api/cartera-segmento/lote/:lote          revierte una carga
DELETE /api/cartera-segmento/:id
GET    /api/usuario-segmento                     usuarios con su segmento vigente
GET    /api/usuario-segmento/:idusuario/historial
PUT    /api/usuario-segmento/:idusuario          { idsegmento|null, motivo }

GET    /api/tareas               ?idproducto&idbase&anuladas=1   (Asesor: solo las suyas)
GET    /api/tareas/:id           tarea + identificaciones con su avance
POST   /api/tareas               { idproducto, idbase, nombre, fechainicio, fechafin,
                                   usuarios[], identificaciones[] }
PUT    /api/tareas/:id           nombre, descripción, ventana, usuarios, estado
POST   /api/tareas/:id/identificaciones
DELETE /api/tareas/:id/identificaciones/:identificacion
GET    /api/tareas/:id/gestiones/:identificacion   gestiones de la identificación en la ventana
GET    /api/tareas/:id/indicadores   totales (CD, CI, NC, PP, CV, PA, PG) y fila por usuario asignado
GET    /api/tareas?mias=1        tareas activas asignadas al usuario (módulo Tareas)
GET    /api/tareas/:id/progreso  avance de la tarea para quien la gestiona
POST   /api/tareas/:id/siguiente { actual? }  siguiente cliente pendiente y bloqueo de su Ficha
```

El avance, el detalle y los indicadores de una tarea solo cuentan las gestiones
hechas por sus usuarios asignados dentro de la ventana de la tarea.
La creación y administración de tareas está en Configuración > Tareas; el módulo
Tareas es la ejecución: cada usuario asignado pide el siguiente cliente con
`/siguiente`, que nunca entrega un cliente ya gestionado en la tarea ni uno que
otro usuario tiene abierto (bloqueo de la Ficha de cualquiera de sus cuentas).

Definiciones de los indicadores: **CEF** (contacto efectivo) = CD, PP, CV, PA o PG;
**TRE** = contacto con tercero (CI); **NC** = no contacto; **PDP** = acuerdos y
pre-acuerdos creados por el agente. *Pagos confirmados* son los registrados en las
cuotas; *recaudo* son los pagos del cargue del banco sobre cuentas con acuerdo del
agente. Las metas son las diarias del producto (`producto_config`) multiplicadas
por los días transcurridos del periodo (y por agente si se ven todos). El
cumplimiento del PDP por hora agrupa las cuotas que vencen ese día según la hora
en que se negociaron.

Las identificaciones de una carga de segmentación o de una tarea se validan contra
la base: las que no están se informan y no se cargan.

### Reportes personalizados

```
GET    /api/reportes                      admin: todos; resto: los asignados y activos
GET    /api/reportes/:id                  definición y opciones de sus listas
                                          (sentencia, motivo y usuarios solo para admin)
GET    /api/reportes/:id/versiones        (admin)
POST   /api/reportes                      (admin) { nombre, descripcion, motivo, tipo_origen,
                                          sentencia, limite_filas, parametros[], usuarios[] }
PUT    /api/reportes/:id                  (admin) + motivo_cambio si cambia la definición
PUT    /api/reportes/:id/estado           (admin) { estado }
POST   /api/reportes/probar               (admin) definición + valores: primeras 20 filas
POST   /api/reportes/:id/vista-previa     { valores }  primeras 100 filas
POST   /api/reportes/:id/exportar         { valores }  text/csv (; y BOM), cabeceras
                                          X-Reporte-Registros, X-Reporte-Truncado
```

Las consultas corren con el rol de solo lectura `crm_reportes` y cada ejecución
queda en `reporte_ejecucion`. Ver [reportes.md](reportes.md).

## Errores

```json
{ "error": "mensaje legible", "detalle": { … } }
```

Los mensajes crudos de Postgres no salen al cliente: filtraban nombres de tablas,
columnas y constraints. Se traducen a códigos con sentido:

| Situación | HTTP |
|---|---|
| Sin sesión / sesión expirada | 401 |
| Perfil sin permiso | 403 |
| Violación de unicidad, conflicto de negocio, ficha ocupada | 409 |
| Validación, JSON malformado, cursor inválido | 400 |
| `statement_timeout` | 503 |

En el cliente, `ApiError` (`src/app/lib/db.ts`) expone `status` y `detalle`.

## Estructura del servidor

```
server/
  index.js              helmet, cors, cookies, rate limit, cierre ordenado
  config.js             configuración desde entorno, con valores por defecto
  db.js                 pool configurado + enTransaccion()
  lib/http.js           HttpError, asyncHandler, traducción de errores
  lib/sql.js            UNNEST, lotes, paginación keyset, Filtros
  middleware/auth.js    requireAuth, requireRole, firma de token
  routes/               index, auth, usuarios, configuracion, catalogos,
                        plantilla, cargues, telefonos, tipificacion,
                        cuentas, gestiones, acuerdos, operacion
```

Antes eran 1502 líneas planas en un solo archivo, con 68 bloques `try/catch`
idénticos.

## Variables de entorno

| Variable | Por defecto | Nota |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/telcob` | |
| `API_PORT` | 3001 | Tiene prioridad sobre `PORT` |
| `JWT_SECRET` | — | **Obligatorio en producción.** `openssl rand -hex 32` |
| `CORS_ORIGINS` | `http://localhost:5173,http://localhost:4173` | Lista separada por comas |
| `COOKIE_SECURE` | `true` en producción | |
| `DB_POOL_MAX` | 25 | Por proceso Node |
| `DB_STATEMENT_TIMEOUT_MS` | 15000 | |
| `PAGE_SIZE_DEFAULT` / `PAGE_SIZE_MAX` | 50 / 500 | |
| `CARGUE_BATCH_ROWS` | 500 | Filas por sentencia en las cargas masivas |
| `RATE_LIMIT_PER_SESSION` | 600 | Peticiones/min **por agente** |
| `RATE_LIMIT_PER_IP` | 5000 | Peticiones/min por IP sin sesión |
| `LOGIN_MAX_PER_USER` | 10 | Intentos de login por usuario y ventana |
| `LOGIN_MAX_PER_IP` | 2000 | Tope de abuso por IP |
| `LOGIN_WINDOW_MS` | 900000 | Ventana de los límites de login |

## Límites de peticiones

Se cuentan **por sesión**, no por IP, y el login **por usuario**. Un call center
tiene a sus 200 agentes detrás de una sola IP pública: medido, un límite por IP de
600/min lo agotaban entre todos en menos de tres segundos, y el de login dejaba
fuera a la planta entera al entrar el turno.

El límite por IP sigue existiendo, pero holgado, solo como freno de abuso.
