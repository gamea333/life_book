# 0008 — AI Gateway as a shared package

- Status: Accepted
- Date: 2026-12-12

## Context

Every AI call must be budgeted, rate limited, consent-checked and accounted for, and free-tier providers have tight limits. Both the worker (transcription, analysis, roll-ups) and the API (Ask, quota display) need the same limiter state and the same rules. The first design placed the gateway inside the worker app (`apps/worker/src/ai-gateway`), which the API cannot import without depending on another deployable.

## Decision

- **The gateway is a library, `packages/ai-gateway` (`@lifebook/ai-gateway`),** used by the worker and the API. Nothing else may call a provider; `CLAUDE.md` and the spec now name this package. Limits and quotas live in Redis, so every process shares one view.
- **Providers sit behind three interfaces** (`SpeechToText`, `TextGenerator`, `Embedder`). Adapters: Groq STT and LLM, Gemini, whisper.cpp over HTTP, Ollama. A fake adapter exists for each. `AI_MODE` defaults to `fake`; in fake mode no real adapter is even constructed, so tests cannot reach a provider, whatever keys are in the environment. A test asserts this by making `fetch` fail.
- **Routes are configuration** (`AI_CONFIG_PATH`, YAML merged over defaults): an ordered provider list per purpose, each provider's limits, lane shares, safety margin, breaker settings and per-user allowances. Defaults hold the published free-tier numbers and are expected to be overridden.
- **Limiter.** One Lua script per call checks every dimension (requests and tokens per minute as leaky buckets, requests, tokens and audio seconds per UTC day as counters) and charges all of them or none. A lane may fill a bucket only to its share (interactive 100%, normal 60%, background 30%) of the limit times the safety margin (0.8). Token use is estimated up front and corrected to the provider's count afterwards. A call that fails because the provider was down gets its charge back; a provider 429 does not.
- **Fallback and breaker.** The router tries the route's providers in order. A provider 429 opens that provider's breaker at once; other failures open it after three in a row. After the cooldown (default 5 minutes) one probe call is let through. The breaker is in process memory, not Redis: each process learns on its own, which costs a few failed calls and saves a round trip on every call.
- **`DeferredError(retryAt)`** is thrown when every provider is blocked for now (budget spent, breaker open, outage). The worker moves the job to the delayed set until `retryAt` without spending a retry attempt, and records `deferred` in `jobs_log`. The API answers 503 `AI_UNAVAILABLE` with `Retry-After`. A daily budget's `retryAt` is the next UTC midnight.
- **Consent.** With a user (and optionally a diary) in the call, the gateway reads `users.ai_consent` and `diaries.ai_enabled`; if either is off, only local providers are used. If the route has no local provider, the call fails with `AI_CONSENT_REQUIRED` and the processor decides whether to skip.
- **Prompts** are registered definitions with an id, a version, a Zod output schema and a canned fixture for fake mode. A reply that is not valid JSON for the schema gets one repair call that shows the model its own reply; a second failure is `AI_OUTPUT_INVALID` (502). The response cache (Redis, key = hash of user, prompt version, route models and rendered input) is opt-in per call.
- **Per-user allowances** (`ask`, `reanalyze`, `regenerate_summary`, `audio_minutes`, `video_minutes`) are daily counters in Redis, checked atomically and returned if the call then fails. `GET /v1/ai/quota` reports them. Days are UTC for now.
- **Accounting.** Each call adds to the day's `ai_usage` row (requests, tokens, audio seconds) per user, provider, model and purpose, and updates OpenTelemetry counters. Logs carry provider ids and error kinds, never prompts or answers; provider error messages never include response bodies.
- **Embeddings stay local** (the `embed` route lists only local providers), as the spec requires.

## Consequences

- The worker and API both depend on one package; the layout in the spec changes from `apps/worker/src/ai-gateway` to `packages/ai-gateway`.
- Breaker state is per process, so after a provider fails, each process spends up to three failed calls finding out. Acceptable at this scale.
- Cached answers sit in Redis for a day as plain text derived from diary content. Redis is internal infrastructure and the key is a hash, but this is the one place such text rests unencrypted; shorten `cacheTtlSeconds` or leave `cache` off for sensitive prompts.
- Quota days are UTC, so for users far from UTC the allowance resets at an odd local hour. Per-user time zones can come later.
- Real adapters are covered by tests with a stubbed `fetch` (request shape, error mapping), not by live calls; a real-mode smoke test needs keys and is run by hand.
