import { AppError } from '@lifebook/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { createTestApp, type TestApp } from '../test/test-app';

let testApp: TestApp;
let app: FastifyInstance;

afterEach(async () => {
  await testApp.close();
});

async function startApp() {
  testApp = await createTestApp({ readinessChecks: [] });
  app = testApp.app;
  return app;
}

async function appWithTestRoutes() {
  await startApp();
  const typed = app.withTypeProvider<ZodTypeProvider>();
  typed.post(
    '/test/echo',
    { schema: { body: z.object({ email: z.email(), age: z.number().int() }) } },
    (request) => request.body,
  );
  typed.get('/test/app-error', () => {
    throw new AppError('VERSION_CONFLICT', 'stale version');
  });
  typed.get('/test/crash', () => {
    throw new Error('database password is hunter2');
  });
  return app;
}

describe('error handling', () => {
  it('unknown route returns problem+json 404 with requestId', async () => {
    await startApp();
    const res = await app.inject({ method: 'GET', url: '/nope' });

    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    const body = res.json<{ code: string; requestId: string }>();
    expect(body.code).toBe('NOT_FOUND');
    expect(body.requestId).toBe(res.headers['x-request-id']);
  });

  it('validation errors return 422 with field paths', async () => {
    await appWithTestRoutes();
    const res = await app.inject({
      method: 'POST',
      url: '/test/echo',
      payload: { email: 'not-an-email', age: 'x' },
    });

    expect(res.statusCode).toBe(422);
    const body = res.json<{ code: string; errors: { path: string }[] }>();
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.errors.map((e) => e.path).sort()).toEqual(['body.age', 'body.email']);
  });

  it('AppError maps to its catalogue status and code', async () => {
    await appWithTestRoutes();
    const res = await app.inject({ method: 'GET', url: '/test/app-error' });

    expect(res.statusCode).toBe(409);
    expect(res.json<{ code: string }>().code).toBe('VERSION_CONFLICT');
  });

  it('unexpected errors return 500 INTERNAL without leaking details', async () => {
    await appWithTestRoutes();
    const res = await app.inject({ method: 'GET', url: '/test/crash' });

    expect(res.statusCode).toBe(500);
    expect(res.json<{ code: string }>().code).toBe('INTERNAL');
    expect(res.body).not.toContain('hunter2');
  });
});

describe('request id', () => {
  it('reuses a valid incoming UUID and replaces anything else', async () => {
    await startApp();
    const id = '0193b1c4-7d2e-7a8b-9c0d-1e2f3a4b5c6d';

    const kept = await app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': id },
    });
    const replaced = await app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': 'evil\ninjected' },
    });

    expect(kept.headers['x-request-id']).toBe(id);
    expect(replaced.headers['x-request-id']).not.toContain('evil');
  });
});

describe('openapi', () => {
  it('documents every route, including the recursive entry content schema', async () => {
    await startApp();
    await app.ready();
    const spec = app.swagger() as { paths: Record<string, unknown> };

    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        '/v1/diaries',
        '/v1/diaries/{id}',
        '/v1/diaries/reorder',
        '/v1/entries/{id}',
        '/v1/diaries/{id}/pages',
        '/v1/diaries/{id}/pages/{date}',
      ]),
    );
  });
});

describe('cors', () => {
  it('lets the web app use every method the API exposes, and nobody else', async () => {
    await startApp();
    const preflight = (origin: string) =>
      app.inject({
        method: 'OPTIONS',
        url: '/v1/diaries/x',
        headers: {
          origin,
          'access-control-request-method': 'DELETE',
          'access-control-request-headers': 'authorization,content-type,idempotency-key',
        },
      });

    const allowed = await preflight('http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(String(allowed.headers['access-control-allow-methods']).split(/, */)).toEqual(
      expect.arrayContaining(['PUT', 'PATCH', 'DELETE']),
    );
    const foreign = await preflight('https://evil.example');
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
  });
});
