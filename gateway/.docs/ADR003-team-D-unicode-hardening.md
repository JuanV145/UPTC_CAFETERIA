# ADR003 - Endurecimiento Unicode de identidades

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Propuesto al consejo

## Contexto

El correo electrónico es el identificador de la cuenta. Si dos capas (Go, Keycloak, PostgreSQL) interpretan o normalizan Unicode de forma distinta, o si se aceptan caracteres visualmente idénticos, se pueden suplantar cuentas o enviar tokens a la persona equivocada. Hay que cubrir cuatro clases de ataque:

| Ataque | Ejemplo |
|---|---|
| Colisión por normalización (NFKC) | `ªdmin@ejemplo.com` → NFKC → `admin@ejemplo.com` |
| Homógrafo / IDN homograph | `аdmin` con `а` cirílica (U+0430); `аpple.com` |
| Unicode smuggling / bypass | UTF-8 sobrelargo `C0 AF` (`/`), U+200B (espacio de ancho cero), U+202E (RLO), caracteres TAG U+E0041 |
| Canonicalization mismatch | NFD (`e` + U+0301) frente a NFC (`é`); Go convierte UTF-8 inválido en U+FFFD en silencio; diferencias en minúsculas entre capas |

## Decisión

El paquete `auth/internal/unicodeguard` es la **única** capa que canonicaliza. Lo que produce se pasa byte a byte a Keycloak y PostgreSQL.

1. **Bytes antes que JSON:** el cuerpo crudo debe ser UTF-8 válido (`utf8.Valid` rechaza las codificaciones sobrelargas, los surrogates y los valores > U+10FFFF). Se rechaza el BOM, `Content-Type` debe ser `application/json` con charset UTF-8 y se rechazan los campos desconocidos.
2. **Caracteres prohibidos** en todos los campos: controles C0/C1, la categoría Cf (ancho cero, bidi, BOM, TAGs, guion suave), uso privado, surrogates, separadores de línea y párrafo, selectores de variación, CGJ, rellenos Hangul, no-caracteres, puntos de código sin asignar y U+FFFD.
3. **Rechazar en lugar de normalizar:** un identificador debe ser estable en NFC **y** en NFKC. `ªdmin` se rechaza (`UNICODE_REJECTED`) y nunca se convierte en `admin`.
4. **Correo:**
   - parte local solo ASCII `[A-Za-z0-9._%+-]`;
   - dominio validado con IDNA 2008 (perfil de registro y regla Bidi) y almacenado en Punycode;
   - cada etiqueta no ASCII debe ser de **un solo script** (perfil "highly restrictive" de UTS #39) y su *skeleton* no puede ser ASCII, porque eso significaría que imita un dominio ASCII;
   - todo en minúsculas.
5. **Skeleton de confusables (UTS #39)** guardado con `UNIQUE` en `identity_guard`. `modern@` y `rnodern@`, o `john@` y `j0hn@`, no pueden coexistir (`409 IDENTITY_COLLISION`).
6. **Nombre:** se compone a NFC (equivalencia canónica, sin colisiones), se rechaza lo que no es estable en NFKC y se exige un solo script.
7. **Contraseña:** debe estar ya en la forma PRECIS OpaqueString (RFC 8265), de modo que la contraseña escrita en la página de Keycloak y la enviada a la API sean los mismos bytes.
8. **Base de datos:** `ENCODING UTF8` y colación `C` (comparación byte a byte). `CHECK (email = lower(email))` más una expresión regular ASCII como última barrera. La conexión usa `client_encoding=UTF8`.
9. **Keycloak (registro desde su propia página):** el User Profile declara validadores equivalentes: patrón ASCII para el correo, `up-username-not-idn-homograph`, `person-name-prohibited-characters` y un patrón de letras para el nombre.
10. **Gateway:** las rutas con `%xx`, caracteres no ASCII o segmentos de punto se rechazan, para que el gateway y el servicio nunca decodifiquen la misma ruta de forma distinta.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Normalizar con NFKC y aceptar | Precisamente provoca la colisión `ªdmin` → `admin`. |
| Permitir Unicode en la parte local (RFC 6531) | Habilita homógrafos. Los correos institucionales son ASCII. |
| Delegar todo en Keycloak | Keycloak no calcula skeletons ni rechaza NFKC; solo pasa a minúsculas. |

## Consecuencias

- Algunos correos legítimos pero exóticos (parte local Unicode) no se aceptan; es una decisión consciente.
- Los usuarios registrados desde la página de Keycloak quedan protegidos por los validadores del User Profile, pero no por la unicidad de skeleton ASCII (por ejemplo `rn`/`m`). Esa verificación solo aplica al registro por la API. Queda documentado como limitación.
- Cobertura con pruebas de tabla en `unicodeguard_test.go` y `handlers_test.go`, con cadenas de ataque reales.

## Relación con los atributos de calidad

Seguridad (integridad de la identidad) e interoperabilidad: una sola forma canónica compartida por todas las capas y todos los equipos.
