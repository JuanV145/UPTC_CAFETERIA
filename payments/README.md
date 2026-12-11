# Payments Service (Pagos) — Equipo C

Microservicio autónomo responsable de los monederos de clientes, saldos simulados en COP (enteros), cobros atómicos e idempotentes de pedidos y recargas administrativas.

- **Stack:** Python 3.12 · FastAPI · Pydantic v2 · SQLAlchemy 2.x · PostgreSQL 16 · Uvicorn
- **Puerto:** `8083` (`payments-service`)
- **Contrato OpenAPI 3.0.3:** [`.docs/openapi.yaml`](.docs/openapi.yaml) (también servido en `GET /openapi.yaml`, `/docs`, `/redoc` y `/openapi.json`)
- **Decisiones de arquitectura:**
  - [ADR001](.docs/ADR001-team-C-technology.md) — Elección tecnológica
  - [ADR002](.docs/ADR002-payment-idempotency-and-resilience.md) — Idempotencia por `orderId` y no-congelación de rechazos `422`
  - [ADR003](.docs/ADR003-distributed-deployment-and-gateway-security.md) — Despliegue distribuido y seguridad `X-Gateway-Secret`
- **Operación y calidad (H4):**
  - [`deploy/DEPLOY.md`](deploy/DEPLOY.md) — Guía de despliegue HTTPS en producción (`cloudflared` / `caddy` + firewall `DOCKER-USER`)
  - [`deploy/smoke-test-gateway.ps1`](deploy/smoke-test-gateway.ps1) — Prueba de humo vía Gateway y verificación directa `401`
  - [`quality-tests/`](quality-tests/README.md) y [`.docs/quality-measurements.md`](.docs/quality-measurements.md) — Suite reproducible y mediciones empíricas de rendimiento y resiliencia

---

## 1. Quick Start con Docker Compose

```bash
cd payments
cp .env.example .env   # opcional en dev; en producción reemplazar CHANGE_ME
docker compose up --build
```

Servicios levantados:
- `payments-db`: PostgreSQL 16 en red privada (`internal: true`, sin puertos expuestos al host).
- `payments-service`: FastAPI en `http://127.0.0.1:8083`, conectado a `payments-db` tras pasar `pg_isready`, con usuario no-root (`10001`), `restart: unless-stopped` y `HEALTHCHECK` real contra `GET /health`.

Verificación rápida:
```bash
curl -s http://127.0.0.1:8083/health
# {"status":"UP","service":"payments-service","timestamp":"..."}
```

---

## 2. Ejecución Local y Pruebas (`pytest`)

Se recomienda usar un entorno virtual fuera del repositorio:

```powershell
python -m venv D:\Software2\.venvs\payments
D:\Software2\.venvs\payments\Scripts\pip install -r payments\requirements-dev.txt
```

Ejecutar pruebas sin generar `__pycache__` ni `.pytest_cache` dentro del repositorio:

```powershell
$env:PYTHONDONTWRITEBYTECODE="1"
D:\Software2\.venvs\payments\Scripts\pytest.exe -v -o cache_dir=D:\Software2\.venvs\pytest_cache_payments payments\tests
```

Ejecución local directa (SQLite temporal o PostgreSQL local):

```powershell
$env:DATABASE_URL="sqlite+pysqlite:///./payments_local.db"
$env:GATEWAY_SHARED_SECRET="dev-gateway-secret"
uvicorn app.main:app --app-dir payments --host 127.0.0.1 --port 8083
```

---

## 3. Variables de Entorno

| Variable | Default | Descripción |
|---|---|---|
| `PORT` | `8083` | Puerto HTTP del servicio |
| `DATABASE_URL` | `postgresql+psycopg://payments:payments@localhost:5432/payments` | Cadena de conexión SQLAlchemy 2 |
| `GATEWAY_SHARED_SECRET` | `""` (vacío) | Secreto compartido con el API Gateway (`X-Gateway-Secret`). **Fail-closed:** si está vacío, toda ruta `/api/v1/*` responde `401 UNAUTHORIZED` |
| `INITIAL_WALLET_BALANCE` | `50000` | Saldo inicial COP al auto-crear un monedero |
| `LOG_LEVEL` | `INFO` | Nivel de logging JSON a `stdout` |
| `DB_CONNECT_ATTEMPTS` | `10` | Intentos de conexión a BD al iniciar |
| `DB_RETRY_INITIAL_SECONDS` | `0.5` | Espera inicial (backoff exponencial) |
| `DB_RETRY_MAX_SECONDS` | `8.0` | Tope máximo entre reintentos de BD |

---

## 4. Seguridad, Contratos y Reglas de Negocio

### Autenticación del Gateway (`X-Gateway-Secret` + Identidad)
- **Rutas públicas (sin `X-Gateway-Secret`):** `GET /health`, `GET /openapi.yaml`, `/docs`, `/redoc`, `/openapi.json`.
- **Todas las rutas `/api/v1/*`:**
  1. Verifican `X-Gateway-Secret` en tiempo constante (`hmac.compare_digest`) contra `GATEWAY_SHARED_SECRET`. Si falta, no coincide o la variable está vacía → `401 UNAUTHORIZED`.
  2. Exigen `X-User-ID` (UUID válido) y `X-User-Role` en `{CUSTOMER, CAFETERIA, ADMIN, SERVICE}` → si faltan o son inválidos → `401 UNAUTHORIZED`.
  3. Validan autorización por rol y propiedad → `403 FORBIDDEN`.

### Endpoints

| Método | Ruta | Roles permitidos | Regla clave |
|---|---|---|---|
| `GET` | `/health` | Público | Ejecuta `SELECT 1` real; responde `200 UP` o `503 SERVICE_NOT_READY` |
| `GET` | `/openapi.yaml` | Público | Sirve el contrato `payments/.docs/openapi.yaml` |
| `GET` | `/api/v1/wallets/me` | `CUSTOMER` | Usa `X-User-ID`; auto-crea monedero con `50000` COP si no existe |
| `POST` | `/api/v1/wallets/{userId}/top-ups` | `ADMIN` | Auto-crea monedero si falta, bloquea fila (`FOR UPDATE`), suma `amount > 0` y retorna `201` |
| `POST` | `/api/v1/payments` | `SERVICE` | **Usa `body.userId`** (nunca `X-User-ID` de `svc-orders`). Idempotente por `orderId` |
| `GET` | `/api/v1/payments/{paymentId}` | `CUSTOMER` (dueño) o `ADMIN` | `404 PAYMENT_NOT_FOUND` si no existe; `403 FORBIDDEN` si pertenece a otro cliente |

### Validación, Formato de Error e Idempotencia
- **Formato único `application/problem+json`:** `timestamp`, `status`, `error`, `code`, `message`, `path`, `correlationId`, `details`.
- **Validación estricta (`400 VALIDATION_ERROR`):** Todos los esquemas de entrada usan `extra="forbid"` y montos COP enteros positivos (`amount > 0`, rechazando `float`, `bool` y strings). Nunca devuelve `422` por validación de entrada.
- **Saldo insuficiente (`422 INSUFFICIENT_BALANCE`):** Hace `rollback()` limpio sin guardar registro bloqueante para `orderId`. Tras una recarga `ADMIN`, reintentar el mismo `orderId` se aprueba (`201 APPROVED`).
- **Concurrencia:** Auto-creación atómica (`ON CONFLICT DO NOTHING`) + bloqueo de fila `SELECT ... FOR UPDATE` + `CHECK (balance >= 0)` en BD + recuperación idempotente de colisiones `IntegrityError`.

---

## 5. Prueba Manual Rápida (simulando cabeceras del Gateway)

```bash
SECRET="X-Gateway-Secret: dev-gateway-secret"
ANA_ID="3fa85f64-5717-4562-b3fc-2c963f66afa6"
SVC_ID="00000000-0000-4000-8000-000000000001"
ADM_ID="00000000-0000-4000-8000-000000000002"

# 1) Consultar saldo inicial de Ana -> 50000
curl -s http://127.0.0.1:8083/api/v1/wallets/me \
  -H "$SECRET" -H "X-User-ID: $ANA_ID" -H "X-User-Role: CUSTOMER"

# 2) Cobro interno desde svc-orders (16000) -> 201 APPROVED, remainingBalance=34000
curl -s -i -X POST http://127.0.0.1:8083/api/v1/payments \
  -H "$SECRET" -H "X-User-ID: $SVC_ID" -H "X-User-Role: SERVICE" \
  -H "Content-Type: application/json" \
  -d "{\"orderId\":\"ord-ana-1\",\"userId\":\"$ANA_ID\",\"amount\":16000}"

# 3) Cobro sin saldo suficiente (60000) -> 422 INSUFFICIENT_BALANCE (no congela ord-ana-2)
curl -s -i -X POST http://127.0.0.1:8083/api/v1/payments \
  -H "$SECRET" -H "X-User-ID: $SVC_ID" -H "X-User-Role: SERVICE" \
  -H "Content-Type: application/json" \
  -d "{\"orderId\":\"ord-ana-2\",\"userId\":\"$ANA_ID\",\"amount\":60000}"

# 4) Recarga ADMIN (30000) -> 201 balance=64000
curl -s -X POST "http://127.0.0.1:8083/api/v1/wallets/$ANA_ID/top-ups" \
  -H "$SECRET" -H "X-User-ID: $ADM_ID" -H "X-User-Role: ADMIN" \
  -H "Content-Type: application/json" -d '{"amount":30000}'

# 5) Reintento del mismo orderId (ord-ana-2) -> 201 APPROVED, remainingBalance=4000
curl -s -i -X POST http://127.0.0.1:8083/api/v1/payments \
  -H "$SECRET" -H "X-User-ID: $SVC_ID" -H "X-User-Role: SERVICE" \
  -H "Content-Type: application/json" \
  -d "{\"orderId\":\"ord-ana-2\",\"userId\":\"$ANA_ID\",\"amount\":60000}"
```

---

## 6. Trazabilidad y Despliegue en Producción

- Cada petición lee/valida `X-Correlation-ID` (o genera un UUID v4), lo propaga en la cabecera de respuesta (incluidos errores) y emite una línea JSON estructurada a `stdout`:
  ```json
  {"timestamp":"2026-11-30T18:00:00.123Z","level":"INFO","service":"payments-service","correlationId":"...","method":"POST","path":"/api/v1/payments","status":201,"latencyMs":4.21,"message":"POST /api/v1/payments -> 201"}
  ```
- **Despliegue distribuido HTTPS (`docker-compose.prod.yml`):** Ver la guía paso a paso en [`deploy/DEPLOY.md`](deploy/DEPLOY.md). `payments-db` permanece en `internal: true`, `payments-service` corre endurecido (`read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `expose: ["8083"]`) y se expone únicamente mediante un perfil excluyente:
  - `--profile tunnel`: Cloudflare Tunnel (`cloudflare/cloudflared:latest`) + regla WAF restringida a la IP del Gateway (`150.136.104.39`).
  - `--profile caddy`: Caddy TLS (`caddy:2-alpine`) con [`deploy/Caddyfile`](deploy/Caddyfile) + reglas `DOCKER-USER` en `iptables`.
- **Mediciones de calidad H4:** Ejecutar [`quality-tests/measure.py`](quality-tests/measure.py) según [`quality-tests/README.md`](quality-tests/README.md); los resultados empíricos están documentados en [`.docs/quality-measurements.md`](.docs/quality-measurements.md).
