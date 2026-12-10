/** Calendar dates as `YYYY-MM-DD` strings in the user's local time (ENT-13). */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isLocalDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** Today on this device. */
export function todayLocal(now = new Date()): string {
  return toLocalDate(now);
}

export function toLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${String(y)}-${m}-${d}`;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return toLocalDate(new Date(y, m - 1, d + days));
}

/** First and last day of the month containing `date`. */
export function monthRange(date: string): { from: string; to: string } {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return { from: toLocalDate(new Date(y, m - 1, 1)), to: toLocalDate(new Date(y, m, 0)) };
}

export function addMonths(date: string, months: number): string {
  const [y, m] = date.split('-').map(Number) as [number, number];
  return toLocalDate(new Date(y, m - 1 + months, 1));
}

/** Weeks of the month as rows of 7 dates (Monday first); days outside the month are null. */
export function monthGrid(date: string): (string | null)[][] {
  const { from, to } = monthRange(date);
  const [y, m] = from.split('-').map(Number) as [number, number];
  const leading = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const days = Number(to.slice(8));
  const cells: (string | null)[] = [
    ...Array<null>(leading).fill(null),
    ...Array.from({ length: days }, (_, i) => toLocalDate(new Date(y, m - 1, i + 1))),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

const toDate = (date: string) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};

export function formatLongDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(toDate(date));
}

export function formatMonth(date: string): string {
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(
    toDate(date),
  );
}
