import { z } from 'zod';
import { tiptapDocSchema } from '../content/tiptap';
import { base64Bytes } from './diaries';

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
  /** Always `text`. The same request also edits the caption of an existing photo entry. */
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

/**
 * Create-or-update an entry of a locked diary (docs/SPEC.md Section 14.7). `lockedContent` is the
 * title and content sealed on the client with the diary key; the server stores it as is.
 */
export const putLockedEntryRequestSchema = z.object({
  diaryId: z.uuid(),
  entryDate: localDateSchema,
  recordedAt: z.iso.datetime({ offset: true }),
  tzOffsetMinutes: z.number().int().min(-840).max(840),
  /** base64; room for the largest text entry plus encryption overhead. */
  lockedContent: base64Bytes(1, 256 * 1024),
  version: versionSchema.optional(),
});
export type PutLockedEntryRequest = z.infer<typeof putLockedEntryRequestSchema>;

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
  /** Entries of locked diaries: the client-sealed title and content, base64. */
  lockedContent: z.string().nullable(),
  wordCount: z.number().int().nullable(),
  durationSeconds: z.number().int().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type EntryResponse = z.infer<typeof entryResponseSchema>;
