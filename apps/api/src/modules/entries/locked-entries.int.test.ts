import { randomUUID } from 'node:crypto';
import {
  createLockParams,
  decryptLocked,
  deriveLockedDiaryKey,
  encryptLocked,
} from '@lifebook/crypto/client';
import { schema } from '@lifebook/db';
import type { DayPageResponse, DiaryResponse, EntryResponse } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry, putEntry } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { entries, outbox } = schema;
const { app, mailer, owner, close } = await createTestApp({ database: await isolatedDatabase() });
afterAll(close);

const PASSPHRASE = 'correct horse battery staple';
const VERIFIER = 'lifebook-lock-check';
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

/** What a client does to lock a diary: derive a key from the passphrase, seal a verifier. */
async function lockRequest(diary: DiaryResponse) {
  // Light Argon2id cost: the server only stores these numbers.
  const params = { ...(await createLockParams()), opsLimit: 2, memLimit: 16 * 1024 * 1024 };
  const key = await deriveLockedDiaryKey(PASSPHRASE, params);
  const verifier = await encryptLocked(key, VERIFIER, `diary:${diary.id}`);
  return {
    key,
    body: {
      algorithm: 'argon2id',
      salt: b64(params.salt),
      opsLimit: params.opsLimit,
      memLimit: params.memLimit,
      verifier: b64(verifier),
      version: diary.version,
    },
  };
}

async function lockedDiary() {
  const { session } = await signedInUser(app, mailer);
  const token = session.accessToken;
  const headers = bearer(token);
  const diary = await createDiary(app, token, { name: 'Private' });
  const { key, body } = await lockRequest(diary);
  const res = await app.inject({
    method: 'POST',
    url: `/v1/diaries/${diary.id}/lock`,
    headers,
    payload: body,
  });
  expect(res.statusCode).toBe(200);
  return { token, headers, key, lockBody: body, diary: res.json<DiaryResponse>() };
}

function putLocked(
  headers: Record<string, string>,
  diaryId: string,
  lockedContent: string,
  id: string = randomUUID(),
  extra: Record<string, unknown> = {},
) {
  return app.inject({
    method: 'PUT',
    url: `/v1/entries/${id}/locked`,
    headers,
    payload: {
      diaryId,
      entryDate: '2026-12-01',
      recordedAt: '2026-12-01T08:00:00+05:30',
      tzOffsetMinutes: 330,
      lockedContent,
      ...extra,
    },
  });
}

describe('locked diaries', () => {
  it('stores the lock parameters and turns AI off for good', async () => {
    const { headers, diary, lockBody, key } = await lockedDiary();
    expect(diary).toMatchObject({ locked: true, aiEnabled: false });
    expect(diary.lock).toMatchObject({ algorithm: 'argon2id', salt: lockBody.salt });

    // Another device unlocks with the passphrase: same key, and the verifier opens.
    const params = {
      algorithm: 'argon2id' as const,
      salt: Buffer.from(diary.lock?.salt ?? '', 'base64'),
      opsLimit: diary.lock?.opsLimit ?? 0,
      memLimit: diary.lock?.memLimit ?? 0,
    };
    const again = await deriveLockedDiaryKey(PASSPHRASE, params);
    expect(Buffer.from(again).equals(Buffer.from(key))).toBe(true);
    const verifier = Buffer.from(diary.lock?.verifier ?? '', 'base64');
    expect(Buffer.from(await decryptLocked(again, verifier, `diary:${diary.id}`)).toString()).toBe(
      VERIFIER,
    );
    const wrong = await deriveLockedDiaryKey('wrong passphrase', params);
    await expect(decryptLocked(wrong, verifier, `diary:${diary.id}`)).rejects.toThrow();

    const aiOn = await app.inject({
      method: 'PATCH',
      url: `/v1/diaries/${diary.id}`,
      headers,
      payload: { version: diary.version, aiEnabled: true },
    });
    expect(aiOn.statusCode).toBe(403);
    expect(aiOn.json<{ code: string }>().code).toBe('DIARY_LOCKED');

    // Locking again with the same parameters is a no-op; with others, refused (one-way).
    const same = await app.inject({
      method: 'POST',
      url: `/v1/diaries/${diary.id}/lock`,
      headers,
      payload: lockBody,
    });
    expect(same.statusCode).toBe(200);
    const other = await app.inject({
      method: 'POST',
      url: `/v1/diaries/${diary.id}/lock`,
      headers,
      payload: { ...(await lockRequest(diary)).body, version: diary.version },
    });
    expect(other.statusCode).toBe(403);
  });

  it('only locks a diary without entries', async () => {
    const { session } = await signedInUser(app, mailer);
    const token = session.accessToken;
    const diary = await createDiary(app, token);
    await createEntry(app, token, diary.id);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/diaries/${diary.id}/lock`,
      headers: bearer(token),
      payload: (await lockRequest(diary)).body,
    });
    expect(res.statusCode).toBe(422);
  });

  it('stores entries as opaque ciphertext and never starts the pipeline', async () => {
    const { token, headers, key, diary } = await lockedDiary();
    const secret = JSON.stringify({ title: 'Secret', text: 'Only I can read this.' });
    const id = randomUUID();
    const sealed = await encryptLocked(key, secret, `entry:${id}`);

    const res = await putLocked(headers, diary.id, b64(sealed), id);
    expect(res.statusCode).toBe(200);
    const entry = res.json<EntryResponse>();
    expect(entry).toMatchObject({
      status: 'LOCKED',
      type: 'text',
      title: null,
      content: null,
      lockedContent: b64(sealed),
    });

    // Stored byte for byte as sent; nothing readable on the server.
    const [row] = await owner.db.select().from(entries).where(eq(entries.id, id));
    expect(row?.lockedContent?.equals(Buffer.from(sealed))).toBe(true);
    expect(row).toMatchObject({ contentEnc: null, titleEnc: null, wordCount: null });
    expect(JSON.stringify(row)).not.toContain('Only I can read');

    // No outbox event: no analysis, indexing or summary job is ever queued for it.
    expect(await owner.db.select().from(outbox).where(eq(outbox.aggregateId, id))).toEqual([]);

    // The day page returns it for the client to open.
    const page = await app.inject({
      method: 'GET',
      url: `/v1/diaries/${diary.id}/pages/2026-12-01`,
      headers,
    });
    const listed = page.json<DayPageResponse>().entries;
    expect(listed.map((e) => e.lockedContent)).toEqual([b64(sealed)]);
    const opened = await decryptLocked(
      key,
      Buffer.from(listed[0]?.lockedContent ?? '', 'base64'),
      `entry:${id}`,
    );
    expect(Buffer.from(opened).toString()).toBe(secret);

    // Edits keep it LOCKED and still write no event.
    const edited = await encryptLocked(key, 'Changed', `entry:${id}`);
    const stale = await putLocked(headers, diary.id, b64(edited), id);
    expect(stale.statusCode).toBe(409);
    const update = await putLocked(headers, diary.id, b64(edited), id, { version: entry.version });
    expect(update.json<EntryResponse>()).toMatchObject({ status: 'LOCKED', version: 2 });
    expect(await owner.db.select().from(outbox).where(eq(outbox.aggregateId, id))).toEqual([]);

    // The server-side paths stay shut (scenario D7).
    expect((await putEntry(app, token, diary.id)).statusCode).toBe(403);
    const normal = await createDiary(app, token, { name: 'Open' });
    const move = await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${id}`,
      headers,
      payload: { version: 2, diaryId: normal.id },
    });
    expect(move.statusCode).toBe(403);
    expect((await putLocked(headers, normal.id, b64(edited))).statusCode).toBe(400);
    const retry = await app.inject({ method: 'POST', url: `/v1/entries/${id}/retry`, headers });
    expect(retry.statusCode).toBeGreaterThanOrEqual(400);

    // Deleting works as for any entry.
    expect(
      (await app.inject({ method: 'DELETE', url: `/v1/entries/${id}`, headers })).statusCode,
    ).toBe(204);
  });
});
