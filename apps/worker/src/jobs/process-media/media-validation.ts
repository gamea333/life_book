import { PHOTO_LIMITS, type MediaEntryType, type MediaLimit } from '@lifebook/shared';
import { PermanentJobError } from '../../runtime/job-errors';

/** What ffprobe found in a file (see ffprobe.ts). */
export interface MediaProbe {
  /** Seconds; null when the container does not say (MediaRecorder WebM files). */
  durationSeconds: number | null;
  audio: { codec: string } | null;
  video: { codec: string; width: number; height: number; pixelFormat?: string } | null;
}

export const ALLOWED_AUDIO_CODECS: ReadonlySet<string> = new Set([
  'opus',
  'vorbis',
  'aac',
  'mp3',
  'flac',
  'alac',
  'pcm_u8',
  'pcm_s16le',
  'pcm_s24le',
  'pcm_s32le',
  'pcm_f32le',
]);

export const ALLOWED_VIDEO_CODECS: ReadonlySet<string> = new Set([
  'h264',
  'hevc',
  'vp8',
  'vp9',
  'av1',
  'mpeg4',
]);

/** Shortest recording worth keeping; shorter files are empty or broken. */
export const MIN_DURATION_SECONDS = 0.1;
/** Slack over the limit for clients that measure their own duration slightly differently. */
export const DURATION_TOLERANCE_SECONDS = 1;

type LengthLimit = Pick<MediaLimit, 'maxDurationSeconds'>;

/** Seconds of input worth transcoding: the limit plus slack, so long files stop early. */
export function transcodeWindowSeconds({ maxDurationSeconds }: LengthLimit): number {
  return maxDurationSeconds + DURATION_TOLERANCE_SECONDS + 9;
}

/**
 * Rejects files whose contents are not what the entry needs: a playable stream of an accepted
 * codec. The container was already checked by sniffing; the duration is checked here when the
 * file states it and again on the transcoded result (assertDuration).
 */
export function validateProbe(probe: MediaProbe, type: MediaEntryType, limit: LengthLimit): void {
  if (type === 'video') {
    if (!probe.video)
      throw new PermanentJobError('MEDIA_INVALID', 'A video entry needs a video stream');
    if (!ALLOWED_VIDEO_CODECS.has(probe.video.codec)) {
      throw new PermanentJobError(
        'MEDIA_INVALID',
        `Video codec ${probe.video.codec} is not supported`,
      );
    }
    if (probe.video.width < 2 || probe.video.height < 2) {
      throw new PermanentJobError('MEDIA_INVALID', 'The video has no picture size');
    }
  }
  if (type === 'audio' && !probe.audio) {
    throw new PermanentJobError('MEDIA_INVALID', 'An audio entry needs an audio stream');
  }
  if (probe.audio && !ALLOWED_AUDIO_CODECS.has(probe.audio.codec)) {
    throw new PermanentJobError(
      'MEDIA_INVALID',
      `Audio codec ${probe.audio.codec} is not supported`,
    );
  }
  if (probe.durationSeconds !== null) assertDuration(probe.durationSeconds, type, limit);
}

/** A photo is one JPEG picture, small enough to decode on a small server (ENT-14). */
export function validatePhoto(probe: MediaProbe): void {
  if (probe.video?.codec !== 'mjpeg') {
    throw new PermanentJobError('MEDIA_INVALID', 'A photo entry needs a JPEG picture');
  }
  const { width, height } = probe.video;
  if (Math.min(width, height) < 1 || Math.max(width, height) > PHOTO_LIMITS.maxSide) {
    throw new PermanentJobError(
      'MEDIA_INVALID',
      `A photo can be at most ${String(PHOTO_LIMITS.maxSide)} pixels on each side`,
    );
  }
}

export function assertDuration(
  durationSeconds: number,
  type: MediaEntryType,
  { maxDurationSeconds }: LengthLimit,
): void {
  if (!Number.isFinite(durationSeconds) || durationSeconds < MIN_DURATION_SECONDS) {
    throw new PermanentJobError('MEDIA_INVALID', 'The recording is empty');
  }
  if (durationSeconds > maxDurationSeconds + DURATION_TOLERANCE_SECONDS) {
    throw new PermanentJobError(
      'MEDIA_TOO_LONG',
      `A ${type} entry can be at most ${String(maxDurationSeconds)} seconds`,
    );
  }
}
