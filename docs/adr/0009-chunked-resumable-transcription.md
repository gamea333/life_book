# 0009 — Chunked, resumable transcription

- Status: Accepted
- Date: 2026-12-13

## Context

Recordings can be up to 30 minutes. Groq Whisper accepts at most 25 MB per request, its free tier counts audio seconds per day, and a worker can be restarted at any time. A 30-minute job that starts over after a crash wastes budget and time. Silent recordings must not produce invented text or spend AI calls.

## Decision

- **Chunks.** The speech copy made by `process_media` (Opus 32 kbps mono WebM) is split into chunks of at most 10 minutes. Each starts 2 seconds before the previous one ends, so no word is cut at a boundary. At 32 kbps a 10-minute chunk is about 2.4 MB, well under the provider limit. Chunks are cut with ffmpeg stream copy, so there is no quality loss and little CPU. A recording of 10 minutes or less is sent whole.
- **Resume per chunk.** After each chunk is recognised, its segments, with times counted from the start of the recording, are saved encrypted (AI subkey) in a new `transcript_parts` table, keyed by entry, audio asset and chunk number. A retried or restarted job loads the saved parts and sends only the missing chunks. Parts are deleted in the transaction that saves the final transcript.
- **Merge.** Each overlap is split at its middle: a segment belongs to the chunk in whose half its midpoint falls. Speech heard by two chunks is therefore kept once. Segments are sorted, empty text is dropped, and no segment may start before the previous one or end before it starts. The language is the first one a chunk reported.
- **Silence.** Before the first chunk, ffmpeg's `volumedetect` measures the peak level. Below −50 dB the recording is silent: no AI call is made, an empty transcript is saved (provider `none`), and the entry goes straight to `READY` ("No speech detected"). If text comes back empty anyway, the result is the same. `TRANSCRIBING → READY` is now an allowed transition.
- **No sound / no consent.** A video without a sound track (scenario U12) goes to `READY` with no transcript. If the user has not consented to cloud AI and no local recogniser is configured, the gateway refuses (`AI_CONSENT_REQUIRED`) and the entry also goes to `READY` with no transcript. A local recogniser is used when one is configured.
- **Budget.** Each chunk spends the user's daily `audio_minutes` or `video_minutes` allowance (rounded up per chunk). When the allowance is used up, the job is deferred to the next UTC midnight, like a provider budget. While a job is deferred the entry keeps `TRANSCRIBING` with `ai_deferred_until` set; the reaper leaves it alone, and any status change clears the field.
- **Result.** With speech, the transcript (`text_enc` and `segments_enc`, both encrypted) is saved, the entry moves to `ANALYZING` and an `entry.transcribed` event is written for analysis (routed in phase 1.10).
- **Reading and correcting.** `GET /v1/entries/{id}/transcript` returns the decrypted transcript. `PATCH` replaces the segments, sets `edited_by_user`, marks the entry insight stale and records a sync change. The transcript has its own endpoint rather than being part of entry detail, like media in phase 1.7, so day pages and lists do not decrypt transcripts they do not show.
- **Shared field names.** The worker writes transcripts and the API reads them, so their encrypted-field descriptors (`TRANSCRIPT_FIELDS`) and `UserCipher` moved into `@lifebook/crypto`.

## Consequences

- One extra table, under RLS like every user table.
- Groq bills each chunk's overlap twice: 2 seconds per 10 minutes.
- Stream-copy cuts land on Opus packet boundaries (20 ms), well inside the overlap.
- A user who grants consent later must retry the entry to get a transcript; the retry endpoint comes with entry detail (2.5).
- Whisper can still invent text for recordings that are not silent but have no speech (for example music or noise). Only true silence is caught before the call.
