/**
 * Rule-based reading of the time and mood words in a question (Section 16.2, step 2). It turns
 * "when did I first…", "this year", "in March 2026", "happiest" and "every time" into filters and
 * a strategy, so retrieval can sort and narrow before any model sees the question. No model call.
 */

export type AskStrategy =
  /** Ordinary question: the most relevant sources. */
  | 'relevant'
  /** "first time", "started": relevant sources in date order, earliest first. */
  | 'earliest'
  /** "last time", "most recently": relevant sources, latest first. */
  | 'latest'
  /** "happiest", "best day": entries by mood, highest first. */
  | 'happiest'
  /** "saddest", "worst day": entries by mood, lowest first. */
  | 'saddest'
  /** "every time", "how many times": a list of matching entries, no model call. */
  | 'list';

export interface DateRange {
  from: string;
  to: string;
}

export interface QuestionIntent {
  strategy: AskStrategy;
  /** Narrowing from phrases such as "this year" or "in March 2026"; null when none. */
  range: DateRange | null;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH_PATTERN = `(${MONTHS.join('|')}|${MONTHS.map((m) => m.slice(0, 3)).join('|')})`;

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${String(y)}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthRange = (y: number, m: number): DateRange => ({
  from: iso(y, m, 1),
  to: iso(y, m, lastDay(y, m)),
});
const yearRange = (y: number): DateRange => ({ from: iso(y, 1, 1), to: iso(y, 12, 31) });
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Monday-start week containing `date`. */
function weekRange(date: string): DateRange {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const from = shift(date, -((day + 6) % 7));
  return { from, to: shift(from, 6) };
}

function rangeOf(q: string, today: string): DateRange | null {
  const [y = 0, m = 0] = today.split('-').map(Number);

  const monthYear = new RegExp(`\\b(?:in|during)?\\s*${MONTH_PATTERN}\\s+(\\d{4})\\b`).exec(q);
  if (monthYear?.[1] && monthYear[2]) {
    return monthRange(Number(monthYear[2]), monthIndex(monthYear[1]));
  }
  const monthOnly = new RegExp(`\\b(?:in|during|this|last)\\s+${MONTH_PATTERN}\\b`).exec(q);
  if (monthOnly?.[1]) {
    // "in March" means the latest March that has started: this year's, or last year's if later.
    const month = monthIndex(monthOnly[1]);
    return monthRange(month <= m ? y : y - 1, month);
  }
  const year = /\b(?:in|during)\s+(\d{4})\b/.exec(q);
  if (year?.[1]) return yearRange(Number(year[1]));

  if (/\bthis year\b|\bis saal\b/.test(q)) return { from: iso(y, 1, 1), to: today };
  if (/\blast year\b|\bpichhle saal\b/.test(q)) return yearRange(y - 1);
  if (/\bthis month\b/.test(q)) return { from: iso(y, m, 1), to: today };
  if (/\blast month\b/.test(q)) return m === 1 ? monthRange(y - 1, 12) : monthRange(y, m - 1);
  if (/\bthis week\b/.test(q)) return { from: weekRange(today).from, to: today };
  if (/\blast week\b/.test(q)) return weekRange(shift(today, -7));
  if (/\byesterday\b|\bkal\b/.test(q)) {
    const d = shift(today, -1);
    return { from: d, to: d };
  }
  if (/\btoday\b|\baaj\b/.test(q)) return { from: today, to: today };
  const recent = /\b(?:last|past)\s+(\d{1,3})\s+days?\b/.exec(q);
  if (recent?.[1]) return { from: shift(today, -(Number(recent[1]) - 1)), to: today };
  return null;
}

function monthIndex(name: string): number {
  return MONTHS.findIndex((m) => m.startsWith(name.slice(0, 3))) + 1;
}

function strategyOf(q: string): AskStrategy {
  if (
    /\b(every|each) time\b|\ball (the )?times\b|\bhow (many|often)\b|\b(list|show) (me )?(all|every)\b/.test(
      q,
    )
  ) {
    return 'list';
  }
  if (/\b(happiest|best day|best days|most happy|happiest days?|khush)\b/.test(q))
    return 'happiest';
  if (/\b(saddest|worst day|worst days|most sad|unhappiest|lowest)\b/.test(q)) return 'saddest';
  if (/\b(first|start(ed)?|began|begin|kick(ed)? ?off|pehli baar)\b/.test(q)) return 'earliest';
  if (/\b(last time|latest|most recent(ly)?|recently|aakhri baar)\b/.test(q)) return 'latest';
  return 'relevant';
}

/** `today` is the user's local date (YYYY-MM-DD), so "this year" follows their calendar. */
export function parseQuestionIntent(question: string, today: string): QuestionIntent {
  const q = question.toLowerCase().replace(/\s+/g, ' ');
  return { strategy: strategyOf(q), range: rangeOf(q, today) };
}
