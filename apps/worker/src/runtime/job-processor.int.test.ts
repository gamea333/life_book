import { randomUUID } from 'node:crypto';
import { createDatabase, schema, transitionEntry, type DatabaseConnection } from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { JobQueues, jobId } from '@lifebook/jobs';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import { createLogger } from '@lifebook/observability';
import type { EntryStatus } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DeferredError } from '@lifebook/ai-gateway';
import { PermanentJobError } from './job-errors';
import { EntryJobProcessor, type EntryJobContext, type ProcessorDeps } from './job-processor';
import { startQueueWorkers, type QueueWorkers } from './queue-workers';

const { entries, jobsLog, outbox } = schema;
const BACKOFF_MS = 200;

let database: TestDatabase;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let producer: Redis;
let queues: JobQueues;
let deps: ProcessorDeps;
let workers: QueueWorkers | undefined;

beforeAll(async () => {
  [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  // Short backoff so retries happen within the test.
  queues = new JobQueues(producer, {
    media: { attempts: 3, backoff: { type: 'exponential', delay: BACKOFF_MS } },
  });
  deps = { db: app.db, logger: createLogger({ service: 'worker-test', level: 'silent' }) };
});

afterEach(async () => {
  await workers?.close();
  workers = undefined;
});

afterAll(async () => {
  await queues.close();
  producer.disconnect();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), redis.stop()]);
});

/** A stand-in for process_media whose work is supplied by each test. */
class TestMediaProcessor extends EntryJobProcessor {
  readonly name = 'process_media';
  protected readonly pendingStatuses: EntryStatus[] = ['UPLOADED', 'PROCESSING_MEDIA'];

  constructor(private readonly work: (ctx: EntryJobContext) => Promise<void>) {
    super(deps);
  }

  protected processEntry(ctx: EntryJobContext): Promise<void> {
    return this.work(ctx);
  }
}

function run(processor: TestMediaProcessor) {
  workers = startQueueWorkers(
    new Redis(redis.url, { maxRetriesPerRequest: null }),
    [processor],
    deps.logger,
  );
}

async function enqueue(entry: { entryId: string; userId: string }, ...idParts: string[]) {
  const id = jobId('process_media', entry.entryId, ...idParts);
  await queues.enqueue({ name: 'process_media', id, data: entry });
  return id;
}

const entryRow = async (entryId: string) =>
  (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0];

const logStatuses = async (entryId: string) =>
  (
    await owner.db
      .select({ status: jobsLog.status, attempt: jobsLog.attempt, errorCode: jobsLog.errorCode })
      .from(jobsLog)
      .where(eq(jobsLog.entityId, entryId))
      .orderBy(jobsLog.id)
  ).map((row) => `${String(row.attempt)}:${row.status}:${row.errorCode ?? '-'}`);

describe('entry job processor', () => {
  it('retries a failing job with backoff, then leaves it in the DLQ and fails the entry', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADED' });
    const attemptsAt: number[] = [];
    run(
      new TestMediaProcessor(() => {
        attemptsAt.push(Date.now());
        return Promise.reject(new Error('ffmpeg crashed'));
      }),
    );
    const id = await enqueue(entry, 'fails');

    await expect
      .poll(() => entryRow(entry.entryId), { timeout: 15_000 })
      .toMatchObject({
        status: 'FAILED',
        failureCode: 'PROCESSING_FAILED',
      });

    // Three attempts with exponential backoff: about 200 ms, then about 400 ms.
    expect(attemptsAt).toHaveLength(3);
    const [a = 0, b = 0, c = 0] = attemptsAt;
    expect(b - a).toBeGreaterThanOrEqual(BACKOFF_MS);
    expect(c - b).toBeGreaterThanOrEqual(BACKOFF_MS * 2);

    // The job stays in the failed set: the dead-letter queue.
    const job = await queues.queue('media').getJob(id);
    expect(await job?.getState()).toBe('failed');
    expect(job?.attemptsMade).toBe(3);
    expect(await logStatuses(entry.entryId)).toEqual([
      '1:retrying:INTERNAL',
      '2:retrying:INTERNAL',
      '3:failed:INTERNAL',
    ]);
    // Clients hear about the failure.
    const [event] = await owner.db
      .select()
      .from(outbox)
      .where(eq(outbox.aggregateId, entry.entryId));
    expect(event?.payload).toMatchObject({ status: 'FAILED', failureCode: 'PROCESSING_FAILED' });
  });

  it('fails at once on a permanent error, keeping its code', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADED' });
    let attempts = 0;
    run(
      new TestMediaProcessor(() => {
        attempts += 1;
        return Promise.reject(new PermanentJobError('MEDIA_INVALID', 'not a media file'));
      }),
    );
    const id = await enqueue(entry, 'permanent');

    await expect
      .poll(() => entryRow(entry.entryId), { timeout: 10_000 })
      .toMatchObject({
        status: 'FAILED',
        failureCode: 'MEDIA_INVALID',
      });
    expect(attempts).toBe(1);
    expect(await (await queues.queue('media').getJob(id))?.getState()).toBe('failed');
    expect(await logStatuses(entry.entryId)).toEqual(['1:failed:MEDIA_INVALID']);
  });

  it('runs the effect once when the same work arrives twice', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADED' });
    let effects = 0;
    run(
      new TestMediaProcessor(async (ctx) => {
        effects += 1;
        await ctx.asUser(async (tx) => {
          await transitionEntry(tx, ctx.entryId, 'PROCESSING_MEDIA');
          await transitionEntry(tx, ctx.entryId, 'TRANSCRIBING');
        });
      }),
    );

    // Two jobs for the same entry, as when an event is relayed again after its first job left
    // Redis: the second finds the entry already moved on and skips.
    await enqueue(entry, randomUUID());
    await expect.poll(() => logStatuses(entry.entryId)).toEqual(['1:completed:-']);
    await enqueue(entry, randomUUID());
    await expect.poll(() => logStatuses(entry.entryId)).toEqual(['1:completed:-', '1:skipped:-']);

    expect(effects).toBe(1);
    expect((await entryRow(entry.entryId))?.status).toBe('TRANSCRIBING');
  });

  it('skips entries that were deleted meanwhile', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADED' });
    await owner.db
      .update(entries)
      .set({ deletedAt: new Date() })
      .where(eq(entries.id, entry.entryId));
    let effects = 0;
    run(
      new TestMediaProcessor(() => {
        effects += 1;
        return Promise.resolve();
      }),
    );
    await enqueue(entry, 'deleted');
    await expect.poll(() => logStatuses(entry.entryId)).toEqual(['1:skipped:-']);
    expect(effects).toBe(0);
  });

  it('fails a job with an invalid payload without retrying', async () => {
    run(new TestMediaProcessor(() => Promise.resolve()));
    const id = 'process_media.invalid';
    await queues.queue('media').add('process_media', { entryId: 'not-a-uuid' }, { jobId: id });
    await expect
      .poll(async () => (await queues.queue('media').getJob(id))?.getState(), { timeout: 10_000 })
      .toBe('failed');
    expect((await queues.queue('media').getJob(id))?.attemptsMade).toBe(1);
  });
});

describe('deferred AI work', () => {
  it('reschedules a deferred job without spending an attempt or failing the entry', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADED' });
    const startedAt: number[] = [];
    run(
      new TestMediaProcessor((ctx) => {
        startedAt.push(Date.now());
        if (startedAt.length === 1) {
          return Promise.reject(new DeferredError(new Date(Date.now() + 800), 'budget spent'));
        }
        return ctx.asUser(async (tx) => {
          await transitionEntry(tx, ctx.entryId, 'PROCESSING_MEDIA');
          await transitionEntry(tx, ctx.entryId, 'TRANSCRIBING');
        });
      }),
    );
    await enqueue(entry, 'deferred');

    await expect
      .poll(() => entryRow(entry.entryId), { timeout: 15_000 })
      .toMatchObject({ status: 'TRANSCRIBING' });

    const [first = 0, second = 0] = startedAt;
    expect(second - first).toBeGreaterThanOrEqual(700);
    expect(await logStatuses(entry.entryId)).toEqual(['1:deferred:AI_DEFERRED', '1:completed:-']);
  });
});
