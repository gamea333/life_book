import { AiUnavailableError, DeferredError, type AiGateway } from '@lifebook/ai-gateway';
import { CHUNK_FIELDS, ENTRY_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, withUser, type Database, type Transaction } from '@lifebook/db';
import type { SearchQuery, SearchResponse, SearchResult } from '@lifebook/shared';
import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { fuseByEntry, type RankedHit } from './rank-fusion';
import { makeSnippet } from './snippet';

const { chunks, diaries, entries } = schema;

/** Chunks taken from each of keyword and vector search before fusion (Section 16.2). */
export const CANDIDATES_PER_METHOD = 30;
/** HNSW candidate list; larger finds more true neighbours at some cost. */
const HNSW_EF_SEARCH = 100;

export interface SearchDeps {
  db: Database;
  gateway: Pick<AiGateway, 'embed'>;
  logger: { warn: (obj: object, msg: string) => void };
}

/**
 * Searches a user's diaries (Section 16.2). Keyword search uses Postgres full-text search with
 * the `simple` configuration (no stemming, so Hinglish and mixed scripts match as typed); semantic
 * search embeds the query locally and finds the nearest chunks; hybrid fuses both per entry with
 * Reciprocal Rank Fusion. Only the chunks shown are decrypted. Locked and deleted diaries and
 * deleted entries are never returned.
 */
export async function search(
  deps: SearchDeps,
  userId: string,
  cipher: UserCipher,
  query: SearchQuery,
): Promise<SearchResponse> {
  let vector: number[] | null = null;
  let degraded = false;
  if (query.mode !== 'keyword') {
    try {
      const { vectors } = await deps.gateway.embed(
        [query.q],
        { userId, lane: 'interactive' },
        'query',
      );
      vector = vectors[0] ?? null;
    } catch (error) {
      // Hybrid search still answers from keywords; semantic-only search has nothing to give.
      const outage = error instanceof AiUnavailableError || error instanceof DeferredError;
      if (!outage || query.mode === 'semantic') throw error;
      deps.logger.warn({ err: error }, 'search fell back to keywords');
      degraded = true;
    }
  }

  return withUser(deps.db, userId, async (tx) => {
    const lists: RankedHit[][] = [];
    if (query.mode !== 'semantic') lists.push(await keywordHits(tx, query));
    if (vector) lists.push(await semanticHits(tx, query, vector));
    const top = fuseByEntry(lists).slice(0, query.limit);
    return { mode: query.mode, degraded, results: await describe(tx, cipher, query.q, top) };
  });
}

/** Filters shared by both searches; deleted and locked content is never a hit. */
function filters(query: SearchQuery): SQL[] {
  const where: SQL[] = [
    isNull(entries.deletedAt),
    isNull(diaries.deletedAt),
    eq(diaries.locked, false),
  ];
  if (query.diaryIds?.length) where.push(inArray(chunks.diaryId, query.diaryIds));
  if (query.from) where.push(gte(chunks.entryDate, query.from));
  if (query.to) where.push(lte(chunks.entryDate, query.to));
  if (query.type) where.push(eq(entries.type, query.type));
  return where;
}

async function keywordHits(tx: Transaction, query: SearchQuery): Promise<RankedHit[]> {
  const tsQuery = sql`websearch_to_tsquery('simple', ${query.q})`;
  return tx
    .select({ entryId: chunks.entryId, chunkId: chunks.id })
    .from(chunks)
    .innerJoin(entries, eq(entries.id, chunks.entryId))
    .innerJoin(diaries, eq(diaries.id, chunks.diaryId))
    .where(and(sql`${chunks.tsv} @@ ${tsQuery}`, ...filters(query)))
    .orderBy(sql`ts_rank_cd(${chunks.tsv}, ${tsQuery}) DESC`, sql`${chunks.entryDate} DESC`)
    .limit(CANDIDATES_PER_METHOD);
}

async function semanticHits(
  tx: Transaction,
  query: SearchQuery,
  vector: number[],
): Promise<RankedHit[]> {
  // With filters, a plain HNSW scan can stop before it finds enough rows that pass them;
  // iterative scans keep going (pgvector 0.8+). Their order is approximate, so re-sort after.
  await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
  await tx.execute(sql.raw(`SET LOCAL hnsw.ef_search = ${String(HNSW_EF_SEARCH)}`));
  const distance = sql<number>`${chunks.embedding} <=> ${JSON.stringify(vector)}::vector`;
  const nearest = tx.$with('nearest').as(
    tx
      .select({ entryId: chunks.entryId, chunkId: chunks.id, distance: distance.as('distance') })
      .from(chunks)
      .innerJoin(entries, eq(entries.id, chunks.entryId))
      .innerJoin(diaries, eq(diaries.id, chunks.diaryId))
      .where(and(sql`${chunks.embedding} IS NOT NULL`, ...filters(query)))
      .orderBy(distance)
      .limit(CANDIDATES_PER_METHOD),
  );
  const rows = await tx
    .with(nearest)
    .select({ entryId: nearest.entryId, chunkId: nearest.chunkId })
    .from(nearest)
    .orderBy(nearest.distance);
  return rows;
}

/** Decrypts only what is shown: the chosen chunk and the entry title of each result. */
async function describe(
  tx: Transaction,
  cipher: UserCipher,
  q: string,
  top: ReturnType<typeof fuseByEntry>,
): Promise<SearchResult[]> {
  if (top.length === 0) return [];
  const rows = await tx
    .select({
      chunkId: chunks.id,
      source: chunks.source,
      textEnc: chunks.textEnc,
      chunkKeyVersion: chunks.keyVersion,
      startSec: chunks.startSec,
      endSec: chunks.endSec,
      entryId: entries.id,
      diaryId: entries.diaryId,
      entryDate: entries.entryDate,
      type: entries.type,
      titleEnc: entries.titleEnc,
      entryKeyVersion: entries.keyVersion,
    })
    .from(chunks)
    .innerJoin(entries, eq(entries.id, chunks.entryId))
    .where(
      inArray(
        chunks.id,
        top.map((hit) => hit.chunkId),
      ),
    );
  const byChunk = new Map(rows.map((row) => [row.chunkId, row]));

  return top.flatMap((hit) => {
    const row = byChunk.get(hit.chunkId);
    if (!row) return [];
    const text = cipher.decrypt(CHUNK_FIELDS.text, row.chunkId, row.textEnc, row.chunkKeyVersion);
    return [
      {
        entryId: row.entryId,
        diaryId: row.diaryId,
        entryDate: row.entryDate,
        type: row.type,
        title: cipher.decryptNullable(
          ENTRY_FIELDS.title,
          row.entryId,
          row.titleEnc,
          row.entryKeyVersion,
        ),
        source: row.source,
        snippet: makeSnippet(text, q),
        startSec: row.startSec,
        endSec: row.endSec,
        score: hit.score,
      },
    ];
  });
}
