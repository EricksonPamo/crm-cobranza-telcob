# Modelo de datos

CRM de cobranza para call center. PostgreSQL 17, 46 tablas repartidas en tres capas.

## Las tres capas

```mermaid
flowchart TB
    subgraph CONFIG["Configuración — qué se gestiona"]
        empresas --> productos --> bases --> cargues
        cargue_tipo --> cargues
        tabla --> tabla_columna
        dato_tipo --> tabla_columna
        productos -.-> producto_homologacion
        tabla_columna -.-> producto_homologacion
        ficha_tipo_dato --> ficha_segmento --> producto_homologacion
    end

    subgraph CARGA["Carga cruda — una fila por archivo importado"]
        cargues --> personas
        cargues --> pagos
        cargues --> campanas
        cargues --> telefonos
        cargues --> retiro
        origen --> telefonos --> personas_telefono
        retiro_tipo --> retiro
    end

    subgraph OPERACION["Operación — lo que hacen los 200 agentes"]
        cuenta_gestion --> gestion
        cuenta_gestion --> acuerdo --> acuerdo_cuota --> cuota_pago
        acuerdo --> acuerdo_adjunto
        acuerdo --> acuerdo_estado_historial
        cuenta_gestion --> agenda
        cuenta_gestion --> asignacion
        cuenta_gestion --> cola_gestion
        cuenta_gestion --> ficha_bloqueo
        gestion --> gestion_telefono_resumen
        gestion --> metrica_agente_dia
        llamada -.-> gestion
    end

    subgraph TIPIF["Tipificación — el catálogo de resultados de gestión"]
        canal_comunicacion --> tipificacion
        tipificacion_tipo --> tipificacion
        tipificacion --> tipificacion_razonnopago
        razon_nopago --> tipificacion_razonnopago
        tipificacion --> tipificacion_vinculo
        vinculo --> tipificacion_vinculo
        tipificacion --> tipificacion_config
        tipificacion --> acuerdo_ciclo
        productos --> producto_tipificacion
    end

    personas -->|sp_sincronizar_cuentas| cuenta_gestion
    pagos -->|sp_sincronizar_pagos| cuenta_gestion
    tipificacion --> gestion
```

## Por qué existe `cuenta_gestion`

`personas` es una tabla **por cargue**: cada archivo nuevo reinserta al mismo deudor
con otro `idpersona`. Si una gestión apuntara a `personas.idpersona`, la referencia
moriría en el siguiente cargue.

`cuenta_gestion` es la espina dorsal estable, con clave natural
`(idproducto, identificacion, cuenta)`. Se hace *upsert* al cerrar cada cargue con
`sp_sincronizar_cuentas(idcargue)`. Todo lo operativo cuelga de ella.

`personas` no se modificó: sigue siendo la capa de carga cruda con sus 50 columnas
de texto, 15 numéricas y 15 de fecha genéricas, mapeadas por `producto_homologacion`.
Es la que alimenta los campos dinámicos de la ficha.

> Un deudor con tres obligaciones son **tres filas** en `personas` y **tres cuentas**
> en `cuenta_gestion`, todas con la misma `identificacion`.

## Rollups: cómo se cumplen los 2 segundos

Tres tablas llevan valores precalculados que las pantallas leen directamente en vez
de agregarlos en tiempo de lectura. Los mantiene el trigger `trg_gestion_rollups`
(`AFTER INSERT ON gestion`).

| Tabla | Qué precalcula | Qué pantalla evita escanear |
|---|---|---|
| `cuenta_gestion` | `total_gestiones`, última y mejor gestión, acuerdo vigente, último pago | Clientes, cabecera de la Ficha |
| `gestion_telefono_resumen` | contadores CD/CI/NC/INV y mejor/última gestión **por teléfono** | panel Teléfonos de la Ficha |
| `metrica_agente_dia` | gestiones, contactos y acuerdos por `(fecha, agente, producto)` | Dashboard |

Sin ellos, abrir una ficha exigiría agregar sobre decenas de millones de filas de
`gestion` en cada apertura, 200 veces en paralelo.

En una recarga masiva (ver `scripts/dataset-sintetico.sql`) el trigger se desactiva
y los rollups se recalculan en bloque; dispararlo fila a fila tardaría horas.

## Particionado

`gestion` y `llamada` están particionadas por rango mensual. Las consultas por rango
de fecha tocan una o dos particiones en vez de la tabla completa.

```sql
SELECT asegurar_particiones(1, 6);   -- idempotente, pensada para un job mensual
```

Ambas tienen una partición `DEFAULT` como red de seguridad: una fila fuera de rango
cae ahí en vez de fallar el INSERT. Debería mantenerse vacía.

## Desnormalización deliberada

`gestion` repite `idproducto`, `identificacion`, `cuenta`, `peso` y
`codtipotipificacion`, que ya están en `cuenta_gestion` y `tipificacion`.

No es un descuido: la pantalla de Gestiones filtra por producto + identificación +
nombre + teléfono + tipificación + fecha + agente **a la vez**. Resolver cada filtro
con un join sobre decenas de millones de filas impide cumplir el presupuesto de 2 s.
Lo mismo en `acuerdo`, que repite los datos que muestran los listados de
Pre-Acuerdos, Acuerdos y Cuotas.

El cliente nunca envía estos campos: el servidor los resuelve a partir de `idcuenta`
e `idtipificacion` al registrar la gestión.

## Convención de estados

Se respeta la del esquema original: la columna `estado` es **siempre** el borrado
lógico (`activo` / `inactivo`). Los estados de negocio van en columnas propias:

| Tabla | Columna | Valores |
|---|---|---|
| `acuerdo` | `estadoacuerdo` | Creado, Aprobado, Aprobado por Excepcion, Aprobado Interno, No Aprobado, Cumplido, Incumplido, Eliminado |
| `acuerdo_cuota` | `estadocuota` | Pendiente, Parcial, Pagado, Vencida, Reprogramada, Anulada |
| `agenda` | `estadoagenda` | pendiente, completado, cancelado |
| `cola_gestion` | `estadocola` | pendiente, reservado, gestionado, descartado |

## Reglas de negocio en la base

Estas reglas no dependen de que el cliente las respete:

| Regla | Cómo se garantiza |
|---|---|
| Una sola cuenta por `(producto, identificación, cuenta)` | `uq_cuenta_gestion_natural` |
| Un solo acuerdo vivo por cuenta | índice único parcial `uq_acuerdo_vigente_por_cuenta` |
| Máximo dos reprogramaciones por cuota | `CHECK (numeroreprogramacion BETWEEN 0 AND 2)` |
| Solo se paga si las cuotas anteriores están saldadas | validación en `POST /api/cuotas/:id/pagos` |
| La suma de las cuotas cuadra con el monto negociado | validación en `POST /api/acuerdos` |
| Máximo de cuotas y límites de monto por tipificación | `tipificacion_config` + validación al crear el acuerdo |
| Quién puede pasar un acuerdo de un estado a otro | `acuerdo_ciclo` + validación en `PUT /api/acuerdos/:id/estado` |
| Una sola asignación vigente por cuenta | índice único parcial `uq_asignacion_vigente` |
| Dos agentes no abren la misma ficha | `ficha_bloqueo` (PK sobre `idcuenta`) |
| Dos agentes no reciben el mismo registro de la cola | `FOR UPDATE SKIP LOCKED` sobre `cola_gestion` |
| No se duplican tipificaciones equivalentes | `uq_tipificacion_canal_tipo_resultado` |

## Cartera: asignación fija y cola

El modelo soporta los dos regímenes a la vez.

- **`asignacion`** — cartera fija: cada cuenta tiene un agente titular. Con histórico
  de reasignaciones e índice único parcial sobre las vigentes.
- **`cola_gestion`** — cola priorizada: `POST /api/cola/siguiente` entrega el
  siguiente registro y lo reserva durante 20 minutos. La reserva caducada vuelve
  sola a la cola.

Los agentes (`tipo_usuario = 'Asesor'`) solo ven su propia cartera: el filtro se
aplica en el servidor, no en el cliente.

## Segmentos y tareas

Migración `023_segmentos_tareas`.

- **`segmento`** — catálogo compartido por cartera y usuarios; cada segmento pertenece
  a un producto y una base (migración `029`), con nombre único por base.
- **`cartera_segmento`** — una etiqueta por identificación dentro de una base. Índice
  único parcial sobre las vigentes: cargar de nuevo reemplaza la etiqueta anterior.
  Cada carga tiene un `lote` para poder revertirla completa.
- **`cartera_segmento_historial`** (migración `027`) — cada etiqueta con su periodo
  `vigentedesde`–`vigentehasta` y por qué terminó (`reemplazo`, `revertido`,
  `quitado`). La llena un trigger sobre `cartera_segmento`; la pantalla no la usa,
  sirve para saber en qué segmento estuvo una identificación un día dado:
  `fn_segmento_en_dia(idbase, identificacion, 'AAAA-MM-DD')` (final del día, hora de
  Lima) o `fn_segmento_en_fecha(idbase, identificacion, momento)`. Los periodos
  guardan fecha y hora exactas; para ver todos los cambios de un día (p. ej. una
  carga equivocada corregida al rato) está `fn_historial_segmento(idbase,
  identificacion[, desde, hasta])` (migración `028`), con hora de Lima y duración. El API pasa el
  motivo y el usuario con `set_config('telcob.motivo_segmento' | 'telcob.idusuario')`
  dentro de la transacción. `sp_reconstruir_historial_segmento()` la rehace desde
  `cartera_segmento` (lo usa la migración para los datos previos).
- **`usuario_segmento`** — historial: una fila por asignación con `fechainicio`,
  `fechafin`, `motivo` y quién asignó; índice único parcial `WHERE vigente`, así
  un usuario está en un solo segmento a la vez. Solo se asignan Asesores (rol en el segmento
  `Asesor` o `Apoyo`) y Supervisores (`Supervisor` o `Jefatura`), en `rolsegmento`
  (migraciones `032`–`033`). Al cerrar una asignación queda `motivofin` (`cambio`,
  `retirado`, `base_inactiva`) y quién la cerró. Al inactivar una base, el trigger
  `trg_retirar_usuarios_base_inactiva` cierra las asignaciones vigentes a sus segmentos
  (migración `034`); no se borran, y `fn_segmentacion_usuarios_base(idbase)` muestra
  cómo fue la segmentación de usuarios de la base. No se asigna a segmentos de bases
  inactivas.
- **`tarea`**, **`tarea_usuario`**, **`tarea_detalle`** — la lista de
  identificaciones de una base, los usuarios asignados y la ventana de tiempo. El
  avance no se guarda: se calcula con las gestiones registradas sobre esas
  identificaciones dentro de la ventana.

## Telefonía

`llamada` está desacoplada de `gestion` mediante `gestion.idllamada`, opcional y sin
FK. Guarda `idexterno` (el uniqueid de la central), `direccion`, `disposicion`,
`duracion_seg`, `duracion_hablado_seg` y `urlgrabacion`. La integración con el
discador se puede activar sin migración destructiva.

## Migraciones

```bash
npm run migrate          # aplica lo pendiente
npm run migrate:status   # qué está aplicado
npm run seed             # catálogos iniciales (idempotente)
```

| Migración | Contenido |
|---|---|
| `001_baseline` | Esquema base consolidado (25 tablas) |
| `005`–`015` | Teléfonos, ficha, retiros, tipificación |
| `016_fix_esquema` | `razon_nopago`, `tipificacion_razonnopago`, `tienerazonnopago`, `vinculo`/`tipificacion_vinculo` con UUID |
| `017_nucleo_cobranza` | Las 16 tablas del módulo Cobranza, particiones, triggers y procedimientos |
| `018_indices` | Índices compuestos, `pg_trgm`, estadísticas extendidas y limpieza |
| `019`–`021` | Tres índices que salieron de medir, no de suponer (ver abajo) |
| `022_configuracion_operativa` | `producto_config`, permisos finos, pagos en el rollup |
| `023_segmentos_tareas` | Segmentación de cartera y usuarios, tareas |
| `024_retiro_valor_texto` | `retiro.valor` como texto |
| `025_usuario_telefono` | `perfiles_usuario.telefono` |
| `026_reportes` | Reportes personalizados, versiones, auditoría de uso y rol `crm_reportes` ([reportes.md](reportes.md)) |

Nunca edites una migración ya aplicada: el runner compara checksums y aborta.

## Medición de rendimiento

```bash
createdb telcob_perf
DATABASE_URL=postgresql://localhost/telcob_perf npm run migrate
DATABASE_URL=postgresql://localhost/telcob_perf npm run seed
psql -d telcob_perf -v cuentas=500000 -v gestiones=5000000 -f scripts/dataset-sintetico.sql
psql -d telcob_perf -f scripts/benchmark.sql
```

`benchmark.sql` corre `EXPLAIN (ANALYZE, BUFFERS)` sobre la consulta que hay detrás
de cada pantalla. Presupuesto: **< 200 ms en base de datos**; los 2 s de la pantalla
se reparten entre base, red y render.

### Resultados medidos

Sobre 500.000 cuentas, 3.000.000 de gestiones, 25.000 acuerdos y 500.000 registros
en cola (PostgreSQL 17, portátil, sin tuning del servidor):

| Consulta | Antes | Después | Plan |
|---|---|---|---|
| Gestiones por identificación | — | **0,4 ms** | Index scan por partición |
| Gestiones por rango + producto | — | **0,06 ms** | 13 particiones podadas |
| Ficha: últimas gestiones | — | **0,09 ms** | Index scan |
| Ficha: resumen por teléfono | — | **0,01 ms** | Lectura del rollup |
| Clientes por nombre parcial | — | **13 ms** | Bitmap sobre GIN trigram |
| Clientes por identificación | — | **0,02 ms** | Index scan |
| Cuotas por vencimiento | 25,2 ms | **0,2 ms** | `020`: añadir `idcuota` al índice |
| Listado de acuerdos | 6,1 ms | **0,05 ms** | `021`: reordenar el índice |
| Dashboard del mes | — | **0,02 ms** | Lectura del rollup |
| Pop de la cola | 25,6 ms | **0,01 ms** | `019`: índice sin `idproducto` |

Las tres migraciones `019`–`021` corrigen el mismo error: **un índice cuyas columnas
de orden van detrás de una columna que la consulta no filtra**. Postgres puede usarlo
para el filtro, pero no para el `ORDER BY`, así que lee todas las filas que cumplen
y las ordena antes de aplicar el `LIMIT`. El coste crece con la cartera, no con la
página. No se habría visto sin medir.

### Prueba de carga

`scripts/carga-200-agentes.mjs` simula 200 agentes recorriendo su ciclo real:
abrir cartera → ficha → gestiones de la cuenta → teléfonos → agenda.

```
  ENDPOINT                    N      p50      p95      p99
  /gestiones/cuenta/:id    1000     90ms    176ms    216ms
  /ficha/:id               1000     76ms    143ms    153ms
  /gestiones/telefonos/:id 1000     69ms    136ms    147ms
  /cuentas                  200     43ms     84ms     97ms
  /agenda                  1000     35ms     70ms     80ms

  4.400 peticiones en 3,8 s (1.143 req/s), 0 errores
```

Todas las pantallas quedan por debajo de 300 ms en p99 con los 200 agentes
golpeando a la vez, sobre un solo proceso Node.

El login es la excepción: p50 1,4 s y hasta 2,9 s cuando los 200 entran
simultáneamente. Es cálculo de bcrypt, que es CPU y no base de datos, ocurre una vez
por turno y no está en la ruta de ninguna pantalla. Escala repartiendo el proceso
Node en varios workers (`cluster`), uno por núcleo.

### Dos hallazgos de la prueba de carga

Ninguno se ve con un solo usuario:

1. **`bcryptjs` bloqueaba el event loop.** Es JavaScript puro, así que los 200
   logins se serializaban en el hilo principal: 11 s de bloqueo, y todas las demás
   peticiones encoladas detrás (p99 de `/cuentas` en 6,7 s). Sustituido por
   `@node-rs/bcrypt`, que calcula en el thread pool de libuv. Mismo formato de hash,
   así que los ya guardados siguen valiendo. `/cuentas` bajó de 6.776 ms a 7 ms en p99.

2. **Los límites de peticiones por IP dejaban fuera a toda la planta.** Un call
   center tiene a sus 200 agentes detrás de una sola IP pública. El límite de login
   (20 cada 15 min por IP) se agotaba con los primeros 20 agentes del turno, y el
   general (600/min por IP) en menos de tres segundos de trabajo normal. Ahora el
   login se cuenta **por usuario** y el tope general **por sesión**; el límite por IP
   se mantiene, pero holgado, solo como freno de abuso.
