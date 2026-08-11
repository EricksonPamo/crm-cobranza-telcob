#!/bin/bash
# Prueba de humo del API: autenticacion, autorizacion por rol, regresion de los
# endpoints de configuracion y validacion de entrada.
#
#   npm run smoke                      contra http://localhost:3001/api
#   API_URL=... npm run smoke          contra otro entorno
#
# Requiere los usuarios de seeds/003_passwords_dev.sql (contrasena telcob2026).

API="${API_URL:-http://localhost:3001/api}"
DIR="$(mktemp -d)"
trap 'rm -rf "$DIR"' EXIT
ADMIN="$DIR/admin.txt"
COBRADOR="$DIR/cobrador.txt"
PASS="${SMOKE_PASSWORD:-telcob2026}"

fallos=0
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# El JSON se arma con printf y no en linea: un literal {"a":1,"b":2} sin
# comillas dispara la expansion de llaves de bash y llega partido en dos.
credenciales() { printf '{"username":"%s","password":"%s"}' "$1" "$2"; }

comprobar() { # nombre esperado obtenido
  if [ "$2" = "$3" ]; then
    printf '  ok     %-46s %s\n' "$1" "$3"
  else
    printf '  FALLO  %-46s %s (esperado %s)\n' "$1" "$3" "$2"
    fallos=$((fallos + 1))
  fi
}

echo
echo "=== AUTENTICACION ==="
comprobar "sin sesion" 401 "$(code $API/productos)"
# Los intentos fallidos consumen el presupuesto anti-fuerza-bruta, asi que se
# hacen contra un usuario de usar y tirar y no contra admin.
comprobar "password incorrecta" 401 "$(code -X POST $API/login -H 'Content-Type: application/json' -d "$(credenciales admin loquesea)")"
comprobar "solo username" 400 "$(code -X POST $API/login -H 'Content-Type: application/json' -d '{"username":"smoke-test-user"}')"
comprobar "usuario inexistente" 401 "$(code -X POST $API/login -H 'Content-Type: application/json' -d "$(credenciales smoke-test-user xxxxxxxx)")"
comprobar "login correcto" 200 "$(code -c "$ADMIN" -X POST $API/login -H 'Content-Type: application/json' -d "$(credenciales admin "$PASS")")"
comprobar "cookie HttpOnly" 1 "$(grep -c HttpOnly "$ADMIN")"
comprobar "GET /me con sesion" 200 "$(code -b "$ADMIN" $API/me)"
comprobar "password_hash nunca sale" 0 "$(curl -s -b "$ADMIN" $API/usuarios | grep -c password_hash)"

echo
echo "=== AUTORIZACION POR ROL ==="
comprobar "login cobrador" 200 "$(code -c "$COBRADOR" -X POST $API/login -H 'Content-Type: application/json' -d "$(credenciales cobrador1 "$PASS")")"
comprobar "cobrador -> /usuarios" 403 "$(code -b "$COBRADOR" $API/usuarios)"
comprobar "cobrador -> crear producto" 403 "$(code -b "$COBRADOR" -X POST $API/productos -H 'Content-Type: application/json' -d '{"nombre":"x","idempresa":"00000000-0000-0000-0000-000000000000"}')"
comprobar "cobrador -> su cartera (sin filtros)" 200 "$(code -b "$COBRADOR" $API/cuentas)"
comprobar "admin -> /usuarios" 200 "$(code -b "$ADMIN" $API/usuarios)"

echo
echo "=== CONFIGURACION (regresion) ==="
for ruta in productos empresas bases cargue-tipos origenes retiro-tipos tablas \
            dato-tipos ficha-tipo-dato ficha-segmento vinculos razon-nopago \
            canal-comunicacion tipificacion-tipo tipificacion producto-homologacion; do
  comprobar "GET /$ruta" 200 "$(code -b "$ADMIN" $API/$ruta)"
done

echo
echo "=== VALIDACION DE ENTRADA ==="
comprobar "JSON malformado" 400 "$(code -b "$ADMIN" -X POST $API/gestiones -H 'Content-Type: application/json' -d '{roto')"
comprobar "gestiones sin filtros" 400 "$(code -b "$ADMIN" $API/gestiones)"
comprobar "cuentas sin filtros (admin)" 400 "$(code -b "$ADMIN" $API/cuentas)"
comprobar "cursor invalido" 400 "$(code -b "$ADMIN" "$API/gestiones?identificacion=1&cursor=basura")"
comprobar "ruta inexistente" 404 "$(code -b "$ADMIN" $API/no-existe)"

echo
echo "=== COBRANZA ==="
comprobar "GET /gestiones" 200 "$(code -b "$ADMIN" "$API/gestiones?identificacion=00000000")"
comprobar "GET /acuerdos" 200 "$(code -b "$ADMIN" "$API/acuerdos?identificacion=00000000")"
comprobar "GET /preacuerdos" 200 "$(code -b "$ADMIN" "$API/preacuerdos?identificacion=00000000")"
comprobar "GET /cuotas" 200 "$(code -b "$ADMIN" "$API/cuotas?desde=2020-01-01&hasta=2030-01-01")"
comprobar "GET /agenda" 200 "$(code -b "$ADMIN" "$API/agenda?desde=2020-01-01&hasta=2030-01-01")"
comprobar "GET /dashboard/resumen" 200 "$(code -b "$ADMIN" $API/dashboard/resumen)"
# 204 si la cola esta vacia, 200 si entrega un registro: las dos son correctas.
cola=$(code -b "$ADMIN" -X POST $API/cola/siguiente -H 'Content-Type: application/json' -d '{}')
case "$cola" in
  200|204) comprobar "POST /cola/siguiente" "$cola" "$cola" ;;
  *)       comprobar "POST /cola/siguiente" "200 o 204" "$cola" ;;
esac

echo
echo "=== SESION ==="
comprobar "logout" 200 "$(code -b "$ADMIN" -c "$ADMIN" -X POST $API/logout)"
comprobar "tras logout, /me" 401 "$(code -b "$ADMIN" $API/me)"

echo
if [ "$fallos" -eq 0 ]; then
  echo "  Todo correcto."
  echo
  exit 0
fi
echo "  $fallos comprobacion(es) fallida(s)."
echo
exit 1
