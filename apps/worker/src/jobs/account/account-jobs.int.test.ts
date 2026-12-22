import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import {
  createDecryptStream,
  createEncryptStream,
  DIARY_FIELDS,
  ENTRY_FIELDS,
  generateKey,
  INSIGHT_FIELDS,
  KeyService,
  Keyring,
  SUMMARY_FIELDS,
  TRANSCRIPT_FIELDS,
  UserCipher,
  UserKeyNotFoundError,
} from '@lifebook/crypto';
import { createDatabase, createUserKeyLoader, schema, type DatabaseConnection } from '@lifebook/db';
import { cloneTestDatabase, startTestDatabase, type TestDatabase } from '@lifebook/db/testing';
import type { AccountJobData } from '@lifebook/jobs';
import { createLogger } from '@lifebook/observability';
import { ObjectStore, setUpBucket, storageKeys } from '@lifebook/storage';
import { startTestStorage, type TestStorage } from '@lifebook/storage/testing';
import type { Job } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import yauzl from 'yauzl';
import { DeleteAccountProcessor } from './delete-account';
import { expireDemos } from './expire-demos';
import { expireExports } from './expire-exports';
import { ExportAccountProcessor } from './export-account';

const {
  auditLog,
  diaries,
  entries,
  entryInsights,
  exports,
  mediaAssets,
  outbox,
  summaries,
  transcripts,
  userKeys,
  users,
} = schema;

let database: TestDatabase;
let storage: TestStorage;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let store: ObjectStore;
let keyring: Keyring;
let keyService: KeyService;
let tempRoot: string;
const logger = createLogger({ service: 'worker-test', level: 'silent' });

beforeAll(async () => {
  [database, storage] = await Promise.all([startTestDatabase(), startTestStorage()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  store = new ObjectStore(storage.config('account-jobs-test'));
  await setUpBucket(store, { allowedOrigins: ['http://localhost:3000'] });
  keyring = new Keyring(new Map([[1, generateKey()]]), 1);
  keyService = new KeyService({ keyring, loadUserKey: createUserKeyLoader(app.db) });
  tempRoot = await mkdtemp(join(tmpdir(), 'lifebook-export-'));
}, 240_000);

afterAll(async () => {
  // Set only if beforeAll got that far (a container can fail to start).
  const started = { database, storage, owner, app, store, tempRoot } as Partial<{
    database: TestDatabase;
    storage: TestStorage;
    owner: DatabaseConnection;
    app: DatabaseConnection;
    store: ObjectStore;
    tempRoot: string;
  }>;
  started.store?.close();
  await Promise.all([started.owner?.close(), started.app?.close()]);
  await Promise.all([started.database?.stop(), started.storage?.stop()]);
  if (started.tempRoot) await rm(started.tempRoot, { recursive: true, force: true });
});

/** Runs a processor as the queue worker would, for one attempt. */
function runJob(processor: { run: (job: Job) => Promise<unknown> }, data: AccountJobData) {
  return processor.run({
    id: randomUUID(),
    data,
    attemptsMade: 0,
    opts: { attempts: 1 },
  } as unknown as Job);
}

const doc = (text: string) =>
  JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

/**
 * A user with real encrypted data: a diary with a text entry, a voice entry (transcript,
 * insight, stored recording) and a daily summary; a deleted entry; and a locked diary with a
 * client-sealed entry.
 */
async function seededUser() {
  const [user] = await owner.db
    .insert(users)
    .values({ email: `${randomUUID()}@test.dev`, displayName: 'Ada Export', status: 'active' })
    .returning();
  if (!user) throw new Error('no user');
  const userId = user.id;
  const { stored, keys } = keyService.createUserKey(userId);
  await owner.db.insert(userKeys).values({ userId, ...stored });
  const cipher = new UserCipher(userId, keys);

  const diaryId = randomUUID();
  await owner.db.insert(diaries).values({
    id: diaryId,
    userId,
    nameEnc: cipher.encrypt(DIARY_FIELDS.name, diaryId, 'Morning pages'),
    keyVersion: 1,
  });
  const entry = (id: string, values: Partial<typeof entries.$inferInsert>) =>
    owner.db.insert(entries).values({
      id,
      userId,
      diaryId,
      type: 'text',
      status: 'READY',
      entryDate: '2026-12-10',
      recordedAt: new Date('2026-12-10T03:30:00Z'),
      tzOffsetMinutes: 330,
      keyVersion: 1,
      ...values,
    });

  const textId = randomUUID();
  await entry(textId, {
    titleEnc: cipher.encrypt(ENTRY_FIELDS.title, textId, 'Lighthouse walk'),
    contentEnc: cipher.encrypt(ENTRY_FIELDS.content, textId, doc('Walked to the old lighthouse.')),
  });

  const voiceId = randomUUID();
  await entry(voiceId, { type: 'audio', durationSeconds: 4 });
  await owner.db.insert(transcripts).values({
    entryId: voiceId,
    userId,
    textEnc: cipher.encrypt(TRANSCRIPT_FIELDS.text, voiceId, 'The harbour café was busy.'),
    segmentsEnc: cipher.encrypt(
      TRANSCRIPT_FIELDS.segments,
      voiceId,
      JSON.stringify([{ start: 0, end: 4, text: 'The harbour café was busy.' }]),
    ),
    provider: 'fake',
    model: 'fake',
    keyVersion: 1,
  });
  await owner.db.insert(entryInsights).values({
    entryId: voiceId,
    userId,
    summaryEnc: cipher.encrypt(INSIGHT_FIELDS.summary, voiceId, 'A busy café by the harbour.'),
    eventsEnc: cipher.encrypt(INSIGHT_FIELDS.events, voiceId, '[]'),
    entitiesEnc: cipher.encrypt(
      INSIGHT_FIELDS.entities,
      voiceId,
      '{"people":[],"places":["harbour"]}',
    ),
    tags: ['cafe'],
    moodScore: 1,
    moodLabel: 'good',
    keyVersion: 1,
  });
  const recording = randomBytes(150_000);
  const assetId = randomUUID();
  const storageKey = storageKeys.media(userId, voiceId, `audio_normalized-${assetId}`);
  await store.putStream(
    storageKey,
    Readable.from([recording]).pipe(
      createEncryptStream({ key: keys.media, assetId, plaintextSize: recording.length }),
    ),
    'application/octet-stream',
  );
  await owner.db.insert(mediaAssets).values({
    id: assetId,
    entryId: voiceId,
    userId,
    kind: 'audio_normalized',
    storageKey,
    mime: 'audio/mp4',
    sizeBytes: recording.length,
    encrypted: true,
    chunkSize: 64 * 1024,
    keyVersion: 1,
  });

  const summaryId = randomUUID();
  await owner.db.insert(summaries).values({
    id: summaryId,
    userId,
    diaryId,
    period: 'day',
    periodStart: '2026-12-10',
    periodEnd: '2026-12-10',
    contentEnc: cipher.encrypt(
      SUMMARY_FIELDS.content,
      summaryId,
      JSON.stringify({ period: 'day', summary: 'A walk and a café.', highlights: [], mood: 1 }),
    ),
    stale: false,
    keyVersion: 1,
    generatedAt: new Date(),
  });

  const deletedId = randomUUID();
  await entry(deletedId, {
    contentEnc: cipher.encrypt(ENTRY_FIELDS.content, deletedId, doc('Thrown away draft')),
    deletedAt: new Date(),
  });

  const lockedDiaryId = randomUUID();
  await owner.db.insert(diaries).values({
    id: lockedDiaryId,
    userId,
    nameEnc: cipher.encrypt(DIARY_FIELDS.name, lockedDiaryId, 'Private'),
    keyVersion: 1,
    aiEnabled: false,
    locked: true,
    lockSalt: randomBytes(16),
    lockKdfParams: { algorithm: 'argon2id', opsLimit: 3, memLimit: 64 * 1024 * 1024 },
    lockVerifier: randomBytes(40),
  });
  const sealed = randomBytes(64);
  const lockedId = randomUUID();
  await owner.db.insert(entries).values({
    id: lockedId,
    userId,
    diaryId: lockedDiaryId,
    type: 'text',
    status: 'LOCKED',
    entryDate: '2026-12-11',
    recordedAt: new Date('2026-12-11T10:00:00Z'),
    tzOffsetMinutes: 0,
    keyVersion: 1,
    lockedContent: sealed,
  });

  return { userId, keys, textId, voiceId, deletedId, lockedId, recording, sealed, storageKey };
}

async function requestExport(userId: string) {
  const [row] = await owner.db.insert(exports).values({ userId }).returning();
  if (!row) throw new Error('no export');
  return row.id;
}

/** File name → contents of a ZIP. */
async function unzip(zip: Buffer): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const archive = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (err, opened) => {
      if (err) reject(err);
      else resolve(opened);
    });
  });
  await new Promise<void>((resolve, reject) => {
    archive.on('entry', (entry: yauzl.Entry) => {
      archive.openReadStream(entry, (err, stream) => {
        if (err) {
          reject(err);
          return;
        }
        buffer(stream).then((bytes) => {
          files.set(entry.fileName, bytes);
          archive.readEntry();
        }, reject);
      });
    });
    archive.on('end', resolve);
    archive.on('error', reject);
    archive.readEntry();
  });
  return files;
}

interface ExportJson {
  account: { email: string; displayName: string };
  diaries: { id: string; name: string; locked: boolean; lock: { salt: string } | null }[];
  entries: {
    id: string;
    title: string | null;
    content: unknown;
    lockedContent: string | null;
    transcript: { text: string } | null;
    insight: { summary: string; tags: string[] } | null;
    files: string[];
  }[];
  summaries: { content: { summary: string } }[];
}

describe('export_account', () => {
  it('stores an encrypted ZIP holding every entry, transcript, summary and recording', async () => {
    const user = await seededUser();
    const exportId = await requestExport(user.userId);
    const processor = new ExportAccountProcessor(
      { db: app.db, logger },
      { store, keys: keyService, tempRoot },
    );

    expect(await runJob(processor, { userId: user.userId, exportId })).toBe('completed');

    const [row] = await owner.db.select().from(exports).where(eq(exports.id, exportId));
    expect(row).toMatchObject({
      status: 'ready',
      storageKey: storageKeys.export(user.userId, exportId),
    });
    expect(row?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);

    // Stored encrypted: no diary text in the object as stored.
    const object = await store.getObject(row?.storageKey ?? '');
    const sealed = await buffer(object?.body ?? Readable.from([]));
    expect(sealed.includes('lighthouse')).toBe(false);
    const zip = await buffer(
      Readable.from([sealed]).pipe(
        createDecryptStream({ key: user.keys.media, assetId: exportId }),
      ),
    );
    expect(zip.length).toBe(row?.sizeBytes);

    const files = await unzip(zip);
    const data = JSON.parse(files.get('lifebook.json')?.toString() ?? '{}') as ExportJson;
    expect(data.account).toMatchObject({ displayName: 'Ada Export' });
    expect(data.diaries.map((d) => d.name)).toEqual(['Morning pages', 'Private']);
    expect(data.diaries[1]?.lock?.salt).toBeTypeOf('string');

    const byId = new Map(data.entries.map((e) => [e.id, e]));
    expect(byId.has(user.deletedId)).toBe(false);
    expect(byId.get(user.textId)).toMatchObject({ title: 'Lighthouse walk' });
    expect(JSON.stringify(byId.get(user.textId)?.content)).toContain(
      'Walked to the old lighthouse.',
    );
    const voice = byId.get(user.voiceId);
    expect(voice?.transcript?.text).toBe('The harbour café was busy.');
    expect(voice?.insight).toMatchObject({
      summary: 'A busy café by the harbour.',
      tags: ['cafe'],
    });
    expect(byId.get(user.lockedId)?.lockedContent).toBe(user.sealed.toString('base64'));
    expect(data.summaries[0]?.content.summary).toBe('A walk and a café.');

    // The recording, decrypted, byte for byte.
    const [mediaFile] = voice?.files ?? [];
    expect(mediaFile).toMatch(/^media\/01-Morning-pages\/2026-12-10\/.+-audio_normalized\.m4a$/);
    expect(files.get(mediaFile ?? '')?.equals(user.recording)).toBe(true);

    // A Markdown page per diary and day, with the day's summary and local times.
    const day = files.get('days/01-Morning-pages/2026-12-10.md')?.toString() ?? '';
    expect(day).toContain('# Morning pages — 2026-12-10');
    expect(day).toContain('> A walk and a café.');
    expect(day).toContain('## 09:00 · Lighthouse walk');
    expect(day).toContain('The harbour café was busy.');
    expect(day).not.toContain('Thrown away draft');
    expect(files.get('days/02-Private/2026-12-11.md')?.toString()).toContain(
      'Encrypted with the diary passphrase',
    );
    expect(files.has('README.txt')).toBe(true);

    const events = await owner.db
      .select()
      .from(outbox)
      .where(and(eq(outbox.aggregateId, exportId), eq(outbox.eventType, 'account.export_ready')));
    expect(events).toHaveLength(1);

    // A repeated job finds nothing left to do.
    expect(await runJob(processor, { userId: user.userId, exportId })).toBe('skipped');
  });

  it('deletes the file and marks the export expired after 24 hours', async () => {
    const user = await seededUser();
    const exportId = await requestExport(user.userId);
    const processor = new ExportAccountProcessor(
      { db: app.db, logger },
      { store, keys: keyService, tempRoot },
    );
    await runJob(processor, { userId: user.userId, exportId });
    const key = storageKeys.export(user.userId, exportId);
    expect(await store.objectSize(key)).not.toBeNull();

    // Still inside its 24 hours; then past them (exports of earlier tests expire too).
    expect(await expireExports(app.db, store)).toEqual({ users: 0, exports: 0 });
    const later = new Date(Date.now() + 25 * 3_600_000);
    expect((await expireExports(app.db, store, { now: later })).exports).toBeGreaterThanOrEqual(1);

    expect(await store.objectSize(key)).toBeNull();
    const [row] = await owner.db.select().from(exports).where(eq(exports.id, exportId));
    expect(row).toMatchObject({ status: 'expired', storageKey: null });
  });
});

describe('delete_account', () => {
  /** Tables holding user data, found from the schema so new ones are checked too. */
  async function userTables(): Promise<string[]> {
    const { rows } = await owner.db.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'user_id'
        AND table_name NOT IN ('ai_usage', 'audit_log', 'jobs_log', 'outbox')`);
    return rows.map((r) => r.table_name);
  }

  async function rowsOf(userId: string): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const table of await userTables()) {
      const { rows } = await owner.db.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE user_id = ${userId}`,
      );
      counts[table] = rows[0]?.n ?? -1;
    }
    const [user] = await owner.db.select().from(users).where(eq(users.id, userId));
    counts.users = user ? 1 : 0;
    return counts;
  }

  async function objectsOf(userId: string): Promise<string[]> {
    const keys: string[] = [];
    for (const prefix of storageKeys.userPrefixes(userId)) {
      for await (const key of store.listKeys(prefix)) keys.push(key);
    }
    return keys;
  }

  it('makes data unreadable at once, then leaves no rows or files behind', async () => {
    const user = await seededUser();
    const other = await seededUser();
    const exportId = await requestExport(user.userId);
    await runJob(
      new ExportAccountProcessor({ db: app.db, logger }, { store, keys: keyService, tempRoot }),
      { userId: user.userId, exportId },
    );
    await owner.db.insert(auditLog).values({
      userId: user.userId,
      actor: 'user',
      action: 'login',
      ip: '203.0.113.7',
      userAgent: 'Firefox',
    });
    expect(await objectsOf(user.userId)).toHaveLength(2);

    // What POST /account/delete does in its transaction (tested in the API).
    await owner.db
      .update(users)
      .set({ status: 'deleting', deletedAt: new Date() })
      .where(eq(users.id, user.userId));
    await owner.db.delete(userKeys).where(eq(userKeys.userId, user.userId));

    // Crypto-shredded: a process without the key cached can no longer decrypt anything.
    const freshKeys = new KeyService({ keyring, loadUserKey: createUserKeyLoader(app.db) });
    await expect(freshKeys.getUserKeys(user.userId)).rejects.toBeInstanceOf(UserKeyNotFoundError);

    const processor = new DeleteAccountProcessor({ db: app.db, logger }, store);
    expect(await runJob(processor, { userId: user.userId })).toBe('completed');

    const remaining = await rowsOf(user.userId);
    expect(Object.entries(remaining).filter(([, n]) => n !== 0)).toEqual([]);
    expect(await objectsOf(user.userId)).toEqual([]);
    const audit = await owner.db.select().from(auditLog).where(eq(auditLog.userId, user.userId));
    expect(audit.length).toBeGreaterThan(0);
    expect(audit.every((a) => a.ip === null && a.userAgent === null)).toBe(true);
    const [purged] = await owner.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'account_purged'));
    expect(purged).toMatchObject({ userId: null, ip: null });

    // Repeating is harmless, and another user's data is untouched.
    expect(await runJob(processor, { userId: user.userId })).toBe('skipped');
    expect((await rowsOf(other.userId)).entries).toBe(4);
    expect(await objectsOf(other.userId)).toHaveLength(1);
  });

  it('never purges an account that is not being deleted', async () => {
    const user = await seededUser();
    const processor = new DeleteAccountProcessor({ db: app.db, logger }, store);
    expect(await runJob(processor, { userId: user.userId })).toBe('skipped');
    expect((await rowsOf(user.userId)).users).toBe(1);
    expect(await objectsOf(user.userId)).toHaveLength(1);
  });
});

describe('expire_demos', () => {
  it('starts deleting guests whose day is over, and nobody else', async () => {
    const hour = 3_600_000;
    const seeded = await Promise.all([seededUser(), seededUser(), seededUser()]);
    const [over, running, account] = seeded.map((s) => s.userId) as [string, string, string];
    const guest = (userId: string, endsInMs: number) =>
      owner.db
        .update(users)
        .set({ isDemo: true, demoExpiresAt: new Date(Date.now() + endsInMs) })
        .where(eq(users.id, userId));
    await guest(over, -hour);
    await guest(running, hour);

    expect(await expireDemos(app.db)).toEqual({ users: 1 });
    expect(await expireDemos(app.db)).toEqual({ users: 0 });

    const statusOf = async (userId: string) =>
      (await owner.db.select().from(users).where(eq(users.id, userId)))[0]?.status;
    expect(await statusOf(over)).toBe('deleting');
    expect(await statusOf(running)).toBe('active');
    expect(await statusOf(account)).toBe('active');
    expect(await owner.db.select().from(userKeys).where(eq(userKeys.userId, over))).toEqual([]);
    const requested = await owner.db
      .select()
      .from(outbox)
      .where(and(eq(outbox.aggregateId, over), eq(outbox.eventType, 'account.deletion_requested')));
    expect(requested).toHaveLength(1);

    // The queued job then removes the rows and files.
    const deletion = new DeleteAccountProcessor({ db: app.db, logger }, store);
    expect(await runJob(deletion, { userId: over })).toBe('completed');
    expect(await statusOf(over)).toBeUndefined();
  });
});
