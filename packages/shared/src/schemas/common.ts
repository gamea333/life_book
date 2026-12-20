import { z } from 'zod';
import { canonicalTimezone, isSelectableTimezone } from '../dates/canonical-timezone';

export const uuidSchema = z.uuid();

/**
 * IANA timezone, stored in its current name (`Asia/Calcutta` arrives as `Asia/Kolkata`) so that
 * Postgres knows it too. Legacy link names such as `US/Eastern` are refused.
 */
export const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .transform(canonicalTimezone)
  .refine(isSelectableTimezone, 'Unknown timezone');

export const acceptedResponseSchema = z.object({ status: z.literal('accepted') });
export type AcceptedResponse = z.infer<typeof acceptedResponseSchema>;
