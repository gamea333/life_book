import { afterAll, describe, expect, inject, it } from 'vitest';
import pg from 'pg';
import { runMigrations } from './migrate';

const owner = new pg.Pool({ connectionString: inject('ownerUrl'), max: 1 });

afterAll(async () => {
  await owner.end();
});

describe('migrations', () => {
  it('re-running on an up-to-date database is a no-op', async () => {
    const count = async () =>
      (
        await owner.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations',
        )
      ).rows[0]?.n;
    const before = await count();

    await runMigrations(inject('ownerUrl'));

    expect(before).toBeGreaterThan(0);
    expect(await count()).toBe(before);
  });

  it('creates the HNSW vector index and GIN full-text/tag indexes', async () => {
    const { rows } = await owner.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const def = (name: string) => rows.find((r) => r.indexname === name)?.indexdef ?? '';

    expect(def('chunks_embedding_index')).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/);
    expect(def('chunks_tsv_index')).toMatch(/USING gin \(tsv\)/);
    expect(def('entry_insights_tags_index')).toMatch(/USING gin \(tags\)/);
  });
});
