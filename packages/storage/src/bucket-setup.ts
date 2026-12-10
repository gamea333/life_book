import {
  CreateBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import type { ObjectStore } from './object-store';

/** Raw uploads are processed within minutes; anything older is abandoned. */
export const INBOX_ABORT_INCOMPLETE_DAYS = 1;
export const INBOX_EXPIRE_DAYS = 2;

export interface BucketSetupOptions {
  /** Web origins allowed to PUT upload parts directly (the web app's URL). */
  allowedOrigins: string[];
}

/**
 * Creates the bucket if needed and applies CORS (browsers upload parts straight to storage and
 * must read each part's ETag) and the `inbox/` lifecycle backstop: incomplete multipart uploads
 * are aborted after a day and leftover raw files deleted after two. Idempotent.
 */
export async function setUpBucket(store: ObjectStore, { allowedOrigins }: BucketSetupOptions) {
  const Bucket = store.bucket;
  try {
    await store.client.send(new CreateBucketCommand({ Bucket }));
  } catch (error) {
    const exists =
      error instanceof S3ServiceException &&
      ['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(error.name);
    if (!exists) throw error;
  }
  await store.client.send(
    new PutBucketCorsCommand({
      Bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: allowedOrigins,
            AllowedMethods: ['PUT'],
            AllowedHeaders: ['content-type'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  await store.client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket,
      LifecycleConfiguration: {
        Rules: [
          {
            ID: 'inbox-cleanup',
            Status: 'Enabled',
            Filter: { Prefix: 'inbox/' },
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: INBOX_ABORT_INCOMPLETE_DAYS },
            Expiration: { Days: INBOX_EXPIRE_DAYS },
          },
        ],
      },
    }),
  );
}
