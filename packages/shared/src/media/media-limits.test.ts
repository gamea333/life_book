import { describe, expect, it } from 'vitest';
import { baseMimeType, isAllowedMimeType } from './media-limits';

describe('media limits', () => {
  it('strips codec parameters and case from mime types', () => {
    expect(baseMimeType('Audio/WebM;codecs=opus')).toBe('audio/webm');
    expect(baseMimeType(' video/mp4 ; codecs="avc1"')).toBe('video/mp4');
  });

  it('accepts only the formats of the entry type', () => {
    expect(isAllowedMimeType('audio', 'audio/webm;codecs=opus')).toBe(true);
    expect(isAllowedMimeType('video', 'video/quicktime')).toBe(true);
    expect(isAllowedMimeType('audio', 'video/mp4')).toBe(false);
    expect(isAllowedMimeType('video', 'application/x-msdownload')).toBe(false);
  });
});
