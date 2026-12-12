import type { ServerEvent } from '@lifebook/shared';
import type { Redis } from 'ioredis';

/** A live event as published on Redis: the outbox row id orders events and becomes the SSE id. */
export type LiveEventMessage = ServerEvent & { id: number };

/** Per-user Redis pub/sub channel for live events (docs/SPEC.md Section 12.6). */
export function userEventChannel(userId: string): string {
  return `lifebook:events:user:${userId}`;
}

export interface LiveEventPublisher {
  publish(userId: string, message: LiveEventMessage): Promise<void>;
}

export class RedisLiveEventPublisher implements LiveEventPublisher {
  constructor(private readonly redis: Redis) {}

  async publish(userId: string, message: LiveEventMessage): Promise<void> {
    await this.redis.publish(userEventChannel(userId), JSON.stringify(message));
  }
}
