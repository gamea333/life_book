import { createHash, randomUUID } from 'node:crypto';
import { purgeDeleted, schema } from '@lifebook/db';
import type { DayPageResponse, EntryResponse, PageListResponse, Problem } from '@lifebook/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry, putEntry, textDoc } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';
import { addDays, localDate } from './entry-date';

const { app, mailer, owner, services, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

const { diaries, entries, outbox, summaries, syncChanges } = schema;

async function userWithDiary() {
  const { session } = await signedInUser(app, mailer);
  const token = session.accessToken;
  const diary = await createDiary(app, token);
  return { token, diary };
}

const getEntry = (token: string, id: string) =>
  app.inject({ method: 'GET', url: `/v1/entries/${id}`, headers: bearer(token) });

const page = async (token: string, diaryId: string, date: string) =>
  app.inject({
    method: 'GET',
    url: `/v1/diaries/${diaryId}/pages/${date}`,
    headers: bearer(token),
  });

describe('text entries', () => {
  it('stores title and content only as ciphertext, with a keyed content hash and word count', async () => {
    const { token, diary } = await userWithDiary();
    const entry = await createEntry(app, token, diary.id, {
      title: 'Secret plans',
      content: textDoc('Ran five kilometres', 'then wrote this.'),
    });
    expect(entry).toMatchObject({
      status: 'READY',
      title: 'Secret plans',
      wordCount: 6,
      version: 1,
      content: textDoc('Ran five kilometres', 'then wrote this.'),
    });

    const [raw] = await owner.db.select().from(entries).where(eq(entries.id, entry.id));
    for (const ciphertext of [raw?.titleEnc, raw?.contentEnc]) {
      expect(ciphertext).toBeInstanceOf(Buffer);
      expect(ciphertext?.includes(Buffer.from('Secret plans'))).toBe(false);
      expect(ciphertext?.includes(Buffer.from('kilometres'))).toBe(false);
    }
    const plainHash = createHash('sha256')
      .update(JSON.stringify(textDoc('Ran five kilometres', 'then wrote this.')))
      .digest('base64url');
    expect(raw?.contentHash).toBeTruthy();
    expect(raw?.contentHash).not.toBe(plainHash);
  });

  it('is idempotent: the same PUT twice gives one row, one event and the same response', async () => {
    const { token, diary } = await userWithDiary();
    const id = randomUUID();
    const first = await putEntry(app, token, diary.id, {}, id);
    const second = await putEntry(app, token, diary.id, {}, id);

    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    expect(await owner.db.$count(entries, eq(entries.id, id))).toBe(1);
    expect(await owner.db.$count(outbox, eq(outbox.aggregateId, id))).toBe(1);
  });

  it('autosaves with versions and rejects a stale version with the current one (D5)', async () => {
    const { token, diary } = await userWithDiary();
    const entry = await createEntry(app, token, diary.id);

    const saved = await putEntry(
      app,
      token,
      diary.id,
      { content: textDoc('Edited on the laptop'), version: 1 },
      entry.id,
    );
    expect(saved.json<EntryResponse>()).toMatchObject({ version: 2, wordCount: 4 });

    const stale = await putEntry(
      app,
      token,
      diary.id,
      { content: textDoc('Edited on the phone'), version: 1 },
      entry.id,
    );
    expect(stale.statusCode).toBe(409);
    expect(stale.json<Problem>()).toMatchObject({ code: 'VERSION_CONFLICT', currentVersion: 2 });

    const events = await owner.db
      .select({ type: outbox.eventType, payload: outbox.payload })
      .from(outbox)
      .where(eq(outbox.aggregateId, entry.id));
    // Ids only, never content.
    expect(events.map((e) => [e.type, Object.keys(e.payload).sort(), e.payload.entryId])).toEqual([
      ['entry.text_changed', ['entryId', 'userId'], entry.id],
      ['entry.text_changed', ['entryId', 'userId'], entry.id],
    ]);
    expect(
      await owner.db.$count(
        syncChanges,
        and(eq(syncChanges.entityId, entry.id), eq(syncChanges.op, 'upsert')),
      ),
    ).toBe(2);
  });

  it('rejects dates after tomorrow in the user timezone and accepts old ones (D3, D4)', async () => {
    const { token, diary } = await userWithDiary();
    // Test users live in Asia/Kolkata.
    const today = localDate('Asia/Kolkata', new Date());

    const tomorrow = await putEntry(app, token, diary.id, { entryDate: addDays(today, 1) });
    const future = await putEntry(app, token, diary.id, { entryDate: addDays(today, 3) });
    const old = await putEntry(app, token, diary.id, { entryDate: '2021-03-14' });

    expect([tomorrow.statusCode, future.statusCode, old.statusCode]).toEqual([200, 422, 200]);
    expect(future.json<Problem>().code).toBe('ENTRY_DATE_INVALID');
  });

  it('rejects oversized and malformed content (D6)', async () => {
    const { token, diary } = await userWithDiary();
    const big = textDoc('x'.repeat(210 * 1024));
    let deep: unknown = { type: 'text', text: 'x' };
    for (let i = 0; i < 2_000; i++) deep = { type: 'blockquote', content: [deep] };

    const responses = await Promise.all([
      putEntry(app, token, diary.id, { content: big }),
      putEntry(app, token, diary.id, { content: { type: 'doc', content: [deep] } }),
      putEntry(app, token, diary.id, { content: { type: 'doc', content: [{ type: 'script' }] } }),
      putEntry(app, token, diary.id, { type: 'audio' }),
    ]);
    expect(responses.map((r) => [r.statusCode, r.json<Problem>().code])).toEqual([
      [413, 'ENTRY_TOO_LARGE'],
      [422, 'VALIDATION_FAILED'],
      [422, 'VALIDATION_FAILED'],
      [422, 'VALIDATION_FAILED'],
    ]);
  });

  it('moves an entry to another diary and date, marking both daily summaries stale', async () => {
    const { token, diary } = await userWithDiary();
    const other = await createDiary(app, token, { name: 'Gym' });
    const entry = await createEntry(app, token, diary.id, { entryDate: '2026-11-20' });
    const userId = (await owner.db.select().from(diaries).where(eq(diaries.id, diary.id)))[0]
      ?.userId as string;
    await owner.db.insert(summaries).values([
      {
        userId,
        diaryId: diary.id,
        period: 'day',
        periodStart: '2026-11-20',
        periodEnd: '2026-11-20',
        stale: false,
      },
      {
        userId,
        diaryId: other.id,
        period: 'day',
        periodStart: '2026-11-21',
        periodEnd: '2026-11-21',
        stale: false,
      },
    ]);

    const moved = await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${entry.id}`,
      headers: bearer(token),
      payload: { version: 1, diaryId: other.id, entryDate: '2026-11-21', note: 'moved here' },
    });
    expect(moved.json<EntryResponse>()).toMatchObject({
      diaryId: other.id,
      entryDate: '2026-11-21',
      note: 'moved here',
      version: 2,
      content: textDoc('A quiet morning.'),
    });

    const stale = await owner.db
      .select({ stale: summaries.stale })
      .from(summaries)
      .where(eq(summaries.userId, userId));
    expect(stale.map((s) => s.stale)).toEqual([true, true]);
    expect((await page(token, diary.id, '2026-11-20')).json<DayPageResponse>().entries).toEqual([]);
  });

  it('refuses server-side writes into a locked diary (D7)', async () => {
    const { token, diary } = await userWithDiary();
    const locked = await createDiary(app, token, { name: 'Locked' });
    await owner.db.update(diaries).set({ locked: true }).where(eq(diaries.id, locked.id));
    const entry = await createEntry(app, token, diary.id);

    const create = await putEntry(app, token, locked.id);
    const move = await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${entry.id}`,
      headers: bearer(token),
      payload: { version: 1, diaryId: locked.id },
    });
    expect([create.statusCode, move.statusCode]).toEqual([403, 403]);
    expect(move.json<Problem>().code).toBe('DIARY_LOCKED');
  });

  it('soft-deletes: 410 afterwards (M2), idempotent delete, outbox and tombstone', async () => {
    const { token, diary } = await userWithDiary();
    const entry = await createEntry(app, token, diary.id);
    const del = () =>
      app.inject({ method: 'DELETE', url: `/v1/entries/${entry.id}`, headers: bearer(token) });

    expect((await del()).statusCode).toBe(204);
    expect((await del()).statusCode).toBe(204);
    expect((await getEntry(token, entry.id)).statusCode).toBe(410);
    const edit = await putEntry(app, token, diary.id, { version: 2 }, entry.id);
    expect([edit.statusCode, edit.json<Problem>().code]).toEqual([410, 'ENTRY_DELETED']);

    const events = await owner.db
      .select({ type: outbox.eventType })
      .from(outbox)
      .where(eq(outbox.aggregateId, entry.id));
    expect(events.map((e) => e.type)).toEqual(['entry.text_changed', 'entry.deleted']);
  });

  it("hides another user's entries: 404 on read, write, move and delete", async () => {
    const alice = await userWithDiary();
    const bob = await userWithDiary();
    const entry = await createEntry(app, alice.token, alice.diary.id, { title: 'Mine' });

    const attempts = await Promise.all([
      getEntry(bob.token, entry.id),
      putEntry(app, bob.token, bob.diary.id, { version: 1 }, entry.id),
      putEntry(app, bob.token, alice.diary.id),
      app.inject({
        method: 'PATCH',
        url: `/v1/entries/${entry.id}`,
        headers: bearer(bob.token),
        payload: { version: 1, diaryId: bob.diary.id },
      }),
      app.inject({ method: 'DELETE', url: `/v1/entries/${entry.id}`, headers: bearer(bob.token) }),
    ]);
    expect(attempts.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404]);
    expect((await getEntry(alice.token, entry.id)).json<EntryResponse>()).toMatchObject({
      title: 'Mine',
      version: 1,
    });
  });
});

describe('day pages', () => {
  it('lists dates with counts and returns a day in capture order', async () => {
    const { token, diary } = await userWithDiary();
    const date = '2026-12-05';
    // Written out of order; recorded in the evening, then morning, then afternoon.
    const evening = await createEntry(app, token, diary.id, {
      entryDate: date,
      recordedAt: '2026-12-05T21:00:00+05:30',
      title: 'evening',
    });
    const morning = await createEntry(app, token, diary.id, {
      entryDate: date,
      recordedAt: '2026-12-05T07:30:00+05:30',
      title: 'morning',
    });
    // Captured while travelling (UTC-5); 13:00 local is 23:30 in Kolkata, so it sorts last.
    const travel = await createEntry(app, token, diary.id, {
      entryDate: date,
      recordedAt: '2026-12-05T13:00:00-05:00',
      tzOffsetMinutes: -300,
      title: 'travel',
    });
    await createEntry(app, token, diary.id, { entryDate: '2026-12-07' });

    const day = (await page(token, diary.id, date)).json<DayPageResponse>();
    expect(day.entries.map((e) => e.id)).toEqual([morning.id, evening.id, travel.id]);
    expect(day.summary).toBeNull();

    const pages = await app.inject({
      method: 'GET',
      url: `/v1/diaries/${diary.id}/pages?from=2026-12-01&to=2026-12-31`,
      headers: bearer(token),
    });
    expect(pages.json<PageListResponse>().items).toEqual([
      { date: '2026-12-05', entryCount: 3, hasSummary: false, summaryStale: false },
      { date: '2026-12-07', entryCount: 1, hasSummary: false, summaryStale: false },
    ]);

    const tooWide = await app.inject({
      method: 'GET',
      url: `/v1/diaries/${diary.id}/pages?from=2025-01-01&to=2026-12-31`,
      headers: bearer(token),
    });
    expect(tooWide.statusCode).toBe(422);
  });

  it('deleting a diary hides its entries; the purge job removes them after 30 days', async () => {
    const { token, diary } = await userWithDiary();
    const entry = await createEntry(app, token, diary.id, { entryDate: '2026-12-02' });
    await app.inject({ method: 'DELETE', url: `/v1/diaries/${diary.id}`, headers: bearer(token) });

    expect((await getEntry(token, entry.id)).statusCode).toBe(404);
    expect((await page(token, diary.id, '2026-12-02')).statusCode).toBe(404);

    // Within retention: nothing is purged.
    await purgeDeleted(services.database.db);
    expect(await owner.db.$count(entries, eq(entries.id, entry.id))).toBe(1);

    // Time travel past the 30-day retention.
    await purgeDeleted(services.database.db, { now: new Date(Date.now() + 31 * 86_400_000) });
    expect(await owner.db.$count(entries, eq(entries.id, entry.id))).toBe(0);
    expect(await owner.db.$count(diaries, eq(diaries.id, diary.id))).toBe(0);
  });
});
