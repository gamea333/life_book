import type { TranscriptSegment } from '@lifebook/shared';

/** One chunk's recognised speech, with times already counted from the start of the recording. */
export interface ChunkTranscript {
  start: number;
  language: string | null;
  segments: TranscriptSegment[];
}

export interface MergedTranscript {
  language: string | null;
  text: string;
  segments: TranscriptSegment[];
}

/**
 * Joins chunk transcripts into one. Each overlap is split at its middle: a segment belongs to the
 * chunk in whose half its midpoint falls, so speech heard by two chunks is kept once. The result
 * is in time order with no segment ending before it starts.
 */
export function mergeChunkTranscripts(
  chunks: ChunkTranscript[],
  overlapSeconds: number,
): MergedTranscript {
  const ordered = [...chunks].sort((a, b) => a.start - b.start);
  const kept: TranscriptSegment[] = [];
  ordered.forEach((chunk, i) => {
    const next = ordered[i + 1];
    const from = i === 0 ? Number.NEGATIVE_INFINITY : chunk.start + overlapSeconds / 2;
    const to = next ? next.start + overlapSeconds / 2 : Number.POSITIVE_INFINITY;
    for (const segment of chunk.segments) {
      const text = segment.text.trim();
      const middle = (segment.start + segment.end) / 2;
      if (text && middle >= from && middle < to) kept.push({ ...segment, text });
    }
  });

  kept.sort((a, b) => a.start - b.start);
  const segments = kept.map((segment, i) => {
    const previous = kept[i - 1];
    const start = previous ? Math.max(segment.start, previous.start) : segment.start;
    return { start, end: Math.max(segment.end, start), text: segment.text };
  });

  return {
    language: ordered.find((c) => c.language)?.language ?? null,
    text: segments.map((s) => s.text).join(' '),
    segments,
  };
}
