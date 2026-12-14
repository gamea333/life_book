import { describe, expect, it } from 'vitest';
import { moodWord } from './summary-queries';

describe('moodWord', () => {
  it('names an average mood score', () => {
    expect(moodWord(2)).toBe('very good');
    expect(moodWord(0.6)).toBe('good');
    expect(moodWord(0)).toBe('neutral');
    expect(moodWord(-0.5)).toBe('neutral');
    expect(moodWord(-1)).toBe('low');
    expect(moodWord(-2)).toBe('very low');
  });
});
