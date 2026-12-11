# ADR003: Service-to-Service Security in the Orders Service

**Equipo:** B · **Arquitecto:** Derick Ríos · **Fecha:** 2026-11-30 · **Estado:** Aceptado

## Contexto
Cada equipo tiene su propia VPS (ADR004 del equipo D), así que las llamadas entre servicios viajan por Internet. El gateway valida el JWT y reenvía `X-User-ID`, `X-User-Role`, `X-Correlation-ID` y `X-Gateway-Secret`, pero no reenvía `Authorization`. De ahí salen dos problemas:

- **Entrada:** Pedidos confiaba en `X-User-ID` y `X-User-Role` sin comprobar quién los enviaba. Cualquiera que llegara al servicio podía hacerse pasar por otro usuario.
- **Salida:** Pedidos llamaba al Menú directamente y sin secreto. El Menú respondía 401 y Pedidos lo traducía a 503 `MENU_SERVICE_UNAVAILABLE`, de modo que no se podían crear pedidos. Además, `POST /api/v1/payments` y `POST /api/v1/notifications` solo aceptan tokens con rol `SERVICE`.

## Decisión
1. **Validar `X-Gateway-Secret`** en todas las rutas `/api/v1/*`, con comparación en tiempo constante (`hmac.compare_digest`) y antes de leer `X-User-*`. Si falta, no coincide o no hay secreto configurado, se responde 401 `UNAUTHORIZED` (*fail closed*). `/health` y `/docs` no lo exigen.
2. **Llamar a Menú, Pagos y Notificaciones por el gateway** con un token `client_credentials` del cliente `svc-orders` (rol `SERVICE`). El token se guarda en memoria, se comparte entre hilos y se renueva 30 s antes de expirar. Ante un 401 se descarta, se pide otro y se reintenta **una sola vez**; en Pagos es seguro por la idempotencia por `orderId`.
3. **No reenviar `X-User-ID` ni `X-User-Role`.** El gateway los descarta y pone los de la cuenta de servicio. El dueño del pedido viaja en el cuerpo (`userId`).
4. **Secretos solo por variables de entorno.** Ni los secretos ni el token se escriben en los logs, incluidos los del proxy Caddy.

## Alternativas consideradas
| Opción | Ventaja | Por qué no |
|---|---|---|
| Llamadas directas con `X-Gateway-Secret` | Un salto menos y sin Keycloak | Todos los servicios podrían actuar como el gateway y fabricar `X-User-*`; además se salta la política de rutas y habría que abrir cada firewall a cada equipo |
| mTLS entre las VPS | Autenticación fuerte en ambos sentidos | Exige una autoridad certificadora y rotación de certificados entre cuatro equipos; no da tiempo antes del H4 |
| Validar el JWT en Pedidos | No depende de un secreto compartido | El gateway no reenvía `Authorization` y DEC08 centraliza la validación |

## Consecuencias
- **Positivas:** nadie puede suplantar a un usuario llamando directo al servicio; los permisos entre servicios se gestionan en un solo lugar (la política del gateway); el token caduca y se puede revocar en Keycloak.
- **Negativas:** más latencia por el salto adicional; **crear y pagar pedidos depende de Keycloak y del gateway** cuando no hay un token vigente en memoria; todas las llamadas de Pedidos salen de una sola IP y comparten el límite de peticiones del gateway (120 por minuto por defecto). Superarlo produce 503 en lugar de 429.
- **Riesgo aceptado:** si el secreto compartido se filtra, hay que rotarlo a la vez en el gateway y en los cuatro servicios. El firewall ([FIREWALL.md](../deploy/FIREWALL.md)) es la segunda barrera.
- **Limitación conocida:** el tiempo límite de httpx no cubre la resolución DNS. Con el DNS caído, una llamada puede tardar más que el tiempo configurado.

## Pendientes de coordinación
Con el equipo C:
- Pagos y Notificaciones deben usar el `userId` del **cuerpo**; `X-User-ID` será el de la cuenta de servicio.
- La idempotencia de Pagos no debe "congelar" los pagos `REJECTED`: después de una recarga, un nuevo `POST` con el mismo `orderId` debe poder aprobarse.

Con el equipo D:
- Confirmar que el límite de peticiones alcanza para el tráfico de la IP de Pedidos, o exceptuarla.

## Relación con los atributos de calidad
Seguridad: identidad verificada en la entrada y credencial propia, de corta duración, en la salida. Disponibilidad: la caché del token reduce la dependencia de Keycloak, y un fallo del token nunca bloquea el flujo por culpa de Notificaciones (ver ADR002). Rendimiento: un token se reutiliza durante toda su vigencia y las conexiones HTTP se comparten.
