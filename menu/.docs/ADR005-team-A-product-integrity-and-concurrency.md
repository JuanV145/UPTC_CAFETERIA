# ADR005 - Integridad, identidad, auditoría y concurrencia del producto

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

Los administradores reemplazan productos mientras el personal de cafetería puede cambiar su disponibilidad. Sin control de concurrencia, dos escrituras simultáneas podrían perder cambios. Además, el contrato requiere UUID y fechas auditables, pero no define dónde se generan ni cómo se representa el tiempo. Sus restricciones de longitud permitían inicialmente texto formado solo por espacios.

## Decisión

- Cada producto recibirá un UUID v4 generado por la aplicación y almacenado como `uuid` nativo en PostgreSQL.
- `createdAt`, `updatedAt` y `retiredAt` se representarán con `Instant`, se almacenarán y devolverán en UTC.
- Los casos de uso recibirán un `Clock` para que las pruebas de tiempo sean deterministas.
- `updatedAt` cambiará al reemplazar, cambiar disponibilidad o retirar un producto.
- Una columna interna de versión implementará bloqueo optimista mediante JPA `@Version`; no se expondrá en la API.
- Una colisión de actualización producirá `409 CONCURRENT_MODIFICATION`.
- Nombre y descripción se recortarán y se rechazarán si no contienen ningún carácter distinto de espacio.
- `openapi.yaml` expresará también la regla de texto no blanco para evitar divergencia entre contrato e implementación.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| Última escritura gana | Puede sobrescribir silenciosamente un cambio de disponibilidad o una edición administrativa. |
| Bloqueo pesimista | Mantiene bloqueos de base de datos durante la transacción y es innecesario para la contención esperada. |
| Fechas con zona local del servidor | Producen respuestas distintas según la configuración del host. |
| Usar directamente `Instant.now()` | Hace más frágiles y lentas las pruebas de auditoría. |
| Aceptar texto formado por espacios | Crea productos sin contenido visible y contradice la intención de los campos. |

## Consecuencias

- El esquema necesita columnas de versión y auditoría, además de las propiedades públicas.
- Los clientes deben reintentar una edición después de recibir `CONCURRENT_MODIFICATION`.
- El tiempo y los UUID pueden sustituirse de forma controlada en pruebas.
- La validación ocurre en el borde y vuelve a protegerse en el dominio.

## Relación con los atributos de calidad

- **Integridad:** evita pérdidas silenciosas de cambios concurrentes.
- **Capacidad de prueba:** `Clock` inyectable y UUID controlables.
- **Interoperabilidad:** UTC y UUID tienen representaciones estándar e independientes del host.

