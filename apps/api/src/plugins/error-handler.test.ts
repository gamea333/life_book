import { AiQuotaExceededError, DeferredError } from '@lifebook/ai-gateway';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { errorHandlerPlugin } from './error-handler';

async function appThrowing(error: Error) {
  const app = Fastify();
  await app.register(errorHandlerPlugin);
  app.get('/boom', () => {
    throw error;
  });
  return app;
}

describe('AI errors', () => {
  it('turns a deferred AI call into 503 AI_UNAVAILABLE with Retry-After', async () => {
    const app = await appThrowing(new DeferredError(new Date(Date.now() + 90_000), 'budget spent'));
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(80);
    // The reason names providers, not users; it must not reach clients.
    expect(res.body).not.toContain('budget spent');
  });

  it('turns an exhausted allowance into 429 AI_QUOTA_EXCEEDED', async () => {
    const app = await appThrowing(new AiQuotaExceededError('ask', new Date()));
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
  });
});
