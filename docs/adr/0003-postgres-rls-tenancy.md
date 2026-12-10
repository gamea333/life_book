# 0003 — Postgres 18 + pgvector with RLS tenant isolation

- Status: Accepted
- Date: 2026-12-11

## Context

All relational data, full-text search and vector search live in one Postgres database (fewer moving parts on a single free VM). Every row of diary data belongs to exactly one user, and a single missing `WHERE user_id = …` must not be able to leak another user's data.

## Decision

- **Postgres 18** (`pgvector/pgvector:pg18`): native `uuidv7()` gives time-ordered primary keys without app-side generation or `pgcrypto`.
- **Two roles.** `lifebook_owner` owns the schema and runs migrations. `lifebook_app` (API + worker) is `NOSUPERUSER NOBYPASSRLS` and never owns tables.
- **Forced RLS on every user-owned table** (`ENABLE` + `FORCE`), one policy per table: `user_id = app_current_user_id()` for both reads (`USING`) and writes (`WITH CHECK`). `users` is keyed by `id`.
- `app_current_user_id()` returns `NULLIF(current_setting('app.user_id', true), '')::uuid`: when unset, it is `NULL`, so **no rows match (fail-closed)** rather than erroring.
- `withUser(db, userId, fn)` opens a transaction and calls `set_config('app.user_id', userId, true)` (transaction-local, bind-parameter safe). The setting cannot leak to the next user of a pooled connection.
- **System tables** (`outbox`, `ai_usage`, `jobs_log`, `audit_log`) hold ids/counters only and are not user-isolated; the app role gets least privilege per table (e.g. `audit_log` is insert-only).
- **Pre-authentication lookups** (login by email, refresh-token / email-token by hash) cannot know the user id in advance. They will be narrow `SECURITY DEFINER` functions owned by `lifebook_owner` (added with auth in phase 1.3) rather than a BYPASSRLS role.
- Migrations: drizzle-kit generates schema SQL; RLS, roles and grants are a hand-written migration. An integration test asserts every table in `public` is either a forced-RLS user table or an explicitly listed system table, so a new table without a policy fails CI.

## Consequences

- Cross-tenant leaks require both an application bug _and_ a policy bug; the test suite checks isolation table by table.
- Every user-data query must run inside `withUser`, i.e. inside a transaction.
- Cross-user background work (timezone sweeps, purges) will need a dedicated, narrowly granted worker path (decided in phase 1.13).
- Embeddings (`vector`) and `tsvector` are stored in plaintext under RLS; this trade-off is documented in docs/SPEC.md Section 14.6.
