# 0012 — Client-generated ids, idempotent writes and a sync change feed

- Status: Accepted
- Date: 2026-12-11

## Context

Diaries and entries are created on devices that may be offline, retry on flaky networks, and edit the same entry from two places (scenarios D5, M1, M2). Writes must be safe to repeat, concurrent edits must never silently overwrite each other, and offline clients need a cheap way to catch up.

## Decision

- **Client ids:** clients generate UUIDs for diaries and entries and write them with `PUT /v1/{diaries|entries}/{id}` (create-or-update). An id already used by another user is indistinguishable from a missing one (404).
- **Optimistic concurrency:** every mutable row has `version`. Updates send the version they are based on; a mismatch is `409 VERSION_CONFLICT` with `currentVersion` in the problem body. Every change increments the version.
- **No-op writes always succeed:** a write that would change nothing returns the current state whatever its version. That makes retries idempotent (the same PUT twice gives one row and the same response) without storing responses.
- **Change detection without leaking content:** `entries.content_hash` is an HMAC-SHA-256 keyed by an HKDF subkey of the user's content key, never a plain hash, so database access cannot confirm guesses of short entries.
- **Idempotency-Key** (optional on every mutation, required later on POSTs that create things): the first response is stored per user and key and replayed with `Idempotent-Replayed: true`; the same key with a different body is `409 IDEMPOTENCY_MISMATCH`, and a concurrent duplicate is `409 IDEMPOTENCY_IN_PROGRESS`. Errors are not stored. Keys expire after 24 h.
- **Change feed:** every mutation appends `(entity_type, entity_id, op)` to `sync_changes` in the same transaction; its identity column is the sync cursor for `GET /sync` (phase 1.14). Deletes are tombstones (`op = delete`).
- **Outbox:** `entry.text_changed`, `entry.deleted` and `diary.deleted` are written to `outbox` in the same transaction (ids only) for the job system (phase 1.6).
- **Soft delete:** deleted diaries and entries disappear immediately; `purge_deleted` hard-deletes them after 30 days. It finds candidate users through a `SECURITY DEFINER` function and deletes per user under RLS.

## Consequences

- Clients must keep the last version they saw and handle 409 with a merge or "keep both" UI.
- Moves (diary or date) mark both days' summaries stale and update denormalised chunk columns in the same transaction.
- `sync_changes` grows with every edit; it needs a retention policy and a "resync required" cursor floor (phase 1.14).
