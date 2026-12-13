import type { EntryInsight } from '@lifebook/shared';

/** Under this many words an entry gets a local summary and no AI call (Section 15.3, rule 4). */
export const TINY_ENTRY_WORDS = 40;
/** Text entries up to this long may share one analysis call with others from the same day. */
export const BATCH_MAX_WORDS = 300;
/** At most this many entries in one call (Section 15.3, rule 5). */
export const BATCH_MAX_ENTRIES = 5;
/** Longer inputs are condensed in parts first (Section 15.3, rule 7). */
export const SINGLE_CALL_MAX_TOKENS = 6_000;
/** Target size of each part when condensing. */
export const CONDENSE_PART_TOKENS = 3_000;
/** Most model calls one long entry may use, condensing and final analysis together. */
export const MAX_CALLS_PER_ENTRY = 8;

/** A rough count that errs high: about four characters per token in English. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

const SENTENCE_END = /(?<=[.!?।])\s+/u;

export function firstSentence(text: string, maxLength = 300): string {
  const sentence = text.trim().split(SENTENCE_END)[0] ?? '';
  return sentence.length > maxLength ? `${sentence.slice(0, maxLength - 1).trimEnd()}…` : sentence;
}

/** The no-AI insight for a tiny entry: its first sentence as the summary, nothing extracted. */
export function heuristicInsight(text: string): EntryInsight {
  return {
    summary: firstSentence(text),
    events: [],
    mood: null,
    tags: [],
    entities: { people: [], places: [], projects: [] },
    metrics: null,
  };
}

/**
 * Splits long text into parts for condensing, at sentence boundaries where possible. Parts are
 * about CONDENSE_PART_TOKENS, made larger when needed so that condensing plus the final call stay
 * within `maxCalls`.
 */
export function splitForCondensing(text: string, maxCalls = MAX_CALLS_PER_ENTRY): string[] {
  const maxParts = Math.max(1, maxCalls - 1);
  const partChars = Math.max(CONDENSE_PART_TOKENS * 4, Math.ceil(text.length / maxParts));
  const pieces: string[] = [];
  for (const sentence of text.split(SENTENCE_END)) {
    // A run-on "sentence" longer than a part is cut where it must be.
    for (let i = 0; i < sentence.length; i += partChars)
      pieces.push(sentence.slice(i, i + partChars));
  }
  const parts: string[] = [];
  let current = '';
  for (const piece of pieces) {
    if (current && current.length + piece.length + 1 > partChars) {
      parts.push(current);
      current = piece;
    } else {
      current = current ? `${current} ${piece}` : piece;
    }
  }
  if (current) parts.push(current);
  // Sentence boundaries can leave one part too many: fold the smallest tail into its neighbour.
  while (parts.length > maxParts) {
    const last = parts.pop() ?? '';
    parts[parts.length - 1] = `${parts.at(-1) ?? ''} ${last}`;
  }
  return parts;
}
