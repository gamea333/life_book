CREATE TYPE "public"."export_status" AS ENUM('pending', 'ready', 'failed', 'expired');--> statement-breakpoint
CREATE TABLE "exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"status" "export_status" DEFAULT 'pending' NOT NULL,
	"storage_key" text,
	"size_bytes" bigint,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "diaries" ADD COLUMN "lock_verifier" "bytea";--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "locked_content" "bytea";--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exports_user_id_created_at_index" ON "exports" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "exports_one_pending_per_user" ON "exports" USING btree ("user_id") WHERE "exports"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "exports_status_expires_at_index" ON "exports" USING btree ("status","expires_at");--> statement-breakpoint
ALTER TABLE exports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE exports FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY exports_owner ON exports
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON exports TO lifebook_app;--> statement-breakpoint

-- Discovery for account jobs (PRIV-2, PRIV-3), as in migrations 0003 and 0004: the jobs must
-- find which users have work before they can scope themselves to one user under RLS. Both
-- return user ids only.
CREATE FUNCTION deleting_account_users(p_limit integer)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT u.id FROM users u
    WHERE u.status = 'deleting'
    ORDER BY u.deleted_at
    LIMIT p_limit
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION deleting_account_users(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION deleting_account_users(integer) TO lifebook_app;--> statement-breakpoint

CREATE FUNCTION expired_export_users(p_now timestamptz, p_limit integer)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT DISTINCT e.user_id FROM exports e
    WHERE e.status = 'ready' AND e.expires_at < p_now
    ORDER BY e.user_id
    LIMIT p_limit
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION expired_export_users(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION expired_export_users(timestamptz, integer) TO lifebook_app;
--> statement-breakpoint

-- PRIV-3: the purge keeps the account's audit trail (ids and actions) but forgets where requests
-- came from. lifebook_app may only insert into audit_log, so this runs as the owner, and only for
-- the user the transaction is scoped to.
CREATE FUNCTION forget_audit_details(p_user_id uuid)
  RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
  DECLARE
    changed integer;
  BEGIN
    IF p_user_id IS DISTINCT FROM app_current_user_id() THEN
      RAISE EXCEPTION 'forget_audit_details: not the current user';
    END IF;
    UPDATE audit_log SET ip = NULL, user_agent = NULL
      WHERE user_id = p_user_id AND (ip IS NOT NULL OR user_agent IS NOT NULL);
    GET DIAGNOSTICS changed = ROW_COUNT;
    RETURN changed;
  END
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION forget_audit_details(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION forget_audit_details(uuid) TO lifebook_app;
