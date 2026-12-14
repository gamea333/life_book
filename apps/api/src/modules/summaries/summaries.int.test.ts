import { randomUUID } from 'node:crypto';
import { INSIGHT_FIELDS, SUMMARY_FIELDS, UserCipher } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import { insertTestEntry } from '@lifebook/db/testing';
import { jobsForEvent } from '@lifebook/jobs';
import type { Problem, SummaryListResponse } from '@lifebook/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { diaries, entries, entryInsights, outbox, summaries } = schema;
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

/** A signed-in user with one diary holding an analysed entry on 2026-12-01. */
async function userWithDiary() {
  const { session } = await signedInUser(app, mailer);
  const userId = session.user.id;
  const { diaryId, entryId } = await insertTestEntry(owner.db, { userId, status: 'READY' });
  const cipher = new UserCipher(userId, await services.keyService.getUserKeys(userId));
  await owner.db.insert(entryInsights).values({
    entryId,
    userId,
    summaryEnc: cipher.encrypt(INSIGHT_FIELDS.summary, entryId, 'I planted tomatoes.'),
    keyVersion: cipher.keyVersion,
  });
  return { userId, diaryId, cipher, headers: bearer(session.accessToken) };
}
type User = Awaited<ReturnType<typeof userWithDiary>>;

async function saveSummary(
  user: User,
  period: 'day' | 'week',
  periodStart: string,
  content: object,
  periodEnd = periodStart,
) {
  const id = randomUUID();
  await owner.db.insert(summaries).values({
    id,
    userId: user.userId,
    diaryId: user.diaryId,
    period,
    periodStart,
    periodEnd,
    contentEnc: user.cipher.encrypt(SUMMARY_FIELDS.content, id, JSON.stringify(content)),
    stale: false,
    keyVersion: user.cipher.keyVersion,
    generatedAt: new Date('2026-12-02T20:30:00Z'),
  });
}

const regenerate = (user: User, payload: object) =>
  app.inject({
    method: 'POST',
    url: '/v1/summaries/regenerate',
    headers: user.headers,
    payload: { diaryId: user.diaryId, ...payload },
  });

const day = { period: 'day', summary: 'Gardening day.', highlights: ['Tomatoes'], mood: 1 };

describe('GET /v1/summaries', () => {
  it('lists decrypted summaries of one period in the range', async () => {
    const user = await userWithDiary();
    await saveSummary(user, 'day', '2026-12-01', day);
    await saveSummary(user, 'day', '2026-12-20', { ...day, summary: 'Later.' });
    await saveSummary(
      user,
      'week',
      '2026-11-30',
      {
        period: 'week',
        summary: 'A green week.',
        themes: ['garden'],
        wins: [],
        struggles: [],
        mood: 1,
        moodTrend: null,
      },
      '2026-12-06',
    );

    const res = await app.inject({
      method: 'GET',
      url: `/v1/summaries?diaryId=${user.diaryId}&period=day&from=2026-11-30&to=2026-12-06`,
      headers: user.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<SummaryListResponse>().items).toEqual([
      {
        id: expect.any(String) as string,
        diaryId: user.diaryId,
        period: 'day',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-01',
        content: day,
        stale: false,
        generatedAt: '2026-12-02T20:30:00.000Z',
      },
    ]);

    const weeks = await app.inject({
      method: 'GET',
      url: `/v1/summaries?diaryId=${user.diaryId}&period=week&from=2026-11-01&to=2026-12-31`,
      headers: user.headers,
    });
    expect(weeks.json<SummaryListResponse>().items.map((s) => s.content?.summary)).toEqual([
      'A green week.',
    ]);

    // The day page shows the same daily summary.
    const page = await app.inject({
      method: 'GET',
      url: `/v1/diaries/${user.diaryId}/pages/2026-12-01`,
      headers: user.headers,
    });
    expect(page.json()).toMatchObject({ summary: { content: day, stale: false } });
  });

  it("never shows another user's summaries", async () => {
    const owner1 = await userWithDiary();
    const other = await userWithDiary();
    await saveSummary(owner1, 'day', '2026-12-01', day);
    const res = await app.inject({
      method: 'GET',
      url: `/v1/summaries?diaryId=${owner1.diaryId}&period=day&from=2026-12-01&to=2026-12-01`,
      headers: other.headers,
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /v1/summaries/regenerate', () => {
  it('queues a rebuild, marks the day and its week stale and charges the quota', async () => {
    const user = await userWithDiary();
    await saveSummary(user, 'day', '2026-12-01', day);
    await owner.db.insert(summaries).values({
      userId: user.userId,
      diaryId: user.diaryId,
      period: 'week',
      periodStart: '2026-11-30',
      periodEnd: '2026-12-06',
      stale: false,
    });

    const res = await regenerate(user, { period: 'day', periodStart: '2026-12-01' });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'queued', remaining: 4 });

    const rows = await owner.db
      .select({ period: summaries.period, stale: summaries.stale })
      .from(summaries)
      .where(eq(summaries.diaryId, user.diaryId));
    expect(rows.every((r) => r.stale)).toBe(true);

    const [event] = await owner.db
      .select()
      .from(outbox)
      .where(
        and(
          eq(outbox.aggregateId, user.diaryId),
          eq(outbox.eventType, 'summary.regenerate_requested'),
        ),
      );
    expect(event?.payload).toEqual({
      userId: user.userId,
      diaryId: user.diaryId,
      period: 'day',
      periodStart: '2026-12-01',
    });
    expect(
      jobsForEvent(
        { type: 'summary.regenerate_requested', ...(event?.payload as object) } as never,
        Number(event?.id),
      ),
    ).toMatchObject([{ name: 'daily_rollup', data: { diaryId: user.diaryId } }]);
  });

  it('refuses when there is nothing to summarise, without charging', async () => {
    const user = await userWithDiary();
    const empty = await regenerate(user, { period: 'day', periodStart: '2026-12-05' });
    expect(empty.statusCode).toBe(422);
    // The week has no daily summary yet.
    const week = await regenerate(user, { period: 'week', periodStart: '2026-11-30' });
    expect(week.statusCode).toBe(422);

    const ok = await regenerate(user, { period: 'day', periodStart: '2026-12-01' });
    expect(ok.json()).toMatchObject({ remaining: 4 });
  });

  it('rejects a week that does not start on Monday', async () => {
    const user = await userWithDiary();
    const res = await regenerate(user, { period: 'week', periodStart: '2026-12-01' });
    expect(res.statusCode).toBe(422);
    expect(res.json<Problem>().code).toBe('VALIDATION_FAILED');
  });

  it('refuses diaries with AI off', async () => {
    const user = await userWithDiary();
    await owner.db.update(diaries).set({ aiEnabled: false }).where(eq(diaries.id, user.diaryId));
    const res = await regenerate(user, { period: 'day', periodStart: '2026-12-01' });
    expect(res.statusCode).toBe(403);
    expect(res.json<Problem>().code).toBe('AI_CONSENT_REQUIRED');
  });

  it('stops at the daily quota with Retry-After', async () => {
    const user = await userWithDiary();
    for (let i = 0; i < 5; i += 1) {
      expect(
        (await regenerate(user, { period: 'day', periodStart: '2026-12-01' })).statusCode,
      ).toBe(202);
    }
    const res = await regenerate(user, { period: 'day', periodStart: '2026-12-01' });
    expect(res.statusCode).toBe(429);
    expect(res.json<Problem>().code).toBe('AI_QUOTA_EXCEEDED');
    expect(res.headers['retry-after']).toBeDefined();
    // Deleted entries leave nothing to summarise.
    await owner.db
      .update(entries)
      .set({ deletedAt: new Date() })
      .where(eq(entries.diaryId, user.diaryId));
    expect((await regenerate(user, { period: 'day', periodStart: '2026-12-01' })).statusCode).toBe(
      422,
    );
  });
});
