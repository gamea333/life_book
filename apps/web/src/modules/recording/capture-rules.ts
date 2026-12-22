import { isAllowedMimeType, type MediaEntryType, type MediaLimit } from '@lifebook/shared';

/**
 * Recorder formats to try, best first. H.264 video comes first because the server can keep it as
 * it is; browsers without it record WebM, which has to be converted.
 */
const RECORDER_MIME_TYPES: Record<MediaEntryType, readonly string[]> = {
  audio: ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'],
  video: [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
  ],
};

/** The first format this browser can record that the server accepts, or null. */
export function pickRecorderMime(
  type: MediaEntryType,
  isTypeSupported: (mime: string) => boolean,
): string | null {
  return (
    RECORDER_MIME_TYPES[type].find(
      (mime) => isAllowedMimeType(type, mime) && isTypeSupported(mime),
    ) ?? null
  );
}

/** A plain-language reason why the microphone or camera could not be used. */
export function captureErrorMessage(type: MediaEntryType, error: unknown): string {
  const device = type === 'audio' ? 'microphone' : 'camera and microphone';
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `Lifebook isn’t allowed to use your ${device}. Allow access in your browser’s site settings, then try again.`;
    case 'NotFoundError':
    case 'OverconstrainedError':
      return `No ${device} was found. Connect one and try again.`;
    case 'NotReadableError':
    case 'AbortError':
      return `Your ${device} is in use by another app. Close it and try again.`;
    case 'NotSupportedError':
      return `This browser can’t record ${type}. Try a recent Chrome, Edge, Firefox or Safari, or upload a file instead.`;
    default:
      return `Couldn’t start the ${device}. Try again, or upload a file instead.`;
  }
}

export type FileCheck =
  { ok: true; type: MediaEntryType; mime: string } | { ok: false; message: string };

const megabytes = (bytes: number) => `${String(Math.round(bytes / (1024 * 1024)))} MB`;

export type MediaLimits = Record<MediaEntryType, MediaLimit>;

/** Whether a chosen file can become a voice or video entry (ENT-3..5), before uploading it. */
export function checkMediaFile(
  file: { type: string; size: number },
  limits: MediaLimits,
): FileCheck {
  const kind = file.type.split('/')[0];
  const type: MediaEntryType | null =
    kind === 'audio' ? 'audio' : kind === 'video' ? 'video' : null;
  if (!type || !isAllowedMimeType(type, file.type)) {
    return {
      ok: false,
      message: 'Choose an audio file (MP3, M4A, WAV, WebM, Ogg) or a video (MP4, MOV, WebM).',
    };
  }
  const limit = limits[type];
  if (file.size > limit.maxBytes) {
    return {
      ok: false,
      message: `That file is ${megabytes(file.size)}; ${type === 'audio' ? 'audio' : 'videos'} can be up to ${megabytes(limit.maxBytes)}.`,
    };
  }
  if (file.size === 0) return { ok: false, message: 'That file is empty.' };
  return { ok: true, type, mime: file.type };
}

/** A reason a known duration is over the limit for its type, or null. */
export function durationProblem(
  type: MediaEntryType,
  seconds: number | undefined,
  limits: MediaLimits,
): string | null {
  const max = limits[type].maxDurationSeconds;
  if (seconds === undefined || seconds <= max) return null;
  return `That ${type === 'audio' ? 'recording' : 'video'} is ${formatDuration(seconds)} long; the limit is ${formatDuration(max)}.`;
}

/** `75` → `1:15`, `3725` → `1:02:05`. */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = String(s % 60).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${String(minutes)}:${seconds}`;
}
