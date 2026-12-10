# 0005 — Direct-to-storage resumable multipart uploads

- Status: Accepted
- Date: 2026-12-11

## Context

Voice and video entries are up to 200 MB and 500 MB, recorded on phones and laptops with unreliable connections (scenarios U1, U2). The API runs on a small VM: proxying file bytes through it would cost memory, bandwidth and time, and a dropped connection would restart the whole file. Production storage is Cloudflare R2 (S3 API, free egress); local development and CI need an S3-compatible server too.

## Decision

- **Clients upload straight to storage** with S3 multipart uploads and presigned part URLs (one hour each). The API only creates, describes, completes and aborts uploads; it never receives file bytes. Parts are 8 MB (configurable, at least 5 MB as S3 requires) and clients send three at a time.
- **Raw files land in `inbox/{userId}/{uploadId}` unencrypted.** Processing (phase 1.7) validates them with ffprobe, writes encrypted outputs to `media/` and deletes the inbox copy. The inbox is therefore short-lived plaintext on storage we control; a lifecycle rule aborts incomplete multipart uploads after one day and deletes leftover inbox files after two, as a backstop to the expiry job.
- **Starting is idempotent.** `POST /uploads` carries the client-generated entry id and creates the entry if needed. Repeating it for the same entry and file returns the upload already in progress, with presigned URLs for only the parts still missing, so a restarted app needs only what it already knows. A different file for the same entry abandons the old upload.
- **The server decides completeness.** On completion the API lists the stored parts itself, checks that every part exists with the size implied by the declared file size, completes the multipart upload and checks the object's size. Clients send no part list or ETags. Completion is idempotent, including after storage finished but the database step failed.
- **Limits at the start:** format by declared MIME type, size, declared duration, verified email, and storage quota (bytes used plus uploads in progress). ffprobe re-checks format and duration in processing.
- **Expiry:** an upload not completed within 24 hours is aborted by the `expire_uploads` job, and its entry is marked FAILED (`UPLOAD_EXPIRED`) so the app can offer to upload again.
- **Local and CI storage is SeaweedFS** (pinned image), because MinIO no longer publishes community images. It supports what we use: multipart, ListParts, presigned URLs, bucket CORS and lifecycle rules. Bucket setup (`pnpm storage:setup`) is the same code for SeaweedFS and R2.
- **One client library** (`packages/upload`) for web and React Native: resumes from server state, retries parts with exponential backoff, renews expired URLs, and works from any byte source (a Blob in browsers, a file reader on phones).

## Consequences

- Browsers must be allowed to PUT to storage: the bucket's CORS allows only the web app's origin and exposes `ETag`.
- The AWS SDK must not add request checksums (`requestChecksumCalculation: 'WHEN_REQUIRED'`), or presigned part URLs carry a checksum of an empty body and every upload fails.
- If the database transaction that records a new upload rolls back, its multipart upload is left in storage until the lifecycle rule removes it.
- Upload progress is reported per completed part; finer progress needs XHR (web) or native upload APIs (mobile).
- The declared SHA-256 is stored for de-duplication (U8) but only trusted after processing recomputes it.
