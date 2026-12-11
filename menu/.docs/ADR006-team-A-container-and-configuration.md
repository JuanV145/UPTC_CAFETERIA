# ADR006 - Contenedor, configuración y exposición de red

**Equipo:** A · **Arquitecto:** Jean Carlos Valencia · **Fecha:** 2026-11-28 · **Estado:** Aceptado

## Contexto

DEC07 exige Docker y Docker Compose. El servicio debe ser reproducible, no incluir herramientas de compilación en ejecución y recibir puertos, credenciales y secretos desde el entorno. En la integración final, solo el gateway debe exponer la API hacia el exterior.

## Decisión

- El Dockerfile tendrá una etapa de compilación con Maven Wrapper y JDK 25, y una etapa final con JRE 25.
- La etapa final contendrá solo el artefacto ejecutable y sus recursos, y se ejecutará como usuario sin privilegios.
- Se usará la JVM; no se compilará una imagen nativa con GraalVM.
- El contenedor escuchará internamente en `8081` y comprobará `/health`.
- URL, usuario y contraseña de PostgreSQL, secreto del gateway y opciones operativas se recibirán mediante variables de entorno.
- El arranque fallará si falta una variable obligatoria.
- El repositorio incluirá `.env.example`, pero no secretos reales.
- El Compose local incluirá Menú y su PostgreSQL propio. El puerto `8081` podrá publicarse para desarrollo; en integración final el servicio solo será alcanzable desde la red del gateway.

## Alternativas consideradas

| Alternativa | Razón para no elegirla |
|---|---|
| Una sola etapa con JDK y Maven | Aumenta el tamaño y la superficie de ataque de la imagen de ejecución. |
| GraalVM Native Image | Incrementa el tiempo y la complejidad de compilación sin una necesidad de arranque o memoria que lo justifique. |
| Ejecutar como root | Otorga privilegios innecesarios al proceso. |
| Secretos en `application.yml` o `.env` versionado | Expone credenciales y dificulta rotarlas por entorno. |
| Publicar siempre `8081` | Permite eludir el gateway y su política de autenticación. |

## Consecuencias

- La construcción de la imagen tarda más que copiar un JAR ya compilado, pero es reproducible desde el repositorio.
- Desarrollo e integración usarán configuraciones de red distintas sin cambiar el artefacto.
- El despliegue debe proporcionar todas las variables obligatorias y coordinar el secreto compartido con el gateway.

## Relación con los atributos de calidad

- **Portabilidad:** el mismo artefacto y la misma imagen se configuran por entorno.
- **Seguridad:** usuario sin privilegios, imagen final reducida, secretos externos y red restringida.
- **Disponibilidad:** healthcheck y fallo rápido ante configuración incompleta.
