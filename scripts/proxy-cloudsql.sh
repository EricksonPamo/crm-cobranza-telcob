#!/bin/bash
# Levanta el Cloud SQL Auth Proxy para trabajar contra la base de la nube.
#
#   ./scripts/proxy-cloudsql.sh
#
# Dejalo corriendo en una terminal aparte mientras usas la aplicacion. El
# aplicativo se conecta a localhost:5433 y el proxy hace el tunel cifrado
# hasta Cloud SQL; no hace falta abrir la instancia a internet ni gestionar
# certificados.
#
# Se autentica con el token de `gcloud auth login`, asi que no necesita
# credenciales de aplicacion. El token dura ~1 hora: el proxy lo renueva solo
# mientras la sesion de gcloud siga viva.

set -euo pipefail

INSTANCIA="${INSTANCIA:-proy-epamo-servicios-gcp:us-central1:free-trial-first-project}"
PUERTO="${PUERTO:-5433}"

export PATH="/opt/homebrew/share/google-cloud-sdk/bin:$PATH"
export CLOUDSDK_CONFIG="${CLOUDSDK_CONFIG:-$HOME/.gcloud}"

TOKEN="$(gcloud auth print-access-token 2>/dev/null || true)"
if [ -z "$TOKEN" ]; then
  echo "No hay sesion de gcloud. Ejecuta:  gcloud auth login"
  exit 1
fi

echo "Instancia : $INSTANCIA"
echo "Escuchando: localhost:$PUERTO"
echo "Cuenta    : $(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null)"
echo
echo "Deja esta terminal abierta. Ctrl+C para parar."
echo

# El token va por entorno y no como argumento: los argumentos de un proceso
# son visibles para cualquier usuario del equipo con `ps`.
export CSQL_PROXY_TOKEN="$TOKEN"
exec cloud-sql-proxy "$INSTANCIA" --port "$PUERTO"
