-- Row-Level Security (docs/SPEC.md Section 11.5).
--
-- Every user-owned table is visible only to the user named in the transaction-local setting
-- `app.user_id`, which the application sets via withUser(). If it is unset, no rows match (fail-closed).
-- FORCE makes the policies apply even to the table owner; only superusers/BYPASSRLS roles skip them.

-- Role used by the API and worker. Created without login here; environments set LOGIN + password.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lifebook_app') THEN
    CREATE ROLE lifebook_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint

CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;--> statement-breakpoint

ALTER TABLE users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE users FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY users_owner ON users
  USING (id = app_current_user_id()) WITH CHECK (id = app_current_user_id());--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'oauth_accounts', 'devices', 'refresh_tokens', 'email_tokens', 'user_keys',
    'diaries', 'entries', 'media_assets', 'uploads',
    'transcripts', 'entry_insights', 'chunks', 'summaries', 'conversations', 'messages',
    'sync_changes', 'idempotency_keys'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id())',
      t || '_owner', t
    );
  END LOOP;
END
$$;--> statement-breakpoint

-- Privileges for the application role.
GRANT USAGE ON SCHEMA public TO lifebook_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_user_id() TO lifebook_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, oauth_accounts, devices, refresh_tokens, email_tokens, user_keys,
  diaries, entries, media_assets, uploads,
  transcripts, entry_insights, chunks, summaries, conversations, messages,
  sync_changes, idempotency_keys
  TO lifebook_app;--> statement-breakpoint

-- System tables (no user_id isolation): least privilege per table.
GRANT SELECT, INSERT, UPDATE ON outbox TO lifebook_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ai_usage TO lifebook_app;--> statement-breakpoint
GRANT INSERT ON jobs_log, audit_log TO lifebook_app;--> statement-breakpoint
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO lifebook_app;
