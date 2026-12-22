# Architecture Decision Records

One file per decision: `NNNN-short-title.md`, using the template below. ADRs are written when the decision is implemented; the planned list is in `docs/SPEC.md` Section 26.

| #                                                    | Title                                                                     | Status   |
| ---------------------------------------------------- | ------------------------------------------------------------------------- | -------- |
| [0001](0001-typescript-monorepo.md)                  | TypeScript monorepo (pnpm + Turborepo)                                    | Accepted |
| [0002](0002-fastify-zod-typed-client.md)             | Schema-first API (Fastify + Zod) and a typed client from the same schemas | Accepted |
| [0003](0003-postgres-rls-tenancy.md)                 | Postgres 18 + pgvector with RLS tenant isolation                          | Accepted |
| [0004](0004-envelope-encryption.md)                  | Application-level envelope encryption                                     | Accepted |
| [0005](0005-direct-to-storage-uploads.md)            | Direct-to-storage resumable multipart uploads                             | Accepted |
| [0006](0006-job-system.md)                           | Job system: transactional outbox, BullMQ queues, live events over SSE     | Accepted |
| [0007](0007-media-processing-and-playback.md)        | Media processing: sniffed containers, encrypted outputs, ranged playback  | Accepted |
| [0008](0008-ai-gateway.md)                           | AI Gateway as a shared package: limits, fallback, consent, quotas         | Accepted |
| [0009](0009-chunked-resumable-transcription.md)      | Chunked, resumable transcription with silence detection                   | Accepted |
| [0010](0010-token-frugal-entry-analysis.md)          | Token-frugal entry analysis: debounce, batching, map-reduce               | Accepted |
| [0011](0011-local-embeddings-and-hybrid-search.md)   | Local embeddings in-process and hybrid search with RRF                    | Accepted |
| [0012](0012-client-ids-and-change-feed.md)           | Client ids, idempotent writes and a sync change feed                      | Accepted |
| [0013](0013-ask-your-diary.md)                       | Ask your diary: grounded answers on a small token budget                  | Accepted |
| [0014](0014-session-auth.md)                         | Own session auth: short JWTs + rotating refresh-token families            | Accepted |
| [0015](0015-web-autosave-local-drafts.md)            | Web autosave: local drafts first, explicit conflict choice                | Accepted |
| [0016](0016-ask-follow-up-questions.md)              | Ask follow-ups: small-model rewrite, conversation context, free fallback  | Accepted |
| [0017](0017-summaries-and-scheduler.md)              | Summaries and the rollup scheduler                                        | Accepted |
| [0018](0018-entry-detail-and-live-status.md)         | Entry detail, retry and live status in the web app                        | Accepted |
| [0019](0019-account-lifecycle-and-locked-diaries.md) | Account lifecycle and locked diaries                                      | Accepted |
| [0020](0020-small-server-profile.md)                 | A small-server profile for the free live demo                             | Accepted |
| [0021](0021-guest-demo.md)                           | A private guest account for every demo visitor                            | Accepted |
| [0022](0022-website-on-another-domain.md)            | A website and an API on different free domains                            | Accepted |
| [0023](0023-quick-capture-and-photos.md)             | Quick capture on the home page, photo entries and Indian time             | Accepted |
| [0024](0024-offline-sync-feed.md)                    | Offline sync: a change feed that never skips                              | Accepted |

## Template

```markdown
# NNNN — Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context

What forces are at play.

## Decision

What we decided.

## Consequences

What becomes easier, what becomes harder.
```
