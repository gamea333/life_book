import { describe, expect, it } from 'vitest';
import { chunkText, chunkTranscript } from './chunking';

const sentence = (i: number) => `Sentence number ${String(i)} talks about the day in some detail.`;

describe('chunkText', () => {
  it('keeps a short text as one chunk', () => {
    expect(chunkText('  Hello   there.  How are you?  ')).toEqual([
      { text: 'Hello there. How are you?', startSec: null, endSec: null },
    ]);
  });

  it('returns nothing for empty text', () => {
    expect(chunkText('   ')).toEqual([]);
  });

  it('cuts long text at sentence boundaries with overlap', () => {
    const text = Array.from({ length: 60 }, (_, i) => sentence(i)).join(' ');
    const chunks = chunkText(text, 300, 80);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(300);
      expect(c.text).toMatch(/^Sentence number \d+/);
    }
    // Each chunk starts with the last sentence of the one before.
    for (let i = 1; i < chunks.length; i += 1) {
      const last = (chunks[i - 1]?.text ?? '').split(/(?<=\.)\s/).at(-1) ?? '';
      expect(chunks[i]?.text.startsWith(last)).toBe(true);
    }
    // Nothing is lost.
    const all = chunks.map((c) => c.text).join(' ');
    for (let i = 0; i < 60; i += 1) expect(all).toContain(sentence(i));
  });

  it('cuts a sentence longer than a chunk at words, and a huge word hard', () => {
    const long = `${'word '.repeat(200).trim()} ${'x'.repeat(700)}.`;
    const chunks = chunkText(long, 300, 0);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(300);
    expect(
      chunks
        .map((c) => c.text)
        .join('')
        .replace(/\s/g, '').length,
    ).toBe(long.replace(/\s/g, '').length);
  });

  it('splits Hindi text on the danda', () => {
    const text = Array.from({ length: 30 }, () => 'आज मौसम बहुत अच्छा था और हम पार्क गए।').join(' ');
    const chunks = chunkText(text, 200, 0);
    for (const c of chunks) expect(c.text.endsWith('।')).toBe(true);
  });
});

describe('chunkTranscript', () => {
  it('keeps segment times on each chunk', () => {
    const segments = Array.from({ length: 40 }, (_, i) => ({
      start: i * 5,
      end: i * 5 + 5,
      text: sentence(i),
    }));
    const chunks = chunkTranscript(segments, 300, 60);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks[0]?.startSec).toBe(0);
    expect(chunks.at(-1)?.endSec).toBe(200);
    for (const c of chunks) {
      expect(c.startSec).not.toBeNull();
      expect(c.endSec ?? 0).toBeGreaterThan(c.startSec ?? 0);
    }
    // Overlap: a chunk starts before the previous one ends.
    expect(chunks[1]?.startSec ?? 0).toBeLessThan(chunks[0]?.endSec ?? 0);
  });

  it('returns nothing for a transcript without text', () => {
    expect(chunkTranscript([{ start: 0, end: 3, text: ' ' }])).toEqual([]);
  });
});
