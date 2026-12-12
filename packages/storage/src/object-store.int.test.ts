import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setUpBucket } from './bucket-setup';
import { ObjectStore } from './object-store';
import { startTestStorage, type TestStorage } from './testing';

const ORIGIN = 'http://localhost:3000';
const MiB = 1024 * 1024;

let storage: TestStorage;
let store: ObjectStore;

beforeAll(async () => {
  storage = await startTestStorage();
  store = new ObjectStore(storage.config('object-store-test'));
  await setUpBucket(store, { allowedOrigins: [ORIGIN] });
  // Re-running setup is safe.
  await setUpBucket(store, { allowedOrigins: [ORIGIN] });
}, 180_000);

afterAll(async () => {
  store.close();
  await storage.stop();
});

const putPart = async (url: string, bytes: Uint8Array) =>
  fetch(url, { method: 'PUT', body: bytes, headers: { origin: ORIGIN } });

describe('ObjectStore', () => {
  it('uploads parts through presigned URLs and completes them', async () => {
    const key = 'inbox/user-1/upload-1';
    const uploadId = await store.createMultipartUpload(key, 'audio/webm');
    const sizes = [5 * MiB, 5 * MiB, 1234];

    for (const [i, size] of sizes.entries()) {
      const url = await store.presignUploadPart(key, uploadId, i + 1, 600);
      const res = await putPart(url, new Uint8Array(size).fill(i));
      expect(res.status).toBe(200);
      // Browsers can only read the ETag because CORS exposes it.
      expect(res.headers.get('access-control-expose-headers')).toMatch(/etag/i);
      expect(res.headers.get('etag')).toBeTruthy();
    }

    const parts = await store.listParts(key, uploadId);
    expect(parts?.map((p) => [p.partNumber, p.sizeBytes])).toEqual(
      sizes.map((size, i) => [i + 1, size]),
    );
    await store.completeMultipartUpload(key, uploadId, parts ?? []);
    expect(await store.objectSize(key)).toBe(10 * MiB + 1234);
    expect(await store.listParts(key, uploadId)).toBeNull();

    await store.deleteObject(key);
    expect(await store.objectSize(key)).toBeNull();
  });

  it('aborts uploads idempotently', async () => {
    const key = 'inbox/user-1/upload-2';
    const uploadId = await store.createMultipartUpload(key, 'video/mp4');
    await putPart(await store.presignUploadPart(key, uploadId, 1, 600), new Uint8Array(10));
    await store.abortMultipartUpload(key, uploadId);
    await store.abortMultipartUpload(key, uploadId);
    expect(await store.listParts(key, uploadId)).toBeNull();
  });

  it('allows browser uploads only from the configured origin', async () => {
    const url = await store.presignUploadPart('inbox/x', 'id', 1, 600);
    const preflight = (origin: string) =>
      fetch(url, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'PUT' },
      });
    const allowed = await preflight(ORIGIN);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const denied = await preflight('https://evil.example');
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('rejects expired part URLs', async () => {
    const key = 'inbox/user-1/upload-3';
    const uploadId = await store.createMultipartUpload(key, 'audio/mpeg');
    const url = await store.presignUploadPart(key, uploadId, 1, 1);
    await new Promise((resolve) => setTimeout(resolve, 2100));
    expect((await putPart(url, new Uint8Array(10))).status).toBe(403);
    await store.abortMultipartUpload(key, uploadId);
  });

  it('stores a stream, reads it back whole and by range', async () => {
    const key = 'media/user-1/entry-1/stream-test';
    const bytes = randomBytes(9 * MiB + 77);
    await store.putStream(
      key,
      Readable.from([bytes.subarray(0, 4 * MiB), bytes.subarray(4 * MiB)]),
      'application/octet-stream',
    );

    expect(await store.objectSize(key)).toBe(bytes.length);
    const object = await store.getObject(key);
    expect(object?.sizeBytes).toBe(bytes.length);
    const hash = createHash('sha256');
    for await (const chunk of object?.body ?? []) hash.update(chunk as Buffer);
    expect(hash.digest('hex')).toBe(createHash('sha256').update(bytes).digest('hex'));

    expect(await store.getObjectRange(key, 0, 28)).toEqual(bytes.subarray(0, 29));
    expect(await store.getObjectRange(key, 5 * MiB, 5 * MiB + 99)).toEqual(
      bytes.subarray(5 * MiB, 5 * MiB + 100),
    );
    expect(await store.getObjectRange('media/nothing', 0, 9)).toBeNull();
    expect(await store.getObject('media/nothing')).toBeNull();
  });

  it('answers readiness checks', async () => {
    await expect(store.ping()).resolves.toBeUndefined();
    const missing = new ObjectStore(storage.config('no-such-bucket'));
    await expect(missing.ping()).rejects.toThrow();
    missing.close();
  });
});
