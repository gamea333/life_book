# 0022 — A website and an API on different free domains

- Status: Accepted
- Date: 2026-12-22

## Context

The live demo's website is on `netlify.app` and its API on `onrender.com` (ADR 0020). Browsers treat these as unrelated sites, so they would not send the refresh cookie (`SameSite=Lax`) with requests to the API, and a reload would sign the visitor out. `SameSite=None` would not help where third-party cookies are blocked, as in Safari. The free API server also sleeps when unused and needs about a minute to wake.

## Decision

- **Only sign-in goes through the website.** A route handler forwards `POST /v1/auth/*` to the API and passes its cookies back, so the refresh cookie belongs to the website. Everything else carries the access token and goes straight to the API, including live events and uploads, which would not fit a serverless function's limits.
- **The website names the visitor.** The API sees the website's address on these requests, so per-IP limits would count all visitors as one. The proxy sends the visitor's address with `WEB_PROXY_SECRET`; the API ignores the address without the right secret.
- **Wait, then act.** The app asks `/healthz` until the API answers before it restores a session or starts a demo, for up to three minutes, and explains the wait. The landing page asks at once, so the server wakes while the visitor reads.
- **No answer is not a sign-out.** Only a refusal ends a session; a 429, a 5xx or a network error does not.
- **No accounts on the live demo.** The free server cannot send email, so `SIGN_UP=false` refuses registration and the website hides it.
- **Wording follows the deployment.** `NEXT_PUBLIC_CLOUD_SEARCH` makes the privacy page and settings say that search text goes to Google Gemini.

## Consequences

- Sign-in depends on both hosts and takes one more hop.
- `NEXT_PUBLIC_*` switches must be kept in line with the API's by hand; both are committed, in `apps/web/netlify.toml` and `render.yaml`.
- The visitor's address comes from Netlify's `x-nf-client-connection-ip` header, which its documentation does not describe; 4.4 checks it on the live site. Without it, all visitors share one limit.
