CREATE INDEX "entries_processing_idx" ON "entries" USING btree ("updated_at") WHERE "entries"."status" IN ('UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING', 'ANALYZING', 'EMBEDDING');--> statement-breakpoint
-- Stuck-entry discovery for the reaper (docs/SPEC.md Section 13.3). Entries in a background step
-- that have not moved since p_before, unless AI work is deferred on purpose. Returns user ids only;
-- the reaper then works per user under withUser() and RLS.
CREATE FUNCTION stuck_entry_users(p_before timestamptz, p_now timestamptz, p_limit integer)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT DISTINCT e.user_id FROM entries e
    WHERE e.status IN ('UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING', 'ANALYZING', 'EMBEDDING')
      AND e.updated_at < p_before
      AND e.deleted_at IS NULL
      AND (e.ai_deferred_until IS NULL OR e.ai_deferred_until < p_now)
    ORDER BY e.user_id
    LIMIT p_limit
  $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION stuck_entry_users(timestamptz, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stuck_entry_users(timestamptz, timestamptz, integer) TO lifebook_app;
