import type { Redis } from 'ioredis';
import { nextUtcMidnight, utcDay, type Clock } from './clock';
import type { GatewayConfig } from './config';
import type { Lane, ProviderLimits } from './types';

export interface LimitCost {
  requests: number;
  tokens: number;
  audioSeconds: number;
}

export type LimitDecision =
  | { allowed: true }
  /** Wait until `retryAt` (epoch ms). */
  | { allowed: false; retryAt: number }
  /** The call alone exceeds this provider's ceiling; waiting will not help. */
  | { allowed: false; impossible: true };

/**
 * One atomic step over every dimension. Per dimension: KEYS[i], and ARGV triples of
 * (mode, cap, cost, rate-or-reset). `leaky` drains at `rate` units per ms (rpm, tpm); `fixed`
 * counts until `reset` (daily). All dimensions are checked before any is charged, so a refusal
 * never consumes budget.
 * ARGV[1] = now (ms), then 4 values per dimension.
 */
const CHARGE_SCRIPT = `
local now = tonumber(ARGV[1])
local n = #KEYS
local levels = {}
local retry = 0
for i = 1, n do
  local base = 1 + (i - 1) * 4
  local mode, cap, cost, param = ARGV[base + 1], tonumber(ARGV[base + 2]), tonumber(ARGV[base + 3]), tonumber(ARGV[base + 4])
  if cost > cap then return {2, 0} end
  local level
  if mode == 'leaky' then
    local h = redis.call('HMGET', KEYS[i], 'level', 'ts')
    level = tonumber(h[1]) or 0
    local ts = tonumber(h[2]) or now
    level = math.max(0, level - (now - ts) * param)
    if level + cost > cap then
      retry = math.max(retry, now + math.ceil((level + cost - cap) / param))
    end
  else
    level = tonumber(redis.call('GET', KEYS[i])) or 0
    if level + cost > cap then retry = math.max(retry, param) end
  end
  levels[i] = level
end
if retry > 0 then return {0, retry} end
for i = 1, n do
  local base = 1 + (i - 1) * 4
  local mode, cost, param = ARGV[base + 1], tonumber(ARGV[base + 3]), tonumber(ARGV[base + 4])
  if mode == 'leaky' then
    redis.call('HSET', KEYS[i], 'level', levels[i] + cost, 'ts', now)
    redis.call('PEXPIRE', KEYS[i], 120000)
  else
    redis.call('SET', KEYS[i], levels[i] + cost)
    redis.call('PEXPIREAT', KEYS[i], param + 3600000)
  end
end
return {1, 0}
`;

const REFUND_SCRIPT = `
for i = 1, #KEYS do
  local mode, amount = ARGV[(i - 1) * 2 + 1], tonumber(ARGV[(i - 1) * 2 + 2])
  if mode == 'leaky' then
    local level = tonumber(redis.call('HGET', KEYS[i], 'level'))
    if level then redis.call('HSET', KEYS[i], 'level', math.max(0, level - amount)) end
  else
    local v = tonumber(redis.call('GET', KEYS[i]))
    if v then redis.call('SET', KEYS[i], math.max(0, v - amount), 'KEEPTTL') end
  end
end
return 1
`;

interface Dimension {
  key: string;
  mode: 'leaky' | 'fixed';
  /** Full effective ceiling (limit × safety margin), before the lane share. */
  ceiling: number;
  cost: number;
  windowMs: number;
}

/**
 * Redis token buckets per provider. A lane may only fill a bucket to its share of the ceiling,
 * so background work stops early and the rest stays free for interactive calls. Limits are
 * reduced by the safety margin because providers meter slightly differently than we do.
 */
export class RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly config: Pick<GatewayConfig, 'lanes' | 'safetyMargin'>,
    private readonly clock: Clock,
  ) {
    redis.defineCommand('lbCharge', { lua: CHARGE_SCRIPT });
    redis.defineCommand('lbRefund', { lua: REFUND_SCRIPT });
  }

  /** Charges `cost` against every limit of `providerId`, or says when to come back. */
  async charge(
    providerId: string,
    limits: ProviderLimits,
    lane: Lane,
    cost: LimitCost,
  ): Promise<LimitDecision> {
    const dims = this.dimensions(providerId, limits, cost);
    if (dims.length === 0) return { allowed: true };
    const now = this.clock.now();
    const share = this.config.lanes[lane];
    const resetAt = nextUtcMidnight(now);
    const args: (string | number)[] = [now];
    for (const d of dims) {
      const cap = Math.floor(d.ceiling * share);
      const param = d.mode === 'leaky' ? cap / d.windowMs : resetAt;
      args.push(d.mode, cap, d.cost, param);
    }
    const [code, retryAt] = (await this.command('lbCharge', dims, args)) as [number, number];
    if (code === 1) return { allowed: true };
    if (code === 2) return { allowed: false, impossible: true };
    return { allowed: false, retryAt };
  }

  /** Gives back budget charged for a call that never reached the provider. */
  async refund(providerId: string, limits: ProviderLimits, cost: LimitCost): Promise<void> {
    const dims = this.dimensions(providerId, limits, cost);
    if (dims.length === 0) return;
    const args: (string | number)[] = [];
    for (const d of dims) args.push(d.mode, d.cost);
    await this.command('lbRefund', dims, args);
  }

  /** Corrects a token estimate once the real count is known (can be negative). */
  async adjustTokens(
    providerId: string,
    limits: ProviderLimits,
    estimated: number,
    actual: number,
  ): Promise<void> {
    if (estimated === actual) return;
    const delta = actual - estimated;
    const dims = this.dimensions(providerId, limits, { requests: 0, tokens: 1, audioSeconds: 0 })
      .filter((d) => d.key.endsWith(':tpm') || d.key.includes(':tpd:'))
      .map((d) => ({ ...d, cost: Math.abs(delta) }));
    if (dims.length === 0) return;
    if (delta < 0) {
      await this.refund(providerId, limits, { requests: 0, tokens: -delta, audioSeconds: 0 });
      return;
    }
    for (const d of dims) {
      if (d.mode === 'fixed') await this.redis.incrby(d.key, d.cost);
      else await this.redis.hincrbyfloat(d.key, 'level', d.cost);
    }
  }

  private dimensions(providerId: string, limits: ProviderLimits, cost: LimitCost): Dimension[] {
    const margin = this.config.safetyMargin;
    const day = utcDay(this.clock.now());
    const base = `ai:limit:${providerId}`;
    const dims: Dimension[] = [];
    const add = (
      limit: number | undefined,
      key: string,
      mode: Dimension['mode'],
      amount: number,
      windowMs: number,
    ) => {
      if (limit === undefined || amount === 0) return;
      dims.push({ key, mode, ceiling: limit * margin, cost: amount, windowMs });
    };
    add(limits.rpm, `${base}:rpm`, 'leaky', cost.requests, 60_000);
    add(limits.tpm, `${base}:tpm`, 'leaky', cost.tokens, 60_000);
    add(limits.rpd, `${base}:rpd:${day}`, 'fixed', cost.requests, 0);
    add(limits.tpd, `${base}:tpd:${day}`, 'fixed', cost.tokens, 0);
    add(limits.audioSecondsPerDay, `${base}:audio:${day}`, 'fixed', cost.audioSeconds, 0);
    return dims;
  }

  private command(name: 'lbCharge' | 'lbRefund', dims: Dimension[], args: (string | number)[]) {
    const redis = this.redis as unknown as Record<
      string,
      (n: number, ...a: (string | number)[]) => Promise<unknown>
    >;
    const fn = redis[name];
    if (!fn) throw new Error(`redis command ${name} is not defined`);
    return fn.call(this.redis, dims.length, ...dims.map((d) => d.key), ...args);
  }
}
