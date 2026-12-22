# Progress

Build order is grouped into milestones so there is something working end-to-end early.
Sub-phase numbers refer to `docs/SPEC.md` Section 21. Tick a box only when its "Done-when" checklist passes.

## M0 — Setup

- [x] Repo, remote, `CLAUDE.md`, `docs/` (spec, progress, ADRs)
- [x] Tooling installed locally: Node 26, pnpm, Docker, ffmpeg

## M1 — Text diary in the browser

- [x] 1.0 Foundations (monorepo, tooling, skeleton services) — S3 storage container added in 1.5 (SeaweedFS; MinIO no longer ships community images)
- [x] 1.1 Database, migrations & RLS — dev seed moved to 1.4 (encrypted columns need the 1.2 crypto core)
- [x] 1.2 Crypto core & key service
- [x] 1.3 Auth, sessions & devices (email + password; Google & Turnstile deferred to M5; the verified-email guard is attached to upload init in 1.5)
- [x] 1.4 Diaries, entries & day pages (text) + dev seed script — `purge_deleted` is implemented and tested; scheduling it as a repeatable job arrives with the 1.6 queues. `POST /diaries/{id}/lock` lands with locked diaries (2.8).
- [x] 2.0 Design system & app shell — accessibility gate is an axe (WCAG 2 A/AA) Playwright check in both themes, the rule engine Lighthouse uses; a Lighthouse run itself was not automated
- [x] 2.1 Auth screens — Google button and Turnstile widget deferred to M5 with their backend (see 1.3); e2e in `apps/web/e2e` (`pnpm --filter @lifebook/web e2e`, needs `pnpm infra:up`)
- [x] 2.2 Diaries dashboard
- [x] 2.3 Day pages, timeline & editor — page flip measured at 60 fps (worst frame 16.8 ms) in Chromium with 4× CPU throttling; voice/video entries are listed but open with 2.4–2.5

## M2 — Voice & video entries

- [x] 1.5 Object storage & resumable uploads — the `expire_uploads` job body is implemented and tested; it is scheduled with the 1.6 queues (done). The global storage soft limit (U7) and same-file de-duplication (U8) are planned with 3.4 and 1.10; see 1.7.
- [x] 1.6 Job system: outbox, queues, retries, DLQ, live status — `purge_deleted`, `expire_uploads` and `reap_stuck` are scheduled. `media.uploaded` enqueues `process_media` (processed since 1.7). Text-edit analysis (debounced) is routed in 1.10. Cleanup of old `outbox`/`jobs_log` rows is left for hardening.
- [x] 1.7 Media processing worker — 10-minute 1080p video (600 MB): 35 s, worker +90 MB, ffmpeg peak 316 MB. Seeking checked in Chromium (audio and H.264 video). The same-file de-duplication (U8) waits for AI results to reuse (1.10); the global storage soft limit (U7) comes with ops monitoring (3.4); deleting stored files when entries are purged comes with account deletion (1.15). Processed entries wait in `TRANSCRIBING` for 1.9.
- [x] 1.8 AI Gateway — shared package `@lifebook/ai-gateway` (ADR 0008); runs in fake mode unless `AI_MODE=real`. Real adapters are tested against a stubbed `fetch` only. Nothing calls it yet: transcription (1.9) is the first caller. Limits default to published free-tier numbers and need checking before going live.
- [x] 1.9 Transcription — ADR 0009. Fake providers: 25-minute audio in 3 chunks, resume after a crash without repeating finished chunks, silence skips AI. Real mode (2026-12-14): a 7-second spoken clip went upload → processing → Groq `whisper-large-v3-turbo` → encrypted transcript with 2 timestamped segments in about 2 s. Groq reports the language as a name (`English`), not a code. Entries wait in `ANALYZING` for 1.10.
- [x] 1.10 Entry analysis (insights) — ADR 0010. Fake providers only (no real tokens spent): 10 debounced saves run one job; a 40-word entry makes no AI call; a ~20k-token transcript takes 8 calls or fewer, with identical parts served from the cache; three short same-day entries share one call. Entries already waiting in `ANALYZING` move on to `EMBEDDING` for 1.11.
- [x] 2.4 Recording & uploads — e2e with Chromium's fake microphone and camera: a 2-minute voice note (paused and resumed) and a 2-minute video recorded and uploaded (`E2E_RECORD_SECONDS=120`; 3 s by default). A 3-part file pauses offline and resumes from the parts the server has; an upload also carries on after a reload, because the file waits in IndexedDB until the server has it (cleared on sign-out). Uploads run outside React, so they continue while navigating; a tray shows progress, retry and cancel. Browsers upload straight to storage, so the e2e web origin is allowed through `STORAGE_EXTRA_ORIGINS` when running `pnpm storage:setup`.
- [x] 2.5 Entry detail & live status — ADR 0018. e2e with the worker on fake providers: a recorded voice note goes from Uploading to Ready on the page without a reload (live events over fetch); clicking the transcript line at 0:02 plays from 2 s, and `?entry=…&t=1` opens the entry at 1 s; "Analyse again" shows 4 of 5 left and the entry goes through analysis again live; an unreadable file shows Failed with its reason and Retry. New API: `GET /entries/{id}/insight`, `POST /entries/{id}/retry` (resumes at the first missing step), `POST /entries/{id}/reanalyze`. AI consent has no screen until 1.15/2.8, so e2e grants it in the dev database.

## M3 — Search, Ask, summaries

- [x] 1.11 Embeddings & search — ADR 0011. Local `multilingual-e5-small` in the worker and API (no AI budget). "funding" finds investors/raise/angel entries; MRR@10 keyword 0.214 → hybrid 0.806 on 14 labelled queries; p95 on 10k chunks: hybrid 42 ms. Cross-user isolation tested through the API and RLS. Re-indexing after a manual transcript correction waits for re-analysis (ENT-7).
- [x] 1.12 Ask your diary (RAG) — ADR 0013. Fake answer model only (no tokens spent): "When did I first start the project?" cites the earliest entry; no-evidence, list and cached answers make no model call; invalid citations stripped; cache clears when an entry is added. Real embeddings: "How is fundraising going?" finds the funding entries, "capital of France" makes no call. Demo-data seeding (DEMO-1) is still to come; the test uses a startup-journey fixture. Follow-ups (ADR 0016): small-model rewrite, conversation context, free rule fallback.
- [x] 1.13 Summaries & scheduler — ADR 0017. Fake models only (no tokens spent). Time-travel test: a day becomes due at 02:00 local time in Asia/Kolkata (20:30 UTC) and America/New_York (07:00 UTC); no job for days without analysed entries, with fresh summaries, or in diaries with AI off; a changed day waits for the next local night; with every model out of budget the rollup is deferred, not failed; the weekly prompt input holds only daily summaries. One-entry days and one-day weeks make no AI call. Demo reset waits for demo data (Phase 4), the backup trigger for 3.4; all-diaries summaries are not built yet.
- [x] 2.6 Search & Ask — e2e with the worker on fake providers: a voice note whose corrected transcript mentions the harbour café 2 s in is found by Ctrl+K search ("harbour" highlighted, "In the transcript at 0:02"); the result and the Ask answer's citation chip both open `…?entry=…&t=2` with the entry's drawer playing from 2 s; "capital of France" gets the couldn't-find reply; the daily question allowance is shown. Search filters: diary, type, date range. Ask: scope (diary, dates; changing it starts a new conversation), follow-ups in one conversation, low-confidence and cached-answer notes.
- [x] 2.7 Summaries views

## M4 — Live with a demo

Live demo on free hosts first (ADR 0020):

- [x] 4.1 Small-server profile — one container with Redis, API and worker, tested at 512 MB and 0.1 CPU; `render.yaml`; current AI models.
- [x] 4.2 Guest demo — ADR 0021. `/try` gives each visitor a private, empty account for 24 hours, with an AI choice, one-minute recordings and optional sample entries; `expire_demos` deletes it afterwards. Fake AI only so far.
- [x] 4.3 Website for the live demo — ADR 0022. Landing page at `/`; sign-in through the website's own address; "Starting your demo" while the server wakes, without losing a returning visitor's session; no sign-up on the live demo; privacy wording for cloud search; `apps/web/netlify.toml`. Not yet tried on Netlify itself (4.4).
- [x] 4.4 Deploy to Render, Neon and Netlify; README with the live link — checked on the live site as a guest: writing, a voice note, a recorded video, a photo with a caption, search, answers that link to their source, and ending the demo. Not yet seen: a visit that wakes the sleeping server, and the daily wake-up workflow running on its schedule.
- [x] 4.5 Quick capture, photos and Indian time — ADR 0023. e2e on a device set to Los Angeles: writing, a voice note and a photo with a caption are saved from the home page to today's page in India; the photo arrives redrawn at 2048 px and its caption can be edited in place.

Later, on a larger server:

- [ ] 3.1 Infrastructure
- [ ] 3.2 CI/CD
- [ ] 3.4 Backups & DR
- [ ] 3.5 Real-AI tuning
- [ ] Phase 4 Showcase polish — landing page, guest demo and README (clip, diagram, measured results, security) done. Left: a 3-minute video walkthrough, recorded by the owner.

## M5 — Hardening & completeness

- [x] 1.14 Sync API & mobile-readiness — ADR 0024. Tests: entries created offline and sent twice in any order are stored once; a sync returns exactly the later changes, with deletions, even when an earlier change commits after a later one; a cursor over 30 days old gets 410. A finished entry reaches the browser as a live event and a phone through a fake push sender; real push waits for Firebase (6.4).
- [x] 1.15 Account lifecycle, settings, consent, export, deletion — ADR 0019. Export: a seeded user's ZIP holds every entry, transcript, insight, summary and recording (decrypted byte for byte), a Markdown page per day, and locked entries still sealed; stored encrypted, downloadable 24 hours. Delete: password re-auth; sessions and the key go at once (key loads fail); the purge leaves zero rows in every user table and zero objects, and clears audit IPs. Locked entries are stored byte for byte with no outbox event. Not yet: Ask history in the export, voice/video in locked diaries, reminder and theme settings.
- [x] 1.16 Backend hardening & performance — measured 2026-12-22 on a laptop. Load (`load-test`): 100 requests a second for 5 min, 30,120 requests, p95 13.3 ms, 0 errors. Failure drill (`drill`): worker, Redis and Postgres killed while entries arrive; 376 entries, none lost or doubled. ZAP baseline: nothing high; what is left is the CSP's inline scripts and any-https rules, explained in `next.config.ts`; it found that a sign-up form sent before the page loaded put the password in the address (fixed). CodeQL: three slow regular expressions fixed; one false alarm left (`media-file-picker.tsx`, a `blob:` address). Trivy: 0 high or critical in the code and in the live server image (549 before moving it to Alpine). Backup, restore and master-key rotation rehearsed on a copy of the development database.
- [x] 2.8 Settings, privacy & locked diaries — ADR 0019. e2e: typing in a locked diary sends only `PUT /entries/{id}/locked` with ciphertext (no request carries the text, the server holds only `lockedContent`); after a reload a wrong passphrase is refused and the right one shows the entry; "Lock now" forgets the key. Export: the ZIP downloads with `lifebook.json` and the day pages. AI consent turns on per account and diary and survives a reload; account deletion refuses a wrong password, then signs out and the login fails. e2e grants AI consent through `PATCH /settings` now. Locked diaries are text-only in the web app.
- [x] 2.9 Polish — Lighthouse 13 on a production build (2026-12-22): landing 100 in all four categories; home and day page 99–100 performance, 100 accessibility and best practices (their SEO score is low on purpose: robots.txt keeps diaries out of search engines). Every page fits 320 and 390 px screens, installable as an app, link preview picture, error and not-found pages, ← and → turn pages. Playwright 42/42.
- [ ] 3.3 Observability in prod
- [x] Sign-in with Google and bot check — ADR 0025. Off until keys are set. Tests: new account, link by verified email, refusal while an address is unverified (A7), two first sign-ins at once make one account; e2e checks PKCE and `state`; the Turnstile widget was tried in a browser with Cloudflare's test keys. Not yet tried against the real Google.
- [ ] Deferred: local whisper.cpp/Ollama fallbacks

## M6 — Mobile app

- [ ] 6.0 – 6.6
