# 0006 — Job system: transactional outbox, BullMQ queues, live events over SSE

- Status: Accepted
- Date: 2026-12-12

## Context

Voice and video entries are processed in several background steps (media, transcription, analysis, embedding), each of which can fail or be interrupted. A change committed in Postgres must never lose its follow-up job, even if Redis is down or loses its data (scenario O3). A job may run more than once and must not repeat its effect. The web app must show each entry's status live without polling (NOTIF-1).

## Decision

- **Transactional outbox.** Domain events are rows in `outbox`, written in the same transaction as the change. The relay (in the worker) reads unpublished rows in id order (`FOR UPDATE SKIP LOCKED`) under a transaction-level advisory lock, so one relay batch runs at a time. It enqueues the event's jobs, publishes its live event, and marks the rows published in the same transaction. On the first failure the batch stops, keeps what it already published, and counts an attempt on the failed row. Redis calls fail fast (no offline queue, 5 s timeout), so a Redis outage never holds the transaction open.
- **Every status change goes through the state machine.** `transitionEntry` (in `@lifebook/db`) locks the entry, rejects transitions that Section 13.1 does not allow with `IllegalTransitionError`, records the sync change and writes an `entry.status_changed` outbox event. The allowed transitions live in `@lifebook/shared` and are unit tested.
- **Queues as in Section 13.2**, defined once in `@lifebook/jobs`: concurrency, attempts, exponential backoff and priority per queue. Completed jobs are kept for 24 hours; failed jobs are kept for 30 days in BullMQ's failed set, which is the dead-letter queue.
- **Effects run once.** Job ids are deterministic (`process_media.{entryId}.{uploadId}`), so a relayed event already in the queue is not enqueued twice. Every entry processor starts with a guard: unless the entry is in one of the statuses the job works on, and not deleted, the job exits as `skipped`. That covers duplicates whose first job has already left Redis.
- **Processor base classes** (worker) handle the common work: payload validation (an invalid payload fails at once), trace continuation from a `traceparent` in the job data, one `jobs_log` row per attempt (status, attempt, duration, error code: the job metrics), and coded errors (`PermanentJobError` skips the remaining retries). When the last attempt fails, the entry moves to FAILED with the error's code.
- **Reaper** (`reap_stuck`, every 10 minutes). It looks at entries that have spent over 30 minutes in a background step and are not AI-deferred. If the step's job is still queued or running, it leaves them alone. Otherwise it enqueues the job again and counts an attempt. After 3 attempts it fails the entry with `PROCESSING_TIMEOUT`. `expire_uploads` (hourly) and `purge_deleted` (daily, 03:30 UTC) are scheduled with BullMQ job schedulers.
- **Live events.** The relay publishes client-facing events on a per-user Redis channel. Each API process keeps one subscriber connection and streams the events on `GET /v1/events` (Server-Sent Events). The outbox id is the event id, so events arrive in commit order per entry. Authentication uses the normal bearer header, not a token in the URL, so tokens stay out of logs; clients read the stream with `fetch`. A `: ping` comment every 25 s re-checks the session, so a revoked device loses its stream (A10). The stream ends when the access token expires; clients reconnect with a fresh token and refetch.
- **Bull Board** runs only in development, inside the worker, on `127.0.0.1:4001/queues`. It has no authentication and is never started in production.

## Consequences

- Live events are not replayed: anything sent while a client was disconnected is recovered by refetching after reconnecting, not through `Last-Event-ID`.
- One relay runs at a time: throughput is bounded by a single batch loop, which is ample for v1. The advisory lock is what keeps live events in order.
- A row that always fails would block the rows after it. Only Redis failures are expected there, and they are temporary.
- `outbox` and `jobs_log` grow without limit until a cleanup job arrives (hardening, M5).
- Queues whose processors arrive later (media in 1.7, transcription in 1.9, ...) hold their jobs until then; the reaper leaves queued jobs alone.
