# ADR002: Payment Idempotency and Fault Tolerance Between Orders, Payments and Notifications

**Equipo:** C · **Arquitecto:** Juan Vianchá · **Fecha:** 30 de noviembre de 2026 · **Estado:** Aceptada

## Contexto
Orders llama a `POST /api/v1/payments` por HTTP síncrono, según DEC06. Si la respuesta se pierde y Orders reintenta, el cliente podría pagar dos veces. Además, la prueba de resiliencia exige que, si Notifications está detenido, el pago se apruebe y el pedido quede en estado `PAID`.

Adicionalmente, durante el flujo de compra de un usuario con saldo insuficiente (por ejemplo, intentar pagar un pedido de \$60.000 COP con \$34.000 COP disponibles), el cliente recibe `422 INSUFFICIENT_BALANCE`, pero luego un administrador puede recargar su monedero (`POST /api/v1/wallets/{userId}/top-ups`) y el cliente reintentará pagar **el mismo pedido** (`orderId`). Si Pagos persistiera un registro `REJECTED` bajo la restricción `UNIQUE(order_id)`, ese `orderId` quedaría bloqueado permanentemente ("congelado") impidiendo completar la compra tras la recarga.

## Decisión
1. **Idempotencia por `orderId` exclusiva para pagos aprobados (`APPROVED`):** Payments guarda un único pago aprobado por pedido mediante una restricción única en la base de datos (`UNIQUE(order_id)`). Un reintento con el mismo `orderId` (secuencial o concurrente) devuelve el registro `APPROVED` original (`201` con cabecera `Location`) sin descontar saldo de nuevo.
2. **No-congelación de pagos rechazados (`422 INSUFFICIENT_BALANCE`):** Cuando `wallet.balance < amount`, la transacción ejecuta un `ROLLBACK` limpio, deja el saldo intacto y **NO persiste ningún registro bloqueante** para ese `orderId`. Así, tras una recarga de saldo, un nuevo intento sobre el mismo `orderId` se evalúa contra el saldo actualizado y se aprueba correctamente.
3. **Descuento atómico y auto-creación segura ante concurrencia:**
   - Al primer acceso (`GET /wallets/me`, `POST /payments`, `POST /wallets/{userId}/top-ups`) de cualquier `userId` UUID válido, se asegura la existencia del monedero con `INITIAL_WALLET_BALANCE = 50000` COP de forma atómica (`INSERT ... ON CONFLICT DO NOTHING` en PostgreSQL/SQLite).
   - Dentro de la transacción de cobro, la fila del monedero se bloquea con `SELECT ... FOR UPDATE` (`with_for_update()`), se vuelve a comprobar la existencia de un pago `APPROVED` para `orderId` bajo el bloqueo, y se valida `balance >= amount` respaldado además por la restricción `CHECK (balance >= 0)` en la base de datos. Ante una colisión concurrente de `IntegrityError` sobre `order_id`, se revierte y se retorna el pago `APPROVED` existente.
4. **Notifications no bloquea la compra:** Orders llama a Notifications con un tiempo de espera corto (2 s), captura el error, lo registra en su log y continúa. Es responsabilidad del equipo B y se acordó en el consejo.
5. **Recuperación automática:** Arranque sin pasos manuales con `restart: unless-stopped` en Compose, creación idempotente de tablas y reintentos con backoff exponencial al esperar la disponibilidad de PostgreSQL.

## Consecuencias
- **Positivas:**
  - Cero cobros dobles bajo reintentos de red o ráfagas concurrentes sobre el mismo `orderId`.
  - Imposibilidad de saldos negativos incluso ante peticiones concurrentes de distintos pedidos sobre el mismo monedero.
  - Los clientes pueden recargar su saldo y reintentar el pago del mismo `orderId` que antes falló por `422 INSUFFICIENT_BALANCE`.
- **Negativas:**
  - Los rechazos por saldo insuficiente quedan registrados en los logs JSON estructurados con su `correlationId`, no en una tabla histórica bloqueante de pagos `REJECTED`. Si a futuro se requiriera auditoría persistente de intentos fallidos, deberá usarse una tabla de eventos separada sin clave única sobre `order_id`.
- **Costo:** Orders debe enviar siempre `orderId`, `userId` y `amount`, y reintentar con seguridad ante timeouts ambiguos.
