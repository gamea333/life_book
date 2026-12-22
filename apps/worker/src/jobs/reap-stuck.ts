import {
  schema,
  transitionEntry,
  usersWithStuckEntries,
  withUser,
  type Database,
} from '@lifebook/db';
import { jobId, type EntryJobName, type JobRequest } from '@lifebook/jobs';
import { PROCESSING_STATUSES, type ProcessingStatus } from '@lifebook/shared';
import { and, inArray, isNull, lt, or, eq, sql } from 'drizzle-orm';
import { SystemJobProcessor, type ProcessorDeps } from '../runtime/job-processor';

const { entries } = schema;

/** An entry that has not moved for this long in a background step is stuck (Section 13.3). */
export const STUCK_AFTER_MS = 30 * 60_000;
/** Re-enqueues per entry before the reaper gives up and fails it. */
export const MAX_REAPS = 3;
export const STUCK_FAILURE_CODE = 'PROCESSING_TIMEOUT';

/** The job that moves an entry on from each background step. */
export const STEP_JOBS: Record<ProcessingStatus, EntryJobName> = {
  UPLOADED: 'process_media',
  PROCESSING_MEDIA: 'process_media',
  TRANSCRIBING: 'transcribe',
  ANALYZING: 'analyze_entry',
  EMBEDDING: 'embed_entry',
};

export interface ReaperQueues {
  enqueue(job: JobRequest): Promise<void>;
  pendingEntryIds(job: EntryJobName): Promise<Set<string>>;
}

export interface ReapResult {
  users: number;
  /** Stuck entries whose job was lost (for example with Redis data) and is enqueued again. */
  requeued: number;
  /** Entries failed after MAX_REAPS re-enqueues. */
  failed: number;
  /** Old entries whose job is still queued or running: left alone. */
  waiting: number;
}

/**
 * Body of the `reap_stuck` job (every 10 minutes): finds entries stuck in a background step for
 * over 30 minutes. If their job is still queued or running it waits; otherwise it enqueues the
 * step's job again, up to MAX_REAPS times, then fails the entry. Discovery uses a SECURITY
 * DEFINER function (migration 0005); each user's changes run under withUser and RLS.
 */
export async function reapStuckEntries(
  db: Database,
  queues: ReaperQueues,
  {
    now = new Date(),
    batchSize = 100,
    stuckAfterMs = STUCK_AFTER_MS,
  }: { now?: Date; batchSize?: number; stuckAfterMs?: number } = {},
): Promise<ReapResult> {
  const before = new Date(now.getTime() - stuckAfterMs);
  const result: ReapResult = { users: 0, requeued: 0, failed: 0, waiting: 0 };
  const pending = new Map<EntryJobName, Set<string>>();
  const pendingFor = async (job: EntryJobName) => {
    let ids = pending.get(job);
    if (!ids) {
      ids = await queues.pendingEntryIds(job);
      pending.set(job, ids);
    }
    return ids;
  };
  const seen = new Set<string>();

  for (;;) {
    const userIds = (await usersWithStuckEntries(db, before, now, batchSize)).filter(
      (id) => !seen.has(id),
    );
    if (userIds.length === 0) return result;

    for (const userId of userIds) {
      seen.add(userId);
      result.users += 1;
      await withUser(db, userId, async (tx) => {
        const stuck = await tx
          .select({ id: entries.id, status: entries.status, attempts: entries.attempts })
          .from(entries)
          .where(
            and(
              inArray(entries.status, PROCESSING_STATUSES),
              lt(entries.updatedAt, before),
              isNull(entries.deletedAt),
              or(isNull(entries.aiDeferredUntil), lt(entries.aiDeferredUntil, now)),
            ),
          )
          .for('update', { skipLocked: true });

        for (const entry of stuck) {
          const job = STEP_JOBS[entry.status as ProcessingStatus];
          if ((await pendingFor(job)).has(entry.id)) {
            result.waiting += 1;
          } else if (entry.attempts >= MAX_REAPS) {
            await transitionEntry(tx, entry.id, 'FAILED', { failureCode: STUCK_FAILURE_CODE });
            result.failed += 1;
          } else {
            const attempt = entry.attempts + 1;
            // Also refreshes updated_at, so the entry gets another 30 minutes.
            await tx
              .update(entries)
              .set({ attempts: sql`${entries.attempts} + 1` })
              .where(eq(entries.id, entry.id));
            // Inside the transaction: if Redis refuses, the attempt is not counted.
            await queues.enqueue({
              name: job,
              id: jobId(job, entry.id, 'reap', attempt),
              data: { entryId: entry.id, userId },
            });
            result.requeued += 1;
          }
        }
      });
    }
  }
}

export class ReapStuckProcessor extends SystemJobProcessor {
  readonly name = 'reap_stuck';

  constructor(
    deps: ProcessorDeps,
    private readonly queues: ReaperQueues,
  ) {
    super(deps);
  }

  protected async sweep() {
    return { ...(await reapStuckEntries(this.deps.db, this.queues)) };
  }
}
