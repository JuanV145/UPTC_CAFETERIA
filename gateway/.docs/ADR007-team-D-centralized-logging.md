# ADR007 - Plataforma de logs centralizada con Elasticsearch

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Implementado (perfil `observability`)

## Contexto

La sustentación exige mostrar en los logs el recorrido de una petición mediante su `X-Correlation-ID`. Con `docker compose logs` eso obliga a buscar con `grep` contenedor por contenedor, sin filtros por fecha, estado HTTP o usuario. Además, los eventos de Keycloak (logins fallidos, registros, bloqueos) y los logs de acceso de Caddy viven en formatos distintos.

Netflix resolvió este problema a gran escala con un pipeline en el que cada servicio emite eventos, un recolector (Suro, sobre Kafka) los transporta y **Elasticsearch** los indexa para búsqueda y tableros. Este ADR adopta la misma arquitectura a la escala del curso.

## Decisión

```
contenedores (JSON en stdout) ──► Filebeat ──► pipeline de ingesta "cafeteria-logs" ──► Elasticsearch ──► Kibana (/logs)
  caddy · auth · keycloak · postgres   metadatos     normaliza los campos              data stream            consola
                                       de Docker                                       logs-cafeteria-*
```

- **Emisión:** todos los servicios escriben JSON en stdout.
  - Caddy: logs de acceso JSON.
  - auth: `slog` en JSON, con `correlationId`.
  - Keycloak: `KC_LOG_CONSOLE_OUTPUT=json`, incluidos los eventos del listener `jboss-logging`.
- **Transporte:** **Filebeat** lee `/var/lib/docker/containers/*/*.log`, agrega metadatos de Docker (nombre del servicio), solo procesa el proyecto `cafeteria-platform` y decodifica el JSON en `app`.
- **Normalización (ingest pipeline):** produce un único esquema para todos los servicios:

  | Campo | Contenido |
  |---|---|
  | `service.name` | Servicio de origen |
  | `log_level` | Nivel del log |
  | `correlation_id` | El `X-Correlation-ID` de la petición |
  | `http_method`, `url_path`, `http_status`, `duration_ms` | Datos HTTP |
  | `client_ip` | IP real del cliente |
  | `keycloak_event.*` | Campos del evento: `type`, `clientId`, `userId`, `error`… |

  Los estados 4xx pasan a `WARN` y los 5xx a `ERROR`.
- **Almacenamiento:** el *data stream* `logs-cafeteria-platform` tiene 1 shard y 0 réplicas. La política ILM `cafeteria-logs` hace rollover diario y **borra después de 7 días**, y los umbrales de disco se definen en espacio libre absoluto. El campo `app` es `flattened`, lo que evita la explosión de mapeos.
- **Consola:** **Kibana** en `https://cafe-login.yung-accountant.com/logs`, restringido a `ADMIN_ALLOWED_IPS` y con login propio. Incluye la vista de datos «Plataforma cafetería - logs» y cinco búsquedas guardadas:
  1. Peticiones por el gateway.
  2. Errores y rechazos.
  3. Eventos de Keycloak.
  4. Servicio de autenticación.
  5. Seguridad.
- **Seguridad:** `xpack.security` está activo y se aplica mínimo privilegio:
  - Filebeat usa el usuario `filebeat_writer`, que solo puede hacer `create_doc` sobre `logs-cafeteria-*`;
  - Kibana usa `kibana_system`;
  - Elasticsearch y Kibana no tienen puertos publicados (red `platform` interna).
- **Opcional:** todo vive en el perfil `observability` de Compose. Sin `COMPOSE_PROFILES=observability`, la plataforma funciona igual.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Loki + Grafana | Mucho más liviano, pero solo indexa etiquetas, no el contenido. Elasticsearch permite búsquedas de texto y agregaciones por cualquier campo. |
| OpenSearch | Equivalente funcional; Elastic tiene mejor integración Filebeat–Kibana y más documentación. |
| Kafka entre Filebeat y Elasticsearch (como Suro en Netflix) | Aporta durabilidad ante picos, pero sobra para un nodo y añade otra JVM a una VPS de 6 GB. Queda como evolución. |
| Enviar los logs desde el código de cada servicio | Acopla los servicios a la plataforma de logs; con stdout + Filebeat los servicios no saben que existe. |

## Consecuencias

- Unos 1,8 GB más de RAM (Elasticsearch con heap de 512 MB y Kibana con 700 MB) y unos 2,5 GB de imágenes. La retención de 7 días acota el disco.
- Un solo nodo, sin réplicas: perder el volumen `es-data` significa perder el histórico de logs. Es aceptable porque los logs no son datos de negocio.
- Los demás equipos podrían enviar sus logs con su propio Filebeat hacia este Elasticsearch. Habría que publicarlo con TLS y un usuario por equipo; queda propuesto al consejo.

## Relación con los atributos de calidad

- **Disponibilidad y operabilidad:** los incidentes se diagnostican en minutos.
- **Seguridad:** permite detectar fuerza bruta, rechazos Unicode y rate limit.
- **Interoperabilidad:** un esquema común con `correlation_id`.
- **Modificabilidad:** el perfil es opcional y los servicios no conocen la plataforma de logs.
