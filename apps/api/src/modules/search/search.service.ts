import type { AiGateway } from '@lifebook/ai-gateway';
import { AiUnavailableError } from '@lifebook/ai-gateway';
import type { UserCipher } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import type { SearchQuery, SearchResponse } from '@lifebook/shared';
import { fuseByEntry, type RankedHit } from './rank-fusion';
import { embedQuery, keywordChunks, loadChunks, nearestChunks, webSearch } from './retrieval';
import { makeSnippet } from './snippet';

/** Chunks taken from each of keyword and vector search before fusion (Section 16.2). */
export const CANDIDATES_PER_METHOD = 30;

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
    vector = await embedQuery(deps.gateway, userId, query.q);
    if (!vector) {
      // Hybrid search still answers from keywords; semantic-only search has nothing to give.
      if (query.mode === 'semantic')
        throw new AiUnavailableError('The search model is not available');
      deps.logger.warn({}, 'search fell back to keywords');
      degraded = true;
    }
  }

  return withUser(deps.db, userId, async (tx) => {
    const lists: RankedHit[][] = [];
    if (query.mode !== 'semantic') {
      lists.push(await keywordChunks(tx, webSearch(query.q), query, CANDIDATES_PER_METHOD));
    }
    if (vector) lists.push(await nearestChunks(tx, vector, query, CANDIDATES_PER_METHOD));
    const top = fuseByEntry(lists).slice(0, query.limit);
    const loaded = await loadChunks(
      tx,
      cipher,
      top.map((hit) => hit.chunkId),
    );
    const scores = new Map(top.map((hit) => [hit.chunkId, hit.score]));
    return {
      mode: query.mode,
      degraded,
      results: loaded.map((chunk) => ({
        entryId: chunk.entryId,
        diaryId: chunk.diaryId,
        entryDate: chunk.entryDate,
        type: chunk.type,
        title: chunk.title,
        source: chunk.source,
        snippet: makeSnippet(chunk.text, query.q),
        startSec: chunk.startSec,
        endSec: chunk.endSec,
        score: scores.get(chunk.chunkId) ?? 0,
      })),
    };
  });
}
