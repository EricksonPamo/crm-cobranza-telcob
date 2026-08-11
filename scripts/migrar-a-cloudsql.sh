#!/bin/bash
# Migra la base local a Cloud SQL a traves del Cloud SQL Auth Proxy.
#
#   ./scripts/migrar-a-cloudsql.sh
#
# Requisitos previos (una sola vez):
#   export CLOUDSDK_CONFIG=~/.gcloud
#   export PATH=/opt/homebrew/share/google-cloud-sdk/bin:$PATH
#   gcloud auth login
#   gcloud config set project proy-epamo-servicios-gcp
#
# No hace falta `gcloud auth application-default login`: el proxy se autentica
# con un token de acceso derivado del login normal (--token). Un motivo
# practico ademas del ahorro de un paso: en este equipo ~/.config pertenece a
# root, asi que gcloud no puede escribir ahi y por eso se usa CLOUDSDK_CONFIG.
#
# La contrasena del usuario de Cloud SQL se lee de PGPASSWORD_CLOUD; nunca se
# escribe en disco ni queda en el historial si la exportas en otra terminal.

set -euo pipefail

INSTANCIA="${INSTANCIA:-proy-epamo-servicios-gcp:us-central1:free-trial-first-project}"
BASE_LOCAL="${BASE_LOCAL:-telcob}"
BASE_REMOTA="${BASE_REMOTA:-telcob}"
USUARIO_CLOUD="${USUARIO_CLOUD:-postgres}"
PUERTO_PROXY="${PUERTO_PROXY:-5433}"

export PATH="/opt/homebrew/share/google-cloud-sdk/bin:$PATH"
export CLOUDSDK_CONFIG="${CLOUDSDK_CONFIG:-$HOME/.gcloud}"

DIR_TRABAJO="$(mktemp -d)"
VOLCADO="$DIR_TRABAJO/telcob.dump"
PROXY_PID=""

limpiar() {
  if [ -n "$PROXY_PID" ] && kill -0 "$PROXY_PID" 2>/dev/null; then
    echo "  cerrando el proxy (pid $PROXY_PID)"
    kill "$PROXY_PID" 2>/dev/null || true
    wait "$PROXY_PID" 2>/dev/null || true
  fi
  rm -rf "$DIR_TRABAJO"
}
trap limpiar EXIT

paso() { printf '\n=== %s ===\n' "$1"; }

# -----------------------------------------------------
paso "1. Comprobaciones previas"

# Si no viene por entorno, se pide por teclado. Asi el usuario no tiene que
# pelearse con la sintaxis de `read`, que difiere entre bash y zsh (zsh no
# admite -p). La contrasena queda solo en memoria de este proceso.
if [ -z "${PGPASSWORD_CLOUD:-}" ]; then
  if [ -t 0 ]; then
    printf '  Contrasena de %s en Cloud SQL (no se muestra al teclear): ' "$USUARIO_CLOUD"
    stty -echo 2>/dev/null || true
    IFS= read -r PGPASSWORD_CLOUD
    stty echo 2>/dev/null || true
    printf '\n'
  fi
  if [ -z "${PGPASSWORD_CLOUD:-}" ]; then
    echo "  Sin contrasena no se puede continuar."
    exit 1
  fi
fi

TOKEN="$(gcloud auth print-access-token 2>/dev/null || true)"
if [ -z "$TOKEN" ]; then
  echo "  No hay sesion de gcloud. Ejecuta:"
  echo "    gcloud auth login"
  exit 1
fi
echo "  sesion de gcloud: $(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null)"

TAMANO=$(psql -d "$BASE_LOCAL" -t -A -c "SELECT pg_size_pretty(pg_database_size('$BASE_LOCAL'))")
echo "  base local '$BASE_LOCAL': $TAMANO"

# -----------------------------------------------------
paso "2. Volcado de la base local"

# --format=custom permite restaurar en paralelo y es mucho mas compacto.
# --no-owner y --no-privileges: los roles locales no existen en Cloud SQL.
pg_dump \
  --dbname="$BASE_LOCAL" \
  --format=custom \
  --no-owner \
  --no-privileges \
  --file="$VOLCADO"

echo "  volcado: $(du -h "$VOLCADO" | cut -f1)"

# -----------------------------------------------------
paso "3. Levantando el Cloud SQL Auth Proxy"

# El token va por entorno: los argumentos de un proceso son visibles con `ps`.
CSQL_PROXY_TOKEN="$TOKEN" cloud-sql-proxy "$INSTANCIA" --port "$PUERTO_PROXY" >"$DIR_TRABAJO/proxy.log" 2>&1 &
PROXY_PID=$!

for _ in $(seq 1 30); do
  if grep -q "ready for new connections" "$DIR_TRABAJO/proxy.log" 2>/dev/null; then break; fi
  if ! kill -0 "$PROXY_PID" 2>/dev/null; then
    echo "  El proxy termino inesperadamente:"
    sed 's/^/    /' "$DIR_TRABAJO/proxy.log"
    exit 1
  fi
  sleep 1
done
echo "  proxy escuchando en localhost:$PUERTO_PROXY"

export PGPASSWORD="$PGPASSWORD_CLOUD"
CONEXION_ADMIN="host=localhost port=$PUERTO_PROXY user=$USUARIO_CLOUD dbname=postgres sslmode=disable"
CONEXION_DESTINO="host=localhost port=$PUERTO_PROXY user=$USUARIO_CLOUD dbname=$BASE_REMOTA sslmode=disable"

echo "  version remota: $(psql "$CONEXION_ADMIN" -t -A -c 'SHOW server_version')"

# -----------------------------------------------------
paso "4. Preparando la base de destino"

EXISTE=$(psql "$CONEXION_ADMIN" -t -A -c "SELECT 1 FROM pg_database WHERE datname='$BASE_REMOTA'")
if [ "$EXISTE" = "1" ]; then
  OBJETOS=$(psql "$CONEXION_DESTINO" -t -A -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')")
  echo "  '$BASE_REMOTA' ya existe, con $OBJETOS tabla(s) en public"
  if [ "$OBJETOS" != "0" ] && [ "${FORZAR:-no}" != "si" ]; then
    echo
    echo "  La base de destino NO esta vacia. La restauracion sobrescribiria esos objetos."
    echo "  Si es lo que quieres, relanza con:  FORZAR=si $0"
    exit 1
  fi
else
  echo "  creando la base '$BASE_REMOTA'"
  psql "$CONEXION_ADMIN" -q -c "CREATE DATABASE \"$BASE_REMOTA\""
fi

# pg_trgm la usa el indice de busqueda por nombre de cuenta_gestion.
psql "$CONEXION_DESTINO" -q -c "CREATE EXTENSION IF NOT EXISTS pg_trgm"
echo "  extension pg_trgm: ok"

# -----------------------------------------------------
paso "5. Restauracion"

# --clean --if-exists deja la base como el volcado, sin restos previos.
# -j 4 restaura tablas e indices en paralelo; con 40 particiones se nota.
pg_restore \
  --dbname="$CONEXION_DESTINO" \
  --clean --if-exists \
  --no-owner --no-privileges \
  --jobs=4 \
  "$VOLCADO" 2>&1 | grep -vE "^pg_restore: (conectando|connecting|procesando|processing|creando|creating|restaurando|restoring)" || true

# -----------------------------------------------------
paso "6. Verificacion"

comparar() { # etiqueta consulta
  local local_v remoto_v
  local_v=$(psql -d "$BASE_LOCAL" -t -A -c "$2")
  remoto_v=$(psql "$CONEXION_DESTINO" -t -A -c "$2")
  if [ "$local_v" = "$remoto_v" ]; then
    printf '  ok     %-28s local=%-10s nube=%s\n' "$1" "$local_v" "$remoto_v"
  else
    printf '  REVISA %-28s local=%-10s nube=%s\n' "$1" "$local_v" "$remoto_v"
  fi
}

comparar "tablas base" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT EXISTS (SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid)"
comparar "particiones" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND EXISTS (SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid)"
comparar "indices" "SELECT count(*) FROM pg_indexes WHERE schemaname='public'"
comparar "funciones" "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'"
comparar "triggers" "SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal"
comparar "migraciones aplicadas" "SELECT count(*) FROM schema_migrations"
comparar "filas personas" "SELECT count(*) FROM personas"
comparar "filas producto_homologacion" "SELECT count(*) FROM producto_homologacion"
comparar "filas tabla_columna" "SELECT count(*) FROM tabla_columna"
comparar "filas perfiles_usuario" "SELECT count(*) FROM perfiles_usuario"
comparar "filas cuenta_gestion" "SELECT count(*) FROM cuenta_gestion"

psql "$CONEXION_DESTINO" -q -c "ANALYZE" >/dev/null
echo "  ANALYZE ejecutado en la nube"

echo
echo "  Migracion terminada."
echo
echo "  Para apuntar la app a la nube, levanta el proxy en otra terminal:"
echo "    cloud-sql-proxy $INSTANCIA --port $PUERTO_PROXY"
echo "  y pon en .env:"
echo "    DATABASE_URL=postgresql://$USUARIO_CLOUD:LA_PASSWORD@localhost:$PUERTO_PROXY/$BASE_REMOTA"
echo
