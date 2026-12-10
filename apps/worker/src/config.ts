import { baseEnvSchema, loadConfig } from '@lifebook/shared';
import { z } from 'zod';

export const workerEnvSchema = baseEnvSchema.extend({
  REDIS_URL: z.url(),
});

export type WorkerConfig = z.infer<typeof workerEnvSchema>;

export function loadWorkerConfig(env?: Record<string, string | undefined>): WorkerConfig {
  return loadConfig(workerEnvSchema, env);
}
