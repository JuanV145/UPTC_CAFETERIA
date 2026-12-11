# ADR002 - Confianza en la identidad suministrada por el gateway

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

DEC08 establece autenticación centralizada: el gateway valida el JWT y entrega la identidad a los servicios de negocio. El gateway del equipo D elimina las cabeceras de identidad enviadas por el cliente, no reenvía `Authorization` y agrega `X-User-ID`, `X-User-Role`, `X-Correlation-ID` y `X-Gateway-Secret`. Confiar en cabeceras sin verificar su procedencia permitiría suplantar a un administrador al acceder directamente al servicio.

## Decisión

- Menú no validará ni recibirá el JWT.
- Un filtro de Spring Security protegerá todas las rutas `/api/v1/**`.
- El servicio solo confiará en `X-User-ID` y `X-User-Role` cuando `X-Gateway-Secret` coincida con el secreto configurado mediante una variable de entorno.
- Los roles de usuario admitidos son `CUSTOMER`, `CAFETERIA` y `ADMIN`, conforme al contrato en inglés acordado por los equipos.
- También se admitirá el rol técnico `SERVICE` enviado por el gateway, exclusivamente para las operaciones `GET` del catálogo que usa el servicio de Pedidos. `SERVICE` no podrá crear, reemplazar, retirar ni cambiar la disponibilidad de productos.
- Una credencial interna ausente o inválida producirá `401`; un rol insuficiente producirá `403`.
- `/health` permanecerá accesible sin autenticación para verificaciones de disponibilidad y orquestación.
- El secreto nunca se incluirá en logs ni respuestas.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| Validar JWT en Menú | Duplica la responsabilidad centralizada y contradice DEC08; además, el gateway no reenvía el token. |
| Confiar solo en las cabeceras de rol e identidad | Permitiría falsificarlas mediante acceso directo al servicio. |
| Hacer pública toda la API dentro de la red | El control del gateway sería la única barrera y no habría defensa en profundidad. |

## Consecuencias

- Gateway y Menú deben compartir el secreto por un canal de configuración seguro.
- Las llamadas directas de desarrollo y las pruebas de integración deben proporcionar las cabeceras internas; `/health` no las necesita.
- Pedidos puede consultar el catálogo con su identidad técnica sin obtener permisos administrativos sobre este.
- La red de despliegue también debe restringir el acceso al servicio, porque el secreto compartido complementa pero no sustituye el aislamiento de red.
- La descripción `bearerAuth` del OpenAPI representa la interfaz externa vista por el consumidor; la autenticación interna entre gateway y Menú usa el secreto y las cabeceras confiables.

## Relación con los atributos de calidad

- **Seguridad:** defensa en profundidad y rechazo de identidad falsificada.
- **Interoperabilidad:** usa exactamente las cabeceras y roles acordados con el gateway.
- **Modificabilidad:** la autenticación externa puede evolucionar sin incorporar verificación JWT en el dominio.
