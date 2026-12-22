# Lifebook

A privacy-first, AI-assisted personal life diary. Keep multiple independent diaries ("Lives"), capture memories by voice, video, photo or writing, and let an assistant transcribe, summarise and answer questions about your life — with every entry encrypted per user.

## Live links

| What        | Link                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Website     | **[lifebookofours.netlify.app](https://lifebookofours.netlify.app)**                                                                 |
| Backend API | [lifebook-api-p2vn.onrender.com](https://lifebook-api-p2vn.onrender.com/readyz) (opens its live status: database, Redis and storage) |

No sign-up needed: choose the demo and you get a private, empty diary for 24 hours. It runs on free servers that sleep when unused, so the first start can take about a minute.

[![CI](https://github.com/gamea333/life_book/actions/workflows/ci.yml/badge.svg)](https://github.com/gamea333/life_book/actions/workflows/ci.yml)

![Opening a day in the sample diary, turning a page, and finding an entry by asking why reminders failed](docs/images/demo.gif)

## What it does

- Write, save a voice note or add a photo with a caption in one tap from the home page; record a video or upload a file on any day's page.
- Speech becomes a transcript you can correct and play from any line. Days and weeks get summaries.
- Search by word and by meaning, and ask questions. Answers come only from your entries and link to them.
- AI is off until you agree to it. Locked diaries are encrypted in the browser, so the server cannot read them.

## How it works

```mermaid
flowchart LR
  B[Browser<br/>Next.js on Netlify]
  A[API<br/>Fastify]
  W[Worker<br/>BullMQ, ffmpeg]
  P[(Postgres<br/>pgvector, RLS)]
  R[(Redis)]
  S[(Private S3 bucket)]
  G[AI gateway<br/>Groq, Gemini]

  B -- requests, live events --> A
  B -- upload in parts --> S
  A --> P
  A --> R
  R --> W
  W --> P
  W -- encrypted media --> S
  W --> G
  A --> G
```

In the live demo, the API, worker and Redis share one 512 MB container on Render, with Postgres on Neon and files on Backblaze B2.

Decisions worth reading:

- [A key per user](docs/adr/0004-envelope-encryption.md) encrypts entries, transcripts and recordings, and the database enforces row-level security.
- [The AI gateway](docs/adr/0008-ai-gateway.md) keeps free budgets, falls back between providers and gives up on slow ones while someone waits.
- [A private account per demo visitor](docs/adr/0021-guest-demo.md) instead of one shared demo.
- [The whole backend in one small container](docs/adr/0020-small-server-profile.md), and [a website on another domain](docs/adr/0022-website-on-another-domain.md).

What is built and what is not: [docs/PROGRESS.md](docs/PROGRESS.md).

**Built with** TypeScript, Next.js and React, Fastify, Zod, Drizzle, Postgres with pgvector, Redis and BullMQ, ffmpeg, Vitest and Playwright.

## Measured

On a laptop, 22 December 2026, against the real API, worker and databases with fake AI answers:

| Check                                      | Result                                                     |
| ------------------------------------------ | ---------------------------------------------------------- |
| 100 requests a second for 5 minutes        | 30,120 requests, 95% answered within 13.3 ms, no errors    |
| Worker, Redis and Postgres killed mid-work | 376 entries saved meanwhile, none lost or doubled          |
| Known flaws in the live server image       | 0 high or critical (Trivy)                                 |
| Backup, restore and master-key rotation    | Every row back, all 414 user keys moved to the new key     |
| Lighthouse, landing page                   | 100 for performance, accessibility, best practices and SEO |

Run the first two yourself: `pnpm build`, then `pnpm --filter @lifebook/api load-test` or `drill`.

## Security

- **Encryption.** Entries, transcripts, summaries and recordings are encrypted with a key per user, itself encrypted by a master key kept outside the database. Deleting an account destroys its key at once.
- **Isolation.** Every query runs under row-level security as one user, so a forgotten filter cannot show someone else's diary.
- **Sessions.** Passwords use Argon2id. Refresh tokens change on every use, and using an old one signs that device out.
- **AI.** Nothing is sent to an AI provider without consent, and diary text never appears in logs.
- **Limits of this.** The server can read ordinary diaries while it works on them, and the search index is not encrypted. Only locked diaries are closed to the server. The [privacy page](https://lifebookofours.netlify.app/privacy) says the same to users.

## Documentation

- [Specification & architecture](docs/SPEC.md)
- [Progress](docs/PROGRESS.md)
- [Architecture decisions](docs/adr/)
- [Runbooks](docs/runbooks/)

## Local development

Requirements: Node 26, pnpm, Docker, and ffmpeg with ffprobe (`brew install ffmpeg`; the worker image and CI install their own).

```bash
pnpm install
cp .env.example .env
pnpm infra:up        # Postgres 18 (pgvector), Redis, Mailpit, SeaweedFS (S3)
pnpm db:migrate      # apply migrations
pnpm storage:setup   # create the bucket with CORS and lifecycle rules
pnpm db:seed         # optional: alice@ / bob@example.com with diaries and entries
pnpm dev             # website on :3000, API on :4000, worker (Bull Board on 127.0.0.1:4001/queues)
```

| URL                           | What                                 |
| ----------------------------- | ------------------------------------ |
| http://localhost:3000         | Website                              |
| http://localhost:4000/healthz | Liveness                             |
| http://localhost:4000/readyz  | Readiness (Postgres, Redis, storage) |
| http://localhost:4000/docs    | API reference (dev only)             |
| http://localhost:8025         | Mailpit (captured emails)            |

Checks: `pnpm lint && pnpm typecheck && pnpm test` (integration tests start throwaway containers, so Docker must be running).

## Search quality

Measured by the tests in `apps/api/src/modules/search/` with the real local embedding model (`multilingual-e5-small`), see [ADR 0011](docs/adr/0011-local-embeddings-and-hybrid-search.md):

| Mode     | MRR@10 (14 labelled queries) | p95 latency, 10,000 chunks |
| -------- | ---------------------------- | -------------------------- |
| Keyword  | 0.214                        | 13.5 ms                    |
| Semantic | 0.806                        | 29.9 ms                    |
| Hybrid   | 0.806                        | 42.0 ms                    |

Embeddings and the full-text index are stored unencrypted (protected by row-level security) so they can be searched; chunk text itself is encrypted. See SPEC Section 14.6.

## Repository layout

```
apps/        deployables (api, worker, web)
packages/    shared libraries (@lifebook/*)
infra/       local services, live server image
docs/        spec, progress, ADRs, runbooks
```
