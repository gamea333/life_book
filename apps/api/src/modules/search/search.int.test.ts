import { schema } from '@lifebook/db';
import type { SearchResponse } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry, textDoc } from '../../../test/content-helpers';
import { indexChunks, type ChunkSeed } from '../../../test/search-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { diaries, entries } = schema;
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

/** A signed-in user with one diary and helpers to add indexed entries to it. */
async function writer() {
  const { session } = await signedInUser(app, mailer);
  const userId = session.user.id;
  const token = session.accessToken;
  const diary = await createDiary(app, token);
  const add = async (
    text: string,
    options: { diaryId?: string; entryDate?: string; title?: string; seeds?: ChunkSeed[] } = {},
  ) => {
    const entry = await createEntry(app, token, options.diaryId ?? diary.id, {
      content: textDoc(text),
      ...(options.entryDate && { entryDate: options.entryDate }),
      ...(options.title && { title: options.title }),
    });
    await indexChunks({ owner, services }, userId, entry.id, options.seeds ?? [{ text }]);
    return entry.id;
  };
  const find = async (query: Record<string, string>) => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/search',
      query,
      headers: bearer(token),
    });
    return res;
  };
  const ids = async (query: Record<string, string>) =>
    (await find(query)).json<SearchResponse>().results.map((r) => r.entryId);
  return { userId, token, diary, add, find, ids };
}

describe('GET /v1/search', () => {
  it('finds entries by keyword with a decrypted title and a snippet around the match', async () => {
    const me = await writer();
    const longText = `${'Morning pages about nothing in particular. '.repeat(10)}Then we closed the seed round with two investors. ${'More words after it. '.repeat(10)}`;
    const hit = await me.add(longText, { title: 'Big day' });
    await me.add('Went for a long walk by the lake.');

    const res = await me.find({ q: 'investors', mode: 'keyword' });
    expect(res.statusCode).toBe(200);
    const body = res.json<SearchResponse>();
    expect(body).toMatchObject({ mode: 'keyword', degraded: false });
    expect(body.results).toHaveLength(1);
    expect(body.results[0]).toMatchObject({
      entryId: hit,
      diaryId: me.diary.id,
      type: 'text',
      title: 'Big day',
      source: 'text',
      startSec: null,
    });
    expect(body.results[0]?.snippet).toContain('investors');
    expect(body.results[0]?.snippet.startsWith('…')).toBe(true);
    expect(body.results[0]?.snippet.length).toBeLessThanOrEqual(202);
  });

  it('matches Hinglish and Devanagari words as typed', async () => {
    const me = await writer();
    const hinglish = await me.add('Aaj mummy ke saath market gaye');
    const hindi = await me.add('आज बारिश हुई और हम घर पर रहे');
    expect(await me.ids({ q: 'mummy market', mode: 'keyword' })).toEqual([hinglish]);
    expect(await me.ids({ q: 'बारिश', mode: 'keyword' })).toEqual([hindi]);
  });

  it('never returns another user’s entries, even for the same words', async () => {
    const alice = await writer();
    const bob = await writer();
    const mine = await alice.add('Planning the product launch for March.');
    await bob.add('Planning the product launch for March.');
    for (const mode of ['keyword', 'semantic', 'hybrid']) {
      expect(await alice.ids({ q: 'Planning the product launch for March.', mode })).toEqual([
        mine,
      ]);
    }
    // Filtering by someone else's diary finds nothing rather than their entries.
    expect(await alice.ids({ q: 'launch', mode: 'keyword', diaryIds: bob.diary.id })).toEqual([]);
  });

  it('filters by diary, date range and type', async () => {
    const me = await writer();
    const other = await createDiary(app, me.token, { name: 'Gym' });
    const early = await me.add('Leg day squats', { entryDate: '2026-03-01' });
    const late = await me.add('Leg day squats again', { entryDate: '2026-09-01' });
    const gym = await me.add('Leg day squats in the gym diary', {
      diaryId: other.id,
      entryDate: '2026-05-01',
    });

    expect((await me.ids({ q: 'squats', mode: 'keyword' })).sort()).toEqual(
      [early, late, gym].sort(),
    );
    expect(await me.ids({ q: 'squats', mode: 'keyword', diaryIds: other.id })).toEqual([gym]);
    expect(
      (await me.ids({ q: 'squats', mode: 'keyword', diaryIds: `${other.id},${me.diary.id}` }))
        .length,
    ).toBe(3);
    expect(
      await me.ids({ q: 'squats', mode: 'keyword', from: '2026-04-01', to: '2026-12-31' }),
    ).toHaveLength(2);
    expect(await me.ids({ q: 'squats', mode: 'keyword', type: 'audio' })).toEqual([]);
  });

  it('returns playback times for transcript matches', async () => {
    const me = await writer();
    const id = await me.add('Voice note', {
      seeds: [
        {
          text: 'Started the recording talking about breakfast',
          source: 'transcript',
          startSec: 0,
          endSec: 40,
        },
        {
          text: 'Then the pitch to the angel investor went well',
          source: 'transcript',
          startSec: 38,
          endSec: 75.5,
        },
      ],
    });
    const [result] = (await me.find({ q: 'pitch', mode: 'keyword' })).json<SearchResponse>()
      .results;
    expect(result).toMatchObject({ entryId: id, source: 'transcript', startSec: 38, endSec: 75.5 });
  });

  it('leaves out deleted entries and locked diaries', async () => {
    const me = await writer();
    const kept = await me.add('Sunset at the beach');
    const deleted = await me.add('Sunset from the roof');
    await owner.db.update(entries).set({ deletedAt: new Date() }).where(eq(entries.id, deleted));
    const lockedDiary = await createDiary(app, me.token, { name: 'Private' });
    await me.add('Sunset alone', { diaryId: lockedDiary.id });
    await owner.db.update(diaries).set({ locked: true }).where(eq(diaries.id, lockedDiary.id));

    expect(await me.ids({ q: 'sunset', mode: 'keyword' })).toEqual([kept]);
  });

  it('ranks by meaning in semantic mode and fuses both in hybrid mode', async () => {
    const me = await writer();
    const exact = await me.add('Coffee with Meera at the new cafe');
    const keywordOnly = await me.add('Bought coffee beans');
    // Fake vectors only match identical text, so the exact entry is the top semantic hit.
    const semantic = await me.ids({ q: 'Coffee with Meera at the new cafe', mode: 'semantic' });
    expect(semantic[0]).toBe(exact);
    const hybrid = await me.ids({ q: 'Coffee with Meera at the new cafe', mode: 'hybrid' });
    expect(hybrid[0]).toBe(exact);
    expect(await me.ids({ q: 'coffee', mode: 'keyword' })).toEqual(
      expect.arrayContaining([exact, keywordOnly]),
    );
  });

  it('falls back to keywords when the embedding model is unavailable', async () => {
    const me = await writer();
    const id = await me.add('Fixed the bike chain');
    const control = services.gateway.control('local_embed');
    control.failNext('unavailable');
    const res = await me.find({ q: 'bike' });
    expect(res.json<SearchResponse>()).toMatchObject({ mode: 'hybrid', degraded: true });
    expect(res.json<SearchResponse>().results.map((r) => r.entryId)).toEqual([id]);

    control.failNext('unavailable');
    const semantic = await me.find({ q: 'bike', mode: 'semantic' });
    expect(semantic.statusCode).toBe(503);
    expect(semantic.json()).toMatchObject({ code: 'AI_UNAVAILABLE' });
    control.heal();
  });

  it('validates the query', async () => {
    const me = await writer();
    expect((await me.find({ q: '   ' })).statusCode).toBe(422);
    expect((await me.find({ q: 'x', from: '2026-05-01', to: '2026-04-01' })).statusCode).toBe(422);
    expect((await me.find({ q: 'x', diaryIds: 'not-a-uuid' })).statusCode).toBe(422);
    expect((await me.find({ q: 'x', limit: '500' })).statusCode).toBe(422);
    const anonymous = await app.inject({ method: 'GET', url: '/v1/search?q=x' });
    expect(anonymous.statusCode).toBe(401);
  });
});
