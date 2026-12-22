import type { OutboxEvent } from '@lifebook/db';
import type { ServerEvent } from '@lifebook/shared';
import { jobId } from './job-names';
import type { JobRequest } from './job-queues';

/** Indexing waits briefly so several `entry.analyzed` events for one entry run it once. */
export const INDEX_DEBOUNCE_MS = 5_000;

/** Text entries are analysed once typing has paused this long (docs/SPEC.md Section 15.3). */
export const TEXT_ANALYSIS_DEBOUNCE_MS = 2 * 60_000;

export interface RoutingOptions {
  /** Shorter where visitors wait to see their entry analysed (the live demo). */
  textAnalysisDebounceMs?: number;
  /** Also notify the user's phones. Off until a push service is connected (Phase 6.4). */
  push?: boolean;
}

/**
 * Background jobs caused by a domain event (`eventId` is its outbox row id). Job ids derive from
 * the event, so relaying the same event twice enqueues each job once while it is still in the queue; processors also check
 * entry state before acting, which covers jobs already removed from Redis.
 */
export function jobsForEvent(
  event: OutboxEvent,
  eventId: number,
  { textAnalysisDebounceMs = TEXT_ANALYSIS_DEBOUNCE_MS, push = false }: RoutingOptions = {},
): JobRequest[] {
  const notice = push ? pushJobFor(event, eventId) : null;
  return [...pipelineJobs(event, eventId, textAnalysisDebounceMs), ...(notice ? [notice] : [])];
}

/** News worth a phone notification: an entry finished or failed, a summary or an export is ready. */
function pushJobFor(event: OutboxEvent, eventId: number): JobRequest | null {
  const live = liveEventFor(event);
  if (!live) return null;
  if (
    live.event.type === 'entry.status_changed' &&
    live.event.status !== 'READY' &&
    live.event.status !== 'FAILED'
  ) {
    return null;
  }
  return { name: 'send_push', id: jobId('send_push', eventId), data: live };
}

function pipelineJobs(
  event: OutboxEvent,
  eventId: number,
  textAnalysisDebounceMs: number,
): JobRequest[] {
  switch (event.type) {
    case 'media.uploaded':
      return [
        {
          name: 'process_media',
          id: jobId('process_media', event.entryId, event.uploadId),
          data: { entryId: event.entryId, userId: event.userId },
        },
      ];
    case 'media.processed':
      return [
        {
          name: 'transcribe',
          id: jobId('transcribe', event.entryId, event.assetId),
          data: { entryId: event.entryId, userId: event.userId },
        },
      ];
    case 'entry.transcribed':
      return [
        {
          name: 'analyze_entry',
          id: jobId('analyze_entry', event.entryId, 'transcript', eventId),
          data: { entryId: event.entryId, userId: event.userId },
        },
      ];
    // Every save while typing lands here; the debounce leaves one analysis per pause.
    case 'entry.text_changed':
      return [
        {
          name: 'analyze_entry',
          id: jobId('analyze_entry', event.entryId, 'edit', eventId),
          data: { entryId: event.entryId, userId: event.userId },
          debounce: {
            key: jobId('analyze_entry', event.entryId, 'debounce'),
            delayMs: textAnalysisDebounceMs,
          },
        },
      ];
    // The analysis stage ended (with or without an insight): index the entry for search. A
    // short debounce folds announcements that arrive together (a batch, a retry) into one run.
    case 'entry.analyzed':
      return [
        {
          name: 'embed_entry',
          id: jobId('embed_entry', event.entryId, eventId),
          data: { entryId: event.entryId, userId: event.userId },
          debounce: {
            key: jobId('embed_entry', event.entryId, 'debounce'),
            delayMs: INDEX_DEBOUNCE_MS,
          },
        },
      ];
    // Each request has its own job id, so a retry is never mistaken for the failed job.
    case 'entry.retry_requested':
      return [
        {
          name: event.step,
          id: jobId(event.step, event.entryId, 'retry', eventId),
          data: { entryId: event.entryId, userId: event.userId },
        },
      ];
    case 'entry.reanalyze_requested':
      return [
        {
          name: 'analyze_entry',
          id: jobId('analyze_entry', event.entryId, 'reanalyze', eventId),
          data: { entryId: event.entryId, userId: event.userId },
        },
      ];
    // AI-7: rebuilt at once rather than at night; the job id makes each request run once.
    case 'summary.regenerate_requested': {
      const name = event.period === 'day' ? 'daily_rollup' : 'weekly_rollup';
      return [
        {
          name,
          id: jobId(name, event.diaryId, event.periodStart, 'request', eventId),
          data: { userId: event.userId, diaryId: event.diaryId, periodStart: event.periodStart },
        },
      ];
    }
    case 'account.export_requested':
      return [
        {
          name: 'export_account',
          id: jobId('export_account', event.exportId),
          data: { userId: event.userId, exportId: event.exportId },
        },
      ];
    case 'account.deletion_requested':
      return [
        {
          name: 'delete_account',
          id: jobId('delete_account', event.userId),
          data: { userId: event.userId },
        },
      ];
    case 'summary.ready':
    case 'account.export_ready':
      return [];
    // Deleted diaries and entries are removed by the purge_deleted schedule; search skips them.
    case 'entry.deleted':
    case 'diary.deleted':
    case 'entry.status_changed':
      return [];
  }
}

/** The live event a user's clients receive for a domain event, if any. */
export function liveEventFor(event: OutboxEvent): { userId: string; event: ServerEvent } | null {
  if (event.type === 'summary.ready') {
    return {
      userId: event.userId,
      event: {
        type: 'summary.ready',
        diaryId: event.diaryId,
        period: event.period,
        periodStart: event.periodStart,
      },
    };
  }
  if (event.type === 'account.export_ready') {
    return { userId: event.userId, event: { type: 'export.ready', exportId: event.exportId } };
  }
  if (event.type !== 'entry.status_changed') return null;
  return {
    userId: event.userId,
    event: {
      type: 'entry.status_changed',
      entryId: event.entryId,
      diaryId: event.diaryId,
      status: event.status,
      failureCode: event.failureCode,
    },
  };
}
