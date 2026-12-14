-- Rollup discovery for the scheduler (docs/SPEC.md Section 9.5, ADR 0017). Runs every 15 minutes
-- and returns the daily and weekly summaries that are due, for every user at once, so it is a
-- SECURITY DEFINER function: the scheduler cannot see other users' rows under RLS. It returns
-- ids and dates only; each rollup job then works under withUser() and RLS.
--
-- A day is due once the user's local clock has passed 02:00 after it, if it has analysed entries
-- in a diary with AI on and no fresh summary. A week (Monday-Sunday) is due after local Monday
-- 03:00 once every analysed day in it has a fresh daily summary. Anything that changed since is
-- rebuilt at the next local 02:00 (days) or 03:00 (weeks), never during the day, so a user
-- editing an old entry costs one call a night at most. Only the last p_lookback_days are swept.
CREATE FUNCTION due_rollups(p_now timestamptz, p_lookback_days integer)
  RETURNS TABLE (
    user_id uuid,
    diary_id uuid,
    period summary_period,
    period_start date,
    changed_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    WITH local_users AS (
      SELECT u.id, u.timezone,
        ((p_now AT TIME ZONE u.timezone) - interval '2 hours')::date AS day_cutoff,
        ((p_now AT TIME ZONE u.timezone) - interval '3 hours')::date AS week_cutoff,
        (p_now AT TIME ZONE u.timezone)::date - p_lookback_days AS oldest
      FROM users u
      WHERE u.status = 'active' AND u.deleted_at IS NULL
    ),
    diary_days AS (
      SELECT e.user_id, e.diary_id, e.entry_date AS day,
        max(greatest(e.updated_at, i.updated_at)) AS changed_at
      FROM entries e
      JOIN entry_insights i ON i.entry_id = e.id
      JOIN diaries d ON d.id = e.diary_id
      JOIN local_users lu ON lu.id = e.user_id
      WHERE e.deleted_at IS NULL AND d.deleted_at IS NULL AND d.ai_enabled AND NOT d.locked
        AND e.entry_date >= lu.oldest
      GROUP BY e.user_id, e.diary_id, e.entry_date
    ),
    days AS (
      SELECT dd.user_id, dd.diary_id, dd.day,
        greatest(dd.changed_at, s.updated_at) AS changed_at,
        coalesce(NOT s.stale AND s.content_enc IS NOT NULL, false) AS fresh
      FROM diary_days dd
      LEFT JOIN summaries s ON s.user_id = dd.user_id AND s.diary_id = dd.diary_id
        AND s.period = 'day' AND s.period_start = dd.day
    ),
    weeks AS (
      SELECT d.user_id, d.diary_id, date_trunc('week', d.day)::date AS week_start,
        bool_and(d.fresh) AS all_fresh, max(d.changed_at) AS changed_at
      FROM days d
      GROUP BY d.user_id, d.diary_id, date_trunc('week', d.day)
    )
    SELECT d.user_id, d.diary_id, 'day'::summary_period, d.day, d.changed_at
    FROM days d
    JOIN local_users lu ON lu.id = d.user_id
    WHERE NOT d.fresh
      AND d.day < lu.day_cutoff
      AND ((d.changed_at AT TIME ZONE lu.timezone) - interval '2 hours')::date < lu.day_cutoff
    UNION ALL
    SELECT w.user_id, w.diary_id, 'week'::summary_period, w.week_start,
      greatest(w.changed_at, s.updated_at)
    FROM weeks w
    JOIN local_users lu ON lu.id = w.user_id
    LEFT JOIN summaries s ON s.user_id = w.user_id AND s.diary_id = w.diary_id
      AND s.period = 'week' AND s.period_start = w.week_start
    WHERE w.all_fresh
      AND w.week_start >= lu.oldest
      AND w.week_start + 7 <= lu.week_cutoff
      AND NOT coalesce(NOT s.stale AND s.content_enc IS NOT NULL, false)
      AND ((greatest(w.changed_at, s.updated_at) AT TIME ZONE lu.timezone) - interval '3 hours')::date
        < lu.week_cutoff
    ORDER BY 1, 3, 4
  $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION due_rollups(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION due_rollups(timestamptz, integer) TO lifebook_app;
