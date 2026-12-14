import { randomUUID } from 'node:crypto';
import { INSIGHT_FIELDS, TRANSCRIPT_FIELDS, UserCipher } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import { insertTestEntry } from '@lifebook/db/testing';
import type { EntryStatus } from '@lifebook/shared';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { entries, entryInsights, mediaAssets, outbox, transcripts } = schema;
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

async function voiceEntry(status: EntryStatus, options: { aiEnabled?: boolean } = {}) {
  const { session } = await signedInUser(app, mailer);
  const userId = session.user.id;
  const entry = await insertTestEntry(owner.db, { userId, status, ...options });
  const cipher = new UserCipher(userId, await services.keyService.getUserKeys(userId));
  return { ...entry, cipher, headers: bearer(session.accessToken) };
}

async function addAsset(
  userId: string,
  entryId: string,
  kind: 'original_inbox' | 'audio_normalized',
) {
  await owner.db.insert(mediaAssets).values({
    entryId,
    userId,
    kind,
    storageKey: `test/${randomUUID()}`,
    mime: 'audio/webm',
    sizeBytes: 1000,
  });
}

async function addTranscript(userId: string, entryId: string, cipher: UserCipher) {
  await owner.db.insert(transcripts).values({
    entryId,
    userId,
    language: 'en',
    textEnc: cipher.encrypt(TRANSCRIPT_FIELDS.text, entryId, 'Ran five kilometres by the lake'),
    segmentsEnc: cipher.encrypt(TRANSCRIPT_FIELDS.segments, entryId, '[]'),
    provider: 'fake',
    model: 'fake',
    keyVersion: cipher.keyVersion,
  });
}

const statusOf = async (entryId: string) =>
  (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0]?.status;

const lastEvent = async (entryId: string, type: string) =>
  (
    await owner.db
      .select()
      .from(outbox)
      .where(and(eq(outbox.aggregateId, entryId), eq(outbox.eventType, type)))
      .orderBy(desc(outbox.id))
      .limit(1)
  )[0]?.payload;

const post = (url: string, headers: Record<string, string>) =>
  app.inject({ method: 'POST', url, headers });

describe('GET /v1/entries/{id}/insight', () => {
  it('is empty before analysis, then returns the decrypted insight', async () => {
    const { userId, entryId, cipher, headers } = await voiceEntry('READY');
    const before = await app.inject({ url: `/v1/entries/${entryId}/insight`, headers });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({ entryId, insight: null, stale: false, updatedAt: null });

    const encrypt = (field: (typeof INSIGHT_FIELDS)[keyof typeof INSIGHT_FIELDS], value: unknown) =>
      cipher.encrypt(field, entryId, typeof value === 'string' ? value : JSON.stringify(value));
    await owner.db.insert(entryInsights).values({
      entryId,
      userId,
      summaryEnc: encrypt(INSIGHT_FIELDS.summary, 'A run by the lake.'),
      eventsEnc: encrypt(INSIGHT_FIELDS.events, [{ time: 'morning', description: 'Ran 5 km' }]),
      entitiesEnc: encrypt(INSIGHT_FIELDS.entities, {
        people: [],
        places: ['the lake'],
        projects: [],
      }),
      tags: ['running'],
      moodScore: 1,
      moodLabel: 'upbeat',
      keyVersion: cipher.keyVersion,
    });

    const after = await app.inject({ url: `/v1/entries/${entryId}/insight`, headers });
    expect(after.json()).toMatchObject({
      entryId,
      stale: false,
      insight: {
        summary: 'A run by the lake.',
        events: [{ time: 'morning', description: 'Ran 5 km' }],
        entities: { places: ['the lake'] },
        tags: ['running'],
        mood: { score: 1, label: 'upbeat' },
        metrics: null,
      },
    });
  });

  it('hides other users’ entries', async () => {
    const { entryId } = await voiceEntry('READY');
    const stranger = await voiceEntry('READY');
    const res = await app.inject({
      url: `/v1/entries/${entryId}/insight`,
      headers: stranger.headers,
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /v1/entries/{id}/retry', () => {
  it('reprocesses media that never got converted', async () => {
    const { userId, entryId, headers } = await voiceEntry('FAILED');
    await addAsset(userId, entryId, 'original_inbox');
    const res = await post(`/v1/entries/${entryId}/retry`, headers);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'queued', step: 'process_media' });
    expect(await statusOf(entryId)).toBe('UPLOADED');
    expect(await lastEvent(entryId, 'entry.retry_requested')).toMatchObject({
      step: 'process_media',
    });
  });

  it('transcribes again when the media is ready but there is no transcript', async () => {
    const { userId, entryId, headers } = await voiceEntry('FAILED');
    await addAsset(userId, entryId, 'audio_normalized');
    const res = await post(`/v1/entries/${entryId}/retry`, headers);
    expect(res.json()).toEqual({ status: 'queued', step: 'transcribe' });
    expect(await statusOf(entryId)).toBe('TRANSCRIBING');
  });

  it('resumes at analysis, or at indexing when that is what failed', async () => {
    const analysis = await voiceEntry('FAILED');
    await addAsset(analysis.userId, analysis.entryId, 'audio_normalized');
    await addTranscript(analysis.userId, analysis.entryId, analysis.cipher);
    const res = await post(`/v1/entries/${analysis.entryId}/retry`, analysis.headers);
    expect(res.json()).toEqual({ status: 'queued', step: 'analyze_entry' });
    expect(await statusOf(analysis.entryId)).toBe('ANALYZING');

    const indexing = await voiceEntry('FAILED');
    await addAsset(indexing.userId, indexing.entryId, 'audio_normalized');
    await addTranscript(indexing.userId, indexing.entryId, indexing.cipher);
    await owner.db
      .update(entries)
      .set({ failureCode: 'INDEXING_FAILED' })
      .where(eq(entries.id, indexing.entryId));
    const again = await post(`/v1/entries/${indexing.entryId}/retry`, indexing.headers);
    expect(again.json()).toEqual({ status: 'queued', step: 'embed_entry' });
    expect(await statusOf(indexing.entryId)).toBe('EMBEDDING');
  });

  it('asks for a new upload when no file is left, and refuses entries that did not fail', async () => {
    const lost = await voiceEntry('FAILED');
    const res = await post(`/v1/entries/${lost.entryId}/retry`, lost.headers);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ detail: 'This recording needs to be uploaded again' });

    const fine = await voiceEntry('READY');
    expect((await post(`/v1/entries/${fine.entryId}/retry`, fine.headers)).statusCode).toBe(400);
  });
});

describe('POST /v1/entries/{id}/reanalyze', () => {
  it('queues a fresh analysis of a voice entry and charges the quota', async () => {
    const { userId, entryId, cipher, headers } = await voiceEntry('READY');
    await addTranscript(userId, entryId, cipher);
    await owner.db.insert(entryInsights).values({ entryId, userId, keyVersion: 1 });

    const res = await post(`/v1/entries/${entryId}/reanalyze`, headers);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'queued', remaining: 4 });
    expect(await statusOf(entryId)).toBe('ANALYZING');
    const [insight] = await owner.db
      .select()
      .from(entryInsights)
      .where(eq(entryInsights.entryId, entryId));
    expect(insight?.stale).toBe(true);
    expect(await lastEvent(entryId, 'entry.reanalyze_requested')).toMatchObject({ userId });

    // Busy until the analysis finishes.
    const busy = await post(`/v1/entries/${entryId}/reanalyze`, headers);
    expect(busy.statusCode).toBe(400);
  });

  it('stops at the daily limit; a text entry stays READY', async () => {
    const { session } = await signedInUser(app, mailer);
    const headers = bearer(session.accessToken);
    const diaryId = randomUUID();
    await app.inject({
      method: 'PUT',
      url: `/v1/diaries/${diaryId}`,
      headers,
      payload: { name: 'Notes' },
    });
    const entryId = randomUUID();
    const saved = await app.inject({
      method: 'PUT',
      url: `/v1/entries/${entryId}`,
      headers,
      payload: {
        diaryId,
        type: 'text',
        entryDate: '2026-12-01',
        recordedAt: '2026-12-01T09:00:00+05:30',
        tzOffsetMinutes: 330,
        content: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A quiet day.' }] }],
        },
      },
    });
    expect(saved.statusCode).toBe(200);

    for (let left = 4; left >= 0; left--) {
      const res = await post(`/v1/entries/${entryId}/reanalyze`, headers);
      expect(res.json()).toEqual({ status: 'queued', remaining: left });
    }
    const over = await post(`/v1/entries/${entryId}/reanalyze`, headers);
    expect(over.statusCode).toBe(429);
    expect(over.json()).toMatchObject({ code: 'AI_QUOTA_EXCEEDED' });
    expect(await statusOf(entryId)).toBe('READY');
  });

  it('refuses diaries with AI off and recordings without speech, without charging', async () => {
    const off = await voiceEntry('READY', { aiEnabled: false });
    await addTranscript(off.userId, off.entryId, off.cipher);
    const res = await post(`/v1/entries/${off.entryId}/reanalyze`, off.headers);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'AI_CONSENT_REQUIRED' });

    const silent = await voiceEntry('READY');
    const none = await post(`/v1/entries/${silent.entryId}/reanalyze`, silent.headers);
    expect(none.statusCode).toBe(422);
    const quota = await app.inject({ url: '/v1/ai/quota', headers: silent.headers });
    const line = quota
      .json<{ quotas: { action: string; used: number }[] }>()
      .quotas.find((q) => q.action === 'reanalyze');
    expect(line?.used).toBe(0);
  });
});
