import { createDatabase, schema, type DatabaseConnection } from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import { createLogger } from '@lifebook/observability';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { nextUtcMidnight, type Clock } from './clock';
import { DEFAULT_GATEWAY_CONFIG, gatewayConfigSchema, type GatewayConfig } from './config';
import { databaseConsent } from './consent';
import { createGateway } from './create-gateway';
import {
  AiConsentRequiredError,
  AiOutputInvalidError,
  AiQuotaExceededError,
  DeferredError,
} from './errors';
import { AiGateway, type CallContext } from './gateway';
import { definePrompt } from './prompts';
import { FakeEmbedder } from './providers/fake';
import { OnnxEmbedder } from './providers/onnx-embedder';
import { buildProviders } from './providers/registry';
import { DatabaseUsageSink } from './usage';

class FakeClock implements Clock {
  constructor(private ms = Date.now()) {}
  now() {
    return this.ms;
  }
  advance(ms: number) {
    this.ms += ms;
  }
}

let database: TestDatabase;
let redisServer: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let redis: Redis;
let clock: FakeClock;

beforeAll(async () => {
  [database, redisServer] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  redis = new Redis(redisServer.url);
});

beforeEach(async () => {
  await redis.flushall();
  clock = new FakeClock();
});

afterAll(async () => {
  redis.disconnect();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), redisServer.stop()]);
});

function configWith(patch: (config: GatewayConfig) => void): GatewayConfig {
  const config = structuredClone(DEFAULT_GATEWAY_CONFIG);
  patch(config);
  return gatewayConfigSchema.parse(config);
}

/** A fake-mode gateway wired to the real Redis and Postgres. */
function gatewayWith(config: GatewayConfig = DEFAULT_GATEWAY_CONFIG): AiGateway {
  const env = { AI_MODE: 'fake' as const };
  const { providers, controls } = buildProviders(config, { ...env });
  return new AiGateway({
    config,
    env,
    providers,
    controls,
    redis,
    clock,
    usage: new DatabaseUsageSink(app.db, clock),
    consent: databaseConsent(app.db),
    logger: createLogger({ service: 'gateway-test', level: 'silent' }),
  });
}

/** A user with the given AI settings; `ctx` is ready to pass to the gateway. */
async function userWith({ consent = true, diaryAi = true } = {}) {
  const { userId, diaryId } = await insertTestEntry(owner.db, { aiEnabled: diaryAi });
  await owner.db
    .update(schema.users)
    .set({ aiConsent: consent })
    .where(eq(schema.users.id, userId));
  const ctx = (lane: CallContext['lane'] = 'normal'): CallContext => ({ userId, diaryId, lane });
  return { userId, diaryId, ctx };
}

const audio = (seconds: number) => ({
  data: new Uint8Array(8),
  mimeType: 'audio/webm',
  durationSeconds: seconds,
});
const ask = { system: 's', prompt: 'p', json: false, maxOutputTokens: 50 };

describe('fallback and circuit breaker', () => {
  it('falls back on a 429, opens the breaker, and closes it after the cooldown', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    gateway.control('groq_stt').failNext('rate_limited', 1_000);

    const first = await gateway.transcribe(audio(5), ctx());
    expect(first.text).toContain('Fake transcript');
    expect(gateway.control('groq_stt').calls).toBe(1);
    expect(gateway.control('local_stt').calls).toBe(1);
    expect(gateway.isBreakerOpen('groq_stt')).toBe(true);

    // While open, the primary is not even tried.
    await gateway.transcribe(audio(5), ctx());
    expect(gateway.control('groq_stt').calls).toBe(1);
    expect(gateway.control('local_stt').calls).toBe(2);

    clock.advance(DEFAULT_GATEWAY_CONFIG.breaker.cooldownSeconds * 1000 + 1);
    await gateway.transcribe(audio(5), ctx());
    expect(gateway.control('groq_stt').calls).toBe(2);
    expect(gateway.isBreakerOpen('groq_stt')).toBe(false);
  });

  it('moves on from a slow provider only while someone is waiting', async () => {
    const config = configWith((c) => {
      c.interactiveTimeoutSeconds = 0.05;
      c.routes.embed = ['slow', 'local_embed'];
      c.providers.slow = { adapter: 'onnx_embed', model: 'slow', local: true, limits: {} };
    });
    const quick = new FakeEmbedder({ id: 'local_embed', model: 'quick', local: true }, 384);
    const slow = new FakeEmbedder({ id: 'slow', model: 'slow', local: true }, 384);
    const answer = slow.embed.bind(slow);
    const slowCall = vi.spyOn(slow, 'embed').mockImplementation(async (texts) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return answer(texts);
    });
    const quickCall = vi.spyOn(quick, 'embed');
    const gateway = new AiGateway({
      config,
      env: { AI_MODE: 'fake' },
      providers: new Map([
        ['slow', slow],
        ['local_embed', quick],
      ]),
      redis,
      clock,
    });
    const { ctx } = await userWith();

    await gateway.embed(['a'], { ...ctx(), lane: 'interactive' });
    expect(slowCall).toHaveBeenCalledTimes(1);
    expect(quickCall).toHaveBeenCalledTimes(1);

    await gateway.embed(['a'], { ...ctx(), lane: 'background' });
    expect(slowCall).toHaveBeenCalledTimes(2);
    expect(quickCall).toHaveBeenCalledTimes(1);
  });

  it('re-opens the breaker when the probe after the cooldown fails', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    gateway.control('groq_stt').failAlways('rate_limited');
    await gateway.transcribe(audio(5), ctx());
    clock.advance(DEFAULT_GATEWAY_CONFIG.breaker.cooldownSeconds * 1000 + 1);

    await gateway.transcribe(audio(5), ctx());
    expect(gateway.control('groq_stt').calls).toBe(2);
    expect(gateway.isBreakerOpen('groq_stt')).toBe(true);
    await gateway.transcribe(audio(5), ctx());
    expect(gateway.control('groq_stt').calls).toBe(2);
  });

  it('opens only after repeated outages, and defers when nothing is left', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    for (const id of ['gemini_flash', 'groq_llm']) gateway.control(id).failAlways('unavailable');

    for (let i = 0; i < 3; i += 1) {
      await expect(gateway.generate(ask, { ...ctx(), purpose: 'ask' })).rejects.toBeInstanceOf(
        DeferredError,
      );
    }
    expect(gateway.isBreakerOpen('gemini_flash')).toBe(true);
    const calls = gateway.control('gemini_flash').calls;
    await expect(gateway.generate(ask, { ...ctx(), purpose: 'ask' })).rejects.toBeInstanceOf(
      DeferredError,
    );
    expect(gateway.control('gemini_flash').calls).toBe(calls);
  });
});

describe('budgets and lanes', () => {
  const askLimits = (config: GatewayConfig) => {
    for (const id of ['gemini_flash', 'groq_llm']) {
      const provider = config.providers[id];
      if (provider) provider.limits = { rpd: 10 };
    }
  };

  it('defers with the next reset time once the daily budget is spent', async () => {
    const gateway = gatewayWith(configWith(askLimits));
    const { ctx } = await userWith();
    // 10 requests/day × 0.8 safety margin = 8 per provider, two providers.
    for (let i = 0; i < 16; i += 1) {
      await gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' });
    }
    const error = await gateway
      .generate(ask, { ...ctx('interactive'), purpose: 'ask' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeferredError);
    expect((error as DeferredError).retryAt.getTime()).toBe(nextUtcMidnight(clock.now()));

    clock.advance(nextUtcMidnight(clock.now()) - clock.now() + 1);
    await expect(
      gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' }),
    ).resolves.toBeDefined();
  });

  it('keeps headroom for interactive calls when background work has used its share', async () => {
    const gateway = gatewayWith(configWith(askLimits));
    const { ctx } = await userWith();

    let backgroundDone = 0;
    for (;;) {
      try {
        await gateway.generate(ask, { ...ctx('background'), purpose: 'ask' });
        backgroundDone += 1;
      } catch (error) {
        expect(error).toBeInstanceOf(DeferredError);
        break;
      }
    }
    // 30% of the 8 allowed per provider (floor 2), across both providers.
    expect(backgroundDone).toBe(4);

    // Background is shut out, but interactive still has the rest of the budget.
    for (let i = 0; i < 12; i += 1) {
      await gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' });
    }
    await expect(
      gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' }),
    ).rejects.toBeInstanceOf(DeferredError);
  });

  it('refills per-minute limits gradually', async () => {
    const gateway = gatewayWith(
      configWith((config) => {
        for (const id of ['gemini_flash', 'groq_llm']) {
          const provider = config.providers[id];
          if (provider) provider.limits = { rpm: 5 };
        }
      }),
    );
    const { ctx } = await userWith();
    // 5 rpm × 0.8 = 4 per provider.
    for (let i = 0; i < 8; i += 1) {
      await gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' });
    }
    const error = await gateway
      .generate(ask, { ...ctx('interactive'), purpose: 'ask' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeferredError);
    const wait = (error as DeferredError).retryAt.getTime() - clock.now();
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(15_000);

    clock.advance(wait);
    await expect(
      gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' }),
    ).resolves.toBeDefined();
  });

  it('does not charge a provider that was refused for another dimension', async () => {
    const gateway = gatewayWith(
      configWith((config) => {
        const provider = config.providers.groq_stt;
        if (provider) provider.limits = { rpm: 100, audioSecondsPerDay: 100 };
      }),
    );
    const { ctx } = await userWith();
    // 100 s/day × 0.8 = 80 s: a 90 s clip can never fit, so the local provider takes it...
    await gateway.transcribe(audio(90), ctx('interactive'));
    expect(gateway.control('groq_stt').calls).toBe(0);
    // ...and the refusal consumed nothing: 80 s still fit.
    await gateway.transcribe(audio(80), ctx('interactive'));
    expect(gateway.control('groq_stt').calls).toBe(1);
  });
});

describe('per-user quotas', () => {
  it('returns AI_QUOTA_EXCEEDED (429) when the daily allowance is spent', async () => {
    const gateway = gatewayWith(configWith((config) => (config.userQuotas.ask = 2)));
    const { userId, ctx } = await userWith();
    const charge = { action: 'ask' as const };
    for (let i = 0; i < 2; i += 1) {
      await gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask', quota: charge });
    }
    const error = await gateway
      .generate(ask, { ...ctx('interactive'), purpose: 'ask', quota: charge })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiQuotaExceededError);
    expect(error).toMatchObject({ code: 'AI_QUOTA_EXCEEDED', status: 429 });

    const snapshot = await gateway.quotas.snapshot(userId);
    expect(snapshot.quotas.find((q) => q.action === 'ask')).toEqual({
      action: 'ask',
      limit: 2,
      used: 2,
      remaining: 0,
    });
  });

  it('gives the allowance back when the call then fails', async () => {
    const gateway = gatewayWith();
    const { userId, ctx } = await userWith();
    for (const id of ['gemini_flash', 'groq_llm']) gateway.control(id).failAlways('unavailable');
    await expect(
      gateway.generate(ask, {
        ...ctx('interactive'),
        purpose: 'ask',
        quota: { action: 'ask' },
      }),
    ).rejects.toBeInstanceOf(DeferredError);
    const snapshot = await gateway.quotas.snapshot(userId);
    expect(snapshot.quotas.find((q) => q.action === 'ask')?.used).toBe(0);
  });

  it('counts down media minutes by the amount charged', async () => {
    const gateway = gatewayWith(configWith((config) => (config.userQuotas.audio_minutes = 10)));
    const { ctx } = await userWith();
    const call = (minutes: number) =>
      gateway.transcribe(audio(minutes * 60), {
        ...ctx(),
        quota: { action: 'audio_minutes', amount: minutes },
      });
    await call(6);
    await expect(call(5)).rejects.toBeInstanceOf(AiQuotaExceededError);
    await call(4);
  });
});

describe('structured output', () => {
  const summary = definePrompt({
    id: 'test_summary',
    version: '1',
    purpose: 'analyze',
    system: 'Summarise.',
    render: (input: { text: string }) => `Entry: ${input.text}`,
    output: z.object({ title: z.string() }),
    maxOutputTokens: 100,
    fixture: () => ({ title: 'Fixture title' }),
  });

  it('returns the fixture-shaped answer from fake providers', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    await expect(gateway.run(summary, { text: 'a' }, ctx())).resolves.toEqual({
      title: 'Fixture title',
    });
  });

  it('repairs invalid JSON once', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    const replies = ['sorry, here is some prose', '{"title":"Repaired"}'];
    gateway.control('gemini_lite').answer = () => replies.shift() ?? '';
    await expect(gateway.run(summary, { text: 'a' }, ctx())).resolves.toEqual({
      title: 'Repaired',
    });
    expect(gateway.control('gemini_lite').calls).toBe(2);
  });

  it('throws a typed error when the repair is invalid too', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    gateway.control('gemini_lite').answer = () => '{"wrong":1}';
    const error = await gateway.run(summary, { text: 'a' }, ctx()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiOutputInvalidError);
    expect(error).toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    expect(gateway.control('gemini_lite').calls).toBe(2);
  });

  it('answers an identical call from the cache', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith();
    const call = () => gateway.run(summary, { text: 'same' }, { ...ctx(), cache: true });
    await call();
    await call();
    expect(gateway.control('gemini_lite').calls).toBe(1);
    await gateway.run(summary, { text: 'different' }, { ...ctx(), cache: true });
    expect(gateway.control('gemini_lite').calls).toBe(2);
  });
});

describe('consent', () => {
  it('uses only local providers when the user has not consented', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith({ consent: false });
    await gateway.run(
      definePrompt({
        id: 'p',
        version: '1',
        purpose: 'analyze',
        system: 's',
        render: () => 'x',
        output: z.object({}),
        maxOutputTokens: 10,
        fixture: () => ({}),
      }),
      {},
      ctx(),
    );
    await gateway.transcribe(audio(3), ctx());
    expect(gateway.control('local_llm').calls).toBe(1);
    expect(gateway.control('local_stt').calls).toBe(1);
    for (const id of ['gemini_lite', 'groq_llm', 'groq_stt']) {
      expect(gateway.control(id).calls).toBe(0);
    }
  });

  it('does the same when only the diary has AI switched off', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith({ consent: true, diaryAi: false });
    await gateway.transcribe(audio(3), ctx());
    expect(gateway.control('groq_stt').calls).toBe(0);
    expect(gateway.control('local_stt').calls).toBe(1);
  });

  it('refuses when no local provider can serve the purpose', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith({ consent: false });
    await expect(
      gateway.generate(ask, { ...ctx('interactive'), purpose: 'ask' }),
    ).rejects.toBeInstanceOf(AiConsentRequiredError);
    expect(gateway.control('gemini_flash').calls).toBe(0);
  });

  it('embeds locally even without consent', async () => {
    const gateway = gatewayWith();
    const { ctx } = await userWith({ consent: false });
    const { vectors } = await gateway.embed(['hello'], ctx('background'));
    expect(vectors[0]).toHaveLength(schema.EMBEDDING_DIMENSIONS);
  });
});

describe('usage accounting', () => {
  it("adds each call to the day's ai_usage row", async () => {
    const gateway = gatewayWith();
    const { userId, ctx } = await userWith();
    await gateway.generate(ask, { ...ctx(), purpose: 'ask' });
    await gateway.generate(ask, { ...ctx(), purpose: 'ask' });
    await gateway.transcribe(audio(12), ctx());

    const rows = await owner.db
      .select()
      .from(schema.aiUsage)
      .where(eq(schema.aiUsage.userId, userId));
    const generated = rows.find((r) => r.purpose === 'ask');
    expect(generated).toMatchObject({ provider: 'gemini_flash', requests: 2 });
    expect(generated?.tokensIn).toBeGreaterThan(0);
    expect(rows.find((r) => r.purpose === 'transcribe')).toMatchObject({
      provider: 'groq_stt',
      requests: 1,
      audioSeconds: 12,
    });
  });
});

describe('fake mode makes no real API calls', () => {
  it('never touches the network, even when API keys are present', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('real network call attempted')));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const gateway = createGateway({
        redis,
        db: app.db,
        clock,
        // Keys and URLs set, AI_MODE left at its default.
        env: {
          GROQ_API_KEY: 'k',
          GEMINI_API_KEY: 'k',
          LOCAL_WHISPER_URL: 'http://localhost:9',
          OLLAMA_URL: 'http://localhost:9',
        },
      });
      expect(gateway.mode).toBe('fake');
      const { ctx } = await userWith();
      await gateway.transcribe(audio(2), ctx());
      await gateway.generate(ask, { ...ctx(), purpose: 'analyze' });
      await gateway.embed(['x'], ctx());
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('real mode without keys builds no cloud providers, only the in-process embedder', () => {
    const { providers } = buildProviders(DEFAULT_GATEWAY_CONFIG, { AI_MODE: 'real' });
    expect([...providers.keys()]).toEqual(['local_embed']);
    expect(providers.get('local_embed')).toBeInstanceOf(OnnxEmbedder);
  });

  it('runs the real embedding model in fake mode only when asked', () => {
    const fake = buildProviders(DEFAULT_GATEWAY_CONFIG, { AI_MODE: 'fake' });
    expect(fake.providers.get('local_embed')).toBeInstanceOf(FakeEmbedder);
    const local = buildProviders(DEFAULT_GATEWAY_CONFIG, {
      AI_MODE: 'fake',
      EMBEDDING_MODE: 'local',
    });
    expect(local.providers.get('local_embed')).toBeInstanceOf(OnnxEmbedder);
    // Building it loads nothing: the model is fetched on first use.
    expect(local.providers.get('gemini_lite')).toBeDefined();
  });
});
