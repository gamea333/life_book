# 0007 — Media processing and encrypted playback

- Status: Accepted
- Date: 2026-12-12

## Context

Uploaded recordings arrive as untrusted files in many formats (MediaRecorder WebM, iPhone MP4/MOV, M4A, MP3, WAV). They must be checked, converted to small playable files, encrypted at rest, and played back in a browser with seeking, on a small VM (about 1 GB of memory). Speech recognition needs clean mono audio.

## Decision

- **The file is identified by its bytes, not its name or declared type.** The worker reads the first bytes, maps them to one container (WebM/Matroska, MP4/QuickTime, Ogg, MP3, WAV, AAC) and passes that as a forced demuxer (`-f`) to ffprobe and ffmpeg, with `-protocol_whitelist file`. Anything else is `MEDIA_INVALID`. This keeps uploads away from ffmpeg demuxers that read other files or network addresses (HLS playlists, concat files), which is a known attack path for services that transcode user uploads.
- **Accepted contents:** audio codecs Opus, Vorbis, AAC, MP3, FLAC, ALAC and PCM; video codecs H.264, HEVC, VP8, VP9, AV1 and MPEG-4. An audio entry may come from a file that also has video (only the sound is used); a video entry needs a picture; a silent video is allowed.
- **Lengths:** the declared duration is checked at upload start, ffprobe's duration is checked before transcoding when the file states it, and the converted file's duration is checked afterwards, because MediaRecorder WebM files carry no duration. Input is read for at most limit + 10 seconds, so an overlong file cannot run ffmpeg for hours. Over the limit is `MEDIA_TOO_LONG`.
- **Outputs.** Audio entry: `audio_normalized`, Opus 32 kbps mono (encoder fed 16 kHz) in WebM, which is both the playback copy and the speech-recognition input. Video entry: `video_720p` (H.264 CRF 28 `veryfast`, at most 1280×720 or 720×1280, AAC 64 kbps, `faststart`), `audio_stt` (the same Opus audio, extracted from the original, if there is sound) and `thumbnail`. Source metadata (GPS, device, titles, chapters) is dropped from every output.
- **Thumbnails are JPEG, not WebP** (a change from the first design): the ffmpeg build used on developer Macs ships no WebP encoder, JPEG works everywhere, and a poster at 640 pixels wide is small either way.
- **Encrypted while uploading.** Each output is encrypted in 64 KiB AES-256-GCM chunks (ADR 0004) as it streams to storage, so neither the whole plaintext nor the whole ciphertext is in memory. The asset id is bound into every chunk. A 10-minute 1080p video (600 MB, over the real limit) took 35 s on an M-series Mac; the Node process grew by about 90 MB and ffmpeg peaked at 316 MB.
- **Finishing is one transaction.** The converted files are stored first; then one database transaction locks the entry, inserts the assets, removes the raw upload's row, replaces its share of the user's storage with the converted size, records the verified SHA-256 of the raw file, and moves the entry to `TRANSCRIBING` (or `READY` if the diary has AI turned off) with a `media.processed` event that queues transcription. If the entry changed or was deleted meanwhile, the stored files are removed. A crash before this step leaves nothing visible, and a retry starts from the raw upload.
- **Failure rules.** A file that can never work (`MEDIA_INVALID`, `MEDIA_TOO_LONG`, `UPLOAD_EXPIRED`) fails at once with no retries, and its raw upload and quota share are released. Failures that may pass (tool crash or timeout, storage errors) retry with backoff and keep the raw upload so the entry can be retried by the user. Working files live in a private temporary directory removed in `finally`.
- **Playback.** `GET /v1/media/{id}/token` (bearer auth) returns a 5-minute token bound to the user and the file, signed with the access-token key but a different audience. `GET /v1/media/{id}/stream?t=…` needs only that token, because media elements cannot send headers. It serves `200` or `206` for a single `Range`, fetching only the ciphertext chunks that cover the range (about 4 MiB per storage read), authenticating every chunk before releasing its bytes. A tampered object fails the request instead of returning data. Headers: `Cache-Control: private, no-store`, `Cross-Origin-Resource-Policy: cross-origin` (so the web app's origin can embed it), `nosniff`.
- **The token never reaches logs:** the request serializer replaces `t`, `token` and `access_token` query values.
- **The worker ships as a Docker image** (`apps/worker/Dockerfile`, Debian with its ffmpeg 5.1, arm64 and amd64) and CI installs ffmpeg for the tests.

## Consequences

- Browser playback depends on codecs: Opus-in-WebM needs a current Safari (18.4 or newer); H.264/AAC MP4 plays everywhere. If Safari support matters sooner, the audio copy can be made AAC without changing anything else.
- Processed entries wait in `TRANSCRIBING` until the transcription processor arrives (1.9); the queued job is kept.
- The raw upload is deleted after the database step; if that delete fails, storage's lifecycle rule removes it within two days.
- Purging a soft-deleted entry removes its rows but not yet its stored files; account and entry deletion need a storage cleanup (planned with account deletion, 1.15).
- The size-based quota counts the encrypted size, which is slightly larger than the plaintext (16 bytes per 64 KiB).
- The same-file de-duplication scenario (U8) and the global storage soft limit (U7) are not part of this phase: they need AI results to reuse and an ops measure of total storage, and arrive with 1.10 and 3.4.
