import { AppError } from '@lifebook/shared';

/** Earliest accepted entry date: backfilling old memories is allowed (scenario D4). */
export const MIN_ENTRY_DATE = '1900-01-01';

/** The calendar date (`YYYY-MM-DD`) in `timezone` at instant `now`. */
export function localDate(timezone: string, now: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Entry dates are the device-local capture date (ENT-13), so they may run one day ahead of the
 * user's home timezone (travel, scenario D9) but never further (scenario D3).
 */
export function assertEntryDateAllowed(entryDate: string, timezone: string, now: Date): void {
  const latest = addDays(localDate(timezone, now), 1);
  if (entryDate > latest || entryDate < MIN_ENTRY_DATE) {
    throw new AppError(
      'ENTRY_DATE_INVALID',
      `Entry date must be between ${MIN_ENTRY_DATE} and ${latest}`,
    );
  }
}
