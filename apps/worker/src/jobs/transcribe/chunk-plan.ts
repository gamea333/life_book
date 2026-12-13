/** Speech recognition works on at most 10 minutes at a time (docs/SPEC.md Section 13.4). */
export const CHUNK_SECONDS = 600;
/** Neighbouring chunks share this much audio, so no word is cut in half at a boundary. */
export const OVERLAP_SECONDS = 2;

export interface AudioChunk {
  ordinal: number;
  /** Seconds from the start of the recording. */
  start: number;
  duration: number;
}

export interface ChunkOptions {
  chunkSeconds?: number;
  overlapSeconds?: number;
}

/**
 * Splits a recording into chunks of at most `chunkSeconds`, each starting `overlapSeconds` before
 * the previous one ends. 25 minutes → 0–600, 598–1198, 1196–1500.
 */
export function planChunks(
  totalSeconds: number,
  { chunkSeconds = CHUNK_SECONDS, overlapSeconds = OVERLAP_SECONDS }: ChunkOptions = {},
): AudioChunk[] {
  if (!(totalSeconds > 0)) return [];
  if (overlapSeconds >= chunkSeconds) throw new RangeError('overlap must be shorter than a chunk');
  const chunks: AudioChunk[] = [];
  for (let start = 0; ; start += chunkSeconds - overlapSeconds) {
    const duration = Math.min(chunkSeconds, totalSeconds - start);
    chunks.push({ ordinal: chunks.length, start, duration });
    if (start + duration >= totalSeconds) return chunks;
  }
}
