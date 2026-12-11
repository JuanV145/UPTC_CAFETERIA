# ADR004 - SSO entre dominios con BFF y autenticación entre servicios en VPS distintas

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Propuesto al consejo (requiere aprobación de A, B y C)

## Contexto

Cada grupo tiene una VPS y un dominio distintos, cada uno con su interfaz. Las cookies de un dominio no viajan a otro, y los navegadores bloquean las cookies de terceros. Aun así, el usuario debe iniciar sesión una sola vez y navegar entre las interfaces de los grupos. Además, Pedidos llama a Pagos y a Notificaciones, que están en otra VPS, a través de Internet, y los contratos actuales no definen autenticación entre servicios.

## Decisión

### SSO con el patrón Backend-for-Frontend (IETF "OAuth 2.0 for Browser-Based Apps")

- **La única sesión compartida es la cookie SSO de Keycloak**, en `cafe-login.yung-accountant.com`.
- Cada grupo tiene un **cliente confidencial** `group-x-bff` (Authorization Code + PKCE S256 + secreto). Sus `redirectUris`, `webOrigins` y URIs de cierre de sesión salen de `GROUP_X_ORIGIN` en el `.env`, de modo que Keycloak nunca entrega un código a un dominio no registrado (segmentación).
- Flujo:
  1. El BFF del grupo A redirige a Keycloak.
  2. El usuario inicia sesión y Keycloak crea su cookie SSO.
  3. Keycloak devuelve un `code` a `https://<dominio-A>/auth/callback`.
  4. El BFF canjea el código **del lado del servidor** y guarda los tokens en su servidor.
  5. El BFF entrega al navegador solo una cookie `__Host-session` (`HttpOnly; Secure; SameSite=Lax; Path=/`) de **su propio dominio**.
- Al pasar al dominio B, su BFF redirige a Keycloak, que ve la cookie SSO y devuelve un `code` sin pedir la contraseña. B obtiene **su propio** token (`azp=group-b-bff`).
- El navegador **nunca ve el JWT**. El BFF llama a `https://cafe-api…/api/v1/...` con `Authorization: Bearer`, servidor a servidor, y renueva el token con el refresh token, que rota en cada uso (`refreshTokenMaxReuse=0`).
- Duraciones: access token de **1 hora** (`accessTokenLifespan=3600`); la sesión SSO, y con ella el refresh token, expira tras **2 horas sin actividad** (`ssoSessionIdleTimeout=7200`) o a las **24 horas** desde el login (`ssoSessionMaxLifespan=86400`), lo que ocurra primero. Un usuario activo trabaja todo el día sin volver a escribir la contraseña; una sesión abandonada no queda viva más de 2 horas.
- Cierre de sesión global: el BFF llama al `end_session_endpoint` de Keycloak.
- `POST /api/v1/auth/login` (password grant) se mantiene solo para el contrato del curso, Postman y Newman.

### Llamadas internas entre servicios

- Pedidos usa el cliente `svc-orders` (client credentials) para obtener un token con el rol `SERVICE` y llama a `POST /api/v1/payments` y `POST /api/v1/notifications` **a través del gateway**.
- Cada equipo restringe el firewall de su VPS a la IP del gateway (o a los rangos de Cloudflare si usa proxy) y rechaza las peticiones sin `X-Gateway-Secret`.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Token en `localStorage` de cada SPA | Cualquier XSS puede robarlo. |
| SPA con token en memoria y `check-sso` en iframe | Funciona, pero el token sigue en el navegador, y el iframe con cookies de terceros falla en Safari y Firefox. |
| Cookie compartida `Domain=.dominio` | Solo funciona si todos comparten dominio registrable, y aquí cada grupo tiene el suyo. |
| Llamadas directas sin autenticación entre VPS | Las rutas internas quedarían expuestas en Internet. |

## Consecuencias

- Cada grupo implementa un BFF pequeño: tres rutas (`/auth/login`, `/auth/callback`, `/auth/logout`) más un almacén de sesión. La guía de integración del documento del equipo D trae un ejemplo de referencia en FastAPI.
- **Implementación de referencia:** el grupo D ya la tiene desplegada. Su aplicación web (`frontend/`, en `https://cafe.yung-accountant.com`) trae un BFF en Node sin dependencias (`frontend/bff/server.mjs`) con exactamente estas rutas (`/auth/login`, `/auth/callback`, `/auth/session`, `/auth/logout`) y el proxy `/api/v1/*` con renovación anticipada del token. Los otros grupos pueden copiar su estructura o usar el ejemplo de FastAPI.
- El equipo B debe cambiar sus llamadas a Pagos y Notificaciones para que pasen por el gateway con un token de servicio. **Es un cambio de contrato y requiere aprobación del consejo.**
- El gateway no necesita CORS: los navegadores no llaman a la API directamente.

## Relación con los atributos de calidad

Seguridad (el token nunca llega al navegador, segmentación por dominio), interoperabilidad (OIDC estándar, cualquier stack tiene librerías) y disponibilidad (si cae el BFF de un grupo, no afecta a los demás).
