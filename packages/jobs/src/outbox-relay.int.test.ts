import { randomUUID } from 'node:crypto';
import {
  appendOutboxEvent,
  createDatabase,
  schema,
  transitionEntry,
  withUser,
  type DatabaseConnection,
} from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { Worker } from 'bullmq';
import { eq, inArray, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JobQueues } from './job-queues';
import { RedisLiveEventPublisher, userEventChannel, type LiveEventMessage } from './live-events';
import { relayOutbox } from './outbox-relay';
import { QUEUE_PREFIX } from './queues';
import { startTestRedis, type TestRedis } from './testing';

const { outbox } = schema;

let database: TestDatabase;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let producer: Redis;
let queues: JobQueues;
let publisher: RedisLiveEventPublisher;

/** Producer connections fail fast while Redis is down, as in the worker. */
const producerRedis = (url: string) =>
  new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });

beforeAll(async () => {
  [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  producer = producerRedis(redis.url);
  await new Promise((resolve) => producer.once('ready', resolve));
  queues = new JobQueues(producer);
  publisher = new RedisLiveEventPublisher(producer);
});

afterAll(async () => {
  await queues.close();
  producer.disconnect();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), redis.stop()]);
});

/** Completes an upload the way the API does: the outbox row commits with the change. */
async function uploadCompleted() {
  const entry = await insertTestEntry(owner.db, { status: 'UPLOADING' });
  const uploadId = randomUUID();
  await withUser(app.db, entry.userId, async (tx) => {
    await transitionEntry(tx, entry.entryId, 'UPLOADED');
    await appendOutboxEvent(tx, { type: 'media.uploaded', ...entry, uploadId });
  });
  return { ...entry, uploadId, jobId: `process_media.${entry.entryId}.${uploadId}` };
}

async function drain() {
  for (;;) {
    const result = await relayOutbox(app.db, queues, publisher);
    if (result.error) throw result.error;
    if (!result.remaining) return;
  }
}

/** Every event these tests publish is a status change. */
type StatusMessage = Extract<LiveEventMessage, { type: 'entry.status_changed' }>;

const unpublished = () =>
  owner.db
    .select()
    .from(outbox)
    .where(sql`${outbox.publishedAt} IS NULL`);

describe('outbox relay', () => {
  it('keeps an event committed while Redis is down and runs its job once Redis is back', async () => {
    const upload = await uploadCompleted();

    // Redis dies after the commit: relaying fails fast and the row stays unpublished.
    const deadRedis = producerRedis('redis://127.0.0.1:1');
    deadRedis.on('error', () => undefined);
    const deadQueues = new JobQueues(deadRedis);
    const failed = await relayOutbox(app.db, deadQueues, new RedisLiveEventPublisher(deadRedis), {
      timeoutMs: 2_000,
    });
    await deadQueues.close().catch(() => undefined);
    deadRedis.disconnect();
    expect(failed).toMatchObject({ published: 0, remaining: true });
    expect(failed.error).toBeDefined();
    // Both events of the commit wait; the first (the status change) counts the failed attempt.
    const waiting = await owner.db
      .select()
      .from(outbox)
      .where(eq(outbox.aggregateId, upload.entryId))
      .orderBy(outbox.id);
    expect(waiting).toMatchObject([
      { eventType: 'entry.status_changed', publishedAt: null, attempts: 1 },
      { eventType: 'media.uploaded', publishedAt: null, attempts: 0 },
    ]);

    // Redis is back (empty, as after data loss): the next relay enqueues the job and a worker runs it.
    await drain();
    expect(await unpublished()).toHaveLength(0);

    const ran: string[] = [];
    const worker = new Worker(
      'media',
      (job) => {
        ran.push(String(job.id));
        return Promise.resolve();
      },
      {
        connection: new Redis(redis.url, { maxRetriesPerRequest: null }),
        prefix: QUEUE_PREFIX,
      },
    );
    await expect.poll(() => ran, { timeout: 10_000 }).toEqual([upload.jobId]);
    await worker.close();
  });

  it('enqueues one job when the same event is relayed twice', async () => {
    const upload = await uploadCompleted();
    await drain();

    // A relay that enqueued but crashed before committing leaves the row unpublished: replay it.
    await owner.db
      .update(outbox)
      .set({ publishedAt: null })
      .where(sql`${outbox.payload}->>'uploadId' = ${upload.uploadId}`);
    await drain();

    const jobs = await queues.queue('media').getJobs(['prioritized', 'waiting', 'completed']);
    expect(
      jobs.filter((job) => (job.data as { entryId: string }).entryId === upload.entryId),
    ).toHaveLength(1);
  });

  it('publishes live status events to the user channel in order', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADING' });
    const subscriber = new Redis(redis.url);
    const received: StatusMessage[] = [];
    subscriber.on('message', (_channel: string, raw: string) => {
      received.push(JSON.parse(raw) as StatusMessage);
    });
    await subscriber.subscribe(userEventChannel(entry.userId));

    for (const status of ['UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING', 'FAILED'] as const) {
      await withUser(app.db, entry.userId, (tx) => transitionEntry(tx, entry.entryId, status));
    }
    await drain();

    await expect
      .poll(() => received.map((event) => event.status))
      .toEqual(['UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING', 'FAILED']);
    const ids = received.map((event) => event.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(received[3]).toMatchObject({
      type: 'entry.status_changed',
      entryId: entry.entryId,
      diaryId: entry.diaryId,
      failureCode: 'PROCESSING_FAILED',
    });
    subscriber.disconnect();
  });

  it('stops at the first failure, keeps what it published and resumes in order', async () => {
    const entry = await insertTestEntry(owner.db, { status: 'UPLOADING' });
    for (const status of ['UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING'] as const) {
      await withUser(app.db, entry.userId, (tx) => transitionEntry(tx, entry.entryId, status));
    }
    const sent: string[] = [];
    let calls = 0;
    const flaky = {
      publish: (_userId: string, message: LiveEventMessage) => {
        calls += 1;
        if (calls === 2) return Promise.reject(new Error('redis went away'));
        if (message.type === 'entry.status_changed') sent.push(message.status);
        return Promise.resolve();
      },
    };

    const first = await relayOutbox(app.db, queues, flaky);
    expect(first).toMatchObject({ published: 1, remaining: true });
    expect(first.error).toBeInstanceOf(Error);
    const second = await relayOutbox(app.db, queues, flaky);
    expect(second).toMatchObject({ published: 2, remaining: false });
    expect(sent).toEqual(['UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING']);
  });

  it('lets one relay run at a time', async () => {
    await uploadCompleted();
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(4216001)`);
      expect(await relayOutbox(app.db, queues, publisher)).toMatchObject({
        busy: true,
        published: 0,
      });
    });
    await drain();
    const left = await unpublished();
    expect(left).toHaveLength(0);
    expect(await owner.db.$count(outbox, inArray(outbox.eventType, ['media.uploaded']))).toBe(3);
  });
});
