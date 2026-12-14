import { describe, expect, it } from 'vitest';
import { addDays, isWeekStart, weekStartOf } from './local-week';

describe('local weeks', () => {
  it('starts weeks on Monday', () => {
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14'); // Monday
    expect(weekStartOf('2026-12-20')).toBe('2026-12-14'); // Sunday
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28'); // across the year
    expect(isWeekStart('2026-12-14')).toBe(true);
    expect(isWeekStart('2026-12-15')).toBe(false);
  });

  it('adds days across months and leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
