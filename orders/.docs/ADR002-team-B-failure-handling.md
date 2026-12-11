# ADR002: Failure Handling and Payment Consistency in the Orders Service

**Equipo:** B · **Arquitecto:** Derick Ríos · **Fecha:** 18 de noviembre de 2026 · **Estado:** Aceptado

## Contexto
Pedidos llama de forma síncrona a tres servicios (DEC06). Un servicio caído afecta a quien lo llama, así que hay que decidir qué hacer en cada caso. La prueba de resiliencia exige que, con Notificaciones detenido, el pago se apruebe y el pedido quede en PAID. Además, el cobro no puede duplicarse si el cliente pulsa "pagar" dos veces.

## Decisión
| Dependencia | Cuándo se llama | Si falla o no responde en el tiempo límite |
|---|---|---|
| Menú | Crear pedido | 503 `MENU_SERVICE_UNAVAILABLE`; no se crea nada. Ante un 401 renueva el token de servicio y reintenta una vez |
| Pagos | Pagar pedido | 503 `PAYMENTS_SERVICE_UNAVAILABLE`; el pedido sigue en CREATED y se puede volver a pagar. Ante un 401 renueva el token de servicio y reintenta una vez |
| Notificaciones | Después de PAID y al pasar a READY | Tiempo límite de 2 s y captura de cualquier excepción, incluida la obtención del token. Se registra un WARNING en el log con el `X-Correlation-ID`; la operación responde 200 igualmente |
| Keycloak | Al no haber un token de servicio vigente (ADR003) | Se trata como un fallo del servicio que se iba a llamar: 503 en Menú y Pagos, WARNING en Notificaciones |

1. **Notificaciones es "best effort":** el cambio de estado se confirma en la base de datos *antes* de notificar, y un error de Notificaciones nunca se propaga al cliente.
2. **Bloqueo de fila al pagar:** el pedido se lee con `SELECT ... FOR UPDATE`; si llegan dos peticiones de pago a la vez, la segunda espera y luego recibe 409 `INVALID_TRANSITION`.
3. **Idempotencia de Pagos:** el contrato de Pagos es idempotente por `orderId`. Si Pagos aprueba pero Pedidos falla antes de guardar, un nuevo intento devuelve el mismo pago sin cobrar de nuevo.
4. **Tiempo límite:** Menú, Pagos y Keycloak usan `HTTP_TIMEOUT_SECONDS` (3 s por defecto) y Notificaciones usa `NOTIFICATIONS_TIMEOUT_SECONDS` (2 s por defecto), para no bloquear hilos indefinidamente.
5. **Sin reintentos automáticos de notificaciones** en esta versión; RabbitMQ queda como reto opcional.

### Timeout ambiguo en Pagos
Si la llamada a Pagos vence, Pedidos no sabe si el cobro ocurrió. Se responde 503 `PAYMENTS_SERVICE_UNAVAILABLE`, el pedido queda `CREATED` y se registra en `ERROR` la marca `AMBIGUOUS_PAYMENT_TIMEOUT` con el `orderId` y el `X-Correlation-ID`, para revisarlo después.

- **Reintentar `/pay` es seguro:** Pagos es idempotente por `orderId` y devuelve el pago original sin cobrar de nuevo.
- **Riesgo residual:** el cliente podría cancelar un pedido que ya fue cobrado, porque sigue en `CREATED`.
- **Otros cortes:** una conexión que se corta a mitad de la respuesta o un 502/504 del gateway también pueden ocultar un cobro. Se registran en `ERROR` sin esa marca, y reintentar es igual de seguro.
- **Mejora futura:** que `cancel` consulte primero a Pagos si existe un pago para ese pedido.

### Límite de peticiones del gateway (429)
El gateway limita las peticiones por IP (120 por minuto por defecto) y todas las llamadas de Pedidos salen de la misma. Un `429` se registra en `ERROR` con la marca `GATEWAY_RATE_LIMITED`, el método, la URL, `Retry-After` y el `X-Correlation-ID`.

- **Menú y Pagos:** 503 `MENU_SERVICE_UNAVAILABLE` o `PAYMENTS_SERVICE_UNAVAILABLE`, los códigos que ya define el contrato.
- **Sin reintento automático:** insistir consumiría más cupo y prolongaría el bloqueo.
- **En Pagos no es ambiguo:** el gateway no reenvió la petición, así que no hubo cobro. El pedido sigue en `CREATED`.
- **Notificaciones:** es un fallo más; la causa aparece en el `WARNING`.

## Consecuencias
- **Positivas:** se cumple la prueba de resiliencia; no hay cobros duplicados (verificado con 5 pagos simultáneos del mismo pedido: 1 aprobado y 4 con 409); al reiniciar Notificaciones el sistema sigue funcionando sin intervención manual.
- **Negativas:** una notificación que falla se pierde (solo queda en el log); el cliente sigue viendo el estado correcto en `GET /api/v1/orders/{id}`.
- **Mejora futura:** guardar las notificaciones fallidas y reenviarlas, o publicarlas en RabbitMQ.
