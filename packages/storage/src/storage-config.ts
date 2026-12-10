import { z } from 'zod';

const booleanFromEnv = z.enum(['true', 'false']).transform((value) => value === 'true');

/** S3-compatible object storage: Cloudflare R2 in production, SeaweedFS locally (ADR 0005). */
export const storageEnvSchema = z.object({
  S3_ENDPOINT: z.url(),
  /**
   * The endpoint browsers and phones use for presigned URLs, when it differs from the one the
   * servers use (e.g. a container hostname). Defaults to S3_ENDPOINT.
   */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().min(3),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  /** Path-style URLs (`endpoint/bucket/key`); needed by SeaweedFS, harmless on R2. */
  S3_FORCE_PATH_STYLE: booleanFromEnv.default(true),
});

export type StorageConfig = z.infer<typeof storageEnvSchema>;
