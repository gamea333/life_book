import { schema, type Transaction } from '@lifebook/db';
import {
  dailySummaryContentSchema,
  type DayPageResponse,
  type PageListResponse,
  type PageRangeQuery,
} from '@lifebook/shared';
import { and, asc, between, count, eq, isNull } from 'drizzle-orm';
import { SUMMARY_FIELDS, type UserCipher } from '@lifebook/crypto';
import { requireDiary } from '../diaries/diaries.service';
import { toEntryResponse } from '../entries/entries.service';

const { entries, summaries } = schema;

const dailySummaries = (diaryId: string) =>
  and(eq(summaries.diaryId, diaryId), eq(summaries.period, 'day'));

/**
 * Day pages are not stored: a page is a diary's entries on one local date (docs/SPEC.md Section 2).
 * Lists dates that have entries in the range, for the calendar and timeline.
 */
export async function listPages(
  tx: Transaction,
  diaryId: string,
  { from, to }: PageRangeQuery,
): Promise<PageListResponse> {
  await requireDiary(tx, diaryId);
  const days = await tx
    .select({ date: entries.entryDate, entryCount: count() })
    .from(entries)
    .where(
      and(
        eq(entries.diaryId, diaryId),
        isNull(entries.deletedAt),
        between(entries.entryDate, from, to),
      ),
    )
    .groupBy(entries.entryDate)
    .orderBy(asc(entries.entryDate));
  const summaryRows = await tx
    .select({
      date: summaries.periodStart,
      stale: summaries.stale,
      generatedAt: summaries.generatedAt,
    })
    .from(summaries)
    .where(and(dailySummaries(diaryId), between(summaries.periodStart, from, to)));
  const summaryByDate = new Map(summaryRows.map((s) => [s.date, s]));

  return {
    items: days.map(({ date, entryCount }) => {
      const summary = summaryByDate.get(date);
      return {
        date,
        entryCount,
        hasSummary: summary?.generatedAt != null,
        summaryStale: summary?.stale ?? false,
      };
    }),
  };
}

/** A diary's entries on one date in capture order (ENT-11), with the daily summary if generated. */
export async function getPage(
  tx: Transaction,
  cipher: UserCipher,
  diaryId: string,
  date: string,
): Promise<DayPageResponse> {
  await requireDiary(tx, diaryId);
  const rows = await tx
    .select()
    .from(entries)
    .where(
      and(eq(entries.diaryId, diaryId), eq(entries.entryDate, date), isNull(entries.deletedAt)),
    )
    .orderBy(asc(entries.recordedAt), asc(entries.id));
  const [summary] = await tx
    .select()
    .from(summaries)
    .where(and(dailySummaries(diaryId), eq(summaries.periodStart, date)));

  return {
    diaryId,
    date,
    entries: rows.map((row) => toEntryResponse(row, cipher)),
    summary:
      summary?.contentEnc && summary.keyVersion !== null
        ? {
            content: dailySummaryContentSchema.parse(
              JSON.parse(
                cipher.decrypt(
                  SUMMARY_FIELDS.content,
                  summary.id,
                  summary.contentEnc,
                  summary.keyVersion,
                ),
              ),
            ),
            stale: summary.stale,
            generatedAt: summary.generatedAt?.toISOString() ?? null,
          }
        : null,
  };
}
