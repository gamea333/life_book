import { baseEnvSchema, loadConfig } from '@lifebook/shared';
import { z } from 'zod';

export const apiEnvSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  APP_URL: z.url(),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
});

export type ApiConfig = z.infer<typeof apiEnvSchema>;

export function loadApiConfig(env?: Record<string, string | undefined>): ApiConfig {
  return loadConfig(apiEnvSchema, env);
}
