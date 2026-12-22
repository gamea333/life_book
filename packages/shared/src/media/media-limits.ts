/** Accepted upload formats and limits per media entry type (ENT-3..5, docs/SPEC.md Section 22.3). */
export const MEDIA_LIMITS = {
  audio: {
    maxBytes: 200 * 1024 * 1024,
    maxDurationSeconds: 30 * 60,
    mimeTypes: [
      'audio/webm',
      'audio/ogg',
      'audio/mp4',
      'audio/x-m4a',
      'audio/aac',
      'audio/mpeg',
      'audio/wav',
      'audio/x-wav',
      'audio/wave',
    ],
  },
  video: {
    maxBytes: 500 * 1024 * 1024,
    maxDurationSeconds: 10 * 60,
    mimeTypes: ['video/webm', 'video/mp4', 'video/quicktime'],
  },
} as const satisfies Record<
  string,
  { maxBytes: number; maxDurationSeconds: number; mimeTypes: readonly string[] }
>;

export type MediaEntryType = keyof typeof MEDIA_LIMITS;

/**
 * Photo entries (ENT-14). Clients shrink a photo and send it as an upright JPEG, which also keeps
 * uploads small and leaves its location behind; `maxSide` keeps decoding within a small server.
 */
export const PHOTO_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxSide: 4096,
  mimeTypes: ['image/jpeg'],
} as const;

/** Entries that start with a file. */
export type UploadEntryType = MediaEntryType | 'image';

/** `Audio/WebM;codecs=opus` → `audio/webm` (MediaRecorder adds codec parameters). */
export function baseMimeType(mime: string): string {
  return (mime.split(';')[0] ?? '').trim().toLowerCase();
}

export function isAllowedMimeType(type: UploadEntryType, mime: string): boolean {
  const { mimeTypes } = type === 'image' ? PHOTO_LIMITS : MEDIA_LIMITS[type];
  return (mimeTypes as readonly string[]).includes(baseMimeType(mime));
}
