import { z } from 'zod';
import { entryStatusSchema, localDateSchema } from './entries';
import { summaryPeriodSchema } from './summaries';

/**
 * Live events pushed to a signed-in user's clients over `GET /events` (Server-Sent Events).
 * They carry ids and statuses only, never content: clients refetch what changed.
 */
export const entryStatusChangedEventSchema = z.object({
  type: z.literal('entry.status_changed'),
  entryId: z.uuid(),
  diaryId: z.uuid(),
  status: entryStatusSchema,
  failureCode: z.string().nullable(),
});

/** A summary was (re)generated: clients refetch it. */
export const summaryReadyEventSchema = z.object({
  type: z.literal('summary.ready'),
  diaryId: z.uuid(),
  period: summaryPeriodSchema,
  periodStart: localDateSchema,
});

/** An account export finished: clients refetch the export list. */
export const exportReadyEventSchema = z.object({
  type: z.literal('export.ready'),
  exportId: z.uuid(),
});

export const serverEventSchema = z.discriminatedUnion('type', [
  entryStatusChangedEventSchema,
  summaryReadyEventSchema,
  exportReadyEventSchema,
]);
export type ServerEvent = z.infer<typeof serverEventSchema>;
export type ServerEventType = ServerEvent['type'];
