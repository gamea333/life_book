import { describe, expect, it } from 'vitest';
import { validateCitations } from './citations';

describe('validateCitations', () => {
  it('keeps valid citations in order of appearance', () => {
    expect(validateCitations('You started on 3 March [2], then pitched [1][2].', 3)).toEqual({
      text: 'You started on 3 March [2], then pitched [1][2].',
      cited: [2, 1],
    });
  });

  it('strips citations to sources that do not exist', () => {
    expect(validateCitations('It was in May [7]. You felt great [1, 9].', 2)).toEqual({
      text: 'It was in May. You felt great [1].',
      cited: [1],
    });
    expect(validateCitations('Nothing real [0] here [12].', 3)).toEqual({
      text: 'Nothing real here.',
      cited: [],
    });
  });

  it('reads the brackets some models use instead', () => {
    expect(validateCitations('It was in May【2】.', 2)).toEqual({
      text: 'It was in May[2].',
      cited: [2],
    });
  });

  it('leaves other brackets alone', () => {
    expect(validateCitations('A list [a] and [1].', 1)).toEqual({
      text: 'A list [a] and [1].',
      cited: [1],
    });
  });
});
