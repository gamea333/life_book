import type { Redis } from 'ioredis';
import { nextUtcMidnight, utcDay, type Clock } from './clock';
import { USER_QUOTA_ACTIONS, type GatewayConfig, type UserQuotaAction } from './config';
import { AiQuotaExceededError } from './errors';

const CONSUME_SCRIPT = `
local used = tonumber(redis.call('GET', KEYS[1])) or 0
local amount, limit = tonumber(ARGV[1]), tonumber(ARGV[2])
if used + amount > limit then return {0, used} end
redis.call('SET', KEYS[1], used + amount)
redis.call('PEXPIREAT', KEYS[1], tonumber(ARGV[3]))
return {1, used + amount}
`;

export interface QuotaLine {
  action: UserQuotaAction;
  limit: number;
  used: number;
  remaining: number;
}

export interface QuotaSnapshot {
  day: string;
  resetsAt: string;
  quotas: QuotaLine[];
}

/** Per-user daily allowances for user-triggered AI actions (Ask, re-analyze, media minutes). */
export class UserQuotas {
  constructor(
    private readonly redis: Redis,
    private readonly limits: GatewayConfig['userQuotas'],
    private readonly clock: Clock,
  ) {
    redis.defineCommand('lbQuotaConsume', { lua: CONSUME_SCRIPT, numberOfKeys: 1 });
  }

  /** Spends `amount` of the day's allowance or throws AiQuotaExceededError. */
  async consume(userId: string, action: UserQuotaAction, amount = 1): Promise<void> {
    const now = this.clock.now();
    const resetsAt = nextUtcMidnight(now);
    const run = (
      this.redis as unknown as Record<string, (...a: (string | number)[]) => Promise<unknown>>
    ).lbQuotaConsume;
    if (!run) throw new Error('quota script is not defined');
    const [ok] = (await run.call(
      this.redis,
      this.key(userId, action, now),
      amount,
      this.limits[action],
      resetsAt + 3_600_000,
    )) as [number, number];
    if (ok !== 1) throw new AiQuotaExceededError(action, new Date(resetsAt));
  }

  /** Returns allowance for a call that did not happen (e.g. the job failed before using AI). */
  async refund(userId: string, action: UserQuotaAction, amount = 1): Promise<void> {
    const key = this.key(userId, action, this.clock.now());
    const used = Number(await this.redis.get(key));
    if (used > 0) await this.redis.set(key, Math.max(0, used - amount), 'KEEPTTL');
  }

  async snapshot(userId: string): Promise<QuotaSnapshot> {
    const now = this.clock.now();
    const values = await this.redis.mget(USER_QUOTA_ACTIONS.map((a) => this.key(userId, a, now)));
    return {
      day: utcDay(now),
      resetsAt: new Date(nextUtcMidnight(now)).toISOString(),
      quotas: USER_QUOTA_ACTIONS.map((action, i) => {
        const used = Number(values[i] ?? 0);
        const limit = this.limits[action];
        return { action, limit, used, remaining: Math.max(0, limit - used) };
      }),
    };
  }

  private key(userId: string, action: UserQuotaAction, now: number): string {
    return `ai:quota:${userId}:${utcDay(now)}:${action}`;
  }
}
