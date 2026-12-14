import { describe, expect, it } from 'vitest';
import { missingParts, partRange, percentOf, retryDelayMs, uploadedBytes } from './upload-plan';

const layout = { sizeBytes: 25, partSize: 10, partCount: 3 };

describe('upload plan', () => {
  it('splits the file into parts with a shorter last part', () => {
    expect(partRange(layout, 1)).toEqual({ start: 0, end: 10 });
    expect(partRange(layout, 2)).toEqual({ start: 10, end: 20 });
    expect(partRange(layout, 3)).toEqual({ start: 20, end: 25 });
  });

  it('lists the parts still missing and the bytes already sent', () => {
    const uploaded = [
      { partNumber: 2, sizeBytes: 10 },
      { partNumber: 3, sizeBytes: 5 },
    ];
    expect(missingParts(layout, uploaded)).toEqual([1]);
    expect(missingParts(layout, [])).toEqual([1, 2, 3]);
    expect(uploadedBytes(uploaded)).toBe(15);
  });

  it('backs off exponentially, with jitter, up to 30 seconds', () => {
    expect(retryDelayMs(1, () => 1)).toBe(1_000);
    expect(retryDelayMs(3, () => 1)).toBe(4_000);
    expect(retryDelayMs(3, () => 0)).toBe(2_000);
    expect(retryDelayMs(20, () => 1)).toBe(30_000);
  });

  it('holds progress below 100% until the server confirms', () => {
    expect(percentOf(50, 100, false)).toBe(50);
    expect(percentOf(100, 100, false)).toBe(99);
    expect(percentOf(100, 100, true)).toBe(100);
    expect(percentOf(0, 0, false)).toBe(0);
  });
});
