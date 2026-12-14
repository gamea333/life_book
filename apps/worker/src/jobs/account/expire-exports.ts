import { schema, usersWithExpiredExports, withUser, type Database } from '@lifebook/db';
import type { ObjectStore } from '@lifebook/storage';
import { and, eq, lt } from 'drizzle-orm';
import { SystemJobProcessor, type ProcessorDeps } from '../../runtime/job-processor';

const { exports } = schema;

/**
 * Body of the hourly `expire_exports` job (PRIV-2): exports past their 24 hours lose their file
 * and are marked `expired`. Idempotent; each user's changes run under withUser and RLS.
 */
export async function expireExports(
  db: Database,
  store: ObjectStore,
  { now = new Date(), batchSize = 100 }: { now?: Date; batchSize?: number } = {},
): Promise<{ users: number; exports: number }> {
  const result = { users: 0, exports: 0 };
  const seen = new Set<string>();
  for (;;) {
    const userIds = (await usersWithExpiredExports(db, now, batchSize)).filter(
      (id) => !seen.has(id),
    );
    if (userIds.length === 0) return result;
    for (const userId of userIds) {
      seen.add(userId);
      result.users++;
      result.exports += await withUser(db, userId, async (tx) => {
        const expired = await tx
          .select({ id: exports.id, storageKey: exports.storageKey })
          .from(exports)
          .where(and(eq(exports.status, 'ready'), lt(exports.expiresAt, now)))
          .for('update', { skipLocked: true });
        for (const row of expired) {
          if (row.storageKey) await store.deleteObject(row.storageKey);
          await tx
            .update(exports)
            .set({ status: 'expired', storageKey: null })
            .where(eq(exports.id, row.id));
        }
        return expired.length;
      });
    }
  }
}

export class ExpireExportsProcessor extends SystemJobProcessor {
  readonly name = 'expire_exports';

  constructor(
    deps: ProcessorDeps,
    private readonly store: ObjectStore,
  ) {
    super(deps);
  }

  protected async sweep() {
    return expireExports(this.deps.db, this.store);
  }
}
