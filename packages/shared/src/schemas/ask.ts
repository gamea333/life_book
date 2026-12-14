import { z } from 'zod';
import { localDateSchema } from './entries';
import { searchResultSchema } from './search';

export const askScopeSchema = z
  .object({
    diaryIds: z.array(z.uuid()).max(50).optional(),
    from: localDateSchema.optional(),
    to: localDateSchema.optional(),
  })
  .refine((s) => !s.from || !s.to || s.from <= s.to, {
    error: 'from must not be after to',
    path: ['to'],
  });
export type AskScopeInput = z.infer<typeof askScopeSchema>;

export const askRequestSchema = z.object({
  question: z.string().trim().min(1).max(500),
  /** Narrows the diaries and dates searched; omitted = all diaries with AI on. */
  scope: askScopeSchema.optional(),
  /** Continue a conversation; omitted = start a new one. */
  conversationId: z.uuid().optional(),
});
export type AskRequest = z.infer<typeof askRequestSchema>;

/** A numbered source the answer cites as [n], pointing at an entry (and a moment in it). */
export const citationSchema = z.object({
  n: z.number().int().positive(),
  entryId: z.uuid(),
  diaryId: z.uuid(),
  entryDate: localDateSchema,
  /** Seconds into the recording, for voice and video sources. */
  startSec: z.number().nullable(),
});
export type CitationRef = z.infer<typeof citationSchema>;

export const askKindSchema = z.enum([
  /** A grounded answer from the model, with citations. */
  'answer',
  /** Not enough evidence: no model call; `matches` holds the nearest entries. */
  'not_found',
  /** "Every time…" questions: the matching entries in date order, no model call. */
  'list',
]);

export const askResponseSchema = z.object({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  kind: askKindSchema,
  answer: z.string(),
  /** False when the model's answer cited no valid source: show it as low confidence. */
  grounded: z.boolean(),
  citations: z.array(citationSchema),
  matches: z.array(searchResultSchema),
  /** For a follow-up: the standalone question it was read as ("What happened after 10 March?"). */
  interpretedAs: z.string().nullable(),
  /** True when this answer was reused because nothing in the diaries changed since. */
  cached: z.boolean(),
});
export type AskResponse = z.infer<typeof askResponseSchema>;

export const conversationSummarySchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  scope: askScopeSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const conversationListResponseSchema = z.object({
  conversations: z.array(conversationSummarySchema),
});

export const conversationMessageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  citations: z.array(citationSchema),
  createdAt: z.iso.datetime(),
});

export const conversationResponseSchema = conversationSummarySchema.extend({
  messages: z.array(conversationMessageSchema),
});
export type ConversationResponse = z.infer<typeof conversationResponseSchema>;
