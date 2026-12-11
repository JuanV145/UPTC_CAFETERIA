# ADR001: Technology Stack for the Payments and Notifications Services

**Equipo:** C · **Arquitecto:** Juan Manuel Pineda · **Fecha:** 18 de noviembre de 2026 · **Estado:** Aceptada

> Referencia compartida con [`payments/.docs/ADR001-team-C-technology.md`](../../payments/.docs/ADR001-team-C-technology.md), especializada para el despliegue autónomo de `notifications-service`.

## Contexto
El equipo C, de 3 personas, construye dos servicios autónomos: **Payments** (monedero con saldo simulado) y **Notifications** (registro y envío simulado de notificaciones del ciclo de vida del pedido). Según DEC03, cada equipo elige su lenguaje, framework y base de datos; según DEC05, cada servicio tiene su propia base de datos en su propio contenedor.

Atributos de calidad priorizados para `notifications-service`:
- **Disponibilidad y auto-recuperación:** Notifications puede detenerse sin impedir pagos ni avances de pedido en Orders (prueba de resiliencia), y debe recuperarse automáticamente al volver a estar en línea sin intervención manual.
- **Modificabilidad:** contrato OpenAPI 3 (`openapi.yaml`) claro, validación estricta con Pydantic v2 (`extra="forbid"`) y separación limpia por capas (`routes`, `service`, `models`, `security`, `errors`).
- **Trazabilidad y observabilidad:** logs JSON estructurados en `stdout` con propagación de `X-Correlation-ID`.
- **Seguridad:** verificación obligatoria de la identidad reenviada por el API Gateway (`X-Gateway-Secret`, `X-User-ID`, `X-User-Role`).

## Decisión
- **Lenguaje:** Python 3.12.
- **Framework:** FastAPI + Uvicorn + Pydantic v2 (`ConfigDict(extra="forbid")` y errores `400 VALIDATION_ERROR` en `application/problem+json`). Swagger UI (`/docs`), ReDoc (`/redoc`), `/openapi.json` y `/openapi.yaml` sirven el contrato aprobado `.docs/openapi.yaml` (DEC04).
- **Base de datos:** PostgreSQL 16 en su propio contenedor (`notifications-db`), aislado en una red Docker interna (`internal: true`).
- **Acceso a datos:** SQLAlchemy 2.x con sesiones transaccionales y bloqueo de fila (`SELECT ... FOR UPDATE`) en `PATCH /api/v1/notifications/{notificationId}/read` para garantizar idempotencia concurrente.
- **Pruebas:** `pytest` + `httpx`/`TestClient` + validación contra esquemas OpenAPI con `jsonschema`.
- **Empaquetado:** `Dockerfile` sobre `python:3.12-slim` ejecutándose como usuario no-root (`10001`), configuración vía variables de entorno y `HEALTHCHECK` contra `127.0.0.1:8084/health`.
- **Logs:** salida estándar en formato JSON estructurado con `timestamp`, `level`, `service`, `correlationId`, `method`, `path`, `status`, `latencyMs` y `message`.

## Alternativas consideradas
| Opción | Ventaja | Por qué no |
|---|---|---|
| Spring Boot + MySQL | Tipado estático fuerte | Mayor tiempo de arranque y consumo de memoria; menor velocidad de entrega |
| Node.js + Express + MongoDB | Prototipado rápido | Menor coherencia con la pila Python/SQLAlchemy adoptada por el Equipo C y el Equipo B |
| SQLite en producción | Cero configuración de red | No cumple DEC05 (base de datos en contenedor separado) ni concurrencia multi-conexión |

## Consecuencias
- **Positivas:** alineación total con Payments y Orders; contrato OpenAPI 3 sincronizado; recuperación automática tras caídas de base de datos o servicio.
- **Negativas:** ejecutar PostgreSQL 16 dedicado por servicio aumenta el consumo de RAM respecto a compartir instancia, pero garantiza aislamiento completo (DEC05).
- **Riesgo aceptado:** una falla en librerías base de Python/FastAPI impacta de manera similar a Payments y Orders; mitigado fijando versiones probadas en `requirements.txt`.

## Relación con los atributos de calidad
- **Disponibilidad y resiliencia:** ver [ADR003](ADR003-distributed-deployment-and-gateway-security.md).
- **Interoperabilidad:** el mismo formato `application/problem+json` y cabeceras del Gateway que el resto del sistema.
