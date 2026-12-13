import type { OutboxEvent } from '@lifebook/db';
import type { ServerEvent } from '@lifebook/shared';
import { jobId } from './job-names';
import type { JobRequest } from './job-queues';

/**
 * Background jobs caused by a domain event. Job ids derive from the event, so relaying the same
 * event twice enqueues each job once while it is still in the queue; processors also check
 * entry state before acting, which covers jobs already removed from Redis.
 */
export function jobsForEvent(event: OutboxEvent): JobRequest[] {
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
    // Analysis of text edits (debounced) and of new transcripts arrives with entry analysis
    // (phase 1.10). Deleted
    // diaries and entries are removed by the purge_deleted schedule.
    case 'entry.text_changed':
    case 'entry.transcribed':
    case 'entry.deleted':
    case 'diary.deleted':
    case 'entry.status_changed':
      return [];
  }
}

/** The live event a user's clients receive for a domain event, if any. */
export function liveEventFor(event: OutboxEvent): { userId: string; event: ServerEvent } | null {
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
