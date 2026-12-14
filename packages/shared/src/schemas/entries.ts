import { z } from 'zod';
import { tiptapDocSchema } from '../content/tiptap';

export const entryTypeSchema = z.enum(['text', 'audio', 'video', 'image']);
export type EntryType = z.infer<typeof entryTypeSchema>;
export const entryStatusSchema = z.enum([
  'DRAFT',
  'UPLOADING',
  'UPLOADED',
  'PROCESSING_MEDIA',
  'TRANSCRIBING',
  'ANALYZING',
  'EMBEDDING',
  'READY',
  'FAILED',
  'LOCKED',
]);

/** A local calendar date, `YYYY-MM-DD`. */
export const localDateSchema = z.iso.date();

const titleSchema = z.string().trim().max(200);
const versionSchema = z.number().int().positive();

/** Create-or-update a text entry with a client-generated id (autosave; docs/SPEC.md Section 9.2). */
export const putEntryRequestSchema = z.object({
  diaryId: z.uuid(),
  type: z.literal('text'),
  /** The user's local date at capture time (ENT-13). */
  entryDate: localDateSchema,
  /** Capture time. Kept from the first save; ignored on updates. */
  recordedAt: z.iso.datetime({ offset: true }),
  /** Device UTC offset at capture time. Kept from the first save; ignored on updates. */
  tzOffsetMinutes: z.number().int().min(-840).max(840),
  title: titleSchema.nullish(),
  content: tiptapDocSchema,
  /** The version this change is based on. Omit when creating. */
  version: versionSchema.optional(),
});
export type PutEntryRequest = z.infer<typeof putEntryRequestSchema>;

/** Move to another diary or date, or edit title or note (ENT-9). */
export const patchEntryRequestSchema = z
  .object({
    version: versionSchema,
    diaryId: z.uuid().optional(),
    entryDate: localDateSchema.optional(),
    title: titleSchema.nullable().optional(),
    note: z.string().max(10_000).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 1, 'Provide at least one field to change');
export type PatchEntryRequest = z.infer<typeof patchEntryRequestSchema>;

export const entryResponseSchema = z.object({
  id: z.uuid(),
  diaryId: z.uuid(),
  type: entryTypeSchema,
  status: entryStatusSchema,
  /** Why processing stopped, while `status` is FAILED (e.g. `TRANSCRIPTION_FAILED`). */
  failureCode: z.string().nullable(),
  entryDate: localDateSchema,
  recordedAt: z.iso.datetime(),
  tzOffsetMinutes: z.number().int(),
  title: z.string().nullable(),
  content: tiptapDocSchema.nullable(),
  note: z.string().nullable(),
  wordCount: z.number().int().nullable(),
  durationSeconds: z.number().int().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type EntryResponse = z.infer<typeof entryResponseSchema>;
