import { randomUUID } from 'node:crypto';
import { createGateway, type AiGateway } from '@lifebook/ai-gateway';
import {
  CHUNK_FIELDS,
  ENTRY_FIELDS,
  generateKey,
  INSIGHT_FIELDS,
  KeyService,
  Keyring,
  TRANSCRIPT_FIELDS,
  UserCipher,
} from '@lifebook/crypto';
import { createDatabase, createUserKeyLoader, schema, type DatabaseConnection } from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { jobId, JobQueues } from '@lifebook/jobs';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import { createLogger } from '@lifebook/observability';
import { and, asc, eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startQueueWorkers, type QueueWorkers } from '../../runtime/queue-workers';
import { EmbedEntryProcessor } from './embed-entry';

const { chunks, diaries, entries, entryInsights, jobsLog, transcripts, userKeys } = schema;

let database: TestDatabase;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let producer: Redis;
let queues: JobQueues;
let keyService: KeyService;
let gateway: AiGateway;
let workers: QueueWorkers | undefined;
let workerRedis: Redis | undefined;
/** Set to make the next embedding call throw an unexpected error. */
let breakNext = false;

beforeAll(async () => {
  [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  queues = new JobQueues(producer, { embed: { attempts: 1 } });
  keyService = new KeyService({
    keyring: new Keyring(new Map([[1, generateKey()]]), 1),
    loadUserKey: createUserKeyLoader(app.db),
  });
  gateway = createGateway({ redis: producer, db: app.db, env: {} });

  const logger = createLogger({ service: 'worker-test', level: 'silent' });
  workerRedis = new Redis(redis.url, { maxRetriesPerRequest: null });
  workers = startQueueWorkers(
    workerRedis,
    [
      new EmbedEntryProcessor(
        { db: app.db, logger },
        {
          keys: keyService,
          gateway: {
            embed: (texts, ctx, kind) => {
              if (breakNext) {
                breakNext = false;
                return Promise.reject(new Error('model crashed'));
              }
              return gateway.embed(texts, ctx, kind);
            },
          },
        },
      ),
    ],
    logger,
  );
}, 240_000);

afterAll(async () => {
  await workers?.close();
  workerRedis?.disconnect();
  await queues.close();
  producer.disconnect();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), redis.stop()]);
});

/** A user with a key and one diary. */
async function newUser() {
  const { userId, diaryId } = await insertTestEntry(owner.db, { status: 'READY' });
  const { stored } = keyService.createUserKey(userId);
  await owner.db.insert(userKeys).values({ userId, ...stored });
  const cipher = new UserCipher(userId, await keyService.getUserKeys(userId));
  return { userId, diaryId, cipher };
}
type User = Awaited<ReturnType<typeof newUser>>;

async function textEntry(user: User, text: string, title?: string) {
  const id = randomUUID();
  const doc = JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  await owner.db.insert(entries).values({
    id,
    userId: user.userId,
    diaryId: user.diaryId,
    type: 'text',
    status: 'READY',
    entryDate: '2026-12-10',
    recordedAt: new Date(),
    tzOffsetMinutes: 0,
    titleEnc: title ? user.cipher.encrypt(ENTRY_FIELDS.title, id, title) : null,
    contentEnc: user.cipher.encrypt(ENTRY_FIELDS.content, id, doc),
    contentHash: user.cipher.fingerprint(doc),
    keyVersion: 1,
  });
  return id;
}

/** A voice entry in EMBEDDING with a transcript and an insight, as analysis leaves it. */
async function voiceEntry(
  user: User,
  segments: { start: number; end: number; text: string }[],
  insight: { summary: string; model: string },
) {
  const { entryId } = await insertTestEntry(owner.db, { userId: user.userId, status: 'EMBEDDING' });
  await owner.db.update(entries).set({ diaryId: user.diaryId }).where(eq(entries.id, entryId));
  await owner.db.insert(transcripts).values({
    entryId,
    userId: user.userId,
    language: 'en',
    textEnc: user.cipher.encrypt(
      TRANSCRIPT_FIELDS.text,
      entryId,
      segments.map((s) => s.text).join(' '),
    ),
    segmentsEnc: user.cipher.encrypt(TRANSCRIPT_FIELDS.segments, entryId, JSON.stringify(segments)),
    provider: 'fake',
    model: 'fake',
    keyVersion: 1,
  });
  await owner.db.insert(entryInsights).values({
    entryId,
    userId: user.userId,
    summaryEnc: user.cipher.encrypt(INSIGHT_FIELDS.summary, entryId, insight.summary),
    model: insight.model,
    promptVersion: 'test',
    keyVersion: 1,
  });
  return entryId;
}

const runs = new Map<string, number>();
async function embed(userId: string, entryId: string) {
  const count = (runs.get(entryId) ?? 0) + 1;
  runs.set(entryId, count);
  await queues.enqueue({
    name: 'embed_entry',
    id: jobId('embed_entry', entryId, randomUUID()),
    data: { entryId, userId },
  });
  await expect
    .poll(
      async () =>
        (
          await owner.db
            .select()
            .from(jobsLog)
            .where(and(eq(jobsLog.entityId, entryId), eq(jobsLog.jobName, 'embed_entry')))
        ).length,
      { timeout: 30_000 },
    )
    .toBe(count);
}

const chunksOf = (entryId: string) =>
  owner.db.select().from(chunks).where(eq(chunks.entryId, entryId)).orderBy(asc(chunks.ordinal));

const statusOf = async (entryId: string) =>
  (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0];

describe('embed_entry', () => {
  it('indexes a text entry: encrypted chunks with words and a vector, still READY', async () => {
    const user = await newUser();
    const entryId = await textEntry(
      user,
      'Closed the seed round with two investors today.',
      'Big day',
    );
    await embed(user.userId, entryId);

    const rows = await chunksOf(entryId);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (!row) throw new Error('no chunk');
    expect(row).toMatchObject({
      userId: user.userId,
      diaryId: user.diaryId,
      entryDate: '2026-12-10',
      source: 'text',
      ordinal: 0,
      startSec: null,
    });
    expect(row.textEnc.toString('utf8')).not.toContain('investors');
    expect(user.cipher.decrypt(CHUNK_FIELDS.text, row.id, row.textEnc, row.keyVersion)).toBe(
      'Big day Closed the seed round with two investors today.',
    );
    expect(row.embedding).toHaveLength(384);
    const [match] = await owner.db
      .select({ hit: sql<boolean>`${chunks.tsv} @@ websearch_to_tsquery('simple', 'investors')` })
      .from(chunks)
      .where(eq(chunks.id, row.id));
    expect(match?.hit).toBe(true);
    expect(await statusOf(entryId)).toMatchObject({ status: 'READY' });
  });

  it('indexes a recording by transcript segment times and summary, then marks it READY', async () => {
    const user = await newUser();
    const segments = Array.from({ length: 30 }, (_, i) => ({
      start: i * 10,
      end: i * 10 + 10,
      text: `Part ${String(i)} of a long voice note about planning the product launch carefully.`,
    }));
    const entryId = await voiceEntry(user, segments, {
      summary: 'Planning the launch.',
      model: 'gemini-3.5-flash-lite',
    });
    await embed(user.userId, entryId);

    const rows = await chunksOf(entryId);
    const spoken = rows.filter((r) => r.source === 'transcript');
    expect(spoken.length).toBeGreaterThan(1);
    expect(spoken[0]?.startSec).toBe(0);
    expect(spoken.at(-1)?.endSec).toBe(300);
    expect(rows.filter((r) => r.source === 'summary')).toHaveLength(1);
    expect(rows.map((r) => r.ordinal)).toEqual(rows.map((_, i) => i));
    expect(await statusOf(entryId)).toMatchObject({ status: 'READY' });
  });

  it('does not index a heuristic summary, which repeats the text', async () => {
    const user = await newUser();
    const entryId = await voiceEntry(user, [{ start: 0, end: 4, text: 'Short note.' }], {
      summary: 'Short note.',
      model: 'heuristic',
    });
    await embed(user.userId, entryId);
    expect((await chunksOf(entryId)).map((r) => r.source)).toEqual(['transcript']);
  });

  it('replaces the old chunks when run again', async () => {
    const user = await newUser();
    const entryId = await textEntry(user, 'First version of the entry.');
    await embed(user.userId, entryId);
    const before = await chunksOf(entryId);

    const doc = JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Rewritten completely.' }] }],
    });
    await owner.db
      .update(entries)
      .set({ contentEnc: user.cipher.encrypt(ENTRY_FIELDS.content, entryId, doc) })
      .where(eq(entries.id, entryId));
    await embed(user.userId, entryId);

    const after = await chunksOf(entryId);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).not.toBe(before[0]?.id);
    const text = user.cipher.decrypt(
      CHUNK_FIELDS.text,
      after[0]?.id ?? '',
      after[0]?.textEnc ?? Buffer.alloc(0),
      1,
    );
    expect(text).toBe('Rewritten completely.');
  });

  it('never indexes a locked diary', async () => {
    const user = await newUser();
    const entryId = await textEntry(user, 'Private thoughts.');
    await owner.db.update(diaries).set({ locked: true }).where(eq(diaries.id, user.diaryId));
    await embed(user.userId, entryId);
    expect(await chunksOf(entryId)).toEqual([]);
  });

  it('fails a recording with INDEXING_FAILED, but leaves a text entry READY', async () => {
    const user = await newUser();
    const voice = await voiceEntry(user, [{ start: 0, end: 3, text: 'Hello.' }], {
      summary: 'Hello.',
      model: 'heuristic',
    });
    breakNext = true;
    await embed(user.userId, voice);
    await expect
      .poll(async () => (await statusOf(voice))?.status, { timeout: 10_000 })
      .toBe('FAILED');
    expect(await statusOf(voice)).toMatchObject({ failureCode: 'INDEXING_FAILED' });

    const text = await textEntry(user, 'Still readable.');
    breakNext = true;
    await embed(user.userId, text);
    expect(await statusOf(text)).toMatchObject({ status: 'READY' });
    expect(await chunksOf(text)).toEqual([]);
  });
});
