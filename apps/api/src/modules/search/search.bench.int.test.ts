import { randomUUID } from 'node:crypto';
import { CHUNK_FIELDS, UserCipher } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

/**
 * Seeded benchmark (Phase 1.11): one user with 10,000 indexed chunks, searched over HTTP in each
 * mode. Embeddings are the fake provider's, which have the same size and index cost as real ones.
 */
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
});
afterAll(close);

const CHUNKS = 10_000;
const CHUNKS_PER_ENTRY = 5;
const WORDS = (
  'morning office meeting investors gym squats run coffee family dinner travel train flight ' +
  'doctor fever book guitar anxious happy tired project launch release bug sister mummy market ' +
  'rain beach walk sleep dream plan budget salary rent friend movie music cook biryani tea'
).split(' ');

let token = '';

const sentence = (seed: number) =>
  Array.from(
    { length: 60 },
    (_, i) => WORDS[(seed * 7 + i * 13 + (seed % 5) * i) % WORDS.length],
  ).join(' ');

beforeAll(async () => {
  const { session } = await signedInUser(app, mailer);
  token = session.accessToken;
  const userId = session.user.id;
  const diary = await createDiary(app, token);
  const cipher = new UserCipher(userId, await services.keyService.getUserKeys(userId));

  const entryCount = CHUNKS / CHUNKS_PER_ENTRY;
  const entryRows = Array.from({ length: entryCount }, (_, i) => ({
    id: randomUUID(),
    userId,
    diaryId: diary.id,
    type: 'text' as const,
    status: 'READY' as const,
    entryDate: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    recordedAt: new Date(),
    tzOffsetMinutes: 0,
    keyVersion: cipher.keyVersion,
  }));
  for (let i = 0; i < entryRows.length; i += 500) {
    await owner.db.insert(schema.entries).values(entryRows.slice(i, i + 500));
  }

  for (let start = 0; start < CHUNKS; start += 1_000) {
    const texts = Array.from({ length: 1_000 }, (_, i) => sentence(start + i));
    const { vectors } = await services.gateway.embed(texts, { lane: 'background' }, 'passage');
    await owner.db.insert(schema.chunks).values(
      texts.map((text, i) => {
        const n = start + i;
        const entry = entryRows[Math.floor(n / CHUNKS_PER_ENTRY)];
        if (!entry) throw new Error('no entry');
        const id = randomUUID();
        return {
          id,
          userId,
          entryId: entry.id,
          diaryId: diary.id,
          entryDate: entry.entryDate,
          source: 'text' as const,
          ordinal: n % CHUNKS_PER_ENTRY,
          textEnc: cipher.encrypt(CHUNK_FIELDS.text, id, text),
          tsv: sql`to_tsvector('simple', ${text})`,
          embedding: vectors[i] ?? null,
          keyVersion: cipher.keyVersion,
        };
      }),
    );
  }
  await owner.db.execute(sql`ANALYZE chunks`);
}, 300_000);

const QUERIES = ['investors meeting', 'gym squats', 'family dinner', 'travel by train', 'rain'];

async function timings(mode: string, rounds: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < rounds; i += 1) {
    const q = QUERIES[i % QUERIES.length] ?? 'rain';
    const started = performance.now();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/search',
      query: { q, mode },
      headers: bearer(token),
    });
    out.push(performance.now() - started);
    expect(res.statusCode).toBe(200);
  }
  return out;
}

const p95 = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? Number.NaN;
};

describe('search latency on 10,000 chunks', () => {
  // Retried: other suites on the same machine can slow one run down.
  it('answers at p95 under 300 ms in every mode', { retry: 2 }, async () => {
    const [count] = await owner.db.select({ n: sql<number>`count(*)::int` }).from(schema.chunks);
    expect(count?.n).toBe(CHUNKS);
    await timings('hybrid', 5); // warm up
    const report: string[] = [];
    for (const mode of ['keyword', 'semantic', 'hybrid']) {
      const runs = await timings(mode, 60);
      report.push(`${mode} p95 ${p95(runs).toFixed(1)} ms`);
      expect(p95(runs)).toBeLessThan(300);
    }
    process.stdout.write(`search latency over ${String(CHUNKS)} chunks: ${report.join(', ')}\n`);
  });
});
