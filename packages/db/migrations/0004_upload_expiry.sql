CREATE UNIQUE INDEX "uploads_one_active_per_entry" ON "uploads" USING btree ("entry_id") WHERE "uploads"."status" = 'initiated';--> statement-breakpoint
-- Upload expiry discovery (docs/SPEC.md Section 22.3, U2). The expiry job must find which users
-- have abandoned uploads before it can scope itself to one user, which RLS forbids for
-- lifebook_app. Returns user ids only; the job then works per user under withUser() and RLS.
CREATE FUNCTION expired_upload_users(p_now timestamptz, p_limit integer)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT DISTINCT u.user_id FROM uploads u
    WHERE u.status = 'initiated' AND u.expires_at < p_now
    ORDER BY u.user_id
    LIMIT p_limit
  $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION expired_upload_users(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION expired_upload_users(timestamptz, integer) TO lifebook_app;
