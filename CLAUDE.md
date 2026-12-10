# Lifebook — rules for Claude Code

## Workflow

- Spec: `docs/SPEC.md`. Progress: `docs/PROGRESS.md`. Read both before starting work.
- Work only on the sub-phase named. Finish its "Done-when" checklist, tick it in `docs/PROGRESS.md`, then stop.
- Run `pnpm lint && pnpm typecheck && pnpm test` before declaring a task done.
- When a design decision changes: update `docs/SPEC.md` (+ its Changelog) and add an ADR in `docs/adr/`.

## Git

- Schema changes: edit `packages/db/src/schema`, run `pnpm db:generate`, commit the generated migration. RLS/grants for new user tables go in a migration and in `USER_TABLES` of `rls.int.test.ts`.
- Conventional commits, one sub-phase or smaller per commit: `feat(api): phase 1.3 auth & sessions`.
- Commits are authored by the repo owner only. Never add `Co-Authored-By`, "Generated with", or any AI attribution to commits or PRs.
- Never commit secrets (`.env*`, keys, `*.pem`). Migrations are forward-only; never edit an applied one.

## Code

- TypeScript strict everywhere. No `any` unless justified in a comment.
- All request/response shapes are Zod schemas in `packages/shared`. API and clients import from there.
- Every new endpoint: Zod schema + OpenAPI registration + integration test.
- Every DB query touching user data runs inside `withUser()` (scoped by `user_id` AND Postgres RLS).
- All AI calls go through the AI Gateway (`apps/worker/src/ai-gateway`). Never call a provider directly.
- Every background job is idempotent and safe to retry. Job payloads carry IDs only.
- Never log diary content, transcripts, summaries, keys, tokens, or passwords.

## Folder structure (keep it this way)

- `apps/*` are deployables (api, worker, web, mobile). `packages/*` are shared libraries. `infra/*` is ops. `docs/*` is documentation.
- Inside an app, feature code lives in `src/modules/<feature>/` (routes, service, schemas, tests together). Cross-cutting Fastify plugins in `src/plugins/`.
- No catch-all `utils.ts`/`helpers.ts` dumping grounds. Name files after what they do.
- Tests sit next to the code as `*.test.ts`; integration tests that need containers are `*.int.test.ts`.
- Do not create files or folders a phase does not need yet. No placeholder `.gitkeep` files.
- Package manager is pnpm. Internal packages are named `@lifebook/<name>`.
