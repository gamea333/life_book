import { createDatabase, schema, type DatabaseConnection } from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { JobQueues, jobId } from '@lifebook/jobs';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import type { EntryStatus } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_REAPS, reapStuckEntries, STUCK_FAILURE_CODE } from './reap-stuck';

const { entries } = schema;
const MINUTE = 60_000;

let database: TestDatabase;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let producer: Redis;
let queues: JobQueues;

beforeAll(async () => {
  [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 2 });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  queues = new JobQueues(producer);
});

afterAll(async () => {
  await queues.close();
  producer.disconnect();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), redis.stop()]);
});

/** An entry that has sat in `status` for `ageMinutes`. */
async function entryIn(
  status: EntryStatus,
  ageMinutes: number,
  extra: Partial<typeof entries.$inferInsert> = {},
) {
  const entry = await insertTestEntry(owner.db, { status });
  await owner.db
    .update(entries)
    .set({ updatedAt: new Date(Date.now() - ageMinutes * MINUTE), ...extra })
    .where(eq(entries.id, entry.entryId));
  return entry;
}

const row = async (entryId: string) =>
  (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0];

describe('reapStuckEntries', () => {
  it('recovers every unfinished entry at once when Redis is known to have lost its data', async () => {
    const recent = await entryIn('PROCESSING_MEDIA', 1);
    expect((await reapStuckEntries(app.db, queues)).requeued).toBe(0);
    expect((await reapStuckEntries(app.db, queues, { stuckAfterMs: 0 })).requeued).toBe(1);
    const job = await queues
      .queue('media')
      .getJob(jobId('process_media', recent.entryId, 'reap', 1));
    expect(job?.data).toMatchObject({ entryId: recent.entryId });
  });

  it('re-enqueues lost jobs, waits for queued ones and fails entries stuck too often', async () => {
    const lost = await entryIn('TRANSCRIBING', 45);
    const queued = await entryIn('UPLOADED', 45);
    await queues.enqueue({
      name: 'process_media',
      id: jobId('process_media', queued.entryId, 'original'),
      data: queued,
    });
    const hopeless = await entryIn('ANALYZING', 45, { attempts: MAX_REAPS });
    const fresh = await entryIn('EMBEDDING', 5);
    const deferred = await entryIn('ANALYZING', 45, {
      aiDeferredUntil: new Date(Date.now() + 60 * MINUTE),
    });
    const done = await entryIn('READY', 45);

    const result = await reapStuckEntries(app.db, queues);
    expect(result).toMatchObject({ requeued: 1, waiting: 1, failed: 1 });

    // The lost transcription is queued again, with the attempt counted and the clock reset.
    const job = await queues.queue('stt').getJob(jobId('transcribe', lost.entryId, 'reap', 1));
    expect(job?.data).toMatchObject({ entryId: lost.entryId, userId: lost.userId });
    const requeued = await row(lost.entryId);
    expect(requeued).toMatchObject({ status: 'TRANSCRIBING', attempts: 1 });
    expect(requeued?.updatedAt.getTime()).toBeGreaterThan(Date.now() - MINUTE);

    expect(await row(queued.entryId)).toMatchObject({ status: 'UPLOADED', attempts: 0 });
    expect(await row(hopeless.entryId)).toMatchObject({
      status: 'FAILED',
      failureCode: STUCK_FAILURE_CODE,
    });
    for (const untouched of [fresh, deferred, done]) {
      expect((await row(untouched.entryId))?.attempts).toBe(0);
    }

    // Running again straight away finds nothing new: the requeued entry has fresh time.
    expect(await reapStuckEntries(app.db, queues)).toMatchObject({ requeued: 0, failed: 0 });
  });

  it('leaves an entry alone when Redis refuses the job, so the next run retries', async () => {
    const lost = await entryIn('EMBEDDING', 45);
    const refusing = {
      enqueue: () => Promise.reject(new Error('redis down')),
      pendingEntryIds: () => Promise.resolve(new Set<string>()),
    };
    await expect(reapStuckEntries(app.db, refusing)).rejects.toThrow('redis down');
    expect(await row(lost.entryId)).toMatchObject({ status: 'EMBEDDING', attempts: 0 });
  });
});
