# Plataforma - API Gateway y Autenticación (Equipo D)

Punto de entrada único del sistema de pedidos de la cafetería. **Caddy** enruta y protege, **Keycloak** emite los tokens (OIDC, RS256) y el **auth service en Go** ([`../auth`](../auth/README.md)) valida tokens, aplica la política de rutas y endurece las identidades frente a ataques Unicode.

| Recurso | URL |
|---|---|
| API Gateway | `https://cafe-api.yung-accountant.com` |
| Aplicación web (grupo D) | `https://cafe.yung-accountant.com` |
| Login / OIDC (Keycloak) | `https://cafe-login.yung-accountant.com/realms/cafeteria` |
| OIDC discovery | `https://cafe-login.yung-accountant.com/realms/cafeteria/.well-known/openid-configuration` |
| Contrato OpenAPI | [`.docs/openapi.yaml`](.docs/openapi.yaml) |
| Documento completo (UPTC) | [`.docs/Team-D-Plataforma.docx`](.docs/Team-D-Plataforma.docx) |
| ADR | [`.docs/`](.docs/) ADR001 a ADR006 |

```
Navegador ──► BFF del grupo X (su VPS/dominio) ──Bearer──► Cloudflare ──► Caddy (VPS equipo D)
                         │                                                 │  forward_auth → auth:8090/internal/verify
                         └──── OIDC (code + PKCE) ──► Keycloak             │  X-User-ID, X-User-Role, X-Correlation-ID, X-Gateway-Secret
                                                                           ▼
                                               Menú (A) · Pedidos (B) · Pagos/Notificaciones (C) en sus VPS
```

## Interfaz de acceso (pruebas manuales)

| Página | URL | Qué permite |
|---|---|---|
| Aplicación web «Cafetería UPTC» | `https://cafe.yung-accountant.com` | Landing, menú y la pantalla `/ingresar` con **Ingresar** y **Crear cuenta** ([`../frontend`](../frontend/README.md), servida por su BFF detrás de Caddy). `https://cafe-login.yung-accountant.com/` lleva directo a la pantalla de login (y vuelve a la aplicación al ingresar) |
| Login / registro | tema `cafeteria` de Keycloak ([`auth/keycloak/themes/cafeteria`](../auth/keycloak/themes/cafeteria/login)) | Inicio de sesión y registro con el mismo lenguaje visual de la aplicación (Anton + Manrope, espresso, crema y oro) |
| Cuenta del usuario | `https://cafe-login.yung-accountant.com/realms/cafeteria/account/` | Datos personales, sesiones y dispositivos del usuario que entró |
| Consola de administración | `https://cafe-login.yung-accountant.com/admin/master/console/#/cafeteria` | Usuarios, clientes, roles, sesiones y eventos (solo IP de `ADMIN_ALLOWED_IPS`) |

- Recorrido: la aplicación (`/ingresar`) lleva a Keycloak, el usuario escribe correo y contraseña en la página del tema y vuelve a la aplicación con su sesión abierta. La contraseña nunca pasa por la aplicación.
- *Crear cuenta* abre directamente el formulario de registro (OIDC `prompt=create`).
- Al terminar, el usuario queda dentro de su cuenta gracias a la sesión SSO; el BFF de la aplicación guarda los tokens en el servidor y entrega solo una cookie `__Host-session`.
- La aplicación web corre como el servicio `frontend` de este Compose (cliente `group-d-bff`; variables `APP_HOST`, `GROUP_D_ORIGIN` y `KC_GROUP_D_BFF_SECRET` del `.env`). Para publicar cambios: `docker compose up -d --build frontend`.
- El tema es FreeMarker + CSS: `template.ftl` (layout), `resources/css/cafe-theme.v3.css` (estilos; se renombra al cambiar el diseño para saltarse la caché de Cloudflare) y `messages/` (textos en español e inglés).
- Caddy limita la caché de Cloudflare para el tema a 5 minutos, así que un cambio visual aparece tras reiniciar Keycloak (`docker compose restart keycloak`) y esperar como mucho 5 minutos.

## Auditoría y logs

**Eventos de Keycloak por la API (solo ADMIN):**

```bash
curl "https://cafe-api.yung-accountant.com/api/v1/admin/events?type=LOGIN_ERROR&from=2026-11-19&max=20" -H "Authorization: Bearer $ADMIN_TOKEN"
curl "https://cafe-api.yung-accountant.com/api/v1/admin/admin-events?operation=CREATE&resource=USER" -H "Authorization: Bearer $ADMIN_TOKEN"
```

- Filtros de `/events`: `type` (repetible), `client`, `user`, `ip`, `from`, `to`, `first`, `max` (máximo 500).
- La IP registrada es la del usuario real: el servicio Go la reenvía a Keycloak con `X-Forwarded-For`.

**Consola de logs (Elasticsearch + Kibana, [ADR007](.docs/ADR007-team-D-centralized-logging.md)):** `https://cafe-login.yung-accountant.com/logs`, solo desde `ADMIN_ALLOWED_IPS`. Se entra con el usuario `elastic` y la contraseña `ELASTIC_PASSWORD` del `.env`.

- **Pipeline:** contenedores (JSON) → Filebeat → pipeline de ingesta `cafeteria-logs` → data stream `logs-cafeteria-platform` (7 días) → Kibana.
- **Búsquedas guardadas** (Discover → Open): Peticiones por el gateway, Errores y rechazos, Eventos de Keycloak, Servicio de autenticación y Seguridad.
- **Recorrido de una petición:** en Discover, filtrar `correlation_id : "<uuid>"` muestra la línea de Caddy, la del servicio auth y la de Keycloak de esa misma petición.
- **Desactivar la plataforma de logs:** quitar `COMPOSE_PROFILES=observability` del `.env` (o `docker compose stop elasticsearch kibana filebeat`).

## Ejecutar en local

Requisitos: Docker Desktop. No hace falta instalar Go ni Java.

```bash
cd gateway
docker compose --env-file .env.dev -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

- `https://api.cafeteria.localhost` es el gateway. Los servicios de A, B y C se sustituyen por un *mock* que devuelve las cabeceras recibidas.
- `https://login.cafeteria.localhost` es Keycloak. La consola de administración está en `/admin`, con el usuario `platform-admin` y la contraseña de `.env.dev`.
- El certificado lo emite la CA interna de Caddy, así que hay que usar `curl -k` o confiar en la CA.
- Keycloak tarda de 60 a 90 s la primera vez; el gateway arranca cuando Keycloak y auth están sanos.

```bash
curl -k https://api.cafeteria.localhost/health/auth
curl -k -X POST https://api.cafeteria.localhost/api/v1/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"email":"admin@cafeteria.test","password":"Admin-Dev-2026"}'
```

Prueba de aceptación (cuando los servicios de A, B y C estén desplegados):

```bash
cd e2e
npx newman run almuerzo-de-ana.postman_collection.json -e environment.json \
  --env-var adminPassword=... --env-var cafeteriaPassword=...
```

## Despliegue en la VPS (MTTO-INVERTRAC, Oracle A1 ARM64)

1. **DNS (Cloudflare):** registros A `cafe-api` y `cafe-login` → `150.136.104.39`, **proxied**. SSL/TLS en modo **Full (strict)**.
2. **Certificado de origen:** copiar `cert.pem` y `key.pem` a `/opt/cafeteria/certs/` con permisos `600`. Nunca se versionan.
3. **Firewall:** abrir 80 y 443 en la *security list* de la VCN y en iptables de la VM. Caddy además descarta lo que no venga de Cloudflare.
4. **Configuración:** `cp .env.example .env`, generar secretos (`openssl rand -base64 36`) y poner los dominios de los grupos.
5. **Arranque:**

   ```bash
   docker compose --env-file .env up -d --build
   docker compose ps
   ```

6. **Backups:** `./backups/platform-YYYYMMDD-HHMMSS.sql.gz`, uno diario, retención de 7 días.

## Variables de entorno principales

Ver [`.env.example`](.env.example), que documenta cada variable. Las más importantes:

| Variable | Uso |
|---|---|
| `API_HOST`, `LOGIN_HOST`, `APP_HOST` | Hostnames públicos (gateway, Keycloak y aplicación web del grupo D) |
| `TLS_MODE` | `origin` (Cloudflare Origin Certificate) o `internal` (dev) |
| `TRUSTED_PROXIES` | Rangos de Cloudflare: de los que se acepta `CF-Connecting-IP` y los únicos que pueden conectarse |
| `MENU_UPSTREAM`, `ORDERS_UPSTREAM`, `PAYMENTS_UPSTREAM`, `NOTIFICATIONS_UPSTREAM` | Dominios de las VPS de los demás grupos |
| `GROUP_A_ORIGIN` … `GROUP_D_ORIGIN` | Orígenes de los BFF (redirect URIs de Keycloak) |
| `GATEWAY_SHARED_SECRET` | Se envía como `X-Gateway-Secret` a los servicios |
| `RATE_LIMIT_*`, `LOGIN_RATE_PER_MINUTE`, `REGISTER_RATE_PER_MINUTE` | Límites de peticiones |

---

## Guía de integración para los equipos A, B y C

### 1. Lo que su servicio recibe del gateway

Toda petición que llega a su VPS ya fue autenticada y autorizada por el gateway, y trae:

| Cabecera | Valor |
|---|---|
| `X-User-ID` | `sub` del token (UUID como string). Es el dueño de los recursos. |
| `X-User-Role` | `CUSTOMER`, `CAFETERIA`, `ADMIN` o `SERVICE` |
| `X-Correlation-ID` | UUID. Inclúyanlo en sus logs y propáguenlo en sus llamadas. |
| `X-Gateway-Secret` | Secreto compartido. **Rechacen con 401 las peticiones que no lo traigan o que traigan otro valor.** |
| `X-Real-IP` | IP real del cliente |

El gateway **no** reenvía `Authorization`, así que no necesitan librerías JWT (DEC08).

Además, cada equipo debe:

- **Restringir el firewall de su VPS** para aceptar el puerto de su servicio solo desde la IP del gateway (`150.136.104.39`), o desde Cloudflare si su dominio pasa por proxy.
- **Exponer `GET /health`** en la raíz del servicio. El gateway lo publica en `/health/menu`, `/health/orders`, `/health/payments` y `/health/notifications`.
- **Enviar al equipo D:** la URL base de su servicio y el origen de su interfaz o BFF. Van en `.env` como `*_UPSTREAM` y `GROUP_X_ORIGIN`.

### 2. Cómo autentica su interfaz web: patrón BFF (obligatorio)

El navegador **nunca** guarda el JWT. El backend de su interfaz (BFF) hace el flujo OIDC y guarda los tokens en el servidor.

| Dato | Valor |
|---|---|
| Discovery | `https://cafe-login.yung-accountant.com/realms/cafeteria/.well-known/openid-configuration` |
| Client ID | `group-a-bff` / `group-b-bff` / `group-c-bff` / `group-d-bff` |
| Client secret | El equipo D lo entrega por un canal privado |
| Redirect URI | `https://<su-dominio>/auth/callback` |
| Flujo | Authorization Code + PKCE (S256) |
| Scopes | `openid profile email` |

Rutas que su BFF debe implementar:

| Ruta del BFF | Qué hace |
|---|---|
| `GET /auth/login` | Genera `state`, `nonce` y `code_verifier`, los guarda en la sesión y redirige a Keycloak. |
| `GET /auth/callback` | Valida `state`, canjea el `code` (con `client_secret` y `code_verifier`), guarda los tokens en el servidor y entrega la cookie `__Host-session` (`HttpOnly; Secure; SameSite=Lax; Path=/`). |
| `POST /auth/logout` | Borra la sesión local y redirige a `end_session_endpoint` con `id_token_hint` y `post_logout_redirect_uri`. |
| `/* (API)` | Toma el `access_token` de la sesión, lo renueva con el `refresh_token` si le quedan menos de 60 s y llama a `https://cafe-api.yung-accountant.com/api/v1/...` con `Authorization: Bearer`. |

**Duración de los tokens y la sesión** (realm `cafeteria`):

| Elemento | Duración | Qué pasa al vencer |
|---|---|---|
| Access token | 1 hora (`expiresIn: 3600`) | El BFF lo renueva con el refresh token, sin pedir login. |
| Refresh token / sesión SSO por inactividad | 2 horas sin uso | La sesión expira; el usuario vuelve a iniciar sesión. |
| Sesión SSO, máximo absoluto | 24 horas desde el login | Aunque haya actividad, se pide login de nuevo. |

El refresh token **rota en cada uso**: cada renovación devuelve uno nuevo y el anterior deja de servir (reutilizarlo genera `REFRESH_TOKEN_ERROR`). Guarden siempre el último que reciban. `refreshExpiresIn` indica cuántos segundos le quedan al refresh token actual (como máximo 7200).

**SSO entre dominios:** cuando un usuario autenticado en el dominio A entra al dominio B, el BFF de B lo redirige a Keycloak. Keycloak reconoce su cookie SSO y devuelve un código sin pedir la contraseña.

Ejemplo de referencia (FastAPI + Authlib):

```python
from authlib.integrations.starlette_client import OAuth
from fastapi import FastAPI, Request
from fastapi.responses import RedirectResponse
from starlette.middleware.sessions import SessionMiddleware
import httpx, os

app = FastAPI()
# Sesión en el servidor (o firmada) con cookie __Host-: solo HTTPS, sin Domain, Path=/
app.add_middleware(SessionMiddleware, secret_key=os.environ["SESSION_SECRET"],
                   session_cookie="__Host-session", https_only=True, same_site="lax")
oauth = OAuth()
oauth.register("keycloak",
    server_metadata_url="https://cafe-login.yung-accountant.com/realms/cafeteria/.well-known/openid-configuration",
    client_id=os.environ["KC_CLIENT_ID"], client_secret=os.environ["KC_CLIENT_SECRET"],
    client_kwargs={"scope": "openid profile email", "code_challenge_method": "S256"})

@app.get("/auth/login")
async def login(request: Request):
    return await oauth.keycloak.authorize_redirect(request, os.environ["PUBLIC_ORIGIN"] + "/auth/callback")

@app.get("/auth/callback")
async def callback(request: Request):
    token = await oauth.keycloak.authorize_access_token(request)   # valida state, nonce y PKCE
    request.session["token"] = {k: token[k] for k in ("access_token", "refresh_token", "id_token", "expires_at")}
    return RedirectResponse("/")

@app.get("/api/menu")
async def menu(request: Request):
    access = request.session["token"]["access_token"]               # renovar si expira (ver Authlib update_token)
    async with httpx.AsyncClient() as c:
        r = await c.get("https://cafe-api.yung-accountant.com/api/v1/products",
                        headers={"Authorization": f"Bearer {access}"})
    return r.json()
```

### 3. Llamadas internas entre servicios (Pedidos → Pagos y Notificaciones)

`POST /api/v1/payments` y `POST /api/v1/notifications` están **bloqueadas** para los usuarios y solo aceptan tokens con rol `SERVICE`.

```bash
# 1. Pedidos obtiene un token de servicio (cachearlo hasta que expire)
curl -X POST https://cafe-login.yung-accountant.com/realms/cafeteria/protocol/openid-connect/token \
     -d grant_type=client_credentials -d client_id=svc-orders -d client_secret=$KC_SVC_ORDERS_SECRET
# 2. Llama a través del gateway
curl -X POST https://cafe-api.yung-accountant.com/api/v1/payments \
     -H "Authorization: Bearer $SERVICE_TOKEN" -H "X-Correlation-ID: $CID" \
     -H 'Content-Type: application/json' -d '{"orderId":"...","userId":"...","amount":16000}'
```

Pagos y Notificaciones reciben `X-User-Role: SERVICE`.

### 4. Probar con Postman (sin interfaz)

```bash
TOKEN=$(curl -s -X POST https://cafe-api.yung-accountant.com/api/v1/auth/login \
  -H 'Content-Type: application/json' -d '{"email":"ana@uptc.edu.co","password":"..."}' | jq -r .accessToken)
curl https://cafe-api.yung-accountant.com/api/v1/users/me -H "Authorization: Bearer $TOKEN"
```

### 5. Errores del gateway

Todos usan el formato común (`application/problem+json`):

| Código HTTP | `code` | Cuándo |
|---|---|---|
| 401 | `UNAUTHORIZED` | Sin token, token expirado, alterado, de otro emisor o de un cliente no autorizado |
| 403 | `FORBIDDEN` | El rol no puede usar esa ruta, o es una ruta interna |
| 404 | `ROUTE_NOT_FOUND` | Ruta o método no publicado (denegación por defecto) |
| 400 | `UNICODE_REJECTED` | Ruta con `%xx` o no ASCII; datos con Unicode peligroso |
| 429 | `RATE_LIMITED` | Exceso de peticiones; respetar `Retry-After` |
| 503 | `UPSTREAM_UNAVAILABLE` / `UPSTREAM_TIMEOUT` | Su servicio no responde (timeout de conexión 3 s, de respuesta 15 s). Se usa 503 y no 502/504 porque Cloudflare reemplaza el cuerpo de los 502/504 con su propia página. |
| 503 | `IDP_UNAVAILABLE` | Keycloak caído: no se puede iniciar sesión, pero los tokens ya emitidos siguen funcionando |

### 6. Nuevas rutas

La política deniega por defecto. Para publicar un endpoint nuevo, soliciten el cambio de contrato al consejo. El equipo D lo añade a `auth/internal/policy/policy.go` y a `.docs/openapi.yaml`.
