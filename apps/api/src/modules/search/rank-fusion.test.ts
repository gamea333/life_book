import { describe, expect, it } from 'vitest';
import { fuseByChunk, fuseByEntry, RRF_K } from './rank-fusion';

const hit = (entryId: string, chunkId = `${entryId}-c`) => ({ entryId, chunkId });

describe('fuseByEntry', () => {
  it('ranks entries found by both lists above entries found by one', () => {
    const keyword = [hit('a'), hit('b')];
    const semantic = [hit('c'), hit('b')];
    expect(fuseByEntry([keyword, semantic]).map((h) => h.entryId)).toEqual(['b', 'a', 'c']);
  });

  it('counts an entry once per list, at its best chunk, and shows the first list’s chunk', () => {
    const keyword = [hit('a', 'a1'), hit('a', 'a2'), hit('b')];
    const semantic = [hit('a', 'a3')];
    const [first, second] = fuseByEntry([keyword, semantic]);
    expect(first).toEqual({ entryId: 'a', chunkId: 'a1', score: 2 / (RRF_K + 1) });
    // b is second in its list even though it was the third chunk.
    expect(second).toEqual({ entryId: 'b', chunkId: 'b-c', score: 1 / (RRF_K + 2) });
  });

  it('keeps a single list in its own order', () => {
    expect(fuseByEntry([[hit('x'), hit('y'), hit('z')]]).map((h) => h.entryId)).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('ranks chunks separately when fusing by chunk', () => {
    const keyword = [hit('a', 'a1'), hit('a', 'a2')];
    const semantic = [hit('a', 'a2')];
    expect(fuseByChunk([keyword, semantic]).map((h) => h.chunkId)).toEqual(['a2', 'a1']);
  });
});
