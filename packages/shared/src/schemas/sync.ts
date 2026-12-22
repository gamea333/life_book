import { z } from 'zod';
import { diaryResponseSchema } from './diaries';
import { entryResponseSchema } from './entries';
import { summaryResponseSchema } from './summaries';

export const syncQuerySchema = z.object({
  /** From the previous response. Without it, everything the user has is sent, page by page. */
  cursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type SyncQuery = z.infer<typeof syncQuerySchema>;

/**
 * One thing to store or remove, in the order to apply them. Deleting a diary also removes its
 * entries and summaries. Items may repeat what the client already has; applying them again is safe.
 */
export const syncItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('diary'), diary: diaryResponseSchema }),
  z.object({ kind: z.literal('entry'), entry: entryResponseSchema }),
  z.object({ kind: z.literal('summary'), summary: summaryResponseSchema }),
  z.object({
    kind: z.literal('deleted'),
    entity: z.enum(['diary', 'entry', 'summary']),
    id: z.uuid(),
  }),
]);
export type SyncItem = z.infer<typeof syncItemSchema>;

export const syncResponseSchema = z.object({
  items: z.array(syncItemSchema),
  /** Opaque: store it once the items are stored, and send it next time. */
  cursor: z.string(),
  /** Ask again at once: more is waiting. */
  hasMore: z.boolean(),
});
export type SyncResponse = z.infer<typeof syncResponseSchema>;
