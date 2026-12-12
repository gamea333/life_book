import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';

/**
 * Remembers model answers so an identical call (same prompt version, model and input) does not
 * spend budget twice. Keys are hashes; values are the model's raw text and expire after the TTL.
 * Redis is internal infrastructure, but the values derive from diary content, so keep the TTL short.
 */
export class ResponseCache {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
  ) {}

  static key(userId: string | undefined, promptVersion: string, model: string, input: string) {
    const digest = createHash('sha256')
      .update(JSON.stringify([userId ?? '', promptVersion, model, input]))
      .digest('hex');
    return `ai:cache:${digest}`;
  }

  get(key: string): Promise<string | null> {
    return this.redis.get(key);
  }

  async set(key: string, value: string): Promise<void> {
    await this.redis.set(key, value, 'EX', this.ttlSeconds);
  }
}
