import { createHash } from 'node:crypto';
import type { UserCipher } from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import type { AskResponse } from '@lifebook/shared';
import { sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { ASK_CACHE_FIELD } from './ask-fields';

const { chunks, diaries, entries, entryInsights } = schema;

/** What is cached of an answer: everything except where it is stored. */
export type CachedAnswer = Omit<
  AskResponse,
  'conversationId' | 'messageId' | 'cached' | 'interpretedAs'
>;

export const ASK_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Fingerprint of everything an answer can depend on in one user's data: indexed chunks, entries,
 * insights (mood) and diaries (AI on/off, lock). Any write changes it, so a cached answer is
 * never served after the diaries change (Section 15.3, "cache Ask answers until data changes").
 * Runs under RLS, so it sees only this user's rows.
 */
export async function dataVersion(tx: Transaction): Promise<string> {
  const result = await tx.execute<{ version: string }>(sql`
    SELECT concat_ws('|',
      (SELECT count(*) FROM ${chunks}), (SELECT max(${chunks.createdAt}) FROM ${chunks}),
      (SELECT count(*) FROM ${entries}), (SELECT max(${entries.updatedAt}) FROM ${entries}),
      (SELECT max(${entryInsights.updatedAt}) FROM ${entryInsights}),
      (SELECT max(${diaries.updatedAt}) FROM ${diaries})
    ) AS version`);
  return result.rows[0]?.version ?? '';
}

/**
 * Answers to repeated questions, kept in Redis encrypted with the user's key (the plain answer
 * never sits in the cache). The key covers the question, scope, today's date and the data version.
 */
export class AskCache {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds = ASK_CACHE_TTL_SECONDS,
  ) {}

  static key(userId: string, parts: unknown): string {
    const digest = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
    return `ask:${userId}:${digest}`;
  }

  async get(cipher: UserCipher, key: string): Promise<CachedAnswer | null> {
    const stored = await this.redis.getBuffer(key);
    if (!stored) return null;
    try {
      const plain = cipher.decrypt(ASK_CACHE_FIELD, key, stored, cipher.keyVersion);
      return JSON.parse(plain) as CachedAnswer;
    } catch {
      // A rotated key or a damaged entry: treat as a miss.
      return null;
    }
  }

  async set(cipher: UserCipher, key: string, answer: CachedAnswer): Promise<void> {
    const sealed = cipher.encrypt(ASK_CACHE_FIELD, key, JSON.stringify(answer));
    await this.redis.set(key, sealed, 'EX', this.ttlSeconds);
  }
}
