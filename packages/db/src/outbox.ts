import type { EntryStatus, PipelineStep } from '@lifebook/shared';
import { and, gt, inArray, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client';
import { outbox } from './schema';

/**
 * Domain events (docs/SPEC.md Section 13). The outbox relay turns them into background jobs and
 * live events for the user's clients. Payloads carry ids and statuses only, never content.
 */
export type OutboxEvent =
  | { type: 'entry.text_changed'; entryId: string; userId: string }
  | { type: 'entry.deleted'; entryId: string; userId: string }
  | { type: 'diary.deleted'; diaryId: string; userId: string }
  /** A voice or video file finished uploading to the inbox and awaits processing. */
  | { type: 'media.uploaded'; entryId: string; userId: string; uploadId: string }
  /** Media processing finished; the entry's speech needs transcribing. `assetId` is the new audio. */
  | { type: 'media.processed'; entryId: string; userId: string; assetId: string }
  /** A transcript with speech was saved; the entry awaits analysis. */
  | { type: 'entry.transcribed'; entryId: string; userId: string }
  /** An entry's insight was saved; its text can be indexed for search. */
  | { type: 'entry.analyzed'; entryId: string; userId: string }
  /** ENT-6: the user retried a failed entry; the pipeline resumes at `step`. */
  | {
      type: 'entry.retry_requested';
      entryId: string;
      userId: string;
      step: PipelineStep;
    }
  /** ENT-7: the user asked for a fresh analysis of an entry (quota already charged). */
  | { type: 'entry.reanalyze_requested'; entryId: string; userId: string }
  /** AI-7: the user asked for this summary to be rebuilt now (quota already charged). */
  | {
      type: 'summary.regenerate_requested';
      userId: string;
      diaryId: string;
      period: 'day' | 'week';
      periodStart: string;
    }
  /** A daily or weekly summary was saved. */
  | {
      type: 'summary.ready';
      userId: string;
      diaryId: string;
      period: 'day' | 'week';
      periodStart: string;
    }
  /** PRIV-2: the user asked for an export of everything; `exportId` is its `exports` row. */
  | { type: 'account.export_requested'; userId: string; exportId: string }
  /** The export ZIP is stored and can be downloaded. */
  | { type: 'account.export_ready'; userId: string; exportId: string }
  /** PRIV-3: the account's key is destroyed; its rows and files await the purge. */
  | { type: 'account.deletion_requested'; userId: string }
  /** Written by transitionEntry for every status change. */
  | {
      type: 'entry.status_changed';
      entryId: string;
      userId: string;
      diaryId: string;
      status: EntryStatus;
      failureCode: string | null;
    };

export type OutboxEventType = OutboxEvent['type'];

/**
 * Transactional outbox: written in the same transaction as the change, so an event exists if and
 * only if the change committed.
 */
export async function appendOutboxEvent(tx: Transaction, event: OutboxEvent): Promise<void> {
  const [aggregateType, aggregateId] =
    'entryId' in event
      ? ['entry', event.entryId]
      : 'diaryId' in event
        ? ['diary', event.diaryId]
        : 'exportId' in event
          ? ['export', event.exportId]
          : ['user', event.userId];
  const { type, ...payload } = event;
  await tx.insert(outbox).values({ aggregateType, aggregateId, eventType: type, payload });
}

/** Events whose jobs can run again harmlessly: each checks what is already done and spends no AI on it. */
const REPLAYABLE_EVENTS: OutboxEventType[] = [
  'entry.text_changed',
  'entry.analyzed',
  'summary.regenerate_requested',
  'account.export_requested',
  'account.deletion_requested',
];

/**
 * After Redis lost its data, the jobs of recently relayed events may never have run. Marks those
 * events unpublished so the relay queues them again. Counts back from the last relayed event, not
 * from now, because a sleeping server may have been stopped for days. Returns how many.
 */
export async function replayRecentEvents(db: Database, windowMs: number): Promise<number> {
  const { rowCount } = await db
    .update(outbox)
    .set({ publishedAt: null })
    .where(
      and(
        inArray(outbox.eventType, REPLAYABLE_EVENTS),
        gt(
          outbox.publishedAt,
          sql`(SELECT max(published_at) FROM outbox) - make_interval(secs => ${windowMs / 1000})`,
        ),
      ),
    );
  return rowCount ?? 0;
}
