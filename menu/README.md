# Microservicio de Menú

API REST contract-first para administrar y consultar los productos de la cafetería. Está implementada con Java 25, Spring Boot 4.2, PostgreSQL, Flyway y una arquitectura hexagonal ligera. El contrato publicado es [`.docs/openapi.yaml`](.docs/openapi.yaml).

## Ejecución local con Docker

Requisitos: Docker con Compose v2.

```bash
cp .env.example .env
docker compose up --build
```

El servicio queda disponible en `http://localhost:8081`. Menú participa en una red de borde para el acceso HTTP y en una red interna separada con PostgreSQL; la base de datos solo participa en la segunda. Endpoints operativos:

- Salud y disponibilidad de PostgreSQL: `GET /health`
- Contrato servido por la aplicación: `GET /openapi.yaml`
- Swagger UI: `GET /swagger-ui`

Para detenerlo y conservar los datos:

```bash
docker compose down
```

Para eliminar también el volumen local de PostgreSQL:

```bash
docker compose down --volumes
```

`.env.example` contiene únicamente valores de muestra. `MENU_DB_PASSWORD` y `GATEWAY_SHARED_SECRET` son obligatorios; Compose y la aplicación fallan al inicio si no están definidos.

## Autenticación interna

El gateway autenticado debe enviar `X-User-Id`, `X-User-Role` y `X-Gateway-Secret`. El secreto debe coincidir con `GATEWAY_SHARED_SECRET`. Los permisos y respuestas exactas están definidos en OpenAPI.

## Desarrollo y pruebas

Requisitos: JDK 25 y Docker en ejecución para las pruebas de integración con Testcontainers.

```bash
./mvnw clean verify
```

Las pruebas de contrato con Schemathesis se ejecutan de forma aislada mediante:

```bash
./contract-tests/run.sh
```

Las pruebas locales de resiliencia y la línea base de rendimiento se ejecutan mediante:

```bash
./quality-tests/run.sh
```

Los escenarios, parámetros y reportes están documentados en [`quality-tests/README.md`](quality-tests/README.md).
La línea base obtenida para el informe se conserva en [`.docs/quality-measurements.md`](.docs/quality-measurements.md).

La imagen se construye en dos etapas. Las pruebas no se ejecutan dentro del build porque las de integración necesitan Docker; deben ejecutarse con `./mvnw clean verify` antes de construir la imagen.

## Integración con el sistema

El Compose local publica `8081` únicamente para desarrollo. En el Compose general se debe reutilizar la imagen sin declarar `ports`, conectar `menu` a la red privada del gateway y proporcionar las mismas variables obligatorias. PostgreSQL pertenece exclusivamente a este microservicio y no debe compartirse con otros servicios.
