import { schema } from '@lifebook/db';
import type { AskResponse, SearchMode, SearchResponse } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary, createEntry, textDoc } from '../../../test/content-helpers';
import { indexChunks } from '../../../test/search-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

/**
 * Search quality with the real embedding model (multilingual-e5-small, run locally; the first run
 * downloads it to the model cache). No cloud AI is involved.
 */
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
  config: { EMBEDDING_MODE: 'local' },
});
afterAll(close);

/** A small labelled diary: varied topics, written the way people write. */
const CORPUS = {
  investors:
    'Met two investors from a Bangalore VC firm. They want six months of revenue before writing a cheque.',
  raise: 'We need to raise our seed round before March or we run out of runway.',
  angel: 'Pitched to an angel over coffee; she asked about our burn rate and valuation.',
  legDay: 'Leg day: five sets of squats and some lunges. My knees hurt afterwards.',
  run: 'Ran 5 km along the river in 28 minutes, a new personal best.',
  lazy: 'Skipped the gym again this week, feeling lazy and out of shape.',
  train: 'Took the overnight train to Jaipur and walked around the old forts.',
  flight: 'Flight to Goa got delayed by three hours, spent the evening at a beach shack.',
  fever: 'Mild fever and a sore throat, stayed in bed with ginger tea.',
  doctor: 'Doctor said my blood pressure is a bit high, need to cut down on salt.',
  parents: 'Aaj mummy papa ke saath dinner kiya, bahut accha laga.',
  sister: 'Called my sister for her birthday, we laughed about childhood stories.',
  release: 'Shipped the new login page; the team fixed three bugs before the release.',
  roadmap: 'Long meeting with the product manager about the roadmap for next quarter.',
  history: 'Finished the first chapter of a book on Japanese history.',
  guitar: 'Practised guitar chords for an hour, still struggling with the F barre chord.',
  anxious: 'Felt anxious all day about the presentation and could not sleep properly.',
  biryani: 'Tried making biryani at home for the first time, it turned out great.',
} as const;
type Key = keyof typeof CORPUS;

/** Queries and the entries that answer them. Most share no words with their answers. */
const LABELLED: [string, Key[]][] = [
  ['funding', ['investors', 'raise', 'angel']],
  ['investors', ['investors', 'angel']],
  ['exercise', ['legDay', 'run', 'lazy']],
  ['workout at the gym', ['legDay', 'lazy']],
  ['travel', ['train', 'flight']],
  ['feeling sick', ['fever']],
  ['health checkup', ['doctor']],
  ['family', ['parents', 'sister']],
  ['software launch', ['release']],
  ['learning music', ['guitar']],
  ['stress and worry', ['anxious']],
  ['cooking', ['biryani']],
  ['biryani', ['biryani']],
  ['squats', ['legDay']],
];

const ids = new Map<Key, string>();
let token = '';

beforeAll(async () => {
  const { session } = await signedInUser(app, mailer);
  token = session.accessToken;
  await owner.db
    .update(schema.users)
    .set({ aiConsent: true })
    .where(eq(schema.users.id, session.user.id));
  const diary = await createDiary(app, token);
  for (const [key, text] of Object.entries(CORPUS) as [Key, string][]) {
    const entry = await createEntry(app, token, diary.id, { content: textDoc(text) });
    await indexChunks({ owner, services }, session.user.id, entry.id, [{ text }]);
    ids.set(key, entry.id);
  }
}, 600_000);

async function ranked(q: string, mode: SearchMode): Promise<string[]> {
  const res = await app.inject({
    method: 'GET',
    url: '/v1/search',
    query: { q, mode, limit: '10' },
    headers: bearer(token),
  });
  expect(res.statusCode).toBe(200);
  return res.json<SearchResponse>().results.map((r) => r.entryId);
}

/** Mean reciprocal rank of the first relevant result in the top 10 (0 when none is there). */
async function meanReciprocalRank(mode: SearchMode): Promise<number> {
  let total = 0;
  for (const [q, relevant] of LABELLED) {
    const wanted = new Set(relevant.map((k) => ids.get(k)));
    const rank = (await ranked(q, mode)).findIndex((id) => wanted.has(id));
    total += rank >= 0 ? 1 / (rank + 1) : 0;
  }
  return total / LABELLED.length;
}

describe('search quality (real embedding model)', () => {
  it('finds funding entries that never say "funding"', async () => {
    const funding = new Set(['investors', 'raise', 'angel'].map((k) => ids.get(k as Key)));
    expect(await ranked('funding', 'keyword')).toEqual([]);
    const semantic = await ranked('funding', 'semantic');
    expect(funding.has(semantic[0])).toBe(true);
    expect(semantic.slice(0, 3).filter((id) => funding.has(id)).length).toBeGreaterThanOrEqual(2);
    expect(funding.has((await ranked('funding', 'hybrid'))[0])).toBe(true);
  });

  it('hybrid beats keyword-only on the labelled set', async () => {
    const keyword = await meanReciprocalRank('keyword');
    const semantic = await meanReciprocalRank('semantic');
    const hybrid = await meanReciprocalRank('hybrid');
    process.stdout.write(
      `search MRR@10 over ${String(LABELLED.length)} queries: keyword ${keyword.toFixed(3)}, semantic ${semantic.toFixed(3)}, hybrid ${hybrid.toFixed(3)}\n`,
    );
    expect(hybrid).toBeGreaterThan(keyword);
    expect(hybrid).toBeGreaterThanOrEqual(0.7);
  });
});

describe('ask evidence threshold (real embedding model, fake answer model)', () => {
  const askQ = async (question: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/ask',
      payload: { question },
      headers: bearer(token),
    });
    expect(res.statusCode).toBe(200);
    return res.json<AskResponse>();
  };

  it('finds evidence by meaning when no word is shared', async () => {
    const funding = new Set(['investors', 'raise', 'angel'].map((k) => ids.get(k as Key)));
    const res = await askQ('How is fundraising going?');
    expect(res.kind).toBe('answer');
    expect(res.citations.some((c) => funding.has(c.entryId))).toBe(true);
  });

  it('finds nothing, and calls no model, for a question far from every entry', async () => {
    const model = services.gateway.control('gemini_flash');
    const before = model.calls;
    // Similarity to the closest entry is about 0.74, under MIN_SIMILARITY.
    expect((await askQ('What is the capital of France?')).kind).toBe('not_found');
    expect(model.calls).toBe(before);
  });
});
