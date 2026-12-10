# 0001 — TypeScript monorepo (pnpm + Turborepo)

- Status: Accepted
- Date: 2026-12-11

## Context

Lifebook has several deployables (API, worker, web, later mobile) that must agree on request/response shapes, error codes, encryption formats and upload logic. Keeping these in separate repos invites drift.

## Decision

One repository, TypeScript strict everywhere, pnpm workspaces for linking and Turborepo for cached tasks.

- `apps/*`: deployables. `packages/*`: shared libraries named `@lifebook/<name>`.
- Internal packages are consumed as TypeScript source (no per-package build step); apps compile them in.

## Consequences

- A schema change in `@lifebook/shared` is type-checked against every client in one CI run.
- One lockfile, one toolchain version, one place for lint/tsconfig presets.
- Docker images must be built from the repo root with workspace-aware installs (`pnpm deploy` / `turbo prune`).
