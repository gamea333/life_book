# 0020 — A small-server profile for the free live demo

- Status: Accepted
- Date: 2026-12-22

## Context

The project's live version is a showcase: recruiters try it one at a time. It must cost nothing and need no payment card, which rules out the Oracle VM of Section 20. The free hosts that remain give a backend 512 MB of memory and a tenth of a CPU, no disk, and put it to sleep when idle. The backend was sized for 12 GB: the local search model alone takes about 150 MB in each process, and converting video to 720p needs a real CPU.

## Decision

- **Same code, different settings.** No fork and no second backend. `infra/render/Dockerfile` packs Redis, the API and the worker into one container, and settings choose the light options. Defaults are unchanged, so development and a larger server behave as before.
- **Hosts.** Backend on Render (`render.yaml`), Postgres on Neon, recordings in an S3-compatible bucket, website on Netlify.
- **Search vectors from Gemini.** A `gemini_embed` provider (`gemini-embedding-2`, 384 dimensions, so the schema is unchanged) replaces the local model through `AI_CONFIG_PATH`. It is a cloud provider, so the gateway asks for consent: without it an entry is indexed by its words only, and searches use keywords. This gives up ADR 0011's rule that text never leaves the server to be indexed, on this deployment only.
- **`VIDEO_PROCESSING=light`.** H.264 up to 1080p is stored without re-encoding; other codecs become 640-pixel, 15 fps H.264 on one thread.
- **Redis is disposable.** It lives in the container's memory. `RECOVER_JOBS_ON_START=true` puts every unfinished entry back in the queue at start-up, using the reaper's logic without its 30-minute wait.
- **Database logins.** Neon gives no superuser. At start-up the migration step runs as the owner and gives `lifebook_app` the password in `DATABASE_URL` (`SET_APP_ROLE_LOGIN`); the owner URL is then removed from the environment of the API and worker.
- **`TRUST_PROXY_HOPS`** (default 0) says how many proxies may name the client address, so rate limits count visitors rather than the proxy.
- **Current AI models.** The configured Groq Llama models and `gemini-2.5-flash` were shut down by their providers in 2026. Defaults are now `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `gemini-3.8-flash` and `gemini-3.5-flash-lite`, with lower limits.

## Consequences

- Measured in a container limited to 512 MB and 0.1 CPU, with fake AI: ready in 33 s; 192 MB idle, 331 MB peak; a 30-second voice note ready in 24 s, 30-second H.264 1080p in 44 s, 30-second VP9 720p in 65 s.
- The first visitor after a quiet spell waits about a minute for the server to wake.
- Work that exists only in Redis is lost on sleep: a text entry's debounced analysis, for example, waits for its next edit. Recordings recover.
- Vectors from the two models are not comparable; switching a deployment means indexing its entries again.
- It serves a few visitors at a time. The Section 20 server remains the path for real use.
- The web app says search never sends words anywhere. That must be reworded for this deployment before it goes live.
