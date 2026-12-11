# Orders Service (Pedidos) — Equipo B

Servicio de pedidos de la cafetería universitaria. Crea pedidos, calcula totales, coordina el pago con **Pagos**, avisa a **Notificaciones** y controla el ciclo de estados.

- **Tecnología:** Python 3.12 · FastAPI · PostgreSQL 16 · SQLAlchemy 2
- **Decisiones:** [ADR001](.docs/ADR001-team-B-technology.md) tecnología · [ADR002](.docs/ADR002-team-B-failure-handling.md) manejo de fallos · [ADR003](.docs/ADR003-team-B-service-to-service-security.md) seguridad entre servicios
- **Contrato:** [`.docs/openapi.yaml`](.docs/openapi.yaml) (OpenAPI 3.0.3)
- **Operación:** [despliegue paso a paso](deploy/DEPLOY.md) · [firewall](deploy/FIREWALL.md)
- **Calidad:** [colección Postman](.docs/postman/) · [mediciones](.docs/quality-measurements.md) · [cómo medir](quality-tests/README.md)
- **Puerto:** `8082`
- **Swagger UI:** http://localhost:8082/docs. Sirve para leer el contrato; "Try it out" no envía las cabeceras del gateway y responde 401. Para probar, usar Postman o los ejemplos de abajo.

## Ejecutar con Docker (recomendado)

```bash
cd orders
docker compose up --build
```

Esto levanta:

| Contenedor | Puerto | Qué es |
|---|---|---|
| `orders-service` | 8082 | Este servicio |
| `orders-db` | — | PostgreSQL 16 propio de Pedidos |
| `menu-mock` | 8081 | Simulación del Menú (equipo A) |
| `payments-mock` | 8083 | Simulación de Pagos (equipo C) |
| `notifications-mock` | 8084 | Simulación de Notificaciones (equipo C) |
| `keycloak-mock` | 8180 | Simulación del endpoint de tokens de Keycloak (equipo D) |

Comprobar que está listo:

```bash
curl http://localhost:8082/health
# {"status":"UP","service":"orders-service","timestamp":"..."}
```

> Este compose es solo para desarrollo: usa simulaciones y secretos `dev-...`. Para el sistema real, ver [Despliegue en producción](#despliegue-en-producción).

## Ejecutar sin Docker

```bash
cd orders
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
# Necesita un PostgreSQL local, o usa SQLite solo para probar:
DATABASE_URL=sqlite+pysqlite:///./orders.db GATEWAY_SHARED_SECRET=dev-gateway-secret uvicorn app.main:app --port 8082
```

## Variables de entorno

| Variable | Por defecto | Descripción |
|---|---|---|
| `PORT` | `8082` | Puerto HTTP |
| `DATABASE_URL` | `postgresql+psycopg://orders:orders@localhost:5432/orders` | Conexión a la base de datos |
| `API_GATEWAY_URL` | `http://localhost:8080` | URL base del API Gateway |
| `MENU_SERVICE_URL` | `API_GATEWAY_URL` | URL base para el Menú; definirla solo para usar una simulación |
| `PAYMENTS_SERVICE_URL` | `API_GATEWAY_URL` | Igual, para Pagos |
| `NOTIFICATIONS_SERVICE_URL` | `API_GATEWAY_URL` | Igual, para Notificaciones |
| `KEYCLOAK_TOKEN_URL` | `http://localhost:8180/realms/cafeteria/protocol/openid-connect/token` | Endpoint de tokens |
| `SERVICE_CLIENT_ID` | `svc-orders` | Cliente de servicio en Keycloak |
| `SERVICE_CLIENT_SECRET` | vacío | **Secreto** del cliente de servicio (`KC_SVC_ORDERS_SECRET` del equipo D) |
| `GATEWAY_SHARED_SECRET` | vacío | **Secreto** que debe traer `X-Gateway-Secret`. Vacío = todo responde 401 |
| `HTTP_TIMEOUT_SECONDS` | `3` | Tiempo límite de Menú, Pagos y Keycloak |
| `NOTIFICATIONS_TIMEOUT_SECONDS` | `2` | Tiempo límite de Notificaciones |
| `SEED_DATA` | `true` | Carga pedidos de ejemplo si la tabla está vacía |
| `LOG_LEVEL` | `INFO` | Nivel de log |

Solo para `docker-compose.prod.yml`:

| Variable | Por defecto | Descripción |
|---|---|---|
| `POSTGRES_DB` · `POSTGRES_USER` | `orders` | Base de datos y usuario de `orders-db` |
| `POSTGRES_PASSWORD` | obligatoria | **Secreto.** Solo letras y números: forma parte de una URL |
| `ORDERS_DOMAIN` | — | Dominio público (perfil `caddy`) |
| `CERTS_DIR` | `./deploy/certs` | Carpeta con `cert.pem` y `key.pem` (perfil `caddy`) |
| `CLOUDFLARE_TUNNEL_TOKEN` | — | **Secreto** del túnel (perfil `tunnel`) |

Una variable vacía cuenta como no definida. En producción, `SEED_DATA` es `false` por defecto.

## Seguridad e integración

```
Cliente ──► API Gateway ──X-Gateway-Secret, X-User-*──► Pedidos
                ▲                                          │
                └── Authorization: Bearer <token SERVICE> ─┘ ──► Menú, Pagos, Notificaciones
```

- **Entrada:** toda ruta `/api/v1/*` exige `X-Gateway-Secret` igual a `GATEWAY_SHARED_SECRET`. Si falta, no coincide o el servicio no tiene secreto configurado, responde 401 `UNAUTHORIZED` antes de leer `X-User-ID` y `X-User-Role`. `/health`, `/docs` y `/openapi.json` no lo exigen.
- **Salida:** Pedidos obtiene un token con rol `SERVICE` de Keycloak (`client_credentials`, cliente `svc-orders`), lo guarda en memoria y lo renueva 30 s antes de expirar. Con él llama a Menú, Pagos y Notificaciones **a través del gateway**. Ante un 401 renueva el token y reintenta una sola vez.
- **Identidad:** en esas llamadas no se envían `X-User-*`. El dueño del pedido va en el cuerpo (`userId`).
- **Límite del gateway (429):** el log muestra `GATEWAY_RATE_LIMITED` y se responde 503 sin reintentar.
- **Pago con tiempo vencido:** si Pagos no responde a tiempo, el log muestra `AMBIGUOUS_PAYMENT_TIMEOUT`. El pedido queda `CREATED` y volver a pagarlo es seguro (ver [ADR002](.docs/ADR002-team-B-failure-handling.md)).
- **Secretos:** nunca se escriben en los logs ni en el repositorio.

Detalle y alternativas: [ADR003](.docs/ADR003-team-B-service-to-service-security.md).

## Endpoints

Todas las rutas externas pasan por el API Gateway, que valida el token y envía `X-User-ID`, `X-User-Role`, `X-Correlation-ID` y `X-Gateway-Secret`.

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/health` | Público | Estado del servicio |
| POST | `/api/v1/orders` | CUSTOMER | Crea un pedido (consulta el Menú, copia nombre y precio, calcula el total) → `CREATED` |
| GET | `/api/v1/orders` | Cualquiera | CUSTOMER ve los suyos; CAFETERIA y ADMIN ven todos y filtran con `?status=` |
| GET | `/api/v1/orders/{orderId}` | Dueño, CAFETERIA, ADMIN | Detalle |
| POST | `/api/v1/orders/{orderId}/pay` | Dueño | Cobra con Pagos → `PAID` y notifica `ORDER_PAID` |
| PATCH | `/api/v1/orders/{orderId}/status` | CAFETERIA | `PAID → IN_PREPARATION → READY → DELIVERED`; al pasar a `READY` notifica `ORDER_READY` |
| POST | `/api/v1/orders/{orderId}/cancel` | Dueño | Solo si está en `CREATED` |

### Ciclo de vida

```
CREATED ──► PAID ──► IN_PREPARATION ──► READY ──► DELIVERED
   │
   └──► CANCELLED   (solo antes de pagar)
```

Cualquier otro cambio responde **409 `INVALID_TRANSITION`**.

### Códigos de error

Todas las respuestas de error usan el formato común (`application/problem+json`): `timestamp`, `status`, `error`, `code`, `message`, `path`, `correlationId` y `details`.

| HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Cuerpo, UUID o filtro inválido; producto repetido en el pedido |
| 401 | `UNAUTHORIZED` | Falta `X-Gateway-Secret` o no coincide; faltan las cabeceras de identidad |
| 403 | `FORBIDDEN` | El rol no puede hacer esa operación |
| 404 | `ORDER_NOT_FOUND` | No existe el pedido o es de otro cliente |
| 409 | `PRODUCT_NOT_AVAILABLE` | Un producto está agotado |
| 409 | `INVALID_TRANSITION` | Cambio de estado no permitido |
| 422 | `PRODUCT_NOT_FOUND` | Un producto no existe o fue retirado |
| 422 | `INSUFFICIENT_BALANCE` | Pagos rechazó por saldo; el pedido sigue en `CREATED` |
| 503 | `MENU_SERVICE_UNAVAILABLE` / `PAYMENTS_SERVICE_UNAVAILABLE` | Menú o Pagos no responde; no se modificó nada |

## Ejemplos (directo al servicio, simulando las cabeceras del gateway)

`dev-gateway-secret` es el valor del compose de desarrollo.

```bash
SECRET="X-Gateway-Secret: dev-gateway-secret"

# Crear el pedido de Ana: almuerzo + jugo = 16000
curl -s -X POST http://localhost:8082/api/v1/orders \
  -H "$SECRET" -H "X-User-ID: ana" -H "X-User-Role: CUSTOMER" -H "Content-Type: application/json" \
  -d '{"items":[{"productId":"94e4c10e-1332-48f9-b50f-d8eeae97d2e0","quantity":1},
               {"productId":"54363db5-b4cc-4191-b85f-08ed768d5a2b","quantity":1}]}'

# Pagarlo (usa el id devuelto)
curl -s -X POST http://localhost:8082/api/v1/orders/<id>/pay -H "$SECRET" -H "X-User-ID: ana" -H "X-User-Role: CUSTOMER"

# La cafetería avanza el estado
curl -s -X PATCH http://localhost:8082/api/v1/orders/<id>/status \
  -H "$SECRET" -H "X-User-ID: staff" -H "X-User-Role: CAFETERIA" -H "Content-Type: application/json" \
  -d '{"status":"IN_PREPARATION"}'
```

Las simulaciones exigen `Authorization: Bearer <cualquier valor>` en `/api/v1/*`, como el gateway.

Productos en la simulación del Menú:

| Producto | id | Precio | Disponible |
|---|---|---|---|
| Executive lunch | `94e4c10e-1332-48f9-b50f-d8eeae97d2e0` | 12000 | Sí |
| Natural juice | `54363db5-b4cc-4191-b85f-08ed768d5a2b` | 4000 | Sí |
| Fruit salad | `a1b2c3d4-0000-4000-8000-0000000000ff` | 6000 | **No** (para probar 409) |
| Family lunch | `a1b2c3d4-0000-4000-8000-00000000beef` | 60000 | Sí (para probar saldo insuficiente) |

### Prueba manual en Windows (PowerShell)

Con el compose de desarrollo levantado:

```powershell
$base  = "http://localhost:8082/api/v1/orders"
$ana   = @{ "X-Gateway-Secret" = "dev-gateway-secret"; "X-User-ID" = "$([guid]::NewGuid())"; "X-User-Role" = "CUSTOMER" }
$staff = @{ "X-Gateway-Secret" = "dev-gateway-secret"; "X-User-ID" = "staff"; "X-User-Role" = "CAFETERIA" }

Invoke-RestMethod http://localhost:8082/health

# Crear: almuerzo + jugo = 16000
$body = @{ items = @(
    @{ productId = "94e4c10e-1332-48f9-b50f-d8eeae97d2e0"; quantity = 1 },
    @{ productId = "54363db5-b4cc-4191-b85f-08ed768d5a2b"; quantity = 1 }) } | ConvertTo-Json -Depth 4
$order = Invoke-RestMethod $base -Method Post -Headers $ana -ContentType "application/json" -Body $body
$order

# Pagar, consultar y avanzar el estado
Invoke-RestMethod "$base/$($order.id)/pay" -Method Post -Headers $ana
Invoke-RestMethod "$base/$($order.id)" -Headers $ana
foreach ($status in "IN_PREPARATION", "READY", "DELIVERED") {
    $change = @{ status = $status } | ConvertTo-Json
    (Invoke-RestMethod "$base/$($order.id)/status" -Method Patch -Headers $staff -ContentType "application/json" -Body $change).status
}

# Un error: pagar otra vez -> 409 INVALID_TRANSITION
try { Invoke-RestMethod "$base/$($order.id)/pay" -Method Post -Headers $ana }
catch { [int]$_.Exception.Response.StatusCode; $_.ErrorDetails.Message }
```

## Datos semilla

Con `SEED_DATA=true` se cargan 6 pedidos de ejemplo, uno por estado, del usuario `00000000-0000-0000-0000-00000000c0de`. Se ven con `GET /api/v1/orders` usando el rol CAFETERIA o ADMIN.

## Pruebas

```bash
pip install -r requirements-dev.txt
pytest
```

No necesitan red, Docker ni PostgreSQL. Cubren:
- las reglas del ciclo de vida, revisando todas las transiciones;
- el escenario "el almuerzo de Ana" completo;
- todos los casos negativos del enunciado;
- la resiliencia (Notificaciones, Menú o Pagos caídos);
- `X-Gateway-Secret`, roles y visibilidad;
- los clientes HTTP y el token de servicio, con `httpx.MockTransport`;
- la configuración y el arranque;
- la validación de las respuestas contra los esquemas del contrato.

### Prueba de resiliencia con Docker

1. Levantar todo: `docker compose up -d --build`.
2. Crear un pedido y guardar su `id` (ver [Ejemplos](#ejemplos-directo-al-servicio-simulando-las-cabeceras-del-gateway)).
3. Detener Notificaciones: `docker compose stop notifications-mock`.
4. Pagar el pedido → responde **200** y queda `PAID`.
5. Avanzarlo a `IN_PREPARATION` y a `READY` → ambos responden **200**.
6. Ver la falla registrada con su `correlationId`: `docker compose logs orders-service | grep WARNING`.
7. Reiniciar: `docker compose start notifications-mock`. El siguiente pedido notifica sin intervención.
8. Bajar todo: `docker compose down`.

Con un contenedor detenido, el nombre deja de resolverse y la respuesta puede tardar unos segundos: el tiempo límite HTTP no cubre la resolución DNS.

### Colección Postman

[`.docs/postman/`](.docs/postman/) tiene una colección y dos entornos. Importar los tres archivos, elegir el entorno y ejecutar las carpetas **en orden**.

| Entorno | Contra qué | Cabeceras |
|---|---|---|
| `orders-service.local` | Compose de desarrollo | `X-Gateway-Secret` y `X-User-*` simuladas |
| `orders-service.gateway` | Gateway real | `Authorization: Bearer`; ninguna cabecera de identidad |

Un *pre-request script* decide las cabeceras según la variable `mode`. La carpeta "Security" se salta en modo `gateway`.

**Local, por línea de comandos** (Node.js, sin instalar nada global):

```bash
docker compose up -d --build
docker compose restart payments-mock     # devuelve a 50000 la billetera simulada
npx --yes newman run .docs/postman/orders-service.postman_collection.json -e .docs/postman/orders-service.local.postman_environment.json
```

Cada corrida gasta 20000 COP del mismo cliente, por eso se reinicia `payments-mock` antes.

**Gateway:** pegar en el entorno los `accessToken` de `POST /api/v1/auth/login` de dos clientes y un usuario de cafetería (`customerToken`, `otherCustomerToken`, `staffToken`), solo como *Current value*, y no exportar ese archivo al repositorio. Crea y paga pedidos reales. El primer cliente necesita entre 20000 y 79999 COP de saldo para que funcione la prueba de saldo insuficiente (60000 COP), y el Menú debe tener el almuerzo a 12000 y el jugo a 4000.

## Despliegue en producción

Guía completa, con verificación y errores típicos: [`deploy/DEPLOY.md`](deploy/DEPLOY.md). Resumen:

Solo `orders-service` y `orders-db`, sin simulaciones. El puerto 8082 y la base de datos no se publican; el contenedor del servicio corre sin root, sin capacidades y con sistema de archivos de solo lectura.

```bash
cd orders
cp .env.example .env     # y reemplazar cada CHANGE_ME

# Opción A: Caddy con TLS en 80/443
docker compose -f docker-compose.prod.yml --env-file .env --profile caddy up -d --build

# Opción B: Cloudflare Tunnel, sin puertos de entrada
docker compose -f docker-compose.prod.yml --env-file .env --profile tunnel up -d --build
```

- **Caddy:** poner `cert.pem` y `key.pem` (Origin Certificate de Cloudflare) en `CERTS_DIR` y definir `ORDERS_DOMAIN`. La alternativa con Let's Encrypt está en [`deploy/Caddyfile`](deploy/Caddyfile).
- **Túnel:** en Cloudflare, apuntar el *public hostname* a `http://orders-service:8082` y definir `CLOUDFLARE_TUNNEL_TOKEN`.
- **Firewall (obligatorio):** [`deploy/FIREWALL.md`](deploy/FIREWALL.md). Docker se salta ufw, así que no basta con las reglas habituales.
- **Equipo D:** enviar `ORDERS_UPSTREAM` y recibir `GATEWAY_SHARED_SECRET` y `KC_SVC_ORDERS_SECRET`.

Comprobar: `curl https://cafe-api.yung-accountant.com/health/orders`. Si la base de datos no responde tras 30 intentos, el proceso termina y Docker lo reinicia.

### Producción en la VPS del equipo D

Pedidos también puede correr junto al gateway, dentro de su red Docker (`ORDERS_UPSTREAM=http://orders-service:8082`), con `docker-compose.platform.yml`. Paso a paso: [`deploy/PLATFORM-VPS.md`](deploy/PLATFORM-VPS.md).

### Producción en un PC con Windows (túnel rápido de Cloudflare)

Para publicar el servicio desde un PC sin VPS ni dominio, con `cloudflared` instalado en Windows y una URL `https://<algo>.trycloudflare.com`. `docker-compose.quicktunnel.yml` publica el 8082 **solo en `127.0.0.1`**: ningún equipo del Wi-Fi o la LAN entra sin pasar por el túnel, y `orders-db` sigue sin puertos.

| Script (en `orders\`) | Qué hace |
|---|---|
| `powershell -ExecutionPolicy Bypass -File .\deploy\start-prod-tunnel.ps1` | Arranca Docker si hace falta, levanta `orders-db` y `orders-service`, verifica 401/200 del secreto, inicia `cloudflared` (lo instala con winget si falta), prueba la URL pública, la imprime y la copia al portapapeles. Si el túnel ya corría, reutiliza la misma URL (`-NewUrl` fuerza una nueva). |
| `powershell -ExecutionPolicy Bypass -File .\deploy\get-tunnel-url.ps1` | Muestra la URL actual y si responde 200, local y públicamente. |
| `powershell -ExecutionPolicy Bypass -File .\deploy\update-service-secret.ps1` | Pide `SERVICE_CLIENT_SECRET` sin mostrarlo, lo valida contra Keycloak (rol `SERVICE`), cambia solo esa línea de `.env` y recrea solo `orders-service`. No toca `cloudflared`: la URL no cambia. |

- Necesita un `.env` real en `orders\` (copia de `.env.example`). Nunca se sube a Git ni entra en la imagen.
- `deploy\tunnel.log` y `deploy\runtime\` (PID, URL, último chequeo) están en `.gitignore`.
- **La URL cambia** cada vez que se crea un túnel nuevo (por ejemplo, al reiniciar el PC). Hay que avisar al equipo D para que actualice `ORDERS_UPSTREAM`. Para algo estable, usar el perfil `tunnel` con un túnel con nombre (ver arriba).
- Los túneles rápidos de Cloudflare son para pruebas y demos: no tienen garantía de disponibilidad.
- Si existe `%USERPROFILE%\.cloudflared\config.yml`, `cloudflared` no crea túneles rápidos: hay que renombrar ese archivo.

## Equivalencias entre el enunciado y la implementación

El enunciado está en español y los equipos acordaron una convención en inglés: ver el [ADR006 del equipo D](../gateway/.docs/ADR006-team-D-english-convention.md) y el acta del consejo de arquitectura.

| Tipo | Enunciado | Implementación |
|---|---|---|
| Ruta | `/pedidos` | `/orders` |
| Ruta | `/pagar` | `/pay` |
| Ruta | `/estado` | `/status` |
| Ruta | `/cancelar` | `/cancel` |
| Filtro | `?estado=` | `?status=` |
| Rol | `CLIENTE` | `CUSTOMER` |
| Cabecera | `X-Usuario-Id` | `X-User-ID` |
| Cabecera | `X-Usuario-Rol` | `X-User-Role` |
| Estado | `CREADO` | `CREATED` |
| Estado | `PAGADO` | `PAID` |
| Estado | `EN_PREPARACION` | `IN_PREPARATION` |
| Estado | `LISTO` | `READY` |
| Estado | `ENTREGADO` | `DELIVERED` |
| Estado | `CANCELADO` | `CANCELLED` |
| Código | `TRANSICION_INVALIDA` | `INVALID_TRANSITION` |
| Código | `PRODUCTO_NO_DISPONIBLE` | `PRODUCT_NOT_AVAILABLE` |
| Código | `SALDO_INSUFICIENTE` | `INSUFFICIENT_BALANCE` |
| Notificación | `PEDIDO_PAGADO` | `ORDER_PAID` |
| Notificación | `PEDIDO_LISTO` | `ORDER_READY` |

## Logs y trazabilidad

Cada línea incluye el `X-Correlation-ID`, y ese mismo valor se envía a Menú, Pagos y Notificaciones:

```
INFO [orders-service] [correlationId=aaaaaaaa-...] app.service - Order 5eeb... PAID with payment 0425...
WARNING [orders-service] [correlationId=aaaaaaaa-...] app.clients - Notification ORDER_PAID for order 5eeb... could not be sent (...). The order flow continues.
```

## Estructura

```
orders/
├── app/
│   ├── main.py            # App, middleware de correlación, /health, Swagger con el contrato
│   ├── routes.py          # Endpoints
│   ├── service.py         # Reglas de negocio
│   ├── lifecycle.py       # Máquina de estados
│   ├── clients.py         # Llamadas a Menú, Pagos y Notificaciones por el gateway
│   ├── service_token.py   # Token SERVICE de svc-orders, con caché
│   ├── http_client.py     # httpx.Client compartido
│   ├── security.py        # X-Gateway-Secret e identidad desde las cabeceras del gateway
│   ├── errors.py          # Formato común de errores
│   ├── models.py          # Tablas orders y order_items
│   ├── schemas.py         # Cuerpos de petición y respuesta
│   ├── seed.py            # Datos semilla
│   ├── database.py · config.py · logging_config.py
├── .docs/                 # Contrato OpenAPI, ADR, mediciones y colección Postman
├── deploy/                # Guías de despliegue y firewall, Caddyfile y scripts de verificación
├── mocks/                 # Simulaciones de los otros servicios
├── quality-tests/         # Mediciones de rendimiento, disponibilidad y resiliencia
├── tests/
├── docker-compose.yml     # Desarrollo, con simulaciones
├── docker-compose.prod.yml
├── Dockerfile · requirements*.txt · .env.example
```

## Pendientes con otros equipos

- **Menú (A), Pagos y Notificaciones (C):** sin pendientes para Pedidos. El 30 de noviembre, por el gateway, sus `/health` respondían 200 y un pedido real se creó (precios del Menú real), se pagó (201 de Pagos) y generó `ORDER_PAID` y `ORDER_READY` (201 de Notificaciones). Pagos descuenta del `userId` del cuerpo y no guarda los pagos rechazados.
- **Gateway (D):**
  - registrar `ORDERS_UPSTREAM` (o alojar Pedidos en su VPS: [`deploy/PLATFORM-VPS.md`](deploy/PLATFORM-VPS.md));
  - revisar el límite de peticiones para la IP de Pedidos;
  - `PATCH /status`: su política permite `ADMIN`, pero nuestro contrato solo `CAFETERIA` (un `ADMIN` recibe 403).
- **Mensajes listos para enviar:** al final de [`deploy/DEPLOY.md`](deploy/DEPLOY.md).
- **Códigos de error en inglés:** se usan los nombres en inglés para que coincidan con los demás contratos (`INSUFFICIENT_BALANCE` de Pagos). Las pruebas Newman del equipo D deben usar estos nombres.
