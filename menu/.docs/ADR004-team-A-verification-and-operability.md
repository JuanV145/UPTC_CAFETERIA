# ADR004 - Verificación, documentación y operabilidad

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

Las directivas exigen datos semilla, documentación visible, logs correlacionados, un indicador de salud y pruebas unitarias, de contrato y de integración. Estas capacidades deben derivarse del mismo contrato y comportarse igual dentro y fuera de Docker.

## Decisión

### Datos semilla

- Una migración Flyway de datos insertará una sola vez `Almuerzo ejecutivo` por COP 12.000 y `Jugo natural` por COP 4.000, ambos disponibles.
- Los productos tendrán UUID deterministas para que las pruebas y demostraciones sean reproducibles.
- No se usará un inicializador Java que vuelva a escribir datos en cada arranque.

### Pruebas

- Pruebas unitarias del dominio y de los casos de uso sin iniciar Spring ni PostgreSQL.
- Pruebas del adaptador REST con MockMvc.
- Pruebas de integración con PostgreSQL real mediante Testcontainers; H2 no se usará como sustituto.
- Pruebas de contrato de caja negra con Schemathesis ejecutado desde una imagen Docker versionada contra un entorno aislado. Leerá `openapi.yaml` y verificará estados, esquemas, cabeceras, tipos de contenido y entradas generadas.
- Schemathesis producirá un reporte JUnit y nunca se ejecutará contra producción porque sus pruebas crean, modifican y eliminan datos.
- El ejecutor no aceptará una URL remota: iniciará el servicio localmente con una PostgreSQL efímera y usará generación determinista con un solo worker.
- Las comprobaciones de autenticación de bearer token y ausencia de su cabecera se excluyen en este nivel porque pertenecen al Gateway; el servicio se prueba con las cabeceras de identidad confiables acordadas.
- La comprobación de métodos HTTP desconocidos se excluye porque el firewall estricto de Spring Security los rechaza intencionalmente con `400` antes de MVC; los métodos estándar no permitidos continúan cubiertos por las pruebas del adaptador REST.

### Documentación

- Swagger UI se publicará en `/swagger-ui`.
- El contrato fuente se servirá en `/openapi.yaml` y Swagger UI apuntará a él.
- Ambas rutas serán públicas para facilitar la evaluación e integración.
- Los recursos de Swagger UI se empaquetarán localmente como un WebJar versionado; la documentación no dependerá de una CDN ni de conectividad externa.
- No se reconstruirá una segunda especificación a partir de anotaciones de los controladores.

### Logs y correlación

- Los logs se escribirán como JSON en formato ECS mediante el soporte nativo de Spring Boot y se enviarán a la salida estándar.
- Un filtro validará `X-Correlation-ID`, generará un UUID cuando falte o sea inválido, lo guardará en MDC como `correlation_id` y lo devolverá en la respuesta.
- El log de acceso incluirá método, ruta, estado y duración.
- Nunca se registrarán el secreto del gateway, credenciales ni cuerpos completos de petición.

### Salud

- `/health` representa readiness, no solo que el proceso esté vivo.
- Responderá `200` con el cuerpo OpenAPI cuando la aplicación haya iniciado, Flyway haya terminado y PostgreSQL responda.
- Responderá `503 SERVICE_NOT_READY` cuando una dependencia requerida no esté disponible.
- Spring Actuator podrá aportar la comprobación interna, pero no se expondrá su respuesta ni detalles sensibles.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| Inicialización de datos en cada arranque | Puede sobrescribir cambios reales y hace que el arranque tenga efectos laterales repetidos. |
| H2 para pruebas de persistencia | No reproduce fielmente UUID, índices parciales ni toda la semántica de PostgreSQL. |
| OpenAPI generado en tiempo de ejecución | Crearía una segunda fuente que puede divergir del contrato aprobado. |
| Logs de texto libre | Son más difíciles de correlacionar y consultar de forma centralizada. |
| Health check que siempre responde `UP` | Marcaría listo un servicio incapaz de consultar su base de datos. |

## Consecuencias

- Las pruebas de integración requieren un motor Docker compatible con Testcontainers.
- El arranque no estará listo hasta completar las migraciones y conectar con PostgreSQL.
- La documentación ejecutable siempre mostrará el contrato usado para generar la API.
- Los logs podrán correlacionarse con los del gateway mediante `correlation_id`.

## Relación con los atributos de calidad

- **Capacidad de prueba:** niveles separados y una base real para integración.
- **Interoperabilidad:** documentación y pruebas derivadas del contrato aprobado.
- **Observabilidad:** logs estructurados y correlacionados.
- **Disponibilidad:** readiness refleja la capacidad real de atender solicitudes.
