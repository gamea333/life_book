-- The daily purge also trims the sync change feed (docs/SPEC.md Section 17). As in migration 0003,
-- finding whose rows have expired looks across users, and only user ids come back. An overload, so
-- a worker of the previous release keeps working until it is replaced.
CREATE FUNCTION purge_candidate_users(
  p_deleted_before timestamptz,
  p_idempotency_before timestamptz,
  p_sync_before timestamptz,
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
      UNION
      SELECT s.user_id FROM sync_changes s WHERE s.changed_at < p_sync_before
    ) c
    ORDER BY c.user_id
    LIMIT p_limit
  $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION purge_candidate_users(timestamptz, timestamptz, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION purge_candidate_users(timestamptz, timestamptz, timestamptz, integer) TO lifebook_app;
