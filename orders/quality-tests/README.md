# Mediciones de calidad

Miden el rendimiento, la disponibilidad y la resiliencia de Pedidos contra el compose de desarrollo. Los resultados entregados están en [quality-measurements.md](../.docs/quality-measurements.md).

## Preparación

Desde `orders/`, con las dependencias de `requirements-dev.txt` instaladas:

```bash
docker compose up -d --build
curl http://localhost:8082/health
```

## Rendimiento y disponibilidad

```bash
python quality-tests/measure.py --requests 50 --output quality-tests/results/normal.md
```

| Parámetro | Por defecto | Descripción |
|---|---|---|
| `--base-url` | `http://localhost:8082` | URL del servicio |
| `--requests` | `50` | Pedidos que se crean, consultan y pagan |
| `--secret` | `dev-gateway-secret` | `X-Gateway-Secret` del compose de desarrollo |
| `--output` | — | Guarda también la tabla en un archivo |

- Las peticiones van una tras otra, sin concurrencia: se mide la latencia, no la carga máxima.
- Cada pedido (almuerzo + jugo, 16000 COP) es de un usuario nuevo, porque la simulación de Pagos da 50000 COP a cada billetera.
- Los percentiles usan solo respuestas 2xx, con el método del rango más cercano. La disponibilidad es el porcentaje de respuestas 2xx.
- El código de salida es 0 solo si no hubo errores y todos los pagos terminaron en `PAID`.
- No lo uses contra el gateway real: su límite de peticiones y la falta de token darían errores.

## Prueba de resiliencia medida

Meta: con Notificaciones sin responder, el 100 % de los pagos queda en `PAID` y `/pay` tarda cerca de 2 s o menos (`NOTIFICATIONS_TIMEOUT_SECONDS`).

**Caso 1, contenedor detenido:**

```bash
docker compose stop notifications-mock
python quality-tests/measure.py --requests 20 --output quality-tests/results/stopped.md
docker compose logs orders-service --since 5m | grep WARNING    # con su correlationId
docker compose start notifications-mock
```

Al detener el contenedor su nombre deja de existir en el DNS de Docker. El tiempo límite de httpx no cubre esa resolución, así que puede tardar algo más de 2 s.

**Caso 2, Notificaciones colgado** (acepta la conexión pero no responde). Aquí sí actúa el tiempo límite de 2 s:

```bash
docker compose pause notifications-mock
python quality-tests/measure.py --requests 20 --output quality-tests/results/paused.md
docker compose unpause notifications-mock
```

**Recuperación**, sin reiniciar Pedidos:

```bash
python quality-tests/measure.py --requests 10 --output quality-tests/results/recovered.md
docker compose down
```

En Windows, el `grep` de PowerShell es `Select-String WARNING`.

## Publicar los resultados

`quality-tests/results/` está en `.gitignore`. Copia las tablas a `.docs/quality-measurements.md` con la máquina y la versión de commit (`git rev-parse --short HEAD`).
