# Datos simulados para pruebas

`scripts/datos-prueba.mjs` borra **todos** los datos de la base local y carga
una operación simulada de unos tres meses, coherente de punta a punta, para
probar cada pantalla del CRM.

```powershell
npm run datos-prueba -- --confirmar
```

- Solo corre contra una base en `localhost` y con `--confirmar`.
- Todo va en una transacción: si algo falla, la base queda como estaba.
- Es reproducible (semilla fija) y las fechas son relativas al día en que se
  ejecuta. La jornada simulada va de 8:30 a 19:30, de lunes a sábado; antes de
  las 9:00 el día de hoy todavía no tiene gestiones.
- Se conservan el historial de migraciones y el reporte predeterminado
  *Historial de uso de reportes*. Después del borrado se vuelven a aplicar los
  `seeds/`.
- Respalda antes la base si tiene algo que quieras conservar:
  `pg_dump -Fc -U postgres -d telcob -f respaldos/telcob.dump` (la carpeta
  `respaldos/` está fuera de git).

## La auditoría de reportes se conserva

`reporte_ejecucion` es de solo inserción (un trigger rechaza `UPDATE` y
`DELETE`). El script no la toca: conserva sus registros y también los usuarios
y reportes a los que apuntan (un reporte conservado se reutiliza tal cual, con
sus versiones; un usuario conservado recibe sus datos simulados). Vaciarla es
una decisión del administrador de la base, que la ejecuta él mismo antes del
script:

```sql
BEGIN;
ALTER TABLE reporte_ejecucion DISABLE TRIGGER trg_reporte_ejecucion_inmutable;
DELETE FROM reporte_ejecucion;
ALTER TABLE reporte_ejecucion ENABLE TRIGGER trg_reporte_ejecucion_inmutable;
COMMIT;
```

Los datos simulados no inventan registros de auditoría: el historial de uso de
reportes solo tiene lo que ya existía y lo que se genere al usar el módulo.

## Usuarios

Contraseña de todos: `telcob2026` (solo desarrollo).

| Usuario | Perfil | Cartera |
|---|---|---|
| `admin` | Administrador | — |
| `supervisor` | Supervisor | BCP Castigo y BCP Tarjetas |
| `supervisor2` | Supervisor | Sol del Sur Consumo |
| `cobrador1` … `cobrador4` | Cobrador | BCP Castigo (~85 cuentas cada uno) |
| `cobrador5` … `cobrador7` | Cobrador | BCP Tarjetas (~95 cuentas) |
| `cobrador8` … `cobrador10` | Cobrador | Sol del Sur Consumo (~80 cuentas) |
| `cobrador11` | Cobrador **inactivo** | Dejó la empresa hace 35 días; su cartera se redistribuyó |
| `analista` | Analista | — |
| `contador` | Contador | — |

## Qué se genera

| Área | Contenido |
|---|---|
| Empresas y productos | Banco de Crédito (BCP Castigo, BCP Tarjetas) y Financiera Sol del Sur (Sol del Sur Consumo), con configuración operativa, metas diarias, permisos y plantilla de cargue |
| Tipificaciones | 22 (una inactiva y una propia de Sol del Sur) en 5 canales, con razones de no pago, relacionados, reglas de monto y cuotas, y ciclo de estados configurado para el convenio de pago |
| Cartera | 600 clientes y 900 cuentas: un cargue de asignación por base, sincronizado con `sp_sincronizar_cuentas`; clientes con varias cuentas y en varios productos; ~1.100 teléfonos de origen Asignación, SBI y Search |
| Asignación | Reparto parejo por producto, historial de reasignaciones (cese de `cobrador11`, rotación mensual) y ~5% de cuentas sin asignar ni gestionar |
| Gestiones | ~7.600 contactos (no contacto, contacto indirecto y directo) según el perfil de cada cliente: ilocalizable, esquivo, contactable o negociador. Cada una guarda la foto de la cuenta |
| Agendas | "Volver a llamar" genera la agenda; las vencidas se cumplieron (con su gestión) o se cancelaron. Pendientes: recordatorios de cuota y la agenda de hoy de `cobrador1` |
| Acuerdos | ~260 en todos los estados: pre-acuerdos por aprobar, no aprobados, eliminados, aprobados al día, atrasados, con pago parcial, reprogramados, aprobados por excepción, cumplidos, cancelados e incumplidos (algunos renegociados después) |
| Pagos | Pagos de cuotas registrados por el gestor y, cada lunes, el archivo del banco de la semana anterior (cargue de pagos), conciliado con esos pagos y con abonos sueltos. Como en la operación real, por base y tipo de cargue solo el último queda activo |
| Campañas | Campaña de fin de año (BCP Castigo) y de refinanciamiento (Sol del Sur) |
| Retiros | 10 clientes fallecidos (cuenta inactiva) y 8 teléfonos equivocados |
| Cola | Cargada hoy a las 7:00 con las cuentas asignadas; prioridad alta a las cuotas vencidas |
| Segmentos | 5 segmentos (y uno inactivo), una carga vigente por base, una carga revertida en Castigo y el segmento de cada cobrador con historial |
| Tareas | Una vigente por producto, una vencida y una anulada |
| Reportes | *Gestiones por cliente*, *Acuerdos por estado*, *Pagos registrados de cuotas* y uno inactivo, con sus usuarios asignados |

Los indicadores, el resumen por cuenta y por teléfono, el estado de las cuotas,
el acuerdo vigente y el historial de estados los calculan los triggers de la
base, igual que en la operación real. El script respeta las reglas del API:
la primera cuota no es pasada al crear el acuerdo, solo un acuerdo aprobado
recibe pagos, las cuotas se pagan en orden y sin exceder el saldo, y Cumplido o
Cancelado solo con todas las cuotas pagadas.
