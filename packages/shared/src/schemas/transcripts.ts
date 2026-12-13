import { z } from 'zod';

export const transcriptSegmentSchema = z
  .object({
    /** Seconds from the start of the recording. */
    start: z.number().nonnegative(),
    end: z.number().nonnegative(),
    text: z.string().max(5_000),
  })
  .refine((s) => s.end >= s.start, { error: 'end must not be before start', path: ['end'] });
export type TranscriptSegment = z.infer<typeof transcriptSegmentSchema>;

export const transcriptResponseSchema = z.object({
  entryId: z.uuid(),
  /** Spoken language as the recogniser reported it; null when unknown. */
  language: z.string().nullable(),
  /** Empty when no speech was detected. */
  text: z.string(),
  segments: z.array(transcriptSegmentSchema),
  editedByUser: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type TranscriptResponse = z.infer<typeof transcriptResponseSchema>;

/** Manual corrections (ENT-8): the full, corrected list of segments. */
export const updateTranscriptRequestSchema = z.object({
  segments: z
    .array(transcriptSegmentSchema)
    .max(10_000)
    .refine((list) => list.every((s, i) => i === 0 || s.start >= (list[i - 1]?.start ?? 0)), {
      error: 'segments must be in time order',
    }),
});
export type UpdateTranscriptRequest = z.infer<typeof updateTranscriptRequestSchema>;
