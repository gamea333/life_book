import { describe, expect, it } from 'vitest';
import { averageMood, dayFromSingleEntry, moodTrend, weekFromSingleDay } from './local-rollups';

describe('local rollups', () => {
  it('averages known moods only', () => {
    expect(averageMood([2, 1, null])).toBe(1.5);
    expect(averageMood([1, 0, 0])).toBe(0.3);
    expect(averageMood([null])).toBeNull();
  });

  it('finds the mood trend across the week', () => {
    expect(moodTrend([-1, -1, 0, 1, 2])).toBe('up');
    expect(moodTrend([2, 1, 1, -1])).toBe('down');
    expect(moodTrend([1, null, 1, 1])).toBe('steady');
    expect(moodTrend([1, null])).toBeNull();
  });

  it('turns a single entry into a day and a single day into a week', () => {
    const day = dayFromSingleEntry({
      summary: 'I went to the gym.',
      events: ['a', 'b', 'c', 'd', 'e', 'f'],
      moodScore: 1,
    });
    expect(day).toEqual({
      period: 'day',
      summary: 'I went to the gym.',
      highlights: ['a', 'b', 'c', 'd', 'e'],
      mood: 1,
    });
    expect(weekFromSingleDay(day)).toMatchObject({ period: 'week', mood: 1, moodTrend: null });
  });
});
