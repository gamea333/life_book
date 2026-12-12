import { afterAll, describe, expect, it } from 'vitest';
import { AiQuotaExceededError } from '@lifebook/ai-gateway';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { app, mailer, services, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

describe('GET /v1/ai/quota', () => {
  it('requires authentication', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/ai/quota' });
    expect(res.statusCode).toBe(401);
  });

  it("shows today's allowance and what has been spent", async () => {
    const { session } = await signedInUser(app, mailer);
    const get = () =>
      app.inject({ method: 'GET', url: '/v1/ai/quota', headers: bearer(session.accessToken) });

    const fresh = await get();
    expect(fresh.statusCode).toBe(200);
    const body = fresh.json<{ quotas: { action: string; limit: number; used: number }[] }>();
    expect(body.quotas.map((q) => q.action)).toEqual([
      'ask',
      'reanalyze',
      'regenerate_summary',
      'audio_minutes',
      'video_minutes',
    ]);
    expect(body.quotas.find((q) => q.action === 'ask')).toMatchObject({
      limit: 20,
      used: 0,
      remaining: 20,
    });

    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(session.accessToken),
    });
    const { id } = me.json<{ id: string }>();
    await services.gateway.quotas.consume(id, 'ask', 3);
    const after = (await get()).json<{
      quotas: { action: string; used: number; remaining: number }[];
    }>();
    expect(after.quotas.find((q) => q.action === 'ask')).toMatchObject({ used: 3, remaining: 17 });
  });

  it('refuses beyond the limit with AI_QUOTA_EXCEEDED', async () => {
    const { session } = await signedInUser(app, mailer);
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(session.accessToken),
    });
    const { id } = me.json<{ id: string }>();
    await services.gateway.quotas.consume(id, 'reanalyze', 5);
    await expect(services.gateway.quotas.consume(id, 'reanalyze')).rejects.toBeInstanceOf(
      AiQuotaExceededError,
    );
  });

  it('runs the gateway in fake mode', () => {
    expect(services.gateway.mode).toBe('fake');
  });
});
