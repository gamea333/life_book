import { baseEnvSchema, loadConfig } from '@lifebook/shared';
import { storageEnvSchema } from '@lifebook/storage';
import { z } from 'zod';

export const workerEnvSchema = baseEnvSchema.extend({
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  ...storageEnvSchema.shape,
  OUTBOX_POLL_MS: z.coerce.number().int().min(50).max(60_000).default(500),
  /** Bull Board (queue admin UI) on 127.0.0.1; served only when NODE_ENV=development. */
  BULL_BOARD_PORT: z.coerce.number().int().min(1).max(65535).default(4001),
});

export type WorkerConfig = z.infer<typeof workerEnvSchema>;

export function loadWorkerConfig(env?: Record<string, string | undefined>): WorkerConfig {
  return loadConfig(workerEnvSchema, env);
}
