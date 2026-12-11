CREATE TABLE products (
    id UUID PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    normalized_name VARCHAR(120) GENERATED ALWAYS AS (LOWER(BTRIM(name))) STORED,
    description VARCHAR(500) NOT NULL,
    category VARCHAR(20) NOT NULL,
    price BIGINT NOT NULL,
    is_available BOOLEAN NOT NULL,
    is_retired BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    retired_at TIMESTAMP WITH TIME ZONE,
    version BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT ck_products_name_trimmed_non_blank
        CHECK (name = BTRIM(name) AND name <> ''),
    CONSTRAINT ck_products_description_trimmed_non_blank
        CHECK (description = BTRIM(description) AND description <> ''),
    CONSTRAINT ck_products_category
        CHECK (category IN ('BREAKFAST', 'LUNCH', 'DRINK', 'SNACK')),
    CONSTRAINT ck_products_price_non_negative
        CHECK (price >= 0),
    CONSTRAINT ck_products_version_non_negative
        CHECK (version >= 0),
    CONSTRAINT ck_products_audit_timeline
        CHECK (updated_at >= created_at AND (retired_at IS NULL OR retired_at >= created_at)),
    CONSTRAINT ck_products_retirement_state
        CHECK (
            (is_retired = FALSE AND retired_at IS NULL)
            OR
            (is_retired = TRUE AND is_available = FALSE AND retired_at IS NOT NULL)
        )
);

CREATE UNIQUE INDEX ux_products_active_normalized_name
    ON products (normalized_name)
    WHERE is_retired = FALSE;

CREATE INDEX ix_products_active_filters
    ON products (category, is_available)
    WHERE is_retired = FALSE;
