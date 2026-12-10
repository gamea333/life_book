import { describe, expect, it } from 'vitest';
import { addDays, assertEntryDateAllowed, localDate } from './entry-date';

describe('entry dates', () => {
  // 2026-12-10 20:00 UTC is already 2026-12-11 in Kolkata (UTC+5:30), still 2026-12-10 in New York.
  const now = new Date('2026-12-10T20:00:00Z');

  it('computes the local date in the user timezone', () => {
    expect(localDate('Asia/Kolkata', now)).toBe('2026-12-11');
    expect(localDate('America/New_York', now)).toBe('2026-12-10');
  });

  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('allows up to tomorrow in the user timezone and far past dates', () => {
    const check = (date: string, timezone: string) => () => {
      assertEntryDateAllowed(date, timezone, now);
    };
    expect(check('2026-12-12', 'Asia/Kolkata')).not.toThrow();
    expect(check('2021-06-01', 'Asia/Kolkata')).not.toThrow();
    expect(check('2026-12-12', 'America/New_York')).toThrow(
      expect.objectContaining({ code: 'ENTRY_DATE_INVALID' }),
    );
    expect(check('1899-12-31', 'Asia/Kolkata')).toThrow();
  });
});
