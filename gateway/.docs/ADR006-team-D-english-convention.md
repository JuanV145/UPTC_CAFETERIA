# ADR006 - Convención en inglés para rutas, roles, cabeceras y códigos

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Propuesto al consejo

## Contexto

El enunciado define rutas, roles, cabeceras y códigos en español: `/api/v1/auth/registro`, `CLIENTE`, `X-Usuario-Id`, `TRANSICION_INVALIDA`. Los equipos A, B y C publicaron sus contratos de H1 con una convención en inglés compartida: `/products`, `/orders`, `/wallets`, `CUSTOMER`, `X-User-ID`, `X-User-Role`, `INVALID_TRANSITION`, además de un formato de error común `application/problem+json`.

## Decisión

El equipo D adopta la convención en inglés para mantener un único idioma de integración:

| Enunciado | Plataforma |
|---|---|
| `POST /api/v1/auth/registro` | `POST /api/v1/auth/register` |
| `POST /api/v1/auth/login` | `POST /api/v1/auth/login` |
| `GET /api/v1/usuarios/me` | `GET /api/v1/users/me` |
| `GET /api/v1/auth/llave-publica` | `GET /api/v1/auth/public-key` |
| Rol `CLIENTE` | Rol `CUSTOMER` |
| `X-Usuario-Id` / `X-Usuario-Rol` | `X-User-ID` / `X-User-Role` |
| `X-Correlation-ID` | `X-Correlation-ID` (sin cambios) |

## Consecuencias

- La colección de Newman "almuerzo de Ana" valida los códigos en inglés: `PRODUCT_NOT_AVAILABLE`, `INSUFFICIENT_BALANCE`, `INVALID_TRANSITION`, `ORDER_PAID`, `ORDER_READY`.
- La desviación respecto al enunciado debe quedar en el acta del consejo y comunicarse al docente.

## Relación con los atributos de calidad

Interoperabilidad: un solo vocabulario entre los cinco servicios evita traducciones en el gateway, que serían una fuente de errores.
