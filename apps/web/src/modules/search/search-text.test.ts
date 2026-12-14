import { describe, expect, it } from 'vitest';
import { answerParts, entryHref, highlightParts, queryTerms } from './search-text';

describe('search text', () => {
  it('takes the words of a query, longest first', () => {
    expect(queryTerms('Funding  a round, funding!')).toEqual(['funding', 'round']);
    expect(queryTerms('?')).toEqual([]);
  });

  it('highlights query words, ignoring case and inside longer words', () => {
    expect(highlightParts('Talked funding with Fund X', 'fund')).toEqual([
      { text: 'Talked ', match: false },
      { text: 'fund', match: true },
      { text: 'ing with ', match: false },
      { text: 'Fund', match: true },
      { text: ' X', match: false },
    ]);
    expect(highlightParts('nothing here', 'gym')).toEqual([{ text: 'nothing here', match: false }]);
    expect(highlightParts('a (b) c', '(b)')).toEqual([{ text: 'a (b) c', match: false }]);
  });

  it('links to an entry on its day page, at a moment of its recording', () => {
    const target = { diaryId: 'd1', entryDate: '2026-12-03', entryId: 'e1' };
    expect(entryHref(target)).toBe('/diaries/d1/2026-12-03?entry=e1');
    expect(entryHref({ ...target, startSec: 83.6 })).toBe('/diaries/d1/2026-12-03?entry=e1&t=83');
    expect(entryHref({ ...target, startSec: 0 })).toBe('/diaries/d1/2026-12-03?entry=e1');
  });

  it('splits an answer at its citation markers', () => {
    expect(answerParts('Started in March [1]. Raised later [2, 3][4].')).toEqual([
      { text: 'Started in March ' },
      { citation: 1 },
      { text: '. Raised later ' },
      { citation: 2 },
      { citation: 3 },
      { citation: 4 },
      { text: '.' },
    ]);
    expect(answerParts('No sources.')).toEqual([{ text: 'No sources.' }]);
  });
});
