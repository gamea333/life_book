import { randomUUID } from 'node:crypto';
import { schema } from '@lifebook/db';
import {
  GUEST_LIMITS,
  type DiaryListResponse,
  type EntryInsightResponse,
  type LoginResponse,
  type MeResponse,
  type SampleEntriesResponse,
} from '@lifebook/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, refresh, signedInUser, WEB } from '../../../test/auth-helpers';
import { createEntry, putEntry } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const WEB_PROXY_SECRET = 'a-shared-secret-of-at-least-32-characters';
const database = await isolatedDatabase();
const { app, mailer, owner, close } = await createTestApp({
  database,
  storageBucket: 'demo-int-test',
  config: { GUEST_DEMO: 'true' },
});
const closed = await createTestApp({ database });
const full = await createTestApp({
  database,
  config: { GUEST_DEMO: 'true', GUEST_MAX_ACCOUNTS: '1' },
});
const limited = await createTestApp({
  database,
  config: { GUEST_DEMO: 'true', WEB_PROXY_SECRET },
  rateLimits: { guest: { max: 1, windowMs: 60_000 } },
});
afterAll(async () => {
  await Promise.all([close(), closed.close(), full.close(), limited.close()]);
});

const { entries, entryInsights, outbox, userKeys, users } = schema;

const start = (target = app, body: Record<string, unknown> = {}, headers = {}) =>
  target.inject({
    method: 'POST',
    url: '/v1/auth/guest',
    headers,
    payload: {
      timezone: 'Asia/Kolkata',
      aiConsent: true,
      device: { name: 'Chrome on macOS', platform: 'web' },
      ...body,
    },
  });

async function guest(body: Record<string, unknown> = {}) {
  const res = await start(app, body);
  expect(res.statusCode).toBe(200);
  const session = res.json<LoginResponse>();
  const headers = bearer(session.accessToken);
  const list = await app.inject({ method: 'GET', url: '/v1/diaries', headers });
  const { items } = list.json<DiaryListResponse>();
  return { session, headers, token: session.accessToken, userId: session.user.id, diaries: items };
}

const get = (url: string, headers: Record<string, string>) =>
  app.inject({ method: 'GET', url, headers });
const code = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;
const expire = (userId: string) =>
  owner.db
    .update(users)
    .set({ demoExpiresAt: new Date(Date.now() - 1000) })
    .where(eq(users.id, userId));

describe('starting a guest demo', () => {
  it('gives a private account with one empty diary that lasts 24 hours', async () => {
    const { session, headers, diaries } = await guest();
    expect(session.user).toMatchObject({ displayName: 'Guest', emailVerified: true });
    const hours = (Date.parse(session.user.demoExpiresAt ?? '') - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);
    expect(diaries).toMatchObject([{ name: 'My diary', aiEnabled: true }]);
    expect((await get('/v1/me', headers)).json<MeResponse>()).toEqual(session.user);

    const other = await guest();
    expect(other.userId).not.toBe(session.user.id);
    const entry = await createEntry(app, other.token, other.diaries[0]?.id ?? '');
    expect((await get(`/v1/entries/${entry.id}`, headers)).statusCode).toBe(404);
  });

  it('records the visitor’s choice about AI', async () => {
    expect((await guest({ aiConsent: false })).session.user.aiConsent).toBe(false);
    expect((await guest({ aiConsent: true })).session.user.aiConsent).toBe(true);
    expect((await start(app, { aiConsent: undefined })).statusCode).toBe(422);
  });

  it('keeps the web refresh token in a cookie that ends with the demo', async () => {
    const res = await start(app, {}, WEB);
    expect(res.json<LoginResponse>().refreshToken).toBeUndefined();
    const cookie = res.cookies.find((c) => c.name.includes('refresh'));
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.maxAge).toBeLessThanOrEqual(GUEST_LIMITS.lifetimeHours * 3600);
  });

  it('is refused where it is switched off, full, or started too often', async () => {
    expect((await start(closed.app)).statusCode).toBe(404);
    await guest();
    const refused = await start(full.app);
    expect(refused.statusCode).toBe(503);
    expect(code(refused)).toBe('DEMO_FULL');
    expect((await start(limited.app)).statusCode).toBe(200);
    expect((await start(limited.app)).statusCode).toBe(429);
  });

  it('counts visitors behind the website one by one, if the website proves itself', async () => {
    const via = (ip: string, secret: string) =>
      start(limited.app, {}, { 'x-web-proxy-secret': secret, 'x-visitor-ip': ip });
    expect((await via('203.0.113.1', WEB_PROXY_SECRET)).statusCode).toBe(200);
    expect((await via('203.0.113.1', WEB_PROXY_SECRET)).statusCode).toBe(429);
    expect((await via('2001:db8::2', WEB_PROXY_SECRET)).statusCode).toBe(200);
    // Anyone else keeps their own address, which the test above has already used up.
    await start(limited.app);
    expect((await via('203.0.113.3', 'wrong')).statusCode).toBe(429);
    expect((await via('not-an-ip', WEB_PROXY_SECRET)).statusCode).toBe(429);
  });
});

describe('guest limits', () => {
  const upload = (diaryId: string, headers: Record<string, string>, body = {}) =>
    app.inject({
      method: 'POST',
      url: '/v1/uploads',
      headers,
      payload: {
        entryId: randomUUID(),
        diaryId,
        type: 'audio',
        entryDate: '2026-12-01',
        recordedAt: '2026-12-01T08:30:00+05:30',
        tzOffsetMinutes: 330,
        mime: 'audio/webm',
        sizeBytes: 50_000,
        durationSeconds: 30,
        ...body,
      },
    });

  it('allows five short recordings, counting deleted ones', async () => {
    const { headers, diaries } = await guest();
    const diaryId = diaries[0]?.id ?? '';
    const long = await upload(diaryId, headers, { durationSeconds: 61 });
    expect(code(long)).toBe('MEDIA_TOO_LONG');
    const big = await upload(diaryId, headers, { sizeBytes: GUEST_LIMITS.storageBytes + 1 });
    expect(code(big)).toBe('UPLOAD_TOO_LARGE');

    const entryId = randomUUID();
    expect((await upload(diaryId, headers, { entryId })).statusCode).toBe(201);
    // Resuming the same recording is not a second one.
    expect((await upload(diaryId, headers, { entryId })).statusCode).toBe(200);
    for (let i = 1; i < GUEST_LIMITS.recordings; i++) {
      expect((await upload(diaryId, headers)).statusCode).toBe(201);
    }
    await app.inject({ method: 'DELETE', url: `/v1/entries/${entryId}`, headers });
    const sixth = await upload(diaryId, headers);
    expect(sixth.statusCode).toBe(403);
    expect(code(sixth)).toBe('DEMO_LIMIT_REACHED');
  });

  it('caps the number of entries but not edits, and only for guests', async () => {
    const { token, userId, diaries } = await guest();
    const diaryId = diaries[0]?.id ?? '';
    const first = await createEntry(app, token, diaryId);
    await owner.db.insert(entries).values(
      Array.from({ length: GUEST_LIMITS.entries - 1 }, () => ({
        id: randomUUID(),
        userId,
        diaryId,
        type: 'text' as const,
        status: 'READY' as const,
        entryDate: '2026-12-01',
        recordedAt: new Date(),
        tzOffsetMinutes: 0,
        keyVersion: 1,
      })),
    );
    expect(code(await putEntry(app, token, diaryId))).toBe('DEMO_LIMIT_REACHED');
    const edit = await putEntry(app, token, diaryId, { title: 'Edited', version: 1 }, first.id);
    expect(edit.statusCode).toBe(200);
  });
});

describe('sample entries', () => {
  it('adds analysed entries once, keeping what the guest changed', async () => {
    const { headers, userId } = await guest();
    const add = () => app.inject({ method: 'POST', url: '/v1/demo/samples', headers });
    const added = await add();
    expect(added.statusCode).toBe(200);
    const { diaryId } = added.json<SampleEntriesResponse>();
    expect((await add()).json()).toEqual({ diaryId });

    const rows = await owner.db
      .select({ entry: entries, insight: entryInsights })
      .from(entries)
      .innerJoin(entryInsights, eq(entryInsights.entryId, entries.id))
      .where(eq(entries.diaryId, diaryId));
    expect(rows).toHaveLength(6);
    // Same fingerprint as the text: the analysis job will find nothing to send to a model.
    for (const { entry, insight } of rows) {
      expect(insight).toMatchObject({ sourceHash: entry.contentHash, stale: false });
      expect(entry.contentHash).not.toBeNull();
    }
    const insight = await get(`/v1/entries/${rows[0]?.entry.id ?? ''}/insight`, headers);
    expect(insight.json<EntryInsightResponse>().insight?.summary).toBeTruthy();
    const events = await owner.db
      .select()
      .from(outbox)
      .where(eq(outbox.eventType, 'entry.text_changed'));
    expect(events.filter((e) => e.payload.userId === userId)).toHaveLength(6);

    await app.inject({ method: 'DELETE', url: `/v1/diaries/${diaryId}`, headers });
    expect((await add()).statusCode).toBe(400);
  });

  it('is not offered to normal accounts', async () => {
    const { session } = await signedInUser(app, mailer);
    const headers = bearer(session.accessToken);
    expect(session.user.demoExpiresAt).toBeNull();
    const res = await app.inject({ method: 'POST', url: '/v1/demo/samples', headers });
    expect(res.statusCode).toBe(403);
  });
});

describe('the end of a demo', () => {
  it('signs the guest out the moment the time is over', async () => {
    const { session, headers, userId } = await guest();
    await expire(userId);
    expect((await get('/v1/me', headers)).statusCode).toBe(401);
    expect((await refresh(app, session.refreshToken ?? '')).statusCode).toBe(401);
  });

  it('lets a guest delete everything at once, without a password', async () => {
    const { headers, userId } = await guest();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/account/delete',
      headers,
      payload: {},
    });
    expect(res.statusCode).toBe(202);
    expect((await get('/v1/me', headers)).statusCode).toBe(401);
    expect(await owner.db.select().from(userKeys).where(eq(userKeys.userId, userId))).toEqual([]);
    const requested = await owner.db
      .select()
      .from(outbox)
      .where(
        and(eq(outbox.aggregateId, userId), eq(outbox.eventType, 'account.deletion_requested')),
      );
    expect(requested).toHaveLength(1);
  });

  it('still asks normal accounts for their password', async () => {
    const { session } = await signedInUser(app, mailer);
    const headers = bearer(session.accessToken);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/account/delete',
      headers,
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect((await get('/v1/me', headers)).statusCode).toBe(200);
  });
});
