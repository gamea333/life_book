import { describe, expect, it } from 'vitest';
import {
  estimateTokens,
  firstSentence,
  heuristicInsight,
  splitForCondensing,
} from './analysis-text';

describe('firstSentence', () => {
  it('takes the first sentence and shortens a long one', () => {
    expect(firstSentence('Went for a run. Then breakfast!')).toBe('Went for a run.');
    expect(firstSentence('आज जिम गया। फिर नाश्ता किया।')).toBe('आज जिम गया।');
    expect(firstSentence('a'.repeat(400))).toHaveLength(300);
  });
});

describe('heuristicInsight', () => {
  it('summarises without extracting anything', () => {
    expect(heuristicInsight('Quiet day at home. Read a book.')).toEqual({
      summary: 'Quiet day at home.',
      events: [],
      mood: null,
      tags: [],
      entities: { people: [], places: [], projects: [] },
      metrics: null,
    });
  });
});

describe('splitForCondensing', () => {
  const sentence = 'I walked along the beach and thought about the year that went by. ';

  it('cuts about 20k tokens into seven parts, leaving one call for the final analysis', () => {
    const text = sentence.repeat(1_200);
    expect(estimateTokens(text)).toBeGreaterThan(19_000);
    const parts = splitForCondensing(text, 8);
    expect(parts.length).toBeLessThanOrEqual(7);
    expect(parts.join(' ').replace(/\s+/g, ' ').trim()).toBe(text.replace(/\s+/g, ' ').trim());
  });

  it('grows the parts instead of exceeding the call cap', () => {
    const text = sentence.repeat(5_000);
    expect(splitForCondensing(text, 4)).toHaveLength(3);
  });

  it('cuts a run-on text with no sentence ends', () => {
    const parts = splitForCondensing('word '.repeat(10_000).replace(/ /g, ''), 8);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.length).toBeLessThanOrEqual(7);
  });
});
