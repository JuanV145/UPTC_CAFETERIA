# ADR005 - Base de datos de la plataforma y modelo de datos

**Equipo:** D · **Arquitecto:** Camilo Antonio Merchán · **Fecha:** 2026-11-19 · **Estado:** Propuesto al consejo

## Contexto

Keycloak necesita una base relacional. La pregunta era si además hacía falta un modelo propio y qué motor usar: Postgres, algo más ligero o una base no relacional.

## Decisión

- **PostgreSQL 16 (alpine)**, en un solo contenedor con **dos bases y dos usuarios con mínimo privilegio**: `keycloak` (esquema gestionado por Keycloak con Liquibase; nunca se toca a mano) y `auth` (servicio Go). Ambas con `ENCODING UTF8` y `LC_COLLATE/LC_CTYPE C`.
- **Keycloak es dueño** de usuarios, credenciales (hash Argon2id/PBKDF2), roles, clientes, sesiones y eventos.
- **Modelo propio mínimo** (base `auth`), solo para lo que Keycloak no puede garantizar:

```
identity_guard                                   auth_audit_log
------------------------------------------       ------------------------------------------
id                    UUID  PK                   id               BIGSERIAL PK
keycloak_user_id      UUID  UNIQUE  ───────────┐ occurred_at      TIMESTAMPTZ
email_canonical       TEXT  UNIQUE  CHECK      │ event            REGISTER|LOGIN|REFRESH|LOGOUT
email_skeleton        TEXT  UNIQUE (UTS #39)   └─ keycloak_user_id UUID (lógica, sin FK)
display_name_skeleton TEXT                       outcome          SUCCESS|FAILURE|REJECTED|RATE_LIMITED
created_at            TIMESTAMPTZ                email_hash       TEXT (SHA-256, sin PII)
                                                 client_ip        INET
                                                 correlation_id   UUID
                                                 reason           TEXT
```

- El registro es una **saga**:
  1. reservar la fila de guarda dentro de una transacción (las restricciones únicas serializan registros concurrentes);
  2. crear el usuario en Keycloak;
  3. hacer commit.

  Si Keycloak falla, se hace rollback. Si el commit falla, se borra el usuario de Keycloak (compensación).
- Backup lógico diario (`pg_dumpall` comprimido, retención de 7 días) en el servicio `db-backup`.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| SQLite para el servicio Go | Serían dos motores con reglas de colación distintas, justo el riesgo de *canonicalization mismatch* que queremos evitar. |
| MongoDB / Redis | Keycloak no los soporta como almacén principal, y sumar otro motor no aporta nada al caso de uso. |
| Solo Keycloak, sin base propia | No se puede imponer unicidad de skeletons (homógrafos) ni tener auditoría propia. |
| Dos contenedores de Postgres | Duplica el consumo de memoria en una VPS de 6 GB sin aportar aislamiento real: los usuarios, las bases y los permisos ya están separados. |

## Limitaciones de Keycloak (documentadas para el consejo)

- Consume unos 700 MB a 1 GB de RAM y tarda de 30 a 90 s en arrancar en 1 OCPU ARM.
- El password grant (ROPC) está desaconsejado en OAuth 2.1; lo usamos solo por el contrato del curso.
- No impone unicidad por NFKC ni por skeleton, solo pasa a minúsculas.
- Los atributos de usuario no sirven para consultas complejas ni reportes.
- Los temas son FreeMarker y CSS; Java solo para SPIs.
- Las actualizaciones de versión ejecutan migraciones de esquema (hay que respaldar antes).
- Sin SMTP no hay verificación de correo ni recuperación de contraseña.
- El bloqueo por fuerza bruta es por usuario: puede usarse para bloquear temporalmente a alguien.

## Consecuencias

Una sola instancia de Postgres es un punto único de falla para la plataforma. Se mitiga con healthchecks, reinicio automático y backups diarios, y en el curso no se requiere alta disponibilidad multinodo.

## Relación con los atributos de calidad

Seguridad (mínimo privilegio, sin datos personales en la auditoría), disponibilidad (backups, recuperación), modificabilidad (migraciones embebidas e idempotentes).
