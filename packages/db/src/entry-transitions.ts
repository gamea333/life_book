import { assertTransition, type EntryStatus } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import type { Transaction } from './client';
import { appendOutboxEvent } from './outbox';
import { entries } from './schema';
import { recordSyncChange } from './sync-changes';

export interface TransitionOptions {
  /** Machine-readable reason, set when moving to FAILED and cleared otherwise. */
  failureCode?: string;
}

export type TransitionedEntry = Pick<
  typeof entries.$inferSelect,
  'id' | 'userId' | 'diaryId' | 'status' | 'failureCode'
>;

/**
 * Moves an entry to `to` under the state machine (docs/SPEC.md Section 13.1): locks the row,
 * rejects illegal transitions with IllegalTransitionError, records the sync change and writes an
 * `entry.status_changed` outbox event in the same transaction, which reaches the user's clients
 * as a live event. Run inside withUser. Returns null when the entry does not exist.
 */
export async function transitionEntry(
  tx: Transaction,
  entryId: string,
  to: EntryStatus,
  { failureCode }: TransitionOptions = {},
): Promise<TransitionedEntry | null> {
  const [current] = await tx
    .select({ status: entries.status })
    .from(entries)
    .where(eq(entries.id, entryId))
    .for('update');
  if (!current) return null;
  assertTransition(current.status, to);

  const [row] = await tx
    .update(entries)
    .set({
      status: to,
      failureCode: to === 'FAILED' ? (failureCode ?? 'PROCESSING_FAILED') : null,
      failureDetail: null,
      // Any move ends a wait for AI capacity.
      aiDeferredUntil: null,
    })
    .where(eq(entries.id, entryId))
    .returning({
      id: entries.id,
      userId: entries.userId,
      diaryId: entries.diaryId,
      status: entries.status,
      failureCode: entries.failureCode,
    });
  if (!row) return null;

  await recordSyncChange(tx, row.userId, 'entry', row.id, 'upsert');
  await appendOutboxEvent(tx, {
    type: 'entry.status_changed',
    entryId: row.id,
    userId: row.userId,
    diaryId: row.diaryId,
    status: row.status,
    failureCode: row.failureCode,
  });
  return row;
}
