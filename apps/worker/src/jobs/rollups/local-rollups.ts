import type { DailySummaryContent, WeeklySummaryContent } from '@lifebook/shared';

/** Mean of the mood scores that exist (-2 … 2), to one decimal; null when there are none. */
export function averageMood(scores: (number | null)[]): number | null {
  const known = scores.filter((s): s is number => s !== null);
  if (known.length === 0) return null;
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  return Math.round(mean * 10) / 10;
}

/** Mood change of at least this much between the halves of a week counts as a trend. */
const TREND_STEP = 0.5;

/**
 * Compares the first and second half of the week's daily moods (in date order). Computed here,
 * not by the model: it is arithmetic, and it saves tokens.
 */
export function moodTrend(dailyMoods: (number | null)[]): WeeklySummaryContent['moodTrend'] {
  const known = dailyMoods.filter((m): m is number => m !== null);
  if (known.length < 2) return null;
  const half = Math.floor(known.length / 2);
  const first = averageMood(known.slice(0, half)) ?? 0;
  const second = averageMood(known.slice(known.length - half)) ?? 0;
  if (second - first >= TREND_STEP) return 'up';
  if (first - second >= TREND_STEP) return 'down';
  return 'steady';
}

/** A day with one analysed entry needs no AI call: its insight already is the summary. */
export function dayFromSingleEntry(item: {
  summary: string;
  events: string[];
  moodScore: number | null;
}): DailySummaryContent {
  return {
    period: 'day',
    summary: item.summary.slice(0, 1_500),
    highlights: item.events.slice(0, 5).map((e) => e.slice(0, 300)),
    mood: item.moodScore,
  };
}

/** A week with one summarised day needs no AI call either. */
export function weekFromSingleDay(day: DailySummaryContent): WeeklySummaryContent {
  return {
    period: 'week',
    summary: day.summary,
    themes: [],
    wins: [],
    struggles: [],
    mood: day.mood,
    moodTrend: null,
  };
}

/** Version recorded for summaries built without a model. */
export const LOCAL_ROLLUP_VERSION = 'local@v1';
