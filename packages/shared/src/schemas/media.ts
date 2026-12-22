import { z } from 'zod';

/** Media files a client can play or show; the raw upload is never exposed. */
export const mediaKindSchema = z.enum([
  'audio_normalized',
  'audio_stt',
  'video_720p',
  'thumbnail',
  'photo',
]);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const mediaAssetResponseSchema = z.object({
  id: z.uuid(),
  entryId: z.uuid(),
  kind: mediaKindSchema,
  /** The type to give a player, such as `audio/webm` or `video/mp4`. */
  mime: z.string(),
  durationSeconds: z.number().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
});
export type MediaAssetResponse = z.infer<typeof mediaAssetResponseSchema>;

export const mediaListResponseSchema = z.object({ items: z.array(mediaAssetResponseSchema) });
export type MediaListResponse = z.infer<typeof mediaListResponseSchema>;

/**
 * A short-lived token for one media file. Players cannot send an Authorization header, so it
 * goes in the stream URL: `/v1/media/{assetId}/stream?t={token}`.
 */
export const playbackTokenResponseSchema = z.object({
  token: z.string(),
  expiresAt: z.iso.datetime(),
});
export type PlaybackTokenResponse = z.infer<typeof playbackTokenResponseSchema>;
