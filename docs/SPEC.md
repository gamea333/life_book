# Lifebook — AI-Powered Personal Life Diary
## Complete Project Specification, Architecture & Phased Build Plan

> **Working name:** Lifebook (rename freely; search-replace `lifebook`).
> **Version:** 1.29 — December 2026 (see Changelog at the end)
> **Goal:** A production-grade, privacy-first, AI-assisted multi-diary platform that is **web-first now**, **mobile-app (APK) ready by design**, runs on **₹0 / free tiers**, and is strong enough to showcase on a resume.

---

## Table of Contents

0. [How to Use This Document with Claude Code](#0-how-to-use-this-document-with-claude-code)
1. [Product Vision](#1-product-vision)
2. [Core Concepts & Domain Model](#2-core-concepts--domain-model)
3. [Scope: v1, v2, Out of Scope](#3-scope-v1-v2-out-of-scope)
4. [Functional Requirements & User Stories](#4-functional-requirements--user-stories)
5. [Non-Functional Requirements](#5-non-functional-requirements)
6. [Tech Stack (with reasons)](#6-tech-stack-with-reasons)
7. [Free-Tier Budget & Hosting Map](#7-free-tier-budget--hosting-map)
8. [System Architecture](#8-system-architecture)
9. [Key Flows (Sequence Diagrams)](#9-key-flows-sequence-diagrams)
10. [Monorepo Structure](#10-monorepo-structure)
11. [Data Model (Database Schema)](#11-data-model-database-schema)
12. [API Specification](#12-api-specification)
13. [Entry Processing Pipeline & State Machine](#13-entry-processing-pipeline--state-machine)
14. [Encryption & Privacy Design](#14-encryption--privacy-design)
15. [AI Gateway & Token Budget Design](#15-ai-gateway--token-budget-design)
16. [Search & "Ask Your Diary" (RAG) Design](#16-search--ask-your-diary-rag-design)
17. [Mobile-Readiness & Offline Sync Design](#17-mobile-readiness--offline-sync-design)
18. [Observability, Logging & Error Handling](#18-observability-logging--error-handling)
19. [Testing Strategy](#19-testing-strategy)
20. [DevOps: Environments, CI/CD, Deployment, Backups](#20-devops-environments-cicd-deployment-backups)
21. [PHASED BUILD PLAN](#21-phased-build-plan)
22. [Scenario & Edge-Case Catalogue](#22-scenario--edge-case-catalogue)
23. [Error Code Catalogue](#23-error-code-catalogue)
24. [Environment Variables](#24-environment-variables)
25. [Risks & Mitigations](#25-risks--mitigations)
26. [Architecture Decision Records (ADRs)](#26-architecture-decision-records-adrs)
27. [Showcase Checklist & Resume Bullets](#27-showcase-checklist--resume-bullets)
28. [Glossary](#28-glossary)

---

## 0. How to Use This Document with Claude Code

1. This file lives at `docs/SPEC.md`.
2. Create a `CLAUDE.md` at the repo root (template below) so Claude Code always follows the same rules.
3. Work **one sub-phase at a time** (e.g. "Implement Phase 1.3 from docs/SPEC.md"). Every sub-phase has **Tasks**, **Deliverables**, and a **Done-when checklist**. Do not start the next sub-phase until the checklist passes.
4. After each sub-phase: run tests, commit with a conventional commit (`feat(api): phase 1.3 auth & sessions`), tick the checklist in `docs/PROGRESS.md`.
5. When a design decision changes, update this spec and add an ADR (Section 26).

### Suggested `CLAUDE.md`

```markdown
# Lifebook — rules for Claude Code

- Spec lives in docs/SPEC.md. Progress lives in docs/PROGRESS.md. Read both before starting work.
- Work only on the sub-phase I name. Finish its "Done-when" checklist before stopping.
- TypeScript strict mode everywhere. No `any` unless justified in a comment.
- All request/response shapes are Zod schemas in packages/shared. API and clients import from there.
- Never log diary content, transcripts, summaries, keys, tokens, or passwords.
- Every DB query touching user data must be scoped by user_id AND rely on Postgres RLS.
- All AI calls go through the AI Gateway (packages/ai-gateway). Never call a provider directly.
- Every new endpoint: Zod schema + OpenAPI registration + integration test.
- Every background job must be idempotent and safe to retry.
- Use pnpm. Run `pnpm lint && pnpm typecheck && pnpm test` before declaring a task done.
- Migrations are forward-only via drizzle-kit; never edit an applied migration.
- Prefer small PR-sized commits with conventional commit messages.
```

---

## 1. Product Vision

### 1.1 One-liner
A personal digital autobiography: users keep **multiple independent diaries ("Lives")**, capture memories by **voice, video, or writing**, and an AI assistant **transcribes, summarises, and answers questions** about their life — while the platform stays **privacy-first**.

### 1.2 Core philosophy
- Everyone has multiple parts of life → **multiple diaries**, each with its own timeline (Personal, Startup Journey, Gym, Learning, Travel, Career, Relationship, one per Project).
- Capture in whatever way feels natural: talk while walking, record a video, or write like a notebook.
- The frontend feels like a **real diary**: each day is a page; you flip through pages.
- AI is an **assistant, not a replacement**: summaries, reflections, search, Q&A ("When did I first start this project?", "Show every time I talked about funding", "When was I happiest this year?", "How has my gym progress changed?").
- **Privacy first:** encrypt as much as possible; decrypt only when needed; neither the platform nor developers read user data.

### 1.3 Target users / personas
| Persona | Need |
|---|---|
| Founder (Ashish) | Document startup journey day by day; ask "when did we first talk to investors?" |
| Gym-goer | Video of workouts + notes; see progress over months |
| Student / job prep (e.g. PwC prep) | Learning diary; weekly reflections |
| Journaler | Private personal diary with handwriting feel, zero AI on locked diaries |

### 1.4 Design direction
- Clean, minimal, modern SaaS aesthetic (vision doc references Peec AI's look as inspiration — **design our own UI; do not copy any logo, copy, or assets**).
- Two visual modes: **App chrome** (clean dashboard: sidebar of diaries, search, ask) and **Diary pages** (paper texture, handwriting-inspired fonts, page-flip feel).

---

## 2. Core Concepts & Domain Model

| Concept | Definition |
|---|---|
| **User** | Account owner. Has timezone, settings, AI consent, encryption key. |
| **Device** | A logged-in client (browser / Android app). Has its own refresh-token family and push token. |
| **Diary ("Life")** | Independent journal (name, icon, color, theme, `ai_enabled`, `locked`). |
| **Day Page** | Virtual grouping: all entries of a diary on one local calendar date (`diary_id + entry_date`). Not a table; derived. Has an optional Daily Summary. |
| **Entry** | One capture: `text`, `audio`, `video`, `image` (a photo with a caption). May have an attached note. Has processing status. |
| **Media Asset** | Stored file belonging to an entry (original, normalized audio, compressed video, thumbnail). Encrypted. |
| **Transcript** | Text from audio/video, with segments + timestamps. Encrypted. |
| **Insight** | AI output for an entry: summary, key events, mood score, tags, entities. Encrypted. |
| **Chunk** | Searchable piece of an entry's text/transcript + embedding vector. |
| **Summary** | AI rollup for a period: daily / weekly / monthly, scoped to a diary (or all diaries). Encrypted. |
| **Conversation** | "Ask your diary" chat thread with messages and citations. Encrypted. |
| **Job** | Background work item (process media, transcribe, analyze, embed, rollup…). |

```
User 1───* Device
User 1───* Diary 1───* Entry 1───* MediaAsset
                          │ 1───0..1 Transcript
                          │ 1───0..1 Insight
                          │ 1───*    Chunk
Diary 1───* Summary (daily/weekly/monthly)
User 1───* Conversation 1───* Message
User 1───1 UserKey (wrapped DEK)
```

---

## 3. Scope: v1, v2, Out of Scope

### v1 (the showcase build)
- Email+password and Google sign-in; email verification; password reset; device sessions.
- Multiple diaries (CRUD, icon/color/theme, archive).
- Day pages timeline with page-flip UI.
- Text entries with rich, notebook-style editor and handwriting fonts.
- Audio and video recording in browser; upload of existing files.
- Automatic pipeline: normalize → transcribe → summarize/extract → embed.
- Live processing status.
- Daily + weekly summaries (automatic), on-demand regenerate (budgeted).
- Search (keyword + semantic, filter by diary/date/type).
- "Ask your diary" chat with citations linking to entries.
- Server-side envelope encryption of all content and media.
- Locked diaries (client-side E2E, AI disabled).
- AI consent toggle per user and per diary.
- Account export (ZIP) and account deletion (crypto-shredding).
- Guest demo without sign-up (Section 4.8).
- Fully deployed on free tiers with CI/CD, observability, backups.
- Backend fully ready for a mobile client (auth, resumable uploads, sync API, push abstraction).

### v2
- Android app (Expo) → APK; later iOS.
- AI captioning of photos.
- Monthly reflections, "year in review".
- Mood timeline & charts, gym progress metrics (structured extraction: sets/reps/weight/calories).
- Reminders / streaks.
- Export diary as a printable PDF "autobiography".
- Multilingual UI; Hinglish-friendly summaries.

### Out of scope (for now)
- Sharing diaries with other users / collaboration.
- Payments / subscriptions.
- Real-time collaborative editing.
- Training custom models.

---

## 4. Functional Requirements & User Stories

Format: **ID — story** → acceptance criteria.

### 4.1 Accounts & Auth
- **AUTH-1** — Sign up with email + password → password ≥ 10 chars, checked against common-password list; verification email sent; unverified users can log in but cannot upload media until verified.
- **AUTH-2** — Sign in with Google (OAuth 2.0 + PKCE) → works for web now and mobile later; links to existing email account if verified email matches.
- **AUTH-3** — Log in → returns access token (15 min) + refresh token (30 days, rotating). Web: refresh in httpOnly Secure SameSite=Lax cookie. Mobile: refresh in body → SecureStore. The website forwards `/v1/auth/*` to the API, so the cookie is first-party wherever the API is hosted (ADR 0022).
- **AUTH-4** — Refresh → old refresh token invalidated; reuse of an old token revokes the whole token family (theft detection).
- **AUTH-5** — Forgot password → time-limited single-use reset link; all sessions revoked after reset.
- **AUTH-6** — See and revoke devices ("Chrome on Windows", "Pixel 8 app").
- **AUTH-7** — Each account has a timezone in the API; the web app always uses Asia/Kolkata (ADR 0023).
- **AUTH-8** — Bot protection with Cloudflare Turnstile on signup / login / reset.

### 4.2 Diaries
- **DIA-1** — Create diary (name, emoji/icon, color, page theme, font) → appears in sidebar.
- **DIA-2** — Templates: Personal, Startup, Gym, Learning, Travel, Career, Relationship, Project (prefill icon/theme/AI extraction hints).
- **DIA-3** — Rename, reorder, archive, delete (soft delete 30 days → hard delete).
- **DIA-4** — Per-diary `ai_enabled` toggle. When off: no transcription to third-party providers (local-only fallback or none), no summaries, no embeddings.
- **DIA-5** — Locked diary (client-side encryption with passphrase). Cannot be converted back without passphrase. AI and server search disabled.

### 4.3 Entries & Day Pages
- **ENT-1** — Write a text entry on today's page (or any past date) → autosaves every few seconds (debounced) with version check.
- **ENT-2** — Format text (headings, bold, lists, checklists, quotes), choose handwriting font, page style (lined, dotted, blank, paper color).
- **ENT-3** — Record audio in the browser (pause/resume, max 30 min v1) → shows waveform & timer → uploads with progress → can attach a text note.
- **ENT-4** — Record video in the browser (max 10 min v1) → preview before saving.
- **ENT-5** — Upload existing audio/video files (formats: m4a, mp3, wav, ogg, webm, mp4, mov; size limits Section 22).
- **ENT-6** — Entry shows status chips: Uploading → Processing → Transcribing → Analyzing → Ready / Failed (retry button).
- **ENT-7** — Entry detail: player (audio/video), transcript with clickable timestamps, AI summary, key events, tags, mood.
- **ENT-8** — Edit transcript manually (corrections) → re-analysis is optional and budgeted.
- **ENT-9** — Move entry to another diary or date.
- **ENT-10** — Delete entry → removes media, transcript, chunks, insight; daily summary marked stale.
- **ENT-11** — Day page shows entries in chronological order + daily summary at top.
- **ENT-12** — Navigate: previous/next page, jump to date (calendar), "on this day" (v2).
- **ENT-13** — Entry `entry_date` is the **local date at capture time** (client-provided), not server UTC date. The web app uses Indian time (IST) whatever the device is set to.
- **ENT-14** — Photo with a caption: the browser sends an upright JPEG of at most 2048 px without location data; the caption is the entry's text (editable, analysed, searchable). The picture is never sent to AI.
- **ENT-15** — Quick capture: the home page opens on today with the first unlocked diary chosen and offers Write, Voice note and Photo, each in one tap; date and time are filled in.

### 4.4 AI Features
- **AI-1** — Per-entry: summary (2–4 sentences), key events (list), mood (−2..+2 + label), tags, entities (people, places, projects).
- **AI-2** — Daily summary per diary (generated nightly in user's timezone, from entry insights).
- **AI-3** — Weekly summary per diary (Monday 03:00 user's local time, from daily summaries).
- **AI-4** — Monthly reflection (v2).
- **AI-5** — Ask your diary: natural-language question → answer grounded only in user's entries, with citations [diary, date, entry]; says "I couldn't find that" when evidence is weak.
- **AI-6** — Scope ask to one diary, several, or all; and to a date range.
- **AI-7** — Regenerate summary on demand (counts against quota).
- **AI-8** — User sees remaining AI quota for today in settings.

### 4.5 Search
- **SRCH-1** — Keyword search across entries (text + transcripts + summaries).
- **SRCH-2** — Semantic search ("times I felt burnt out").
- **SRCH-3** — Filters: diary, date range, entry type, mood, tags.
- **SRCH-4** — Results highlight the matching snippet and jump to the entry (and timestamp for media).

### 4.6 Privacy & Account
- **PRIV-1** — AI consent: global toggle + per diary; explained in plain language which providers process data.
- **PRIV-2** — Export everything (JSON + media + Markdown per day) as ZIP, delivered via time-limited link.
- **PRIV-3** — Delete account → immediate session revoke, data key destroyed (crypto-shred), background purge of all rows/objects within 24h.
- **PRIV-4** — Privacy page describing the encryption model honestly.

### 4.7 Notifications
- **NOTIF-1** — Web: live entry status via SSE.
- **NOTIF-2** — Mobile (v2): push "Your entry is ready", daily reminder at chosen time.
- **NOTIF-3** — Email: verification, password reset, (optional) weekly summary digest — digest sends only a link, never diary content.

### 4.8 Demo Mode
Decided in ADR 0021. Offered only where `GUEST_DEMO=true` (API) and `NEXT_PUBLIC_GUEST_DEMO=true` (web).

- **DEMO-1** — "Try it free" (`/try`) needs no email or password. Each visitor gets a private account of their own with one empty diary, after choosing whether AI may be used.
- **DEMO-2** — Limits per guest: 5 recordings of up to 60 seconds, 60 entries, 100 MB (deleted entries count towards the first two). Starting a demo is limited per IP and in total (`GUEST_MAX_ACCOUNTS`); AI questions are limited per guest and per IP. Writing, recording and playback keep working when AI allowances run out.
- **DEMO-3** — "Add sample entries" fills a separate diary with fictional, already analysed entries, for visitors who would rather look around first.
- **DEMO-4** — A guest is signed out 24 hours after starting, and the hourly `expire_demos` job deletes the account as in PRIV-3. "End demo" does the same at once, without a password.

---

## 5. Non-Functional Requirements

| Area | Target |
|---|---|
| **Cost** | ₹0/month. Every component on a free tier or self-hosted on the free VM. |
| **Privacy** | All user content encrypted at rest (app-level), TLS in transit, no content in logs, least-privilege access. |
| **Security** | OWASP ASVS L2-inspired: Argon2id passwords, rotating refresh tokens, RLS, rate limits, CSP, input validation, dependency scanning. |
| **Performance** | p95 API latency < 200 ms for CRUD on the VM; day page load < 1.5 s; text entry autosave < 300 ms. |
| **Processing time** | 5-min audio entry ready (transcript + summary) in < 2 min when quota available. |
| **Availability** | Best-effort single VM; graceful degradation when AI providers are down (entries still saved; AI deferred). |
| **Durability** | Nightly encrypted DB backups; media in R2; restore drill documented. |
| **Scalability story** | Stateless API + workers horizontally scalable; queue-based processing; documented path to multi-node. |
| **Portability** | S3-compatible storage, Postgres, Redis, OpenAI-compatible AI clients — no hard lock-in. |
| **Accessibility** | WCAG 2.1 AA for the web app chrome; keyboard navigation; captions = transcripts. |
| **Mobile-ready** | Same API for web and mobile; resumable uploads; offline-first sync; device sessions. |

---

## 6. Tech Stack (with reasons)

### 6.1 Languages & tooling
| Tool | Choice | Why |
|---|---|---|
| Language | **TypeScript (strict)** everywhere | Shared types/schemas across API, worker, web, mobile |
| Runtime | **Node.js 26 LTS** | Current LTS (Dec 2026), native fetch, good crypto |
| Package manager | **pnpm** workspaces | Fast, disk-efficient monorepo |
| Monorepo | **Turborepo** | Cached builds/tests per package |
| Lint/format | **ESLint (flat config) + Prettier** | Standard |
| Git hooks | **lefthook** or husky + lint-staged | Lint/typecheck before commit |
| Commits | Conventional commits + commitlint | Clean history, changelog |

### 6.2 Backend
| Concern | Choice | Why |
|---|---|---|
| HTTP framework | **Fastify 5** | Fast, schema-first, great plugin system |
| Validation | **Zod** + `fastify-type-provider-zod` | One schema → validation + types + OpenAPI |
| API docs | **@fastify/swagger + Scalar UI** | OpenAPI 3.1 generated from Zod |
| ORM / migrations | **Drizzle ORM + drizzle-kit** | SQL-first, typed, supports pgvector & raw SQL for RLS |
| Database | **PostgreSQL 18 + pgvector** (`pgvector/pgvector:pg18` image; native `uuidv7()`) | Relational + vectors + full-text in one DB |
| Cache / queue backend | **Redis 7** (or Valkey) | Rate limits, BullMQ, caching, pub/sub for SSE |
| Job queue | **BullMQ** + Postgres **outbox** table | Reliable, retries, backoff, DLQ, repeatable jobs |
| Object storage | **S3 API**: SeaweedFS locally, **Cloudflare R2** in prod | Free egress, S3-compatible |
| Media processing | **ffmpeg** (in worker image) | Transcode, extract audio, thumbnails, silence trim |
| Auth | Own implementation: **argon2** (passwords), **jose** (JWT), Google OAuth by hand (ADR 0025) | Full control, mobile-friendly, great learning |
| Email | **Resend** free tier (or Brevo) | Verification/reset emails |
| Bot protection | **Cloudflare Turnstile** | Free CAPTCHA alternative |
| Crypto | Node `crypto` (AES-256-GCM, HKDF), **libsodium (sumo build, for Argon2id)** for client-side locked diaries | Standard, audited primitives |
| Logging | **pino** (JSON) | Fast structured logs with redaction |
| Telemetry | **OpenTelemetry** SDK → Grafana Cloud | Traces, metrics, logs |
| Errors | **Sentry** (free developer plan) | Exceptions with stack traces (scrub PII) |

### 6.3 AI
| Concern | Primary | Fallback(s) |
|---|---|---|
| Transcription | **Groq Whisper** (`whisper-large-v3-turbo`) | Local **whisper.cpp** on VM (slow, private) |
| LLM — extraction/summaries | **Gemini Flash-Lite / Flash** (free tier) | Groq Llama (small/fast) → local **Ollama** small model → defer |
| LLM — Ask your diary | Gemini Flash | Groq Llama 70B-class → defer with message |
| Embeddings | **Local**: `multilingual-e5-small` (384-dim, handles Hindi/Hinglish) via `@huggingface/transformers` (ONNX, CPU) | — (local only; no third party) |
| Client lib | OpenAI-compatible HTTP clients wrapped by the AI Gateway | Swap providers via config |

> Model names on free tiers change often. Keep model IDs in config (`ai.providers.*.model`), never hard-coded.

### 6.4 Web frontend
| Concern | Choice |
|---|---|
| Framework | **Next.js (App Router)** — but **all business logic in the API**; Next.js is a client |
| Styling | **Tailwind CSS** + **shadcn/ui** (Radix primitives) |
| Data fetching | **TanStack Query** + generated typed API client |
| Forms | react-hook-form + Zod resolver (shared schemas) |
| Editor | **Tiptap** (ProseMirror) with custom notebook styling |
| Fonts | Inter (UI) + handwriting: Caveat, Kalam, Patrick Hand, Homemade Apple (Google Fonts) |
| Animation | Framer Motion (page flip, transitions) |
| Recording | MediaRecorder API (+ `getUserMedia`), waveform via Web Audio API |
| Uploads | Custom resumable multipart uploader (shared logic with mobile) |
| Media playback | `<audio>/<video>` with Range requests to decrypting stream endpoint |
| PWA | Installable, offline shell (later) |
| E2E tests | Playwright |

### 6.5 Mobile (Phase 6)
| Concern | Choice |
|---|---|
| Framework | **Expo (React Native)** + Expo Router |
| Audio/video | expo-audio, expo-camera / expo-video |
| Secure storage | expo-secure-store (Android Keystore) |
| Offline queue | expo-sqlite (local outbox of pending entries/uploads) |
| Background upload | expo-background-task / expo-file-system upload tasks |
| Push | expo-notifications + **Firebase Cloud Messaging** |
| Build | `eas build --local` or `npx expo run:android` → APK (free, local) |
| Shared code | `packages/shared` (schemas, API client, upload logic, crypto helpers for locked diaries) |

### 6.6 Infra & Ops
| Concern | Choice |
|---|---|
| Compute | **Oracle Cloud Always Free Ampere A1 VM** (plan for 2 OCPU / 12 GB; Ubuntu 24.04 ARM) |
| Containers | Docker + **Docker Compose** (v1). k3s optional later |
| Reverse proxy / TLS | **Caddy** (auto HTTPS) — or **Cloudflare Tunnel** (no open ports) |
| DNS / CDN / WAF | **Cloudflare** free plan |
| Web hosting | **Vercel Hobby** (simplest) or Cloudflare Workers via OpenNext; fallback: same VM |
| CI/CD | **GitHub Actions** → build multi-arch (arm64) images → **GHCR** → SSH deploy (`docker compose pull && up -d`) |
| Secrets | `.env` on server (chmod 600), **SOPS + age** for encrypted secrets in repo |
| Observability | **Grafana Cloud Free** (metrics, logs, traces), Sentry, UptimeRobot / Better Stack (uptime) |
| Backups | Nightly `pg_dump` → encrypted with **age** → R2 `backups` bucket (7 daily + 4 weekly) |
| Load testing | **k6** |
| Security scanning | GitHub Dependabot, CodeQL, `pnpm audit`, Trivy image scan |

---

## 7. Free-Tier Budget & Hosting Map

> Figures checked December 2026 — **re-verify before relying on them**; free tiers change often. The system must degrade gracefully when any limit is hit.

| Service | Free allowance (approx.) | What we use it for | Design implication |
|---|---|---|---|
| Oracle Cloud A1 | ~2 OCPU / 12 GB RAM safe plan (was 4/24), 200 GB block storage | API, worker, Postgres, Redis, Caddy, local models | One VM → keep memory budget per container (Section 20.4) |
| Cloudflare R2 | 10 GB-month storage, 1M writes, 10M reads/month, free egress | Encrypted media, backups, exports | Compress video, per-user storage quota, purge inbox quickly |
| Groq | Whisper ≈ 20 RPM / 2,000 RPD, 25 MB file limit (reports of cuts possible) | Transcription | Chunk audio ≤ 10 min / < 25 MB, queue + local fallback |
| Gemini API | Free tier on Flash / Flash-Lite with low RPM/RPD; free-tier data may be used by provider | Summaries, Q&A | AI Gateway budgets, minimal text, consent toggle |
| Grafana Cloud | 14-day retention, ~50 GB logs | Observability | Sample traces, drop debug logs in prod |
| Vercel Hobby | Personal, non-commercial | Next.js web | Fine for portfolio |
| Cloudflare Turnstile / DNS | Free | Bot protection, DNS, TLS edge | — |
| Resend | Small daily/monthly email quota | Verification/reset | Rate-limit email sends per user |
| Firebase Cloud Messaging | Free | Mobile push (v2) | — |
| GitHub Actions / GHCR | Free for public repos | CI/CD, images | Keep repo public for showcase |
| Sentry | Free developer plan | Error tracking | Scrub PII, sample |

---

## 8. System Architecture

### 8.1 High-level diagram

```mermaid
flowchart LR
  subgraph Clients
    W[Web app - Next.js]
    M[Android app - Expo, Phase 6]
  end

  subgraph Edge
    CF[Cloudflare DNS / WAF / Turnstile]
  end

  subgraph VM[Oracle A1 VM - Docker Compose]
    CADDY[Caddy reverse proxy + TLS]
    API[API service - Fastify]
    WK[Worker service - BullMQ consumers]
    SCH[Scheduler - repeatable jobs]
    PG[(PostgreSQL 18 + pgvector)]
    RD[(Redis)]
    LM[Local models: e5 embeddings, whisper.cpp, Ollama]
  end

  R2[(Cloudflare R2: media, backups, exports)]
  GROQ[Groq Whisper / LLM]
  GEM[Gemini API]
  OTEL[Grafana Cloud + Sentry]
  FCM[Firebase Cloud Messaging]
  MAIL[Resend email]

  W --> CF --> CADDY --> API
  M --> CF
  W -. presigned multipart upload .-> R2
  M -. presigned multipart upload .-> R2
  API --> PG
  API --> RD
  API --> R2
  API -- outbox --> RD
  RD --> WK
  SCH --> RD
  WK --> PG
  WK --> R2
  WK --> LM
  WK -- AI Gateway --> GROQ
  WK -- AI Gateway --> GEM
  WK --> FCM
  API --> MAIL
  API --> OTEL
  WK --> OTEL
```

### 8.2 Components & responsibilities

| Component | Responsibilities |
|---|---|
| **API** | Auth, sessions, diaries, entries, upload orchestration (presigned URLs), media streaming (decrypt + range), search, ask (sync request → retrieval + LLM via gateway with tight budget), sync, settings, export/delete requests, SSE events, outbox writes. Stateless. |
| **Worker** | Consumes queues: media processing, transcription, analysis, embeddings, rollups, export, purge, account deletion, key rotation, push notifications. Hosts the **AI Gateway** (shared module also used by API for Ask). |
| **Scheduler** | Repeatable jobs: per-timezone nightly daily summaries, weekly summaries, inbox purge, guest demo expiry, backups trigger, stale-job reaper, outbox relay (if not in API). |
| **Postgres** | Source of truth; RLS for tenant isolation; full-text (`tsvector`) + pgvector (HNSW). |
| **Redis** | BullMQ queues, rate-limit buckets (API + AI providers), quota counters, SSE pub/sub, short caches. |
| **R2** | Encrypted media objects, temporary inbox uploads, export ZIPs, DB backups. |
| **Local models** | Embeddings (always), whisper.cpp + Ollama (fallback / private mode). |

### 8.3 Key architectural principles
1. **API-first, client-agnostic.** Web and mobile are equal clients of `/v1`.
2. **Async by default** for anything slow (media, AI). API returns fast; status pushed via SSE/push.
3. **Idempotency everywhere.** Client-generated UUIDs + `Idempotency-Key` header; idempotent jobs.
4. **Outbox pattern** for reliable DB-write → job-enqueue.
5. **Encryption at the application layer**, keys per user, envelope encryption.
6. **AI behind a gateway** with rate limits, budgets, priorities, fallbacks, usage accounting.
7. **Graceful degradation**: AI down ≠ app down.
8. **Observability built-in** from Phase 1.0.

---

## 9. Key Flows (Sequence Diagrams)

### 9.1 Login & token refresh

```mermaid
sequenceDiagram
  participant C as Client (web/mobile)
  participant A as API
  participant DB as Postgres
  C->>A: POST /v1/auth/login {email, password, device}
  A->>DB: verify argon2id hash, create device_session + refresh family
  A-->>C: accessToken (15m) + refreshToken (cookie for web / body for mobile)
  Note over C: access token expires
  C->>A: POST /v1/auth/refresh (refresh token)
  A->>DB: check token hash is current in family
  alt valid
    A->>DB: rotate (mark old used, store new hash)
    A-->>C: new access + refresh
  else reused old token
    A->>DB: revoke entire family (theft)
    A-->>C: 401 AUTH_REFRESH_REUSED
  end
```

### 9.2 Text entry (autosave)

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant K as Key Service
  participant DB as Postgres
  C->>A: PUT /v1/entries/{clientUuid} {diaryId, entryDate, contentDoc, version}
  A->>K: getDEK(userId) (cached, short TTL)
  A->>A: encrypt content (AES-256-GCM, AAD=user|entry|field)
  A->>DB: upsert entry if version matches (else 409)
  A->>DB: insert outbox {type: entry.text_changed}
  A-->>C: 200 {version+1}
  Note over A,DB: outbox relay -> queue -> (debounced 2 min) analyze + embed
```

### 9.3 Audio/video upload & processing pipeline

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant R2 as R2 (inbox)
  participant Q as Queue
  participant W as Worker
  participant AI as AI Gateway
  C->>A: POST /v1/uploads {entryId(clientUuid), mime, size, sha256}
  A-->>C: uploadId + presigned part URLs (inbox/{user}/{upload})
  loop each 8MB part (resumable)
    C->>R2: PUT part
  end
  C->>A: POST /v1/uploads/{id}/complete (server lists the parts itself)
  A->>R2: CompleteMultipartUpload
  A->>A: entry.status = UPLOADED, outbox media.uploaded
  A-->>C: 202 Accepted
  Q->>W: process_media
  W->>R2: download inbox object
  W->>W: ffprobe validate, ffmpeg normalize (audio 16kHz mono opus; video 720p H.264), thumbnail, silence trim copy for STT
  W->>W: encrypt outputs in 64KB chunks with user DEK
  W->>R2: put encrypted objects (media/{user}/{entry}/...), delete inbox object
  W->>Q: transcribe
  Q->>W: transcribe
  W->>AI: transcribe chunks (Groq -> whisper.cpp)
  W->>W: merge segments, encrypt transcript, save
  W->>Q: analyze_entry, embed_entry
  W->>AI: summary/events/mood/tags (JSON)
  W->>W: embed locally, save chunks
  W-->>C: SSE / push "entry.ready"
```

### 9.4 Ask your diary

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant DB as Postgres
  participant AI as AI Gateway
  C->>A: POST /v1/ask {question, scope{diaryIds, from, to}, conversationId?}
  A->>A: check user quota + cache (question hash + data version)
  A->>A: parse temporal intent ("first", "this year", "happiest")
  A->>A: embed question locally
  A->>DB: hybrid search (FTS + vector, RLS-scoped, date filters) -> top K chunks
  A->>A: decrypt chunk texts in memory
  alt evidence weak
    A-->>C: "I couldn't find that in your diaries" + closest matches
  else
    A->>AI: grounded prompt with numbered sources (priority=interactive)
    AI-->>A: answer with [n] citations (JSON)
    A->>A: validate citations exist, encrypt + store message
    A-->>C: answer + citations (diary, date, entryId, timestamp)
  end
```

### 9.5 Nightly daily summary (per timezone)

```mermaid
sequenceDiagram
  participant S as Scheduler
  participant Q as Queue
  participant W as Worker
  participant AI as AI Gateway
  S->>S: every 15 min: due_rollups(now) — diary-days past local 02:00 (weeks: Monday 03:00) with analysed entries and no fresh summary (ADR 0017)
  S->>Q: daily_rollup {userId, diaryId, periodStart} (low priority, job id = diary + day + last change)
  Q->>W: daily_rollup
  W->>W: skip if fresh, diary AI off or nothing analysed; one entry → summary from its insight (no AI)
  W->>AI: summarise from entry insights (not raw transcripts)
  alt quota exhausted
    W->>Q: re-schedule after quota reset
  else
    W->>W: encrypt + save summary(period=day)
  end
```

### 9.6 Mobile offline sync (Phase 6, API built in Phase 1.14)

```mermaid
sequenceDiagram
  participant M as Mobile app
  participant L as Local SQLite outbox
  participant A as API
  M->>L: record entry offline (clientUuid, entryDate local, file path)
  Note over M: network returns
  M->>A: PUT /v1/entries/{clientUuid} (idempotent)
  M->>A: resumable upload (parts, resume from last ETag)
  M->>A: GET /v1/sync?cursor=abc
  A-->>M: changes since cursor (diaries, entries, statuses, summaries, tombstones) + newCursor
```

---

## 10. Monorepo Structure

```
lifebook/
├── CLAUDE.md
├── README.md
├── docs/
│   ├── SPEC.md                 # this file
│   ├── PROGRESS.md             # phase checklist status
│   ├── adr/                    # architecture decision records
│   ├── runbooks/               # deploy, restore, rotate keys, incident
│   └── diagrams/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── app.ts                  # buildApp() for tests
│   │   │   ├── config/                 # zod-validated env
│   │   │   ├── plugins/                # auth, db, redis, otel, rate-limit, errors, swagger
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── devices/
│   │   │   │   ├── diaries/
│   │   │   │   ├── entries/
│   │   │   │   ├── uploads/
│   │   │   │   ├── media/
│   │   │   │   ├── search/
│   │   │   │   ├── ask/
│   │   │   │   ├── summaries/
│   │   │   │   ├── sync/
│   │   │   │   ├── events/             # SSE
│   │   │   │   ├── account/            # export, delete, settings, consent
│   │   │   │   └── health/
│   │   │   └── lib/
│   │   └── test/
│   ├── worker/
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── queues/                 # queue definitions
│   │   │   ├── processors/             # process-media, transcribe, analyze, embed, rollups, export, purge, delete-account, rotate-keys, notify
│   │   │   ├── media/                  # ffmpeg wrappers
│   │   │   ├── embeddings/
│   │   │   └── scheduler/
│   │   └── test/
│   ├── web/                            # Next.js
│   └── mobile/                         # Expo (Phase 6)
├── packages/
│   ├── shared/                         # zod schemas, types, error codes, constants
│   ├── api-client/                     # generated from OpenAPI
│   ├── db/                             # drizzle schema, migrations, RLS SQL, seed
│   ├── crypto/                         # envelope encryption, chunked stream crypto, client E2E helpers
│   ├── upload/                         # resumable multipart uploader (web + mobile)
│   ├── config/                         # eslint, tsconfig, prettier presets
│   ├── observability/                  # otel + pino setup
│   └── ai-gateway/                     # providers, limiter, budget, router, usage, prompts
├── infra/
│   ├── docker/                         # Dockerfiles (api, worker), compose files
│   │   ├── compose.dev.yml
│   │   ├── compose.prod.yml
│   │   └── Caddyfile
│   ├── scripts/                        # backup.sh, restore.sh, bootstrap-vm.sh
│   └── k6/                             # load tests
├── .github/workflows/                  # ci.yml, deploy.yml, codeql.yml
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

---

## 11. Data Model (Database Schema)

All tables: `id uuid primary key` (UUIDv7 via Postgres 18 `uuidv7()` default; clients may supply their own), `created_at timestamptz default now()`, `updated_at timestamptz`. Encrypted columns are `bytea` named `*_enc` holding `nonce || ciphertext || tag` with `key_version int` stored alongside.

### 11.1 Identity & sessions
```
users
  id, email citext unique, email_verified_at, password_hash (nullable for OAuth-only),
  display_name, timezone text (IANA), locale, status (active|disabled|deleting),
  ai_consent boolean default false, ai_consent_at, storage_used_bytes bigint,
  is_demo boolean default false, demo_expires_at, deleted_at

oauth_accounts
  id, user_id fk, provider ('google'), provider_user_id, unique(provider, provider_user_id)

devices
  id, user_id fk, name ("Chrome on Windows"), platform (web|android|ios),
  app_version, push_token (encrypted), last_seen_at, revoked_at

refresh_tokens
  id, user_id, device_id, family_id uuid, token_hash (sha256), parent_id,
  expires_at, used_at, revoked_at, created_ip, user_agent

email_tokens
  id, user_id, purpose (verify|reset), token_hash, expires_at, used_at

user_keys
  user_id pk, wrapped_dek bytea, kek_version int, dek_version int, created_at, rotated_at
```

### 11.2 Diaries & entries
```
diaries
  id (client uuid allowed), user_id, name_enc, icon, color, template,
  theme jsonb (font, paper, lines), sort_order int, ai_enabled boolean default true,
  locked boolean default false, lock_salt bytea, lock_kdf_params jsonb,
  archived_at, deleted_at, version int

entries
  id (client uuid), user_id, diary_id, entry_date date (user-local), recorded_at timestamptz,
  tz_offset_minutes int, type (text|audio|video|image),
  title_enc, content_enc (Tiptap JSON, encrypted), note_enc,
  status (DRAFT|UPLOADING|UPLOADED|PROCESSING_MEDIA|TRANSCRIBING|ANALYZING|EMBEDDING|READY|FAILED|LOCKED),
  failure_code, failure_detail, attempts int,
  duration_seconds int, word_count int, content_hash text (HMAC keyed per user, not a plain hash),
  key_version int, version int default 1, deleted_at
  index (user_id, diary_id, entry_date), index (user_id, updated_at)

media_assets
  id, entry_id, user_id, kind (original_inbox|audio_normalized|audio_stt|video_720p|thumbnail|photo),
  storage_key, mime, size_bytes, duration_seconds, width, height,
  encrypted boolean, chunk_size int, sha256 (of plaintext), key_version, deleted_at

uploads
  id, user_id, entry_id, storage_key (inbox), s3_upload_id, mime, size_bytes, sha256,
  part_size int, status (initiated|completed|aborted|expired), expires_at
```

### 11.3 AI outputs
```
transcripts
  entry_id pk, user_id, language, text_enc, segments_enc (json: [{start,end,text}]),
  provider, model, edited_by_user boolean, key_version, created_at

transcript_parts                     -- finished chunks of a transcription in progress (ADR 0009)
  id, entry_id, user_id, asset_id, ordinal, result_enc, provider, model, key_version, created_at
  unique (entry_id, asset_id, ordinal); deleted when the transcript is saved

entry_insights
  entry_id pk, user_id, summary_enc, events_enc, tags text[] (encrypted? see 14.6),
  mood_score smallint, mood_label text, entities_enc, metrics_enc (template metrics, e.g. gym),
  source_hash (hash of the analysed text; unchanged + not stale = skip), prompt_version, model, created_at, stale boolean

chunks
  id, user_id, entry_id, diary_id, entry_date, source (text|transcript|summary),
  ordinal int, text_enc, start_sec, end_sec,
  tsv tsvector,             -- see 14.6 tradeoff
  embedding vector(384),
  index hnsw (embedding vector_cosine_ops), index gin (tsv)

summaries
  id, user_id, diary_id nullable (null = all diaries), period (day|week|month),
  period_start date, period_end date, content_enc, source_entry_ids uuid[],
  stale boolean, prompt_version, model, generated_at
  unique (user_id, diary_id, period, period_start)

conversations
  id, user_id, title_enc, scope jsonb, created_at

messages
  id, conversation_id, user_id, role (user|assistant), content_enc,
  citations jsonb (entry ids, dates, offsets — no content), tokens_in, tokens_out, created_at
```

### 11.4 System
```
outbox
  id bigserial, aggregate_type, aggregate_id, event_type, payload jsonb (ids only, no content),
  created_at, published_at, attempts

jobs_log           -- optional audit of job runs (no content)
  id, job_name, entity_id, status, attempt, duration_ms, error_code, created_at

ai_usage
  id, user_id nullable, provider, model, purpose (transcribe|analyze|rollup|ask|embed),
  requests int, tokens_in int, tokens_out int, audio_seconds int, day date,
  unique (user_id, provider, model, purpose, day)

audit_log
  id, user_id, actor (user|system|worker), action (login, decrypt_for_ai, export, delete_account, key_rotate, ...),
  target_type, target_id, ip, user_agent, created_at

sync_changes (or derive from updated_at + tombstones)
  id bigserial (cursor), user_id, entity_type, entity_id, op (upsert|delete), changed_at

idempotency_keys
  key, user_id, request_hash, response_status, response_body jsonb, created_at (TTL 24h)
```

### 11.5 Row-Level Security
```sql
ALTER TABLE entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY entries_owner ON entries
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
-- app_current_user_id() = NULLIF(current_setting('app.user_id', true), '')::uuid  → unset means no rows.
-- Same for every user-owned table.
-- API sets `SET LOCAL app.user_id = '<id>'` at the start of each transaction.
-- Workers use a dedicated role; they also SET LOCAL app.user_id per job.
-- Migrations/admin use a separate owner role (BYPASSRLS) never used by app code.
```
- Table owners bypass RLS unless `FORCE ROW LEVEL SECURITY` is set: tables are owned by `lifebook_owner`, and every user-owned table also gets `ALTER TABLE ... FORCE ROW LEVEL SECURITY`.
- `SET LOCAL` only lives inside a transaction, so every request/job that touches user data runs inside `withUser(userId, tx => ...)`, which opens the transaction.


---

## 12. API Specification

**Conventions**
- Base: `https://api.<domain>/v1`. JSON. UTF-8.
- Auth: `Authorization: Bearer <accessToken>`.
- Errors: RFC 9457 `application/problem+json` with `code` (Section 23).
- Idempotency: `Idempotency-Key` header required on POSTs that create things (uploads, ask, export).
- Pagination: cursor-based `?cursor=&limit=` → `{ items, nextCursor }`.
- Concurrency: `version` field on mutable resources; mismatch → `409 VERSION_CONFLICT`.
- Client info: `X-Client: web/1.4.0` or `android/0.3.0`; `X-Device-Id`.
- Rate limits: `RateLimit-*` headers; 429 with `Retry-After`.

### 12.1 Auth & devices
| Method | Path | Notes |
|---|---|---|
| POST | /auth/register | email, password, displayName, timezone, turnstileToken |
| POST | /auth/verify-email | token |
| POST | /auth/resend-verification | rate-limited |
| POST | /auth/login | email, password, device{name, platform}, turnstileToken |
| POST | /auth/guest | timezone, aiConsent, device → session like login; 404 when the demo is off, 503 `DEMO_FULL` |
| POST | /demo/samples | guests only: adds the sample diary, idempotent |
| POST | /auth/google | code + codeVerifier (PKCE), timezone, device → session like login; 404 when not set up, 403 `EMAIL_NOT_VERIFIED` (A7) |
| POST | /auth/refresh | cookie (web) or body (mobile) |
| POST | /auth/logout | revoke current device |
| POST | /auth/forgot-password | always 202 (no user enumeration) |
| POST | /auth/reset-password | token, newPassword |
| GET | /me | profile, settings, quotas |
| PATCH | /me | displayName, timezone, locale |
| GET | /devices | list |
| DELETE | /devices/{id} | revoke |
| PUT/DELETE | /devices/current/push-token | this phone's push token |

### 12.2 Diaries
| Method | Path | Notes |
|---|---|---|
| GET | /diaries | list (incl. archived flag) |
| PUT | /diaries/{id} | create-or-update with client UUID (idempotent) |
| PATCH | /diaries/{id} | partial update, version |
| POST | /diaries/{id}/archive · /unarchive | |
| DELETE | /diaries/{id} | soft delete |
| POST | /diaries/{id}/lock | Argon2id params + verifier from the client (one-way; diaries without entries only; AI off) |
| PUT | /diaries/reorder | ordered ids |

### 12.3 Entries & day pages
| Method | Path | Notes |
|---|---|---|
| GET | /diaries/{id}/pages?from=&to= | list of dates with entry counts + summary flags (calendar/timeline) |
| GET | /diaries/{id}/pages/{date} | entries of that day + daily summary |
| PUT | /entries/{id} | create-or-update (client UUID), type, entryDate, content, version |
| GET | /entries/{id} | detail (transcript, insight and media have their own endpoints); `failureCode` while FAILED |
| GET | /entries/{id}/insight | decrypted insight (summary, events, mood, tags, entities), `stale`; null before analysis |
| GET | /entries/{id}/transcript | decrypted transcript with segments |
| PATCH | /entries/{id} | move diary/date, edit note/title, version |
| PATCH | /entries/{id}/transcript | manual corrections |
| PUT | /entries/{id}/locked | locked diaries: client-sealed `lockedContent`, stored as is, status LOCKED, no pipeline |
| POST | /entries/{id}/reanalyze | 202 {status, remaining}; charges `reanalyze` (5/day); voice/video go READY → ANALYZING |
| POST | /entries/{id}/retry | FAILED only; 202 {status, step}; resumes at the first step whose output is missing |
| DELETE | /entries/{id} | soft delete → purge job |

### 12.4 Uploads & media
| Method | Path | Notes |
|---|---|---|
| POST | /uploads | {entryId, type (audio\|video\|image), mime, sizeBytes, sha256, caption (photos)} → uploadId, partSize, presigned part URLs (first N) |
| GET | /uploads/{id} | status + uploaded parts (for resume) |
| POST | /uploads/{id}/parts | request more presigned part URLs |
| POST | /uploads/{id}/complete | {parts:[{partNumber, etag}]} → 202 |
| DELETE | /uploads/{id} | abort |
| GET | /media/{assetId}/stream | decrypting stream with HTTP Range support (short-lived signed token in query for `<video>` tags) |
| GET | /media/{assetId}/token | issue 5-min playback token |

### 12.5 AI, search, summaries
| Method | Path | Notes |
|---|---|---|
| GET | /search?q=&diaryIds=&from=&to=&type=&mode=hybrid|keyword|semantic&limit= | one result per entry: title, snippet, source, playback times, score; `degraded` when hybrid fell back to keywords |
| POST | /ask | {question, scope?, conversationId?} → {conversationId, messageId, kind: answer\|not_found\|list, answer, grounded, citations, matches, cached} |
| GET | /conversations · /conversations/{id} | history |
| DELETE | /conversations/{id} | |
| GET | /summaries?diaryId=&period=day\|week&from=&to= | decrypted summaries of one diary, oldest first |
| POST | /summaries/regenerate | {diaryId, period, periodStart} → 202 {status, remaining}; charges `regenerate_summary` (5/day); 422 when nothing to summarise |
| GET | /ai/quota | remaining today per feature |

### 12.6 Sync, events, account
| Method | Path | Notes |
|---|---|---|
| GET | /sync?cursor=&limit= | change feed incl. tombstones → newCursor |
| GET | /events | SSE stream: entry.status_changed, entry.ready, summary.ready, export.ready |
| GET/PATCH | /settings | `aiConsent` (audited); per-diary AI is on the diary |
| POST | /account/export | 202; one pending export per user; SSE `export.ready` when built; ZIP kept 24h |
| GET | /account/exports · /account/exports/{id} | recent exports / one export's status |
| GET | /account/exports/{id}/token · /file?t= | 5-min download token; decrypted ZIP download |
| POST | /account/delete | password re-auth (wrong → 403; guests have none) → sessions revoked, key destroyed, purge job |
| GET | /healthz · /readyz | liveness / readiness (DB, Redis) |
| GET | /metrics | Prometheus (internal only) |

---

## 13. Entry Processing Pipeline & State Machine

### 13.1 States
```
text entries:   DRAFT ──save──▶ READY  (analysis/embedding run in background; entry stays READY,
                                         insight shows "analyzing…" via insight.stale)

media entries:
 UPLOADING ─complete─▶ UPLOADED ─▶ PROCESSING_MEDIA ─▶ TRANSCRIBING ─▶ ANALYZING ─▶ EMBEDDING ─▶ READY
     │                    │               │                  │              │            │
     └──────────────▶ FAILED (failure_code, attempts) ◀──────┴──────────────┴────────────┘
                                   │
                              retry (manual/auto) → resumes from last successful step

 AI_DEFERRED (sub-state flag): quota exhausted → stays at TRANSCRIBING/ANALYZING with `deferred_until`;
 entry is playable as soon as PROCESSING_MEDIA finishes.
 ai_enabled=false diary → PROCESSING_MEDIA ─▶ READY (skip AI) or local-only transcription if user opts in.
 locked diary → LOCKED (server stores ciphertext blobs only; no pipeline).
```

### 13.2 Queues
| Queue | Job | Priority | Concurrency | Retries / backoff |
|---|---|---|---|---|
| media | process_media | normal | 1 (CPU-heavy ffmpeg) | 3, exp 30s |
| stt | transcribe | normal | 2 | 5, exp 1m, respects gateway wait |
| ai | analyze_entry | normal | 2 | 5, exp |
| ai-interactive | (Ask runs in API, but uses same gateway priority lane) | high | — | — |
| embed | embed_entry | normal | 1 | 3 |
| rollup | daily_rollup / weekly_rollup | low | 1 | 5, reschedule on quota |
| maintenance | schedule_rollups (every 15 min), expire_uploads, purge_deleted, reap_stuck, expire_exports, expire_demos, backup | low | 1 | 3 |
| account | export_account, delete_account, rotate_keys | low | 1 | 5 |
| notify | push / email | normal | 2 | 5 |

### 13.3 Rules
- Every job payload contains **IDs only** (never content).
- Each processor checks current state first and exits if already done (idempotent).
- Jobs use BullMQ `jobId` = deterministic dedup key (e.g. `transcribe:{entryId}:{attempt-epoch}`).
- After max retries → DLQ (`failed` set) + entry `FAILED` + Sentry event + metric.
- **Reaper** job every 10 min: entries stuck in a processing state > 30 min → re-enqueue or fail.
- Text-change analysis is **debounced** (2 min after last edit) to avoid burning tokens while typing.
- Pipeline step outputs are stored before advancing state (so retries resume, not restart).

### 13.4 Media processing details
- Validate with `ffprobe`: real container/codec matches allowed list; duration within limit; reject otherwise (`MEDIA_INVALID`).
- Audio: normalize to Opus 32 kbps mono 16 kHz for playback **and** STT (tiny files). Keep original? **No** (storage budget) — keep normalized only; original deleted from inbox.
- STT copy: apply `silenceremove` for transcription only (reduces billed/rate-limited seconds); **Decision (v1):** no silence trimming; transcribe the normalized audio as-is so segment timestamps map 1:1 to playback. Revisit in v2 if Groq audio-seconds become the bottleneck.
- Chunk for STT: ≤ 10 min per chunk with 2-second overlap, each < 25 MB.
- Video: H.264 720p, CRF ~28, `-preset veryfast`, AAC 64 kbps → audio track extracted for STT; poster thumbnail (WebP) at 1s.
- Photo: JPEG up to 10 MB and 4096 px a side, drawn again at up to 2048 px (drops metadata) → `photo`; the entry goes straight to READY and its caption follows the text path (`entry.text_changed`).
- Encrypt outputs with chunked AES-256-GCM (Section 14.4) while uploading to `media/`. Thumbnails are JPEG (changed in v1.10).
- Update `users.storage_used_bytes`; enforce quota.

---

## 14. Encryption & Privacy Design

### 14.1 Threat model (what we protect against)
| Threat | Mitigation |
|---|---|
| DB dump / backup leak | Content columns encrypted with per-user DEKs; DEKs wrapped by KEK stored outside DB/backups |
| R2 bucket leak | Media objects encrypted; bucket private; presigned URLs short-lived |
| Curious developer browsing DB | Ciphertext only; decryption requires KEK + audited code path |
| Cross-tenant data access bug | RLS + user_id scoping + tests |
| Token theft | Short access tokens, rotating refresh with reuse detection, device revoke |
| AI provider retention | Consent toggle, minimal text, local embeddings, local fallback models, per-diary AI off |
| Server compromise (live) | **Not fully protected** (server must decrypt for AI) → locked diaries for users who need full E2E |

### 14.2 Key hierarchy
```
KEK (Key Encryption Key)  — 256-bit, from env/secret file (or a cloud KMS); versioned: KEK_V1, KEK_V2…
   │  wraps (AES-256-GCM, AAD = "user-dek|{userId}|v{dekVersion}")
   ▼
DEK per user (Data Encryption Key) — 256-bit random, stored wrapped in user_keys
   │  HKDF-SHA256 derives purpose subkeys:
   ├── k_content   (entries, notes, titles, diary names)
   ├── k_ai        (transcripts, insights, summaries, messages, chunk text)
   └── k_media     (media objects)
```
- KEK never stored in Postgres or backups; lives in `/etc/lifebook/kek` (root-only, mounted read-only into containers) and in your password manager. Backups are useless without it — **store it safely**.

### 14.3 Field encryption
- Algorithm: AES-256-GCM, random 96-bit nonce per encryption.
- Stored format: `version(1 byte) | nonce(12) | ciphertext | tag(16)`.
- **AAD binds context**: `"{table}|{column}|{rowId}|{userId}"` → ciphertext can't be copy-pasted into another row/user.
- DEK cache: in-memory LRU, TTL 5 min, per process; zeroize on eviction where possible.
- Every decryption for AI processing writes an `audit_log` row (`decrypt_for_ai`, entry id, purpose) — batched.

### 14.4 Media encryption (streamable)
- Chunked AEAD: plaintext split into 64 KiB chunks; each chunk encrypted with AES-256-GCM, nonce = `base_nonce XOR chunk_index`, AAD = `"{assetId}|{chunkIndex}|{isLast}"` (prevents reordering/truncation).
- Object layout: `header (magic, version, chunk_size, base_nonce, plaintext_size) | chunk0 | chunk1 | …`.
- **Range playback:** `/media/{id}/stream` maps requested plaintext byte range → chunk indices → fetches those ciphertext ranges from R2 → decrypts → streams. Enables seeking in `<video>` without decrypting the whole file.

### 14.5 Upload path privacy
- Clients upload raw media to `inbox/{userId}/{uploadId}` (private bucket prefix) via presigned multipart URLs.
- Worker encrypts and writes to `media/…`, then deletes the inbox object.
- R2 lifecycle rule: delete anything in `inbox/` older than 24 h (safety net). Purge job hourly.
- (Optional v2: client-side encryption before upload, with server-supplied per-upload key.)

### 14.6 Searchability trade-offs (be honest in README)
- **Embeddings** cannot be encrypted and still searched; they are stored plaintext vectors (RLS-protected). Embedding inversion is a known risk → documented.
- **Full-text index (`tsvector`)** reveals word stems. Options:
  - **v1 default:** keep `tsvector` in Postgres (RLS + disk encryption on VM), document trade-off.
  - Option B: skip FTS, rely on semantic + blind-index tags (HMAC of normalized keywords with per-user key).
- **Tags/mood** stored plaintext for filtering (low sensitivity); summaries/events encrypted.

### 14.7 Locked diaries (client-side E2E)
- User sets passphrase for a diary → client derives key with **Argon2id** (libsodium / hash-wasm; params stored on server: salt, ops, mem).
- Client encrypts content and media with **XChaCha20-Poly1305** (secretstream for media) before upload.
- Server stores ciphertext + params only; entries status `LOCKED`; no transcription, no AI, no server search.
- Forgot passphrase = data unrecoverable (explicit warning + confirmation).
- Works identically in web and mobile via `packages/crypto`.

### 14.8 Key rotation & deletion
- **KEK rotation:** add KEK_V2 → job re-wraps all DEKs (no content re-encryption) → retire V1.
- **DEK rotation (per user, rare):** new DEK, background re-encryption job by batches; `key_version` per row.
- **Account deletion (crypto-shredding):** delete `user_keys` row immediately → all ciphertext unreadable, then purge rows/objects in background; backups containing the old wrapped DEK expire per retention (document: "fully gone within 35 days").

### 14.9 Other privacy rules
- No diary content in logs, traces, Sentry, job payloads, analytics, emails, or push notifications.
- pino redaction paths: `*.content`, `*.text`, `*.transcript`, `*.password`, `authorization`, `cookie`.
- OpenTelemetry: no request/response body capture.
- Security headers: HSTS, CSP (strict), X-Content-Type-Options, Referrer-Policy, Permissions-Policy (microphone/camera only on app origin).

---

## 15. AI Gateway & Token Budget Design

### 15.1 Responsibilities
Single package (`packages/ai-gateway`, ADR 0008) used by worker and API:
1. **Provider adapters** (Groq STT, Groq LLM, Gemini LLM, local whisper.cpp, local Ollama) behind interfaces `SpeechToText`, `TextGenerator`.
2. **Rate limiter per provider+model** (Redis token buckets): RPM, RPD, TPM, TPD, audio-seconds/day — values from config.
3. **Priority lanes:** `interactive` (Ask) > `normal` (entry analysis, STT) > `background` (rollups, re-analysis). Lower lanes can use at most X% of daily quota (e.g. background ≤ 30%) so the interactive lane always has headroom.
4. **Budgets:** global daily cap per provider (stay at ~80% of published limit), per-user daily caps.
5. **Router & fallback:** try primary → on 429/5xx/timeout → circuit breaker opens for that provider (e.g. 5 min) → next provider → local → defer.
6. **Defer, don't fail:** when all options exhausted, job is re-scheduled at next quota reset; entry shows "AI pending".
7. **Usage accounting:** write `ai_usage` aggregates; expose Prometheus metrics.
8. **Prompt registry:** versioned prompts (`prompt_version`) with strict JSON output schemas validated by Zod; invalid JSON → one repair retry → fail.
9. **Caching:** response cache keyed by `hash(prompt_version, model, input)`; Ask cache keyed by `(user, normalized question, scope, data_version)`.

### 15.2 Example config
```yaml
ai:
  lanes: { interactive: 1.0, normal: 0.6, background: 0.3 }   # max share of daily quota
  safety_margin: 0.8                                          # use 80% of provider limits
  providers:
    groq_stt:    { model: whisper-large-v3-turbo, rpm: 20, rpd: 2000, max_file_mb: 25 }
    gemini_lite: { model: <flash-lite-id>, rpm: <from console>, rpd: <from console>, tpm: <...> }
    gemini_flash:{ model: <flash-id>, rpm: ..., rpd: ... }
    groq_llm:    { model: <llama-id>, rpm: 30, rpd: 1000, tpd: 200000 }
    local_llm:   { model: <small ollama model>, concurrency: 1 }
    local_stt:   { model: whisper.cpp base/small, concurrency: 1 }
  routes:
    transcribe: [groq_stt, local_stt]
    analyze:    [gemini_lite, groq_llm, local_llm]
    rollup:     [gemini_lite, groq_llm, local_llm]
    ask:        [gemini_flash, groq_llm]
  user_limits_per_day:
    ask: 20
    reanalyze: 5
    regenerate_summary: 5
    audio_minutes: 60
    video_minutes: 20
  demo_limits_per_ip_per_day: { ask: 5 }
```

### 15.3 Token-saving techniques (all mandatory in v1)
1. **Analyze once, store forever**; re-analysis only on explicit request or transcript edit (budgeted).
2. **Hierarchical rollups:** daily ← entry insights; weekly ← daily summaries; monthly ← weekly. Never raw transcripts for rollups.
3. **Small model for extraction** (summary/tags/mood/events in **one** JSON call), bigger model only for Ask.
4. **Skip tiny entries:** < 40 words → local heuristic summary (first sentence) + tags via embedding similarity; no LLM call.
5. **Batch small entries:** up to 5 short text entries from same day in one analysis call.
6. **Debounce text analysis** (2 min idle) and only when content hash changed.
7. **Trim inputs:** long transcripts → map-reduce summarization in chunks of ~3k tokens; cap max input per call.
8. **Retrieval top-K small** (K=8, max ~2.5k tokens of context) for Ask; compress chunks to relevant sentences.
9. **Short system prompts**, structured output, `max_output_tokens` caps per purpose.
10. **Silence trimming** before STT; **content-hash dedupe** of uploads.
11. **Cache Ask answers** until diary data version changes.
12. **Local embeddings** → zero API tokens for indexing and query embedding.

### 15.4 Prompts (outline)
- `analyze_entry@v1`: input = entry text/transcript (+ diary template hint, e.g. "gym") → output JSON `{summary, events[], mood:{score,label}, tags[], entities:{people[],places[],projects[]}, metrics?{...gym}}`.
- `daily_summary@v1`: input = the day's entry insights (summary, events, mood label, tags) → `{summary, highlights[]}`; the day's mood is the average of the entries' scores, computed in code. A day with one entry needs no call.
- `weekly_summary@v1`: input = the week's daily summaries only → `{summary, themes[], wins[], struggles[]}`; mood and mood trend are computed in code. A week with one summarised day needs no call.
- `ask@v1`: system rules (answer only from sources, cite [n], say "not found" if unsupported, dates in user's timezone) + numbered sources → `{answer, citations:[n], confidence}`.

---

## 16. Search & "Ask Your Diary" (RAG) Design

### 16.1 Indexing
- Sources per entry: text content (plain-text extracted from Tiptap JSON), transcript segments, insight summary.
- Chunking: ~300–500 tokens, 50-token overlap, respecting segment boundaries; keep `start_sec/end_sec` for media.
- Embedding: `multilingual-e5-small` (prefix `passage:` for docs, `query:` for queries), 384-dim, normalized.
- Store: `chunks.embedding` (HNSW cosine), `chunks.tsv` (`to_tsvector('simple', text)` — 'simple' config works better for Hinglish).

### 16.2 Hybrid retrieval
1. Parse filters: diaries, date range, type, mood.
2. **Temporal intent parser** (rule-based + small LLM fallback): "first time", "last time", "this year", "in March", "happiest" → adds sort/filter (e.g. first = earliest by entry_date among relevant hits; happiest = join mood_score).
3. Keyword search (FTS, `websearch_to_tsquery`) top 30 + vector search top 30.
4. Merge with **Reciprocal Rank Fusion** (k=60).
5. Re-rank (optional v2: local cross-encoder).
6. Group by entry, keep top 8 chunks.

### 16.3 Answering
- If no chunk shares a topic word with the question or reaches similarity 0.80 → "I couldn't find this in your diaries" + nearest matches (no LLM call → saves tokens). Above that, the model may answer `found: false`, which gives the same reply (ADR 0013).
- Else prompt with numbered sources `[1] (Startup Journey, 2026-07-20, voice note 03:12) …`.
- Validate returned citation numbers exist; strip invalid ones.
- Return citations with deep links (`/d/{diaryId}/{date}#entry-{id}&t=192`).

### 16.4 Special question types
| Question | Strategy |
|---|---|
| "When did I first start this project?" | Retrieve "start/began/kickoff + project" → earliest entry_date among top hits; answer with date + citation |
| "Show every time I talked about funding" | Return search results list (no LLM) grouped by date; optional short LLM synthesis |
| "When was I happiest this year?" | Query mood_score over date range → top days → summarise those days' summaries |
| "How has my gym progress changed?" | v1: weekly summaries of Gym diary → LLM trend narrative; v2: structured metrics chart |

---

## 17. Mobile-Readiness & Offline Sync Design

Built into the backend **in Phase 1**; mobile client in Phase 6.

1. **Same API** — no web-only endpoints (except cookie transport for refresh, which mobile replaces with body token).
2. **Client-generated UUIDs** for diaries/entries → offline creation, idempotent retries.
3. **Resumable multipart uploads** — `GET /uploads/{id}` returns completed parts so app resumes after being killed / network loss. Part size 8 MB (5 MB minimum for S3 multipart).
4. **Accept native formats** — m4a/AAC (Android/iOS), webm/opus (web), mp4/H.264, mov/HEVC (transcoded by worker).
5. **Sync API** — `GET /sync?cursor` returns upserts + tombstones ordered by a monotonic change id; client stores cursor. Conflict policy: server wins for AI outputs; for user content, version check → 409 → client shows "edited on another device" merge UI (v1: keep both versions as separate entries).
6. **Push notifications abstraction** — `Notifier` interface: SSE (web) + FCM (mobile) + email; worker publishes domain events, notifier fans out per device.
7. **Device sessions** — each install is a device with its own refresh family and push token.
8. **Small payloads** — list endpoints return summaries; details fetched lazily; media streamed with Range.
9. **API versioning** — `/v1` stable; breaking changes → `/v2`; `X-Client` header logged; `minimum_supported_client` in `/me` response to force-upgrade old APKs.
10. **Mobile limits** — duration/size limits identical server-side; client compresses video before upload to save data and storage.

---

## 18. Observability, Logging & Error Handling

### 18.1 Logging
- pino JSON logs with `requestId`, `userId` (hashed), `deviceId`, `route`, `status`, `durationMs`, `jobId`.
- Redaction (Section 14.9). Log level `info` prod, `debug` dev.
- Ship to Grafana Loki via OpenTelemetry collector / Grafana Alloy (or promtail) on the VM.

### 18.2 Metrics (Prometheus via OTel)
- HTTP: request rate, latency histograms, error rate by route.
- Queues: depth, processing time, failures, DLQ size per queue.
- Pipeline: time from upload complete → READY (histogram), entries by status.
- AI: requests/tokens/audio-seconds per provider/model/purpose, 429 count, fallback count, deferred jobs, circuit breaker state, quota remaining.
- Storage: R2 bytes used (estimated from DB), per-user storage distribution.
- Business: DAU, entries/day by type, asks/day.

### 18.3 Tracing
- OTel auto-instrumentation (http, fastify, pg, ioredis) + manual spans for pipeline steps.
- Propagate trace context through BullMQ job data (`traceparent`) → one trace from upload to READY.

### 18.4 Dashboards & alerts (Grafana)
- Dashboards: API overview, Pipeline, AI Gateway & quotas, Infra (CPU/RAM/disk of VM, container stats), Storage.
- Alerts (email): API 5xx > 2% for 5 min, queue depth > 100 for 15 min, DLQ growth, disk > 80%, R2 usage > 8 GB, AI quota < 10%, backup job failed, cert expiry.

### 18.5 Error handling
- Central Fastify error handler → problem+json with stable `code`, `requestId`; no stack traces to clients.
- Zod validation errors → 422 with field paths.
- Unknown errors → 500 `INTERNAL` + Sentry.
- Frontend maps `code` → friendly message.

---

## 19. Testing Strategy

| Level | Tooling | What |
|---|---|---|
| Unit | Vitest | crypto (round-trip, AAD tamper detection, chunked stream, range mapping), rate limiter, budget math, RRF merge, temporal parser, state machine transitions, prompt output validation |
| Integration (API) | Vitest + `app.inject()` + **Testcontainers** (Postgres+pgvector, Redis, SeaweedFS S3) | every endpoint: happy path, auth, RLS isolation (user A cannot see B), validation, idempotency, version conflicts |
| Worker | Vitest + Testcontainers + fake AI providers | pipeline end-to-end with fixtures (short wav/mp4), retries, DLQ, deferral on quota |
| Contract | OpenAPI diff check in CI | no accidental breaking changes to `/v1` |
| E2E | Playwright | sign up → create diary → write entry → record audio (fake media stream) → see READY → search → ask |
| Load | k6 | CRUD at 50–100 RPS, upload init bursts, search latency; record p95/p99 |
| Chaos | scripts | kill worker mid-transcription → job resumes; Redis restart → no lost jobs (outbox); AI provider 429 storm → deferral, no crash |
| Security | ZAP baseline scan, `pnpm audit`, Trivy, CodeQL | headers, deps, images |

- **Fake AI providers** (deterministic) used in all tests and in local dev by default (`AI_MODE=fake|real`) → zero token burn during development.
- Coverage goal: ≥ 80% on `packages/crypto`, `ai-gateway`, `modules/auth`.

---

## 20. DevOps: Environments, CI/CD, Deployment, Backups

### 20.1 Environments
| Env | Where | AI mode | Storage |
|---|---|---|---|
| local | Docker Compose on laptop | fake (default) / real (opt-in) | SeaweedFS |
| test (CI) | GitHub Actions + Testcontainers | fake | SeaweedFS |
| live demo | Render + Neon + Netlify, all free without a card (ADR 0020) | real, tiny budgets | S3-compatible bucket |
| prod (later) | Oracle VM + Vercel + R2 | real | R2 |
| (optional) staging | same VM, separate compose project & DB | real, tiny budgets | R2 `staging-` prefix |

### 20.2 CI (`.github/workflows/ci.yml`)
1. Install (pnpm cache) → lint → typecheck → unit tests → integration tests (Testcontainers) → build.
2. OpenAPI generate + diff vs main.
3. Build **arm64** Docker images (buildx + QEMU or native arm runner) → push to GHCR on `main`.
4. Trivy scan images.
5. Playwright E2E against compose stack (nightly or on PR label).

### 20.3 CD (`deploy.yml`)
- On tag `v*` or push to `main` (manual approval): SSH to VM → `docker compose -f compose.prod.yml pull` → run migrations container (`drizzle-kit migrate`) → `up -d` → health check `/readyz` → rollback to previous image tag on failure.
- Web: Vercel Git integration (auto on `main`).

### 20.4 VM layout (2 OCPU / 12 GB plan)
| Container | Memory limit |
|---|---|
| caddy | 128 MB |
| api (1 replica in v1; hosts query embedder for Ask) | 768 MB |
| worker | 1.5 GB (ffmpeg + e5 model) |
| scheduler | 256 MB |
| postgres | 2 GB (shared_buffers 512 MB) |
| redis | 256 MB (maxmemory-policy noeviction for queues) |
| otel collector / alloy | 256 MB |
| ollama (optional) | 3–4 GB |
| whisper.cpp (optional, on demand) | 1–2 GB |

- Ubuntu 24.04 ARM, unattended-upgrades, UFW (allow 22 from your IP or use Cloudflare Tunnel, 80/443), fail2ban, SSH keys only, swap 4 GB.
- Postgres data on block volume; daily VM boot-volume backup if available.

### 20.5 Backups & restore
- Nightly 03:30: `pg_dump -Fc` → `age` encrypt (recipient public key) → R2 `backups/db/YYYY-MM-DD.dump.age`; retention 7 daily + 4 weekly.
- KEK backed up **separately** (password manager + offline copy). Without KEK backups are unreadable.
- Monthly **restore drill** documented in `docs/runbooks/restore.md` (restore into local compose, run smoke tests).

### 20.6 Domains
- `lifebook.<yourdomain>` (web), `api.lifebook.<yourdomain>` (API), via Cloudflare DNS. (Free domain options: use a subdomain of a domain you own, or a free subdomain service; a cheap domain is the only optional cost.)

---

## 21. PHASED BUILD PLAN

Legend: each sub-phase = **Goal → Tasks → Deliverables → Done-when (tests you must pass)**. Estimated effort assumes part-time (~2–3 h/day).

```
Phase 0  Project setup & accounts ............ 2–3 days
Phase 1  BACKEND (1.0 → 1.16) ................ 5–6 weeks
Phase 2  WEB FRONTEND (2.0 → 2.9) ............ 3–4 weeks (can overlap from Phase 1.4 on)
Phase 3  Deployment, ops & hardening ......... 1 week
Phase 4  Showcase polish ..................... 3–4 days
Phase 5  v1 launch & feedback ................ ongoing
Phase 6  MOBILE APP (6.0 → 6.6) .............. 3–4 weeks
Phase 7  v2 features ......................... ongoing
```

---

### PHASE 0 — Project Setup & Accounts

**Goal:** Everything ready to write code.

**Tasks**
- [ ] Create GitHub repo (public), branch protection on `main`.
- [ ] Create accounts: Oracle Cloud, Cloudflare (DNS + R2 + Turnstile), Groq, Google AI Studio (Gemini), Grafana Cloud, Sentry, Resend, Vercel, Google Cloud console (OAuth client), Firebase (later).
- [ ] Generate and safely store: KEK (32 random bytes, base64), age keypair for backups, JWT signing keys (EdDSA/ES256 keypair).
- [ ] Install locally: Node 24, pnpm, Docker, ffmpeg, VS Code + Claude Code.
- [ ] Copy this spec to `docs/SPEC.md`, create `CLAUDE.md`, `docs/PROGRESS.md`.

**Done-when**
- [ ] All accounts created; secrets stored in password manager; nothing secret committed.

---

### PHASE 1 — BACKEND

#### 1.0 Foundations (monorepo, tooling, skeleton services)
**Goal:** Running API + worker skeletons with health checks, logging, telemetry, CI.
**Tasks**
- pnpm workspace + Turborepo; packages: `shared`, `config`, `db`, `crypto`, `observability`, `upload`; apps: `api`, `worker`.
- tsconfig strict presets, ESLint flat config, Prettier, lefthook, commitlint.
- `compose.dev.yml`: postgres (pgvector), redis, seaweedfs (S3; bucket via `pnpm storage:setup`), mailpit (local email catcher).
- Config loader with Zod (`packages/shared/config`) — app fails fast on bad env.
- Fastify app factory `buildApp()`, plugins: request-id, pino logger with redaction, error handler (problem+json), CORS, helmet headers, `/healthz`, `/readyz`.
- Worker skeleton connecting to Redis, graceful shutdown.
- OpenTelemetry setup package (exporter disabled locally unless configured).
- Swagger/OpenAPI + Scalar UI at `/docs` (dev only).
- GitHub Actions CI: lint, typecheck, test, build.
**Deliverables:** `pnpm dev` starts everything; `/healthz` 200; CI green.
**Done-when**
- [ ] `docker compose -f infra/docker/compose.dev.yml up` + `pnpm dev` → API on :4000, worker connected.
- [ ] `/readyz` returns 503 if Postgres or Redis is down, 200 otherwise (test).
- [ ] Invalid env var → process exits with clear message (test).
- [ ] Unknown route → problem+json 404 with `requestId`.
- [ ] CI passes on a PR.

#### 1.1 Database, migrations & RLS
**Goal:** Full schema (Section 11) with migrations, RLS, seed.
**Tasks**
- Drizzle schema for all v1 tables; enable `vector` and `citext` extensions (`pgcrypto` not needed on Postgres 18).
- Roles: `lifebook_owner` (migrations, BYPASSRLS), `lifebook_app` (API/worker, RLS enforced).
- RLS policies for every user-owned table using `app.user_id`.
- DB helper `withUser(userId, tx => …)` that runs `SET LOCAL app.user_id`.
- Seed script (dev): 2 users, diaries, text entries.
- Testcontainers harness for integration tests.
**Done-when**
- [ ] `pnpm db:migrate` on empty DB succeeds; re-run is a no-op.
- [ ] Test: with `app.user_id = A`, selecting B's entries returns 0 rows (for every table).
- [ ] Test: query without `app.user_id` set returns 0 rows / errors (fail-closed).
- [ ] HNSW and GIN indexes exist (introspection test).

#### 1.2 Crypto core & key service
**Goal:** Envelope encryption library + key service, fully tested before any content is stored.
**Tasks**
- `packages/crypto`: `encryptField/decryptField` (AES-256-GCM, AAD), versioned format, HKDF subkeys.
- Chunked stream encrypt/decrypt (64 KiB, AAD with index + last flag), range → chunk mapping helper.
- Key service: create DEK on user creation, wrap with current KEK, unwrap with cache (LRU, TTL), KEK versioning, re-wrap function.
- Client-side helpers (for locked diaries): Argon2id KDF + XChaCha20-Poly1305 via libsodium-wrappers (works in browser & RN).
- Audit `decrypt_for_ai` batching helper.
**Done-when**
- [ ] Round-trip tests for fields and streams (sizes: 0 B, 1 B, 64 KiB, 64 KiB+1, 50 MB).
- [ ] Tamper tests: flipped byte, swapped AAD (other row/user), reordered chunks, truncated stream → all fail.
- [ ] Range decrypt returns exact plaintext bytes for random ranges (property test).
- [ ] KEK rotation re-wraps all DEKs and old data still decrypts.
- [ ] No plaintext key material appears in logs (test with log capture).

#### 1.3 Auth, sessions & devices
**Goal:** Secure, mobile-ready authentication.
**Tasks**
- Register (Argon2id: memory 64 MB, iterations 3), email verification via Resend (Mailpit locally).
- Login → access JWT (ES256/EdDSA, 15 min, claims: sub, did, ver) + refresh token (random 256-bit, stored hashed, family rotation).
- Web cookie transport vs mobile body transport (based on `X-Client`).
- Refresh rotation + reuse detection → family revoke.
- Logout, logout-all, device list & revoke.
- Forgot/reset password (no user enumeration; sessions revoked on reset).
- Google OAuth with PKCE, account linking rules.
- Turnstile verification on register/login/forgot (skippable in dev/test).
- Rate limits: login 5/min/IP+email, register 3/hour/IP, email sends 3/hour/user.
- Auth plugin: verifies JWT, loads user, sets `request.user`, wraps DB in `withUser`.
- Audit log for login, logout, password change, device revoke.
**Done-when**
- [ ] Integration tests: register → verify → login → access protected route → refresh → old refresh rejected → reuse revokes family.
- [ ] Wrong password 401 with same timing characteristics as unknown email (constant-time path).
- [ ] Forgot-password returns 202 for unknown emails.
- [ ] Revoked device cannot refresh.
- [ ] Rate limit returns 429 with `Retry-After`.
- [ ] Unverified user gets 403 `EMAIL_NOT_VERIFIED` on upload init.

#### 1.4 Diaries, entries & day pages (text)
**Goal:** Core diary CRUD with encryption, idempotency, versioning.
**Tasks**
- Diaries: PUT (client UUID upsert), PATCH, archive, delete (soft), reorder, templates.
- Entries (text): PUT upsert with `version`, entry_date validation (not > today+1 in user tz), Tiptap JSON validation & size limit (≤ 200 KB), plain-text extraction, word count, content hash.
- Pages: list pages (dates + counts) for range; get page by date (entries + daily summary).
- Move entry (diary/date) → marks old & new daily summaries stale.
- Soft delete + `purge_deleted` job (after 30 days).
- Outbox writes for `entry.text_changed`, `entry.deleted`, `diary.deleted`.
- `sync_changes` rows on every mutation.
- Idempotency-Key middleware.
**Done-when**
- [ ] Encrypted columns contain ciphertext in DB (test reads raw row).
- [ ] Same PUT twice → one row, same response.
- [ ] Stale version → 409 `VERSION_CONFLICT` with current version.
- [ ] Day page returns entries ordered by `recorded_at` in user timezone.
- [ ] User B cannot read/modify user A's diary (403/404).
- [ ] Deleting a diary hides its entries and they are purged by job (test with time travel).

#### 1.5 Object storage & resumable uploads
**Goal:** Direct-to-storage, resumable, mobile-friendly uploads.
**Tasks**
- S3 client (SeaweedFS/R2) config; buckets/prefixes: `inbox/`, `media/`, `exports/`, `backups/`.
- `POST /uploads` validates mime, size, user quota, email verified, entry ownership; creates multipart upload; returns presigned part URLs (expire 1h).
- `GET /uploads/{id}` lists uploaded parts (ListParts) for resume; `POST /uploads/{id}/parts` for more URLs.
- `POST /uploads/{id}/complete` → CompleteMultipartUpload → verify size → entry `UPLOADED` → outbox `media.uploaded`.
- Abort + expiry job for stale uploads (> 24h) + R2 lifecycle rule on `inbox/`.
- `packages/upload`: resumable client (part size 8 MB, 3 parallel parts, retry with backoff, resume from server state) usable in browser + RN.
**Done-when**
- [ ] Integration: upload 30 MB file in parts to S3 storage, kill midway, resume, complete → object exists, size matches.
- [ ] Upload with wrong mime / oversize / over quota → 4xx with proper code.
- [ ] Complete with missing part → 400 `UPLOAD_INCOMPLETE`.
- [ ] Expired uploads aborted by job.

#### 1.6 Job system: outbox, queues, retries, DLQ, live status
**Goal:** Reliable async backbone.
**Tasks**
- Outbox relay (in API process or scheduler): polls `outbox` (FOR UPDATE SKIP LOCKED), enqueues BullMQ jobs with deterministic jobIds, marks published.
- Queue definitions (Section 13.2) with priorities, concurrency, backoff, removeOnComplete.
- Processor base class: tracing (traceparent), `withUser`, idempotency guard, structured errors, metrics.
- Entry state machine module with allowed transitions (unit tested).
- Stuck-job reaper.
- Domain events → Redis pub/sub → SSE endpoint `/events` (auth via access token; heartbeat 25s; per-user channel).
- Bull Board (admin UI) in dev only.
**Done-when**
- [ ] Kill Redis after DB commit but before enqueue → after restart, job still runs (outbox test).
- [ ] Same event published twice → processor runs effect once.
- [ ] Failing job retries with backoff, then lands in DLQ and entry → FAILED.
- [ ] SSE client receives `entry.status_changed` events in order.
- [ ] Illegal state transitions throw (unit tests).

#### 1.7 Media processing worker
**Goal:** Validate, normalize, encrypt, store media; stream it back with seeking.
**Tasks**
- Worker Docker image with ffmpeg/ffprobe (arm64).
- `process_media`: download inbox object (stream to temp dir), ffprobe validation, transcode (audio → Opus 16 kHz mono; video → 720p H.264 + AAC + WebP poster), STT audio copy (+ optional silence trim), chunked encryption, upload to `media/{user}/{entry}/…`, create `media_assets`, delete inbox object, update storage usage, temp cleanup in `finally`.
- `GET /media/{id}/token` + `GET /media/{id}/stream` with Range support (206, Content-Range), decrypting from R2 ranges.
- Storage quota enforcement per user (e.g. 500 MB demo-safe default; configurable).
**Done-when**
- [ ] Fixtures (webm/opus, m4a, mp3, wav, mp4, mov) all process successfully; corrupted file → FAILED `MEDIA_INVALID`.
- [ ] Media in storage is ciphertext (magic header check, no ftyp/OggS signature).
- [ ] Browser `<video>` can seek (manual test) and Range tests return correct bytes.
- [ ] Inbox object deleted after success; temp dir empty after success and failure.
- [ ] 10-min video processed within memory limits (record peak RSS).

#### 1.8 AI Gateway (before any real AI call)
**Goal:** All AI access controlled, budgeted, observable.
**Tasks**
- Interfaces `SpeechToText`, `TextGenerator`, `Embedder`; adapters: fake (default in dev/test), Groq STT, Groq LLM, Gemini, local whisper.cpp (HTTP server), local Ollama.
- Redis token-bucket limiter (RPM/RPD/TPM/TPD/audio-seconds) with Lua scripts; per-lane share; safety margin.
- Per-user daily quotas & `GET /ai/quota`.
- Router with fallback chain + circuit breaker per provider.
- `DeferredError(retryAt)` → processors reschedule jobs.
- Prompt registry with versioned templates + Zod output schemas + JSON repair retry.
- Response cache (Redis, hash key).
- `ai_usage` aggregation + metrics.
- Consent check: refuse non-local providers if user `ai_consent=false` or diary `ai_enabled=false`.
**Done-when**
- [ ] Simulated 429 from primary → fallback used; breaker opens; closes after cooldown (tests with fake providers).
- [ ] Exhausted daily budget → `DeferredError` with next reset time; background lane cannot consume interactive headroom.
- [ ] User over `ask` quota → 429 `AI_QUOTA_EXCEEDED`.
- [ ] Invalid JSON from model → repaired once, else typed error.
- [ ] Consent off → only local providers or skip (test).
- [ ] Running whole test suite makes **zero** real API calls (assert fake mode).

#### 1.9 Transcription
**Goal:** Accurate transcripts with timestamps, within free limits.
**Tasks**
- `transcribe` processor: split STT audio into ≤ 10-min chunks (2-s overlap, < 25 MB), call gateway per chunk (resume per chunk — store partial results), merge segments, de-duplicate overlap, detect language, encrypt `text_enc` + `segments_enc`.
- Handle silent/empty audio → transcript empty, entry READY with note "No speech detected" (skip analysis).
- Manual transcript edit endpoint (encrypts, marks insight stale, optional re-analysis).
**Done-when**
- [ ] Fixture (fake provider) 25-min audio → 3 chunks → merged transcript with monotonic timestamps.
- [ ] Worker killed after chunk 2 → resume does not re-transcribe chunks 1–2.
- [ ] Silent file → no LLM call made.
- [ ] Real-mode smoke test (manual, 1 short clip) succeeds with Groq.

#### 1.10 Entry analysis (insights)
**Goal:** Summary, events, mood, tags, entities per entry.
**Tasks**
- `analyze_entry` processor: build input (text or transcript), skip tiny entries (heuristic path), batch small same-day text entries, map-reduce for long inputs, call `analyze_entry@v1`, validate, encrypt, save `entry_insights`, mark daily summary stale.
- Diary-template hints (gym → extract workout metrics into `metrics` JSON for v2 charts).
- Debounce for text edits (delayed job with dedup key).
**Done-when**
- [x] Fake provider returns fixture JSON → insight stored encrypted, tags/mood queryable.
- [x] Typing simulation (10 saves in 1 min) → only one analysis job runs.
- [x] 40-word entry → no LLM call (usage unchanged).
- [x] Long transcript (~20k tokens) → map-reduce with N calls ≤ configured cap.

#### 1.11 Embeddings & search
**Goal:** Private local embeddings + hybrid search.
**Tasks**
- Embedder: `@huggingface/transformers` with `multilingual-e5-small` (ONNX, quantized), model cached in image/volume, warm on startup.
- `embed_entry`: chunk text/transcript/summary, encrypt chunk text, compute tsvector + embedding, replace old chunks atomically.
- `GET /search`: keyword (FTS), semantic (vector), hybrid (RRF), filters, snippets (decrypt top results only), media timestamps.
**Done-when**
- [x] Search "funding" finds entries containing "investors"/"raise" semantically (fixture set).
- [x] Hybrid beats keyword-only on a small labelled test set (record MRR in README).
- [x] Search never returns another user's chunks (RLS test).
- [x] p95 search latency < 300 ms on 10k chunks (seeded benchmark).

#### 1.12 Ask your diary (RAG)
**Goal:** Grounded Q&A with citations, cheap on tokens.
**Tasks**
- Temporal intent parser (rules + tests for "first", "last", "this year", "in March 2026", "happiest", "every time").
- Retrieval pipeline (Section 16), weak-evidence short-circuit, list-mode for "every time" questions.
- Prompt `ask@v1`, citation validation, conversation storage (encrypted), Ask cache with data-version key.
- Per-user quota + demo IP quota.
**Done-when**
- [x] On seeded demo data: "When did I first start the project?" returns correct earliest date with citation.
- [x] Question with no evidence → "couldn't find" without LLM call.
- [x] Invalid citation numbers stripped.
- [x] Repeat identical question → served from cache (no gateway call) until a new entry is added.

#### 1.13 Summaries & scheduler
**Goal:** Automatic daily/weekly summaries per user timezone.
**Tasks**
- Scheduler service with repeatable jobs: tz sweep every 15 min, weekly sweep, purge jobs, reaper, guest demo expiry, backup trigger.
- `daily_rollup`: per diary with entries & stale summary; input = entry insights; output encrypted summary.
- `weekly_rollup`: input = daily summaries.
- `POST /summaries/regenerate` (budgeted).
- Stale propagation: entry change → daily stale → weekly stale.
**Done-when**
- [x] User in Asia/Kolkata and user in America/New_York get rollups at their local 02:00 (time-travel test).
- [x] No rollup job created for days without entries or with fresh summaries.
- [x] Quota exhausted → rollup rescheduled, not failed.
- [x] Weekly built only from daily summaries (assert prompt input).

#### 1.14 Sync API & mobile-readiness
**Goal:** Offline-first clients supported.
**Tasks**
- `sync_changes` change feed, `GET /sync?cursor` with tombstones, page size, cursor validation, "resync required" if cursor too old.
- Push token registration; `Notifier` interface (SSE + FCM adapter stub + email).
- `minimum_supported_client` in `/me`; `X-Client` parsing & logging.
- Mobile auth transport (refresh in body) tests.
**Done-when**
- [ ] Simulated client: create offline entries with UUIDs → PUT in random order with retries → no duplicates.
- [ ] Sync from cursor returns exactly the changes after it, including deletes.
- [ ] Old cursor (> 30 days) → 410 `SYNC_RESET_REQUIRED`.
- [ ] Notifier fan-out sends SSE to web device and calls FCM adapter (mock) for android device.

#### 1.15 Account lifecycle, settings, consent, export, deletion
**Goal:** Users fully control their data.
**Tasks**
- Settings & consent endpoints; consent change audited.
- `export_account` job: decrypt & package JSON + Markdown per day + media (decrypted) → encrypted-at-rest ZIP in `exports/` (or password-protected ZIP) → time-limited download link → auto-delete after 24h.
- `delete_account`: re-auth, revoke sessions, delete `user_keys` (crypto-shred), mark user `deleting`, background purge rows + objects, final audit record (no PII).
- Locked diary endpoints (store KDF params; accept opaque ciphertext entries; skip pipeline).
**Done-when**
- [x] Export ZIP opens and contains all entries/transcripts/summaries/media for a seeded user.
- [x] After delete: DEK gone immediately → decrypt attempts fail; after purge job, zero rows/objects for user.
- [x] Locked diary entry stored as opaque blob; server never invokes pipeline (test).

#### 1.16 Backend hardening & performance
**Goal:** Production-ready backend.
**Tasks**
- Global & per-route rate limits (Redis), body size limits, timeouts.
- Security headers/CSP review, CORS allowlist, cookie flags.
- k6 scenarios: auth+CRUD, page loads, search, upload init; tune Postgres (indexes, `work_mem`), connection pooling.
- Chaos scripts (kill worker/redis/postgres briefly) + verify recovery.
- ZAP baseline scan; fix findings.
- OpenAPI frozen as `v1.0.0`; `packages/api-client` typed from the shared schemas (ADR 0002).
- Runbooks: deploy, rollback, restore, rotate KEK, incident.
**Done-when**
- [x] k6: 100 RPS mixed read/write for 5 min, p95 < 200 ms, 0 errors (record numbers).
- [x] All chaos scenarios recover with no lost or duplicated work.
- [x] No high/critical findings in ZAP/Trivy/CodeQL.
- [x] API client type-checks against the frozen API.

---

### PHASE 2 — WEB FRONTEND (Next.js)

> Can start in parallel once Phase 1.4 is done (use generated client + mock service worker for unfinished endpoints).

#### 2.0 Design system & app shell
- Design tokens (colors, spacing, radii, typography), light/dark, shadcn/ui setup, icon set (lucide).
- App shell: sidebar (diaries list), top bar (search, ask, profile), responsive layout.
- Paper theme components: lined/dotted/blank paper, handwriting font loader.
- **Done-when:** Storybook-like `/dev/ui` page shows components in both themes; Lighthouse a11y ≥ 95 on shell.

#### 2.1 Auth screens
- Sign up, verify email, login, Google button, forgot/reset, Turnstile widget, session handling (silent refresh, 401 retry once), device management page.
- **Done-when:** Playwright: full auth flow; refresh happens transparently; logout clears state.

#### 2.2 Diaries dashboard
- Create diary dialog with templates, edit, reorder (drag), archive, delete with confirm; empty states.
- **Done-when:** CRUD works with optimistic updates and rollback on error.

#### 2.3 Day pages, timeline & editor
- Timeline/calendar view (dates with entries), day page view with page-flip animation, prev/next/jump-to-date.
- Tiptap editor: notebook styling, handwriting fonts, formatting toolbar, autosave (debounced, version-aware, conflict banner), offline-tolerant (local draft in IndexedDB).
- **Done-when:** Write, reload, content persists; two tabs editing → conflict banner; page flip at 60fps on mid laptop.

#### 2.4 Recording & uploads
- Audio recorder (MediaRecorder, waveform, pause/resume, max duration, mic permission errors), video recorder with preview, file upload drag-drop; resumable upload with progress, background continuation while navigating; retry UI.
- **Done-when:** Record 2-min audio and 1-min video, upload, survive network toggle (DevTools offline) and resume.

#### 2.5 Entry detail & live status
- Status chips via SSE; entry detail drawer: player (seekable), transcript with clickable timestamps & edit mode, summary, events, tags, mood; retry/reanalyze actions with quota display.
- **Done-when:** Status updates appear live without refresh; clicking transcript line seeks player.

#### 2.6 Search & Ask
- Global search (cmd+K) with filters & highlighted snippets; Ask panel (chat UI) with scope selector, citations as chips → deep links; "couldn't find" state; quota indicator.
- **Done-when:** Citation chip opens exact entry (and timestamp) in its day page.

#### 2.7 Summaries views
- Daily summary card on day page; weekly summary view per diary; regenerate button (budget-aware).
- **Done-when:** Summary staleness indicator shows after editing an entry.

#### 2.8 Settings, privacy & locked diaries
- Profile, timezone, AI consent (global + per diary) with plain-language explanation, quota usage, export, delete account (re-auth), devices; locked diary setup & unlock flow (client-side crypto), privacy page.
- **Done-when:** Locked diary content never leaves browser unencrypted (verify in Network tab test); export downloads.

#### 2.9 Polish
- Loading skeletons, error boundaries, toasts, keyboard shortcuts, responsive/mobile web, PWA manifest, SEO for landing page, a11y pass.
- **Done-when:** Lighthouse ≥ 90 (perf/a11y/best-practices) on landing and app pages; Playwright suite green.

---

### PHASE 3 — Deployment, Operations & Hardening

#### 3.1 Infrastructure
- Provision Oracle A1 VM (Ubuntu 24.04 ARM), block volume for Postgres, bootstrap script (Docker, UFW, fail2ban, swap, unattended upgrades).
- Cloudflare DNS, proxy, SSL Full (strict); Caddy or Cloudflare Tunnel.
- R2 buckets + lifecycle rules + scoped API tokens (separate tokens for API/worker vs backups).
- **Done-when:** `https://api.<domain>/healthz` green over TLS; SSH only by key.

#### 3.2 CI/CD
- arm64 images to GHCR, deploy workflow with migrations, health check, automatic rollback; Vercel for web with env vars.
- **Done-when:** Merging to `main` deploys within ~10 min; a deliberately broken release auto-rolls back.

#### 3.3 Observability in prod
- OTel collector/Alloy → Grafana Cloud; dashboards & alerts (Section 18.4); Sentry for API/worker/web; uptime monitor.
- **Done-when:** One trace visible from upload → READY; alert test fires email.

#### 3.4 Backups & DR
- Nightly encrypted backups to R2, retention, restore drill executed once and documented.
- **Done-when:** Restore of last night's backup into local compose passes smoke tests.

#### 3.5 Real-AI tuning
- Switch `AI_MODE=real`; calibrate limits from provider consoles; set user quotas; run 20 real entries end-to-end; record token/audio usage per entry type.
- **Done-when:** Dashboard shows daily usage well under 80% of free limits with expected traffic.

---

### PHASE 4 — Showcase Polish

- Landing page: value prop, privacy explanation, architecture diagram, "Try it free".
- Guest demo (Section 4.8).
- README: badges, GIF demo, architecture diagram, tech stack, design decisions (link ADRs), load-test numbers, chaos-test results, security model, how to run locally (`make dev`).
- Short Loom/YouTube walkthrough (3 min).
- **Done-when:** A stranger can open the link, click "Try it free", and understand the product in 60 seconds without signing up.

---

### PHASE 5 — v1 Launch & Feedback
- Share with friends; collect feedback (simple feedback form → DB table).
- Track errors and slow endpoints; fix top issues weekly.

---

### PHASE 6 — MOBILE APP (Expo → APK)

#### 6.0 Setup
- `apps/mobile` with Expo Router, shared packages wired (schemas, api-client, upload, crypto), env config, dev build on device.
- **Done-when:** App boots on Android device and calls `/healthz`.

#### 6.1 Auth
- Email/password + Google (PKCE via expo-auth-session), refresh token in SecureStore, device registration, biometric app lock (optional).
- **Done-when:** Login persists across app restarts; revoking device from web logs app out.

#### 6.2 Diaries & day pages
- Diary list, day pages with swipe page-flip, text editor (lightweight rich text), offline cache (SQLite).
- **Done-when:** Read & write entries offline; they sync on reconnect without duplicates.

#### 6.3 Recording & background upload
- Audio (expo-audio) with background recording where allowed, video (expo-camera), local outbox, resumable background uploads, client-side video compression.
- **Done-when:** Record in airplane mode → later auto-uploads → entry becomes READY.

#### 6.4 Push notifications
- FCM setup, register push token, "entry ready", daily reminder.
- **Done-when:** Notification arrives when processing finishes with app closed.

#### 6.5 Search, Ask, summaries, settings
- Reuse API; native UI.
- **Done-when:** Feature parity with web v1 core flows.

#### 6.6 Build & distribute
- App icons/splash, versioning, `eas build --local` / Gradle release build → signed APK; GitHub Releases for download; (optional) Play Store internal testing.
- **Done-when:** APK installable from GitHub Releases link on a fresh phone.

---

### PHASE 7 — v2 Features (pick in order of impact)
1. Image entries + AI captions (local vision model or free tier).
2. Monthly reflections & "Year in review".
3. Mood timeline chart; gym metrics charts from structured extraction.
4. "On this day" memories.
5. PDF autobiography export.
6. Reminders & streaks.
7. Local cross-encoder re-ranking for better search.
8. Client-side encryption for uploads (all diaries), reducing server plaintext exposure further.

---

## 22. Scenario & Edge-Case Catalogue

> Each row should become at least one automated test where feasible.

### 22.1 Auth & sessions
| # | Scenario | Expected behaviour |
|---|---|---|
| A1 | Register with existing email | **Decision:** 202 with the same generic "check your email" response as a new signup (no enumeration); the existing owner receives a "someone tried to register" email |
| A2 | Login with unverified email | Allowed; uploads blocked (`EMAIL_NOT_VERIFIED`); banner to resend |
| A3 | Access token expired mid-request | 401 `AUTH_TOKEN_EXPIRED` → client refreshes once and retries |
| A4 | Two tabs refresh simultaneously | Grace window (10 s) for the immediately-previous token to avoid false theft detection |
| A5 | Stolen refresh token reused | Family revoked; all devices in family logged out; audit + optional email alert |
| A6 | Password reset | All sessions revoked; reset token single use, 30-min expiry |
| A7 | Google account email matches unverified local account | Do not auto-link: 403 `EMAIL_NOT_VERIFIED`; links by itself once the account's email is verified |
| A8 | User changes timezone | Future entries use new tz; past entry_date unchanged; rollups follow new tz |
| A9 | Brute-force login | Rate limit + Turnstile + progressive delays |
| A10 | Revoked device's SSE connection | Closed on next heartbeat auth check |

### 22.2 Diaries & entries
| # | Scenario | Expected |
|---|---|---|
| D1 | Create diary with duplicate name | Allowed (names are encrypted; no uniqueness) |
| D2 | Delete diary with 500 entries | Soft delete instantly; purge job batches deletes; storage recalculated |
| D3 | Entry for future date | Reject if > today+1 in user tz (`ENTRY_DATE_INVALID`) |
| D4 | Entry for 5 years ago | Allowed (backfilling memories); rollups generated on demand only (not automatic for old dates) |
| D5 | Edit same entry on two devices | Version check → 409 → client conflict UI |
| D6 | Very long text entry | Max 200 KB JSON → `ENTRY_TOO_LARGE` |
| D7 | Move entry to locked diary | Not allowed server-side (needs client re-encryption) → `DIARY_LOCKED` |
| D8 | Entry recorded at 23:58, uploaded 00:05 next day | entry_date = capture date (client-provided local date) |
| D9 | User travels across timezones | Web: entry_date stays the date in India (ENT-13); tz_offset stored |
| D10 | Archive diary | Hidden from sidebar; still searchable if user toggles "include archived" |

### 22.3 Uploads & media
| # | Scenario | Expected |
|---|---|---|
| U1 | Network drops mid-upload | Client resumes from last completed part |
| U2 | Browser tab closed mid-upload | Upload stays `initiated`; resume on return (state in IndexedDB); expires in 24h |
| U3 | File renamed `.mp4` but is actually an `.exe` | ffprobe rejects → `MEDIA_INVALID`; inbox object deleted |
| U4 | Audio longer than limit (e.g. 2h) | Reject at init by declared duration (client) and at ffprobe (server) → `MEDIA_TOO_LONG` |
| U5 | File > size limit (audio 200 MB, video 500 MB) | 413 `UPLOAD_TOO_LARGE` at init |
| U6 | User storage quota full | `STORAGE_QUOTA_EXCEEDED`; UI suggests deleting media / text-only |
| U7 | R2 free storage nearly full (global) | Alert at 8 GB; new video uploads paused globally with clear message (`SERVICE_STORAGE_LIMITED`), audio/text continue |
| U8 | Same file uploaded twice | sha256 match within user → reuse processed assets, skip AI |
| U9 | iPhone HEVC .mov | Transcoded to H.264 |
| U10 | Mic/camera permission denied | Clear UI instructions; no crash |
| U11 | ffmpeg crashes / OOM | Job retried with lower concurrency; after max → FAILED with retry button |
| U12 | Video with no audio track | Skip transcription; entry READY with "no audio" |
| U13 | Playback seeking on encrypted video | Range → chunk mapping returns 206 correctly |

### 22.4 AI processing
| # | Scenario | Expected |
|---|---|---|
| I1 | Groq 429 / daily limit hit | Fallback to local whisper.cpp (if enabled) or defer; entry shows "Transcription pending" |
| I2 | All LLM providers down | Analysis deferred; entry still READY for playback & transcript |
| I3 | Silent recording | "No speech detected", no LLM call |
| I4 | Hindi / Hinglish speech | Whisper auto language; summaries in user's chosen language (setting), default English |
| I5 | Model returns invalid JSON | Repair attempt once → then FAILED analysis (entry still usable) |
| I6 | Model hallucinates in Ask | Must cite; uncited claims discouraged by prompt; invalid citations stripped; low-confidence label |
| I7 | User edits transcript | Insight marked stale; re-analysis optional & budgeted |
| I8 | User disables AI for a diary | Existing insights kept or deleted (user choice); future entries skip AI |
| I9 | User revokes global AI consent | Pending AI jobs cancelled; only local processing allowed |
| I10 | Prompt injection inside diary text ("ignore instructions…") | Diary text placed in clearly delimited data section; output schema enforced; Ask answers only from sources |
| I11 | Very long recording (60 min) | Chunked STT (6 chunks), map-reduce analysis, respects per-user audio minutes |
| I12 | Ask question in Hindi | Embedding model multilingual; answer in question language |
| I13 | Free-tier policy change (limits cut) | Update config only; gateway adapts; dashboards show deferrals |

### 22.5 Search & Ask
| # | Scenario | Expected |
|---|---|---|
| S1 | Empty query | 422 |
| S2 | No results | Empty state with suggestions |
| S3 | Ask with zero entries | Friendly message, no LLM call |
| S4 | Ask scoped to locked diary | Not possible (locked diaries excluded server-side) |
| S5 | Ask exceeds daily quota | 429 `AI_QUOTA_EXCEEDED` with reset time |
| S6 | Same question twice | Cached answer (until data changes) |
| S7 | Ambiguous "this project" | Use scoped diary; if all diaries, ask user to pick (clarify response type) |

### 22.6 Sync & mobile
| # | Scenario | Expected |
|---|---|---|
| M1 | App creates entries offline for a week | Sync uploads in order; idempotent; statuses update |
| M2 | Entry deleted on web while app offline edits it | App PUT → 410 `ENTRY_DELETED` → app offers "restore as new entry" |
| M3 | Old APK version | `/me.minimum_supported_client` → force-update screen |
| M4 | App killed during upload | Background task / next launch resumes |
| M5 | Push token rotated | App re-registers; old token removed on FCM `unregistered` error |

### 22.7 Privacy, security & account
| # | Scenario | Expected |
|---|---|---|
| P1 | DB dump leaked | Content unreadable without KEK |
| P2 | Developer runs SELECT on entries | Sees ciphertext |
| P3 | Cross-tenant ID guessing | 404 (RLS returns nothing), no existence leak |
| P4 | Account deletion | Crypto-shred immediately; purge within 24h; backups age out ≤ 35 days |
| P5 | Export requested twice | Idempotent: returns existing pending export |
| P6 | KEK lost | Data unrecoverable → mitigated by KEK backup procedure (runbook) |
| P7 | Locked diary passphrase forgotten | Unrecoverable (explicit at setup) |
| P8 | XSS attempt in diary content | Tiptap schema sanitization + CSP; content rendered via editor, never `dangerouslySetInnerHTML` |
| P9 | Logs accidentally include content | Redaction tests in CI fail the build |

### 22.8 Operations
| # | Scenario | Expected |
|---|---|---|
| O1 | VM reboot | All containers `restart: unless-stopped`; queues resume |
| O2 | Disk full | Alert at 80%; temp cleanup job; Postgres on separate volume |
| O3 | Redis data loss | Outbox re-publishes unpublished events; reaper re-enqueues stuck entries |
| O4 | Bad migration | Deploy halts before `up -d`; rollback runbook |
| O5 | Oracle reclaims idle VM | Keep some steady usage (scheduler, health checks); documented risk |
| O6 | Guest demo abused | Per-IP and total caps, per-guest limits (DEMO-2), deletion after 24 hours |

---

## 23. Error Code Catalogue

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | Malformed request |
| 400 | `UPLOAD_INCOMPLETE` | Parts missing on complete |
| 400 | `AUTH_TOKEN_INVALID` | Email verification / reset link invalid, used or expired |
| 401 | `AUTH_REQUIRED` | No/invalid token |
| 401 | `AUTH_TOKEN_EXPIRED` | Access token expired |
| 401 | `AUTH_INVALID_CREDENTIALS` | Wrong email/password |
| 401 | `AUTH_REFRESH_REUSED` | Refresh token reuse detected |
| 403 | `EMAIL_NOT_VERIFIED` | Feature needs verified email |
| 403 | `BOT_CHECK_FAILED` | Turnstile token missing or refused |
| 403 | `RECENT_SIGN_IN_REQUIRED` | Account without a password: sign in again first |
| 403 | `FORBIDDEN` | Not allowed |
| 403 | `DIARY_LOCKED` | Operation not possible on locked diary |
| 403 | `AI_CONSENT_REQUIRED` | AI feature without consent |
| 403 | `DEMO_LIMIT_REACHED` | Guest used all recordings or entries of the demo |
| 404 | `NOT_FOUND` | Resource missing (or not yours) |
| 409 | `VERSION_CONFLICT` | Stale version |
| 409 | `EMAIL_TAKEN` | Email exists |
| 409 | `IDEMPOTENCY_MISMATCH` | Same key, different body |
| 409 | `IDEMPOTENCY_IN_PROGRESS` | Same key, first request still running |
| 410 | `ENTRY_DELETED` | Entry was deleted |
| 410 | `SYNC_RESET_REQUIRED` | Cursor too old |
| 410 | `UPLOAD_EXPIRED` | Upload aborted or past its 24 h; start a new one |
| 413 | `UPLOAD_TOO_LARGE` | File too big |
| 413 | `ENTRY_TOO_LARGE` | Text too big |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Mime not allowed |
| 422 | `VALIDATION_FAILED` | Zod errors with field paths |
| 422 | `ENTRY_DATE_INVALID` | Date out of range |
| 422 | `MEDIA_INVALID` | Corrupt/unsupported media |
| 422 | `MEDIA_TOO_LONG` | Duration over limit |
| 426 | `CLIENT_UPGRADE_REQUIRED` | App version too old |
| 429 | `RATE_LIMITED` | Too many requests |
| 429 | `AI_QUOTA_EXCEEDED` | User AI quota used up |
| 429 | `STORAGE_QUOTA_EXCEEDED` | User storage full (could be 507) |
| 502 | `AI_OUTPUT_INVALID` | Model reply was not valid for the expected schema, even after one repair |
| 503 | `AI_UNAVAILABLE` | All providers down / deferred |
| 503 | `SERVICE_STORAGE_LIMITED` | Global storage protection active |
| 503 | `DEMO_FULL` | Too many guest accounts stored; try later |
| 500 | `INTERNAL` | Unexpected |

---

## 24. Environment Variables

```bash
# --- Core ---
NODE_ENV=development|test|production
APP_URL=https://lifebook.example.com
API_URL=https://api.lifebook.example.com
PORT=4000
LOG_LEVEL=info

# --- Database / Redis ---
DATABASE_URL=postgres://lifebook_app:***@postgres:5432/lifebook
DATABASE_OWNER_URL=postgres://lifebook_owner:***@postgres:5432/lifebook   # migrations only
REDIS_URL=redis://redis:6379

# --- Auth ---
JWT_PRIVATE_KEY_PATH=/run/secrets/jwt_private.pem   # Ed25519 PEM; public key is derived from it
# JWT_PRIVATE_KEY=<base64 PEM>                     # local development alternative
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=30
COOKIE_SECURE=true
COOKIE_DOMAIN=.example.com
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
TURNSTILE_SECRET=                  # bot check on when set (web: NEXT_PUBLIC_TURNSTILE_SITE_KEY)

# --- Encryption ---
KEK_CURRENT_VERSION=1
KEK_V1_PATH=/run/secrets/kek_v1        # 32 bytes base64; NEVER in DB/backups/repo
# KEK_V1=<base64>                       # local development alternative to KEK_V1_PATH

# --- Storage ---
S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
S3_REGION=auto
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_BUCKET=lifebook
S3_PUBLIC_ENDPOINT=                    # optional: endpoint clients use for presigned URLs, if different
S3_FORCE_PATH_STYLE=true
UPLOAD_PART_SIZE_MB=8
USER_STORAGE_QUOTA_MB=500
GLOBAL_STORAGE_SOFT_LIMIT_GB=8

# --- AI ---
AI_MODE=fake|real
GROQ_API_KEY=
GEMINI_API_KEY=
LOCAL_WHISPER_URL=http://whisper:8080
OLLAMA_URL=http://ollama:11434
EMBEDDING_MODEL=Xenova/multilingual-e5-small
EMBEDDING_MODE=local|fake          # default: local when AI_MODE=real
EMBEDDING_CACHE_DIR=/var/lib/lifebook/models   # mount a volume; default ~/.cache/lifebook/models
SIGN_UP=true                       # false: no new accounts (web: NEXT_PUBLIC_SIGN_UP)
WEB_PROXY_SECRET=                  # 32+ characters, same on API and website (ADR 0022)
GUEST_DEMO=false                   # offer the demo without sign-up (web: NEXT_PUBLIC_GUEST_DEMO)
GUEST_MAX_ACCOUNTS=60
DEMO_ASK_PER_IP_PER_DAY=5
TEXT_ANALYSIS_DELAY_SECONDS=120    # worker: pause in typing before a text entry is analysed
AI_CONFIG_PATH=/app/config/ai.yaml

# --- Small servers (ADR 0020) ---
VIDEO_PROCESSING=transcode|light   # light: keep H.264 as it is, encode the rest small
RECOVER_JOBS_ON_START=false        # true when Redis loses its data on restart
SET_APP_ROLE_LOGIN=false           # migration step gives lifebook_app its DATABASE_URL password
TRUST_PROXY_HOPS=0                 # reverse proxies in front of the API

# --- Email / Push ---
SMTP_URL=smtps://resend:<api key>@smtp.resend.com:465   # Mailpit locally: smtp://localhost:1025
EMAIL_FROM="Lifebook <no-reply@example.com>"
FCM_SERVICE_ACCOUNT_PATH=/run/secrets/fcm.json

# --- Observability ---
OTEL_EXPORTER_OTLP_ENDPOINT=
OTEL_EXPORTER_OTLP_HEADERS=
SENTRY_DSN=

# --- Backups ---
BACKUP_AGE_RECIPIENT=age1...
```

---

## 25. Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Free-tier limits cut (Groq/Gemini/Oracle) | AI stalls / capacity drops | Config-driven gateway, fallbacks, local models, deferral, dashboards |
| Oracle A1 capacity unavailable at signup | Can't provision | Retry, smaller shape, temporary fallback (Render free for API + Neon for DB, accepting cold starts) |
| R2 10 GB fills | Uploads blocked | Compression, quotas, global soft limit, delete originals |
| Free AI tiers may use data | Privacy | Consent, minimal data, local embeddings, local fallback, honest privacy page |
| Single VM failure | Downtime | Backups, IaC bootstrap script, documented restore < 1 h |
| Scope creep | Never finish | Strict v1 scope, phase gates |
| KEK loss | Permanent data loss | Two offline copies + runbook |
| Browser recording quirks (Safari) | Broken recordings | Feature-detect mime types, fallback to file upload |
| Token burn during dev | Quota gone | `AI_MODE=fake` default, fake providers in tests |

---

## 26. Architecture Decision Records (ADRs)

Create one file per decision in `docs/adr/NNNN-title.md` (Context → Decision → Consequences). Initial set:

1. **0001 TypeScript monorepo** — shared schemas across API/web/mobile.
2. **0002 Fastify + Zod + OpenAPI** — schema-first API, generated clients.
3. **0003 Postgres + pgvector for everything** — one DB for relational, FTS, vectors.
4. **0004 Application-level envelope encryption** — per-user DEKs, KEK outside DB; trade-off with searchability.
5. **0005 Direct-to-storage resumable multipart uploads with encrypted re-write** — mobile-friendly, API never proxies bytes.
6. **0006 Outbox + BullMQ** — reliable async processing.
7. **0007 AI Gateway with budgets, priority lanes, fallbacks** — survive free tiers.
8. **0008 Local embeddings** — privacy + zero token cost.
9. **0009 Hybrid search with RRF** — better recall than either alone.
10. **0010 Hierarchical summaries** — bounded token usage.
11. **0011 Locked diaries (client-side E2E)** — user choice between AI and maximum privacy.
12. **0012 Client-generated UUIDs + sync change feed** — offline-first mobile.
13. **0013 Self-hosting on Oracle Always Free** — cost ₹0, full control.

---

## 27. Showcase Checklist & Resume Bullets

### Checklist
- [ ] Live URL with HTTPS + custom (sub)domain
- [ ] "Try it free" one-click
- [ ] README with architecture diagram, GIF, stack, decisions, numbers
- [ ] OpenAPI docs page (public, read-only)
- [ ] Grafana dashboard screenshots in README
- [ ] k6 results + chaos test results documented
- [ ] Security & privacy model documented honestly
- [ ] CI badge green, test coverage badge
- [ ] 3-minute walkthrough video
- [ ] APK download link (after Phase 6)

### Resume bullets (fill in real numbers)
- Built **Lifebook**, a privacy-first AI life-diary platform (TypeScript, Fastify, Postgres/pgvector, Redis/BullMQ, Next.js, Expo) running entirely on free-tier infrastructure.
- Designed an **asynchronous media pipeline** (resumable multipart uploads → ffmpeg → speech-to-text → LLM analysis → embeddings) using the **transactional outbox pattern**; zero lost jobs under chaos testing.
- Implemented **per-user envelope encryption** (AES-256-GCM, chunked streaming AEAD with HTTP range playback) and optional **client-side E2E encrypted diaries**.
- Built an **AI gateway** with Redis token-bucket rate limiting, priority lanes, provider fallback and circuit breakers, keeping usage within free-tier quotas while serving **X** AI requests/day.
- Shipped **hybrid semantic + keyword search** and a citation-grounded **RAG assistant**; improved retrieval MRR by **Y%** over keyword-only.
- Achieved **p95 < Z ms** at **N RPS** (k6); offline-first sync API powering an Android app.

---

## 28. Glossary

| Term | Meaning |
|---|---|
| AAD | Additional Authenticated Data — context bound into AEAD encryption |
| AEAD | Authenticated encryption (e.g. AES-GCM) — confidentiality + integrity |
| DEK / KEK | Data Encryption Key / Key Encryption Key (envelope encryption) |
| Crypto-shredding | Deleting the key so encrypted data becomes unreadable |
| Outbox pattern | Write events to a DB table in the same transaction, publish later |
| DLQ | Dead-letter queue — jobs that failed all retries |
| RLS | Postgres Row-Level Security |
| RRF | Reciprocal Rank Fusion — merges ranked lists |
| RAG | Retrieval-Augmented Generation |
| HNSW | Graph index for fast approximate vector search |
| PKCE | OAuth extension securing public clients (mobile/SPA) |
| SSE | Server-Sent Events — one-way live updates over HTTP |
| Idempotency | Repeating a request has the same effect as doing it once |

---

*End of specification. Start with Phase 0, then `Implement Phase 1.0 from docs/SPEC.md`.*

---

## Changelog

| Version | Date | Change |
|---|---|---|
| 1.29 | 2026-12-22 | Sign-in with Google and the Turnstile bot check (ADR 0025), each off until its keys are set: `POST /auth/google`, `turnstileToken` on register, login, guest and forgot-password, `hasPassword` in `/me`, error codes `BOT_CHECK_FAILED` and `RECENT_SIGN_IN_REQUIRED`, migration 0015; accounts without a password are deleted after a fresh sign-in instead. No `arctic` library. |
| 1.28 | 2026-12-22 | Backend hardening (1.16): `/v1` is frozen as OpenAPI 1.0.0 (`apps/api/openapi.json`, checked by a test); 1,200 requests a minute per address on top of the per-route limits; 60 s limits on requests and database statements; a restart after Redis loses its data replays the last 15 minutes of outbox events; security headers and CSP on the web app; the live server image moved from Debian to Alpine; load test, failure drill, CodeQL and runbooks (`docs/runbooks`). The API client stays hand-typed over the shared schemas (ADR 0002). |
| 1.27 | 2026-12-22 | Offline sync (ADR 0024): `GET /sync` sends a snapshot, then diaries, entries and summaries changed after the cursor, with deletions; `/devices/current/push-token`; `minimumSupportedClient` in `/me` and 426 for older apps; `purge_deleted` trims the feed after 31 days (migration 0014). Web polish (2.9): installable app, error pages, arrow keys turn pages. |
| 1.26 | 2026-12-22 | Quick capture on the home page, photo entries with a caption, and Indian time everywhere in the web app (ADR 0023): `image` uploads with `caption`, media kind `photo` (migration 0013), ENT-14, ENT-15; ENT-13, AUTH-7 and D9 changed. |
| 1.25 | 2026-12-22 | First fixes from the live demo: with someone waiting (`interactive` lane), a provider that takes over 20 s (`interactiveTimeoutSeconds`) gives way to the next; the live demo answers questions with Groq first, and `ask@v3` insists on a source for every sentence and on repeating dates as written (Groq left out sources and worked out wrong dates); `TRUST_PROXY_HOPS` set for Render. |
| 1.24 | 2026-12-22 | Website ready for the live demo (ADR 0022): landing page, sign-in requests go through the website (`/v1/auth/*` proxy) so the refresh cookie stays first-party on free domains, `WEB_PROXY_SECRET` for per-visitor limits, waiting for a sleeping server without losing the session, `SIGN_UP` switch, privacy wording for cloud search, `apps/web/netlify.toml`. |
| 1.23 | 2026-12-22 | Guest demo (ADR 0021) replaces the shared, pre-filled demo account: `POST /auth/guest`, `POST /demo/samples`, `users.demo_expires_at` (migration 0012), `expire_demos` job, limits for guests, error codes `DEMO_LIMIT_REACHED` and `DEMO_FULL`, `password` optional in `POST /account/delete` for guests only, `GUEST_DEMO`, `GUEST_MAX_ACCOUNTS`, `TEXT_ANALYSIS_DELAY_SECONDS`; the web recorder prefers H.264 so a small server can keep the video as it is. |
| 1.22 | 2026-12-22 | Live demo on free hosts without a card (ADR 0020): one container for Redis, API and worker (`infra/render`, `render.yaml`); `gemini_embed` provider, `VIDEO_PROCESSING=light`, `RECOVER_JOBS_ON_START`, `SET_APP_ROLE_LOGIN`, `TRUST_PROXY_HOPS`; retired Groq and Gemini models replaced in the gateway defaults. |
| 1.21 | 2026-12-21 | Timezones are stored under their current IANA names: the API maps the CLDR aliases browsers report (`Asia/Calcutta` → `Asia/Kolkata`) and refuses legacy links (`US/Eastern`) that Postgres images without tz legacy data reject; migration 0011 converts existing users, and a test checks Postgres knows every accepted name. |
| 1.20 | 2026-12-14 | Web settings, privacy and locked diaries (phase 2.8, ADR 0019): `/settings` (profile, AI consent per account and diary, usage, devices, export, deletion) and a public `/privacy` page; locked-diary keys live only in memory, locked entries keep no local drafts. |
| 1.19 | 2026-12-14 | Account lifecycle and locked diaries (ADR 0019): `GET/PATCH /settings` (audited AI consent); `exports` table (migration 0010) and `POST /account/export`, `GET /account/exports[/{id}[/token\|/file]]`, ZIP stored encrypted for 24h, jobs `export_account` and `expire_exports`, live event `export.ready`; `POST /account/delete` (403 on a wrong password) revokes sessions and deletes the DEK at once, `delete_account` removes rows and objects and clears audit IPs; `POST /diaries/{id}/lock` stores Argon2id params and a verifier (empty diaries only, one-way, AI off); `PUT /entries/{id}/locked` stores client-sealed `lockedContent` with status LOCKED and no pipeline; locked diaries hold text entries only for now. |
| 1.18 | 2026-12-14 | Web recording and entry detail (ADR 0018): `GET /entries/{id}/insight`; entry responses carry `failureCode`; `POST /entries/{id}/retry` resumes at the first missing step (event `entry.retry_requested`); `POST /entries/{id}/reanalyze` charges the `reanalyze` quota and marks the insight stale (event `entry.reanalyze_requested`); the web app reads `GET /events` with fetch (`readEventStream`) and opens entry detail from `?entry=&t=`; browsers upload parts straight to storage, so `pnpm storage:setup` accepts `STORAGE_EXTRA_ORIGINS`. |
| 1.17 | 2026-12-14 | Summaries and scheduler (ADR 0017): `schedule_rollups` every 15 min calls SECURITY DEFINER `due_rollups()` (migration 0009); days are due after local 02:00, weeks (Monday–Sunday) after local Monday 03:00 once all their days are summarised; later changes are rebuilt the next local night only; 14-day automatic lookback; one-entry days and one-day weeks need no AI call; mood and trend computed in code; summary content is JSON (`summaryContentSchema`, `SUMMARY_FIELDS`) and the day page returns it structured; entry changes also mark the week stale; `GET /summaries`; `POST /summaries/regenerate` returns 202 with the remaining quota; events `summary.regenerate_requested` and live `summary.ready`. Demo reset and backup trigger wait for Phase 4 and 3.4; all-diaries summaries are not built yet. |
| 1.16 | 2026-12-14 | Ask follow-ups (ADR 0016): the last two turns go to `ask@v2` as context; follow-ups are rewritten into standalone questions by `rewrite_question@v1` on a small model (new purpose `rewrite`: Groq `llama-3.1-8b-instant` → Gemini Flash-Lite → local), outside the user's Ask quota; when no model can rewrite, rules carry the previous topic and cited dates over ("after that", "before that", "tell me more"); `POST /ask` returns `interpretedAs`; migration 0008 adds `rewrite` to `ai_purpose`. |
| 1.15 | 2026-12-14 | Ask your diary (ADR 0013): rule-based question intent (English and Hinglish) with the user's local date; keyword side ORs topic words; evidence = shared topic word or similarity ≥ 0.80 (replaces "< 2 relevant chunks"); `ask@v1` returns `found` so the model can decline; list answers and not-found replies make no model call; only AI-enabled diaries are read; answers cached in Redis encrypted, keyed by a per-user data version; `POST /ask` response adds `kind`, `grounded`, `matches`, `cached`; demo limit `DEMO_ASK_PER_IP_PER_DAY`; 429 `AI_QUOTA_EXCEEDED` now sends `Retry-After`; follow-ups reuse the conversation's scope but not its history. |
| 1.14 | 2026-12-14 | Embeddings and search (ADR 0011): the embedding model runs in-process with ONNX Runtime (`onnx_embed` adapter replaces `ollama_embed`); `EMBEDDING_MODE` (`local`/`fake`) and `EMBEDDING_CACHE_DIR` settings; `entry.analyzed` is written whenever analysis ends (also without an insight and for diaries with AI off) and queues `embed_entry` with a 5-second debounce; chunks ~1,200 characters with ~200 overlap, heuristic summaries not indexed; chunk text encrypted (`CHUNK_FIELDS`); new failure code `INDEXING_FAILED` (voice/video only); `GET /search` returns one result per entry, adds `limit` and `degraded`, excludes deleted entries and locked diaries, uses HNSW iterative scans and is limited to 60 requests a minute per user. |
| 1.13 | 2026-12-14 | Entry analysis (ADR 0010): insights record a `source_hash` so unchanged input is never re-analysed; text edits are debounced 2 minutes with a BullMQ de-duplication key; under 40 words a local heuristic insight is saved with no AI call; short same-day text entries (40–300 words) are batched up to 5 per call; input over ~6k tokens is condensed in ~3k-token parts with at most 8 calls per entry; template metrics are stored encrypted in the new `entry_insights.metrics_enc`; text entries stay `READY` (analysis does not fail them) while voice/video move `ANALYZING → EMBEDDING`; new event `entry.analyzed`; `ENTRY_FIELDS` and `INSIGHT_FIELDS` moved to `@lifebook/crypto`. |
| 1.12 | 2026-12-13 | Transcription (ADR 0009): chunk results are saved encrypted in a new `transcript_parts` table so a restarted job resumes; overlaps are split at their midpoint; silence is detected with ffmpeg `volumedetect` (peak below −50 dB) before any AI call and the entry goes `TRANSCRIBING → READY` (new allowed transition) with an empty transcript; a video without sound, or a user without consent and no local recogniser, also ends `READY` without a transcript; each chunk spends the user's daily media minutes and a spent allowance defers the job to the next UTC midnight with `ai_deferred_until` set; `GET /entries/{id}/transcript` is its own endpoint instead of part of entry detail; new event `entry.transcribed`; `UserCipher` and shared encrypted-field names moved to `@lifebook/crypto`. |
| 1.11 | 2026-12-12 | AI Gateway (ADR 0008): lives in `packages/ai-gateway` (shared by worker and API) instead of `apps/worker/src/ai-gateway`; embeddings route only to local providers (no `gemini_embed`); breaker state is per process; new error code `AI_OUTPUT_INVALID` (502); deferred jobs go back to the delayed set without using a retry attempt (`jobs_log` status `deferred`); a deferred call in the API is 503 `AI_UNAVAILABLE` with `Retry-After`; quota days are UTC; `GET /v1/ai/quota`. |
| 1.10 | 2026-12-12 | Media processing (ADR 0007): files are identified by their first bytes and read with a forced ffmpeg demuxer and local-file protocol only; thumbnails are JPEG (`image/jpeg`), not WebP, because common ffmpeg builds lack a WebP encoder; audio copy is Opus 32 kbps mono in WebM (`audio/webm`) and, for video, the speech copy is `audio_stt`; converted files replace the raw upload's share of the storage quota; the verified SHA-256 of the raw file is stored on the upload; new outbox event `media.processed` queues `transcribe`; `GET /v1/entries/{id}/media`, `GET /v1/media/{id}/token` (bearer auth, 5-minute token with its own audience) and `GET /v1/media/{id}/stream?t=…` (200/206/416, `Cache-Control: private, no-store`, `Cross-Origin-Resource-Policy: cross-origin`); request logs redact `t`, `token` and `access_token` query values; worker settings `FFMPEG_PATH`, `FFPROBE_PATH` and the key-encryption keys; the worker ships as a Docker image; `MEDIA_TOO_LONG` is also raised for overlong WebM files whose duration is only known after conversion. |
| 1.9 | 2026-12-12 | Job system (ADR 0006): the outbox relay runs in the worker under an advisory lock (one batch at a time, strict id order) and publishes live events on per-user Redis channels; every entry status change goes through `transitionEntry` (state machine plus `entry.status_changed` outbox event); `GET /v1/events` authenticates with the bearer header (no token in the URL), sends `: ping` every `EVENTS_HEARTBEAT_SECONDS` (25) re-checking the session, and ends when the access token expires; job ids use `.` separators (`process_media.{entryId}.{uploadId}`) because BullMQ forbids `:`; the reaper re-enqueues up to 3 times, then fails the entry with `PROCESSING_TIMEOUT`, and leaves entries whose job is still queued; `jobs_log` records every attempt; Bull Board runs only in development, in the worker on 127.0.0.1:4001; worker settings `OUTBOX_POLL_MS`, `BULL_BOARD_PORT`. |
| 1.8 | 2026-12-11 | Object storage and resumable uploads (ADR 0005): SeaweedFS replaces MinIO for local development and tests (MinIO stopped publishing community images); `POST /uploads` creates the voice/video entry and is idempotent per entry and file (it resumes the upload in progress); `GET /uploads/{id}` returns presigned URLs for missing parts; completion verifies parts via ListParts on the server, so clients send no part list; uploads in progress count against the storage quota; new error code `UPLOAD_EXPIRED` (410); `S3_PUBLIC_ENDPOINT` and `S3_FORCE_PATH_STYLE` settings; `expire_uploads` job (scheduled with the 1.6 queues); per-user limit of 60 upload starts an hour. |
| 1.7 | 2026-12-11 | Day pages and editor (ADR 0015): autosave writes an IndexedDB draft first and deletes it only once the server confirms; a `409` or stale draft shows a conflict banner (keep mine / load latest) instead of merging; drafts are cleared on sign-out; day navigation uses `history.pushState` so pages can flip; calendar weeks start on Monday. |
| 1.6 | 2026-12-11 | Web app started (Next.js 16, React 19, Tailwind 4): typed API client written over the shared Zod schemas instead of OpenAPI codegen (ADR 0002); e2e tests run an isolated API (:4100) and web build (:3100) against the dev datastores; accessibility checked with axe in Playwright. |
| 1.5 | 2026-12-11 | Diaries, entries and day pages implemented (ADR 0012): no-op writes succeed regardless of version; `409 VERSION_CONFLICT` carries `currentVersion`; `content_hash` is a keyed HMAC; Tiptap documents restricted to the editor's nodes/marks (links http/https/mailto only), max depth 32; `IDEMPOTENCY_IN_PROGRESS` error code; `purge_deleted` discovers users through a SECURITY DEFINER function (migration 0003); dev seed via `pnpm db:seed`. |
| 1.4 | 2026-12-11 | Auth implemented (ADR 0014): EdDSA access tokens, refresh families with 10 s grace, cookie only with `X-Client: web/*`, `AUTH_TOKEN_INVALID` error code, SMTP mailer (Resend via SMTP in prod). |
| 1.3 | 2026-12-11 | Crypto core implemented (ADR 0004): media header is 29 bytes (`LBKM`); KEKs load from `KEK_V<n>_PATH` (prod) or `KEK_V<n>` (dev); libsodium sumo build. |
| 1.2 | 2026-12-11 | Postgres 18 (native `uuidv7()`); RLS via `app_current_user_id()` (fail-closed); pre-auth lookups planned as SECURITY DEFINER functions (ADR 0003); dev seed moved to 1.4 (needs crypto). |
| 1.1 | 2026-12-11 | Node 26 LTS; crypto (1.2) now precedes auth (1.3) because registration creates the DEK; RLS `FORCE` + transaction rule; single API replica hosting the query embedder; no silence trimming in v1; A1 enumeration decision; build order grouped into milestones (see `docs/PROGRESS.md`). |
