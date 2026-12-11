#!/usr/bin/env bash
# Pide a Keycloak el token de servicio de Pedidos y comprueba que tenga el rol SERVICE.
# Nunca imprime el token ni el secreto. La firma no se valida: eso lo hace el gateway.
#
#   ./deploy/check-service-token.sh
#
# Lee KEYCLOAK_TOKEN_URL, SERVICE_CLIENT_ID y SERVICE_CLIENT_SECRET del entorno o, si no
# están, de orders/.env (otra ruta: ENV_FILE=/ruta/.env). Necesita bash, curl y python3.
set -euo pipefail

ENV_FILE="${ENV_FILE:-$(dirname "${BASH_SOURCE[0]}")/../.env}"

fail() {
  echo "FAIL  $*" >&2
  exit 1
}

# The .env file is read, not sourced: its content is never executed.
setting() {
  local name="$1" value="${!1:-}"
  if [ -z "$value" ] && [ -f "$ENV_FILE" ]; then
    value="$(sed -n "s/^[[:space:]]*${name}[[:space:]]*=[[:space:]]*//p" "$ENV_FILE" | tail -n 1 | tr -d '\r')"
    value="$(printf '%s' "$value" | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")"
  fi
  case "$value" in
    "") fail "Falta $name (entorno o $ENV_FILE)" ;;
    *CHANGE_ME*) fail "$name todavía vale CHANGE_ME" ;;
  esac
  printf '%s' "$value"
}

for tool in curl python3; do
  command -v "$tool" >/dev/null || fail "No está instalado $tool"
done

TOKEN_URL="$(setting KEYCLOAK_TOKEN_URL)"
CLIENT_ID="$(setting SERVICE_CLIENT_ID)"
CLIENT_SECRET="$(setting SERVICE_CLIENT_SECRET)"
echo "Pidiendo token a $TOKEN_URL como $CLIENT_ID"

# The secret travels through stdin, so it never appears in the process list.
RESPONSE="$(
  CLIENT_ID="$CLIENT_ID" CLIENT_SECRET="$CLIENT_SECRET" python3 -c '
import os, urllib.parse
print(urllib.parse.urlencode({
    "grant_type": "client_credentials",
    "client_id": os.environ["CLIENT_ID"],
    "client_secret": os.environ["CLIENT_SECRET"],
}), end="")' |
    curl -sS --max-time 15 -w '\n%{http_code}' --data-binary @- "$TOKEN_URL"
)" || fail "No se pudo conectar con Keycloak"

printf '%s' "$RESPONSE" | python3 -c '
import base64, json, sys
from datetime import datetime, timezone

for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(encoding="utf-8")


def fail(message):
    sys.stdout.flush()
    print("FAIL  " + message, file=sys.stderr)
    sys.exit(1)


def as_list(value):
    return value if isinstance(value, list) else [] if value is None else [value]


text, _, status = sys.stdin.buffer.read().decode("utf-8", "replace").rpartition("\n")
status = status.strip()
try:
    body = json.loads(text)
except ValueError:
    body = None
if not isinstance(body, dict):
    body = {}

if status != "200":
    # Only the OAuth error fields: never the whole body.
    detail = " - ".join(str(body[k]) for k in ("error", "error_description") if k in body)
    hint = {
        "400": "revisa SERVICE_CLIENT_ID",
        "401": "SERVICE_CLIENT_ID o SERVICE_CLIENT_SECRET incorrecto",
        "403": "Cloudflare o Keycloak bloquean esta IP: avisa al Grupo D",
        "404": "revisa KEYCLOAK_TOKEN_URL",
        "429": "demasiadas peticiones: espera un minuto",
    }.get(status, "revisa los logs de Keycloak con el Grupo D")
    fail(f"Keycloak devuelve HTTP {status}: {detail or hint}" + (f" ({hint})" if detail else ""))

try:
    payload = body["access_token"].split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    roles = as_list(claims.get("roles"))
    audiences = as_list(claims.get("aud"))
    expires = datetime.fromtimestamp(claims["exp"], timezone.utc)
except (KeyError, IndexError, AttributeError, TypeError, ValueError, OSError):
    fail("La respuesta de Keycloak no trae un JWT legible")

print("azp  :", claims.get("azp"))
print("aud  :", claims.get("aud"))
print("roles:", claims.get("roles"))
print("exp  :", claims["exp"], expires.strftime("(%Y-%m-%d %H:%M:%S UTC)"))

if "SERVICE" not in roles:
    fail("El token no tiene el rol SERVICE: el gateway rechazará las llamadas. Avisa al Grupo D")
if "cafeteria-api" not in audiences:
    print("AVISO El token no incluye la audiencia cafeteria-api", file=sys.stderr)
print("OK    El token de servicio tiene el rol SERVICE")
'
