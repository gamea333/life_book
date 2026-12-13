import { describe, expect, it } from 'vitest';
import { planChunks } from './chunk-plan';

describe('planChunks', () => {
  it('splits 25 minutes into three overlapping chunks', () => {
    expect(planChunks(1500)).toEqual([
      { ordinal: 0, start: 0, duration: 600 },
      { ordinal: 1, start: 598, duration: 600 },
      { ordinal: 2, start: 1196, duration: 304 },
    ]);
  });

  it('keeps a short recording in one chunk', () => {
    expect(planChunks(42.5)).toEqual([{ ordinal: 0, start: 0, duration: 42.5 }]);
    expect(planChunks(600)).toEqual([{ ordinal: 0, start: 0, duration: 600 }]);
  });

  it('plans nothing for an empty recording', () => {
    expect(planChunks(0)).toEqual([]);
  });

  it('covers the whole recording with no chunk over the limit', () => {
    for (const total of [601, 1199, 1800, 3600.7]) {
      const chunks = planChunks(total);
      expect(chunks.every((c) => c.duration <= 600 && c.duration > 0)).toBe(true);
      const last = chunks.at(-1);
      expect(last && last.start + last.duration).toBeCloseTo(total);
      chunks.slice(1).forEach((c, i) => {
        const previous = chunks[i];
        expect(previous && previous.start + previous.duration - c.start).toBeCloseTo(2);
      });
    }
  });
});
