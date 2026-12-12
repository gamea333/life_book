import { z } from 'zod';
import { entryStatusSchema } from './entries';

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

export const serverEventSchema = z.discriminatedUnion('type', [entryStatusChangedEventSchema]);
export type ServerEvent = z.infer<typeof serverEventSchema>;
export type ServerEventType = ServerEvent['type'];
