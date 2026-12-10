# Lifebook

A privacy-first, AI-assisted personal life diary. Keep multiple independent diaries ("Lives"), capture memories by voice, video or writing, and let an assistant transcribe, summarise and answer questions about your life — with every entry encrypted per user.

> Status: early development. See [docs/PROGRESS.md](docs/PROGRESS.md).

## Documentation
- [Specification & architecture](docs/SPEC.md)
- [Progress](docs/PROGRESS.md)
- [Architecture decisions](docs/adr/)

## Repository layout
```
apps/        deployables (api, worker, web, mobile)
packages/    shared libraries (@lifebook/*)
infra/       docker, compose, scripts
docs/        spec, progress, ADRs, runbooks
```
