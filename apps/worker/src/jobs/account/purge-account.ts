import { schema, withUser, type Database } from '@lifebook/db';
import { storageKeys, type ObjectStore } from '@lifebook/storage';
import { eq, sql } from 'drizzle-orm';

const { auditLog, uploads, users } = schema;

export interface PurgeAccountResult {
  /** False when there was nothing to purge: already gone, or not being deleted. */
  purged: boolean;
  objects: number;
}

/**
 * Removes everything of an account whose deletion was requested (PRIV-3): unfinished uploads,
 * every stored file, then the user row, which cascades to all of its rows. The audit trail keeps
 * ids and actions but forgets IPs and user agents, and one final `account_purged` record without
 * a user id remains. Idempotent: safe to repeat after a crash at any point. Never touches an
 * account that is not `deleting`.
 */
export async function purgeAccount(
  db: Database,
  store: ObjectStore,
  userId: string,
): Promise<PurgeAccountResult> {
  const pending = await withUser(db, userId, async (tx) => {
    const [user] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId));
    if (user?.status !== 'deleting') return null;
    return tx
      .select({ storageKey: uploads.storageKey, s3UploadId: uploads.s3UploadId })
      .from(uploads)
      .where(eq(uploads.status, 'initiated'));
  });
  if (!pending) return { purged: false, objects: 0 };

  for (const upload of pending) {
    await store.abortMultipartUpload(upload.storageKey, upload.s3UploadId);
  }
  let objects = 0;
  for (const prefix of storageKeys.userPrefixes(userId)) {
    objects += await store.deletePrefix(prefix);
  }

  await withUser(db, userId, async (tx) => {
    await tx.execute(sql`SELECT forget_audit_details(${userId})`);
    await tx.delete(users).where(eq(users.id, userId));
  });
  await db.insert(auditLog).values({ userId: null, actor: 'worker', action: 'account_purged' });
  return { purged: true, objects };
}
