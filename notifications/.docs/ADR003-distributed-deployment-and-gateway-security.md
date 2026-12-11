# ADR003: Distributed Deployment, Gateway Security, and Resilience in Notifications

**Equipo:** C · **Arquitecto:** Juan Manuel Pineda · **Fecha:** 30 de noviembre de 2026 · **Estado:** Aceptada

## Contexto
En la arquitectura distribuida del sistema (ver `gateway/.docs/ADR004-team-D-cross-vps-sso-and-service-auth.md` y `orders/.docs/ADR003-team-B-service-to-service-security.md`), cada equipo despliega su servicio en una infraestructura/VPS independiente y el tráfico externo e interno entra por el API Gateway (Caddy + `auth` en Go + Keycloak).

Al enrutar las peticiones hacia `notifications-service` (puerto `8084`), el API Gateway:
1. Valida el JWT RS256 en `auth:8090/internal/verify` y verifica la política de rutas por rol (`SERVICE` para `POST /api/v1/notifications`, `CUSTOMER` para `GET` y `PATCH`).
2. Elimina cualquier cabecera falsificable (`X-User-ID`, `X-User-Role`, `X-Gateway-Secret`) enviada por el cliente y **no reenvía `Authorization`**.
3. Inyecta `X-Gateway-Secret`, `X-User-ID` (UUID válido del `sub`), `X-User-Role` y `X-Correlation-ID` hacia el upstream HTTPS de Notificaciones.

Esto introduce tres riesgos críticos que deben resolverse en el diseño del servicio:
- **Suplantación directa:** si un atacante alcanza el puerto del servicio saltándose el Gateway, podría falsificar `X-User-ID` y `X-User-Role`.
- **Identidad en llamadas servicio-a-servicio:** cuando `orders-service` (`svc-orders`) invoca `POST /api/v1/notifications` a través del Gateway, el header `X-User-ID` corresponde al UUID de la cuenta técnica `svc-orders` (rol `SERVICE`), **no** al cliente dueño del pedido.
- **Resiliencia ante fallos y reinicios:** en la prueba de resiliencia (y en despliegues distribuidos con arranque asíncrono de contenedores), `notifications-service` o `notifications-db` pueden detenerse o reiniciar en cualquier orden.

## Decisión

### 1. Validación fail-closed de `X-Gateway-Secret` e identidad en `/api/v1/*`
- Un middleware centralizado protege todas las rutas `/api/v1/*` antes de resolver parámetros o validar cuerpos:
  1. Compara `X-Gateway-Secret` contra `GATEWAY_SHARED_SECRET` usando `hmac.compare_digest` en tiempo constante. Si `GATEWAY_SHARED_SECRET` está vacío, o el header falta o no coincide, responde inmediatamente **`401 UNAUTHORIZED`** (*fail-closed*).
  2. Exige `X-User-ID` con formato UUID válido y `X-User-Role` dentro de `{CUSTOMER, CAFETERIA, ADMIN, SERVICE}`. Si alguno falta o es inválido, responde **`401 UNAUTHORIZED`**.
  3. Las rutas públicas (`/health`, `/openapi.yaml`, `/docs`, `/redoc`, `/openapi.json`) no requieren `X-Gateway-Secret` para permitir healthchecks del Gateway/Docker y consulta del contrato.
- Cada endpoint aplica RBAC estricto y propiedad de recurso (`403 FORBIDDEN` si el rol no está autorizado o si un `CUSTOMER` intenta marcar como leída una notificación de otro usuario; `404 NOTIFICATION_NOT_FOUND` si no existe).

### 2. Uso obligatorio de `body.userId` en `POST /api/v1/notifications`
- `POST /api/v1/notifications` exige `X-User-Role: SERVICE`.
- El servicio persiste **exclusivamente `body.userId`** como destinatario de la notificación y **nunca `X-User-ID`** (que identifica a `svc-orders`).
- El cliente consulta luego sus propias notificaciones mediante `GET /api/v1/notifications` usando su `X-User-ID` de `CUSTOMER`, recibiendo un arreglo JSON directo `[...]` ordenado de más reciente a más antiguo.

### 3. Despliegue distribuido HTTPS y endurecimiento de contenedor
- El contenedor se ejecuta sobre `python:3.12-slim` con usuario no-root (`UID 10001`), sistema de archivos raíz en solo lectura (`read_only: true`), capacidades Linux eliminadas (`cap_drop: [ALL]`) y `no-new-privileges:true`.
- PostgreSQL 16 (`notifications-db`) corre exclusivamente en una red Docker `internal: true` sin exposición de puertos ni salida a Internet; únicamente `notifications-service` tiene conectividad hacia la base de datos.
- En despliegue distribuido detrás de Cloudflare / proxy TLS (Caddy o Cloudflare Tunnel) y el API Gateway del Equipo D (`NOTIFICATIONS_UPSTREAM=https://<host>`), el tráfico viaja cifrado por HTTPS y el firewall de la VPS restringe el origen al API Gateway/Cloudflare. Los secretos (`GATEWAY_SHARED_SECRET`, credenciales PostgreSQL) se inyectan únicamente por variables de entorno y nunca aparecen en logs ni en `repr(Settings)`.

### 4. Resiliencia, auto-recuperación y observabilidad JSON
- **Arranque con backoff exponencial:** durante `lifespan`, `notifications-service` reintenta inicializar el esquema y ejecutar `SELECT 1` contra PostgreSQL con espera exponencial acotada (`0.5s * 2^(attempt-1)` hasta `16s`). Si la base de datos permanece caída tras agotar intentos, termina con código `1` para que Docker (`restart: unless-stopped`) reinicie el servicio automáticamente.
- **Healthcheck real:** `GET /health` ejecuta `SELECT 1` contra PostgreSQL y devuelve `200 UP` o `503 SERVICE_NOT_READY` (`application/problem+json`). Al reiniciar `notifications-db` o `notifications-service`, el servicio vuelve a estar operativo sin intervención manual.
- **Idempotencia en lectura:** `PATCH /api/v1/notifications/{notificationId}/read` usa bloqueo de fila (`SELECT ... FOR UPDATE`) y preserva el `readAt` original en llamadas repetidas.
- **Trazabilidad JSON en `stdout`:** el middleware propaga/genera `X-Correlation-ID` (UUID v4) en `ContextVar`, lo devuelve en toda respuesta (incluidos errores `application/problem+json`) y emite logs JSON estructurados en `stdout` (`timestamp`, `level`, `service`, `correlationId`, `method`, `path`, `status`, `latencyMs`, `message`), además del evento JSON de envío simulado (`notificationId`, `userId`, `orderId`, `type`) compatible con el pipeline Filebeat + Elasticsearch del Equipo D.

## Alternativas consideradas
| Alternativa | Ventaja | Por qué no |
|---|---|---|
| Validar JWT directamente en `notifications-service` | Cero dependencia del secreto compartido | Rompe DEC08 (el Gateway centraliza JWT y no reenvía `Authorization`) |
| Usar `X-User-ID` en `POST /api/v1/notifications` | Menos campos en el payload | Guardaría el ID de `svc-orders` en lugar del cliente dueño del pedido |
| Arranque con fallo inmediato sin reintentos | Código más simple | Falla en arranques paralelos con PostgreSQL y requiere reinicio manual |
| Logs en texto plano | Legible manualmente sin `jq` | Dificulta la ingesta y búsqueda centralizada por `correlationId` en Elasticsearch |

## Consecuencias
- **Positivas:** impide suplantación de identidad ante acceso directo; garantiza que Ana vea sus notificaciones emitidas por Orders; tolera arranques desordenados y caídas temporales de BD sin intervención manual; permite auditoría completa por `X-Correlation-ID`.
- **Negativas:** requiere coordinar `GATEWAY_SHARED_SECRET` con el Equipo D; si `GATEWAY_SHARED_SECRET` no se configura, el servicio rechaza todo `/api/v1/*` con `401` (comportamiento seguro esperado).
- **Riesgo aceptado:** la rotación de `GATEWAY_SHARED_SECRET` debe coordinarse simultáneamente entre el Gateway y los microservicios.

## Relación con los atributos de calidad
- **Seguridad:** defensa en profundidad (*fail-closed* con `hmac.compare_digest`, RBAC estricto, usuario no-root, red de BD interna).
- **Disponibilidad:** reintentos exponenciales, `restart: unless-stopped`, `SELECT 1` en `/health` y `PATCH .../read` idempotente.
- **Observabilidad e interoperabilidad:** formato `application/problem+json` uniforme, `X-Correlation-ID` end-to-end y JSON estructurado en `stdout`.
