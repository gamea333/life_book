import { readFileSync } from 'node:fs';
import { aiEnvSchema } from '@lifebook/ai-gateway';
import { baseEnvSchema, loadConfig } from '@lifebook/shared';
import { storageEnvSchema } from '@lifebook/storage';
import { z } from 'zod';

const booleanFromEnv = z.enum(['true', 'false']).transform((value) => value === 'true');

export const apiEnvSchema = baseEnvSchema
  .extend({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().default('0.0.0.0'),
    /** Reverse proxies in front of the API; needed to see the real client IP for rate limits. */
    TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().max(5).default(0),
    APP_URL: z.url(),
    /** Shared with the website, whose sign-in proxy names each visitor's address (ADR 0022). */
    WEB_PROXY_SECRET: z.string().min(32).optional(),
    /** Whether new accounts can be created; the live demo cannot send verification emails. */
    SIGN_UP: booleanFromEnv.default(true),
    /** Sign-in with Google (AUTH-2): on when both are set. */
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    /** Cloudflare Turnstile bot check on the sign-in forms (AUTH-8): on when set. */
    TURNSTILE_SECRET: z.string().min(1).optional(),
    DATABASE_URL: z.url(),
    REDIS_URL: z.url(),
    /** Ed25519 private key: a PEM file path (production) or base64-encoded PEM (local development). */
    JWT_PRIVATE_KEY_PATH: z.string().min(1).optional(),
    JWT_PRIVATE_KEY: z.string().min(1).optional(),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    COOKIE_SECURE: booleanFromEnv.optional(),
    SMTP_URL: z.url(),
    EMAIL_FROM: z.string().min(3),
    ...storageEnvSchema.shape,
    ...aiEnvSchema.shape,
    /** S3 multipart parts must be at least 5 MB (except the last). */
    UPLOAD_PART_SIZE_MB: z.coerce.number().int().min(5).max(64).default(8),
    USER_STORAGE_QUOTA_MB: z.coerce.number().int().positive().default(500),
    /** Keep-alive comment interval on `GET /events`; each one re-checks the session. */
    EVENTS_HEARTBEAT_SECONDS: z.coerce.number().positive().max(300).default(25),
    /** Let visitors try the app as guests, without signing up (DEMO-1). */
    GUEST_DEMO: booleanFromEnv.default(false),
    /** Guest accounts stored at once; each may hold GUEST_LIMITS.storageBytes of recordings. */
    GUEST_MAX_ACCOUNTS: z.coerce.number().int().positive().default(60),
    /** Ask questions guests may send to the model per IP per day (DEMO-2). */
    DEMO_ASK_PER_IP_PER_DAY: z.coerce.number().int().nonnegative().default(5),
  })
  .refine((env) => Boolean(env.GOOGLE_CLIENT_ID) === Boolean(env.GOOGLE_CLIENT_SECRET), {
    error: 'Set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither',
    path: ['GOOGLE_CLIENT_SECRET'],
  })
  .refine((env) => env.JWT_PRIVATE_KEY_PATH ?? env.JWT_PRIVATE_KEY, {
    error: 'Set JWT_PRIVATE_KEY_PATH (production) or JWT_PRIVATE_KEY (development)',
    path: ['JWT_PRIVATE_KEY_PATH'],
  });

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export function loadApiConfig(env?: Record<string, string | undefined>): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}

export function readJwtPrivateKeyPem(config: ApiConfig): string {
  if (config.JWT_PRIVATE_KEY_PATH) return readFileSync(config.JWT_PRIVATE_KEY_PATH, 'utf8');
  return Buffer.from(config.JWT_PRIVATE_KEY ?? '', 'base64').toString('utf8');
}

/** Refresh cookies are Secure everywhere except plain-http local development. */
export function cookieSecure(config: ApiConfig): boolean {
  return config.COOKIE_SECURE ?? config.NODE_ENV === 'production';
}
