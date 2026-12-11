#!/bin/sh
# Runs once, on the first start of an empty PostgreSQL volume.
# Creates one database and one least-privilege owner per component (DEC05: data owned by its service):
#   keycloak -> Keycloak (schema managed by Keycloak's Liquibase migrations, never touched by hand)
#   auth     -> auth service (identity_guard, auth_audit_log)
# Both use UTF8 with the "C" collation so comparisons are byte-wise and identical to what Go computes.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE keycloak LOGIN PASSWORD '${KEYCLOAK_DB_PASSWORD}';
CREATE ROLE auth     LOGIN PASSWORD '${AUTH_DB_PASSWORD}';
CREATE DATABASE keycloak OWNER keycloak ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
CREATE DATABASE auth     OWNER auth     ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0;
REVOKE ALL ON DATABASE keycloak FROM PUBLIC;
REVOKE ALL ON DATABASE auth     FROM PUBLIC;
SQL
