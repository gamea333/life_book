import { z } from 'zod';
import { timezoneSchema } from './common';

export const meResponseSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  timezone: z.string(),
  locale: z.string(),
  emailVerified: z.boolean(),
  /** False for guests and for people who only ever signed in with Google. */
  hasPassword: z.boolean(),
  aiConsent: z.boolean(),
  /** When a guest's demo ends and everything in it is deleted; null for normal accounts. */
  demoExpiresAt: z.iso.datetime().nullable(),
  /** Older phone apps must update before they can go on (scenario M3). */
  minimumSupportedClient: z.object({ android: z.string(), ios: z.string() }),
  createdAt: z.iso.datetime(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const updateMeRequestSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    timezone: timezoneSchema,
    locale: z.string().min(2).max(16),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field');
export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>;
