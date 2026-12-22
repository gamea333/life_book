import {
  AiConsentRequiredError,
  AiUnavailableError,
  DeferredError,
  type AiGateway,
} from '@lifebook/ai-gateway';
import { CHUNK_FIELDS, ENTRY_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import type { EntryType } from '@lifebook/shared';
import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';

const { chunks, diaries, entries } = schema;

/** HNSW candidate list; larger finds more true neighbours at some cost. */
const HNSW_EF_SEARCH = 100;

/** What a search or a question may look at. Deleted and locked content is always excluded. */
export interface RetrievalScope {
  diaryIds?: string[] | undefined;
  from?: string | undefined;
  to?: string | undefined;
  type?: EntryType | undefined;
  /** Only diaries with AI on (Ask sends sources to a model; others must never be sent). */
  aiOnly?: boolean | undefined;
}

export interface ChunkHit {
  entryId: string;
  chunkId: string;
  entryDate: string;
}

export interface NearHit extends ChunkHit {
  /** Cosine similarity to the query, -1..1 (1 = same direction). */
  similarity: number;
}

/** A chunk ready to show or to quote: decrypted text and where it comes from. */
export interface LoadedChunk {
  chunkId: string;
  entryId: string;
  diaryId: string;
  entryDate: string;
  type: EntryType;
  title: string | null;
  source: 'text' | 'transcript' | 'summary';
  text: string;
  startSec: number | null;
  endSec: number | null;
}

export function scopeFilters(scope: RetrievalScope): SQL[] {
  const where: SQL[] = [
    isNull(entries.deletedAt),
    isNull(diaries.deletedAt),
    eq(diaries.locked, false),
  ];
  if (scope.diaryIds?.length) where.push(inArray(chunks.diaryId, scope.diaryIds));
  if (scope.from) where.push(gte(chunks.entryDate, scope.from));
  if (scope.to) where.push(lte(chunks.entryDate, scope.to));
  if (scope.type) where.push(eq(entries.type, scope.type));
  if (scope.aiOnly) where.push(eq(diaries.aiEnabled, true));
  return where;
}

/** `websearch_to_tsquery` with the `simple` configuration: words match as typed (Hinglish too). */
export const webSearch = (text: string): SQL => sql`websearch_to_tsquery('simple', ${text})`;

/** Chunks matching a full-text query, best `ts_rank_cd` first. */
export function keywordChunks(
  tx: Transaction,
  tsQuery: SQL,
  scope: RetrievalScope,
  limit: number,
): Promise<ChunkHit[]> {
  return tx
    .select({ entryId: chunks.entryId, chunkId: chunks.id, entryDate: chunks.entryDate })
    .from(chunks)
    .innerJoin(entries, eq(entries.id, chunks.entryId))
    .innerJoin(diaries, eq(diaries.id, chunks.diaryId))
    .where(and(sql`${chunks.tsv} @@ ${tsQuery}`, ...scopeFilters(scope)))
    .orderBy(sql`ts_rank_cd(${chunks.tsv}, ${tsQuery}) DESC`, sql`${chunks.entryDate} DESC`)
    .limit(limit);
}

/** The chunks nearest to `vector` by cosine distance (HNSW), nearest first. */
export async function nearestChunks(
  tx: Transaction,
  vector: number[],
  scope: RetrievalScope,
  limit: number,
): Promise<NearHit[]> {
  // With filters, a plain HNSW scan can stop before it finds enough rows that pass them;
  // iterative scans keep going (pgvector 0.8+). Their order is approximate, so re-sort after.
  await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
  await tx.execute(sql.raw(`SET LOCAL hnsw.ef_search = ${String(HNSW_EF_SEARCH)}`));
  const distance = sql<number>`${chunks.embedding} <=> ${JSON.stringify(vector)}::vector`;
  const nearest = tx.$with('nearest').as(
    tx
      .select({
        entryId: chunks.entryId,
        chunkId: chunks.id,
        entryDate: chunks.entryDate,
        distance: distance.as('distance'),
      })
      .from(chunks)
      .innerJoin(entries, eq(entries.id, chunks.entryId))
      .innerJoin(diaries, eq(diaries.id, chunks.diaryId))
      .where(and(sql`${chunks.embedding} IS NOT NULL`, ...scopeFilters(scope)))
      .orderBy(distance)
      .limit(limit),
  );
  const rows = await tx
    .with(nearest)
    .select({
      entryId: nearest.entryId,
      chunkId: nearest.chunkId,
      entryDate: nearest.entryDate,
      distance: nearest.distance,
    })
    .from(nearest)
    .orderBy(nearest.distance);
  return rows.map(({ distance: d, ...hit }) => ({ ...hit, similarity: 1 - d }));
}

/**
 * Embeds a search or question. Returns null when the model is not
 * available right now, so callers can fall back to keywords.
 */
export async function embedQuery(
  gateway: Pick<AiGateway, 'embed'>,
  userId: string,
  text: string,
): Promise<number[] | null> {
  try {
    const { vectors } = await gateway.embed([text], { userId, lane: 'interactive' }, 'query');
    return vectors[0] ?? null;
  } catch (error) {
    if (
      error instanceof AiUnavailableError ||
      error instanceof DeferredError ||
      // Only with a cloud embedder: without consent, search by keywords.
      error instanceof AiConsentRequiredError
    ) {
      return null;
    }
    throw error;
  }
}

/** Decrypts the given chunks and their entries' titles, in the order of `chunkIds`. */
export async function loadChunks(
  tx: Transaction,
  cipher: UserCipher,
  chunkIds: string[],
): Promise<LoadedChunk[]> {
  if (chunkIds.length === 0) return [];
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
    .where(inArray(chunks.id, chunkIds));
  const byId = new Map(rows.map((row) => [row.chunkId, row]));
  return chunkIds.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        chunkId: row.chunkId,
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
        text: cipher.decrypt(CHUNK_FIELDS.text, row.chunkId, row.textEnc, row.chunkKeyVersion),
        startSec: row.startSec,
        endSec: row.endSec,
      },
    ];
  });
}
