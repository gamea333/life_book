import { userEventChannel, type LiveEventMessage } from '@lifebook/jobs';
import type { Logger } from '@lifebook/observability';
import { serverEventSchema } from '@lifebook/shared';
import type { Redis } from 'ioredis';
import { z } from 'zod';

const messageSchema = z.intersection(serverEventSchema, z.object({ id: z.number().int() }));

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export type LiveEventListener = (message: LiveEventMessage) => void;

/**
 * Fans live events out from Redis pub/sub to the SSE connections of this API process: one
 * subscriber connection, one channel per user with at least one open stream.
 */
export class EventHub {
  private subscriber: Redis | undefined;
  private readonly listeners = new Map<string, Set<LiveEventListener>>();

  constructor(
    private readonly redis: Redis,
    private readonly logger?: Logger,
  ) {}

  /** Listens for a user's events; resolves once subscribed. Returns the unsubscribe function. */
  async subscribe(userId: string, listener: LiveEventListener): Promise<() => Promise<void>> {
    const channel = userEventChannel(userId);
    let set = this.listeners.get(channel);
    if (!set) {
      set = new Set();
      this.listeners.set(channel, set);
    }
    set.add(listener);
    // Every caller awaits the subscription: SUBSCRIBE is idempotent in Redis.
    await this.connection().subscribe(channel);

    return async () => {
      const current = this.listeners.get(channel);
      if (!current?.delete(listener) || current.size > 0) return;
      this.listeners.delete(channel);
      await this.subscriber?.unsubscribe(channel);
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
    this.subscriber?.disconnect();
    this.subscriber = undefined;
    await Promise.resolve();
  }

  private connection(): Redis {
    if (!this.subscriber) {
      // Subscriber mode needs its own connection; it retries quietly until Redis is back.
      const subscriber = this.redis.duplicate({ maxRetriesPerRequest: null });
      subscriber.on('error', (err) => this.logger?.warn({ err }, 'event hub redis error'));
      subscriber.on('message', (channel: string, raw: string) => {
        const set = this.listeners.get(channel);
        if (!set) return;
        const parsed = messageSchema.safeParse(parseJson(raw));
        if (!parsed.success) {
          this.logger?.warn({ channel }, 'dropped a malformed live event');
          return;
        }
        for (const listener of set) listener(parsed.data);
      });
      this.subscriber = subscriber;
    }
    return this.subscriber;
  }
}
