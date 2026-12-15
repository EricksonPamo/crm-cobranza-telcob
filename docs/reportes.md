# Reportes personalizados

Un administrador define un reporte (consulta SQL o función de la base), sus
parámetros de entrada y qué usuarios pueden generarlo. Los usuarios asignados lo
ven en **Reportes**, ingresan los parámetros y obtienen una vista previa o el
archivo CSV. Cada generación queda en la auditoría.

## Quién puede hacer qué

| Acción | Administrador | Usuario asignado | Otros |
|---|---|---|---|
| Crear, editar, activar/desactivar reportes | Sí | No | No |
| Ver la sentencia SQL, el motivo y las versiones | Sí | No | No |
| Generar un reporte (vista previa o CSV) | Todos | Solo los asignados y activos | No |
| Historial de uso de reportes (predeterminado) | Sí | No | No |

Un intento de generar un reporte sin acceso responde 403 y queda registrado como
`denegado`.

## Definir un reporte

- **Nombre**, **descripción** y **motivo de creación** (obligatorio: quién lo
  pidió y para qué).
- **Origen**:
  - *Consulta SQL*: una sola sentencia `SELECT` o `WITH`.
  - *Función / procedimiento almacenado*: el nombre de una función que devuelve
    filas (`RETURNS TABLE` o `SETOF`). Recibe los parámetros en el orden de la
    lista; un rango de fechas envía dos argumentos (desde, hasta).
    Postgres no devuelve filas desde un `PROCEDURE`, por eso se usa una función.
- **Parámetros**: cada uno tiene nombre, etiqueta, tipo, si es obligatorio y un
  valor inicial opcional.

| Tipo | Control en pantalla | Llega a la consulta como |
|---|---|---|
| `identificacion` | Texto (letras, números y guion, hasta 30) | `text` |
| `producto` | Lista de productos activos | `uuid` |
| `rango_fecha` | Fecha desde y hasta | `:nombre_desde`, `:nombre_hasta` (`date`) |
| `fecha` | Fecha | `date` |
| `texto` | Texto (hasta 200) | `text` |
| `numero` | Número | `numeric` |
| `usuario` | Lista de usuarios | `uuid` |
| `lista` | Opciones fijas (`A=Activo; I=Inactivo`) | `text` |

Valores iniciales de fecha: `hoy`, `inicio_mes`, `fin_mes`. De rango: `hoy`,
`inicio_mes` (mes en curso), `mes_anterior`.

En la consulta los parámetros se escriben `:nombre`. Un parámetro opcional que
el usuario deja vacío llega como `NULL`:

```sql
SELECT g.identificacion, g.codtipotipificacion, g.fechagestion
FROM gestion g
WHERE g.fechagestion >= :fecha_desde AND g.fechagestion < :fecha_hasta + 1
  AND (:identificacion IS NULL OR g.identificacion = :identificacion)
  AND (:idproducto IS NULL OR g.idproducto = :idproducto)
ORDER BY g.fechagestion DESC
```

Al guardar, la consulta se valida con `EXPLAIN` (sin ejecutarla): un error de
sintaxis, una tabla inexistente, un parámetro sin definir o uno definido y no
usado impiden guardar. **Probar consulta** ejecuta las primeras 20 filas con los
valores de prueba.

### Versiones

Cambiar la consulta, el origen o los parámetros crea una versión nueva y exige
un **motivo del cambio**. Cambiar el nombre, la descripción, el límite o los
usuarios no cambia la versión. Cada ejecución guarda la versión con la que se
generó, y `reporte_version` guarda la sentencia de cada una.

## Seguridad

Las consultas de reportes no corren con el usuario del API:

1. **Rol propio** `crm_reportes` (migración 026): solo `SELECT`, sin acceso a
   `perfiles_usuario.password_hash` ni a `ficha_bloqueo.token`, sin funciones de
   servidor (`pg_read_file`, etc.) y sin poder cambiar de rol.
2. **Pool aparte** (`REPORTES_DATABASE_URL`, 3 conexiones): un reporte pesado no
   quita conexiones a la operación.
3. **Transacción `READ ONLY`** con tiempo máximo (`REPORTES_TIMEOUT_MS`, 120 s).
4. **Una sola sentencia**: protocolo extendido de Postgres y la consulta va
   dentro de `SELECT * FROM (...)`, donde un `WITH ... DELETE` no es válido.
5. **Valores siempre como parámetros** (`$1::tipo`), nunca concatenados al SQL.
6. **Un reporte a la vez por usuario** y límite de filas por reporte
   (por defecto 100.000; máximo 500.000).
7. **CSV seguro para Excel**: una celda que empieza con `=`, `+`, `@` o `-`
   (no numérico) se antepone con `'` para que no se ejecute como fórmula.

Las tablas nuevas quedan legibles para reportes automáticamente
(`ALTER DEFAULT PRIVILEGES`). Si una tabla nueva tiene columnas sensibles,
la migración que la crea debe revocarlas a `crm_reportes`.

### Configuración en cada entorno

La migración crea el rol sin login. El administrador de la base le asigna
contraseña una vez:

```sql
ALTER ROLE crm_reportes LOGIN PASSWORD '<contraseña segura>';
```

y la conexión va en `.env`:

```
REPORTES_DATABASE_URL=postgresql://crm_reportes:<contraseña>@<host>:5432/telcob
```

Sin esta variable el módulo responde 503 al generar un reporte.

## Auditoría

`reporte_ejecucion` registra cada vista previa, exportación y prueba: reporte y
versión, usuario y rol, parámetros (productos, usuarios y opciones con su
nombre), fecha, duración, registros, si se truncó, estado (`exitoso`, `error`,
`denegado`), mensaje de error, IP y navegador. Es de solo inserción: un trigger
rechaza `UPDATE` y `DELETE`.

El reporte predeterminado **Historial de uso de reportes** (solo
administradores) consulta esta tabla por rango de fechas, usuario, nombre del
reporte y acción, y también se exporta a CSV.
