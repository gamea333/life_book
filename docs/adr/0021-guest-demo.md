# 0021 — A private guest account per demo visitor

- Status: Accepted
- Date: 2026-12-22

## Context

The specification planned one shared demo account, filled with fictional data and reset nightly. The live demo's purpose is different: visitors, mostly recruiters, should use the product themselves with their own words and recordings, without signing up. A shared account would show each visitor what the others recorded. The server and the AI budgets behind it are free and small (ADR 0020).

## Decision

- **A real account per visitor.** `POST /auth/guest` creates a normal user marked `is_demo`, with its own data key and one empty diary, and answers with a session like a login. Encryption, row-level security and the whole pipeline apply unchanged. The email is a generated `.invalid` address that is never shown or mailed.
- **24 hours.** `demo_expires_at` is checked on every request and refresh, so access ends on time even if the server slept. The hourly `expire_demos` job then starts the same deletion as PRIV-3: the key is destroyed first, rows and files follow. Guests can end the demo themselves; being signed in is enough, as they have no password.
- **Consent first.** The start page says which providers receive the words and recordings and offers a start without AI.
- **Limits.** Five one-minute recordings, 60 entries and 100 MB per guest, checked by the API; the worker measures the real length. Deleted entries still count. New demos are limited per IP and in total, and AI questions per guest and per IP.
- **Sample entries on request.** The diary starts empty. "Add sample entries" writes six fictional entries with insights written by hand and stored with the text's fingerprint, so analysis finds nothing to send to a model.
- **Off by default.** `GUEST_DEMO` enables it per deployment.

## Consequences

- Visitors behind one office network share the per-IP limits.
- Redis on the free server loses its counters when it sleeps, so AI and per-IP limits can reset early. The limits on recordings, entries and stored guests live in Postgres and do not.
- If the server sleeps past a demo's end, its data stays encrypted and unreachable until the next wake. A daily scheduled wake-up is planned with the deployment (4.4).
- Sample entries may still cost up to two weekly-summary calls per guest, and embedding calls where search uses a cloud model.
