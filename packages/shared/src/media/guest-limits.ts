import { MEDIA_LIMITS, type MediaEntryType } from './media-limits';

/** What one guest of the live demo may add (DEMO-2). Sized for a very small server. */
export const GUEST_LIMITS = {
  /** The demo and everything in it is deleted after this long. */
  lifetimeHours: 24,
  recordingSeconds: 60,
  /** Voice and video entries, counting deleted ones. */
  recordings: 5,
  /** Entries of any kind, counting deleted ones. */
  entries: 60,
  storageBytes: 100 * 1024 * 1024,
} as const;

export interface MediaLimit {
  maxBytes: number;
  maxDurationSeconds: number;
  mimeTypes: readonly string[];
}

/** The size and length limits for a recording by a guest or by a normal account. */
export function mediaLimitsFor(type: MediaEntryType, { guest }: { guest: boolean }): MediaLimit {
  const limits = MEDIA_LIMITS[type];
  if (!guest) return limits;
  return {
    ...limits,
    maxBytes: Math.min(limits.maxBytes, GUEST_LIMITS.storageBytes),
    maxDurationSeconds: GUEST_LIMITS.recordingSeconds,
  };
}
