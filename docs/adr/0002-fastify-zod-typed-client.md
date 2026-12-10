# 0002 — Schema-first API with Fastify + Zod, and a typed client from the same schemas

- Status: Accepted
- Date: 2026-12-11

## Context

The API, web app and (later) mobile app must agree on every request and response shape. The plan was Fastify + Zod + OpenAPI with a client generated from the OpenAPI document.

## Decision

- Every request and response shape is a Zod schema in `packages/shared`. Fastify validates and serialises with them (`fastify-type-provider-zod`), and the OpenAPI document at `/docs` is generated from them.
- The client (`packages/api-client`) is written by hand over the same schemas' TypeScript types instead of being generated from OpenAPI. One source of truth, no codegen step, and types change the moment a schema does. It handles the access token in memory, a single shared refresh with one retry on 401, and RFC 9457 problems as `ApiError`.
- The web app and the mobile app both use this client; mobile supplies `getRefreshToken`/`onTokens` for body-token transport.

## Consequences

- No generated code to keep in sync; a schema change that breaks a client fails typecheck in CI.
- The OpenAPI document remains for humans and third parties; it is not on the client's critical path.
- Endpoints are added to the client by hand (one line each).
