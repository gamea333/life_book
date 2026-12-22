import { z } from 'zod';

export const devicePlatformSchema = z.enum(['web', 'android', 'ios']);

export const deviceInputSchema = z.object({
  /** Human label, e.g. "Chrome on Windows" or "Pixel 8 app". */
  name: z.string().trim().min(1).max(100),
  platform: devicePlatformSchema,
});
export type DeviceInput = z.infer<typeof deviceInputSchema>;

export const deviceResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  platform: devicePlatformSchema,
  lastSeenAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  /** True for the device making the request. */
  current: z.boolean(),
});
export type DeviceResponse = z.infer<typeof deviceResponseSchema>;

export const deviceListResponseSchema = z.object({ items: z.array(deviceResponseSchema) });

/** The address the phone's push service gave this app (Firebase registration token). */
export const pushTokenRequestSchema = z.object({ token: z.string().min(16).max(4096) });
export type PushTokenRequest = z.infer<typeof pushTokenRequestSchema>;
