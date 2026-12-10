-- Runs once, on first start of an empty data volume (local development only).
-- lifebook_owner (POSTGRES_USER) owns the schema and runs migrations.
-- lifebook_app is what the API and worker connect as. Its privileges and RLS policies come from
-- migrations (packages/db/migrations); this script only gives it a local login.
CREATE ROLE lifebook_app LOGIN PASSWORD 'lifebook_app' NOSUPERUSER NOBYPASSRLS;
GRANT CONNECT ON DATABASE lifebook TO lifebook_app;
