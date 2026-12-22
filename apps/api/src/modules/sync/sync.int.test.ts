import { randomUUID } from 'node:crypto';
import { SUMMARY_FIELDS, userCipher } from '@lifebook/crypto';
import { recordSyncChange, schema, withUser } from '@lifebook/db';
import type { Problem, SyncItem, SyncResponse } from '@lifebook/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry, putEntry, textDoc } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';
import { decodeCursor, encodeCursor } from './sync-cursor';

const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

const DAY = 86_400_000;

async function newUser() {
  const { session } = await signedInUser(app, mailer);
  return { token: session.accessToken, userId: session.user.id };
}

const get = (token: string, query: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: '/v1/sync', headers: bearer(token), query });

/** Follows `hasMore` to the end. */
async function pull(token: string, cursor?: string, limit = 100) {
  const items: SyncItem[] = [];
  let next = cursor;
  for (;;) {
    const res = await get(token, { limit: String(limit), ...(next && { cursor: next }) });
    expect(res.statusCode, res.body).toBe(200);
    const page = res.json<SyncResponse>();
    expect(page.items.length).toBeLessThanOrEqual(limit);
    items.push(...page.items);
    next = page.cursor;
    if (!page.hasMore) return { items, cursor: next };
  }
}

const idOf = (item: SyncItem) => {
  if (item.kind === 'diary') return item.diary.id;
  if (item.kind === 'entry') return item.entry.id;
  return item.kind === 'summary' ? item.summary.id : item.id;
};
const remove = (token: string, url: string) =>
  app.inject({ method: 'DELETE', url, headers: bearer(token) });

describe('GET /v1/sync', () => {
  it('sends everything first, in pages, without deleted things or other users', async () => {
    const { token } = await newUser();
    const other = await newUser();
    await createDiary(app, other.token);
    const diary = await createDiary(app, token, { name: 'Travel' });
    const gone = await createDiary(app, token);
    await createEntry(app, token, gone.id);
    await remove(token, `/v1/diaries/${gone.id}`);
    const kept = [];
    for (let i = 0; i < 5; i++) kept.push((await createEntry(app, token, diary.id)).id);
    const deleted = await createEntry(app, token, diary.id);
    await remove(token, `/v1/entries/${deleted.id}`);

    const { items } = await pull(token, undefined, 2);
    expect(items[0]).toMatchObject({ kind: 'diary', diary: { id: diary.id, name: 'Travel' } });
    expect(items.map(idOf).sort()).toEqual([diary.id, ...kept].sort());
  });

  it('then sends exactly the changes after the cursor, with deletions', async () => {
    const { token, userId } = await newUser();
    const diary = await createDiary(app, token);
    const edited = await createEntry(app, token, diary.id);
    const untouched = await createEntry(app, token, diary.id);
    const deleted = await createEntry(app, token, diary.id);
    const first = await pull(token);
    expect((await pull(token, first.cursor)).items).toEqual([]);

    // Two edits of one entry arrive once, as it is now.
    for (const [index, text] of ['one', 'two'].entries()) {
      const body = { content: textDoc(text), version: edited.version + index };
      await putEntry(app, token, diary.id, body, edited.id);
    }
    await remove(token, `/v1/entries/${deleted.id}`);
    const summaryId = randomUUID();
    const cipher = await userCipher(services.keyService, userId);
    await withUser(services.database.db, userId, async (tx) => {
      const content = { period: 'day', summary: 'Quiet.', highlights: [], mood: null };
      await tx.insert(schema.summaries).values({
        id: summaryId,
        userId,
        diaryId: diary.id,
        period: 'day',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-01',
        contentEnc: cipher.encrypt(SUMMARY_FIELDS.content, summaryId, JSON.stringify(content)),
        keyVersion: cipher.keyVersion,
      });
      await recordSyncChange(tx, userId, 'summary', summaryId, 'upsert');
    });

    const second = await pull(token, first.cursor);
    expect(second.items).toMatchObject([
      { kind: 'entry', entry: { id: edited.id, content: textDoc('two') } },
      { kind: 'deleted', entity: 'entry', id: deleted.id },
      { kind: 'summary', summary: { id: summaryId, content: { summary: 'Quiet.' } } },
    ]);
    expect(second.items.map(idOf)).not.toContain(untouched.id);
    // Asking again with the same cursor repeats the same answer: a lost response loses nothing.
    expect((await pull(token, first.cursor, 1)).items.map(idOf)).toEqual(
      expect.arrayContaining(second.items.map(idOf)),
    );

    await remove(token, `/v1/diaries/${diary.id}`);
    expect((await pull(token, second.cursor)).items).toEqual([
      { kind: 'deleted', entity: 'diary', id: diary.id },
    ]);
  });

  it('stores entries written offline once, whatever the order and however often they are sent', async () => {
    const { token } = await newUser();
    const diary = await createDiary(app, token);
    const start = (await pull(token)).cursor;
    const offline = Array.from({ length: 8 }, (_, i) => ({
      id: randomUUID(),
      content: textDoc(`Offline ${String(i)}`),
    }));
    const sends = [...offline, ...offline.toReversed(), ...offline.slice(3)];
    const results = await Promise.all(
      sends.map(({ id, content }) => putEntry(app, token, diary.id, { content }, id)),
    );
    expect(new Set(results.map((r) => r.statusCode))).toEqual(new Set([200]));

    const { items } = await pull(token, start);
    expect(items.map(idOf).sort()).toEqual(offline.map((e) => e.id).sort());
  });

  it('never skips a change that commits after a later one', async () => {
    const { token, userId } = await newUser();
    const diary = await createDiary(app, token);
    const { cursor } = await pull(token);
    const [slow, fast] = [randomUUID(), randomUUID()];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const recorded = new Promise<void>((resolve) => (started = resolve));
    const slowWrite = withUser(services.database.db, userId, async (tx) => {
      await recordSyncChange(tx, userId, 'entry', slow, 'delete');
      started();
      await held;
    });
    await recorded;
    // Commits first, with a higher id; it does not wait for the slow one.
    await withUser(services.database.db, userId, (tx) =>
      recordSyncChange(tx, userId, 'entry', fast, 'delete'),
    );
    const reading = pull(token, cursor);
    setTimeout(release, 200);
    const { items } = await reading;
    await slowWrite;
    expect(items.map(idOf)).toEqual([slow, fast]);
    expect(diary.id).toBeTruthy();
  });

  it('asks for a fresh start when the cursor is over 30 days old, and refuses nonsense', async () => {
    const { token } = await newUser();
    const { cursor } = await pull(token);
    const position = decodeCursor(cursor, new Date());
    const aged = (days: number) =>
      encodeCursor({ ...position, at: Date.now() - days * DAY - 1_000 });
    expect((await get(token, { cursor: aged(29) })).statusCode).toBe(200);
    const old = await get(token, { cursor: aged(30) });
    expect([old.statusCode, old.json<Problem>().code]).toEqual([410, 'SYNC_RESET_REQUIRED']);
    expect((await get(token, { cursor: 'nonsense' })).statusCode).toBe(422);
    expect((await app.inject({ method: 'GET', url: '/v1/sync' })).statusCode).toBe(401);
    expect(await owner.db.$count(schema.syncChanges)).toBeGreaterThan(0);
  });
});

describe('phones', () => {
  it('store an encrypted push token, which browsers cannot', async () => {
    const { token, userId } = await newUser();
    const put = (accessToken: string) =>
      app.inject({
        method: 'PUT',
        url: '/v1/devices/current/push-token',
        headers: bearer(accessToken),
        payload: { token: 'fcm-registration-token-1' },
      });
    expect((await put(token)).statusCode).toBe(204);
    const stored = async () =>
      (await owner.db.select().from(schema.devices)).find((d) => d.userId === userId);
    expect((await stored())?.pushTokenEnc?.toString()).not.toContain('fcm-registration');
    expect((await stored())?.pushTokenEnc).not.toBeNull();
    expect((await remove(token, '/v1/devices/current/push-token')).statusCode).toBe(204);
    expect((await stored())?.pushTokenEnc).toBeNull();

    await owner.db.update(schema.devices).set({ platform: 'web' });
    expect((await put(token)).statusCode).toBe(400);
  });

  it('must update when too old, but can still read /me to find out', async () => {
    const { token } = await newUser();
    const from = (url: string, client: string) =>
      app.inject({ method: 'GET', url, headers: { ...bearer(token), 'x-client': client } });
    const refused = await from('/v1/diaries', 'android/0.0.9');
    expect([refused.statusCode, refused.json<Problem>().code]).toEqual([
      426,
      'CLIENT_UPGRADE_REQUIRED',
    ]);
    expect((await from('/v1/me', 'android/0.0.9')).json()).toMatchObject({
      minimumSupportedClient: { android: '0.1.0', ios: '0.1.0' },
    });
    expect((await from('/v1/diaries', 'android/0.1.0')).statusCode).toBe(200);
    expect((await from('/v1/diaries', 'web/0.0.1')).statusCode).toBe(200);
  });
});
