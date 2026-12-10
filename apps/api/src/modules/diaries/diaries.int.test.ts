import { randomUUID } from 'node:crypto';
import { schema } from '@lifebook/db';
import type { DiaryListResponse, DiaryResponse, Problem } from '@lifebook/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, putDiary } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { app, mailer, owner, close } = await createTestApp({ database: await isolatedDatabase() });
afterAll(close);

const { diaries, outbox, syncChanges } = schema;

async function token() {
  return (await signedInUser(app, mailer)).session.accessToken;
}

const list = async (accessToken: string) =>
  (
    await app.inject({ method: 'GET', url: '/v1/diaries', headers: bearer(accessToken) })
  ).json<DiaryListResponse>().items;

describe('diaries', () => {
  it('creates a diary from a template and stores the name only as ciphertext', async () => {
    const t = await token();
    const diary = await createDiary(app, t, { name: 'Leg day log', template: 'gym' });

    expect(diary).toMatchObject({
      name: 'Leg day log',
      template: 'gym',
      icon: '🏋️',
      theme: { lines: 'blank' },
      aiEnabled: true,
      archived: false,
      version: 1,
    });

    const [raw] = await owner.db.select().from(diaries).where(eq(diaries.id, diary.id));
    expect(raw?.nameEnc).toBeInstanceOf(Buffer);
    expect(raw?.nameEnc.includes(Buffer.from('Leg day log'))).toBe(false);
  });

  it('is idempotent: the same PUT twice gives one row and the same response', async () => {
    const t = await token();
    const id = randomUUID();
    const first = await putDiary(app, t, { name: 'Travel', template: 'travel' }, id);
    const second = await putDiary(app, t, { name: 'Travel', template: 'travel' }, id);

    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(await owner.db.$count(diaries, eq(diaries.id, id))).toBe(1);
  });

  it('updates with the current version and rejects a stale one with the current version', async () => {
    const t = await token();
    const diary = await createDiary(app, t, { name: 'Work' });

    const renamed = await putDiary(app, t, { name: 'Career', version: 1 }, diary.id);
    expect(renamed.json<DiaryResponse>()).toMatchObject({ name: 'Career', version: 2 });

    const stale = await app.inject({
      method: 'PATCH',
      url: `/v1/diaries/${diary.id}`,
      headers: bearer(t),
      payload: { version: 1, color: '#000000' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json<Problem>()).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 });

    const patched = await app.inject({
      method: 'PATCH',
      url: `/v1/diaries/${diary.id}`,
      headers: bearer(t),
      payload: { version: 2, color: '#000000', aiEnabled: false },
    });
    expect(patched.json<DiaryResponse>()).toMatchObject({
      name: 'Career',
      color: '#000000',
      aiEnabled: false,
      version: 3,
    });
  });

  it('archives, unarchives, reorders and lists diaries', async () => {
    const t = await token();
    const a = await createDiary(app, t, { name: 'A' });
    const b = await createDiary(app, t, { name: 'B' });
    const c = await createDiary(app, t, { name: 'C' });
    expect((await list(t)).map((d) => d.name)).toEqual(['A', 'B', 'C']);

    const archived = await app.inject({
      method: 'POST',
      url: `/v1/diaries/${b.id}/archive`,
      headers: bearer(t),
    });
    expect(archived.json<DiaryResponse>()).toMatchObject({ archived: true, version: 2 });
    // Archiving again changes nothing.
    const again = await app.inject({
      method: 'POST',
      url: `/v1/diaries/${b.id}/archive`,
      headers: bearer(t),
    });
    expect(again.json<DiaryResponse>().version).toBe(2);

    const reordered = await app.inject({
      method: 'PUT',
      url: '/v1/diaries/reorder',
      headers: bearer(t),
      payload: { ids: [c.id, a.id, b.id] },
    });
    expect(reordered.json<DiaryListResponse>().items.map((d) => [d.name, d.archived])).toEqual([
      ['C', false],
      ['A', false],
      ['B', true],
    ]);

    const unarchived = await app.inject({
      method: 'POST',
      url: `/v1/diaries/${b.id}/unarchive`,
      headers: bearer(t),
    });
    expect(unarchived.json<DiaryResponse>().archived).toBe(false);
  });

  it('soft-deletes: hidden at once, outbox and sync tombstone written, delete is idempotent', async () => {
    const t = await token();
    const diary = await createDiary(app, t);
    const del = () =>
      app.inject({ method: 'DELETE', url: `/v1/diaries/${diary.id}`, headers: bearer(t) });

    expect((await del()).statusCode).toBe(204);
    expect((await del()).statusCode).toBe(204);
    expect((await list(t)).map((d) => d.id)).not.toContain(diary.id);
    expect((await putDiary(app, t, { version: 2 }, diary.id)).statusCode).toBe(404);

    const events = await owner.db.select().from(outbox).where(eq(outbox.aggregateId, diary.id));
    expect(events.map((e) => [e.eventType, Object.keys(e.payload).sort()])).toEqual([
      ['diary.deleted', ['diaryId', 'userId']],
    ]);
    const changes = await owner.db
      .select({ op: syncChanges.op })
      .from(syncChanges)
      .where(and(eq(syncChanges.entityId, diary.id)));
    expect(changes.map((c) => c.op)).toEqual(['upsert', 'delete']);
  });

  it("hides another user's diary: 404 on read, update, archive and delete; id cannot be taken", async () => {
    const alice = await token();
    const bob = await token();
    const diary = await createDiary(app, alice, { name: 'Private' });

    const attempts = await Promise.all([
      putDiary(app, bob, { name: 'Mine now' }, diary.id),
      app.inject({
        method: 'PATCH',
        url: `/v1/diaries/${diary.id}`,
        headers: bearer(bob),
        payload: { version: 1, name: 'x' },
      }),
      app.inject({ method: 'POST', url: `/v1/diaries/${diary.id}/archive`, headers: bearer(bob) }),
      app.inject({ method: 'DELETE', url: `/v1/diaries/${diary.id}`, headers: bearer(bob) }),
      app.inject({
        method: 'GET',
        url: `/v1/diaries/${diary.id}/pages/2026-12-01`,
        headers: bearer(bob),
      }),
    ]);
    expect(attempts.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404]);
    expect(await list(bob)).toEqual([]);
    expect((await list(alice))[0]).toMatchObject({ name: 'Private', version: 1 });
  });

  it('replays Idempotency-Key responses and rejects a reused key with a different body', async () => {
    const t = await token();
    const key = randomUUID();
    const id = randomUUID();
    const send = (name: string) =>
      app.inject({
        method: 'PUT',
        url: `/v1/diaries/${id}`,
        headers: { ...bearer(t), 'idempotency-key': key },
        payload: { name },
      });

    const first = await send('Startup');
    const replay = await send('Startup');
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(first.json());

    const mismatch = await send('Something else');
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json<Problem>().code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('validates input', async () => {
    const t = await token();
    const responses = await Promise.all([
      putDiary(app, t, { name: '' }),
      putDiary(app, t, { color: 'red' }),
      putDiary(app, t, { template: 'unknown' }),
      app.inject({
        method: 'PATCH',
        url: `/v1/diaries/${randomUUID()}`,
        headers: bearer(t),
        payload: { version: 1 },
      }),
    ]);
    expect(responses.map((r) => r.statusCode)).toEqual([422, 422, 422, 422]);
  });
});
