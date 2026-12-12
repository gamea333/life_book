import { describe, expect, it } from 'vitest';
import { PermanentJobError } from '../../runtime/job-errors';
import { assertDuration, validateProbe, type MediaProbe } from './media-validation';

const audioOnly: MediaProbe = { durationSeconds: 60, audio: { codec: 'opus' }, video: null };
const video: MediaProbe = {
  durationSeconds: 60,
  audio: { codec: 'aac' },
  video: { codec: 'h264', width: 1280, height: 720 },
};

const codeOf = (fn: () => void) => {
  try {
    fn();
  } catch (error) {
    return error instanceof PermanentJobError ? error.code : String(error);
  }
  return null;
};

describe('validateProbe', () => {
  it('accepts normal recordings', () => {
    expect(
      codeOf(() => {
        validateProbe(audioOnly, 'audio');
      }),
    ).toBeNull();
    expect(
      codeOf(() => {
        validateProbe(video, 'video');
      }),
    ).toBeNull();
    // A video file is fine for an audio entry; only its sound is used.
    expect(
      codeOf(() => {
        validateProbe(video, 'audio');
      }),
    ).toBeNull();
    // A silent video is allowed.
    expect(
      codeOf(() => {
        validateProbe({ ...video, audio: null }, 'video');
      }),
    ).toBeNull();
    // MediaRecorder WebM files do not state their duration; it is checked after transcoding.
    expect(
      codeOf(() => {
        validateProbe({ ...audioOnly, durationSeconds: null }, 'audio');
      }),
    ).toBeNull();
  });

  it.each([
    ['audio entry without sound', { ...audioOnly, audio: null }, 'audio'],
    ['video entry without picture', audioOnly, 'video'],
    ['unsupported audio codec', { ...audioOnly, audio: { codec: 'wmav2' } }, 'audio'],
    [
      'unsupported video codec',
      { ...video, video: { codec: 'wmv3', width: 640, height: 480 } },
      'video',
    ],
    ['video without size', { ...video, video: { codec: 'h264', width: 0, height: 0 } }, 'video'],
    ['empty recording', { ...audioOnly, durationSeconds: 0 }, 'audio'],
  ] as const)('rejects %s', (_name, probe, type) => {
    expect(
      codeOf(() => {
        validateProbe(probe, type);
      }),
    ).toBe('MEDIA_INVALID');
  });
});

describe('assertDuration', () => {
  it('allows the limit plus a second of slack', () => {
    expect(
      codeOf(() => {
        assertDuration(30 * 60 + 1, 'audio');
      }),
    ).toBeNull();
    expect(
      codeOf(() => {
        assertDuration(10 * 60 + 1, 'video');
      }),
    ).toBeNull();
  });

  it('rejects recordings over the limit', () => {
    expect(
      codeOf(() => {
        assertDuration(30 * 60 + 2, 'audio');
      }),
    ).toBe('MEDIA_TOO_LONG');
    expect(
      codeOf(() => {
        assertDuration(10 * 60 + 2, 'video');
      }),
    ).toBe('MEDIA_TOO_LONG');
  });

  it('rejects empty or unreadable durations', () => {
    expect(
      codeOf(() => {
        assertDuration(0.01, 'audio');
      }),
    ).toBe('MEDIA_INVALID');
    expect(
      codeOf(() => {
        assertDuration(Number.NaN, 'audio');
      }),
    ).toBe('MEDIA_INVALID');
  });
});
