import { weekStartOf } from '@lifebook/shared';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Transaction } from './client';
import { summaries } from './schema';

export interface DiaryDay {
  diaryId: string;
  date: string;
}

/**
 * Marks the summaries covering these days as stale: the daily summaries and the weekly summaries
 * of their weeks, both the diary's own and the all-diaries ones. The scheduler rebuilds them at
 * the next local night. Must run inside withUser.
 */
export async function markDailySummariesStale(tx: Transaction, days: DiaryDay[]): Promise<void> {
  if (days.length === 0) return;
  const weeks = days.map((d) => ({ diaryId: d.diaryId, date: weekStartOf(d.date) }));
  const covering = (period: 'day' | 'week', list: DiaryDay[]) => {
    const dates = [...new Set(list.map((d) => d.date))];
    return and(
      eq(summaries.period, period),
      or(
        ...list.map((d) =>
          and(eq(summaries.diaryId, d.diaryId), eq(summaries.periodStart, d.date)),
        ),
        and(isNull(summaries.diaryId), inArray(summaries.periodStart, dates)),
      ),
    );
  };
  await tx
    .update(summaries)
    .set({ stale: true })
    .where(or(covering('day', days), covering('week', weeks)));
}
