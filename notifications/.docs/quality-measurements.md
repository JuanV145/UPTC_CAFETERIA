# Mediciones Empíricas de Calidad — Notifications Service (H4)

Resultados reales obtenidos ejecutando [`quality-tests/measure.py`](../quality-tests/measure.py) contra `notifications-service` + PostgreSQL 16 (`postgres:16-alpine`) en Docker local. Procedimiento de reproducción: [`quality-tests/README.md`](../quality-tests/README.md).

## 1. Entorno y Hardware de Medición

| Parámetro | Valor observado |
|---|---|
| **Fecha y hora** | `2026-11-30 19:34:39 UTC` (`14:34:39 COT`) |
| **Commit base medido** | `2f1aaf1` (rama `team-c/services`) |
| **Host** | Microsoft Windows 11 Home (AMD64), Intel(R) Core(TM) i7-14700HX, 28 CPU lógicos, 31.73 GB RAM |
| **Docker Engine** | `29.10.1` (28 CPU, `16620654592 B` / ~15.48 GiB RAM asignados) |
| **Despliegue medido** | `notifications/docker-compose.yml`: `notifications-service` (Python 3.12, FastAPI, Uvicorn, `read_only: true`, `cap_drop: [ALL]`) + `notifications-db` (`postgres:16-alpine` en red `internal: true`) |
| **Cliente de carga** | Python `3.14.7` + `httpx 0.29.0` (`D:\Software2\.venvs\contract-tests`) contra `http://127.0.0.1:8084`, 15 workers/VUs concurrentes con conexiones keep-alive persistentes |

## 2. Comando Exacto de Reproducción

```powershell
cd notifications
docker compose --env-file D:\Software2\.venvs\notifications.bench.env up -d --build --wait
D:\Software2\.venvs\contract-tests\Scripts\python.exe -B quality-tests\measure.py `
  --env-file D:\Software2\.venvs\notifications.bench.env
docker compose --env-file D:\Software2\.venvs\notifications.bench.env down -v
```

---

## 3. Rendimiento y Concurrencia (15 workers/VUs)

| Escenario | Endpoint | Total | Éxitos | Errores | Tasa éxito | Tiempo total (s) | RPS | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Escenario A** (`ORDER_PAID`/`ORDER_READY`, pool de 30 clientes) | `POST /api/v1/notifications` | 300 | 300 | 0 | 100.00 % | 1.1016 | **272.34** | 14.66 | 46.16 | 104.80 | 107.96 | 115.11 |
| **Escenario B** (consultas de usuario, ~10 filas/usuario) | `GET /api/v1/notifications` | 200 | 200 | 0 | 100.00 % | 0.5341 | **374.47** | 28.12 | 38.24 | 55.25 | 57.82 | 65.91 |

### Contraste frente al Timeout de `orders-service` (`2000 ms`)
`orders-service` define `NOTIFICATIONS_TIMEOUT_SECONDS=2` (`2000 ms`) para que el envío de notificaciones nunca retrase un pago (`POST /api/v1/orders/{id}/pay`) ni un cambio a `READY`:

| Referencia | Latencia observada | Porcentaje del presupuesto (`2000 ms`) | Margen disponible |
|---|---:|---:|---:|
| **p50 (`POST /api/v1/notifications`)** | `46.16 ms` | `2.31 %` | `1953.84 ms` |
| **p95 (`POST /api/v1/notifications`)** | `104.80 ms` | `5.24 %` | `1895.20 ms` |
| **p99 (`POST /api/v1/notifications`)** | **`107.96 ms`** | **`5.40 %`** | **`1892.04 ms`** |
| **Máxima observada (`max`)** | `115.11 ms` | `5.76 %` | `1884.89 ms` |

Incluso bajo 15 workers concurrentes, el percentil 99 (`107.96 ms`) es **18.5× más rápido** que el límite de `2000 ms` impuesto por Pedidos.

---

## 4. Disponibilidad y Resiliencia (Caída de `notifications-db`)

Prueba ejecutada deteniendo `notifications-db` (`docker compose stop notifications-db`) y volviéndolo a iniciar (`docker compose start notifications-db`) **sin reiniciar `notifications-service`**:

| Métrica / Comprobación | Resultado medido |
|---|---|
| **Salud previa (`GET /health`)** | `200 UP` |
| **Detección de caída (`GET /health`)** | `503 SERVICE_NOT_READY` en **`2.900 s`** |
| **Recuperación automática (MTTR)** | `200 UP` en **`0.452 s`** desde el inicio de `docker compose start notifications-db` (`0.131 s` tras completarse `start`) |
| **Reinicios de `notifications-service`** | **`0`** (`RestartCount = 0`, mismo contenedor) |
| **Peticiones posteriores a la recuperación** | **`20 / 20`** (`100.00 %`: 10 `POST /api/v1/notifications` + 10 `GET /api/v1/notifications`) |

> **Observación:** El pool de SQLAlchemy con `pool_pre_ping=True` detecta las conexiones perdidas y se reconecta en menos de medio segundo tras el arranque de PostgreSQL, preservando `RestartCount = 0`.

---

## 5. Alcance y Condiciones
- Mediciones realizadas en entorno local (loopback `127.0.0.1:8084`, sin salto por Internet ni API Gateway). En despliegue distribuido detrás de Cloudflare / API Gateway habrá latencia adicional de red y TLS.
- Percentiles calculados con el método de rango más cercano (*nearest-rank*) sobre todas las respuestas exitosas.

---

## Modificabilidad (Experimento Empírico Controlado)

### Escenario y Alcance Medido
- **Escenario ejecutado (compatible hacia atrás):** Incorporación del filtro opcional de query `type` (`ORDER_PAID` | `ORDER_READY`) en `GET /api/v1/notifications` (parseo estricto en `routes.py` con rechazo `400 VALIDATION_ERROR` ante valores fuera del enum, lógica de filtrado opcional en `service.py` combinable con `isRead`, actualización de `notifications/.docs/openapi.yaml` y pruebas unitarias/contrato en `notifications/tests/test_notifications_api.py`).
- **Commit base medido:** `742d6ad` (rama `team-c/services`), aislado sobre un segundo commit en la rama temporal local `exp/modifiability-measurement`.

### Resultados Empíricos (Experimento 2)

| Métrica / Comprobación | Valor medido |
|---|---|
| **Inicio UTC** | `2026-11-30T19:54:09.118Z` (`14:54:09.118 COT`) |
| **Fin UTC** | `2026-11-30T19:54:52.294Z` (`14:54:52.294 COT`) |
| **Duración real** | **`43.176 s`** (**`0.72 min`**) |
| **Archivos de aplicación (`notifications/app/`)** | **`2`** (`routes.py`: `+27 / -2`, `service.py`: `+8 / -1` → `+35 / -3` líneas) |
| **Archivos de contrato (`notifications/.docs/`)** | **`1`** (`openapi.yaml`: `+7 / -0` líneas) |
| **Archivos de pruebas (`notifications/tests/`)** | **`1`** (`test_notifications_api.py`: `+46 / -0` líneas) |
| **Total `git diff --shortstat`** | **`4 files changed, 88 insertions(+), 3 deletions(-)`** |
| **Archivos modificados fuera de `notifications/`** | **`0`** (impacto nulo en `payments/`, `orders/`, `gateway/`, `auth/`, `menu/`, `frontend/`) |
| **Suite `pytest -v` (`D:\Software2\.venvs\notifications`)** | **`63 / 63 PASSED`** (`100.00 %` en verde en `0.61 s`; `62` pruebas base + `1` prueba funcional/combinada y `5` subcasos inválidos en `test_validation_errors_return_400`) |

> **Nota de transparencia metodológica:** La medición se ejecutó en una rama temporal local controlada (`exp/modifiability-measurement`) asistida por entorno automatizado, reportando el tiempo real de ejecución desde el inicio de la intervención hasta la confirmación completa de `pytest -v`, el alcance exacto de archivos/líneas en `git diff` y `0` impacto sobre servicios externos. Al concluir, la rama temporal se descartó y eliminó: los contratos oficiales (`openapi.yaml`) y el código fuente en `team-c/services` permanecieron intactos para respetar el congelamiento de contratos del curso.

### Tabla Consolidada de Atributos de Calidad — Notifications Service (H4)

| Atributo de calidad | Escenario / Evidencia medida | Resultado clave observado |
|---|---|---|
| **Rendimiento y Concurrencia** | Carga concurrente con `15` VUs (`measure.py` contra Docker + PostgreSQL 16) | `POST /api/v1/notifications`: **272.34 RPS** (`p99 = 107.96 ms`, `5.40 %` del timeout de `2000 ms` de `orders-service`); `GET /api/v1/notifications`: **374.47 RPS** (`p99 = 57.82 ms`) |
| **Disponibilidad y Resiliencia** | Caída controlada y reinicio de `notifications-db` sin reiniciar `notifications-service` | Detección `503 SERVICE_NOT_READY` en **`2.900 s`**; recuperación automática (`MTTR`) a `200 UP` en **`0.452 s`**; **`0`** reinicios de contenedor y **`20 / 20`** (`100 %`) peticiones exitosas tras recuperación |
| **Modificabilidad (bajo acoplamiento)** | Filtro opcional `type` (`ORDER_PAID` \| `ORDER_READY`) en `GET /api/v1/notifications` (código, OpenAPI y pruebas en rama temporal) | **`43.176 s`** (`0.72 min`); **`4` archivos** (`+88 / -3` líneas); **`0` archivos externos** tocados; **`63 / 63`** pruebas `pytest` en verde |
