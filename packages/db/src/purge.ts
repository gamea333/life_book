import { and, isNotNull, lt, sql } from 'drizzle-orm';
import type { Database } from './client';
import { diaries, entries, idempotencyKeys, syncChanges } from './schema';
import { SYNC_RETENTION_DAYS } from './sync-changes';
import { withUser } from './with-user';

/** Soft-deleted diaries and entries are kept this long so they can be restored (DIA-3). */
export const DELETED_RETENTION_DAYS = 30;
/** Stored idempotent responses are replayable for this long. */
export const IDEMPOTENCY_RETENTION_HOURS = 24;

export interface PurgeResult {
  users: number;
  diaries: number;
  entries: number;
  idempotencyKeys: number;
  syncChanges: number;
}

export interface PurgeOptions {
  now?: Date;
  /** Users handled per discovery round. */
  batchSize?: number;
}

/**
 * Body of the `purge_deleted` maintenance job: hard-deletes diaries and entries soft-deleted more
 * than 30 days ago (their transcripts, insights, chunks and media rows cascade) and expired
 * idempotency keys and sync changes. Discovery uses a SECURITY DEFINER function (migration 0003); each user's
 * deletes run under withUser and RLS. Idempotent and safe to re-run.
 */
export async function purgeDeleted(
  db: Database,
  { now = new Date(), batchSize = 100 }: PurgeOptions = {},
): Promise<PurgeResult> {
  const deletedBefore = new Date(now.getTime() - DELETED_RETENTION_DAYS * 86_400_000);
  const idempotencyBefore = new Date(now.getTime() - IDEMPOTENCY_RETENTION_HOURS * 3_600_000);
  // A day longer than any cursor may be old, so a valid cursor never misses a removed change.
  const syncBefore = new Date(now.getTime() - (SYNC_RETENTION_DAYS + 1) * 86_400_000);
  const result: PurgeResult = {
    users: 0,
    diaries: 0,
    entries: 0,
    idempotencyKeys: 0,
    syncChanges: 0,
  };

  for (;;) {
    const { rows } = await db.execute<{ user_id: string }>(
      sql`SELECT user_id FROM purge_candidate_users(${deletedBefore}, ${idempotencyBefore}, ${syncBefore}, ${batchSize})`,
    );
    if (rows.length === 0) return result;

    for (const { user_id: userId } of rows) {
      await withUser(db, userId, async (tx) => {
        const purgedDiaries = await tx
          .delete(diaries)
          .where(and(isNotNull(diaries.deletedAt), lt(diaries.deletedAt, deletedBefore)))
          .returning({ id: diaries.id });
        const purgedEntries = await tx
          .delete(entries)
          .where(and(isNotNull(entries.deletedAt), lt(entries.deletedAt, deletedBefore)))
          .returning({ id: entries.id });
        const purgedKeys = await tx
          .delete(idempotencyKeys)
          .where(lt(idempotencyKeys.createdAt, idempotencyBefore))
          .returning({ key: idempotencyKeys.key });
        const purgedChanges = await tx
          .delete(syncChanges)
          .where(lt(syncChanges.changedAt, syncBefore))
          .returning({ id: syncChanges.id });
        result.syncChanges += purgedChanges.length;
        result.diaries += purgedDiaries.length;
        result.entries += purgedEntries.length;
        result.idempotencyKeys += purgedKeys.length;
      });
      result.users++;
    }
  }
}
