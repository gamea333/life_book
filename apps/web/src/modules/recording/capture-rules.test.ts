import { MEDIA_LIMITS, mediaLimitsFor } from '@lifebook/shared';
import { describe, expect, it } from 'vitest';
import {
  captureErrorMessage,
  checkMediaFile,
  durationProblem,
  formatDuration,
  pickRecorderMime,
} from './capture-rules';

describe('capture rules', () => {
  it('picks the best recorder format the browser supports', () => {
    expect(pickRecorderMime('audio', () => true)).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMime('audio', (m) => m === 'audio/mp4')).toBe('audio/mp4');
    expect(pickRecorderMime('video', () => true)).toMatch(/^video\/mp4;codecs=avc1/);
    expect(pickRecorderMime('video', (m) => m === 'video/mp4')).toBe('video/mp4');
    expect(pickRecorderMime('video', () => false)).toBeNull();
  });

  it('explains why a device could not be used', () => {
    const denied = new DOMException('denied', 'NotAllowedError');
    expect(captureErrorMessage('audio', denied)).toMatch(/allowed to use your microphone/);
    const missing = new DOMException('none', 'NotFoundError');
    expect(captureErrorMessage('video', missing)).toMatch(/No camera and microphone/);
    expect(captureErrorMessage('audio', new Error('?'))).toMatch(/Couldn’t start/);
  });

  it('accepts supported audio and video files within the size limit', () => {
    expect(checkMediaFile({ type: 'audio/mpeg', size: 1000 }, MEDIA_LIMITS)).toEqual({
      ok: true,
      type: 'audio',
      mime: 'audio/mpeg',
    });
    expect(checkMediaFile({ type: 'video/quicktime', size: 1000 }, MEDIA_LIMITS)).toMatchObject({
      ok: true,
      type: 'video',
    });
    expect(checkMediaFile({ type: 'image/png', size: 1000 }, MEDIA_LIMITS)).toMatchObject({
      ok: false,
    });
    expect(checkMediaFile({ type: 'audio/flac', size: 1000 }, MEDIA_LIMITS)).toMatchObject({
      ok: false,
    });
    expect(
      checkMediaFile({ type: 'audio/mpeg', size: 300 * 1024 * 1024 }, MEDIA_LIMITS),
    ).toMatchObject({
      ok: false,
      message: expect.stringMatching(/up to 200 MB/) as unknown,
    });
  });

  it('flags recordings over the duration limit', () => {
    expect(durationProblem('video', 601, MEDIA_LIMITS)).toMatch(/10:01 long; the limit is 10:00/);
    expect(durationProblem('video', 600, MEDIA_LIMITS)).toBeNull();
    expect(durationProblem('audio', undefined, MEDIA_LIMITS)).toBeNull();
  });

  it('holds guests of the demo to one-minute clips', () => {
    const guest = {
      audio: mediaLimitsFor('audio', { guest: true }),
      video: mediaLimitsFor('video', { guest: true }),
    };
    expect(durationProblem('video', 61, guest)).toMatch(/the limit is 1:00/);
    expect(durationProblem('audio', 60, guest)).toBeNull();
    expect(checkMediaFile({ type: 'video/mp4', size: 101 * 1024 * 1024 }, guest)).toMatchObject({
      ok: false,
    });
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(75.9)).toBe('1:15');
    expect(formatDuration(3725)).toBe('1:02:05');
  });
});
