import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../app';
import { testConfig } from '../../../test/config';
import type { ReadinessCheck } from './readiness';

const up = (name: string): ReadinessCheck => ({ name, check: () => Promise.resolve() });
const down = (name: string): ReadinessCheck => ({
  name,
  check: () => Promise.reject(new Error('connection refused')),
});

let app: FastifyInstance;

afterEach(async () => {
  await app.close();
});

describe('health', () => {
  it('/healthz is always 200', async () => {
    app = await buildApp({ config: testConfig(), readinessChecks: [down('postgres')] });
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('/readyz is 200 when Postgres and Redis are up', async () => {
    app = await buildApp({ config: testConfig(), readinessChecks: [up('postgres'), up('redis')] });
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { postgres: 'up', redis: 'up' } });
  });

  it.each(['postgres', 'redis'])('/readyz is 503 when %s is down', async (failing) => {
    const checks = ['postgres', 'redis'].map((name) => (name === failing ? down(name) : up(name)));
    app = await buildApp({ config: testConfig(), readinessChecks: checks });
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json<{ checks: Record<string, string> }>().checks[failing]).toBe('down');
  });

  it('/readyz is 503 against unreachable real datastores', async () => {
    app = await buildApp({
      config: testConfig({
        DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        REDIS_URL: 'redis://127.0.0.1:1',
      }),
    });
    await app.ready();
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'not_ready',
      checks: { postgres: 'down', redis: 'down' },
    });
  });
});
