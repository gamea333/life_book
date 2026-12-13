import { TRANSCRIPT_FIELDS, UserCipher } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import { insertTestEntry } from '@lifebook/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { entries, entryInsights, syncChanges, transcripts } = schema;
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

const SEGMENTS = [
  { start: 0, end: 4.2, text: 'Went to the gym' },
  { start: 4.2, end: 9, text: 'and did squats' },
];

/** A signed-in user with a transcribed voice entry, as the transcribe job leaves it. */
async function userWithTranscript() {
  const { session } = await signedInUser(app, mailer);
  const userId = session.user.id;
  const { entryId } = await insertTestEntry(owner.db, { userId, status: 'READY' });
  const cipher = new UserCipher(userId, await services.keyService.getUserKeys(userId));
  await owner.db.insert(transcripts).values({
    entryId,
    userId,
    language: 'en',
    textEnc: cipher.encrypt(TRANSCRIPT_FIELDS.text, entryId, 'Went to the gym and did squats'),
    segmentsEnc: cipher.encrypt(TRANSCRIPT_FIELDS.segments, entryId, JSON.stringify(SEGMENTS)),
    provider: 'groq_stt',
    model: 'whisper-large-v3-turbo',
    keyVersion: cipher.keyVersion,
  });
  return { userId, entryId, headers: bearer(session.accessToken) };
}

describe('/v1/entries/{id}/transcript', () => {
  it('returns the decrypted transcript with its segments', async () => {
    const { entryId, headers } = await userWithTranscript();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/entries/${entryId}/transcript`,
      headers,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      entryId,
      language: 'en',
      text: 'Went to the gym and did squats',
      segments: SEGMENTS,
      editedByUser: false,
    });
  });

  it('saves corrections, marks the insight stale and records a sync change', async () => {
    const { userId, entryId, headers } = await userWithTranscript();
    await owner.db.insert(entryInsights).values({ entryId, userId, keyVersion: 1 });

    const res = await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${entryId}/transcript`,
      headers,
      payload: {
        segments: [
          { start: 0, end: 4.2, text: ' Went to the gym ' },
          { start: 4.2, end: 9, text: 'and did deadlifts' },
          { start: 9, end: 10, text: '   ' },
        ],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      text: 'Went to the gym and did deadlifts',
      segments: [
        { start: 0, end: 4.2, text: 'Went to the gym' },
        { start: 4.2, end: 9, text: 'and did deadlifts' },
      ],
      editedByUser: true,
    });

    const again = await app.inject({
      method: 'GET',
      url: `/v1/entries/${entryId}/transcript`,
      headers,
    });
    expect(again.json()).toMatchObject({ text: 'Went to the gym and did deadlifts' });
    const [insight] = await owner.db
      .select()
      .from(entryInsights)
      .where(eq(entryInsights.entryId, entryId));
    expect(insight?.stale).toBe(true);
    const changes = await owner.db
      .select()
      .from(syncChanges)
      .where(eq(syncChanges.entityId, entryId));
    expect(changes.length).toBeGreaterThan(0);
  });

  it('never stores the corrected text in plain form', async () => {
    const { entryId, headers } = await userWithTranscript();
    await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${entryId}/transcript`,
      headers,
      payload: { segments: [{ start: 0, end: 1, text: 'secret words' }] },
    });
    const [row] = await owner.db.select().from(transcripts).where(eq(transcripts.entryId, entryId));
    expect(row?.textEnc.toString('utf8')).not.toContain('secret');
    expect(row?.segmentsEnc.toString('utf8')).not.toContain('secret');
  });

  it('rejects segments out of time order', async () => {
    const { entryId, headers } = await userWithTranscript();
    const res = await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${entryId}/transcript`,
      headers,
      payload: {
        segments: [
          { start: 5, end: 6, text: 'b' },
          { start: 1, end: 2, text: 'a' },
        ],
      },
    });
    expect(res.statusCode).toBe(422);
  });

  it("404s for an entry without a transcript and for another user's entry", async () => {
    const mine = await userWithTranscript();
    const { session } = await signedInUser(app, mailer);
    const { entryId: pending } = await insertTestEntry(owner.db, {
      userId: session.user.id,
      status: 'TRANSCRIBING',
    });
    const headers = bearer(session.accessToken);

    const none = await app.inject({
      method: 'GET',
      url: `/v1/entries/${pending}/transcript`,
      headers,
    });
    expect(none.statusCode).toBe(404);
    const theirs = await app.inject({
      method: 'GET',
      url: `/v1/entries/${mine.entryId}/transcript`,
      headers,
    });
    expect(theirs.statusCode).toBe(404);
    const edit = await app.inject({
      method: 'PATCH',
      url: `/v1/entries/${mine.entryId}/transcript`,
      headers,
      payload: { segments: [] },
    });
    expect(edit.statusCode).toBe(404);
  });

  it('410s once the entry is deleted', async () => {
    const { entryId, headers } = await userWithTranscript();
    await owner.db.update(entries).set({ deletedAt: new Date() }).where(eq(entries.id, entryId));
    const res = await app.inject({
      method: 'GET',
      url: `/v1/entries/${entryId}/transcript`,
      headers,
    });
    expect(res.statusCode).toBe(410);
  });

  it('requires authentication', async () => {
    const { entryId } = await userWithTranscript();
    const res = await app.inject({ method: 'GET', url: `/v1/entries/${entryId}/transcript` });
    expect(res.statusCode).toBe(401);
  });
});
