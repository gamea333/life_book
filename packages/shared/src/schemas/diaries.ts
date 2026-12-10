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
  archived: z.boolean(),
  archivedAt: z.iso.datetime().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type DiaryResponse = z.infer<typeof diaryResponseSchema>;

export const diaryListResponseSchema = z.object({ items: z.array(diaryResponseSchema) });
export type DiaryListResponse = z.infer<typeof diaryListResponseSchema>;
