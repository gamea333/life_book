import { z } from 'zod';
import { isWeekStart } from '../dates/local-week';
import { localDateSchema } from './entries';

export const summaryPeriodSchema = z.enum(['day', 'week']);
export type SummaryPeriod = z.infer<typeof summaryPeriodSchema>;

/** Average mood of the period, from the entries' mood scores (-2 … 2); null when none had one. */
const moodAverageSchema = z.number().min(-2).max(2).nullable();

/** A daily summary (AI-2), built from the day's entry insights. */
export const dailySummaryContentSchema = z.object({
  period: z.literal('day'),
  summary: z.string().max(1_500),
  highlights: z.array(z.string().max(300)).max(5),
  mood: moodAverageSchema,
});
export type DailySummaryContent = z.infer<typeof dailySummaryContentSchema>;

/** A weekly summary (AI-3), built from the week's daily summaries only. */
export const weeklySummaryContentSchema = z.object({
  period: z.literal('week'),
  summary: z.string().max(2_000),
  themes: z.array(z.string().max(200)).max(5),
  wins: z.array(z.string().max(300)).max(5),
  struggles: z.array(z.string().max(300)).max(5),
  mood: moodAverageSchema,
  /** How mood moved across the week; null with fewer than two days of mood. */
  moodTrend: z.enum(['up', 'down', 'steady']).nullable(),
});
export type WeeklySummaryContent = z.infer<typeof weeklySummaryContentSchema>;

export const summaryContentSchema = z.discriminatedUnion('period', [
  dailySummaryContentSchema,
  weeklySummaryContentSchema,
]);
export type SummaryContent = z.infer<typeof summaryContentSchema>;

export const summaryResponseSchema = z.object({
  id: z.uuid(),
  diaryId: z.uuid(),
  period: summaryPeriodSchema,
  periodStart: localDateSchema,
  periodEnd: localDateSchema,
  /** Null until generated. */
  content: summaryContentSchema.nullable(),
  /** True when entries changed after it was generated; a new one is on its way. */
  stale: z.boolean(),
  generatedAt: z.iso.datetime().nullable(),
});
export type SummaryResponse = z.infer<typeof summaryResponseSchema>;

export const SUMMARY_RANGE_MAX_DAYS = 366;

export const summaryListQuerySchema = z
  .object({
    diaryId: z.uuid(),
    period: summaryPeriodSchema,
    from: localDateSchema,
    to: localDateSchema,
  })
  .refine((q) => q.from <= q.to, { error: '`from` must not be after `to`', path: ['from'] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < SUMMARY_RANGE_MAX_DAYS, {
    error: `Range is limited to ${String(SUMMARY_RANGE_MAX_DAYS)} days`,
    path: ['to'],
  });
export type SummaryListQuery = z.infer<typeof summaryListQuerySchema>;

export const summaryListResponseSchema = z.object({ items: z.array(summaryResponseSchema) });
export type SummaryListResponse = z.infer<typeof summaryListResponseSchema>;

/** AI-7: rebuild one summary now. Counts against the daily `regenerate_summary` quota. */
export const regenerateSummaryRequestSchema = z
  .object({
    diaryId: z.uuid(),
    period: summaryPeriodSchema,
    periodStart: localDateSchema,
  })
  .refine((b) => b.period === 'day' || isWeekStart(b.periodStart), {
    error: 'A week starts on a Monday',
    path: ['periodStart'],
  });
export type RegenerateSummaryRequest = z.infer<typeof regenerateSummaryRequestSchema>;

export const regenerateSummaryResponseSchema = z.object({
  status: z.literal('queued'),
  /** Regenerations left today. */
  remaining: z.number().int(),
});
export type RegenerateSummaryResponse = z.infer<typeof regenerateSummaryResponseSchema>;
