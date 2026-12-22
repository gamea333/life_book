import { z } from 'zod';

/** PRIV-1: the account-wide AI switch. Diaries have their own (`aiEnabled`). */
export const settingsResponseSchema = z.object({
  /** Whether diary text may be sent to the AI providers named on the privacy page. */
  aiConsent: z.boolean(),
  /** When consent was last given; null if never or withdrawn. */
  aiConsentAt: z.iso.datetime().nullable(),
});
export type SettingsResponse = z.infer<typeof settingsResponseSchema>;

export const updateSettingsRequestSchema = z.object({ aiConsent: z.boolean() });
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;

export const exportStatusSchema = z.enum(['pending', 'ready', 'failed', 'expired']);
export type ExportStatus = z.infer<typeof exportStatusSchema>;

/** PRIV-2: an export of everything in the account, as a ZIP kept for 24 hours. */
export const exportResponseSchema = z.object({
  id: z.uuid(),
  status: exportStatusSchema,
  /** ZIP size in bytes, once ready. */
  sizeBytes: z.number().int().nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  /** When the download stops working. */
  expiresAt: z.iso.datetime().nullable(),
});
export type ExportResponse = z.infer<typeof exportResponseSchema>;

export const exportListResponseSchema = z.object({ items: z.array(exportResponseSchema) });
export type ExportListResponse = z.infer<typeof exportListResponseSchema>;

/**
 * A short-lived token for downloading one export. A download link cannot send an Authorization
 * header, so it goes in the URL: `/v1/account/exports/{id}/file?t={token}`.
 */
export const exportTokenResponseSchema = z.object({
  token: z.string(),
  expiresAt: z.iso.datetime(),
});
export type ExportTokenResponse = z.infer<typeof exportTokenResponseSchema>;

/** PRIV-3: deleting the account needs the password again; only guests, who have none, omit it. */
export const deleteAccountRequestSchema = z.object({
  password: z.string().min(1).max(256).optional(),
});
export type DeleteAccountRequest = z.infer<typeof deleteAccountRequestSchema>;
