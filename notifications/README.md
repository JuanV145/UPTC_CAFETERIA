# Notifications Service (Notificaciones) — Equipo C

Microservicio autónomo encargado de registrar las notificaciones del ciclo de vida de los pedidos (`ORDER_PAID`, `ORDER_READY`), simular su envío mediante logs JSON estructurados en `stdout` y permitir a los clientes consultarlas y marcarlas como leídas.

- **Tecnología:** Python 3.12 · FastAPI · Pydantic v2 · SQLAlchemy 2.x · Uvicorn · PostgreSQL 16
- **Puerto:** `8084` (`notifications-service`)
- **Contrato OpenAPI:** [`.docs/openapi.yaml`](.docs/openapi.yaml) · disponible en `/openapi.yaml`, `/openapi.json`, `/docs` y `/redoc`
- **Decisiones de arquitectura:**
  - [ADR001 — Stack tecnológico Equipo C](.docs/ADR001-team-C-technology.md)
  - [ADR003 — Despliegue distribuido y seguridad con el API Gateway](.docs/ADR003-distributed-deployment-and-gateway-security.md)
- **Operación y calidad (H4):**
  - [`deploy/DEPLOY.md`](deploy/DEPLOY.md) — Guía de despliegue HTTPS en producción (`cloudflared` / `caddy` + firewall `DOCKER-USER`)
  - [`deploy/smoke-test-gateway.ps1`](deploy/smoke-test-gateway.ps1) — Prueba de humo vía Gateway y verificación directa `401`
  - [`quality-tests/`](quality-tests/README.md) y [`.docs/quality-measurements.md`](.docs/quality-measurements.md) — Suite reproducible y mediciones empíricas de rendimiento y resiliencia

---

## Arquitectura y flujo de seguridad

Todas las peticiones externas e internas hacia `/api/v1/notifications*` llegan a través del **API Gateway (Equipo D)**, que valida el JWT emitido por Keycloak, descarta cabeceras falsificables del cliente e inyecta las cabeceras confiables:

- `X-Gateway-Secret`: secreto compartido verificado en tiempo constante (`hmac.compare_digest`). Si la variable `GATEWAY_SHARED_SECRET` está vacía o la cabecera falta/no coincide, toda ruta `/api/v1/*` responde **`401 UNAUTHORIZED`** (*fail-closed*).
- `X-User-ID`: UUID del sujeto autenticado (`sub` del token). En `POST /api/v1/notifications`, este valor pertenece a la cuenta técnica `svc-orders`, por lo que el destinatario real se toma **exclusivamente de `body.userId`**.
- `X-User-Role`: rol en `{CUSTOMER, CAFETERIA, ADMIN, SERVICE}`.
- `X-Correlation-ID`: UUID v4 propagado de extremo a extremo en respuestas y en logs JSON estructurados.

---

## Endpoints

| Método | Ruta | Rol requerido | Descripción |
|---|---|---|---|
| `GET` | `/health` | Público | Ejecuta `SELECT 1` real en PostgreSQL (`200 UP` o `503 SERVICE_NOT_READY`). |
| `GET` | `/openapi.yaml` | Público | Sirve el contrato aprobado `.docs/openapi.yaml`. |
| `GET` | `/docs`, `/redoc`, `/openapi.json` | Público | Documentación interactiva basada en `.docs/openapi.yaml`. |
| `POST` | `/api/v1/notifications` | `SERVICE` | Registra una notificación para `body.userId` (`ORDER_PAID` o `ORDER_READY`), emite log JSON simulando el envío y retorna `201` con `Location`. |
| `GET` | `/api/v1/notifications` | `CUSTOMER` | Retorna un arreglo JSON directo `[...]` con las notificaciones del usuario (`X-User-ID`), ordenadas de más reciente a más antigua. Filtro opcional `?isRead=true\|false`. |
| `PATCH` | `/api/v1/notifications/{notificationId}/read` | `CUSTOMER` | Marca la notificación como leída de forma idempotente (conservando el `readAt` original). `404` si no existe, `403` si pertenece a otro usuario. |

### Formato común de errores (`application/problem+json`)

Todos los errores (`400`, `401`, `403`, `404`, `500`, `503`) devuelven `Content-Type: application/problem+json` con exactamente los campos:
`timestamp`, `status`, `error`, `code`, `message`, `path`, `correlationId`, `details`.

| HTTP | `code` | Cuándo ocurre |
|---|---|---|
| `400` | `VALIDATION_ERROR` | Cuerpo inválido, campos extra, `type` desconocido, UUID inválido o `?isRead` distinto de `true`/`false`. |
| `401` | `UNAUTHORIZED` | Falta `X-Gateway-Secret`, secreto incorrecto, `GATEWAY_SHARED_SECRET` vacío, o `X-User-ID`/`X-User-Role` faltantes o inválidos. |
| `403` | `FORBIDDEN` | Rol no autorizado para la operación o intento de marcar como leída la notificación de otro usuario. |
| `404` | `NOTIFICATION_NOT_FOUND` | No existe una notificación con el `notificationId` indicado. |
| `500` | `INTERNAL_ERROR` | Error interno inesperado. |
| `503` | `SERVICE_NOT_READY` | Fallo de conectividad con PostgreSQL en `/health`. |

---

## Variables de entorno

| Variable | Por defecto | Descripción |
|---|---|---|
| `PORT` | `8084` | Puerto HTTP del servicio |
| `DATABASE_URL` | `postgresql+psycopg://notifications:notifications@localhost:5432/notifications` | Cadena de conexión SQLAlchemy a PostgreSQL |
| `GATEWAY_SHARED_SECRET` | vacío | Secreto compartido con el API Gateway (`X-Gateway-Secret`). Vacío rechaza `/api/v1/*` con `401`. |
| `LOG_LEVEL` | `INFO` | Nivel de logging JSON en `stdout` |
| `DB_INIT_MAX_ATTEMPTS` | `8` | Reintentos máximos al conectar a PostgreSQL en el arranque |
| `DB_INIT_BASE_DELAY_SECONDS` | `0.5` | Espera inicial (segundos) para backoff exponencial |
| `DB_INIT_MAX_DELAY_SECONDS` | `16.0` | Tope máximo (segundos) entre reintentos de arranque |

---

## Ejecución con Docker Compose (recomendado)

```bash
cd notifications
cp .env.example .env   # opcional en local; compose usa valores dev por defecto si no se define .env
docker compose up -d --build
```

Servicios levantados:
- `notifications-db`: PostgreSQL 16 en red aislada (`internal: true`) con healthcheck `pg_isready`.
- `notifications-service`: FastAPI en el puerto `8084` como usuario no-root (`10001`), `read_only: true`, `restart: unless-stopped` y healthcheck contra `http://127.0.0.1:8084/health`.

Verificación rápida:

```bash
curl -i http://localhost:8084/health
```

Prueba de auto-recuperación ante caída de BD:

```bash
docker compose stop notifications-db
curl -i http://localhost:8084/health        # -> 503 SERVICE_NOT_READY
docker compose start notifications-db
curl -i http://localhost:8084/health        # -> 200 UP sin intervención manual
```

---

## Ejecución local sin Docker

```powershell
python -m venv D:\Software2\.venvs\notifications
D:\Software2\.venvs\notifications\Scripts\python.exe -m pip install -r requirements-dev.txt

$env:GATEWAY_SHARED_SECRET = "dev-gateway-secret"
$env:DATABASE_URL = "sqlite+pysqlite:///./notifications.db"   # o PostgreSQL local
cd notifications
D:\Software2\.venvs\notifications\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8084
```

---

## Ejemplos de uso (simulando cabeceras del Gateway)

```powershell
$secret = "dev-gateway-secret"
$svcId = "00000000-0000-0000-0000-000000000099"
$anaId = "3fa85f64-5717-4562-b3fc-2c963f66afa6"
$orderId = "b7e1c0a2-1f3d-4c55-9a8e-2f6d7c1a9b10"

# 1. Orders (rol SERVICE) registra ORDER_PAID para Ana (body.userId)
$created = Invoke-RestMethod -Method Post -Uri "http://localhost:8084/api/v1/notifications" `
  -Headers @{ "X-Gateway-Secret" = $secret; "X-User-ID" = $svcId; "X-User-Role" = "SERVICE" } `
  -ContentType "application/json" `
  -Body (@{ userId = $anaId; orderId = $orderId; type = "ORDER_PAID" } | ConvertTo-Json)

# 2. Ana (rol CUSTOMER) consulta sus notificaciones (devuelve arreglo JSON directo)
Invoke-RestMethod -Method Get -Uri "http://localhost:8084/api/v1/notifications?isRead=false" `
  -Headers @{ "X-Gateway-Secret" = $secret; "X-User-ID" = $anaId; "X-User-Role" = "CUSTOMER" }

# 3. Ana marca la notificación como leída (idempotente)
Invoke-RestMethod -Method Patch -Uri "http://localhost:8084/api/v1/notifications/$($created.id)/read" `
  -Headers @{ "X-Gateway-Secret" = $secret; "X-User-ID" = $anaId; "X-User-Role" = "CUSTOMER" }
```

---

## Pruebas automatizadas

```powershell
$env:PYTHONDONTWRITEBYTECODE = "1"
cd notifications
D:\Software2\.venvs\notifications\Scripts\pytest.exe -v -o cache_dir=D:\Software2\.venvs\pytest_cache_notifications
```

---

## Despliegue en producción HTTPS y mediciones (H4)

- **Despliegue distribuido (`docker-compose.prod.yml`):** Ver [`deploy/DEPLOY.md`](deploy/DEPLOY.md). `notifications-db` opera aislada en `internal: true`, `notifications-service` corre endurecido (`read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `expose: ["8084"]`) y se publica únicamente mediante uno de dos perfiles excluyentes:
  - `--profile tunnel`: Cloudflare Tunnel (`cloudflare/cloudflared:latest`) + regla WAF restringida a la IP del Gateway (`150.136.104.39`).
  - `--profile caddy`: Caddy TLS (`caddy:2-alpine`) con [`deploy/Caddyfile`](deploy/Caddyfile) + reglas `DOCKER-USER` en `iptables`.
- **Prueba de humo:** [`deploy/smoke-test-gateway.ps1`](deploy/smoke-test-gateway.ps1).
- **Mediciones de calidad H4:** Ejecutar [`quality-tests/measure.py`](quality-tests/measure.py) según [`quality-tests/README.md`](quality-tests/README.md); resultados documentados en [`.docs/quality-measurements.md`](.docs/quality-measurements.md).
