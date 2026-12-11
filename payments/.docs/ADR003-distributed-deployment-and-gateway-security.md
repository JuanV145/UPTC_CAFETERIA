# ADR003: Distributed Deployment and Gateway Security in the Payments Service

**Equipo:** C · **Arquitecto:** Juan Vianchá · **Fecha:** 30 de noviembre de 2026 · **Estado:** Aceptada

## Contexto
En la fase inicial del proyecto se contempló un único `docker-compose` compartido con una carpeta `registry/` y comunicación interna por nombres de host Docker (`http://payments:8083`). Posteriormente el curso eliminó `registry/` y acordó un despliegue distribuido donde cada equipo aloja sus microservicios en VPS independientes o túneles HTTPS (`cloudflared` / Caddy) detrás del API Gateway del Equipo D (Caddy + servicio `auth` en Go + Keycloak RS256).

Dado que los servicios quedan expuestos a través de Internet entre el gateway y la VPS del Equipo C:
1. Confiar ciegamente en `X-User-ID` y `X-User-Role` permitiría que cualquier atacante que alcance directamente la IP o el dominio del servicio suplante identidades (`ADMIN`, `SERVICE`, u otro `CUSTOMER`).
2. `POST /api/v1/payments` es una ruta interna invocada por el servicio de Pedidos (`svc-orders`) a través del API Gateway usando credenciales de cliente (`client_credentials`), cuyo token tiene el rol `SERVICE`. En esas llamadas, `X-User-ID` pertenece a la cuenta de servicio `svc-orders`, **no** al cliente dueño del pedido.

## Decisión
1. **Validación fail-closed de `X-Gateway-Secret`:**
   - Todas las rutas bajo `/api/v1/*` exigen la cabecera `X-Gateway-Secret`, comparada en tiempo constante mediante `hmac.compare_digest` contra `GATEWAY_SHARED_SECRET`.
   - Si `GATEWAY_SHARED_SECRET` está vacío o no configurado, o si la cabecera falta o no coincide, el servicio responde inmediatamente `401 UNAUTHORIZED` en formato `application/problem+json` antes de confiar en `X-User-*` o validar el cuerpo.
   - Las rutas públicas de observabilidad y documentación (`/health`, `/openapi.yaml`, `/docs`, `/redoc`, `/openapi.json`) no requieren `X-Gateway-Secret`.
2. **Validación estricta de identidad propagada por el Gateway:**
   - En `/api/v1/*`, el servicio exige `X-User-ID` (UUID válido) y `X-User-Role` dentro del conjunto `{CUSTOMER, CAFETERIA, ADMIN, SERVICE}`.
   - Si faltan o tienen formato/valor inválido, responde `401 UNAUTHORIZED`.
   - Si el rol es válido pero no está autorizado para la operación o el recurso (por ejemplo `CUSTOMER` o `ADMIN` llamando a `POST /api/v1/payments`, `CAFETERIA` en cualquier ruta de pagos, o un `CUSTOMER` consultando el pago de otro usuario en `GET /api/v1/payments/{paymentId}`), responde `403 FORBIDDEN`.
3. **Rol `SERVICE` y uso obligatorio de `body.userId` en cobros:**
   - `POST /api/v1/payments` exige exactamente el rol `SERVICE`.
   - El cobro y la auto-creación del monedero utilizan exclusivamente `body.userId`, nunca el header `X-User-ID` (que identifica a `svc-orders`).
4. **Validación estricta de entrada y reserva de código `422`:**
   - Todos los modelos Pydantic de entrada usan `extra="forbid"`, exigen UUID válido para `userId` y montos enteros COP estrictamente positivos (`amount > 0`, rechazando `float`, `bool` y cadenas).
   - Todo `RequestValidationError` responde HTTP `400 VALIDATION_ERROR`, reservando HTTP `422` exclusivamente para `INSUFFICIENT_BALANCE`.
5. **Aislamiento de red, contenedor endurecido y observabilidad:**
   - `payments-db` (PostgreSQL 16) opera en una red Docker `internal: true` sin acceso externo ni puertos publicados; solo `payments-service` se conecta a ella.
   - El contenedor corre con usuario no-root (`UID 10001`), `HEALTHCHECK` sobre `http://127.0.0.1:8083/health` (validando `SELECT 1` real en PostgreSQL) y reintentos con backoff exponencial al iniciar.
   - El middleware de correlación lee/valida `X-Correlation-ID` (o genera UUID v4), lo almacena en `ContextVar`, lo incluye en toda respuesta (incluidos errores) y emite logs JSON estructurados por `stdout` (`timestamp`, `level`, `service`, `correlationId`, `method`, `path`, `status`, `latencyMs`, `message`) sin exponer secretos.

## Alternativas consideradas
| Alternativa | Ventaja | Por qué se descartó |
|---|---|---|
| Llamadas directas por red Docker sin secreto (`registry/`) | Menos cabeceras que validar | Inviable tras eliminar `registry/` y pasar a despliegue distribuido entre VPS por HTTPS |
| Validar JWT RS256 dentro de `payments` | Independencia del secreto compartido | El gateway no reenvía `Authorization` y DEC08 centraliza la validación JWT en el gateway |
| Usar `X-User-ID` en `POST /api/v1/payments` | Simplifica la firma del payload | Imposible con `client_credentials` de `svc-orders`, ya que `X-User-ID` identifica al servicio llamante y no al cliente |

## Consecuencias
- **Positivas:** Protección defense-in-depth frente a tráfico directo que evada el gateway; compatibilidad completa con `svc-orders` (`orders/`) y con la tabla de políticas de `gateway/`/`auth/`; trazabilidad unificada vía `X-Correlation-ID` en logs JSON.
- **Negativas / Costo operativo:** El secreto `GATEWAY_SHARED_SECRET` debe provisionarse de forma segura fuera del repositorio (`.env`) y rotarse coordinadamente con el Equipo D; debe complementarse con reglas de firewall en la VPS (permitiendo tráfico solo desde la IP del gateway o rangos de Cloudflare).
