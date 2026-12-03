-- 001_extensions.sql
-- PostGIS provides GEOGRAPHY, GiST distance operators and clustering functions.
CREATE EXTENSION IF NOT EXISTS postgis;

-- Applied-migration ledger (AD in Architecture.md §12).
CREATE TABLE IF NOT EXISTS schema_migrations (
    filename    TEXT        PRIMARY KEY,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    checksum    TEXT
);
