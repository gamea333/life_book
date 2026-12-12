import {
  schema,
  transitionEntry,
  usersWithExpiredUploads,
  withUser,
  type Database,
} from '@lifebook/db';
import type { ObjectStore } from '@lifebook/storage';
import { and, eq, lt } from 'drizzle-orm';
import { SystemJobProcessor, type ProcessorDeps } from '../runtime/job-processor';

const { entries, uploads } = schema;

export interface ExpireUploadsResult {
  users: number;
  uploads: number;
}

/**
 * Body of the `expire_uploads` maintenance job (scenario U2): uploads not completed within their
 * 24 hours are aborted in storage, marked `expired`, and their entries marked FAILED so the app
 * offers to upload again. Discovery uses a SECURITY DEFINER function (migration 0004); each
 * user's changes run under withUser and RLS. Idempotent and safe to re-run.
 */
export async function expireUploads(
  db: Database,
  store: ObjectStore,
  { now = new Date(), batchSize = 100 }: { now?: Date; batchSize?: number } = {},
): Promise<ExpireUploadsResult> {
  const result: ExpireUploadsResult = { users: 0, uploads: 0 };
  const seen = new Set<string>();

  for (;;) {
    // Rows locked by a concurrent run are skipped; stop once only those remain.
    const userIds = (await usersWithExpiredUploads(db, now, batchSize)).filter(
      (id) => !seen.has(id),
    );
    if (userIds.length === 0) return result;

    for (const userId of userIds) {
      seen.add(userId);
      result.users += 1;
      result.uploads += await withUser(db, userId, async (tx) => {
        const expired = await tx
          .select()
          .from(uploads)
          .where(and(eq(uploads.status, 'initiated'), lt(uploads.expiresAt, now)))
          .for('update', { skipLocked: true });
        for (const upload of expired) {
          await store.abortMultipartUpload(upload.storageKey, upload.s3UploadId);
          await tx.update(uploads).set({ status: 'expired' }).where(eq(uploads.id, upload.id));
          const [entry] = await tx
            .select({ status: entries.status })
            .from(entries)
            .where(eq(entries.id, upload.entryId));
          if (entry?.status === 'UPLOADING') {
            await transitionEntry(tx, upload.entryId, 'FAILED', { failureCode: 'UPLOAD_EXPIRED' });
          }
        }
        return expired.length;
      });
    }
  }
}

export class ExpireUploadsProcessor extends SystemJobProcessor {
  readonly name = 'expire_uploads';

  constructor(
    deps: ProcessorDeps,
    private readonly store: ObjectStore,
  ) {
    super(deps);
  }

  protected async sweep() {
    return { ...(await expireUploads(this.deps.db, this.store)) };
  }
}
