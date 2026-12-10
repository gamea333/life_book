# 0004 — Application-level envelope encryption

- Status: Accepted
- Date: 2026-12-11

## Context

Diary content must be unreadable from a leaked database dump, backup or storage bucket, and to anyone browsing the database. The server still has to decrypt content for AI processing, so full end-to-end encryption is offered separately (locked diaries).

## Decision

Implemented in `packages/crypto` (pure, no I/O) with persistence helpers in `packages/db`.

- **Key hierarchy.** A versioned KEK (env/secret file, never in Postgres or backups) wraps one random 256-bit DEK per user (`user_keys`). HKDF-SHA256 derives purpose subkeys from the DEK: `content`, `ai`, `media`.
- **Fields.** AES-256-GCM blobs `version(1) | nonce(12) | ciphertext | tag(16)`. AAD = `version || table|column|rowId|userId`, so ciphertext cannot be moved to another row, column or user. A wrapped DEK uses AAD `user-dek|userId|vN`.
- **Media.** Chunked AEAD object: 29-byte header (`LBKM`, version, chunk size, base nonce, plaintext size) followed by 64 KiB chunks sealed with nonce = base nonce XOR index and AAD = `assetId|index|isLast`. Reordering, truncation, extension and cross-asset swaps fail. `planRange` maps a plaintext byte range to the exact encrypted bytes to fetch, so `<video>` seeking only decrypts the chunks it needs.
- **Key service.** Unwraps a user's DEK on demand, derives subkeys, zeroes the raw DEK, and caches subkeys in an LRU with a 5-minute TTL. Concurrent misses share one load. Cached subkeys are not zeroed on eviction (callers may still be using them); they are released to the GC.
- **Key material never serializes.** `Keyring` and `UserDataKeys` render as `[Keyring …]` / `[UserDataKeys vN]` in JSON, logs and `util.inspect`. Keys are non-enumerable data properties rather than `#private` getters, because pino redaction copies objects and would otherwise throw (caught by the log-capture test).
- **KEK rotation.** Load the new KEK as current with the old one still present, run `rewrapAllUserKeys` (owner connection, resumable keyset batches), confirm `countKeysNotOnKek` is 0, then retire the old KEK. Only the small wrapped DEKs change; no content is re-encrypted.
- **Crypto-shredding.** Deleting a `user_keys` row makes every ciphertext of that user permanently unreadable.
- **Locked diaries** (`@lifebook/crypto/client`, libsodium sumo build for Argon2id): passphrase → Argon2id (3 passes, 64 MiB) → XChaCha20-Poly1305 for fields and secretstream for media. The server stores only ciphertext and KDF parameters.
- **Audit.** Every decryption for AI processing is recorded as `decrypt_for_ai` through a batching writer (ids only).

## Consequences

- A database or bucket leak without the KEK reveals no content. A live server compromise still can (the server must decrypt for AI); locked diaries exist for users who need more.
- Losing the KEK loses all data: it must be backed up offline (runbook in M4).
- Search indexes (embeddings, `tsvector`) remain plaintext under RLS; see ADR 0003 and docs/SPEC.md Section 14.6.
- React Native support for the libsodium WebAssembly build is to be verified in phase 6.
