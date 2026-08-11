-- =====================================================
-- scripts/benchmark.sql
--
-- Mide con EXPLAIN (ANALYZE, BUFFERS) la consulta que hay detras de cada
-- pantalla, sobre el dataset generado por dataset-sintetico.sql.
--
--   psql -d telcob_perf -f scripts/benchmark.sql
--
-- Presupuesto: < 200 ms en base de datos por consulta. Los 2 s de la pantalla
-- se reparten entre base, red y render.
-- =====================================================

\set ON_ERROR_STOP on
\pset pager off

\echo
\echo '=== 1. Gestiones: busqueda por identificacion (pantalla Gestiones) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT g.idgestion, g.fechagestion, g.identificacion, g.telefono, g.observacion,
       cg.nombrecompleto, p.nombre AS producto, t.resultado AS tipificacion,
       tt.nombre AS tipo_contacto, pu.nombre_completo AS agente
FROM gestion g
JOIN cuenta_gestion cg ON cg.idcuenta = g.idcuenta
JOIN productos p ON p.idproducto = g.idproducto
JOIN tipificacion t ON t.idtipificacion = g.idtipificacion
JOIN tipificacion_tipo tt ON tt.idtipotipificacion = g.idtipotipificacion
JOIN perfiles_usuario pu ON pu.id = g.idusuario
WHERE g.identificacion = (SELECT identificacion FROM cuenta_gestion LIMIT 1)
ORDER BY g.fechagestion DESC, g.idgestion DESC
LIMIT 50;

\echo
\echo '=== 2. Gestiones: rango de fechas + producto (partition pruning) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT g.idgestion, g.fechagestion, g.identificacion, g.telefono
FROM gestion g
WHERE g.idproducto = (SELECT idproducto FROM productos LIMIT 1)
  AND g.fechagestion >= date_trunc('month', CURRENT_DATE)
ORDER BY g.fechagestion DESC, g.idgestion DESC
LIMIT 50;

-- La cuenta se fija antes de medir: en la aplicacion el idcuenta llega en la
-- URL, asi que incluir la busqueda dentro del EXPLAIN mediria otra cosa.
SELECT idcuenta AS cuenta_medida FROM cuenta_gestion ORDER BY total_gestiones DESC LIMIT 1
\gset

\echo
\echo '=== 3. Ficha: ultimas gestiones de una cuenta ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT g.idgestion, g.fechagestion, g.telefono, g.observacion, g.codtipotipificacion
FROM gestion g
WHERE g.idcuenta = :'cuenta_medida'
ORDER BY g.fechagestion DESC
LIMIT 50;

\echo
\echo '=== 4. Ficha: resumen por telefono (rollup, sin agregar) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT telefono, cd, ci, noc, total, fecha_ultima_gestion, fecha_mejor_gestion
FROM gestion_telefono_resumen
WHERE idcuenta = :'cuenta_medida'
ORDER BY fecha_ultima_gestion DESC NULLS LAST;

\echo
\echo '=== 5. Clientes: busqueda por nombre parcial (indice GIN trigram) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT cg.idcuenta, cg.identificacion, cg.cuenta, cg.nombrecompleto, cg.deudatotal
FROM cuenta_gestion cg
WHERE cg.nombrecompleto ILIKE '%TORRES QUISPE%'
ORDER BY cg.idcuenta
LIMIT 50;

\echo
\echo '=== 6. Clientes: busqueda exacta por identificacion ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT cg.idcuenta, cg.cuenta, cg.nombrecompleto, cg.deudatotal, cg.total_gestiones
FROM cuenta_gestion cg
WHERE cg.identificacion = (SELECT identificacion FROM cuenta_gestion LIMIT 1);

\echo
\echo '=== 7. Cuotas: vencimientos pendientes en un rango (indice parcial) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT c.idcuota, c.nrocuota, c.montocuota, c.fechacompromiso, c.estadocuota,
       a.identificacion, a.cuenta, a.nombrecompleto
FROM acuerdo_cuota c
JOIN acuerdo a ON a.idacuerdo = c.idacuerdo
WHERE c.estadocuota IN ('Pendiente', 'Parcial')
  AND c.fechacompromiso BETWEEN CURRENT_DATE AND CURRENT_DATE + 30
ORDER BY c.fechacompromiso, c.idcuota
LIMIT 50;

\echo
\echo '=== 8. Acuerdos: listado por producto y estado ==='
SELECT idproducto AS producto_medido, tipo AS tipo_medido FROM acuerdo LIMIT 1
\gset
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT a.idacuerdo, a.identificacion, a.cuenta, a.montonegociado, a.estadoacuerdo
FROM acuerdo a
WHERE a.tipo = :'tipo_medido' AND a.estado = 'activo'
  AND a.idproducto = :'producto_medido'
ORDER BY a.fechacreacion DESC, a.idacuerdo DESC
LIMIT 50;

\echo
\echo '=== 9. Dashboard: totales del mes (rollup diario) ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT SUM(gestiones)::int, SUM(contactos_directos)::int, SUM(no_contactos)::int
FROM metrica_agente_dia
WHERE fecha >= date_trunc('month', CURRENT_DATE);

\echo
\echo '=== 10. Cola: pop concurrente con SKIP LOCKED ==='
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY ON)
SELECT idcola FROM cola_gestion
WHERE estadocola = 'pendiente' AND disponible_desde <= NOW()
ORDER BY prioridad, disponible_desde
LIMIT 1;

\echo
\echo '=== Tamano de las tablas ==='
SELECT relname AS tabla,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS total,
       pg_size_pretty(pg_indexes_size(c.oid)) AS indices,
       n_live_tup AS filas
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND NOT EXISTS (SELECT 1 FROM pg_inherits i WHERE i.inhrelid = c.oid)
  AND pg_total_relation_size(c.oid) > 1024 * 1024
ORDER BY pg_total_relation_size(c.oid) DESC;
