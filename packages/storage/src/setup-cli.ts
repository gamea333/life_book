/**
 * `pnpm storage:setup`: creates the bucket and applies CORS and lifecycle rules. Run once per
 * environment (and again whenever APP_URL changes). Uses the same S3_* settings as the services.
 * STORAGE_EXTRA_ORIGINS (comma-separated) allows more web origins, such as the e2e web app.
 */
import { loadConfig } from '@lifebook/shared';
import { z } from 'zod';
import { setUpBucket } from './bucket-setup';
import { ObjectStore } from './object-store';
import { storageEnvSchema } from './storage-config';

const config = loadConfig(
  storageEnvSchema.extend({
    APP_URL: z.url(),
    STORAGE_EXTRA_ORIGINS: z
      .string()
      .default('')
      .transform((list) =>
        list
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.url())),
  }),
);
const store = new ObjectStore(config);
try {
  const origins = [config.APP_URL, ...config.STORAGE_EXTRA_ORIGINS].map(
    (url) => new URL(url).origin,
  );
  await setUpBucket(store, { allowedOrigins: [...new Set(origins)] });
  console.log(`Bucket "${config.S3_BUCKET}" ready (uploads allowed from ${origins.join(', ')}).`);
} finally {
  store.close();
}
