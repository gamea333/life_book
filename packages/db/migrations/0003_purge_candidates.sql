-- Retention purge discovery (docs/SPEC.md Section 13.2, purge_deleted).
-- The purge job must find which users have expired rows before it can scope itself to one user,
-- which RLS forbids for lifebook_app. This function returns user ids only; the deletes then run
-- per user under withUser() and RLS. Runs as the owner role (superuser or BYPASSRLS).

CREATE FUNCTION purge_candidate_users(
  p_deleted_before timestamptz,
  p_idempotency_before timestamptz,
  p_limit integer
)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT c.user_id FROM (
      SELECT d.user_id FROM diaries d WHERE d.deleted_at < p_deleted_before
      UNION
      SELECT e.user_id FROM entries e WHERE e.deleted_at < p_deleted_before
      UNION
      SELECT k.user_id FROM idempotency_keys k WHERE k.created_at < p_idempotency_before
    ) c
    ORDER BY c.user_id
    LIMIT p_limit
  $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION purge_candidate_users(timestamptz, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_candidate_users(timestamptz, timestamptz, integer) TO lifebook_app;
