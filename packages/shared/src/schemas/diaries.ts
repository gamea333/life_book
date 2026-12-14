import { z } from 'zod';

export const DIARY_TEMPLATES = [
  'personal',
  'startup',
  'gym',
  'learning',
  'travel',
  'career',
  'relationship',
  'project',
  'custom',
] as const;
export const diaryTemplateSchema = z.enum(DIARY_TEMPLATES);
export type DiaryTemplate = z.infer<typeof diaryTemplateSchema>;

export const diaryThemeSchema = z.object({
  /** Handwriting or text font key, e.g. "caveat". */
  font: z.string().min(1).max(40).optional(),
  /** Paper colour key, e.g. "cream". */
  paper: z.string().min(1).max(40).optional(),
  lines: z.enum(['lined', 'dotted', 'blank']).optional(),
});
export type DiaryTheme = z.infer<typeof diaryThemeSchema>;

const nameSchema = z.string().trim().min(1).max(80);
/** An emoji or icon key. */
const iconSchema = z.string().trim().min(1).max(32);
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb colour');
const versionSchema = z.number().int().positive();

export interface DiaryTemplateDefaults {
  icon: string;
  color: string;
  theme: DiaryTheme;
}

/** Defaults applied when a diary is created from a template without its own icon, colour or theme (DIA-2). */
export const DIARY_TEMPLATE_DEFAULTS: Record<DiaryTemplate, DiaryTemplateDefaults> = {
  personal: {
    icon: '📔',
    color: '#c2410c',
    theme: { font: 'caveat', paper: 'cream', lines: 'lined' },
  },
  startup: {
    icon: '🚀',
    color: '#4f46e5',
    theme: { font: 'inter', paper: 'white', lines: 'dotted' },
  },
  gym: { icon: '🏋️', color: '#16a34a', theme: { font: 'inter', paper: 'white', lines: 'blank' } },
  learning: {
    icon: '📚',
    color: '#0891b2',
    theme: { font: 'inter', paper: 'cream', lines: 'lined' },
  },
  travel: {
    icon: '🧭',
    color: '#d97706',
    theme: { font: 'caveat', paper: 'kraft', lines: 'blank' },
  },
  career: {
    icon: '💼',
    color: '#475569',
    theme: { font: 'inter', paper: 'white', lines: 'lined' },
  },
  relationship: {
    icon: '💞',
    color: '#db2777',
    theme: { font: 'caveat', paper: 'rose', lines: 'lined' },
  },
  project: {
    icon: '🗂️',
    color: '#7c3aed',
    theme: { font: 'inter', paper: 'white', lines: 'dotted' },
  },
  custom: {
    icon: '📓',
    color: '#57534e',
    theme: { font: 'inter', paper: 'cream', lines: 'lined' },
  },
};

/** Create-or-replace with a client-generated id (offline-safe, idempotent). */
export const putDiaryRequestSchema = z.object({
  name: nameSchema,
  template: diaryTemplateSchema.default('custom'),
  icon: iconSchema.nullish(),
  color: colorSchema.nullish(),
  theme: diaryThemeSchema.optional(),
  aiEnabled: z.boolean().default(true),
  /** The version this change is based on. Omit when creating. */
  version: versionSchema.optional(),
});
export type PutDiaryRequest = z.infer<typeof putDiaryRequestSchema>;
/** What clients send: fields with server-side defaults may be omitted. */
export type PutDiaryInput = z.input<typeof putDiaryRequestSchema>;

export const patchDiaryRequestSchema = z
  .object({
    version: versionSchema,
    name: nameSchema.optional(),
    template: diaryTemplateSchema.optional(),
    icon: iconSchema.nullable().optional(),
    color: colorSchema.nullable().optional(),
    theme: diaryThemeSchema.optional(),
    aiEnabled: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 1, 'Provide at least one field to change');
export type PatchDiaryRequest = z.infer<typeof patchDiaryRequestSchema>;

export const reorderDiariesRequestSchema = z.object({
  /** Diary ids in display order. Diaries not listed keep their position. */
  ids: z
    .array(z.uuid())
    .min(1)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, 'Ids must be unique'),
});
export type ReorderDiariesRequest = z.infer<typeof reorderDiariesRequestSchema>;

/** Standard base64 of at most `maxBytes` bytes. */
export const base64Bytes = (minBytes: number, maxBytes: number) =>
  z.base64().refine(
    (value) => {
      const bytes = Math.floor((value.length * 3) / 4) - (value.match(/=+$/)?.[0].length ?? 0);
      return bytes >= minBytes && bytes <= maxBytes;
    },
    `Must be ${String(minBytes)} to ${String(maxBytes)} bytes`,
  );

/**
 * Client-side lock of a diary (docs/SPEC.md Section 14.7): Argon2id parameters and a verifier
 * sealed with the derived key. The passphrase and the key never reach the server.
 */
export const diaryLockSchema = z.object({
  algorithm: z.literal('argon2id'),
  /** 16 random bytes, base64. */
  salt: base64Bytes(16, 16),
  opsLimit: z.number().int().min(2).max(10),
  /** Bytes of memory for Argon2id: 16 MiB to 1 GiB. */
  memLimit: z
    .number()
    .int()
    .min(16 * 1024 * 1024)
    .max(1024 * 1024 * 1024),
  /** A known value sealed with the diary key, base64; lets a client spot a wrong passphrase. */
  verifier: base64Bytes(17, 256),
});
export type DiaryLock = z.infer<typeof diaryLockSchema>;

/** One-way: a locked diary cannot be unlocked, and only a diary without entries can be locked. */
export const lockDiaryRequestSchema = diaryLockSchema.extend({ version: versionSchema });
export type LockDiaryRequest = z.infer<typeof lockDiaryRequestSchema>;

export const diaryResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  template: diaryTemplateSchema,
  icon: z.string().nullable(),
  color: z.string().nullable(),
  theme: diaryThemeSchema,
  sortOrder: z.number().int(),
  aiEnabled: z.boolean(),
  locked: z.boolean(),
  /** KDF parameters and verifier of a locked diary; null otherwise. */
  lock: diaryLockSchema.nullable(),
  archived: z.boolean(),
  archivedAt: z.iso.datetime().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type DiaryResponse = z.infer<typeof diaryResponseSchema>;

export const diaryListResponseSchema = z.object({ items: z.array(diaryResponseSchema) });
export type DiaryListResponse = z.infer<typeof diaryListResponseSchema>;
