import { schema, type Database, type OutboxEvent } from '@lifebook/db';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import { asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { jobsForEvent, liveEventFor, type RoutingOptions } from './event-routing';
import type { JobRequest } from './job-queues';
import type { LiveEventPublisher } from './live-events';

const { outbox } = schema;

/** Arbitrary constant naming the relay's advisory lock: one relay batch runs at a time. */
const RELAY_LOCK_KEY = 4_216_001;

export interface JobEnqueuer {
  enqueue(job: JobRequest): Promise<void>;
}

export interface RelayResult {
  /** Rows marked published in this batch. */
  published: number;
  /** Rows left unpublished (more than one batch, or stopped by an error). */
  remaining: boolean;
  /** Another relay held the lock, so this call did nothing. */
  busy: boolean;
  /** The error that stopped the batch; the row that hit it is retried next time. */
  error?: Error;
}

export interface RelayOptions extends RoutingOptions {
  batchSize?: number;
  /** Per-row limit on Redis calls, so a hung Redis cannot hold the transaction open. */
  timeoutMs?: number;
}

const tracer = trace.getTracer('lifebook-outbox-relay');

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`timed out after ${String(ms)} ms`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

/**
 * Relays one batch of unpublished outbox rows (docs/SPEC.md Section 13): enqueues their jobs with
 * deterministic ids, publishes their live events, then marks them published in the same
 * transaction. Rows go strictly in id order, so live events per entry arrive in order; on the
 * first failure the batch stops, keeps what it published and counts an attempt on the failed row.
 * Anything enqueued but not marked (a crash before commit) is relayed again and de-duplicated by
 * job id and by processor state checks.
 */
export async function relayOutbox(
  db: Database,
  queues: JobEnqueuer,
  publisher: LiveEventPublisher,
  { batchSize = 100, timeoutMs = 5_000, ...routing }: RelayOptions = {},
): Promise<RelayResult> {
  return db.transaction(async (tx) => {
    const {
      rows: [lock],
    } = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(${RELAY_LOCK_KEY}) AS locked`,
    );
    if (!lock?.locked) return { published: 0, remaining: true, busy: true };

    const rows = await tx
      .select()
      .from(outbox)
      .where(isNull(outbox.publishedAt))
      .orderBy(asc(outbox.id))
      .limit(batchSize)
      .for('update', { skipLocked: true });

    const published: number[] = [];
    let error: Error | undefined;
    for (const row of rows) {
      const event = { type: row.eventType, ...row.payload } as OutboxEvent;
      try {
        await tracer.startActiveSpan(`outbox ${event.type}`, async (span) => {
          try {
            for (const job of jobsForEvent(event, row.id, routing)) {
              await withTimeout(queues.enqueue(job), timeoutMs);
            }
            const live = liveEventFor(event);
            if (live) {
              await withTimeout(
                publisher.publish(live.userId, { ...live.event, id: row.id }),
                timeoutMs,
              );
            }
          } catch (err) {
            span.setStatus({ code: SpanStatusCode.ERROR });
            throw err;
          } finally {
            span.end();
          }
        });
        published.push(row.id);
      } catch (err) {
        error = err instanceof Error ? err : new Error(String(err));
        await tx
          .update(outbox)
          .set({ attempts: sql`${outbox.attempts} + 1` })
          .where(eq(outbox.id, row.id));
        break;
      }
    }

    if (published.length > 0) {
      await tx.update(outbox).set({ publishedAt: new Date() }).where(inArray(outbox.id, published));
    }
    return {
      published: published.length,
      remaining: error !== undefined || rows.length === batchSize,
      busy: false,
      ...(error !== undefined && { error }),
    };
  });
}
