import { setTimeout as sleep } from 'node:timers/promises';
import type { Database } from '@lifebook/db';
import {
  relayOutbox,
  type JobEnqueuer,
  type LiveEventPublisher,
  type RoutingOptions,
} from '@lifebook/jobs';
import type { Logger } from '@lifebook/observability';

export interface RelayLoopOptions extends RoutingOptions {
  /** Pause between polls when the outbox is empty. */
  intervalMs?: number;
  /** Longest pause after repeated failures (Redis or Postgres down). */
  maxBackoffMs?: number;
}

/**
 * Runs the outbox relay continuously: drains the outbox in batches, polls every `intervalMs`
 * when it is empty, and backs off exponentially while relaying fails.
 */
export class OutboxRelayLoop {
  private stopping: AbortController | undefined;
  private done: Promise<void> = Promise.resolve();

  constructor(
    private readonly db: Database,
    private readonly queues: JobEnqueuer,
    private readonly publisher: LiveEventPublisher,
    private readonly logger: Logger,
    private readonly options: RelayLoopOptions = {},
  ) {}

  start(): void {
    if (this.stopping) return;
    this.stopping = new AbortController();
    this.done = this.loop(this.stopping.signal);
  }

  /** Stops polling; resolves once the batch in progress (if any) has finished. */
  async stop(): Promise<void> {
    this.stopping?.abort();
    this.stopping = undefined;
    await this.done;
  }

  private async loop(signal: AbortSignal): Promise<void> {
    const { intervalMs = 500, maxBackoffMs = 30_000, ...routing } = this.options;
    let failures = 0;
    while (!signal.aborted) {
      let pause = intervalMs;
      try {
        const result = await relayOutbox(this.db, this.queues, this.publisher, routing);
        if (result.error === undefined) {
          failures = 0;
          if (result.remaining && !result.busy) pause = 0;
        } else {
          failures += 1;
          this.logger.warn(
            { err: result.error, published: result.published },
            'outbox relay failed',
          );
        }
      } catch (err) {
        failures += 1;
        this.logger.warn({ err }, 'outbox relay failed');
      }
      if (failures > 0) pause = Math.min(maxBackoffMs, intervalMs * 2 ** failures);
      if (pause > 0) await sleep(pause, undefined, { signal }).catch(() => undefined);
    }
  }
}
