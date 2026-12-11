# Mediciones de Calidad — Payments Service

Script reproducible para medir **rendimiento bajo concurrencia** (15 workers/VUs), **idempotencia** (cero cobros dobles) y **disponibilidad/resiliencia** (caída y recuperación de `payments-db`) contra PostgreSQL 16 en Docker.

Los resultados reales registrados para el Hito 4 se encuentran en [`../.docs/quality-measurements.md`](../.docs/quality-measurements.md).

## Requisitos

- Docker y Docker Compose v2 levantando `payments-db` + `payments-service` (`docker-compose.yml`).
- Python 3.12+ con `httpx` (por ejemplo `D:\Software2\.venvs\contract-tests` o `payments/requirements-dev.txt`).

## Reproducción paso a paso

1. Levantar el servicio con PostgreSQL 16 (usando un `.env` fuera del repositorio para no guardar secretos):
   ```powershell
   cd payments
   docker compose --env-file D:\Software2\.venvs\payments.bench.env up -d --build --wait
   ```

2. Ejecutar la suite completa (sin dejar `__pycache__` en el repositorio):
   ```powershell
   D:\Software2\.venvs\contract-tests\Scripts\python.exe -B quality-tests\measure.py `
     --env-file D:\Software2\.venvs\payments.bench.env
   ```

3. Apagar contenedores y volúmenes temporales al finalizar:
   ```powershell
   docker compose --env-file D:\Software2\.venvs\payments.bench.env down -v
   ```

## Qué mide `measure.py`

| Escenario | Carga | Validaciones clave |
|---|---|---|
| **A** (`POST /api/v1/payments`) | 300 pagos nuevos a usuarios distintos, 15 workers | `201 APPROVED`, `remainingBalance=34000`, RPS, min, p50, p95, p99, max |
| **B** (`POST /api/v1/payments`) | 200 reintentos idempotentes del mismo `orderId`, 15 workers | Mismo `paymentId` en las 200 respuestas y saldo final `34000 COP` (`0` cobros dobles) |
| **C** (`GET /api/v1/wallets/me`) | 200 consultas concurrentes, 15 workers | `200`, saldo consistente, RPS, min, p50, p95, p99, max |
| **Resiliencia (`payments-db`)** | `docker compose stop/start payments-db` sin reiniciar `payments-service` | `503 SERVICE_NOT_READY`, MTTR a `200 UP`, `0` reinicios del servicio y `20/20` peticiones exitosas tras recuperar |

### Opciones útiles
- `--skip-resilience`: ejecuta solo los escenarios de rendimiento A, B y C (útil si el servicio está detrás de un túnel/proxy sin acceso directo al daemon Docker).
- `--workers N`: cambia la concurrencia (por defecto `15`).
- `--output <ruta.md>` / `--json-output <ruta.json>`: exporta la tabla Markdown o el detalle JSON.
