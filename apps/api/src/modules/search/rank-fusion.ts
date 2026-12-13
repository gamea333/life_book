/** The usual Reciprocal Rank Fusion constant (Cormack et al., 2009; Section 16.2). */
export const RRF_K = 60;

export interface RankedHit {
  entryId: string;
  chunkId: string;
}

export interface FusedHit {
  entryId: string;
  /** The chunk to show: the best keyword match if there is one (it holds the words searched for). */
  chunkId: string;
  score: number;
}

/**
 * Fuses ranked chunk lists into one ranking of entries. Each list counts an entry once, at the
 * rank of its best chunk; an entry scores the sum of 1 / (k + rank) over the lists it appears in.
 * Ties keep the order of the first list.
 */
export function fuseByEntry(lists: RankedHit[][], k = RRF_K): FusedHit[] {
  const fused = new Map<string, FusedHit>();
  for (const list of lists) {
    const seen = new Set<string>();
    for (const hit of list) {
      if (seen.has(hit.entryId)) continue;
      seen.add(hit.entryId);
      const rank = seen.size;
      const current = fused.get(hit.entryId);
      if (current) current.score += 1 / (k + rank);
      else
        fused.set(hit.entryId, {
          entryId: hit.entryId,
          chunkId: hit.chunkId,
          score: 1 / (k + rank),
        });
    }
  }
  return [...fused.values()].sort((a, b) => b.score - a.score);
}
