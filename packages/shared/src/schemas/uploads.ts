import { z } from 'zod';
import { localDateSchema } from './entries';

export const uploadStatusSchema = z.enum(['initiated', 'completed', 'aborted', 'expired']);

/**
 * Start (or resume) the upload of a voice, video or photo entry's file (docs/SPEC.md Section 9.3).
 * Creates the entry if its client-generated id is new. Format, size and duration limits are
 * checked by the server and answered with specific error codes.
 */
export const createUploadRequestSchema = z
  .object({
    entryId: z.uuid(),
    diaryId: z.uuid(),
    type: z.enum(['audio', 'video', 'image']),
    entryDate: localDateSchema,
    recordedAt: z.iso.datetime({ offset: true }),
    tzOffsetMinutes: z.number().int().min(-840).max(840),
    title: z.string().trim().max(200).nullish(),
    /** The words that go with a photo; saved as the entry's text. */
    caption: z.string().trim().max(10_000).optional(),
    mime: z.string().trim().min(3).max(127),
    sizeBytes: z.number().int().positive(),
    /** Hex SHA-256 of the file, when the client can afford to compute it (de-duplication). */
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    /** Duration the recorder reports; checked again by ffprobe on the server. */
    durationSeconds: z.number().positive().max(86_400).optional(),
  })
  .refine((body) => body.type === 'image' || body.caption === undefined, {
    path: ['caption'],
    error: 'Only photo entries have a caption',
  });
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>;

export const partUrlSchema = z.object({ partNumber: z.number().int(), url: z.url() });
export type PartUrl = z.infer<typeof partUrlSchema>;

export const uploadResponseSchema = z.object({
  id: z.uuid(),
  entryId: z.uuid(),
  status: uploadStatusSchema,
  mime: z.string(),
  sizeBytes: z.number().int(),
  /** Every part except the last is exactly this size. */
  partSize: z.number().int(),
  partCount: z.number().int(),
  /** The upload is abandoned (and its parts discarded) after this time. */
  expiresAt: z.iso.datetime(),
  /** Parts already stored; a resuming client skips these. */
  uploadedParts: z.array(z.object({ partNumber: z.number().int(), sizeBytes: z.number().int() })),
  /** Presigned PUT URLs for the parts still missing. */
  partUrls: z.array(partUrlSchema),
  partUrlsExpireAt: z.iso.datetime().nullable(),
});
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

/** Fresh URLs for parts whose URLs expired. */
export const partUrlsRequestSchema = z.object({
  partNumbers: z.array(z.number().int().min(1)).min(1).max(100),
});
export type PartUrlsRequest = z.infer<typeof partUrlsRequestSchema>;

export const partUrlsResponseSchema = z.object({
  partUrls: z.array(partUrlSchema),
  expiresAt: z.iso.datetime(),
});
export type PartUrlsResponse = z.infer<typeof partUrlsResponseSchema>;
