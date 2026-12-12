import { z } from 'zod';

/** User-triggered AI actions with a per-day allowance. */
export const AI_QUOTA_ACTIONS = [
  'ask',
  'reanalyze',
  'regenerate_summary',
  'audio_minutes',
  'video_minutes',
] as const;
export const aiQuotaActionSchema = z.enum(AI_QUOTA_ACTIONS);
export type AiQuotaAction = z.infer<typeof aiQuotaActionSchema>;

export const aiQuotaResponseSchema = z.object({
  /** The UTC day these counts belong to. */
  day: z.iso.date(),
  resetsAt: z.iso.datetime(),
  quotas: z.array(
    z.object({
      action: aiQuotaActionSchema,
      limit: z.number().int().nonnegative(),
      used: z.number().int().nonnegative(),
      remaining: z.number().int().nonnegative(),
    }),
  ),
});
export type AiQuotaResponse = z.infer<typeof aiQuotaResponseSchema>;
