-- Runs once, on first start of an empty data volume (local development only).
-- lifebook_owner (POSTGRES_USER) owns the schema and runs migrations.
-- lifebook_app is what the API and worker connect as; it never owns tables, so RLS applies to it.
-- Table-level grants are added by migrations in phase 1.1.
CREATE ROLE lifebook_app LOGIN PASSWORD 'lifebook_app' NOSUPERUSER NOBYPASSRLS;
GRANT CONNECT ON DATABASE lifebook TO lifebook_app;
GRANT USAGE ON SCHEMA public TO lifebook_app;
