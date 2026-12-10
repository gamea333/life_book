/**
 * `pnpm storage:setup`: creates the bucket and applies CORS and lifecycle rules. Run once per
 * environment (and again whenever APP_URL changes). Uses the same S3_* settings as the services.
 */
import { loadConfig } from '@lifebook/shared';
import { z } from 'zod';
import { setUpBucket } from './bucket-setup';
import { ObjectStore } from './object-store';
import { storageEnvSchema } from './storage-config';

const config = loadConfig(storageEnvSchema.extend({ APP_URL: z.url() }));
const store = new ObjectStore(config);
try {
  const origin = new URL(config.APP_URL).origin;
  await setUpBucket(store, { allowedOrigins: [origin] });
  console.log(`Bucket "${config.S3_BUCKET}" ready (uploads allowed from ${origin}).`);
} finally {
  store.close();
}
