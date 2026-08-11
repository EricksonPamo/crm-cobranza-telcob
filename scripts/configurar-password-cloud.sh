#!/bin/bash
# Escribe la contrasena de Cloud SQL en el .env, codificada para la URL.
#
#   ./scripts/configurar-password-cloud.sh
#
# Pide la contrasena por teclado (no se muestra, no entra en el historial) y
# sustituye el marcador TU_PASSWORD del .env. Codifica los caracteres que
# romperian la URL de conexion: @ : / ? # y demas.

set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -f .env ]; then
  echo "No existe .env. Copia .env.example primero."
  exit 1
fi

printf 'Contrasena de postgres en Cloud SQL (no se muestra al teclear): '
stty -echo 2>/dev/null || true
IFS= read -r PASS
stty echo 2>/dev/null || true
printf '\n'

if [ -z "$PASS" ]; then
  echo "Sin contrasena no se puede continuar."
  exit 1
fi

PASS="$PASS" python3 - <<'PY'
import os, pathlib, re, urllib.parse

password = os.environ['PASS']
codificada = urllib.parse.quote(password, safe='')
ruta = pathlib.Path('.env')
texto = ruta.read_text()

# Solo se toca la linea DATABASE_URL de la nube. Reemplazar el marcador en
# todo el archivo metia la contrasena tambien en los comentarios.
if 'TU_PASSWORD' in texto:
    texto = re.sub(
        r'(^DATABASE_URL=postgresql://[^:]+:)TU_PASSWORD(@)',
        lambda m: m.group(1) + codificada + m.group(2),
        texto,
        flags=re.M,
    )
else:
    # Ya habia una contrasena: se reemplaza la que hubiera en la URL de la nube.
    texto = re.sub(
        r'(^DATABASE_URL=postgresql://[^:]+:)[^@]*(@localhost:5433/)',
        lambda m: m.group(1) + codificada + m.group(2),
        texto,
        flags=re.M,
    )

ruta.write_text(texto)
print('  .env actualizado.', '(la contrasena se codifico para la URL)' if codificada != password else '')
PY

unset PASS
chmod 600 .env
echo "  permisos de .env: solo tu usuario puede leerlo"
