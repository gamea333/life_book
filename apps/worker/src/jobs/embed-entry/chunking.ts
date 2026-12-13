import type { TranscriptSegment } from '@lifebook/shared';

/**
 * Chunk sizes in characters (Section 16.1). About 1,200 characters is ~300 tokens of English;
 * scripts such as Devanagari take more tokens per character, and this still fits E5's 512-token
 * window. The overlap (~50 tokens) keeps a sentence cut at a boundary findable from either side.
 */
export const CHUNK_TARGET_CHARS = 1_200;
export const CHUNK_OVERLAP_CHARS = 200;

export interface TextChunk {
  text: string;
  /** Seconds into the recording, for transcript chunks. */
  startSec: number | null;
  endSec: number | null;
}

/** Sentences (or, for one very long sentence, word runs) no longer than `max` characters. */
function pieces(text: string, max: number): string[] {
  const sentences = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?।])\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= max) {
      out.push(sentence);
      continue;
    }
    let run = '';
    for (const word of sentence.split(' ')) {
      if (run && run.length + word.length + 1 > max) {
        out.push(run);
        run = '';
      }
      // A single "word" longer than a chunk (a pasted blob) is cut hard.
      for (let i = 0; i + max < word.length; i += max) out.push(word.slice(i, i + max));
      const rest = word.length > max ? word.slice(word.length - (word.length % max || max)) : word;
      run = run ? `${run} ${rest}` : rest;
    }
    if (run) out.push(run);
  }
  return out;
}

/**
 * Groups items in order into chunks of about `target` characters. Each chunk after the first
 * starts with the trailing items of the previous one, up to `overlap` characters.
 */
function group<T>(items: T[], size: (item: T) => number, target: number, overlap: number): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let length = 0;
  let fresh = 0;
  for (const item of items) {
    if (fresh > 0 && length + size(item) > target) {
      chunks.push(current);
      const carried: T[] = [];
      let carriedLength = 0;
      for (let i = current.length - 1; i >= 0; i -= 1) {
        const piece = current[i] as T;
        if (carriedLength + size(piece) > overlap) break;
        carried.unshift(piece);
        carriedLength += size(piece) + 1;
      }
      current = carried;
      length = carriedLength;
      fresh = 0;
    }
    current.push(item);
    length += size(item) + 1;
    fresh += 1;
  }
  if (fresh > 0) chunks.push(current);
  return chunks;
}

/** Plain text (an entry, a summary) cut into overlapping chunks at sentence boundaries. */
export function chunkText(
  text: string,
  target = CHUNK_TARGET_CHARS,
  overlap = CHUNK_OVERLAP_CHARS,
): TextChunk[] {
  const parts = pieces(text, target);
  return group(parts, (p) => p.length, target, overlap).map((run) => ({
    text: run.join(' '),
    startSec: null,
    endSec: null,
  }));
}

/**
 * A transcript cut into overlapping chunks at segment boundaries, each with the times of its
 * first and last segment so a search result can open the recording at the right moment.
 */
export function chunkTranscript(
  segments: TranscriptSegment[],
  target = CHUNK_TARGET_CHARS,
  overlap = CHUNK_OVERLAP_CHARS,
): TextChunk[] {
  // A long segment is split; its pieces share the segment's times.
  const pieced = segments.flatMap((s) =>
    pieces(s.text, target).map((text) => ({ text, start: s.start, end: s.end })),
  );
  return group(pieced, (p) => p.text.length, target, overlap).map((run) => ({
    text: run.map((p) => p.text).join(' '),
    startSec: run[0]?.start ?? null,
    endSec: run.at(-1)?.end ?? null,
  }));
}
