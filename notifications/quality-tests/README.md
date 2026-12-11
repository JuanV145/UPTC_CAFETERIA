# Mediciones de Calidad — Notifications Service

Script reproducible para medir **rendimiento bajo concurrencia** (15 workers/VUs), cumplimiento del presupuesto de latencia frente al timeout de `2000 ms` de `orders`, y **disponibilidad/resiliencia** (caída y recuperación de `notifications-db`) contra PostgreSQL 16 en Docker.

Los resultados reales registrados para el Hito 4 se encuentran en [`../.docs/quality-measurements.md`](../.docs/quality-measurements.md).

## Requisitos

- Docker y Docker Compose v2 levantando `notifications-db` + `notifications-service` (`docker-compose.yml`).
- Python 3.12+ con `httpx` (por ejemplo `D:\Software2\.venvs\contract-tests` o `notifications/requirements-dev.txt`).

## Reproducción paso a paso

1. Levantar el servicio con PostgreSQL 16 (usando un `.env` fuera del repositorio para no guardar secretos):
   ```powershell
   cd notifications
   docker compose --env-file D:\Software2\.venvs\notifications.bench.env up -d --build --wait
   ```

2. Ejecutar la suite completa (sin dejar `__pycache__` en el repositorio):
   ```powershell
   D:\Software2\.venvs\contract-tests\Scripts\python.exe -B quality-tests\measure.py `
     --env-file D:\Software2\.venvs\notifications.bench.env
   ```

3. Apagar contenedores y volúmenes temporales al finalizar:
   ```powershell
   docker compose --env-file D:\Software2\.venvs\notifications.bench.env down -v
   ```

## Qué mide `measure.py`

| Escenario | Carga | Validaciones clave |
|---|---|---|
| **A** (`POST /api/v1/notifications`) | 300 notificaciones alternando `ORDER_PAID`/`ORDER_READY`, 15 workers | `201`, `body.userId` respetado, `Location` presente, RPS, min, p50, p95, p99, max y contraste vs timeout `2000 ms` de `orders` |
| **B** (`GET /api/v1/notifications`) | 200 consultas concurrentes, 15 workers | `200` arreglo JSON no vacío por usuario, RPS, min, p50, p95, p99, max |
| **Resiliencia (`notifications-db`)** | `docker compose stop/start notifications-db` sin reiniciar `notifications-service` | `503 SERVICE_NOT_READY`, MTTR a `200 UP`, `0` reinicios del servicio y `20/20` peticiones exitosas tras recuperar |

### Opciones útiles
- `--skip-resilience`: ejecuta solo los escenarios de rendimiento A y B (útil contra un endpoint remoto).
- `--workers N`: cambia la concurrencia (por defecto `15`).
- `--output <ruta.md>` / `--json-output <ruta.json>`: exporta la tabla Markdown o el detalle JSON.
