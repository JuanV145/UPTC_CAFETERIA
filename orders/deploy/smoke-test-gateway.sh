#!/usr/bin/env bash
# Prueba de humo de Pedidos a través del gateway real. Nunca imprime tokens ni contraseñas.
#
#   read -rp 'Correo: ' SMOKE_EMAIL; read -rsp 'Contraseña: ' SMOKE_PASSWORD; echo
#   export SMOKE_EMAIL SMOKE_PASSWORD
#   ./deploy/smoke-test-gateway.sh          # crea un pedido (queda en CREATED)
#   ./deploy/smoke-test-gateway.sh --pay    # además lo paga: descuenta saldo real
#
# Opcionales: API_URL, SMOKE_STAFF_EMAIL y SMOKE_STAFF_PASSWORD (la cafetería lista los pedidos).
# Necesita bash, curl y python3.
#
# Código de salida: 0 = bien; 1 = falla de Pedidos; 2 = no se pudo comprobar por otra causa.
set -uo pipefail

API_URL="${API_URL:-https://cafe-api.yung-accountant.com}"
API_URL="${API_URL%/}"
PAY=false
case "${1:-}" in
  "") ;;
  --pay) PAY=true ;;
  *) echo "Uso: $0 [--pay]" >&2; exit 2 ;;
esac

for tool in curl python3; do
  command -v "$tool" >/dev/null || { echo "No está instalado $tool" >&2; exit 2; }
done

HEADERS="$(mktemp)"
trap 'rm -f "$HEADERS"' EXIT
FAILED=0
STATUS=""
BODY=""

ok() { echo "OK    $*"; }
warn() { echo "AVISO $*"; }
fail() { echo "FAIL  $*"; FAILED=1; }
finish() {
  if [ "$FAILED" -ne 0 ]; then echo "Resultado: FALLA en Pedidos"; exit 1; fi
  echo "Resultado: ${2:-Pedidos responde bien}"
  exit "$1"
}

# request METHOD PATH [TOKEN] [JSON] -> STATUS, BODY and HEADERS.
# The token goes to curl through stdin, so it never appears in the process list.
request() {
  local response args=(-sS --max-time 30 -X "$1" -D "$HEADERS" -w '\n%{http_code}' -H 'Accept: application/json')
  [ -n "${4:-}" ] && args+=(-H 'Content-Type: application/json' --data-binary "$4")
  if [ -n "${3:-}" ]; then
    response="$(printf 'Authorization: Bearer %s\n' "$3" | curl "${args[@]}" -H @- "$API_URL$2" 2>/dev/null)"
  else
    response="$(curl "${args[@]}" "$API_URL$2" 2>/dev/null)"
  fi
  STATUS="${response##*$'\n'}"
  BODY="${response%$'\n'*}"
  [ -n "$STATUS" ] || STATUS=000
}

# json EXPRESSION [ARGUMENT]: evaluates a fixed Python expression over the body (d) and the argument (a);
# empty if it fails. Data from a response goes only in the argument, never inside the expression.
json() {
  printf '%s' "$BODY" | python3 -c '
import json, sys
sys.stdout.reconfigure(encoding="utf-8", newline="\n")
try:
    d = json.loads(sys.stdin.buffer.read())
    value = eval(sys.argv[1], {"d": d, "a": sys.argv[2]})
    print("" if value is None else value)
except Exception:
    pass' "$1" "${2:-}"
}

correlation_id() { tr -d '\r' <"$HEADERS" | sed -n 's/^[Xx]-[Cc]orrelation-[Ii][Dd]: *//p' | tail -n 1; }
detail() { echo "HTTP $STATUS $(json 'd["code"]') (X-Correlation-ID: $(correlation_id))"; }

# login EMAIL PASSWORD -> TOKEN. The credentials travel through stdin.
login() {
  local response
  response="$(
    LOGIN_EMAIL="$1" LOGIN_PASSWORD="$2" python3 -c '
import json, os
print(json.dumps({"email": os.environ["LOGIN_EMAIL"], "password": os.environ["LOGIN_PASSWORD"]}), end="")' |
      curl -sS --max-time 30 -D "$HEADERS" -w '\n%{http_code}' -H 'Content-Type: application/json' \
        --data-binary @- "$API_URL/api/v1/auth/login" 2>/dev/null
  )"
  STATUS="${response##*$'\n'}"
  BODY="${response%$'\n'*}"
  TOKEN="$(json 'd["accessToken"]')"
  [ "$STATUS" = 200 ] && [ -n "$TOKEN" ]
}

echo "Gateway: $API_URL"

# 1. Health
request GET /health/orders
if [ "$STATUS" = 200 ] && [ "$(json 'd["status"]')" = UP ]; then
  ok "1. GET /health/orders"
elif [ "$STATUS" = 000 ]; then
  warn "1. No se pudo conectar con el gateway"
  finish 2 "no se pudo comprobar"
else
  fail "1. GET /health/orders: $(detail). ¿ORDERS_UPSTREAM registrado y contenedor healthy?"
fi

# 2. Login
if [ -z "${SMOKE_EMAIL:-}" ] || [ -z "${SMOKE_PASSWORD:-}" ]; then
  warn "2. Faltan SMOKE_EMAIL y SMOKE_PASSWORD"
  finish 2 "solo se comprobó /health"
fi
if ! login "$SMOKE_EMAIL" "$SMOKE_PASSWORD"; then
  warn "2. POST /api/v1/auth/login: $(detail). No es una falla de Pedidos"
  finish 2 "no se pudo iniciar sesión"
fi
CUSTOMER_TOKEN="$TOKEN"
ok "2. POST /api/v1/auth/login"

# 3. List orders
request GET /api/v1/orders "$CUSTOMER_TOKEN"
if [ "$STATUS" = 200 ]; then
  ok "3. GET /api/v1/orders ($(json 'len(d)') pedidos)"
else
  fail "3. GET /api/v1/orders: $(detail). Un 401 aquí suele ser GATEWAY_SHARED_SECRET distinto"
fi

# 4. Menu
request GET '/api/v1/products?isAvailable=true' "$CUSTOMER_TOKEN"
if [ "$STATUS" != 200 ]; then
  warn "4. Menú no desplegado o no disponible: $(detail)"
  finish 0 "Menú no desplegado; no se pudo crear un pedido"
fi
PRODUCT_ID="$(json 'next(p["id"] for p in (d if isinstance(d, list) else d.get("items") or d.get("content")) if p.get("isAvailable"))')"
if [[ ! "$PRODUCT_ID" =~ ^[0-9a-fA-F-]{36}$ ]]; then
  warn "4. El Menú no tiene productos disponibles"
  finish 0 "sin productos; no se pudo crear un pedido"
fi
ok "4. GET /api/v1/products"

# 5. Create order
request POST /api/v1/orders "$CUSTOMER_TOKEN" "{\"items\":[{\"productId\":\"$PRODUCT_ID\",\"quantity\":1}]}"
ORDER_ID="$(json 'd["id"]')"
if [ "$STATUS" = 201 ] && [ "$(json 'd["status"]')" = CREATED ]; then
  ok "5. POST /api/v1/orders (pedido $ORDER_ID, total $(json 'd["total"]'))"
  echo "      X-Correlation-ID: $(correlation_id)"
else
  fail "5. POST /api/v1/orders: $(detail). Con MENU_SERVICE_UNAVAILABLE ejecuta check-service-token.sh"
  finish 1
fi

# 6. Pay (optional)
if [ "$PAY" = true ]; then
  request POST "/api/v1/orders/$ORDER_ID/pay" "$CUSTOMER_TOKEN"
  if [ "$STATUS" = 200 ] && [ "$(json 'd["status"]')" = PAID ]; then
    ok "6. POST /pay (PAID)"
  elif [ "$STATUS" = 503 ] && [ "$(json 'd["code"]')" = PAYMENTS_SERVICE_UNAVAILABLE ]; then
    warn "6. POST /pay: Pagos no disponible. Pedidos respondió 503 como indica el contrato"
  elif [ "$STATUS" = 422 ] && [ "$(json 'd["code"]')" = INSUFFICIENT_BALANCE ]; then
    warn "6. POST /pay: el cliente de prueba no tiene saldo"
  else
    fail "6. POST /pay: $(detail)"
  fi
  echo "      X-Correlation-ID: $(correlation_id)"
fi

# 7. Staff list (optional)
if [ -n "${SMOKE_STAFF_EMAIL:-}" ] && [ -n "${SMOKE_STAFF_PASSWORD:-}" ]; then
  if login "$SMOKE_STAFF_EMAIL" "$SMOKE_STAFF_PASSWORD"; then
    request GET /api/v1/orders "$TOKEN"
    if [ "$STATUS" = 200 ] && [ "$(json 'any(o["id"] == a for o in d)' "$ORDER_ID")" = True ]; then
      ok "7. La cafetería ve el pedido"
    else
      fail "7. La cafetería no ve el pedido: $(detail)"
    fi
  else
    warn "7. No se pudo iniciar sesión como cafetería: $(detail)"
  fi
fi

finish 0
