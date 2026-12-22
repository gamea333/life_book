import {
  beginAccountDeletion,
  expiredDemoUsers,
  schema,
  withUser,
  type Database,
} from '@lifebook/db';
import { SystemJobProcessor } from '../../runtime/job-processor';

const { auditLog } = schema;

/**
 * Body of the hourly `expire_demos` job (DEMO-4): guests whose 24 hours are over lose their data
 * key at once and are handed to `delete_account`, which removes rows and files. Idempotent: an
 * account already being deleted is no longer found.
 */
export async function expireDemos(
  db: Database,
  { now = new Date(), batchSize = 100 }: { now?: Date; batchSize?: number } = {},
): Promise<{ users: number }> {
  let expired = 0;
  for (;;) {
    const userIds = await expiredDemoUsers(db, now, batchSize);
    for (const userId of userIds) {
      await withUser(db, userId, async (tx) => {
        if (!(await beginAccountDeletion(tx, userId, now))) return;
        await tx.insert(auditLog).values({ userId, actor: 'worker', action: 'demo_expired' });
        expired++;
      });
    }
    if (userIds.length < batchSize) return { users: expired };
  }
}

export class ExpireDemosProcessor extends SystemJobProcessor {
  readonly name = 'expire_demos';

  protected async sweep() {
    return expireDemos(this.deps.db);
  }
}
