# Mediciones de calidad del Orders Service

Resultados reales de [`quality-tests/measure.py`](../quality-tests/measure.py). Procedimiento: [quality-tests/README.md](../quality-tests/README.md).

| Dato | Valor |
|---|---|
| Fecha | 2026-11-30, 06:41 a 06:43 UTC |
| Código medido | commit `57d5e6d` (los posteriores no cambian `app/`) |
| Máquina | Windows 11, Intel Core i5-12450H, 8 GB de RAM |
| Docker | Docker Desktop, motor 29.9.3, 12 CPU y 3,7 GiB |
| Entorno | `docker-compose.yml`: PostgreSQL 16 y simulaciones de Menú, Pagos, Notificaciones y Keycloak |
| Cliente | En la misma máquina, contra `http://localhost:8082`, peticiones secuenciales |

## Resumen

| Escenario | N pagos | Disponibilidad (2xx) | Pagos en `PAID` | `/pay` p50 | `/pay` p95 | `/pay` máximo |
|---|---|---|---|---|---|---|
| Normal | 50 | 100 % | 100 % | 25,2 ms | 34,4 ms | 114,2 ms |
| Notificaciones detenido | 20 | 100 % | 100 % | 2578,4 ms | 2658,2 ms | 2696,3 ms |
| Notificaciones colgado | 20 | 100 % | 100 % | 2026,6 ms | 2033,0 ms | 2048,3 ms |
| Recuperado | 10 | 100 % | 100 % | 26,5 ms | 46,1 ms | 46,1 ms |

- **Resiliencia:** ningún pago se perdió ni falló con Notificaciones sin responder, y el servicio se recuperó sin reiniciarlo.
- **Detenido, unos 0,6 s por encima de los 2 s:** el nombre del contenedor deja de existir y la espera está en la resolución DNS, que el tiempo límite de httpx no cubre. El log muestra `Name or service not known`.
- **Colgado:** el tiempo límite de 2 s corta la espera como se diseñó (`ReadTimeout`).
- **Alcance:** las simulaciones responden al instante y no hay Internet de por medio. En producción, cada llamada pasa por el gateway y la latencia será mayor.

## Normal

| Operación | N | Errores | Disponibilidad (2xx) | p50 (ms) | p95 (ms) | Máximo (ms) |
|---|---|---|---|---|---|---|
| `POST /api/v1/orders` | 50 | 0 | 100.00 % | 65.1 | 82.5 | 387.2 |
| `GET /api/v1/orders/{id}` | 50 | 0 | 100.00 % | 13.1 | 18.0 | 43.1 |
| `POST /api/v1/orders/{id}/pay` | 50 | 0 | 100.00 % | 25.2 | 34.4 | 114.2 |
| **Total** | 150 | 0 | 100.00 % | | | |

Pagos que terminaron en `PAID`: 50 de 50 (100.00 %).

## Notificaciones detenido (`docker compose stop notifications-mock`)

| Operación | N | Errores | Disponibilidad (2xx) | p50 (ms) | p95 (ms) | Máximo (ms) |
|---|---|---|---|---|---|---|
| `POST /api/v1/orders` | 20 | 0 | 100.00 % | 25.4 | 35.8 | 74.9 |
| `GET /api/v1/orders/{id}` | 20 | 0 | 100.00 % | 15.1 | 20.7 | 21.1 |
| `POST /api/v1/orders/{id}/pay` | 20 | 0 | 100.00 % | 2578.4 | 2658.2 | 2696.3 |
| **Total** | 60 | 0 | 100.00 % | | | |

Pagos que terminaron en `PAID`: 20 de 20 (100.00 %).

## Notificaciones colgado (`docker compose pause notifications-mock`)

| Operación | N | Errores | Disponibilidad (2xx) | p50 (ms) | p95 (ms) | Máximo (ms) |
|---|---|---|---|---|---|---|
| `POST /api/v1/orders` | 20 | 0 | 100.00 % | 27.1 | 36.3 | 59.6 |
| `GET /api/v1/orders/{id}` | 20 | 0 | 100.00 % | 14.9 | 18.8 | 19.9 |
| `POST /api/v1/orders/{id}/pay` | 20 | 0 | 100.00 % | 2026.6 | 2033.0 | 2048.3 |
| **Total** | 60 | 0 | 100.00 % | | | |

Pagos que terminaron en `PAID`: 20 de 20 (100.00 %).

## Recuperado (sin reiniciar Pedidos)

| Operación | N | Errores | Disponibilidad (2xx) | p50 (ms) | p95 (ms) | Máximo (ms) |
|---|---|---|---|---|---|---|
| `POST /api/v1/orders` | 10 | 0 | 100.00 % | 66.9 | 76.8 | 76.8 |
| `GET /api/v1/orders/{id}` | 10 | 0 | 100.00 % | 14.9 | 27.5 | 27.5 |
| `POST /api/v1/orders/{id}/pay` | 10 | 0 | 100.00 % | 26.5 | 46.1 | 46.1 |
| **Total** | 30 | 0 | 100.00 % | | | |

Pagos que terminaron en `PAID`: 10 de 10 (100.00 %).

## Evidencia en el log

```
WARNING [orders-service] [correlationId=07496d59-11af-407d-9ab7-7782adc0b8a5] app.clients - Notification ORDER_PAID for order 07d9d07d-bb97-4bc0-9c9f-2a04ed4943d9 could not be sent (Notifications Service unreachable: ConnectError: [Errno -2] Name or service not known). The order flow continues.
WARNING [orders-service] [correlationId=6d4d253c-677c-49ae-8e57-5e4e9efb6bb1] app.clients - Notification ORDER_PAID for order 893c533c-92b0-4670-8310-66a85c2d14a4 could not be sent (timeout after 2.0 s: ReadTimeout). The order flow continues.
```
