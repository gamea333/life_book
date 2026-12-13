import { describe, expect, it } from 'vitest';
import { makeSnippet, searchTerms } from './snippet';

const filler = (n: number) => Array.from({ length: n }, (_, i) => `word${String(i)}`).join(' ');

describe('makeSnippet', () => {
  it('returns short text whole', () => {
    expect(makeSnippet('  A short   entry. ', 'entry')).toBe('A short entry.');
  });

  it('centres on the first matching word, at word boundaries', () => {
    const text = `${filler(80)} we finally closed the funding round ${filler(80)}`;
    const snippet = makeSnippet(text, 'funding', 120);
    expect(snippet).toContain('funding');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThanOrEqual(122);
    expect(
      snippet
        .slice(1, -1)
        .trim()
        .split(' ')
        .every((w) => /^(word\d+|we|finally|closed|the|funding|round)$/.test(w)),
    ).toBe(true);
  });

  it('starts at the beginning when nothing matches', () => {
    const snippet = makeSnippet(filler(100), 'investors', 100);
    expect(snippet.startsWith('word0 ')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('matches case-insensitively and ignores operators', () => {
    expect(searchTerms('"Seed Round" -pitch OR a')).toEqual(['seed', 'round', 'pitch']);
    expect(makeSnippet(`${filler(60)} SEED money`, '"seed"', 60)).toContain('SEED');
  });
});
