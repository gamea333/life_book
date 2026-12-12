import { schema, type Database } from '@lifebook/db';
import { sql } from 'drizzle-orm';
import { utcDay, type Clock } from './clock';
import type { Purpose, Usage } from './types';

export interface UsageRecord extends Usage {
  userId: string | null;
  provider: string;
  model: string;
  purpose: Purpose;
  requests: number;
}

/** Where completed calls are accounted. Failures to record must never fail the AI call. */
export interface UsageSink {
  record(record: UsageRecord): Promise<void>;
}

/** Adds to the day's `ai_usage` row for (user, provider, model, purpose). */
export class DatabaseUsageSink implements UsageSink {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
  ) {}

  async record(r: UsageRecord): Promise<void> {
    const { aiUsage } = schema;
    await this.db
      .insert(aiUsage)
      .values({
        userId: r.userId,
        provider: r.provider,
        model: r.model,
        purpose: r.purpose,
        requests: r.requests,
        tokensIn: r.tokensIn,
        tokensOut: r.tokensOut,
        audioSeconds: r.audioSeconds,
        day: utcDay(this.clock.now()),
      })
      .onConflictDoUpdate({
        target: [aiUsage.userId, aiUsage.provider, aiUsage.model, aiUsage.purpose, aiUsage.day],
        set: {
          requests: sql`${aiUsage.requests} + ${r.requests}`,
          tokensIn: sql`${aiUsage.tokensIn} + ${r.tokensIn}`,
          tokensOut: sql`${aiUsage.tokensOut} + ${r.tokensOut}`,
          audioSeconds: sql`${aiUsage.audioSeconds} + ${r.audioSeconds}`,
        },
      });
  }
}
