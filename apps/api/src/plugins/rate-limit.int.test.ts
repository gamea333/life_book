import type { Problem } from '@lifebook/shared';
import { afterAll, expect, it } from 'vitest';
import { createTestApp, isolatedDatabase } from '../../test/test-app';

const { app, close } = await createTestApp({
  database: await isolatedDatabase(),
  rateLimits: { everything: { max: 3, windowMs: 60_000 } },
});
afterAll(close);

it('limits every route per address, except health checks', async () => {
  const get = (url: string, remoteAddress: string) =>
    app.inject({ method: 'GET', url, remoteAddress });
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await get('/v1/me', '203.0.113.1')).statusCode);
  expect(statuses).toEqual([401, 401, 401, 429]);
  const refused = await get('/v1/diaries', '203.0.113.1');
  expect(refused.json<Problem>().code).toBe('RATE_LIMITED');
  expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);

  expect((await get('/v1/me', '203.0.113.2')).statusCode).toBe(401);
  expect((await get('/healthz', '203.0.113.1')).statusCode).toBe(200);
});
