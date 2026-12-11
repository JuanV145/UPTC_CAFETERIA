# ADR007 - Medición de rendimiento y resiliencia de la base de datos

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

Las directivas del proyecto exigen mediciones de atributos de calidad y una prueba de resiliencia para H4. El escenario de resiliencia global ante la caída de Notificaciones es responsabilidad de los equipos B, C y D; Menú debe aportar evidencia reproducible sobre su propio límite de responsabilidad y sobre la operación más frecuente: consultar el catálogo.

## Decisión

- Se medirá como caja negra `GET /api/v1/products?isAvailable=true` contra Menú y PostgreSQL ejecutados en contenedores aislados.
- La carga base usará la imagen oficial versionada `grafana/k6:2.2.0`, 10 usuarios virtuales durante 20 segundos. Usuarios y duración podrán modificarse para repetir la prueba en otros equipos.
- La prueba exigirá cero respuestas HTTP fallidas y 100 % de comprobaciones funcionales. Throughput y latencias se registrarán como resultados, no como umbrales de aprobación, porque el proyecto no ha acordado un SLA ni hardware de referencia común.
- k6 generará resúmenes JSON y Markdown bajo `target/quality`; estos artefactos no se versionarán.
- La prueba de resiliencia detendrá exclusivamente el PostgreSQL de Menú y comprobará que `/health` cambia a `503` con `SERVICE_NOT_READY`.
- Al reiniciar PostgreSQL, `/health` deberá volver a `200` y el catálogo deberá responder sin reiniciar el proceso de Menú.
- Ambos ejecutores crearán proyectos Compose aislados, rechazarán destinos remotos y eliminarán sus contenedores, redes y volúmenes al finalizar.
- La prueba global Pedidos/Notificaciones seguirá perteneciendo al Compose y a las pruebas de aceptación del equipo D; no se simulará dentro de Menú.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| Fijar un percentil de latencia como SLA | No existe hardware de referencia ni un objetivo acordado entre equipos; produciría un límite arbitrario. |
| Ejecutar carga contra una URL configurable | Podría modificar o saturar por error un entorno compartido o productivo. |
| Medir solo `/health` | No ejercita el camino HTTP, seguridad, JPA y PostgreSQL usado por el catálogo. |
| Reiniciar Menú después de recuperar PostgreSQL | Ocultaría si el pool de conexiones puede recuperarse sin intervención. |
| Implementar aquí la caída de Notificaciones | Menú no llama a Notificaciones y no puede verificar ese comportamiento de extremo a extremo. |

## Consecuencias

- Las cifras permiten construir una línea base local, pero solo son comparables si se conserva la misma configuración y un entorno equivalente.
- Los ensayos necesitan Docker y descargan una imagen adicional de k6 en la primera ejecución.
- La caída controlada de PostgreSQL produce advertencias esperadas en los logs de Menú.
- La prueba de resiliencia demuestra detección y recuperación; no convierte la base de datos única en altamente disponible.

## Relación con los atributos de calidad

- **Rendimiento:** registra throughput y distribución de latencias del camino principal de lectura.
- **Disponibilidad:** verifica readiness dependiente de PostgreSQL y recuperación automática.
- **Capacidad de prueba:** los escenarios son aislados, repetibles y producen evidencia legible por personas y herramientas.
- **Seguridad:** los ejecutores solo usan valores locales de prueba y nunca aceptan un destino remoto.
