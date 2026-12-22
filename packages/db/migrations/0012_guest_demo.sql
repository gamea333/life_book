ALTER TABLE "users" ADD COLUMN "demo_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "users_demo_expires_at" ON "users" USING btree ("demo_expires_at") WHERE "users"."is_demo";--> statement-breakpoint

-- Guest demo (DEMO-1, DEMO-4). As in migration 0010, these look across users, which RLS forbids
-- to the application role; they reveal user ids of expired guests and a count, nothing else.
CREATE FUNCTION expired_demo_users(p_now timestamptz, p_limit integer)
  RETURNS TABLE (user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT u.id FROM users u
    WHERE u.is_demo AND u.status <> 'deleting' AND u.demo_expires_at <= p_now
    ORDER BY u.demo_expires_at
    LIMIT p_limit
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION expired_demo_users(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION expired_demo_users(timestamptz, integer) TO lifebook_app;--> statement-breakpoint

CREATE FUNCTION demo_user_count()
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT count(*)::integer FROM users WHERE is_demo $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION demo_user_count() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION demo_user_count() TO lifebook_app;
