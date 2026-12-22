import { describe, expect, it } from 'vitest';
import { topicWords } from './topic-words';

describe('topicWords', () => {
  it('keeps the topic and drops question and time words', () => {
    expect(topicWords('When did I first start the project?')).toEqual(['project']);
    expect(topicWords("What did Meera's doctor say last week about my knee?")).toEqual([
      'meera',
      'doctor',
      'say',
      'knee',
    ]);
    expect(topicWords('Show every time I talked about funding in 2026')).toEqual([
      'talked',
      'funding',
      '2026',
    ]);
  });

  it('handles Hinglish and Devanagari', () => {
    expect(topicWords('Maine pehli baar gym kab join kiya?')).toEqual(['gym', 'join', 'kiya']);
    expect(topicWords('बारिश कब हुई')).toEqual(['बारिश', 'कब', 'हुई']);
  });

  it('drops quotes and dashes around words, however many', () => {
    expect(topicWords("'yoga' --running-- Meera's")).toEqual(['yoga', 'running', 'meera']);
    const started = performance.now();
    topicWords(`x${"'".repeat(50_000)}x`);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('returns nothing for a question with no topic', () => {
    expect(topicWords('When was I happiest this year?')).toEqual([]);
  });
});
