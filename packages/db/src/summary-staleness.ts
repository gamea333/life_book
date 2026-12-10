import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Transaction } from './client';
import { summaries } from './schema';

export interface DiaryDay {
  diaryId: string;
  date: string;
}

/**
 * Marks the daily summaries covering these days as stale, both the diary's own and the
 * all-diaries rollup, so the scheduler regenerates them. Must run inside withUser.
 */
export async function markDailySummariesStale(tx: Transaction, days: DiaryDay[]): Promise<void> {
  if (days.length === 0) return;
  const dates = [...new Set(days.map((d) => d.date))];
  await tx
    .update(summaries)
    .set({ stale: true })
    .where(
      and(
        eq(summaries.period, 'day'),
        or(
          ...days.map((d) =>
            and(eq(summaries.diaryId, d.diaryId), eq(summaries.periodStart, d.date)),
          ),
          and(isNull(summaries.diaryId), inArray(summaries.periodStart, dates)),
        ),
      ),
    );
}
