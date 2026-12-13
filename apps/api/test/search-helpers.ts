import { randomUUID } from 'node:crypto';
import { CHUNK_FIELDS, UserCipher } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import { eq, sql } from 'drizzle-orm';
import type { TestApp } from './test-app';

const { chunks, entries } = schema;

export interface ChunkSeed {
  text: string;
  source?: 'text' | 'transcript' | 'summary';
  startSec?: number;
  endSec?: number;
}

/**
 * Indexes an entry as `embed_entry` would: encrypted chunk text, a `simple` full-text vector and
 * an embedding from the app's gateway (fake vectors unless the app runs the real model).
 */
export async function indexChunks(
  { owner, services }: Pick<TestApp, 'owner' | 'services'>,
  userId: string,
  entryId: string,
  seeds: ChunkSeed[],
): Promise<void> {
  const cipher = new UserCipher(userId, await services.keyService.getUserKeys(userId));
  const [entry] = await owner.db.select().from(entries).where(eq(entries.id, entryId));
  if (!entry) throw new Error('no entry');
  const { vectors } = await services.gateway.embed(
    seeds.map((s) => s.text),
    { lane: 'background' },
    'passage',
  );
  await owner.db.insert(chunks).values(
    seeds.map((seed, ordinal) => {
      const id = randomUUID();
      return {
        id,
        userId,
        entryId,
        diaryId: entry.diaryId,
        entryDate: entry.entryDate,
        source: seed.source ?? 'text',
        ordinal,
        textEnc: cipher.encrypt(CHUNK_FIELDS.text, id, seed.text),
        startSec: seed.startSec ?? null,
        endSec: seed.endSec ?? null,
        tsv: sql`to_tsvector('simple', ${seed.text})`,
        embedding: vectors[ordinal] ?? null,
        keyVersion: cipher.keyVersion,
      };
    }),
  );
}
