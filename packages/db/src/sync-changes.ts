import { sql } from 'drizzle-orm';
import type { Transaction } from './client';
import { syncChanges } from './schema';

export type SyncEntityType = 'diary' | 'entry' | 'summary';

/** Changes are kept this long; a client away for longer starts over (SYNC_RESET_REQUIRED). */
export const SYNC_RETENTION_DAYS = 30;

/** Advisory lock class for one user's change feed (the second key is a hash of the user id). */
const SYNC_FEED_LOCK = 4_216_002;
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
  // Shared, so writers never wait for each other. Taken before the id is allocated: see below.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock_shared(${SYNC_FEED_LOCK}, hashtext(${userId}))`,
  );
  await tx.insert(syncChanges).values({ userId, entityType, entityId, op });
}

/**
 * Waits for the user's changes still being written, and holds new ones back until this transaction
 * ends. Ids are allocated before commit, so without this a reader could see change 11, move its
 * cursor past it and never see change 10, which committed a moment later. Keep the transaction short.
 */
export async function settleSyncFeed(tx: Transaction, userId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${SYNC_FEED_LOCK}, hashtext(${userId}))`);
}
