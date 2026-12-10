# 0014 — Own session auth: short JWTs + rotating refresh-token families

- Status: Accepted
- Date: 2026-12-11

## Context

Web and mobile clients share one API. Sessions must be revocable per device, survive app restarts on mobile, resist token theft, and work without third-party auth services (free tier, full control).

## Decision

- **Passwords:** Argon2id (64 MiB, 3 iterations) via `@node-rs/argon2`. 10–128 characters, rejected if in the 49k common-password list or containing the email name. Unknown emails still run a full Argon2 verification against a dummy hash, so login timing does not reveal whether an account exists (tested).
- **Access tokens:** EdDSA (Ed25519) JWTs, 15 minutes, claims `sub` (user) and `did` (device). Every authenticated request also checks in the database that the user is active and the device is not revoked, so revocation is immediate.
- **Refresh tokens:** 256-bit opaque tokens, stored only as SHA-256. Each login starts a _family_; every refresh atomically marks the presented token used and issues a child. Presenting a used token more than 10 s after its use revokes the whole family (theft detection); within 10 s it is honoured (two tabs refreshing at once; scenario A4). The revocation is committed before the error is returned.
- **Transport:** `X-Client: web/x.y.z` gets the refresh token only as an `httpOnly; SameSite=Lax; Path=/v1/auth` cookie, which is honoured only together with that header (custom header ⇒ CORS preflight ⇒ CSRF defence). Other clients receive it in the body for secure storage.
- **Pre-auth lookups** use narrow `SECURITY DEFINER` functions (ADR 0003); everything after runs under `withUser` and RLS.
- **No enumeration:** register and forgot-password always answer 202. Registering an existing email emails its owner instead. Emails are sent after the response, so their latency cannot leak either.
- **Password reset** is single-use, expires in 30 minutes, and revokes every device and refresh token.
- **Rate limits** (Redis, per route): login 5/min per IP+email, register 3/h per IP, email sends 3/h per email or user, refresh 30/min per IP.
- **Deferred to M5:** Google OAuth (PKCE) and Cloudflare Turnstile.

## Consequences

- One indexed query per authenticated request buys instant device revocation.
- Rotating JWT signing keys will need a `kid` and a published key set; not needed while only the API verifies its own tokens.
- Behind Caddy/Cloudflare, `trustProxy` must be configured so rate limits see real client IPs (phase 3.1).
