import type { Logger } from '@lifebook/observability';
import { metrics } from '@opentelemetry/api';
import type { Redis } from 'ioredis';
import { CircuitBreakers } from './circuit-breaker';
import { systemClock, type Clock } from './clock';
import type { AiEnv, GatewayConfig, UserQuotaAction } from './config';
import type { ConsentResolver } from './consent';
import {
  AiConsentRequiredError,
  AiOutputInvalidError,
  AiUnavailableError,
  DeferredError,
  ProviderError,
} from './errors';
import { extractJson, REPAIR_PROMPT, type PromptDefinition } from './prompts';
import type { FakeControl } from './providers/fake';
import { RateLimiter, type LimitCost } from './rate-limiter';
import { ResponseCache } from './response-cache';
import {
  isEmbedder,
  isSpeechToText,
  isTextGenerator,
  type AudioInput,
  type EmbedKind,
  type EmbedResult,
  type Embedder,
  type GenerateRequest,
  type GenerateResult,
  type Lane,
  type Provider,
  type Purpose,
  type ServedBy,
  type SpeechToText,
  type TextGenerator,
  type TranscribeResult,
  type Usage,
} from './types';
import { UserQuotas } from './user-quota';
import type { UsageSink } from './usage';

const meter = metrics.getMeter('lifebook-ai-gateway');
const requestsCounter = meter.createCounter('ai_requests_total');
const fallbacksCounter = meter.createCounter('ai_fallbacks_total');
const deferralsCounter = meter.createCounter('ai_deferrals_total');
const tokensCounter = meter.createCounter('ai_tokens_total');

/** How long to wait before retrying after a plain provider outage (no Retry-After given). */
const OUTAGE_RETRY_MS = 30_000;

export interface CallContext {
  /** Whose data this is; omitted for system calls (no consent check, usage recorded without user). */
  userId?: string;
  diaryId?: string;
  lane: Lane;
}

export interface QuotaCharge {
  action: UserQuotaAction;
  amount?: number;
}

export interface GatewayDeps {
  config: GatewayConfig;
  env: Pick<AiEnv, 'AI_MODE'>;
  providers: Map<string, Provider>;
  /** Fake mode only; exposed for tests and the dev UI. */
  controls?: Map<string, FakeControl>;
  redis: Redis;
  usage?: UsageSink;
  consent?: ConsentResolver;
  logger?: Pick<Logger, 'warn' | 'info'>;
  clock?: Clock;
}

interface Attempt<R> {
  result: R;
  usage: Usage;
}

interface Plan<P extends Provider> {
  purpose: Purpose;
  candidates: P[];
}

/**
 * The only door to AI providers (SPEC section 15). A call names a purpose; the gateway picks the
 * route's providers in order, skipping any that are blocked by consent, an open circuit breaker or
 * an exhausted budget, and throws DeferredError when all of them are out for now.
 */
export class AiGateway {
  readonly quotas: UserQuotas;
  private readonly clock: Clock;
  private readonly limiter: RateLimiter;
  private readonly breakers: CircuitBreakers;
  private readonly cache: ResponseCache;

  constructor(private readonly deps: GatewayDeps) {
    this.clock = deps.clock ?? systemClock;
    const { config } = deps;
    this.limiter = new RateLimiter(deps.redis, config, this.clock);
    this.breakers = new CircuitBreakers(
      {
        failureThreshold: config.breaker.failureThreshold,
        cooldownMs: config.breaker.cooldownSeconds * 1000,
      },
      this.clock,
    );
    this.cache = new ResponseCache(deps.redis, config.cacheTtlSeconds);
    this.quotas = new UserQuotas(deps.redis, config.userQuotas, this.clock);
  }

  get mode(): AiEnv['AI_MODE'] {
    return this.deps.env.AI_MODE;
  }

  /** Fake mode only: scripting handle for a provider (call counts, simulated failures). */
  control(providerId: string): FakeControl {
    const control = this.deps.controls?.get(providerId);
    if (!control) throw new Error(`No fake control for ${providerId} (is AI_MODE=fake?)`);
    return control;
  }

  /** Whether the breaker currently refuses `providerId`. */
  isBreakerOpen(providerId: string): boolean {
    return this.breakers.isOpen(providerId);
  }

  async transcribe(
    audio: AudioInput,
    ctx: CallContext & { language?: string; quota?: QuotaCharge },
  ): Promise<TranscribeResult & ServedBy> {
    return this.withQuota(ctx, async () => {
      const plan = await this.plan('transcribe', isSpeechToText, ctx);
      const cost: LimitCost = {
        requests: 1,
        tokens: 0,
        audioSeconds: Math.ceil(audio.durationSeconds),
      };
      return this.execute(plan, ctx, cost, async (p: SpeechToText) => ({
        result: {
          ...(await p.transcribe(audio, ctx.language ? { language: ctx.language } : {})),
          provider: p.id,
          model: p.model,
        },
        usage: { tokensIn: 0, tokensOut: 0, audioSeconds: cost.audioSeconds },
      }));
    });
  }

  async generate(
    request: GenerateRequest,
    ctx: CallContext & { purpose: Exclude<Purpose, 'transcribe' | 'embed'>; quota?: QuotaCharge },
  ): Promise<GenerateResult> {
    return this.withQuota(ctx, async () => {
      const plan = await this.plan(ctx.purpose, isTextGenerator, ctx);
      return this.generateWith(plan, request, ctx);
    });
  }

  /**
   * Runs a registered prompt and returns its validated output. A reply that is not valid JSON for
   * the schema is repaired with one follow-up call; after that AiOutputInvalidError is thrown.
   * With `cache`, an identical call (prompt version, route models, input) is answered from Redis.
   */
  async run<I, O>(
    prompt: PromptDefinition<I, O>,
    input: I,
    ctx: CallContext & { cache?: boolean; quota?: QuotaCharge },
  ): Promise<O> {
    return (await this.runDetailed(prompt, input, ctx)).output;
  }

  /** As `run`, also naming the provider that answered (`cache` for a cached answer). */
  async runDetailed<I, O>(
    prompt: PromptDefinition<I, O>,
    input: I,
    ctx: CallContext & { cache?: boolean; quota?: QuotaCharge },
  ): Promise<{ output: O } & ServedBy> {
    return this.withQuota(ctx, async () => {
      const plan = await this.plan(prompt.purpose, isTextGenerator, ctx);
      const rendered = prompt.render(input);
      const cacheKey = ctx.cache
        ? ResponseCache.key(
            ctx.userId,
            `${prompt.id}@${prompt.version}`,
            plan.candidates.map((p) => p.model).join(','),
            rendered,
          )
        : undefined;

      if (cacheKey) {
        const hit = await this.cache.get(cacheKey);
        if (hit !== null) {
          const parsed = prompt.output.safeParse(extractJson(hit));
          if (parsed.success) return { output: parsed.data, provider: 'cache', model: 'cache' };
        }
      }

      const fixture = JSON.stringify(prompt.fixture(input));
      const request: GenerateRequest = {
        system: prompt.system,
        prompt: rendered,
        json: true,
        maxOutputTokens:
          typeof prompt.maxOutputTokens === 'function'
            ? prompt.maxOutputTokens(input)
            : prompt.maxOutputTokens,
        fixture,
      };
      const first = await this.generateWith(plan, request, ctx);
      let output = parseOutput(prompt, first.text);
      let served: ServedBy = { provider: first.provider, model: first.model };
      if (!output.ok) {
        const repair = await this.generateWith(
          plan,
          {
            ...request,
            prompt: `${rendered}\n\nYour previous reply:\n${first.text}\n\n${REPAIR_PROMPT}`,
          },
          ctx,
        );
        output = parseOutput(prompt, repair.text);
        served = { provider: repair.provider, model: repair.model };
      }
      if (!output.ok) throw new AiOutputInvalidError(prompt.id);
      if (cacheKey) await this.cache.set(cacheKey, JSON.stringify(output.value));
      return { output: output.value, ...served };
    });
  }

  /**
   * Loads the embedding model before the first index or search needs it (Section 16.1). The
   * first run downloads the weights, so callers start this without waiting for it.
   */
  async warmEmbedder(): Promise<void> {
    for (const id of this.deps.config.routes.embed) {
      const provider = this.deps.providers.get(id);
      if (provider && isEmbedder(provider)) await provider.warm?.();
    }
  }

  /** Embeds stored text (`passage`) or a search (`query`); a cloud embedder needs consent. */
  async embed(
    texts: string[],
    ctx: CallContext,
    kind: EmbedKind = 'passage',
  ): Promise<EmbedResult> {
    const plan = await this.plan('embed', isEmbedder, ctx);
    const tokens = Math.ceil(texts.reduce((sum, t) => sum + t.length, 0) / 4);
    return this.execute(
      plan,
      ctx,
      { requests: 1, tokens, audioSeconds: 0 },
      async (p: Embedder) => {
        const result = await p.embed(texts, kind);
        return {
          result,
          usage: { tokensIn: result.tokensIn, tokensOut: 0, audioSeconds: 0 },
        };
      },
    );
  }

  private generateWith(
    plan: Plan<TextGenerator>,
    request: GenerateRequest,
    ctx: CallContext,
  ): Promise<GenerateResult & ServedBy> {
    const estimate = Math.ceil((request.system.length + request.prompt.length) / 3.5);
    const cost: LimitCost = {
      requests: 1,
      tokens: estimate + request.maxOutputTokens,
      audioSeconds: 0,
    };
    return this.execute(plan, ctx, cost, async (p: TextGenerator) => {
      const result = await p.generate(request);
      return {
        result: { ...result, provider: p.id, model: p.model },
        usage: { tokensIn: result.tokensIn, tokensOut: result.tokensOut, audioSeconds: 0 },
      };
    });
  }

  /** Charges the user's daily allowance for the action; gives it back if the call then fails. */
  private async withQuota<T>(
    ctx: CallContext & { quota?: QuotaCharge },
    fn: () => Promise<T>,
  ): Promise<T> {
    const { quota, userId } = ctx;
    if (!quota) return fn();
    if (!userId) throw new TypeError('A quota charge needs a userId');
    const amount = quota.amount ?? 1;
    await this.quotas.consume(userId, quota.action, amount);
    try {
      return await fn();
    } catch (error) {
      await this.quotas.refund(userId, quota.action, amount).catch(() => undefined);
      throw error;
    }
  }

  /** The route's usable providers for this call, after the consent filter. */
  private async plan<P extends Provider>(
    purpose: Purpose,
    isKind: (p: Provider) => p is P,
    ctx: CallContext,
  ): Promise<Plan<P>> {
    const routed = this.deps.config.routes[purpose]
      .map((id) => this.deps.providers.get(id))
      .filter((p): p is P => p !== undefined && isKind(p));

    let cloudAllowed = true;
    if (ctx.userId && this.deps.consent) {
      const permission = await this.deps.consent(ctx.userId, ctx.diaryId);
      cloudAllowed = permission.userConsent && permission.diaryEnabled;
    }
    const candidates = cloudAllowed ? routed : routed.filter((p) => p.local);
    if (candidates.length === 0) {
      if (routed.length > 0) throw new AiConsentRequiredError();
      throw new AiUnavailableError(`No provider is configured for ${purpose}`);
    }
    return { purpose, candidates };
  }

  private async execute<P extends Provider, R>(
    plan: Plan<P>,
    ctx: CallContext,
    cost: LimitCost,
    call: (provider: P) => Promise<Attempt<R>>,
  ): Promise<R> {
    const now = () => this.clock.now();
    let retryAt = Number.POSITIVE_INFINITY;
    let reason = 'all providers are busy';
    let tried = 0;

    for (const provider of plan.candidates) {
      const limits = this.deps.config.providers[provider.id]?.limits ?? {};
      const blocked = this.breakers.blockedUntil(provider.id);
      if (blocked !== null) {
        retryAt = Math.min(retryAt, blocked);
        reason = `${provider.id} circuit breaker is open`;
        continue;
      }
      const decision = await this.limiter.charge(provider.id, limits, ctx.lane, cost);
      if (!decision.allowed) {
        this.breakers.release(provider.id);
        if ('retryAt' in decision) {
          retryAt = Math.min(retryAt, decision.retryAt);
          reason = `${provider.id} budget is used up`;
        }
        continue;
      }

      if (tried > 0) fallbacksCounter.add(1, { provider: provider.id, purpose: plan.purpose });
      tried += 1;
      try {
        const { result, usage } = await (ctx.lane === 'interactive'
          ? this.withinPatience(provider, call(provider))
          : call(provider));
        this.breakers.success(provider.id);
        await this.finish(provider, plan.purpose, ctx, limits, cost, usage);
        return result;
      } catch (error) {
        const failure =
          error instanceof ProviderError
            ? error
            : new ProviderError('unavailable', 'provider call failed', undefined, { cause: error });
        this.deps.logger?.warn(
          { provider: provider.id, purpose: plan.purpose, kind: failure.kind },
          'AI provider call failed; trying next provider',
        );
        requestsCounter.add(1, {
          provider: provider.id,
          purpose: plan.purpose,
          outcome: failure.kind,
        });
        if (failure.kind === 'rate_limited') {
          this.breakers.failure(provider.id, {
            immediate: true,
            ...(failure.retryAfterMs !== undefined && { retryAfterMs: failure.retryAfterMs }),
          });
        } else if (failure.kind === 'unavailable') {
          this.breakers.failure(provider.id);
          await this.limiter.refund(provider.id, limits, cost);
        } else {
          this.breakers.release(provider.id);
          await this.limiter.refund(provider.id, limits, cost);
        }
        if (failure.kind !== 'rejected') {
          retryAt = Math.min(
            retryAt,
            this.breakers.blockedUntil(provider.id) ?? now() + OUTAGE_RETRY_MS,
          );
          reason = `${provider.id} is unavailable`;
        }
      }
    }

    if (Number.isFinite(retryAt)) {
      deferralsCounter.add(1, { purpose: plan.purpose, lane: ctx.lane });
      throw new DeferredError(new Date(retryAt), reason);
    }
    throw new AiUnavailableError();
  }

  /** Gives up on a call that keeps someone waiting too long, so the next provider can answer. */
  private async withinPatience<T>(provider: Provider, call: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const tooSlow = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new ProviderError('unavailable', `${provider.id} took too long`));
      }, this.deps.config.interactiveTimeoutSeconds * 1000);
    });
    try {
      return await Promise.race([call, tooSlow]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async finish(
    provider: Provider,
    purpose: Purpose,
    ctx: CallContext,
    limits: GatewayConfig['providers'][string]['limits'],
    cost: LimitCost,
    usage: Usage,
  ): Promise<void> {
    requestsCounter.add(1, { provider: provider.id, purpose, outcome: 'ok' });
    tokensCounter.add(usage.tokensIn + usage.tokensOut, { provider: provider.id, purpose });
    // Replace our token estimate with the provider's real count.
    const actual = usage.tokensIn + usage.tokensOut;
    if (actual > 0) {
      await this.limiter
        .adjustTokens(provider.id, limits, cost.tokens, actual)
        .catch(() => undefined);
    }
    try {
      await this.deps.usage?.record({
        userId: ctx.userId ?? null,
        provider: provider.id,
        model: provider.model,
        purpose,
        requests: 1,
        ...usage,
      });
    } catch (error) {
      this.deps.logger?.warn({ provider: provider.id, err: error }, 'could not record AI usage');
    }
  }
}

function parseOutput<I, O>(
  prompt: PromptDefinition<I, O>,
  text: string,
): { ok: true; value: O } | { ok: false } {
  try {
    const parsed = prompt.output.safeParse(extractJson(text));
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
  } catch {
    return { ok: false };
  }
}
