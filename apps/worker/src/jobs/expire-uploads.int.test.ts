import { createDatabase, schema, type DatabaseConnection } from '@lifebook/db';
import { cloneTestDatabase, startTestDatabase, type TestDatabase } from '@lifebook/db/testing';
import { ObjectStore, setUpBucket, storageKeys } from '@lifebook/storage';
import { startTestStorage, type TestStorage } from '@lifebook/storage/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expireUploads } from './expire-uploads';

const { diaries, entries, syncChanges, uploads, users } = schema;
const HOUR = 3_600_000;

let database: TestDatabase;
let storage: TestStorage;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let store: ObjectStore;

beforeAll(async () => {
  [database, storage] = await Promise.all([startTestDatabase(), startTestStorage()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 2 });
  store = new ObjectStore(storage.config('expire-uploads-test'));
  await setUpBucket(store, { allowedOrigins: ['http://localhost:3000'] });
});

afterAll(async () => {
  store.close();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), storage.stop()]);
});

/** A user with an audio entry whose upload started `ageHours` ago (expiring after 24 h). */
async function uploadStarted(ageHours: number) {
  const [user] = await owner.db
    .insert(users)
    .values({ email: `${crypto.randomUUID()}@test.dev`, displayName: 'Test' })
    .returning();
  const userId = user?.id ?? '';
  const [diary] = await owner.db
    .insert(diaries)
    .values({ userId, nameEnc: Buffer.from('not-real-ciphertext'), keyVersion: 1 })
    .returning();
  const [entry] = await owner.db
    .insert(entries)
    .values({
      userId,
      diaryId: diary?.id ?? '',
      type: 'audio',
      status: 'UPLOADING',
      entryDate: '2026-12-01',
      recordedAt: new Date(),
      tzOffsetMinutes: 0,
      keyVersion: 1,
    })
    .returning();
  const uploadId = crypto.randomUUID();
  const storageKey = storageKeys.inbox(userId, uploadId);
  const s3UploadId = await store.createMultipartUpload(storageKey, 'audio/webm');
  const url = await store.presignUploadPart(storageKey, s3UploadId, 1, 600);
  await fetch(url, { method: 'PUT', body: new Uint8Array(1024) });
  await owner.db.insert(uploads).values({
    id: uploadId,
    userId,
    entryId: entry?.id ?? '',
    storageKey,
    s3UploadId,
    mime: 'audio/webm',
    sizeBytes: 1024,
    partSize: 8 * 1024 * 1024,
    expiresAt: new Date(Date.now() + (24 - ageHours) * HOUR),
  });
  return { userId, entryId: entry?.id ?? '', uploadId, storageKey, s3UploadId };
}

describe('expireUploads', () => {
  it('aborts expired uploads in storage and marks their entries failed, as the app role', async () => {
    const stale = await uploadStarted(25);
    const fresh = await uploadStarted(2);

    expect(await expireUploads(app.db, store)).toEqual({ users: 1, uploads: 1 });

    expect(await store.listParts(stale.storageKey, stale.s3UploadId)).toBeNull();
    const [upload] = await owner.db.select().from(uploads).where(eq(uploads.id, stale.uploadId));
    expect(upload?.status).toBe('expired');
    const [entry] = await owner.db.select().from(entries).where(eq(entries.id, stale.entryId));
    expect(entry).toMatchObject({ status: 'FAILED', failureCode: 'UPLOAD_EXPIRED' });
    expect(await owner.db.$count(syncChanges, eq(syncChanges.entityId, stale.entryId))).toBe(1);

    // Still within its day: untouched.
    expect(await store.listParts(fresh.storageKey, fresh.s3UploadId)).toHaveLength(1);
    const [freshUpload] = await owner.db
      .select()
      .from(uploads)
      .where(eq(uploads.id, fresh.uploadId));
    expect(freshUpload?.status).toBe('initiated');

    // Re-running finds nothing more to do.
    expect(await expireUploads(app.db, store)).toEqual({ users: 0, uploads: 0 });
  });
});
