-- Google sign-in (AUTH-2). As in migration 0002, sign-in looks a user up before knowing who they
-- are, which RLS forbids to the application role; this returns only what that needs.
CREATE FUNCTION auth_find_user_by_oauth(p_provider oauth_provider, p_provider_user_id text)
  RETURNS TABLE (id uuid, status user_status)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT u.id, u.status FROM oauth_accounts o JOIN users u ON u.id = o.user_id
    WHERE o.provider = p_provider AND o.provider_user_id = p_provider_user_id
  $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_user_by_oauth(oauth_provider, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_user_by_oauth(oauth_provider, text) TO lifebook_app;
