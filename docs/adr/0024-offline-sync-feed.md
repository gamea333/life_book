# 0024 — Offline sync: a change feed that never skips

- Status: Accepted
- Date: 2026-12-22

## Context

Offline clients need everything once, then only what changed, including deletions (SPEC Section 17). `sync_changes` already gets a row with every change, and its id is the natural cursor. But Postgres hands out ids before commit: a reader can see change 11, move its cursor past it, and never see change 10, which commits a moment later.

## Decision

- **Writers share a lock, readers settle it.** Recording a change takes a shared advisory lock per user, so writers never wait for each other. `GET /sync` takes the same lock exclusively for a short read, which waits for that user's unfinished changes. Transaction-id ordering was rejected because ids start again after a restore into a new cluster.
- **Current state, not history.** A changed row is sent as it is now, once per page. A missing or deleted one is sent as `deleted`. Deleting a diary covers its entries and summaries.
- **The first sync is a snapshot.** Without a cursor, diaries, entries and summaries are paged by id. The feed position is taken before it starts, so changes made meanwhile follow.
- **30 days.** Changes are purged after 31 days. An older cursor gets 410 `SYNC_RESET_REQUIRED`, and the client starts again without one.
- **Push is a job with no sender yet.** Phones register a token, stored encrypted. The `send_push` job is written and tested against a fake sender, but it is not switched on until Firebase is connected (Phase 6.4).
- **Old apps are refused.** The oldest supported version is a constant in the API. Older apps get 426 everywhere except sign-in and `/me`, which names the version they need.

## Consequences

- A sync request briefly holds back the same user's saves.
- Items can arrive twice; clients store by id, so repeats are harmless.
- A new insight on a written entry is not a change in the feed; clients fetch insights when an entry is opened.
