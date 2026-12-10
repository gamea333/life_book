-- Pre-authentication lookups (ADR 0003).
-- Login, refresh and email-token flows must find a row before the user id is known, which RLS
-- forbids for lifebook_app. These narrow SECURITY DEFINER functions return only what each flow
-- needs; everything after the lookup runs under withUser() and RLS as usual.
-- They run as the owner role, which must be a superuser or BYPASSRLS.

CREATE FUNCTION auth_find_user_by_email(p_email citext)
  RETURNS TABLE (id uuid, password_hash text, email_verified_at timestamptz, status user_status)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT u.id, u.password_hash, u.email_verified_at, u.status
    FROM users u
    WHERE u.email = p_email AND u.deleted_at IS NULL
  $$;--> statement-breakpoint

CREATE FUNCTION auth_find_refresh_token(p_token_hash bytea)
  RETURNS TABLE (
    id uuid, user_id uuid, device_id uuid, family_id uuid,
    expires_at timestamptz, used_at timestamptz, revoked_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT t.id, t.user_id, t.device_id, t.family_id, t.expires_at, t.used_at, t.revoked_at
    FROM refresh_tokens t
    WHERE t.token_hash = p_token_hash
  $$;--> statement-breakpoint

CREATE FUNCTION auth_find_email_token(p_token_hash bytea, p_purpose email_token_purpose)
  RETURNS TABLE (id uuid, user_id uuid, expires_at timestamptz, used_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$
    SELECT t.id, t.user_id, t.expires_at, t.used_at
    FROM email_tokens t
    WHERE t.token_hash = p_token_hash AND t.purpose = p_purpose
  $$;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth_find_user_by_email(citext) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_refresh_token(bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_find_email_token(bytea, email_token_purpose) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_user_by_email(citext) TO lifebook_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_refresh_token(bytea) TO lifebook_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_find_email_token(bytea, email_token_purpose) TO lifebook_app;
