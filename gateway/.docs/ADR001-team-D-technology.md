# ADR001 - Tecnología de la plataforma (API Gateway y Autenticación)

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Propuesto al consejo

## Contexto

El equipo D emite los tokens, enruta y protege todas las peticiones, mantiene el entorno de integración y automatiza la prueba de extremo a extremo (DEC02). Cada equipo despliega en su propia VPS con su propio dominio, así que el gateway enruta hacia orígenes remotos. Además, cada grupo tiene su propia interfaz web, y la sesión del usuario tiene que mantenerse al pasar de un dominio a otro.

Atributos de calidad priorizados por el equipo: **seguridad > disponibilidad > interoperabilidad > modificabilidad > rendimiento**.

## Decisión

| Componente | Tecnología | Motivo |
|---|---|---|
| Proveedor de identidad | **Keycloak 26.4** (un realm `cafeteria`) | OpenID Connect/OAuth 2.0 estándar, SSO entre dominios, RS256 y rotación de llaves, bloqueo por fuerza bruta, hashing de contraseñas (Argon2id/PBKDF2), consola de administración y temas personalizables para el login. |
| Servicio de autenticación | **Go 1.26** (stdlib `net/http`, `golang-jwt/jwt/v5`, `pgx/v5`, `x/text`, `x/net/idna`) | Binario estático de unos 15 MB en una imagen distroless sin usuario root. Consume poca memoria en una VPS ARM de 1 OCPU. La librería estándar ofrece Unicode (NFC/NFKC, PRECIS, IDNA) y concurrencia segura. |
| API Gateway | **Caddy 2.10** + `mholt/caddy-ratelimit` | Configuración declarativa y legible (`Caddyfile`), `forward_auth` nativo, HTTP/2 y HTTP/3, certificados de origen de Cloudflare, `trusted_proxies` para la IP real y un plugin de rate limit. |
| Base de datos | **PostgreSQL 16** (un contenedor con dos bases: `keycloak` y `auth`) | Es la base mejor soportada por Keycloak, funciona en ARM64 y tiene codificación UTF8 estricta y colación `C` determinista. Ver ADR005. |
| Borde | **Cloudflare** (proxy, SSL Full strict, Origin Certificate) | Oculta la IP de la VPS y ofrece protección DDoS de capa 3/4 y TLS público. |
| Empaquetado | Docker + Docker Compose | Obligatorio (DEC07). Solo Caddy publica puertos. |

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Autenticación propia (bcrypt + JWT firmado por nosotros) | Habría que reimplementar rotación de llaves, sesiones, SSO entre dominios, bloqueo y pantallas de login. Más superficie de error en seguridad. |
| Kong / KrakenD / Traefik | Kong necesita su propia base de datos o un modo declarativo más pesado. KrakenD valida JWT, pero no tiene `forward_auth` con lógica de rol por ruta tan simple. Traefik no tiene rate limit por cuenta. Con Caddy y un servicio Go la política queda en código probado con tests. |
| Spring Cloud Gateway | Una JVM más (Keycloak ya es una) en una VPS de 6 GB. Arranque lento. |
| Validar el JWT en cada servicio de negocio | Contradice DEC08 y multiplica el trabajo en cuatro tecnologías. |

## Consecuencias

- Keycloak es la fuente de verdad de usuarios, credenciales, roles y sesiones. El servicio Go es una fachada delgada que cumple el contrato del curso (`register`, `login`, `users/me`, `public-key`) y verifica tokens para el gateway.
- El gateway verifica tokens **localmente** con el JWKS en caché, sin llamar a Keycloak en cada petición.
- Se añade una JVM (Keycloak, unos 700 MB a 1 GB de RAM) y un arranque de 30 a 90 s. Se mitiga con límites de memoria, healthchecks y `restart: unless-stopped`.
- El tema del login se personaliza con FreeMarker (`.ftl`), CSS y mensajes. Java solo se necesita para SPIs, que no usamos.

## Relación con los atributos de calidad

- **Seguridad:** estándares OIDC, RS256, bloqueo por fuerza bruta, contenedores sin root, red interna sin salida a Internet.
- **Disponibilidad:** verificación local con JWKS en caché, de modo que los tokens emitidos siguen siendo válidos si Keycloak cae. También healthchecks, reinicio automático y backups diarios.
- **Interoperabilidad:** OIDC discovery, OpenAPI 3.0.3 y el formato de error común.
- **Modificabilidad:** la política de rutas es una tabla de datos (`auth/internal/policy`) y la configuración viene solo de variables de entorno.
- **Rendimiento:** la verificación local tarda menos de 1 ms por token. Caddy y Go consumen poca CPU.
