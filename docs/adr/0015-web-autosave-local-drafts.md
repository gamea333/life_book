# 0015 — Web autosave: local drafts first, explicit conflict choice

- Status: Accepted
- Date: 2026-12-11

## Context

Text entries autosave while the user writes (ENT-1). Writing must survive a reload, a crash or a lost connection, and two tabs or devices editing the same entry must never overwrite each other silently (ADR 0012 gives every write a `version` and returns `409 VERSION_CONFLICT`).

## Decision

- **Draft first, server second:** every edit is written to an IndexedDB draft within 250 ms, then sent with `PUT /v1/entries/{id}` after 1.2 s without typing. The draft is deleted only when the server confirms that exact text. A draft records the version it is based on, the capture time and the timezone offset, so an entry never saved still has a stable id and capture time after a reload.
- **Restoring drafts:** when a page opens, a draft based on the current server version is restored and saved; a draft identical to the server text is dropped; a draft based on an older version is a conflict.
- **Conflicts are the user's choice:** on `409` (or a stale draft) saving stops and a banner offers _Keep my version_ (re-read the latest version and overwrite it) or _Load latest_ (discard local text). No automatic merge: diary text is personal and a wrong merge is worse than a question.
- **Offline:** network failures keep the draft and retry on the browser's `online` event and every 10 s. Server rejections (4xx other than 409) are shown and not retried.
- **Drafts are plaintext on the device** and are cleared on sign-out, so a shared computer does not keep them. Locked diaries (phase 2.8) must not use this store.
- **Day navigation** changes the URL with `history.pushState` rather than a route change, so the outgoing page stays mounted for the page-flip animation (transform and opacity only) and the browser's back and forward buttons turn pages.

## Consequences

- Text typed offline is only on that device until it reconnects; sign-out while offline discards it.
- Two tabs that both stay open in conflict each need a decision; the last one to choose _Keep my version_ wins, by the user's explicit choice.
- The mobile app (phase 3.x) follows the same rules with SQLite in place of IndexedDB.
