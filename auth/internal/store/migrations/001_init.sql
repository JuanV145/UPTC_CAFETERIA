-- Auth service schema (database "auth", UTF8, collation C).
-- Keycloak owns users, credentials, roles and sessions in its own database; this schema only keeps
-- what Keycloak cannot enforce: uniqueness of confusable skeletons and an audit trail.

CREATE TABLE IF NOT EXISTS identity_guard (
    id                    UUID        PRIMARY KEY,
    keycloak_user_id      UUID        UNIQUE,
    email_canonical       TEXT        NOT NULL UNIQUE
        CHECK (email_canonical = lower(email_canonical)
               AND email_canonical ~ '^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,189}$'),
    email_skeleton        TEXT        NOT NULL UNIQUE,
    display_name_skeleton TEXT        NOT NULL,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE identity_guard IS 'One row per account registered through the API: canonical e-mail and UTS #39 skeletons';
COMMENT ON COLUMN identity_guard.email_skeleton IS 'Confusable skeleton; UNIQUE blocks look-alike accounts (rn/m, 0/o, Cyrillic a)';

CREATE TABLE IF NOT EXISTS auth_audit_log (
    id               BIGSERIAL   PRIMARY KEY,
    occurred_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    event            TEXT        NOT NULL CHECK (event IN ('REGISTER', 'LOGIN', 'REFRESH', 'LOGOUT')),
    outcome          TEXT        NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE', 'REJECTED', 'RATE_LIMITED')),
    keycloak_user_id UUID,
    email_hash       TEXT,
    client_ip        INET,
    correlation_id   UUID,
    reason           TEXT
);

CREATE INDEX IF NOT EXISTS auth_audit_log_occurred_at_idx ON auth_audit_log (occurred_at);
CREATE INDEX IF NOT EXISTS auth_audit_log_email_hash_idx ON auth_audit_log (email_hash);

COMMENT ON COLUMN auth_audit_log.email_hash IS 'SHA-256 of the canonical e-mail: correlates attempts without storing the address';
