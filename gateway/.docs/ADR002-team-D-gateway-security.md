# ADR002 - Seguridad del gateway: validación centralizada, política de rutas y rate limit

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Propuesto al consejo

## Contexto

Según DEC08, el gateway valida el token y entrega la identidad a los servicios mediante cabeceras. Las rutas internas (`POST /payments` y `POST /notifications`) no deben ser accesibles desde el exterior. Como los servicios de negocio viven en otras VPS, la confianza en las cabeceras de identidad depende de que solo el gateway pueda llegar a ellos.

## Decisión

1. **`forward_auth` de Caddy hacia `auth:8090/internal/verify`**. El servicio Go:
   - valida el JWT RS256: firma con JWKS en caché, `iss`, `aud=cafeteria-api`, `exp`/`iat` con 30 s de tolerancia, `typ=Bearer` y el `azp` dentro de la lista blanca de clientes;
   - aplica la **tabla de política** (método + ruta → roles), con denegación por defecto;
   - responde 200 con `X-User-ID` (el `sub`), `X-User-Role` (el rol de mayor prioridad: ADMIN > CAFETERIA > SERVICE > CUSTOMER) y `X-User-Client`, o bien 401/403/404 en el formato de error común.
2. Caddy **elimina** las cabeceras `X-User-*` y `X-Gateway-Secret` que envíe el cliente, **no reenvía** `Authorization` a los servicios y añade `X-Gateway-Secret` (secreto compartido), `X-Real-IP` y `X-Correlation-ID`.
3. Las rutas internas solo aceptan tokens con rol `SERVICE` (cuentas de servicio con client credentials, ver ADR004).
4. **Rate limit en tres capas:**
   - Caddy, por IP real (`CF-Connecting-IP`, aceptada solo de los rangos de Cloudflare): 120 peticiones/min en la API y 20 peticiones/min en `/api/v1/auth/*` y en los POST de credenciales de Keycloak.
   - Servicio Go, con token bucket por IP y **por cuenta** (e-mail canónico): login 5/min por cuenta y 20/min por IP; registro 3/min por IP.
   - Keycloak: bloqueo temporal tras 5 fallos (de 60 s hasta 15 min).
5. Rutas con `%xx`, caracteres no ASCII o segmentos `.`/`..` se rechazan antes de consultar la política.
6. La VPS solo acepta conexiones desde los rangos de Cloudflare (`abort` en Caddy). La consola de administración de Keycloak solo es accesible desde las IP de `ADMIN_ALLOWED_IPS`.
7. Cabeceras de seguridad: HSTS, `nosniff`, `X-Frame-Options: DENY`, CSP `default-src 'none'`. Se eliminan `Server` y `Via`.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Plugin JWT dentro de Caddy | No resuelve la política por rol ni el formato de error común, y la lógica quedaría en configuración sin tests. |
| Solo rate limit por IP | Un atacante distribuido puede probar contraseñas contra una misma cuenta; por eso se limita también por cuenta canónica. |
| Reenviar el JWT a los servicios | Amplía la superficie de exposición del token, y los servicios no lo necesitan (DEC08). |

## Consecuencias

- Los servicios de negocio confían en `X-User-ID`/`X-User-Role` **solo si** llega `X-Gateway-Secret` válido y su VPS acepta tráfico únicamente del gateway.
- Cada nueva ruta pública debe agregarse a la tabla (`auth/internal/policy/policy.go`) y al contrato. Es intencional: denegar por defecto.
- El bloqueo por cuenta puede usarse para bloquear temporalmente a un usuario (DoS dirigido); es temporal (máximo 15 min) y queda auditado.

## Relación con los atributos de calidad

Seguridad (defensa en profundidad, mínimo privilegio), disponibilidad (el rate limit protege a Keycloak y a los servicios de ráfagas) e interoperabilidad (los mismos errores y cabeceras para todos).
