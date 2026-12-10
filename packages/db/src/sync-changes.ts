import type { Transaction } from './client';
import { syncChanges } from './schema';

export type SyncEntityType = 'diary' | 'entry';
export type SyncOp = 'upsert' | 'delete';

/**
 * Appends to the per-user change feed that offline clients pull from (docs/SPEC.md Section 17).
 * Call in the same transaction as the change, inside withUser.
 */
export async function recordSyncChange(
  tx: Transaction,
  userId: string,
  entityType: SyncEntityType,
  entityId: string,
  op: SyncOp,
): Promise<void> {
  await tx.insert(syncChanges).values({ userId, entityType, entityId, op });
}
