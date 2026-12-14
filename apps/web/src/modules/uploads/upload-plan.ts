/** Pure planning for resumable multipart uploads (docs/SPEC.md Section 9.3). */

export interface PartLayout {
  sizeBytes: number;
  partSize: number;
  partCount: number;
}

/** Byte range `[start, end)` of a 1-based part. Every part but the last is `partSize` long. */
export function partRange(layout: PartLayout, partNumber: number): { start: number; end: number } {
  const start = (partNumber - 1) * layout.partSize;
  return { start, end: Math.min(start + layout.partSize, layout.sizeBytes) };
}

/** Part numbers the server does not have yet, in order. */
export function missingParts(
  layout: PartLayout,
  uploaded: readonly { partNumber: number }[],
): number[] {
  const done = new Set(uploaded.map((p) => p.partNumber));
  const missing: number[] = [];
  for (let n = 1; n <= layout.partCount; n++) if (!done.has(n)) missing.push(n);
  return missing;
}

/** Bytes already stored on the server. */
export const uploadedBytes = (uploaded: readonly { sizeBytes: number }[]) =>
  uploaded.reduce((sum, part) => sum + part.sizeBytes, 0);

/** Exponential backoff with full jitter: up to 1 s, 2 s, 4 s … capped at 30 s. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(ceiling * (0.5 + random() * 0.5));
}

/** Whole percent, never 100 until the server confirms the upload. */
export function percentOf(sent: number, total: number, confirmed: boolean): number {
  if (confirmed) return 100;
  if (total <= 0) return 0;
  return Math.min(99, Math.floor((sent / total) * 100));
}
