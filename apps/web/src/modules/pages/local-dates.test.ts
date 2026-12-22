import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  dateInIndia,
  formatTime,
  isLocalDate,
  monthGrid,
  monthRange,
} from './local-dates';

describe('local dates', () => {
  it('uses the day and time in India, whatever the device is set to', () => {
    expect(dateInIndia(new Date('2026-12-31T18:29:59Z'))).toBe('2026-12-31');
    expect(dateInIndia(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    expect(formatTime('2026-12-31T18:35:00Z')).toMatch(/^(12|00|0):05/);
  });

  it('adds days and months across boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-01');
    expect(addMonths('2026-01-31', -1)).toBe('2025-12-01');
  });

  it('builds month ranges and Monday-first grids', () => {
    expect(monthRange('2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    const grid = monthGrid('2026-12-01');
    // 1 Dec 2026 is a Tuesday.
    expect(grid[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(grid.flat().filter(Boolean)).toHaveLength(31);
    expect(grid.every((week) => week.length === 7)).toBe(true);
  });

  it('validates date strings', () => {
    expect(isLocalDate('2026-12-01')).toBe(true);
    expect(isLocalDate('2026-13-01')).toBe(false);
    expect(isLocalDate('yesterday')).toBe(false);
  });
});
