import { describe, expect, it } from 'vitest';
import { mergeChunkTranscripts } from './merge-segments';

describe('mergeChunkTranscripts', () => {
  it('keeps speech from the overlap once', () => {
    const merged = mergeChunkTranscripts(
      [
        {
          start: 0,
          language: 'en',
          segments: [
            { start: 0, end: 595, text: 'first part' },
            // Heard by both chunks. Both copies' middles fall before the split point (599),
            // so only the first chunk keeps it.
            { start: 597, end: 600, text: 'the boundary' },
          ],
        },
        {
          start: 598,
          language: null,
          segments: [
            { start: 598, end: 599.8, text: 'the boundary' },
            { start: 600, end: 700, text: 'second part' },
          ],
        },
      ],
      2,
    );
    expect(merged.segments.map((s) => s.text)).toEqual([
      'first part',
      'the boundary',
      'second part',
    ]);
    expect(merged.text).toBe('first part the boundary second part');
    expect(merged.language).toBe('en');
  });

  it('returns time-ordered segments that never run backwards', () => {
    const merged = mergeChunkTranscripts(
      [
        { start: 598, language: null, segments: [{ start: 600, end: 650, text: 'b' }] },
        {
          start: 0,
          language: null,
          segments: [
            { start: 10, end: 5, text: 'a' },
            { start: 0, end: 1, text: '   ' },
          ],
        },
      ],
      2,
    );
    expect(merged.segments).toEqual([
      { start: 10, end: 10, text: 'a' },
      { start: 600, end: 650, text: 'b' },
    ]);
  });

  it('is empty when nothing was said', () => {
    expect(mergeChunkTranscripts([{ start: 0, language: null, segments: [] }], 2)).toEqual({
      language: null,
      text: '',
      segments: [],
    });
  });
});
