import { z } from 'zod';
import { entryTypeSchema, localDateSchema } from './entries';

export const searchModeSchema = z.enum(['hybrid', 'keyword', 'semantic']);
export type SearchMode = z.infer<typeof searchModeSchema>;

/** `?diaryIds=a,b` or `?diaryIds=a&diaryIds=b`. */
const idList = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : [value])
      .flatMap((v) => v.split(','))
      .map((v) => v.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.uuid()).max(50));

export const searchQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(200),
    mode: searchModeSchema.default('hybrid'),
    diaryIds: idList.optional(),
    from: localDateSchema.optional(),
    to: localDateSchema.optional(),
    type: entryTypeSchema.optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    error: 'from must not be after to',
    path: ['to'],
  });
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const searchResultSchema = z.object({
  entryId: z.uuid(),
  diaryId: z.uuid(),
  entryDate: localDateSchema,
  type: entryTypeSchema,
  title: z.string().nullable(),
  /** Where the best match was found. */
  source: z.enum(['text', 'transcript', 'summary']),
  /** About 200 characters around the match. */
  snippet: z.string(),
  /** For transcript matches: where to start playback, in seconds. */
  startSec: z.number().nullable(),
  endSec: z.number().nullable(),
  /** Relative relevance within this response (higher is better); not comparable across modes. */
  score: z.number(),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

export const searchResponseSchema = z.object({
  mode: searchModeSchema,
  /** True when hybrid search ran keyword-only because the embedding model was unavailable. */
  degraded: z.boolean(),
  results: z.array(searchResultSchema),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;
