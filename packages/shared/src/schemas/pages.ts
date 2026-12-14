import { z } from 'zod';
import { entryResponseSchema, localDateSchema } from './entries';
import { dailySummaryContentSchema } from './summaries';

export const PAGE_RANGE_MAX_DAYS = 366;

export const pageRangeQuerySchema = z
  .object({ from: localDateSchema, to: localDateSchema })
  .refine((q) => q.from <= q.to, { error: '`from` must not be after `to`', path: ['from'] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < PAGE_RANGE_MAX_DAYS, {
    error: `Range is limited to ${String(PAGE_RANGE_MAX_DAYS)} days`,
    path: ['to'],
  });
export type PageRangeQuery = z.infer<typeof pageRangeQuerySchema>;

export const pageListItemSchema = z.object({
  date: localDateSchema,
  entryCount: z.number().int(),
  hasSummary: z.boolean(),
  summaryStale: z.boolean(),
});

export const pageListResponseSchema = z.object({ items: z.array(pageListItemSchema) });
export type PageListResponse = z.infer<typeof pageListResponseSchema>;

export const dailySummarySchema = z.object({
  content: dailySummaryContentSchema,
  /** True when entries changed after the summary was generated. */
  stale: z.boolean(),
  generatedAt: z.iso.datetime().nullable(),
});

export const dayPageResponseSchema = z.object({
  diaryId: z.uuid(),
  date: localDateSchema,
  /** Ordered by capture time. */
  entries: z.array(entryResponseSchema),
  summary: dailySummarySchema.nullable(),
});
export type DayPageResponse = z.infer<typeof dayPageResponseSchema>;
