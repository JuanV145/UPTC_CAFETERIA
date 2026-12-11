# Mediciones Empíricas de Calidad — Payments Service (H4)

Resultados reales obtenidos ejecutando [`quality-tests/measure.py`](../quality-tests/measure.py) contra `payments-service` + PostgreSQL 16 (`postgres:16-alpine`) en Docker local. Procedimiento de reproducción: [`quality-tests/README.md`](../quality-tests/README.md).

## 1. Entorno y Hardware de Medición

| Parámetro | Valor observado |
|---|---|
| **Fecha y hora** | `2026-11-30 19:34:18 UTC` (`14:34:18 COT`) |
| **Commit base medido** | `2f1aaf1` (rama `team-c/services`) |
| **Host** | Microsoft Windows 11 Home (AMD64), Intel(R) Core(TM) i7-14700HX, 28 CPU lógicos, 31.73 GB RAM |
| **Docker Engine** | `29.10.1` (28 CPU, `16620654592 B` / ~15.48 GiB RAM asignados) |
| **Despliegue medido** | `payments/docker-compose.yml`: `payments-service` (Python 3.12, FastAPI, Uvicorn, `read_only: true`, `cap_drop: [ALL]`) + `payments-db` (`postgres:16-alpine` en red `internal: true`) |
| **Cliente de carga** | Python `3.14.7` + `httpx 0.29.0` (`D:\Software2\.venvs\contract-tests`) contra `http://127.0.0.1:8083`, 15 workers/VUs concurrentes con conexiones keep-alive persistentes |

## 2. Comando Exacto de Reproducción

```powershell
cd payments
docker compose --env-file D:\Software2\.venvs\payments.bench.env up -d --build --wait
D:\Software2\.venvs\contract-tests\Scripts\python.exe -B quality-tests\measure.py `
  --env-file D:\Software2\.venvs\payments.bench.env
docker compose --env-file D:\Software2\.venvs\payments.bench.env down -v
```

---

## 3. Rendimiento y Concurrencia (15 workers/VUs)

| Escenario | Endpoint | Total | Éxitos | Errores | Tasa éxito | Tiempo total (s) | RPS | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Escenario A** (pagos nuevos a usuarios distintos) | `POST /api/v1/payments` | 300 | 300 | 0 | 100.00 % | 1.6043 | **186.99** | 21.74 | 80.38 | 107.68 | 114.67 | 117.31 |
| **Escenario B** (reintentos idempotentes mismo `orderId`) | `POST /api/v1/payments` | 200 | 200 | 0 | 100.00 % | 0.5742 | **348.32** | 25.76 | 41.93 | 55.42 | 71.07 | 73.60 |
| **Escenario C** (consultas de monedero) | `GET /api/v1/wallets/me` | 200 | 200 | 0 | 100.00 % | 0.6875 | **290.91** | 29.61 | 50.17 | 61.98 | 68.57 | 80.54 |

### Verificación de Idempotencia (Escenario B)
- **Cobro inicial de referencia:** 1 pago de `16000 COP` sobre saldo inicial de `50000 COP` (`paymentId` `889f3223-79e2-4c82-a16c-538f4da7b1c2`).
- **200 reintentos concurrentes (15 VUs):** las 200 respuestas devolvieron `201 APPROVED` con el **mismo `paymentId`** (`1` ID único en total) y `remainingBalance = 34000`.
- **Consulta final `GET /api/v1/wallets/me`:** saldo verificado `34000 COP` → **`0` cobros dobles**.

### Lectura técnica
- En el **Escenario A**, cada pago nuevo ejecuta inserción idempotente de monedero (`ON CONFLICT DO NOTHING`), bloqueo de fila (`SELECT ... FOR UPDATE`), actualización de saldo e inserción del pago; aun así mantiene **186.99 RPS** con **p99 = 114.67 ms** (muy por debajo del timeout de `3000 ms` configurado en `orders-service`).
- En el **Escenario B**, los reintentos idempotentes alcanzan **348.32 RPS** (**p50 = 41.93 ms**, **p99 = 71.07 ms**) porque la detección previa por `orderId` evita bloquear o modificar el monedero.

---

## 4. Disponibilidad y Resiliencia (Caída de `payments-db`)

Prueba ejecutada deteniendo `payments-db` (`docker compose stop payments-db`) y volviéndolo a iniciar (`docker compose start payments-db`) **sin reiniciar `payments-service`**:

| Métrica / Comprobación | Resultado medido |
|---|---|
| **Salud previa (`GET /health`)** | `200 UP` |
| **Detección de caída (`GET /health`)** | `503 SERVICE_NOT_READY` en **`8.363 s`** (incluye `docker compose stop` y timeout de resolución DNS interna de Docker `[Errno -3]`) |
| **Recuperación automática (MTTR)** | `200 UP` en **`0.274 s`** desde el inicio de `docker compose start payments-db` (`0.034 s` tras completarse `start`) |
| **Reinicios de `payments-service`** | **`0`** (`RestartCount = 0`, mismo contenedor) |
| **Peticiones posteriores a la recuperación** | **`20 / 20`** (`100.00 %`: 10 `POST /api/v1/payments` + 10 `GET /api/v1/wallets/me`) |

> **Observación:** El motor SQLAlchemy configurado con `pool_pre_ping=True` descarta automáticamente las conexiones rotas al caer PostgreSQL y restablece el pool sin intervención ni reinicio del contenedor de aplicación.

---

## 5. Alcance y Condiciones
- Mediciones realizadas en entorno local (loopback `127.0.0.1:8083`, sin salto por Internet ni API Gateway). En despliegue distribuido detrás de Cloudflare / API Gateway habrá latencia adicional de red y TLS.
- Percentiles calculados con el método de rango más cercano (*nearest-rank*) sobre todas las respuestas exitosas.

---

## Modificabilidad (Experimento Empírico Controlado)

### Escenario y Alcance Medido
- **Escenario ejecutado (compatible hacia atrás):** Incorporación del campo opcional `reason` (`string` no vacío, `minLength: 1`, `maxLength: 120`, opcional y `None` por defecto) en `POST /api/v1/wallets/{userId}/top-ups` (validación estricta en esquema Pydantic `CreateTopUpRequest`, propagación desde la ruta, registro en el log JSON estructurado de auditoría en `service.py`, actualización de `payments/.docs/openapi.yaml` y pruebas unitarias/contrato en `payments/tests/test_payments_api.py` cubriendo solicitudes con `reason`, sin `reason` / `null` y rechazo `400 VALIDATION_ERROR` para valores inválidos como `> 120` caracteres, blanco, nulo o tipo incorrecto).
- **Commit base medido:** `742d6ad` (rama `team-c/services`), aislado sobre la rama temporal local `exp/modifiability-measurement`.

### Resultados Empíricos (Experimento 1)

| Métrica / Comprobación | Valor medido |
|---|---|
| **Inicio UTC** | `2026-11-30T19:52:43.516Z` (`14:52:43.516 COT`) |
| **Fin UTC** | `2026-11-30T19:53:47.952Z` (`14:53:47.952 COT`) |
| **Duración real** | **`64.436 s`** (**`1.07 min`**) |
| **Archivos de aplicación (`payments/app/`)** | **`3`** (`routes.py`: `+1 / -1`, `schemas.py`: `+14 / -0`, `service.py`: `+15 / -2` → `+30 / -3` líneas) |
| **Archivos de contrato (`payments/.docs/`)** | **`1`** (`openapi.yaml`: `+9 / -0` líneas) |
| **Archivos de pruebas (`payments/tests/`)** | **`1`** (`test_payments_api.py`: `+57 / -0` líneas) |
| **Total `git diff --shortstat`** | **`5 files changed, 96 insertions(+), 3 deletions(-)`** |
| **Archivos modificados fuera de `payments/`** | **`0`** (impacto nulo en `notifications/`, `orders/`, `gateway/`, `auth/`, `menu/`, `frontend/`) |
| **Suite `pytest -v` (`D:\Software2\.venvs\payments`)** | **`103 / 103 PASSED`** (`100.00 %` en verde en `1.19 s`; `96` pruebas base + `7` nuevas ejecuciones) |

> **Nota de transparencia metodológica:** La medición se ejecutó en una rama temporal local controlada (`exp/modifiability-measurement`) asistida por entorno automatizado, reportando el tiempo real de ejecución desde el inicio de la intervención hasta la confirmación completa de `pytest -v`, el alcance exacto de archivos/líneas en `git diff` y `0` impacto sobre servicios externos. Al concluir, la rama temporal se descartó y eliminó: los contratos oficiales (`openapi.yaml`) y el código fuente en `team-c/services` permanecieron intactos para respetar el congelamiento de contratos del curso.

### Tabla Consolidada de Atributos de Calidad — Payments Service (H4)

| Atributo de calidad | Escenario / Evidencia medida | Resultado clave observado |
|---|---|---|
| **Rendimiento y Concurrencia** | Carga concurrente con `15` VUs (`measure.py` contra Docker + PostgreSQL 16) | `POST /api/v1/payments`: **186.99 RPS** (`p99 = 114.67 ms`) en pagos nuevos; **348.32 RPS** (`p99 = 71.07 ms`) en reintentos idempotentes (`0` cobros dobles); `GET /api/v1/wallets/me`: **290.91 RPS** (`p99 = 68.57 ms`) |
| **Disponibilidad y Resiliencia** | Caída controlada y reinicio de `payments-db` sin reiniciar `payments-service` | Detección `503 SERVICE_NOT_READY` en **`8.363 s`**; recuperación automática (`MTTR`) a `200 UP` en **`0.274 s`**; **`0`** reinicios de contenedor y **`20 / 20`** (`100 %`) peticiones exitosas tras recuperación |
| **Modificabilidad (bajo acoplamiento)** | Campo opcional `reason` en `POST /api/v1/wallets/{userId}/top-ups` (código, OpenAPI y pruebas en rama temporal) | **`64.436 s`** (`1.07 min`); **`5` archivos** (`+96 / -3` líneas); **`0` archivos externos** tocados; **`103 / 103`** pruebas `pytest` en verde |
