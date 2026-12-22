import { randomUUID } from 'node:crypto';
import { schema } from '@lifebook/db';
import type {
  CreateUploadRequest,
  EntryResponse,
  PartUrlsResponse,
  Problem,
  UploadResponse,
} from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const MiB = 1024 * 1024;
const PART = 5 * MiB;

const { app, mailer, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
  storageBucket: 'uploads-int-test',
  config: { UPLOAD_PART_SIZE_MB: '5', USER_STORAGE_QUOTA_MB: '40' },
});
afterAll(close);

const { mediaAssets, outbox, uploads, users } = schema;

async function userWithDiary(options?: { verify: boolean }) {
  const { session } = await signedInUser(app, mailer, options);
  const token = session.accessToken;
  const diary = await createDiary(app, token);
  return { token, diary, userId: session.user.id };
}

const uploadBody = (diaryId: string, overrides: Partial<CreateUploadRequest> = {}) => ({
  entryId: randomUUID(),
  diaryId,
  type: 'audio' as const,
  entryDate: '2026-12-01',
  recordedAt: '2026-12-01T08:30:00+05:30',
  tzOffsetMinutes: 330,
  title: 'Morning voice note',
  mime: 'audio/webm;codecs=opus',
  sizeBytes: 2 * PART + 1234,
  durationSeconds: 300,
  ...overrides,
});

const init = (token: string, body: object) =>
  app.inject({ method: 'POST', url: '/v1/uploads', headers: bearer(token), payload: body });
const getUpload = (token: string, id: string) =>
  app.inject({ method: 'GET', url: `/v1/uploads/${id}`, headers: bearer(token) });
const complete = (token: string, id: string) =>
  app.inject({ method: 'POST', url: `/v1/uploads/${id}/complete`, headers: bearer(token) });
const abort = (token: string, id: string) =>
  app.inject({ method: 'DELETE', url: `/v1/uploads/${id}`, headers: bearer(token) });
const entry = async (token: string, id: string) =>
  (
    await app.inject({ method: 'GET', url: `/v1/entries/${id}`, headers: bearer(token) })
  ).json<EntryResponse>();

/** The bytes of part `n` of a file of `size` bytes, as a client would slice them. */
const partBytes = (size: number, n: number) =>
  new Uint8Array(Math.min(PART, size - (n - 1) * PART)).fill(n);

async function putPart(upload: UploadResponse, n: number, bytes = partBytes(upload.sizeBytes, n)) {
  const url = upload.partUrls.find((p) => p.partNumber === n)?.url;
  if (!url) throw new Error(`No URL for part ${String(n)}`);
  const res = await fetch(url, { method: 'PUT', body: bytes });
  expect(res.status).toBe(200);
}

async function startUpload(token: string, diaryId: string, overrides = {}) {
  const res = await init(token, uploadBody(diaryId, overrides));
  expect(res.statusCode).toBe(201);
  return res.json<UploadResponse>();
}

describe('uploads', () => {
  it('takes a photo with a caption, which can be edited while the photo is processed', async () => {
    const { token, diary } = await userWithDiary();
    const body = {
      ...uploadBody(diary.id),
      title: undefined,
      durationSeconds: undefined,
      type: 'image',
      mime: 'image/jpeg',
      sizeBytes: 1234,
      caption: 'Sunset at the ghat\nWith Asha',
    };
    const res = await init(token, body);
    expect(res.statusCode).toBe(201);
    const upload = res.json<UploadResponse>();
    const created = await entry(token, body.entryId);
    expect(created).toMatchObject({ type: 'image', status: 'UPLOADING', wordCount: 6 });
    expect(JSON.stringify(created.content)).toContain('Sunset at the ghat');

    await putPart(upload, 1);
    expect((await complete(token, upload.id)).statusCode).toBe(202);
    const edited = await app.inject({
      method: 'PUT',
      url: `/v1/entries/${body.entryId}`,
      headers: bearer(token),
      payload: {
        diaryId: diary.id,
        type: 'text',
        entryDate: body.entryDate,
        recordedAt: body.recordedAt,
        tzOffsetMinutes: 330,
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Better words' }] }],
        },
        version: created.version,
      },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json<EntryResponse>()).toMatchObject({
      type: 'image',
      status: 'UPLOADED',
      wordCount: 2,
    });
  });

  it('refuses photos in other formats or too large, and captions on recordings', async () => {
    const { token, diary } = await userWithDiary();
    const code = async (overrides: object) =>
      (await init(token, { ...uploadBody(diary.id), ...overrides })).json<Problem>().code;
    const photo = { type: 'image', mime: 'image/jpeg', sizeBytes: 1000 };
    expect(await code({ ...photo, mime: 'image/png' })).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(await code({ ...photo, sizeBytes: 11 * MiB })).toBe('UPLOAD_TOO_LARGE');
    expect(await code({ caption: 'Not a photo' })).toBe('VALIDATION_FAILED');
  });

  it('uploads a voice entry in parts and hands it to processing', async () => {
    const { token, diary, userId } = await userWithDiary();
    const body = uploadBody(diary.id);
    const res = await init(token, body);
    expect(res.statusCode).toBe(201);
    const upload = res.json<UploadResponse>();
    expect(upload).toMatchObject({
      entryId: body.entryId,
      status: 'initiated',
      mime: 'audio/webm',
      sizeBytes: body.sizeBytes,
      partSize: PART,
      partCount: 3,
      uploadedParts: [],
    });
    expect(upload.partUrls.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(await entry(token, body.entryId)).toMatchObject({
      type: 'audio',
      status: 'UPLOADING',
      title: 'Morning voice note',
      durationSeconds: 300,
      entryDate: '2026-12-01',
    });

    for (const n of [1, 2, 3]) await putPart(upload, n);
    const done = await complete(token, upload.id);
    expect(done.statusCode).toBe(202);
    expect(done.json<UploadResponse>()).toMatchObject({ status: 'completed', partUrls: [] });
    expect((await entry(token, body.entryId)).status).toBe('UPLOADED');

    const [asset] = await owner.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.entryId, body.entryId));
    expect(asset).toMatchObject({
      kind: 'original_inbox',
      storageKey: `inbox/${userId}/${upload.id}`,
      sizeBytes: body.sizeBytes,
      encrypted: false,
    });
    const [user] = await owner.db.select().from(users).where(eq(users.id, userId));
    expect(user?.storageUsedBytes).toBe(body.sizeBytes);
    const events = await owner.db
      .select()
      .from(outbox)
      .where(eq(outbox.aggregateId, body.entryId))
      .orderBy(outbox.id);
    expect(events.map((e) => [e.eventType, e.payload])).toEqual([
      [
        'entry.status_changed',
        {
          entryId: body.entryId,
          userId,
          diaryId: diary.id,
          status: 'UPLOADED',
          failureCode: null,
        },
      ],
      ['media.uploaded', { entryId: body.entryId, userId, uploadId: upload.id }],
    ]);

    // Completing again (a retry after a lost response) changes nothing.
    const again = await complete(token, upload.id);
    expect(again.statusCode).toBe(202);
    const [userAfter] = await owner.db.select().from(users).where(eq(users.id, userId));
    expect(userAfter?.storageUsedBytes).toBe(body.sizeBytes);

    const reinit = await init(token, body);
    expect(reinit.statusCode).toBe(400);
  });

  it('resumes an interrupted upload from the parts already stored', async () => {
    const { token, diary } = await userWithDiary();
    const body = uploadBody(diary.id);
    const first = (await init(token, body)).json<UploadResponse>();
    await putPart(first, 1);
    await putPart(first, 3);

    // The app restarts and starts the same upload again: it gets the same upload back.
    const resumed = await init(token, body);
    expect(resumed.statusCode).toBe(200);
    const state = resumed.json<UploadResponse>();
    expect(state.id).toBe(first.id);
    expect(state.uploadedParts).toEqual([
      { partNumber: 1, sizeBytes: PART },
      { partNumber: 3, sizeBytes: 1234 },
    ]);
    expect(state.partUrls.map((p) => p.partNumber)).toEqual([2]);

    const viaGet = (await getUpload(token, first.id)).json<UploadResponse>();
    expect(viaGet.partUrls.map((p) => p.partNumber)).toEqual([2]);

    await putPart(state, 2);
    expect((await complete(token, first.id)).statusCode).toBe(202);
  });

  it('refuses to complete while parts are missing or the wrong size', async () => {
    const { token, diary } = await userWithDiary();
    const upload = await startUpload(token, diary.id);
    await putPart(upload, 1);
    await putPart(upload, 2, new Uint8Array(PART - 1));

    const res = await complete(token, upload.id);
    expect(res.statusCode).toBe(400);
    const problem = res.json<Problem>();
    expect(problem.code).toBe('UPLOAD_INCOMPLETE');
    expect(problem.detail).toContain('missing parts 3');
    expect(problem.detail).toContain('part 2 is');

    // Re-uploading a part replaces it.
    await putPart(upload, 2);
    await putPart(upload, 3);
    expect((await complete(token, upload.id)).statusCode).toBe(202);
  });

  it('checks format, size, duration, quota and email verification at the start', async () => {
    const { token, diary } = await userWithDiary();
    const code = async (overrides: Partial<CreateUploadRequest>) =>
      (await init(token, uploadBody(diary.id, overrides))).json<Problem>().code;

    expect(await code({ mime: 'application/x-msdownload' })).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(await code({ mime: 'video/mp4' })).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(await code({ sizeBytes: 201 * MiB })).toBe('UPLOAD_TOO_LARGE');
    expect(await code({ type: 'video', mime: 'video/mp4', durationSeconds: 11 * 60 })).toBe(
      'MEDIA_TOO_LONG',
    );

    // 40 MB quota: uploads in progress count against it.
    await startUpload(token, diary.id, { sizeBytes: 30 * MiB });
    const over = await init(token, uploadBody(diary.id, { sizeBytes: 15 * MiB }));
    expect(over.statusCode).toBe(429);
    expect(over.json<Problem>().code).toBe('STORAGE_QUOTA_EXCEEDED');

    const unverified = await userWithDiary({ verify: false });
    const res = await init(unverified.token, uploadBody(unverified.diary.id));
    expect(res.statusCode).toBe(403);
    expect(res.json<Problem>().code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('hands out fresh part URLs and keeps uploads private to their owner', async () => {
    const { token, diary } = await userWithDiary();
    const upload = await startUpload(token, diary.id);
    const parts = await app.inject({
      method: 'POST',
      url: `/v1/uploads/${upload.id}/parts`,
      headers: bearer(token),
      payload: { partNumbers: [2, 2, 3] },
    });
    expect(parts.statusCode).toBe(200);
    expect(parts.json<PartUrlsResponse>().partUrls.map((p) => p.partNumber)).toEqual([2, 3]);

    const invalid = await app.inject({
      method: 'POST',
      url: `/v1/uploads/${upload.id}/parts`,
      headers: bearer(token),
      payload: { partNumbers: [4] },
    });
    expect(invalid.statusCode).toBe(422);

    const other = await userWithDiary();
    expect((await getUpload(other.token, upload.id)).statusCode).toBe(404);
    expect((await complete(other.token, upload.id)).statusCode).toBe(404);
    expect((await abort(other.token, upload.id)).statusCode).toBe(404);
  });

  it('cancels uploads and starts over when a different file is chosen', async () => {
    const { token, diary } = await userWithDiary();
    const body = uploadBody(diary.id);
    const first = (await init(token, body)).json<UploadResponse>();

    // Same entry, different file: the old upload is abandoned.
    const second = await init(token, { ...body, sizeBytes: PART + 10 });
    expect(second.statusCode).toBe(201);
    expect(second.json<UploadResponse>().id).not.toBe(first.id);
    expect((await getUpload(token, first.id)).json<UploadResponse>().status).toBe('aborted');

    const secondId = second.json<UploadResponse>().id;
    expect((await abort(token, secondId)).statusCode).toBe(204);
    expect((await abort(token, secondId)).statusCode).toBe(204);
    expect((await entry(token, body.entryId)).status).toBe('DRAFT');
    expect((await complete(token, secondId)).json<Problem>().code).toBe('UPLOAD_EXPIRED');
  });

  it('treats uploads past their expiry as gone', async () => {
    const { token, diary } = await userWithDiary();
    const body = uploadBody(diary.id);
    const upload = await startUpload(token, diary.id, body);
    await owner.db
      .update(uploads)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(uploads.id, upload.id));

    expect((await getUpload(token, upload.id)).json<UploadResponse>()).toMatchObject({
      status: 'expired',
      partUrls: [],
    });
    const parts = await app.inject({
      method: 'POST',
      url: `/v1/uploads/${upload.id}/parts`,
      headers: bearer(token),
      payload: { partNumbers: [1] },
    });
    expect(parts.json<Problem>().code).toBe('UPLOAD_EXPIRED');
    expect((await complete(token, upload.id)).statusCode).toBe(410);

    // Starting again gives a new upload for the same entry.
    const restarted = await init(token, body);
    expect(restarted.statusCode).toBe(201);
    expect(restarted.json<UploadResponse>().id).not.toBe(upload.id);
  });

  it("rejects ids of text entries and of other users' entries", async () => {
    const { token, diary } = await userWithDiary();
    const text = await createEntry(app, token, diary.id);
    const res = await init(token, uploadBody(diary.id, { entryId: text.id }));
    expect(res.statusCode).toBe(400);

    // Another user's entry id is indistinguishable from a missing one.
    const other = await userWithDiary();
    const theirs = await startUpload(other.token, other.diary.id);
    const taken = await init(token, uploadBody(diary.id, { entryId: theirs.entryId }));
    expect(taken.statusCode).toBe(404);
  });
});
