# ADR001 - Tecnología y arquitectura interna del servicio de Menú

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

El servicio de Menú es responsable de productos, categorías, precios, disponibilidad y retiro lógico. Debe respetar un contrato OpenAPI 3.0.3, ejecutarse en Docker con una base de datos propia, exponer un indicador de salud, producir errores uniformes y permitir pruebas unitarias, de contrato y de integración. DEC03 permite a cada equipo elegir su tecnología y exige justificarla.

Los atributos de calidad prioritarios para esta decisión son **modificabilidad, interoperabilidad, mantenibilidad, capacidad de prueba y confiabilidad**.

## Decisión

| Área | Decisión | Motivo |
|---|---|---|
| Lenguaje | **Java 25 LTS**, con una distribución abierta como Eclipse Temurin | Soporte prolongado, tipado estático y un ecosistema maduro para servicios REST. |
| Framework | **Spring Boot 4.2** | Integra web, validación, persistencia, configuración externa, seguridad, salud y pruebas. |
| Construcción | **Maven** y Maven Wrapper | Construcciones reproducibles sin exigir una instalación local de Maven. |
| API web | **Spring MVC** con Tomcat embebido | JPA y JDBC son bloqueantes; WebFlux no ofrecería una ventaja para este servicio. |
| Base de datos | **PostgreSQL** en un contenedor propio | Datos estructurados, transacciones, restricciones, UUID e índices parciales. |
| Persistencia | **Spring Data JPA con Hibernate** | Reduce código repetitivo y ofrece repositorios y transacciones apropiados para el dominio. |
| Esquema | **Flyway** con migraciones SQL; Hibernate usará `ddl-auto=validate` | El esquema queda versionado, auditable y reproducible; Hibernate detecta divergencias sin modificarlo. |
| Arquitectura | **Hexagonal ligera** | Separa el dominio y los casos de uso de Spring, REST y JPA, facilitando pruebas y cambios de adaptadores. |
| Contrato | **OpenAPI Generator para Maven** | Genera interfaces REST y DTO durante `generate-sources`; el contrato es la fuente de verdad y una divergencia rompe la compilación. |

El código se organizará por funcionalidad y por límites arquitectónicos: `domain`, `application`, `api` e `infrastructure`. Los archivos generados se ubicarán en `target/generated-sources`, no se editarán y no se versionarán. Los adaptadores REST convertirán los DTO generados a tipos del dominio y viceversa.

Las conversiones entre DTO, dominio y entidades JPA se implementarán mediante mapeadores manuales. No se incorporará MapStruct: el agregado es pequeño y se prefiere que las conversiones de auditoría, retiro y fechas sean explícitas.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| TypeScript con NestJS | Es productivo, pero el equipo eligió el ecosistema Java/Spring y su integración madura con persistencia, validación y pruebas. |
| Go | Produce servicios ligeros, pero exige implementar manualmente más infraestructura transversal. |
| Gradle | Es flexible, pero Maven resulta más explícito y suficiente para el alcance. |
| Base documental | El modelo es estructurado y depende de restricciones claras; no existe una necesidad de esquema flexible. |
| Spring Data JDBC o SQL manual | Ofrecen más control, a costa de más código para un dominio pequeño. |
| Liquibase | Sus cambios declarativos y funciones avanzadas no compensan la complejidad adicional frente a migraciones SQL con Flyway. |
| Arquitectura tradicional controller-service-repository | Es inicialmente más corta, pero acopla el dominio a los detalles de Spring y persistencia. |
| Controladores y DTO escritos manualmente | Facilitan una divergencia silenciosa respecto del contrato OpenAPI aprobado. |
| MapStruct | Añade otro procesador de anotaciones y puede ocultar campos sin mapear; el volumen de conversiones no justifica esa dependencia. |
| WebFlux | No elimina el bloqueo de JPA/JDBC y aumentaría la complejidad. |

## Consecuencias

- El equipo necesita JDK 25 para desarrollar; las ejecuciones reproducibles usarán imágenes de contenedor fijadas por versión.
- Las migraciones son la única forma permitida de cambiar el esquema.
- El dominio no dependerá de clases generadas, anotaciones web ni entidades JPA.
- La compilación depende de que `openapi.yaml` sea válido y compatible con el generador configurado.
- La separación hexagonal introduce mapeadores y puertos adicionales, aceptados a cambio de aislamiento y capacidad de prueba.

## Relación con los atributos de calidad

- **Modificabilidad y mantenibilidad:** límites explícitos entre dominio, aplicación y adaptadores.
- **Interoperabilidad:** interfaces y DTO derivados del contrato OpenAPI aprobado.
- **Capacidad de prueba:** el dominio y los casos de uso pueden probarse sin servidor web ni base de datos.
- **Confiabilidad:** transacciones relacionales, restricciones de PostgreSQL, migraciones deterministas y validación del esquema.
