import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../../test/test-app';
import type { ReadinessCheck } from './readiness';

const up = (name: string): ReadinessCheck => ({ name, check: () => Promise.resolve() });
const down = (name: string): ReadinessCheck => ({
  name,
  check: () => Promise.reject(new Error('connection refused')),
});

let testApp: TestApp;

afterEach(async () => {
  await testApp.close();
});

async function appWith(readinessChecks?: ReadinessCheck[]) {
  testApp = await createTestApp(readinessChecks ? { readinessChecks } : {});
  return testApp.app;
}

describe('health', () => {
  it('/healthz is always 200', async () => {
    const app = await appWith([down('postgres')]);
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('/readyz is 200 when Postgres and Redis are up', async () => {
    const app = await appWith([up('postgres'), up('redis')]);
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { postgres: 'up', redis: 'up' } });
  });

  it.each(['postgres', 'redis'])('/readyz is 503 when %s is down', async (failing) => {
    const checks = ['postgres', 'redis'].map((name) => (name === failing ? down(name) : up(name)));
    const app = await appWith(checks);
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json<{ checks: Record<string, string> }>().checks[failing]).toBe('down');
  });

  it('/readyz is 503 against unreachable real datastores', async () => {
    // Default test services point at unreachable ports.
    const app = await appWith();
    await app.ready();
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'not_ready',
      checks: { postgres: 'down', redis: 'down', storage: 'down' },
    });
  });
});
