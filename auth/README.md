# Auth Service (Equipo D)

Fachada delgada y endurecida sobre **Keycloak**, escrita en **Go 1.26**. Hace tres cosas:

1. Implementa el contrato de autenticación del curso: `register`, `login`, `refresh`, `logout`, `public-key` y `users/me`.
2. Atiende el `forward_auth` del gateway (`GET /internal/verify`): valida el JWT RS256 y la política de rutas, y devuelve `X-User-ID` y `X-User-Role`.
3. Traduce los errores propios de Caddy (429, 502, 504…) al formato de error común (`GET /internal/problem/{status}`).

El contrato completo está en [`../gateway/.docs/openapi.yaml`](../gateway/.docs/openapi.yaml) y las decisiones en `../gateway/.docs/ADR00*.md`.

## Estructura

```
auth/
├── cmd/auth/main.go              # arranque, apagado ordenado, -healthcheck para Docker
├── internal/
│   ├── config/                   # variables de entorno
│   ├── handlers/                 # endpoints HTTP (+ tests)
│   ├── httpx/                    # error común, X-Correlation-ID, logs JSON, decodificación segura
│   ├── keycloak/                 # token endpoint + Admin API, timeouts y circuit breaker
│   ├── policy/                   # tabla método+ruta → roles del gateway (+ tests)
│   ├── ratelimit/                # token bucket por IP y por cuenta (+ tests)
│   ├── store/                    # PostgreSQL: identity_guard, auth_audit_log, migraciones embebidas
│   ├── token/                    # verificación RS256 con JWKS en caché (+ tests)
│   └── unicodeguard/             # defensa Unicode: smuggling, NFKC, homógrafos, canonicalización (+ tests)
├── keycloak/
│   ├── realm-cafeteria.json      # realm, roles, clientes por grupo, user profile, usuarios semilla
│   ├── themes/cafeteria/         # tema de login (lo personaliza el dev frontend)
│   └── postgres/01-create-databases.sh
├── Dockerfile                    # multi-stage → distroless nonroot (amd64/arm64)
└── go.mod
```

## Ejecutar

El servicio se levanta junto con Keycloak, PostgreSQL y Caddy desde [`../gateway`](../gateway/README.md):

```bash
cd ../gateway
docker compose --env-file .env.dev -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

Pruebas unitarias (no necesitan Go instalado):

```bash
docker run --rm -v "$PWD:/src" -w /src golang:1.26-alpine go test ./...
```

El `Dockerfile` también ejecuta `go test ./...` antes de compilar, así que una imagen solo se construye si las pruebas pasan.

## Variables de entorno

| Variable | Obligatoria | Por defecto | Descripción |
|---|---|---|---|
| `PORT` | no | `8090` | Puerto HTTP interno |
| `DATABASE_URL` | sí | — | `postgres://auth:<pwd>@postgres:5432/auth?sslmode=disable` |
| `KEYCLOAK_URL` | no | `http://keycloak:8080` | URL interna de Keycloak |
| `KEYCLOAK_REALM` | no | `cafeteria` | Realm |
| `TOKEN_ISSUER` | sí | — | `https://<LOGIN_HOST>/realms/cafeteria` (claim `iss`) |
| `TOKEN_AUDIENCE` | no | `cafeteria-api` | Audiencia exigida |
| `ALLOWED_CLIENTS` | sí | — | Lista blanca de `azp` aceptados |
| `KC_GATEWAY_CLIENT_SECRET` | sí | — | Secreto del cliente `cafeteria-gateway` |
| `KC_AUTH_ADMIN_CLIENT_SECRET` | sí | — | Secreto del cliente `auth-admin` (manage-users) |
| `ALLOWED_EMAIL_DOMAINS` | no | vacío | Dominios permitidos para el autorregistro |
| `LOGIN_RATE_PER_MINUTE` | no | `5` | Intentos de login por cuenta y minuto (por IP: ×4) |
| `REGISTER_RATE_PER_MINUTE` | no | `3` | Registros por IP y minuto |
| `HTTP_TIMEOUT_SECONDS` | no | `5` | Timeout de las llamadas a Keycloak |

## Endpoints

| Método | Ruta | Acceso | Respuesta |
|---|---|---|---|
| POST | `/api/v1/auth/register` | público | 201 `{id,email,fullName,role:"CUSTOMER",createdAt}` |
| POST | `/api/v1/auth/login` | público | 200 `{accessToken,tokenType,expiresIn:3600,refreshToken,refreshExpiresIn}` |
| POST | `/api/v1/auth/refresh` | público | 200 token nuevo (el refresh token rota en cada uso; la sesión expira tras 2 h sin actividad o 24 h desde el login) |
| POST | `/api/v1/auth/logout` | público | 204, cierra la sesión SSO |
| GET | `/api/v1/auth/public-key` | público | llaves RS256 en PEM + `jwksUri` |
| GET | `/api/v1/users/me` | token | `{id,email,fullName,role,roles}` |
| GET | `/health` | público | `UP` / `DEGRADED` (Keycloak caído, tokens siguen válidos) / 503 |
| GET | `/internal/verify` | solo Caddy | 200 + cabeceras de identidad, o 401/403/404 |

## Códigos de error

`VALIDATION_ERROR`, `UNICODE_REJECTED`, `UNSUPPORTED_MEDIA_TYPE`, `PAYLOAD_TOO_LARGE`, `INVALID_CREDENTIALS`, `EMAIL_ALREADY_REGISTERED`, `IDENTITY_COLLISION`, `UNAUTHORIZED`, `FORBIDDEN`, `ROUTE_NOT_FOUND`, `RATE_LIMITED`, `IDP_UNAVAILABLE`, `SERVICE_NOT_READY`, `UPSTREAM_UNAVAILABLE`, `UPSTREAM_TIMEOUT`, `INTERNAL_ERROR`.

## Datos semilla

Keycloak importa dos usuarios al crear el realm por primera vez: ADMIN (`SEED_ADMIN_EMAIL`) y CAFETERIA (`SEED_CAFETERIA_EMAIL`). Las contraseñas vienen del `.env`.

## Logs

Una línea JSON por petición en stdout, con `method`, `path`, `status`, `durationMs`, `clientIp` y `correlationId`. Nunca se registran cuerpos ni tokens.

```bash
docker compose logs auth | grep <correlationId>
```
