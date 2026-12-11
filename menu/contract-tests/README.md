# Menu Service contract tests

These tests execute the approved OpenAPI document against a real Menu Service
process and an ephemeral PostgreSQL database. Schemathesis runs from the pinned
official Docker image; no Python installation is required.

## Requirements

- Java 25 or newer
- Docker with Docker Compose
- `curl`

## Run

```bash
./contract-tests/run.sh
```

The runner always targets the service process that it starts on localhost. It
does not accept a remote base URL, so it cannot accidentally mutate a shared or
production environment. To resolve a local port collision, set an alternative
port:

```bash
MENU_CONTRACT_PORT=28081 ./contract-tests/run.sh
```

The JUnit report is written to `target/schemathesis/junit.xml`; service logs are
written to `target/schemathesis/menu-service.log`. The database and its data are
removed when the run ends, whether the tests pass or fail.

Bearer authentication and required-authorization-header checks are excluded
because the service is tested behind its trusted-gateway header boundary, while
token validation is owned by the API Gateway. The unsupported-method probe is
also excluded because Spring Security's strict HTTP firewall intentionally
rejects unknown methods with `400` before MVC can produce `405`. Status codes,
content types, response headers, response schemas, generated positive and
negative data, and stateful behavior remain covered.
