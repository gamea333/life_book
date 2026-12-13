import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGateway, type AiGateway } from '@lifebook/ai-gateway';
import { generateKey, KeyService, Keyring, TRANSCRIPT_FIELDS, UserCipher } from '@lifebook/crypto';
import { createDatabase, createUserKeyLoader, schema, type DatabaseConnection } from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { JobQueues, jobId } from '@lifebook/jobs';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import { createLogger } from '@lifebook/observability';
import { transcriptSegmentSchema } from '@lifebook/shared';
import { ObjectStore, setUpBucket, storageKeys } from '@lifebook/storage';
import { startTestStorage, type TestStorage } from '@lifebook/storage/testing';
import { and, eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { startQueueWorkers, type QueueWorkers } from '../../runtime/queue-workers';
import { storeEncrypted } from '../process-media/store-encrypted';
import { TranscribeProcessor } from './transcribe';

const {
  aiUsage,
  entries,
  jobsLog,
  mediaAssets,
  outbox,
  transcriptParts,
  transcripts,
  userKeys,
  users,
} = schema;

let database: TestDatabase;
let storage: TestStorage;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let store: ObjectStore;
let producer: Redis;
let queues: JobQueues;
let keyService: KeyService;
let gateway: AiGateway;
let workers: QueueWorkers | undefined;
let workerRedis: Redis | undefined;
let scratch: string;
let tempRoot: string;
const fixtures: Record<'long' | 'short' | 'silent', string> = { long: '', short: '', silent: '' };

/** Chunk lengths sent to the gateway, in call order. */
let calls: number[] = [];
/** When set, the gateway call with this number (1-based) fails like a killed worker. */
let crashOnCall: number | undefined;

function ffmpeg(args: string[]) {
  const result = spawnSync(
    'ffmpeg',
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args],
    {
      encoding: 'utf8',
    },
  );
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`);
}

/** Speech copies exactly as process_media writes them: Opus 32 kbps mono in WebM. */
function speechCopy(source: string, seconds: number, file: string) {
  ffmpeg(
    ['-f', 'lavfi', '-i', `${source}:duration=${String(seconds)}`, '-t', String(seconds)].concat([
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-f',
      'webm',
      file,
    ]),
  );
}

beforeAll(async () => {
  [database, storage, redis] = await Promise.all([
    startTestDatabase(),
    startTestStorage(),
    startTestRedis(),
  ]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  store = new ObjectStore(storage.config('transcribe-test'));
  await setUpBucket(store, { allowedOrigins: ['http://localhost:3000'] });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  // Two tries, quickly: enough to show a restarted job resuming.
  queues = new JobQueues(producer, {
    stt: { attempts: 2, backoff: { type: 'fixed', delay: 100 } },
  });
  keyService = new KeyService({
    keyring: new Keyring(new Map([[1, generateKey()]]), 1),
    loadUserKey: createUserKeyLoader(app.db),
  });
  gateway = createGateway({ redis: producer, db: app.db, env: {} });

  scratch = await mkdtemp(join(tmpdir(), 'lifebook-stt-fixtures-'));
  tempRoot = await mkdtemp(join(tmpdir(), 'lifebook-stt-work-'));
  fixtures.long = join(scratch, 'long.webm');
  fixtures.short = join(scratch, 'short.webm');
  fixtures.silent = join(scratch, 'silent.webm');
  speechCopy('sine=frequency=440', 25 * 60, fixtures.long);
  speechCopy('sine=frequency=440', 20, fixtures.short);
  speechCopy('anullsrc=r=16000:cl=mono', 10, fixtures.silent);
}, 240_000);

afterEach(async () => {
  await workers?.close();
  workers = undefined;
  workerRedis?.disconnect();
  calls = [];
  crashOnCall = undefined;
  // Gateway budgets and quotas start fresh for every test.
  const aiKeys = await producer.keys('ai:*');
  if (aiKeys.length > 0) await producer.del(...aiKeys);
});

afterAll(async () => {
  await queues.close();
  producer.disconnect();
  store.close();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), storage.stop(), redis.stop()]);
  await Promise.all([
    rm(scratch, { recursive: true, force: true }),
    rm(tempRoot, { recursive: true, force: true }),
  ]);
});

function startWorker() {
  const logger = createLogger({ service: 'worker-test', level: 'silent' });
  workerRedis = new Redis(redis.url, { maxRetriesPerRequest: null });
  workers = startQueueWorkers(
    workerRedis,
    [
      new TranscribeProcessor(
        { db: app.db, logger },
        {
          store,
          keys: keyService,
          tempRoot,
          gateway: {
            transcribe: (audio, ctx) => {
              calls.push(audio.durationSeconds);
              if (crashOnCall === calls.length) {
                return Promise.reject(new Error('worker killed'));
              }
              return gateway.transcribe(audio, ctx);
            },
          },
        },
      ),
    ],
    logger,
  );
}

/** An entry whose media was processed and now waits for transcription, as process_media leaves it. */
async function processed(
  fixture: string | null,
  seconds: number,
  { type = 'audio', consent = true }: { type?: 'audio' | 'video'; consent?: boolean } = {},
) {
  const entry = await insertTestEntry(owner.db, { type, status: 'TRANSCRIBING' });
  const { userId, entryId } = entry;
  const { stored } = keyService.createUserKey(userId);
  await owner.db.insert(userKeys).values({ userId, ...stored });
  await owner.db.update(users).set({ aiConsent: consent }).where(eq(users.id, userId));
  if (fixture) {
    const keys = await keyService.getUserKeys(userId);
    const assetId = randomUUID();
    const storageKey = storageKeys.media(userId, entryId, `${assetId}.webm`);
    const object = await storeEncrypted(store, {
      key: keys.media,
      assetId,
      objectKey: storageKey,
      file: fixture,
    });
    await owner.db.insert(mediaAssets).values({
      id: assetId,
      entryId,
      userId,
      kind: type === 'audio' ? 'audio_normalized' : 'audio_stt',
      storageKey,
      mime: 'audio/webm',
      sizeBytes: object.sizeBytes,
      durationSeconds: seconds,
      encrypted: true,
      chunkSize: object.chunkSize,
      keyVersion: keys.dekVersion,
    });
  }
  return entry;
}

const enqueue = (entry: { entryId: string; userId: string }) =>
  queues.enqueue({
    name: 'transcribe',
    id: jobId('transcribe', entry.entryId, randomUUID()),
    data: { entryId: entry.entryId, userId: entry.userId },
  });

const entryRow = async (entryId: string) =>
  (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0];

async function settled(entryId: string) {
  await expect
    .poll(async () => (await entryRow(entryId))?.status, { timeout: 60_000, interval: 200 })
    .toMatch(/^(ANALYZING|READY|FAILED)$/);
  return entryRow(entryId);
}

async function transcriptOf(userId: string, entryId: string) {
  const [row] = await owner.db.select().from(transcripts).where(eq(transcripts.entryId, entryId));
  if (!row) return null;
  const cipher = new UserCipher(userId, await keyService.getUserKeys(userId));
  return {
    row,
    text: cipher.decrypt(TRANSCRIPT_FIELDS.text, entryId, row.textEnc, row.keyVersion),
    segments: z
      .array(transcriptSegmentSchema)
      .parse(
        JSON.parse(
          cipher.decrypt(TRANSCRIPT_FIELDS.segments, entryId, row.segmentsEnc, row.keyVersion),
        ),
      ),
  };
}

const eventsOf = async (entryId: string) =>
  (await owner.db.select().from(outbox).where(eq(outbox.aggregateId, entryId))).map(
    (e) => e.eventType,
  );

describe('transcribe', () => {
  it('transcribes 25 minutes in three chunks into one time-ordered transcript', async () => {
    startWorker();
    const entry = await processed(fixtures.long, 1500);
    await enqueue(entry);

    expect(await settled(entry.entryId)).toMatchObject({ status: 'ANALYZING', failureCode: null });
    expect(calls).toEqual([600, 600, 304]);

    const transcript = await transcriptOf(entry.userId, entry.entryId);
    expect(transcript?.row).toMatchObject({
      provider: 'groq_stt',
      language: 'en',
      editedByUser: false,
    });
    const segments = transcript?.segments ?? [];
    expect(segments.map((s) => [s.start, s.end])).toEqual([
      [0, 600],
      [598, 1198],
      [1196, 1500],
    ]);
    segments.forEach((s, i) => {
      expect(s.end).toBeGreaterThanOrEqual(s.start);
      expect(s.start).toBeGreaterThanOrEqual(segments[i - 1]?.start ?? 0);
    });
    expect(transcript?.text).toBe('Fake transcript. Fake transcript. Fake transcript.');

    // Parts are gone once the transcript is saved; usage is counted per chunk.
    expect(
      await owner.db
        .select()
        .from(transcriptParts)
        .where(eq(transcriptParts.entryId, entry.entryId)),
    ).toEqual([]);
    const [usage] = await owner.db
      .select()
      .from(aiUsage)
      .where(and(eq(aiUsage.userId, entry.userId), eq(aiUsage.purpose, 'transcribe')));
    expect(usage).toMatchObject({ requests: 3, audioSeconds: 1504 });
    expect(await eventsOf(entry.entryId)).toContain('entry.transcribed');
    expect(await readdir(tempRoot)).toEqual([]);
  });

  it('resumes after a crash without transcribing finished chunks again', async () => {
    crashOnCall = 3;
    startWorker();
    const entry = await processed(fixtures.long, 1500);
    await enqueue(entry);

    expect(await settled(entry.entryId)).toMatchObject({ status: 'ANALYZING' });
    // Chunks 1 and 2, the crash on chunk 3, then only chunk 3 again.
    expect(calls).toEqual([600, 600, 304, 304]);
    expect((await transcriptOf(entry.userId, entry.entryId))?.segments).toHaveLength(3);
    const attempts = await owner.db
      .select({ status: jobsLog.status, attempt: jobsLog.attempt })
      .from(jobsLog)
      .where(eq(jobsLog.entityId, entry.entryId))
      .orderBy(jobsLog.id);
    expect(attempts).toEqual([
      { status: 'retrying', attempt: 1 },
      { status: 'completed', attempt: 2 },
    ]);
  });

  it('marks a silent recording READY with an empty transcript and no AI call', async () => {
    startWorker();
    const entry = await processed(fixtures.silent, 10);
    await enqueue(entry);

    expect(await settled(entry.entryId)).toMatchObject({ status: 'READY' });
    expect(calls).toEqual([]);
    const transcript = await transcriptOf(entry.userId, entry.entryId);
    expect(transcript).toMatchObject({ text: '', segments: [] });
    expect(transcript?.row.provider).toBe('none');
    expect(await eventsOf(entry.entryId)).not.toContain('entry.transcribed');
  });

  it('marks a video without sound READY with no transcript', async () => {
    startWorker();
    const entry = await processed(null, 0, { type: 'video' });
    await enqueue(entry);

    expect(await settled(entry.entryId)).toMatchObject({ status: 'READY' });
    expect(calls).toEqual([]);
    expect(await transcriptOf(entry.userId, entry.entryId)).toBeNull();
  });

  it('uses only the local recogniser without AI consent', async () => {
    startWorker();
    const entry = await processed(fixtures.short, 20, { consent: false });
    await enqueue(entry);

    expect(await settled(entry.entryId)).toMatchObject({ status: 'ANALYZING' });
    expect((await transcriptOf(entry.userId, entry.entryId))?.row.provider).toBe('local_stt');
  });

  it('waits for the daily reset when the user has no media minutes left', async () => {
    startWorker();
    const entry = await processed(fixtures.short, 20);
    await gateway.quotas.consume(entry.userId, 'audio_minutes', 60);
    await enqueue(entry);

    await expect
      .poll(async () => (await entryRow(entry.entryId))?.aiDeferredUntil, { timeout: 20_000 })
      .toBeInstanceOf(Date);
    const row = await entryRow(entry.entryId);
    expect(row?.status).toBe('TRANSCRIBING');
    expect(row?.aiDeferredUntil?.toISOString()).toMatch(/T00:00:00\.000Z$/);
    const [log] = await owner.db.select().from(jobsLog).where(eq(jobsLog.entityId, entry.entryId));
    expect(log).toMatchObject({ status: 'deferred', errorCode: 'AI_DEFERRED' });
  });
});
