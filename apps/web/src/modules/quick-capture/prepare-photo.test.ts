import { describe, expect, it } from 'vitest';
import { fitWithin } from './prepare-photo';

describe('fitWithin', () => {
  it('shrinks to the longest side and keeps the shape', () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032, 2048)).toEqual({ width: 1536, height: 2048 });
  });

  it('never enlarges, and never rounds a side to nothing', () => {
    expect(fitWithin(640, 480, 2048)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(10_000, 1, 2048)).toEqual({ width: 2048, height: 1 });
  });
});
