# Lifebook

A privacy-first, AI-assisted personal life diary. Keep multiple independent diaries ("Lives"), capture memories by voice, video or writing, and let an assistant transcribe, summarise and answer questions about your life — with every entry encrypted per user.

> Status: early development. See [docs/PROGRESS.md](docs/PROGRESS.md).

## Documentation

- [Specification & architecture](docs/SPEC.md)
- [Progress](docs/PROGRESS.md)
- [Architecture decisions](docs/adr/)

## Local development

Requirements: Node 26, pnpm, Docker, and ffmpeg with ffprobe (`brew install ffmpeg`; the worker image and CI install their own).

```bash
pnpm install
cp .env.example .env
pnpm infra:up        # Postgres 18 (pgvector), Redis, Mailpit, SeaweedFS (S3)
pnpm db:migrate      # apply migrations
pnpm storage:setup   # create the bucket with CORS and lifecycle rules
pnpm db:seed         # optional: alice@ / bob@example.com with diaries and entries
pnpm dev             # API on :4000, worker (Bull Board on 127.0.0.1:4001/queues)
```

| URL                           | What                         |
| ----------------------------- | ---------------------------- |
| http://localhost:4000/healthz | Liveness                     |
| http://localhost:4000/readyz  | Readiness (Postgres + Redis) |
| http://localhost:4000/docs    | API reference (dev only)     |
| http://localhost:8025         | Mailpit (captured emails)    |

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
apps/        deployables (api, worker, web, mobile)
packages/    shared libraries (@lifebook/*)
infra/       docker, compose, scripts
docs/        spec, progress, ADRs, runbooks
```
