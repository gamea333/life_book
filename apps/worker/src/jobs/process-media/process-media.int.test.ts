import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { appendFile, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createDecryptStream, generateKey, KeyService, Keyring } from '@lifebook/crypto';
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
import { ObjectStore, setUpBucket, storageKeys } from '@lifebook/storage';
import { startTestStorage, type TestStorage } from '@lifebook/storage/testing';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  makeBadFixtures,
  makeGoodFixtures,
  makeTooLongAudio,
  type Fixture,
} from '../../../test/media-fixtures';
import { startQueueWorkers, type QueueWorkers } from '../../runtime/queue-workers';
import { DEFAULT_TOOLS } from '../../media/media-tools';
import { ProcessMediaProcessor } from './process-media';

const { entries, jobsLog, mediaAssets, outbox, uploads, userKeys, users } = schema;

let database: TestDatabase;
let storage: TestStorage;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let store: ObjectStore;
let producer: Redis;
let queues: JobQueues;
let keyService: KeyService;
let workers: QueueWorkers;
let scratch: string;
let tempRoot: string;
let good: Record<string, Fixture>;
let bad: Record<string, Fixture>;
/** Mutable so one test can break the tools. */
const tools = { ...DEFAULT_TOOLS };

beforeAll(async () => {
  [database, storage, redis] = await Promise.all([
    startTestDatabase(),
    startTestStorage(),
    startTestRedis(),
  ]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  store = new ObjectStore(storage.config('process-media-test'));
  await setUpBucket(store, { allowedOrigins: ['http://localhost:3000'] });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  queues = new JobQueues(producer, { media: { attempts: 1 } });
  keyService = new KeyService({
    keyring: new Keyring(new Map([[1, generateKey()]]), 1),
    loadUserKey: createUserKeyLoader(app.db),
  });

  scratch = await mkdtemp(join(tmpdir(), 'lifebook-fixtures-'));
  tempRoot = await mkdtemp(join(tmpdir(), 'lifebook-work-'));
  good = makeGoodFixtures(scratch);
  bad = await makeBadFixtures(scratch, good.mp4?.file ?? '');

  const logger = createLogger({ service: 'worker-test', level: 'silent' });
  workers = startQueueWorkers(
    new Redis(redis.url, { maxRetriesPerRequest: null }),
    [
      new ProcessMediaProcessor(
        { db: app.db, logger },
        { store, keys: keyService, tools, tempRoot },
      ),
    ],
    logger,
  );
}, 240_000);

afterAll(async () => {
  await workers.close();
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

/** A user whose recording sits in the inbox, exactly as upload completion leaves it. */
async function submit(
  fixture: Fixture,
  {
    aiEnabled = true,
    isDemo = false,
    contentHash = null,
  }: { aiEnabled?: boolean; isDemo?: boolean; contentHash?: string | null } = {},
) {
  const entry = await insertTestEntry(owner.db, { type: fixture.type, aiEnabled });
  const { userId, entryId } = entry;
  if (contentHash) {
    await owner.db.update(entries).set({ contentHash }).where(eq(entries.id, entryId));
  }
  const { stored } = keyService.createUserKey(userId);
  await owner.db.insert(userKeys).values({ userId, ...stored });

  const uploadId = randomUUID();
  const storageKey = storageKeys.inbox(userId, uploadId);
  const { size } = await stat(fixture.file);
  await store.putStream(storageKey, createReadStream(fixture.file), fixture.mime);
  await owner.db.insert(mediaAssets).values({
    entryId,
    userId,
    kind: 'original_inbox',
    storageKey,
    mime: fixture.mime,
    sizeBytes: size,
    encrypted: false,
  });
  await owner.db.insert(uploads).values({
    id: uploadId,
    userId,
    entryId,
    storageKey,
    s3UploadId: 'done',
    mime: fixture.mime,
    sizeBytes: size,
    sha256: 'declared-by-client',
    partSize: 8 * 1024 * 1024,
    status: 'completed',
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  await owner.db.update(users).set({ storageUsedBytes: size, isDemo }).where(eq(users.id, userId));
  await queues.enqueue({
    name: 'process_media',
    id: jobId('process_media', entryId, uploadId),
    data: { entryId, userId },
  });
  return { ...entry, storageKey, size };
}

async function finished(entryId: string) {
  await expect
    .poll(
      async () => (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0]?.status,
      { timeout: 90_000, interval: 250 },
    )
    .toMatch(/^(TRANSCRIBING|READY|FAILED)$/);
  const [entry] = await owner.db.select().from(entries).where(eq(entries.id, entryId));
  return entry;
}

const assetsOf = (entryId: string) =>
  owner.db.select().from(mediaAssets).where(eq(mediaAssets.entryId, entryId));

/** Decrypts a stored asset to a file, as the stream endpoint does for playback. */
async function decrypt(userId: string, asset: typeof mediaAssets.$inferSelect) {
  const keys = await keyService.getUserKeys(userId);
  const object = await store.getObject(asset.storageKey);
  const file = join(scratch, `${asset.id}.out`);
  await pipeline(
    object?.body ?? [],
    createDecryptStream({ key: keys.media, assetId: asset.id }),
    createWriteStream(file),
  );
  return file;
}

function streamInfo(file: string, format: string) {
  const result = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-f',
      format,
      '-show_entries',
      'stream=codec_name,sample_rate,channels,width,height',
      '-of',
      'json',
      file,
    ],
    { encoding: 'utf8' },
  );
  return (JSON.parse(result.stdout) as { streams: Record<string, string | number>[] }).streams;
}

const workDirIsEmpty = async () => {
  expect(await readdir(tempRoot)).toEqual([]);
};

describe('process_media', () => {
  describe.each([['webm/opus'], ['ogg/opus'], ['m4a'], ['mp3'], ['wav']])('%s audio', (name) => {
    it('becomes encrypted 16 kHz mono Opus and moves on to transcription', async () => {
      const fixture = good[name] as Fixture;
      const sent = await submit(fixture);
      const entry = await finished(sent.entryId);
      expect(entry).toMatchObject({ status: 'TRANSCRIBING', failureCode: null });
      expect(entry?.durationSeconds).toBeGreaterThanOrEqual(2);

      const assets = await assetsOf(sent.entryId);
      expect(assets.map((a) => a.kind)).toEqual(['audio_normalized']);
      const [asset] = assets;
      expect(asset).toMatchObject({
        mime: 'audio/webm',
        encrypted: true,
        chunkSize: 65536,
        keyVersion: 1,
        storageKey: storageKeys.media(sent.userId, sent.entryId, 'audio.webm'),
      });

      // Plain mono Opus once decrypted.
      const [stream] = streamInfo(
        await decrypt(sent.userId, asset as typeof asset & object),
        'matroska',
      );
      // Opus streams always report 48 kHz; the encoder was fed 16 kHz mono.
      expect(stream).toMatchObject({ codec_name: 'opus', channels: 1 });
      expect(Math.abs((asset?.durationSeconds ?? 0) - fixture.seconds)).toBeLessThan(0.5);
    });
  });

  it('stores only ciphertext: no media signature, a Lifebook header', async () => {
    const sent = await submit(good.mp4 as Fixture);
    await finished(sent.entryId);
    const assets = await assetsOf(sent.entryId);
    expect(assets.map((a) => a.kind).sort()).toEqual(['audio_stt', 'thumbnail', 'video_720p']);

    for (const asset of assets) {
      const object = await store.getObjectRange(asset.storageKey, 0, 63);
      expect(object?.toString('latin1', 0, 4)).toBe('LBKM');
      const body = object?.subarray(29) ?? Buffer.alloc(0);
      expect(body.toString('latin1', 0, 4)).not.toBe('OggS');
      expect(body.toString('latin1', 4, 8)).not.toBe('ftyp');
      expect(body.readUInt32BE(0)).not.toBe(0x1a45dfa3);
      expect(await store.objectSize(asset.storageKey)).toBe(asset.sizeBytes);
    }
  });

  it.each([['mp4'], ['mov'], ['webm/vp8']])(
    '%s video becomes H.264 720p with sound, a speech track and a poster',
    async (name) => {
      const fixture = good[name] as Fixture;
      const sent = await submit(fixture);
      expect((await finished(sent.entryId))?.status).toBe('TRANSCRIBING');
      const byKind = Object.fromEntries((await assetsOf(sent.entryId)).map((a) => [a.kind, a]));
      expect(Object.keys(byKind).sort()).toEqual(['audio_stt', 'thumbnail', 'video_720p']);

      const video = streamInfo(await decrypt(sent.userId, byKind.video_720p as never), 'mov');
      expect(video.map((s) => s.codec_name).sort()).toEqual(['aac', 'h264']);
      const speech = streamInfo(await decrypt(sent.userId, byKind.audio_stt as never), 'matroska');
      expect(speech[0]).toMatchObject({ codec_name: 'opus', channels: 1 });
      const poster = streamInfo(await decrypt(sent.userId, byKind.thumbnail as never), 'image2');
      expect(poster[0]).toMatchObject({ codec_name: 'mjpeg' });
      expect(byKind.video_720p).toMatchObject({
        mime: 'video/mp4',
        width: 640 - (name === 'webm/vp8' ? 320 : 0),
        height: 360 - (name === 'webm/vp8' ? 180 : 0),
      });
      expect(byKind.thumbnail).toMatchObject({ mime: 'image/jpeg' });
    },
  );

  it('scales to 720p without distorting portrait or HD video', async () => {
    const hd = await submit(good.hd as Fixture);
    const portrait = await submit(good.portrait as Fixture);
    await finished(hd.entryId);
    await finished(portrait.entryId);
    const size = async (entryId: string) => {
      const [video] = (await assetsOf(entryId)).filter((a) => a.kind === 'video_720p');
      return [video?.width, video?.height];
    };
    expect(await size(hd.entryId)).toEqual([1280, 720]);
    expect(await size(portrait.entryId)).toEqual([360, 640]);
  });

  it('removes the raw upload, replaces its quota, keeps the verified hash and leaves no temp files', async () => {
    const sent = await submit(good['webm/opus'] as Fixture);
    await finished(sent.entryId);

    expect(await store.objectSize(sent.storageKey)).toBeNull();
    const assets = await assetsOf(sent.entryId);
    expect(assets.some((a) => a.kind === 'original_inbox')).toBe(false);
    const [user] = await owner.db.select().from(users).where(eq(users.id, sent.userId));
    expect(user?.storageUsedBytes).toBe(assets.reduce((sum, a) => sum + a.sizeBytes, 0));
    const [upload] = await owner.db.select().from(uploads).where(eq(uploads.entryId, sent.entryId));
    expect(upload?.sha256).toMatch(/^[0-9a-f]{64}$/);

    // The next step is queued and clients hear about each state.
    const events = await owner.db
      .select()
      .from(outbox)
      .where(eq(outbox.aggregateId, sent.entryId))
      .orderBy(outbox.id);
    expect(events.map((e) => [e.eventType, (e.payload as { status?: string }).status])).toEqual([
      ['entry.status_changed', 'PROCESSING_MEDIA'],
      ['entry.status_changed', 'TRANSCRIBING'],
      ['media.processed', undefined],
    ]);
    expect(events[2]?.payload).toMatchObject({ assetId: assets[0]?.id });
    await workDirIsEmpty();
  });

  it('redraws a photo without hidden data, is ready at once, then has its caption analysed', async () => {
    const photo = good.photo as Fixture;
    await appendFile(photo.file, 'SECRET-TRAILER');
    const sent = await submit(photo, { contentHash: 'caption' });
    expect(await finished(sent.entryId)).toMatchObject({ status: 'READY', durationSeconds: null });

    const [asset, ...others] = await assetsOf(sent.entryId);
    expect(others).toEqual([]);
    expect(asset).toMatchObject({
      kind: 'photo',
      mime: 'image/jpeg',
      encrypted: true,
      width: 2048,
      height: 1024,
    });
    const file = await decrypt(sent.userId, asset as typeof asset & object);
    const stored = (await readFile(file)).toString('latin1');
    expect(stored).not.toContain('SECRET-TRAILER');
    expect(stored).not.toContain('GPS');
    expect(await store.objectSize(sent.storageKey)).toBeNull();

    const events = await owner.db.select().from(outbox).where(eq(outbox.aggregateId, sent.entryId));
    expect(events.map((e) => e.eventType)).toContain('entry.text_changed');
    expect(events.map((e) => e.eventType)).not.toContain('media.processed');
  });

  it('skips speech recognition for diaries with AI turned off', async () => {
    const sent = await submit(good['m4a'] as Fixture, { aiEnabled: false });
    expect((await finished(sent.entryId))?.status).toBe('READY');
    const events = await owner.db.select().from(outbox).where(eq(outbox.aggregateId, sent.entryId));
    expect(events.map((e) => e.eventType)).not.toContain('media.processed');
  });

  it.each([
    ['noise'],
    ['program'],
    ['notes'],
    ['playlist'],
    ['cut'],
    ['video as photo'],
    ['huge photo'],
  ])('fails %s as MEDIA_INVALID, deletes it and frees the quota', async (name) => {
    const sent = await submit(bad[name] as Fixture);
    const entry = await finished(sent.entryId);
    expect(entry).toMatchObject({ status: 'FAILED', failureCode: 'MEDIA_INVALID' });

    // The file is discarded just after the entry is marked failed.
    await expect.poll(() => store.objectSize(sent.storageKey)).toBeNull();
    expect(await assetsOf(sent.entryId)).toEqual([]);
    const [user] = await owner.db.select().from(users).where(eq(users.id, sent.userId));
    expect(user?.storageUsedBytes).toBe(0);
    // Retrying cannot help, so there is exactly one attempt.
    const log = await owner.db.select().from(jobsLog).where(eq(jobsLog.entityId, sent.entryId));
    expect(log.map((l) => [l.attempt, l.status, l.errorCode])).toEqual([
      [1, 'failed', 'MEDIA_INVALID'],
    ]);
    await workDirIsEmpty();
  });

  it('rejects a recording over the length limit as MEDIA_TOO_LONG', async () => {
    const sent = await submit(makeTooLongAudio(scratch));
    expect(await finished(sent.entryId)).toMatchObject({
      status: 'FAILED',
      failureCode: 'MEDIA_TOO_LONG',
    });
    await expect.poll(() => store.objectSize(sent.storageKey)).toBeNull();
    await workDirIsEmpty();
  });

  it('holds guests of the demo to one minute, whatever length the client declared', async () => {
    const file = join(scratch, 'guest.wav');
    spawnSync('ffmpeg', [
      ...['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=duration=65'],
      ...['-ar', '8000', file],
    ]);
    const fixture: Fixture = { file, mime: 'audio/wav', type: 'audio', seconds: 65 };
    const guest = await finished((await submit(fixture, { isDemo: true })).entryId);
    expect(guest).toMatchObject({ status: 'FAILED', failureCode: 'MEDIA_TOO_LONG' });
    const account = await finished((await submit(fixture)).entryId);
    expect(account?.status).toBe('TRANSCRIBING');
  });

  it('keeps the upload when the failure may pass, so it can be retried', async () => {
    tools.ffprobe = '/nonexistent/ffprobe';
    try {
      const sent = await submit(good['webm/opus'] as Fixture);
      expect(await finished(sent.entryId)).toMatchObject({
        status: 'FAILED',
        failureCode: 'MEDIA_TOOL_UNAVAILABLE',
      });
      expect(await store.objectSize(sent.storageKey)).toBe(sent.size);
      expect(await assetsOf(sent.entryId)).toMatchObject([{ kind: 'original_inbox' }]);
      await workDirIsEmpty();
    } finally {
      tools.ffprobe = DEFAULT_TOOLS.ffprobe;
    }
  });
});
