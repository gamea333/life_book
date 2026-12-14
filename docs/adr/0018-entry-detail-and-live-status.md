# 0018 — Entry detail, retry and live status in the web app

- Status: Accepted
- Date: 2026-12-14

## Context

Phase 2.5 shows voice and video entries moving through processing live, with a detail view (player, transcript, insight) and retry and re-analyse actions (ENT-6..8). The API had no way to read an entry's insight, and the retry and reanalyze endpoints in Section 12.3 were not built. `GET /events` needs a bearer token, which the browser's `EventSource` cannot send.

## Decision

- **Insight endpoint.** `GET /entries/{id}/insight` returns the decrypted insight (summary, events, mood, tags, people, places, projects, metrics) with `stale` and `updatedAt`; `insight` is null until analysis has produced one. Entry responses gain `failureCode` (set only while `FAILED`) so clients can say what went wrong.
- **Retry resumes from the data, not the failure code.** `POST /entries/{id}/retry` (FAILED only) picks the step from what exists: no processed audio → `process_media` (needs the uploaded original, otherwise 422 "upload again"); no transcript → `transcribe`; `INDEXING_FAILED` → `embed_entry`; otherwise `analyze_entry`. It moves the entry to that step's status and writes `entry.retry_requested {step}`, routed to a job whose id includes the event id, so a retry is never deduplicated against the failed job. Not charged to a quota; the steps' own budgets apply.
- **Reanalyze.** `POST /entries/{id}/reanalyze` charges the `reanalyze` quota (5 a day, refunded if queuing fails), marks the insight stale (so unchanged text is analysed again) and writes `entry.reanalyze_requested`. Voice and video entries go `READY → ANALYZING`; text entries stay `READY`. Refused for locked diaries, diaries with AI off, entries still processing or failed, and entries without text or speech, before any charge.
- **Live events over fetch.** The web app reads `GET /v1/events` with `fetch` and a stream parser (`readEventStream` in `@lifebook/api-client`), mounted once in the signed-in shell. Events update the cached day page in place and invalidate entry details; after a reconnect the app refetches what it may have missed. The stream ends when the access token expires and reconnects at once with a refreshed token. Text-entry analysis announces no status change, so an open detail view polls a stale insight every 4 s for up to 2 minutes.
- **Detail in the address.** The detail drawer opens from `?entry=<id>&t=<seconds>` on the day page, so search results and Ask citations (2.6) can deep-link to an entry and a moment in its recording.
- **Playback.** The player streams through the decrypting API with a 5-minute token in the URL; when a request fails (an expired token) it fetches a new token and resumes at the same position, at most three times.

## Consequences

- AI consent has no endpoint or screen until 1.15/2.8, so new web users get no transcription or analysis yet; end-to-end tests grant consent in the dev database.
- The 5-second access tokens of the e2e API make the live stream reconnect (and refresh) every few seconds, which exercises the reconnect path in every test.
- A retry after a permanent media failure needs a new upload; the UI explains it with the server's message.
