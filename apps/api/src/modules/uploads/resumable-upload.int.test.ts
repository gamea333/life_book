import { randomUUID } from 'node:crypto';
import { createApiClient } from '@lifebook/api-client';
import { schema } from '@lifebook/db';
import { blobSource, uploadResumable, type UploadProgress } from '@lifebook/upload';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { PASSWORD, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const MiB = 1024 * 1024;

// The real HTTP server and storage, driven by the same client the apps use.
const { app, mailer, owner, services, close } = await createTestApp({
  database: await isolatedDatabase(),
  storageBucket: 'resumable-int-test',
});
afterAll(close);
const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });

describe('resumable upload client against the API and storage', () => {
  it('uploads 30 MB in parts, survives being killed midway, resumes and completes', async () => {
    const { email } = await signedInUser(app, mailer);
    const api = createApiClient({ baseUrl, client: 'android/1.0.0' });
    await api.auth.login({
      email,
      password: PASSWORD,
      device: { name: 'Pixel', platform: 'android' },
    });
    const diaryId = randomUUID();
    await api.diaries.put(diaryId, { name: 'Voice notes' });

    const bytes = new Uint8Array(30 * MiB).map((_, i) => i % 251);
    const file = new Blob([bytes], { type: 'audio/webm' });
    const request = {
      entryId: randomUUID(),
      diaryId,
      type: 'audio' as const,
      entryDate: '2026-12-01',
      recordedAt: new Date().toISOString(),
      tzOffsetMinutes: 0,
      mime: file.type,
      sizeBytes: file.size,
    };

    // First attempt: the app is killed after two of the four 8 MB parts.
    const killed = new AbortController();
    const firstPuts: string[] = [];
    await expect(
      uploadResumable({
        api: api.uploads,
        source: blobSource(file),
        start: { request },
        concurrency: 1,
        signal: killed.signal,
        fetch: (input, init) => {
          firstPuts.push(input instanceof Request ? input.url : input.toString());
          return fetch(input, init);
        },
        onProgress: ({ uploadedBytes }: UploadProgress) => {
          if (uploadedBytes >= 16 * MiB) killed.abort();
        },
      }),
    ).rejects.toThrow();
    expect(firstPuts).toHaveLength(2);

    // Restarted, the app sends the same request: only the missing parts go up.
    const resumedParts: number[] = [];
    const done = await uploadResumable({
      api: api.uploads,
      source: blobSource(file),
      start: { request },
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        resumedParts.push(Number(url.searchParams.get('partNumber')));
        return fetch(input, init);
      },
    });
    expect(resumedParts.sort()).toEqual([3, 4]);
    expect(done).toMatchObject({ status: 'completed', partCount: 4, sizeBytes: 30 * MiB });

    const key = `inbox/${(await api.me.get()).id}/${done.id}`;
    expect(await services.objectStore.objectSize(key)).toBe(30 * MiB);
    const [entry] = await owner.db
      .select()
      .from(schema.entries)
      .where(eq(schema.entries.id, request.entryId));
    expect(entry?.status).toBe('UPLOADED');
  });
});
