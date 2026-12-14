# 0019 — Account settings, export, deletion and locked diaries

- Status: Accepted
- Date: 2026-12-14

## Context

Phase 1.15 gives users control of their data: AI consent (PRIV-1), an export of everything (PRIV-2), account deletion by crypto-shredding (PRIV-3), and locked diaries whose content only the user's device can read (Section 14.7). The schema already had `users.status`, `ai_consent`, `user_keys`, and the diary lock columns; there were no endpoints, jobs or export storage.

## Decision

- **Settings.** `GET/PATCH /settings` carries the account-wide `aiConsent` only; per-diary AI stays on `PATCH /diaries/{id}`. Each real change writes `ai_consent_granted` or `ai_consent_withdrawn` to the audit log. Withdrawn consent needs no job cancelling (scenario I9): the AI Gateway checks consent on every call, so queued work falls back to local processing. Reminder times and theme defaults wait for the features that use them.
- **Export.** `POST /account/export` creates an `exports` row (one `pending` per user, enforced by a partial unique index, so a repeat returns it: scenario P5) and writes `account.export_requested`. The `export_account` job (queue `account`) decrypts the account into a ZIP in a temporary directory: `README.txt`, `lifebook.json` (diaries, entries with transcripts and insights, summaries), `days/<diary>/<date>.md`, and the recordings under `media/`, each decrypted while it streams in. The ZIP is then stored encrypted with the user's media key in the chunked media format (`exports/{userId}/{exportId}.zip.enc`, the export id as AAD), marked `ready` for 24 hours, and announced with the live event `export.ready`. Deleted diaries and entries are left out; conversations (Ask history) are not exported yet.
- **Download.** As with media, a link cannot send a bearer header: `GET /account/exports/{id}/token` issues a 5-minute token (same Ed25519 key, audience `lifebook-export`, so a media token never opens an export and the reverse), and `GET /account/exports/{id}/file?t=` streams the ZIP decrypted. The hourly `expire_exports` job deletes files past their 24 hours and marks them `expired`; downloads stop at `expiresAt` even before it runs.
- **Deletion.** `POST /account/delete` needs the password again. A wrong one answers 403, not 401, because clients treat 401 as an expired session and sign out. In one transaction it marks the user `deleting`, revokes every device and refresh token, deletes the `user_keys` row and writes `account.deletion_requested`; the API evicts its cached key. From that moment every request fails authentication (the session check requires `active`) and nothing stored can be decrypted. The `delete_account` job then aborts unfinished uploads, deletes every object under the user's `inbox/`, `media/` and `exports/` prefixes, clears IPs and user agents from the user's audit rows (SECURITY DEFINER `forget_audit_details`, allowed only for the transaction's own user), and deletes the user row, which cascades to all user tables. A final `account_purged` audit row carries no user id. The daily `purge_deleted` sweep also purges any account still `deleting` (SECURITY DEFINER `deleting_account_users`), in case the job was lost.
- **Locked diaries.** `POST /diaries/{id}/lock` stores the client's Argon2id parameters (salt, ops and memory limits) and a verifier: a known value the client sealed with the derived key, so a wrong passphrase is spotted at once on any device. Locking is one-way, only for a diary without entries (existing entries would need re-encrypting on a device), and turns AI off for good. Entries are written with `PUT /entries/{id}/locked`: `lockedContent` is the title and content sealed with XChaCha20-Poly1305 and is stored as is in `entries.locked_content`, status `LOCKED`. No outbox event is written, so nothing is transcribed, analysed, indexed or summarised; such entries cannot move between diaries (scenario D7). Entry responses gain `lockedContent`, diary responses `lock`.

## Consequences

- Other processes keep a user's keys cached for up to 5 minutes after deletion; their requests already fail the session check, and the purge removes the rows they would read.
- Exports are built on the worker's disk: the ZIP needs free space about the size of the account's media.
- Locked diaries hold text entries only for now. Voice and video would need encryption before upload and decryption while playing in the browser (secretstream helpers exist in `@lifebook/crypto/client`).
- Re-registering with the same email waits until the purge has removed the old row.
